"""One matching or refresh run at a time (`app.state.store_run`). The lock is
the server process's own, which is enough as Cloud Run runs one instance. So it
needs no database connection and no open transaction, and it can't outlive the
process. No FastAPI."""

import threading
from collections.abc import Iterator
from contextlib import contextmanager


# How long a search that the user started waits for the lock: a refresh's call
# takes some 10 to 20 s. Together with `product_matching.SEARCH_SECONDS` it must
# leave room before Cloud Run stops the request.
WAIT = 20.0
# Each one that waits takes one of the server's 40 threads.
MAX_WAITING = 3
_places = threading.BoundedSemaphore(MAX_WAITING)


class AlreadyRunning(Exception):
    """Another run holds the lock."""


@contextmanager
def only_run(lock: threading.Lock, wait: float = 0) -> Iterator[None]:
    """Hold the lock for one call of a run, or raise `AlreadyRunning`: at once,
    or after `wait` seconds. Ask the database nothing before it in a call that
    waits, or a connection is held for as long. Use it inside the route: a
    dependency would let go only after the answer is sent, and the browser's
    next call could come before that."""
    if not (lock.acquire(blocking=False) or (wait > 0 and _waited(lock, wait))):
        raise AlreadyRunning
    try:
        yield
    finally:
        lock.release()


def _waited(lock: threading.Lock, wait: float) -> bool:
    """Wait for the lock, if there is a place left to wait."""
    if not _places.acquire(blocking=False):
        return False
    try:
        return lock.acquire(timeout=wait)
    finally:
        _places.release()
