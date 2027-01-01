"""/api/labels/{id}/run and /api/labels/try: ask Jev a label's question, one
batch per call, and try a label on a few foods. The browser repeats a run's
call until nothing remains."""

from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel

from .. import label_answers, label_run, store_run
from ..db import DbSession
from ..fields import UtcTime
from ..jev.client import Jev
from ..label_changes import UnnamedLabel
from .errors import FieldError, FieldErrors
from .labels import NOT_FOUND

router = APIRouter(prefix="/labels", tags=["labels"])

BUSY = {409: {"model": FieldErrors, "description": "Another label run is going on"}}
NOT_CONFIGURED = {503: {"model": FieldErrors, "description": "Jev is off: the server has no key for it"}}


def _fail(code: int, loc: str, error_type: str, msg: str) -> HTTPException:
    return HTTPException(status_code=code, detail=[FieldError(loc=[loc], type=error_type, msg=msg).model_dump()])


def _jev(request: Request) -> Jev:
    jev = request.app.state.jev
    if jev is None:
        raise _fail(
            status.HTTP_503_SERVICE_UNAVAILABLE, "jev", "jev_not_configured", "Jev is off: JEV_API_KEY is not set."
        )
    return jev


def _daily_limit(request: Request) -> int:
    return request.app.state.jev_daily_limit


# The app's Jev, for a route that needs it; answers 503 when it is off.
ActiveJev = Annotated[Jev, Depends(_jev)]
DailyLimit = Annotated[int, Depends(_daily_limit)]


class RunLabel(BaseModel):
    # Ask about all foods again, not only those without an up-to-date answer.
    again: bool = False
    # From the run's first answer, sent back in its later calls: foods answered
    # before it are due too. Null in the first call; else `again` has no other effect.
    before: UtcTime | None = None
    # The foods that failed earlier in this run.
    skip: list[int] = []


class LabelRan(BaseModel):
    """What one call did. The run is over when nothing remains, or when
    `stopped` says why it must end; what was done is kept."""

    done: int  # foods whose answer was stored
    failed: list[int]  # foods whose answer didn't fit the question; nothing of them changed
    remaining: int  # foods still due, without those that failed or were skipped
    # Today's requests are used up; the key was refused; Jev can't be reached or
    # asks to wait; it refuses the question; or no answer of 5 or more fits it.
    stopped: label_run.Stopped | None
    before: datetime | None  # null unless the run asks again


class TryLabel(BaseModel):
    label: UnnamedLabel  # as the form stands; a name sent along is not looked at
    # Only foods whose name contains this, ignoring case.
    word: str = ""


class TriedFood(BaseModel):
    name: str
    groups: list[str]  # in name order
    probabilities: list[float]  # in the order of the label's options
    score: float | None  # score only
    confidence: float | None  # choice and score only


class LabelTried(BaseModel):
    foods: list[TriedFood]
    failed: int  # foods whose answer didn't fit the question
    # As for a run. "daily_limit" also when only some of the foods could be asked.
    stopped: label_run.Stopped | None


@router.post("/{label_id}/run", responses={**NOT_FOUND, **BUSY, **NOT_CONFIGURED})
def run_label(
    label_id: int, body: RunLabel, request: Request, jev: ActiveJev, limit: DailyLimit, db: DbSession
) -> LabelRan:
    """Ask Jev about up to 40 foods that are due, and store the answers.
    Corrections stay."""
    before = None if body.before is None else body.before.replace(tzinfo=None)
    try:
        with store_run.only_run(request.app.state.label_run):
            ran = label_run.run(db, jev, label_id, limit=limit, again=body.again, before=before, skip=body.skip)
    except store_run.AlreadyRunning:
        raise _fail(
            status.HTTP_409_CONFLICT, "label", "already_running", "Another label run is going on already."
        ) from None
    except label_run.LabelGone:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No such label") from None
    return LabelRan(
        done=ran.done,
        failed=ran.failed,
        remaining=ran.remaining,
        stopped=ran.stopped,
        before=None if ran.before is None else ran.before.replace(tzinfo=UTC),
    )


@router.post("/try", responses=NOT_CONFIGURED)
def try_label(body: TryLabel, jev: ActiveJev, limit: DailyLimit, db: DbSession) -> LabelTried:
    """Ask Jev about 20 foods at random, or about up to 20 whose name contains
    the word. Stores nothing."""
    tried = label_run.try_label(db, jev, label_answers.question_of(body.label), limit=limit, word=body.word)
    return LabelTried.model_validate(tried, from_attributes=True)
