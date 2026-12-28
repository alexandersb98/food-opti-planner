"""The one lock for runs that ask the store for many things: matching and
refreshing. It is `app.state.store_run`, in memory: one process is enough, as
Cloud Run runs one instance. So it holds no database connection and ends with
the process, and nothing is left locked after a crash."""

import threading
from collections.abc import Iterator
from contextlib import contextmanager


class AlreadyRunning(Exception):
    """Another run holds the lock. The routes answer 409 `already_running`."""


@contextmanager
def hold(lock: threading.Lock) -> Iterator[None]:
    """Hold the lock for one call of a run, however it ends. Raises
    `AlreadyRunning` at once when another has it. Use it inside the route, not
    as a dependency: that would let go after the answer is sent, and refuse the
    browser's next call."""
    if not lock.acquire(blocking=False):
        raise AlreadyRunning
    try:
        yield
    finally:
        lock.release()
