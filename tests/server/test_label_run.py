"""One batch of a label run, and the trial (`server/label_run.py`)."""

import threading
from datetime import datetime, timedelta

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from server import label_run, models
from server.jev.client import (
    JevBadAnswer,
    JevKeyRefused,
    JevQuestionRefused,
    JevUnavailable,
    Option,
    Question,
)
from server.jev.fake import FakeJev
from server.label_answers import asked_text, due, numbers, question_of, states
from server.label_run import LabelGone

from .test_label_answers import add_food, add_label, answer, correct, db, engine, source  # noqa: F401

LEVELS = ("low", "middle", "high")
WARM = Question("yes_no", "Is it warm?", (Option("No"), Option("Yes")))


class ScriptedJev(FakeJev):
    """The fake, but `on_ask(food name, how many requests came before)` runs
    first and may raise or write. One thread at a time is in it."""

    def __init__(self, on_ask=lambda name, before: None):
        super().__init__()
        self.on_ask = on_ask
        self.lock = threading.Lock()

    def ask(self, state, question):
        with self.lock:
            before = len(self.calls)
            self.calls.append((dict(state), question))
            self.on_ask(state["food"], before)
            answer = FakeJev().ask(state, question)
        return answer

    @property
    def names(self):
        return [state["food"] for state, _ in self.calls]


class Clock:
    """Time that passes only when someone sleeps or the test says so."""

    def __init__(self):
        self.time = 1000.0
        self.slept = []

    def __call__(self):
        return self.time

    def sleep(self, seconds):
        self.slept.append(seconds)
        self.time += seconds


@pytest.fixture
def clock():
    return Clock()


@pytest.fixture
def run(db, clock):
    def call(label, jev, *, limit=20_000, **more):
        db.commit()  # the helpers only flush
        return label_run.run(db, jev, label.id, limit=limit, sleep=clock.sleep, clock=clock, **more)

    return call


def add_foods(db, source, count):
    db.add_all(models.SourceFood(source=source, key=f"n{i}", name=f"TEST food {i:03}") for i in range(count))
    db.commit()


def whole_run(run, label, jev, **more):
    """All calls of a run, as the browser makes them."""
    answers = [run(label, jev, **more)]
    while answers[-1].remaining and answers[-1].stopped is None:
        assert len(answers) < 10, "the run does not end"
        skip = [food for one in answers for food in one.failed]
        answers.append(run(label, jev, **{**more, "before": answers[0].before, "skip": skip}))
    return answers


def done(answers):
    return [(one.done, one.remaining, one.stopped) for one in answers]


def stored(db):
    db.rollback()
    return {row.food_id: row for row in db.scalars(select(models.LabelAnswer).execution_options(populate_existing=True))}


def always(error):
    def on_ask(name, before):
        raise error

    return on_ask


def first(count, error):
    """The first `count` requests fail."""

    def on_ask(name, before):
        if before < count:
            raise error

    return on_ask


def test_100_foods_end_in_three_calls(db, source, run):
    add_foods(db, source, 100)
    label, jev = add_label(db), FakeJev()
    answers = whole_run(run, label, jev)
    assert done(answers) == [(40, 60, None), (40, 20, None), (20, 0, None)]
    assert all(one.failed == [] and one.before is None for one in answers)
    assert sorted(state["food"] for state, _ in jev.calls) == [f"TEST food {i:03}" for i in range(100)]
    assert {question for _, question in jev.calls} == {question_of(label)}

    told = states(db)
    found = numbers(db, label, told)
    assert found.keys() == told.keys()
    for food, state in told.items():
        expected = FakeJev().ask(state, question_of(label))
        assert tuple(found[food].probabilities[option.id] for option in label.options) == expected.probabilities
        assert found[food].confidence == expected.confidence
        assert not found[food].outdated
    row = next(iter(stored(db).values()))
    assert (row.wording, row.asked, row.model) == (label.wording, asked_text(told[row.food_id]), "fake-jev")

    assert done([run(label, jev)]) == [(0, 0, None)]
    assert len(jev.calls) == 100


def test_a_cut_run_goes_on_with_the_rest(db, source, run):
    add_foods(db, source, 60)
    label, jev = add_label(db), FakeJev()
    run(label, jev)
    assert done(whole_run(run, label, jev)) == [(20, 0, None)]
    assert len(jev.calls) == len({state["food"] for state, _ in jev.calls}) == 60


def test_a_score_is_stored(db, source, run):
    food, label = add_food(db, source), add_label(db, "score", LEVELS)
    run(label, FakeJev())
    expected = FakeJev().ask({"food": food.name}, question_of(label))
    row = stored(db)[food.id]
    assert (row.score, row.confidence) == (expected.score, expected.confidence)


def test_an_outdated_answer_is_replaced(db, source, run):
    food, label = add_food(db, source), add_label(db)
    answer(db, label, food, 1, 0, 0)
    label.wording += 1
    db.commit()
    assert done([run(label, FakeJev())]) == [(1, 0, None)]
    assert stored(db)[food.id].wording == label.wording
    assert stored(db)[food.id].model == "fake-jev"


def test_withdrawn_foods_are_not_asked(db, source, run):
    add_food(db, source, withdrawn=True)
    jev = FakeJev()
    assert done([run(add_label(db), jev)]) == [(0, 0, None)]
    assert jev.calls == []


# What an edit in another tab does to the answers on their way: the change, and
# whether they are stored (as outdated) or dropped.
def reword(label):
    label.question, label.wording = "Something else?", label.wording + 1


def remove_option(label):
    label.options = label.options[1:]
    label.wording += 1


def add_option(label):
    label.options.append(models.LabelOption(position=len(label.options), name="New"))
    label.wording += 1


def reorder(label):
    for position, option in enumerate(reversed(label.options)):
        option.position = position
    label.wording += 1


@pytest.mark.parametrize(
    ("kind", "edit", "kept"),
    [
        ("choice", reword, True),
        ("choice", remove_option, False),
        ("choice", add_option, True),
        ("choice", reorder, True),
        ("score", reword, True),
        ("score", remove_option, False),
        ("score", add_option, False),
        ("score", reorder, False),
    ],
)
def test_label_edited_during_a_run(engine, db, source, run, kind, edit, kept):
    add_foods(db, source, 3)
    label = add_label(db, kind, LEVELS) if kind == "score" else add_label(db)
    label_id = label.id

    def on_ask(name, before):
        if before == 0:
            with Session(engine) as other:
                edit(other.get(models.Label, label_id))
                other.commit()

    jev = ScriptedJev(on_ask)
    assert done([run(label, jev)]) == [(3 if kept else 0, 3, None)]
    rows = stored(db)
    assert len(rows) == (3 if kept else 0)
    assert all(row.wording == 1 for row in rows.values())
    db.expire_all()
    assert done(whole_run(run, label, jev)) == [(3, 0, None)]


def test_label_deleted_during_a_run(engine, db, source, run):
    add_foods(db, source, 3)
    label = add_label(db)
    label_id = label.id

    def on_ask(name, before):
        if before == 0:
            with Session(engine) as other:
                other.delete(other.get(models.Label, label_id))
                other.commit()

    with pytest.raises(LabelGone):
        run(label, ScriptedJev(on_ask))
    assert stored(db) == {}


def test_an_unknown_label(db, run):
    with pytest.raises(LabelGone):
        label_run.run(db, FakeJev(), 999, limit=10)


def test_no_transaction_is_open_while_asking(engine, db, source, run):
    add_foods(db, source, 3)
    open_ones = []

    def on_ask(name, before):
        open_ones.append(db.in_transaction())
        with Session(engine) as other:  # on SQLite this waits for a lock, and fails
            other.add(models.Tag(name=name, derive="any"))
            other.commit()

    assert run(add_label(db), ScriptedJev(on_ask)).done == 3
    label_run.try_label(db, ScriptedJev(lambda name, before: open_ones.append(db.in_transaction())), WARM, limit=100)
    assert open_ones == [False] * 6


@pytest.mark.parametrize("error", [JevBadAnswer("odd"), RuntimeError("a bug in the reader")])
def test_a_food_that_never_fits(db, source, run, error):
    add_foods(db, source, 50)
    odd = db.scalar(select(models.SourceFood.id).where(models.SourceFood.name == "TEST food 007"))

    def on_ask(name, before):
        if name == "TEST food 007":
            raise error

    jev = ScriptedJev(on_ask)
    answers = whole_run(run, add_label(db), jev)
    assert answers[-1].remaining == 0 and answers[-1].stopped is None
    assert [food for one in answers for food in one.failed] == [odd]
    assert sum(one.done for one in answers) == 49
    assert jev.names.count("TEST food 007") == 1
    assert odd not in stored(db)


@pytest.mark.parametrize(("foods", "stopped"), [(4, None), (5, "bad_answers"), (60, "bad_answers")])
def test_no_answer_fits(db, source, run, foods, stopped):
    add_foods(db, source, foods)
    answer = run(add_label(db), ScriptedJev(always(JevBadAnswer("odd"))))
    asked = min(foods, 40)
    assert (answer.done, len(answer.failed), answer.remaining, answer.stopped) == (0, asked, foods - asked, stopped)


@pytest.mark.parametrize(("retry_after", "waited"), [(7.0, 7.0), (None, 5.0), (30.0, 30.0), (0.0, 0.0)])
def test_unavailable_once_then_fine(db, source, run, clock, retry_after, waited):
    add_foods(db, source, 40)
    jev = ScriptedJev(first(1, JevUnavailable("busy", retry_after)))
    assert done([run(add_label(db), jev)]) == [(40, 0, None)]
    assert clock.slept == [waited]
    assert len(jev.calls) == 41


def test_unavailable_twice_stops_and_keeps_the_good_ones(db, source, run, clock):
    add_foods(db, source, 40)

    def on_ask(name, before):
        if before >= 10:
            raise JevUnavailable("busy")

    jev = ScriptedJev(on_ask)
    label = add_label(db)
    assert done([run(label, jev)]) == [(10, 30, "unreachable")]
    assert clock.slept == [5.0]
    assert len(stored(db)) == 10
    # No more than what was already on its way is sent after a failure.
    assert len(jev.calls) <= 10 + 2 * label_run.AT_ONCE
    assert used(db) == 40


def test_too_long_a_wait_stops_at_once(db, source, run, clock):
    add_foods(db, source, 3)
    assert done([run(add_label(db), ScriptedJev(always(JevUnavailable("busy", 31))))]) == [(0, 3, "unreachable")]
    assert clock.slept == []


@pytest.mark.parametrize(
    ("error", "stopped"), [(JevKeyRefused("no"), "key_refused"), (JevQuestionRefused("no"), "question_refused")]
)
def test_refused_stops_at_once_and_keeps_the_good_ones(db, source, run, clock, error, stopped):
    add_foods(db, source, 40)

    def on_ask(name, before):
        if before >= 10:
            raise error

    jev = ScriptedJev(on_ask)
    assert done([run(add_label(db), jev)]) == [(10, 30, stopped)]
    assert clock.slept == []
    assert len(jev.calls) <= 10 + label_run.AT_ONCE
    assert len(stored(db)) == 10


def test_no_request_starts_after_max_seconds(db, source, run, clock):
    add_foods(db, source, 40)

    def on_ask(name, before):
        if before == 9:
            clock.time += label_run.MAX_SECONDS

    jev = ScriptedJev(on_ask)
    answer = run(add_label(db), jev)
    assert answer.stopped is None and answer.failed == []
    assert 10 <= answer.done == len(jev.calls) < 10 + label_run.AT_ONCE
    assert answer.remaining == 40 - answer.done


def test_no_retry_that_could_not_start_in_time(db, source, run, clock):
    add_foods(db, source, 1)

    def on_ask(name, before):
        clock.time += label_run.MAX_SECONDS - 5
        raise JevUnavailable("busy")

    assert done([run(add_label(db), ScriptedJev(on_ask))]) == [(0, 1, "unreachable")]
    assert clock.slept == []


def test_a_wait_that_overshoots_the_time_is_told(db, source, clock):
    add_foods(db, source, 3)
    label = add_label(db)
    db.commit()
    jev = ScriptedJev(always(JevUnavailable("busy")))

    def oversleep(seconds):
        clock.time += label_run.MAX_SECONDS

    answer = label_run.run(db, jev, label.id, limit=100, sleep=oversleep, clock=clock)
    assert (done([answer]), answer.failed) == ([(0, 3, "unreachable")], [])
    assert len(jev.calls) <= 3  # none after the wait


def test_a_request_that_never_ends_does_not_hold_the_call(db, source, run, monkeypatch):
    monkeypatch.setattr(label_run, "MAX_SECONDS", 0.5)
    monkeypatch.setattr(label_run, "ANSWER_SECONDS", 0.5)
    add_foods(db, source, 3)
    release, label = threading.Event(), add_label(db)
    db.commit()

    class Hanging(FakeJev):
        def ask(self, state, question):
            if state["food"] == "TEST food 001":
                release.wait(30)
            return super().ask(state, question)

    try:
        answer = label_run.run(db, Hanging(), label.id, limit=100)
        assert not release.is_set()
        assert done([answer]) == [(2, 1, "unreachable")]
    finally:
        release.set()


def used(db):
    db.rollback()
    return db.scalar(select(models.JevCallCount.calls))


def test_the_daily_limit(db, source, run):
    add_foods(db, source, 100)
    jev = FakeJev()
    assert done(whole_run(run, add_label(db), jev, limit=50)) == [
        (40, 60, None),
        (10, 50, None),
        (0, 50, "daily_limit"),
    ]
    assert len(jev.calls) == used(db) == 50


def test_nothing_due_reserves_nothing(db, source, run):
    assert done([run(add_label(db), FakeJev(), limit=0)]) == [(0, 0, None)]
    assert used(db) is None


def test_again_asks_every_food_once(db, source, run):
    add_foods(db, source, 50)
    label, jev = add_label(db), FakeJev()
    whole_run(run, label, jev)
    food = db.scalars(select(models.SourceFood)).first()
    correct(db, label, food, 2)
    jev.calls.clear()
    answers = whole_run(run, label, jev, again=True)
    assert done(answers) == [(40, 10, None), (10, 0, None)]
    assert len({state["food"] for state, _ in jev.calls}) == len(jev.calls) == 50
    assert numbers(db, label, states(db))[food.id].corrected == label.options[2].id


@pytest.mark.parametrize("step", [timedelta(0), timedelta(microseconds=-1), timedelta(seconds=-2)])
def test_again_ends_when_the_clock_stands_still_or_goes_back(db, source, run, monkeypatch, step):
    add_foods(db, source, 50)
    label, jev = add_label(db), FakeJev()
    time = [datetime(2027, 1, 1, 12)]

    def now():
        time[0] += step
        return time[0]

    monkeypatch.setattr(models, "now", now)
    assert done(whole_run(run, label, jev, again=True)) == [(40, 10, None), (10, 0, None)]
    assert len(jev.calls) == 50


def test_a_before_in_the_future_ends_too(db, source, run):
    add_foods(db, source, 3)
    label = add_label(db)
    answer = run(label, FakeJev(), again=True, before=datetime(2999, 1, 1))
    assert done([answer]) == [(3, 0, None)]
    assert answer.before <= models.now()
    assert due(db, label, states(db), before=answer.before) == []


def trial(db, jev, clock, question=WARM, **more):
    db.commit()
    return label_run.try_label(db, jev, question, **{"limit": 100, "sleep": clock.sleep, "clock": clock, **more})


def test_try_asks_20_at_random_and_stores_nothing(db, source, clock):
    add_foods(db, source, 60)
    add_food(db, source, name="TEST gone", withdrawn=True)
    jev = FakeJev()
    tried = trial(db, jev, clock)
    assert (len(tried.foods), tried.failed, tried.stopped) == (20, 0, None)
    asked = {state["food"] for state, _ in jev.calls}
    assert {food.name for food in tried.foods} == asked and len(asked) == 20
    assert "TEST gone" not in asked
    assert asked != {f"TEST food {i:03}" for i in range(20)}
    assert stored(db) == {}
    assert used(db) == 20


def test_try_shows_every_number(db, source, clock):
    add_food(db, source, groups=("TEST Grains", "TEST Breakfast, cold"))
    question = Question("score", "How sweet?", (Option("not"), Option("some"), Option("very")))
    (food,) = trial(db, FakeJev(), clock, question).foods
    expected = FakeJev().ask({"food": "TEST Oats"}, question)
    assert (food.name, food.groups) == ("TEST Oats", ["TEST Breakfast, cold", "TEST Grains"])
    assert (food.probabilities, food.score, food.confidence) == (
        expected.probabilities,
        expected.score,
        expected.confidence,
    )


def test_try_on_a_word(db, source, clock):
    for name in ("TEST Milk", "TEST Oats", "TEST ÄGG"):
        add_food(db, source, name=name)
    jev = FakeJev()
    assert [food.name for food in trial(db, jev, clock, word="tEsT m").foods] == ["TEST Milk"]
    assert [food.name for food in trial(db, jev, clock, word=" ägg ").foods] == ["TEST ÄGG"]
    jev.calls.clear()
    nothing = trial(db, jev, clock, word="%")
    assert (nothing.foods, nothing.failed, nothing.stopped) == ([], 0, None)
    assert jev.calls == []
    assert used(db) == 2


def test_try_says_what_went_wrong(db, source, clock):
    add_foods(db, source, 30)

    def odd_first(name, before):
        if before == 0:
            raise JevBadAnswer("odd")

    tried = trial(db, ScriptedJev(odd_first), clock)
    assert (len(tried.foods), tried.failed, tried.stopped) == (19, 1, None)
    tried = trial(db, ScriptedJev(always(JevBadAnswer("odd"))), clock)
    assert (tried.foods, tried.failed, tried.stopped) == ([], 20, "bad_answers")
    tried = trial(db, ScriptedJev(always(JevKeyRefused("no"))), clock)
    assert (tried.foods, tried.failed, tried.stopped) == ([], 0, "key_refused")


def test_try_counts_against_the_limit(db, source, clock):
    add_foods(db, source, 30)
    tried = trial(db, FakeJev(), clock, limit=25)
    assert (len(tried.foods), tried.stopped) == (20, None)
    # There is no later call to say so.
    tried = trial(db, FakeJev(), clock, limit=25)
    assert (len(tried.foods), tried.stopped) == (5, "daily_limit")
    tried = trial(db, FakeJev(), clock, limit=25)
    assert (tried.foods, tried.stopped) == ([], "daily_limit")


def test_try_that_runs_out_of_time_says_so(db, source, clock):
    add_foods(db, source, 20)

    def slow(name, before):
        clock.time += label_run.MAX_SECONDS

    tried = trial(db, ScriptedJev(slow), clock)
    assert 0 < len(tried.foods) < 20
    assert tried.stopped == "unreachable"


def test_an_unexpected_errors_text_is_not_logged(db, source, run, caplog):
    add_foods(db, source, 1)
    run(add_label(db), ScriptedJev(always(RuntimeError("Bearer secret"))))
    assert "RuntimeError" in caplog.text
    assert "secret" not in caplog.text
