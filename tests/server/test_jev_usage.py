import threading
from datetime import date

import pytest
from sqlalchemy import create_engine, event, select
from sqlalchemy.orm import Session

from server import ai_usage, jev_usage
from server.db import migrate
from server.jev_usage import reserve
from server.models import AICallCount, JevCallCount


@pytest.fixture
def engine(database_url):
    migrate(database_url)
    engine = create_engine(database_url)
    yield engine
    engine.dispose()


def count(engine, table=JevCallCount):
    with Session(engine) as db:
        return {row.day: row.calls for row in db.scalars(select(table))}


def test_only_what_the_day_has_left_is_given(engine):
    assert reserve(engine, 50, 40) == 40
    assert reserve(engine, 50, 20) == 10
    assert reserve(engine, 50, 20) == 0
    assert list(count(engine).values()) == [50]


def test_the_first_reservation_of_a_day_is_cut_to_the_limit(engine):
    assert reserve(engine, 5, 20) == 5
    assert list(count(engine).values()) == [5]


def test_a_lower_limit_than_what_is_used_gives_nothing(engine):
    reserve(engine, 50, 40)
    assert reserve(engine, 30, 5) == 0
    assert list(count(engine).values()) == [40]


def test_a_new_utc_day_starts_anew(engine, monkeypatch):
    monkeypatch.setattr(jev_usage, "today", lambda: date(2027, 1, 1))
    assert reserve(engine, 3, 3) == 3
    assert reserve(engine, 3, 1) == 0
    monkeypatch.setattr(jev_usage, "today", lambda: date(2027, 1, 2))
    assert reserve(engine, 3, 2) == 2
    assert count(engine) == {date(2027, 1, 1): 3, date(2027, 1, 2): 2}


@pytest.mark.parametrize("limit, wanted", [(0, 5), (5, 0)])
def test_nothing_to_give_writes_nothing(engine, limit, wanted):
    assert reserve(engine, limit, wanted) == 0
    assert count(engine) == {}


def test_the_count_is_apart_from_that_of_ai_calls(engine):
    ai_usage.reserve(engine, 1)
    assert reserve(engine, 2, 2) == 2
    assert list(count(engine, AICallCount).values()) == [1]
    assert list(count(engine).values()) == [2]


@pytest.mark.parametrize("statement, used", [("INSERT", 0), ("UPDATE", 1)])
def test_a_reservation_made_in_between_is_counted(engine, database_url, statement, used):
    """Another request takes calls after this one read the count, before it wrote."""
    other = create_engine(database_url)
    if used:
        reserve(other, 10, used)
    taken = []

    def take(conn, cursor, sql, *args):
        if sql.startswith(statement) and not taken:
            taken.append(reserve(other, 10, 7))

    event.listen(engine, "before_cursor_execute", take)
    try:
        assert reserve(engine, 10, 7) == 10 - used - 7
    finally:
        other.dispose()
    assert taken == [7]
    assert list(count(engine).values()) == [10]


def test_threads_together_never_get_more_than_the_limit(engine):
    barrier = threading.Barrier(2)
    given, errors = [], []

    def take_all():
        try:
            barrier.wait()
            while granted := reserve(engine, 50, 3):
                given.append(granted)
        except Exception as exc:  # a thread's failure would pass unnoticed
            errors.append(exc)

    threads = [threading.Thread(target=take_all) for _ in range(2)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert errors == []
    assert sum(given) == 50
    assert list(count(engine).values()) == [50]
