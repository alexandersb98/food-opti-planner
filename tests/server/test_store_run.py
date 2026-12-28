"""The lock that keeps matching and refresh runs to one at a time."""

import threading

import pytest

from server.store_run import AlreadyRunning, only_run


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
