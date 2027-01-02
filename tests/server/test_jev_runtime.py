import httpx

from server.app import create_app
from server.jev.client import HttpJev
from server.jev.fake import FakeJev
from server.jev_runtime import open_jev

from .conftest import logged_in_client


def test_jev_is_off_without_a_key(make_settings):
    assert open_jev(make_settings()) == (None, None)
    assert create_app(make_settings()).state.jev is None


def test_a_key_gives_the_real_jev_and_what_closes_it(make_settings):
    jev, close = open_jev(make_settings(jev_api_key="sekrit", jev_model="jev-1.14.0"))
    assert isinstance(jev, HttpJev)
    assert jev.model == "jev-1.14.0"
    close()
    assert jev.client.is_closed


def test_the_fake_needs_no_key_and_wins_over_one(make_settings):
    for key in ("", "sekrit"):
        jev, close = open_jev(make_settings(jev_fake=True, jev_api_key=key))
        assert isinstance(jev, FakeJev)
        assert close is None


def test_the_app_holds_the_jev_and_the_lock_of_a_run(make_settings):
    app = create_app(make_settings(jev_fake=True))
    assert isinstance(app.state.jev, FakeJev)
    assert app.state.label_run.acquire(blocking=False)
    assert not app.state.label_run.acquire(blocking=False)  # one run at a time


def test_the_app_closes_the_jev_it_made_and_leaves_a_given_one(database_url, web_dist):
    with logged_in_client(database_url, web_dist, jev_api_key="sekrit") as client:
        made = client.app.state.jev
    assert made.client.is_closed

    given = HttpJev("sekrit", client=httpx.Client())
    with logged_in_client(database_url, web_dist, jev=given, jev_fake=True) as client:
        assert client.app.state.jev is given
    assert not given.client.is_closed
    given.close()
