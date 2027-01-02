"""The daily limit on requests to Jev (food labels spec, "Runs").

One table, `jev_calls(day, calls)`, apart from that of the other AI. `reserve`
counts calls atomically on its own short transactions, independent of any
request's session; calls reserved and not made are not given back."""

from sqlalchemy import Engine, insert, select, update
from sqlalchemy.exc import IntegrityError

from server.ai_usage import today
from server.models import JevCallCount


def reserve(engine: Engine, limit: int, wanted: int) -> int:
    """Count up to `wanted` calls, as many as today still allows, and say how
    many that is: 0 when the day's calls are used up."""
    day = today()
    while True:
        with engine.begin() as connection:
            used = connection.scalar(select(JevCallCount.calls).where(JevCallCount.day == day))
        granted = min(wanted, limit - (used or 0))
        if granted <= 0:
            return 0
        # Written only if the count is still what was read; else read it again.
        if used is None:
            try:
                with engine.begin() as connection:
                    connection.execute(insert(JevCallCount).values(day=day, calls=granted))
                return granted
            except IntegrityError:
                continue  # another request inserted the day's row first
        with engine.begin() as connection:
            result = connection.execute(
                update(JevCallCount)
                .where(JevCallCount.day == day, JevCallCount.calls == used)
                .values(calls=used + granted)
            )
        if result.rowcount == 1:
            return granted
