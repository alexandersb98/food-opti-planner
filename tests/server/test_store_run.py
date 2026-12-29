"""The lock that keeps matching and refresh runs to one at a time."""

import threading
from time import monotonic

import pytest

from server.store_run import MAX_WAITING, AlreadyRunning, only_run


def test_a_second_run_is_refused_and_the_first_keeps_the_lock():
    lock = threading.Lock()
    with only_run(lock):
        with pytest.raises(AlreadyRunning):
            with only_run(lock):
                pytest.fail("two runs at once")
        assert lock.locked()
    assert not lock.locked()


@pytest.mark.parametrize("error", [RuntimeError, KeyboardInterrupt])
def test_whatever_ends_a_run_lets_go(error):
    lock = threading.Lock()
    with pytest.raises(error):
        with only_run(lock):
            raise error
    assert not lock.locked()


class Watched:
    """A lock that says when someone starts to wait for it."""

    def __init__(self):
        self.lock, self.waiting = threading.Lock(), threading.Semaphore(0)

    def acquire(self, blocking=True, timeout=-1):
        if timeout > 0:
            self.waiting.release()
        return self.lock.acquire(blocking, timeout)

    def release(self):
        self.lock.release()


def test_one_that_waits_starts_when_the_first_is_done():
    lock, done = Watched(), []

    def wait():
        with only_run(lock, wait=10):
            done.append("second")

    second = threading.Thread(target=wait)
    with only_run(lock):
        second.start()
        assert lock.waiting.acquire(timeout=10)
        done.append("first")
    second.join(timeout=10)
    assert done == ["first", "second"]
    assert lock.acquire(blocking=False)


def test_it_says_how_long_it_waited():
    lock = threading.Lock()
    with only_run(lock, wait=10) as waited:
        assert waited == 0
    lock.acquire()
    timer = threading.Timer(0.2, lock.release)
    timer.start()
    with only_run(lock, wait=10) as waited:
        assert 0.1 < waited < 5
    timer.join()


def test_waiting_ends():
    lock = threading.Lock()
    with only_run(lock):
        start = monotonic()
        with pytest.raises(AlreadyRunning):
            with only_run(lock, wait=0.05):
                pytest.fail("two runs at once")
        assert 0.04 < monotonic() - start < 5


def test_only_a_few_wait_as_each_takes_one_of_the_servers_threads():
    lock, refused = Watched(), []

    def wait():
        try:
            with only_run(lock, wait=10):
                pass
        except AlreadyRunning:
            refused.append(True)

    waiting = [threading.Thread(target=wait) for _ in range(MAX_WAITING)]
    with only_run(lock):
        for thread in waiting:
            thread.start()
        for _ in waiting:
            assert lock.waiting.acquire(timeout=10)
        start = monotonic()
        with pytest.raises(AlreadyRunning):
            with only_run(lock, wait=10):
                pytest.fail("two runs at once")
        assert monotonic() - start < 5
    for thread in waiting:
        thread.join(timeout=10)
    assert refused == []
    with only_run(lock):  # and those that waited have left their places
        with pytest.raises(AlreadyRunning):
            with only_run(lock, wait=0.01):
                pytest.fail("two runs at once")
        assert lock.waiting.acquire(blocking=False)
