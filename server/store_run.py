"""One matching or refresh run at a time (`app.state.store_run`). The lock is
the server process's own, which is enough as Cloud Run runs one instance. So it
needs no database connection and no open transaction, and it can't outlive the
process. No FastAPI."""

import threading
from collections.abc import Iterator
from contextlib import contextmanager


class AlreadyRunning(Exception):
    """Another run holds the lock."""


@contextmanager
def only_run(lock: threading.Lock) -> Iterator[None]:
    """Hold the lock for one call of a run, or raise `AlreadyRunning` at once.
    Use it inside the route: a dependency would let go only after the answer is
    sent, and the browser's next call could come before that."""
    if not lock.acquire(blocking=False):
        raise AlreadyRunning
    try:
        yield
    finally:
        lock.release()
