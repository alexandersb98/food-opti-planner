"""Mathem over the polite fetcher: callers see only the errors `Store` names."""

import httpx
import pytest

from server import store_runtime
from server.stores.base import StoreUnreadable
from server.stores.errors import ProductNotFound, StoreUnavailable
from server.stores.polite import Pace, PoliteFetcher

from .conftest import settings_with

URL = "https://www.mathem.se/se/products/11-x/"


def store(reply):
    fetcher = PoliteFetcher(
        "someone@example.com", httpx.MockTransport(lambda request: reply), lambda host, port: ["93.184.216.34"],
        pace=Pace(), clock=lambda: 0.0, sleep=lambda seconds: None,
    )
    return store_runtime.mathem_store(fetcher)


@pytest.mark.parametrize("reply, error", [
    (httpx.Response(404), ProductNotFound),
    (httpx.Response(403), StoreUnavailable),
    (httpx.Response(200, json={}), StoreUnreadable),  # the fetcher's PageUnreadable
    (httpx.Response(302, headers={"Location": "https://elsewhere.example/"}), StoreUnreadable),
    (httpx.Response(200, html="<p>changed</p>"), StoreUnreadable),
])  # fmt: skip
def test_a_page_that_fails_is_one_of_three_errors(reply, error):
    with pytest.raises(error):
        store(reply).product(URL)


def test_the_store_says_when_it_is_left_alone():
    mathem = store(httpx.Response(403))
    assert not mathem.is_left_alone()
    with pytest.raises(StoreUnavailable):
        mathem.product(URL)
    assert mathem.is_left_alone()


def test_closing_closes_the_fetcher(monkeypatch):
    closed = []
    monkeypatch.setattr(PoliteFetcher, "close", lambda self: closed.append(self))
    _, close = store_runtime.open_store(settings_with(mathem_contact="someone@example.com"))
    assert close is not None
    close()
    assert len(closed) == 1
    assert store_runtime.open_store(settings_with()) == (None, None)
