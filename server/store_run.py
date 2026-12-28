"""One matching or refresh run at a time (`app.state.store_run`). The lock is
the server process's own, which is enough as Cloud Run runs one instance. So it
needs no database connection and no open transaction, and it can't outlive the
process. No FastAPI."""

import threading
from collections.abc import Iterator
from contextlib import contextmanager
from time import monotonic


# How long a call the user waits for waits for the lock: a refresh's call takes
# some 10 to 20 s. Cloud Run stops a request at 360 s, and at worst a call takes
# - Find products: 200 s until its last search starts, this wait included
#   (`product_matching.SEARCH_SECONDS`), 50 for that search and 90 for the
#   ranking, 340 in all;
# - Search again: this wait, 50 for its search and 90 for the ranking, 160;
# - Refresh prices: 240 s until its last page is asked for, this wait included
#   (`product_refresh.MAX_SECONDS`), and 50 for that page, 290.
WAIT = 20.0
# Each one that waits takes one of the server's 40 threads.
MAX_WAITING = 3
_places = threading.BoundedSemaphore(MAX_WAITING)


class AlreadyRunning(Exception):
    """Another run holds the lock."""


@contextmanager
def only_run(lock: threading.Lock, wait: float = 0) -> Iterator[float]:
    """Hold the lock for one call of a run, or raise `AlreadyRunning`: at once,
    or after `wait` seconds. Gives the seconds it waited, which the call takes
    from its own time. Ask the database nothing before it in a call that
    waits, or a connection is held for as long. Use it inside the route: a
    dependency would let go only after the answer is sent, and the browser's
    next call could come before that."""
    waited = 0.0
    if not lock.acquire(blocking=False):
        start = monotonic()
        if wait <= 0 or not _acquired(lock, wait):
            raise AlreadyRunning
        waited = monotonic() - start
    try:
        yield waited
    finally:
        lock.release()


def _acquired(lock: threading.Lock, wait: float) -> bool:
    """Wait for the lock, if there is a place left to wait."""
    if not _places.acquire(blocking=False):
        return False
    try:
        return lock.acquire(timeout=wait)
    finally:
        _places.release()
