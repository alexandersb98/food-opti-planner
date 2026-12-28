import threading

import pytest

from server import store_run


def test_only_one_run_holds_the_lock():
    lock = threading.Lock()
    with store_run.hold(lock):
        with pytest.raises(store_run.AlreadyRunning):
            with store_run.hold(lock):
                pytest.fail("two runs at once")
        assert lock.locked()  # the refused one did not let go of it
    assert not lock.locked()


@pytest.mark.parametrize("error", [RuntimeError, KeyboardInterrupt, SystemExit])
def test_the_lock_is_released_however_the_run_ends(error):
    lock = threading.Lock()
    with pytest.raises(error):
        with store_run.hold(lock):
            raise error
    with store_run.hold(lock):
        pass
