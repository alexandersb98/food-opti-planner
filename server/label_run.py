"""Asking Jev a label's question about the foods of the data sources, one batch
per call (food labels spec, "Runs"), and trying a label on a few foods. No
FastAPI.

Jev is asked on threads, which never touch the database, and while it is asked
no transaction is open. What Jev answered is stored in one transaction at the
end of the call, also when something stopped it."""

import logging
import random
import threading
import time
from collections.abc import Callable, Collection, Mapping, Sequence
from concurrent.futures import ThreadPoolExecutor, wait
from dataclasses import dataclass, field
from datetime import datetime
from typing import Literal

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import jev_usage, label_answers, models
from .db import ROW_LOCK
from .jev.client import (
    TIMEOUT,
    Answer,
    Jev,
    JevBadAnswer,
    JevError,
    JevKeyRefused,
    JevQuestionRefused,
    JevUnavailable,
    Question,
)

logger = logging.getLogger("uvicorn.error")  # as in source_loader

BATCH = 40
AT_ONCE = 8
# No request is started after this long in a call.
MAX_SECONDS = 60
# How long the last request may take: it waits at most `TIMEOUT` each for a
# free connection, to connect, to send and to read. A reply that trickles in
# could take for ever, so the call doesn't wait longer, and ends within 100
# seconds. Cloud Run stops a request after 360.
ANSWER_SECONDS = 4 * TIMEOUT
# Between a failure and the one retry, unless Jev says how long.
RETRY_WAIT = 5.0
MAX_RETRY_WAIT = 30.0
TRY_FOODS = 20
# So many answers in a call, and none that fits: something is wrong with more
# than a food.
NONE_FITS = 5

Stopped = Literal["daily_limit", "key_refused", "unreachable", "question_refused", "bad_answers"]


class LabelGone(Exception):
    """There is no such label, or not any more."""


@dataclass
class Ran:
    before: datetime | None  # UTC without a zone; None when only the due foods are asked
    done: int = 0  # foods whose answer was stored
    failed: list[int] = field(default_factory=list)  # foods whose answer didn't fit
    remaining: int = 0  # still due, without the failed and the skipped
    stopped: Stopped | None = None


@dataclass(frozen=True)
class TriedFood:
    name: str
    groups: list[str]
    probabilities: tuple[float, ...]  # in the options' order
    score: float | None
    confidence: float | None


@dataclass
class Tried:
    foods: list[TriedFood] = field(default_factory=list)
    failed: int = 0  # foods whose answer didn't fit
    stopped: Stopped | None = None


@dataclass
class _Asked:
    """What came of asking about some foods. Those in neither were not asked,
    or Jev gave no answer."""

    answers: dict[int, Answer] = field(default_factory=dict)
    failed: list[int] = field(default_factory=list)
    stopped: Stopped | None = None


def run(
    db: Session,
    jev: Jev,
    label_id: int,
    *,
    limit: int,
    again: bool = False,
    before: datetime | None = None,
    skip: Collection[int] = (),
    sleep: Callable[[float], None] = time.sleep,
    clock: Callable[[], float] = time.monotonic,
) -> Ran:
    """Ask about up to `BATCH` foods that are due, within the daily `limit`, and
    store the answers. With `again` also the foods answered before this call are
    due; a run gives its first answer's `before` back in its later calls, so
    that it ends. `before` is UTC without a zone; `skip` are the run's failed.
    Raises `LabelGone`."""
    started = clock()
    now = models.now()
    if before is not None:
        before = min(before, now)  # after now, foods would stay due once they were answered
    elif again:
        before = now
    ran = Ran(before=before)

    label = db.get(models.Label, label_id)
    if label is None:
        raise LabelGone
    wording, question = label.wording, label_answers.question_of(label)
    option_ids = [option.id for option in label.options]
    states = label_answers.states(db)
    left_out = set(skip)
    due = [food_id for food_id in label_answers.due(db, label, states, before=before) if food_id not in left_out]
    db.rollback()
    if not due:
        return ran
    granted = jev_usage.reserve(db.get_bind(), limit, min(BATCH, len(due)))
    if not granted:
        ran.remaining, ran.stopped = len(due), "daily_limit"
        return ran

    # In random order: a food that Jev fails on every time ends a run, and must
    # not be what every later run starts with.
    batch = {food_id: states[food_id] for food_id in random.sample(due, granted)}
    asked = _ask(jev, question, batch, started=started, sleep=sleep, clock=clock)
    ran.failed, ran.stopped = asked.failed, asked.stopped

    # Locked, so that an edit comes before this or after it.
    label = db.get(models.Label, label_id, with_for_update=ROW_LOCK, populate_existing=True)
    if label is None:
        db.rollback()
        raise LabelGone
    if _still_fit(label, option_ids):
        _store(db, label_id, wording, option_ids, batch, asked.answers, before)
        ran.done = len(asked.answers)
    left_out.update(ran.failed)
    still_due = label_answers.due(db, label, label_answers.states(db), before=before)
    ran.remaining = sum(food_id not in left_out for food_id in still_due)
    db.commit()
    return ran


def try_label(
    db: Session,
    jev: Jev,
    question: Question,
    *,
    limit: int,
    word: str = "",
    sleep: Callable[[float], None] = time.sleep,
    clock: Callable[[], float] = time.monotonic,
) -> Tried:
    """Ask about `TRY_FOODS` foods at random, or as many of those whose name
    contains `word`, ignoring case. Stores nothing, but counts against the
    daily `limit`. There is no later call, so `stopped` also says why foods
    were not asked."""
    started = clock()
    word = word.strip().casefold()
    states = label_answers.states(db)
    found = [food_id for food_id, state in states.items() if word in state["food"].casefold()]
    picked = random.sample(found, min(TRY_FOODS, len(found)))
    groups = label_answers.food_groups(db, picked)
    db.rollback()
    if not picked:
        return Tried()
    granted = jev_usage.reserve(db.get_bind(), limit, len(picked))
    if not granted:
        return Tried(stopped="daily_limit")

    batch = {food_id: states[food_id] for food_id in picked[:granted]}
    asked = _ask(jev, question, batch, started=started, sleep=sleep, clock=clock)
    stopped = asked.stopped
    if stopped is None and len(asked.answers) + len(asked.failed) < granted:
        stopped = "unreachable"  # too slow: the time was up
    if stopped is None and granted < len(picked):
        stopped = "daily_limit"
    return Tried(
        foods=[
            TriedFood(
                name=states[food_id]["food"],
                groups=groups.get(food_id, []),
                probabilities=answer.probabilities,
                score=answer.score,
                confidence=answer.confidence,
            )
            for food_id, answer in asked.answers.items()
        ],
        failed=len(asked.failed),
        stopped=stopped,
    )


def _ask(
    jev: Jev,
    question: Question,
    states: Mapping[int, Mapping[str, str]],
    *,
    started: float,
    sleep: Callable[[float], None],
    clock: Callable[[], float],
) -> _Asked:
    """Ask about these foods, and once more, after a wait, about those without
    an answer when Jev was unavailable. The call began at `started`."""
    asked = _Asked()
    for retried in (False, True):
        left = {
            food_id: state
            for food_id, state in states.items()
            if food_id not in asked.answers and food_id not in asked.failed
        }
        errors = _ask_once(jev, question, left, asked, started, clock)
        if not errors:
            break
        logger.warning("a label's requests were stopped: %s", errors[0])
        if any(isinstance(error, JevKeyRefused) for error in errors):
            asked.stopped = "key_refused"
            break
        if any(isinstance(error, JevQuestionRefused) for error in errors):
            asked.stopped = "question_refused"
            break
        pause = max(_pause(error) for error in errors)
        if retried or pause > MAX_RETRY_WAIT or clock() - started + pause >= MAX_SECONDS:
            asked.stopped = "unreachable"
            break
        sleep(pause)
    if asked.stopped is None and not asked.answers:
        if len(asked.failed) >= NONE_FITS:
            asked.stopped = "bad_answers"
        elif not asked.failed:
            asked.stopped = "unreachable"  # the time was up before any answer, as when the wait took too long
    return asked


def _pause(error: JevError) -> float:
    told = error.retry_after if isinstance(error, JevUnavailable) else None
    return RETRY_WAIT if told is None else told


def _ask_once(
    jev: Jev,
    question: Question,
    states: Mapping[int, Mapping[str, str]],
    asked: _Asked,
    started: float,
    clock: Callable[[], float],
) -> list[JevError]:
    """One request about each food, up to `AT_ONCE` together, adding what comes
    of them to `asked`. Any error but an unfit answer starts no more requests;
    gives those errors."""
    halt = threading.Event()

    def ask(food_id: int) -> Answer | JevError | None:
        """None: not asked."""
        if halt.is_set() or clock() - started >= MAX_SECONDS:
            return None
        try:
            return jev.ask(states[food_id], question)
        except JevBadAnswer as exc:
            logger.warning("Jev's answer about food %s doesn't fit: %s", food_id, exc)
            return exc
        except JevError as exc:
            halt.set()
            return exc
        except Exception as exc:  # a bug in the reader is about this food, and must not end every run
            # Only its type: the text could hold the key.
            logger.error("asking Jev about food %s failed: %s", food_id, type(exc).__name__)
            return JevBadAnswer("unexpected failure")

    pool = ThreadPoolExecutor(max_workers=AT_ONCE, thread_name_prefix="jev")
    try:
        futures = {food_id: pool.submit(ask, food_id) for food_id in states}
        wait(futures.values(), timeout=max(0.0, started + MAX_SECONDS + ANSWER_SECONDS - clock()))
    finally:
        # Doesn't wait for a request that never ends; its thread is left behind.
        halt.set()
        pool.shutdown(wait=False, cancel_futures=True)

    errors: list[JevError] = []
    for food_id, future in futures.items():
        if future.cancelled():
            continue
        result = future.result() if future.done() else JevUnavailable("Jev did not answer in time")
        if isinstance(result, JevBadAnswer):
            asked.failed.append(food_id)
        elif isinstance(result, JevError):
            errors.append(result)
        elif result is not None:
            asked.answers[food_id] = result
    return errors


def _still_fit(label: models.Label, option_ids: Sequence[int]) -> bool:
    """Whether answers to these options can be stored on the label as it is now.
    A score on other levels, or in another order, is a number on another scale;
    for the other kinds each option asked about must still be there. An edit
    that leaves them fit makes them outdated by their wording."""
    now = [option.id for option in label.options]
    return now == list(option_ids) if label.kind == "score" else set(option_ids) <= set(now)


def _store(
    db: Session,
    label_id: int,
    wording: int,
    option_ids: Sequence[int],
    states: Mapping[int, Mapping[str, str]],
    answers: Mapping[int, Answer],
    before: datetime | None,
) -> None:
    """Store the answers, over the foods' earlier ones, as given to the wording,
    options and states that were asked. The label's row is locked."""
    answered_at = models.now()
    if before is not None:
        answered_at = max(answered_at, before)  # a clock set back must not make them due again
    earlier = select(models.LabelAnswer).where(
        models.LabelAnswer.label_id == label_id, models.LabelAnswer.food_id.in_(list(answers))
    )
    stored = {row.food_id: row for row in db.scalars(earlier)}
    for food_id, answer in answers.items():
        new = stored.get(food_id)
        if new is None:
            new = models.LabelAnswer(label_id=label_id, food_id=food_id)
            db.add(new)
        new.wording, new.asked = wording, label_answers.asked_text(states[food_id])
        new.probabilities = {str(option_id): p for option_id, p in zip(option_ids, answer.probabilities, strict=True)}
        new.score, new.confidence = answer.score, answer.confidence
        new.model, new.answered_at = answer.model[: models.JEV_MODEL_LENGTH], answered_at
