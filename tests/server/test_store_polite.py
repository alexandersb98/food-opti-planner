"""The polite fetcher, against a stubbed transport, a fake resolver and a fake
clock. Nothing here sleeps or opens a connection."""

import threading
from datetime import UTC, datetime

import httpx
import pytest

from server.page_fetch import PageFetcher, PageUnreadable, _DeadlineBackend, system_resolver
from server.stores import polite
from server.stores.errors import ProductNotFound, StoreUnavailable
from server.stores.polite import Pace, PoliteFetcher

ADDRESS = "93.184.216.34"
URL = "https://www.mathem.se/se/products/1-pasta/"
NOW = datetime(2026, 12, 28, 12, 0, 0, tzinfo=UTC)


def page(status=200, **headers):
    return httpx.Response(status, text="<p>hello</p>", headers={"Content-Type": "text/html", **headers})


def busy(status, retry_after=None):
    return page(status, **({} if retry_after is None else {"Retry-After": retry_after}))


def redirect(location):
    return httpx.Response(302, headers={"Location": location})


class Rig:
    """`starts` is when each request was sent, `sleeps` what was waited."""

    def __init__(self, *replies, addresses=(ADDRESS,), pace=None):
        self.time = 100.0
        self.starts: list[float] = []
        self.sleeps: list[float] = []
        self.requests: list[httpx.Request] = []
        self.lookups: list[str] = []
        self.replies = list(replies)
        self.addresses = list(addresses)
        self.fetcher = self.make(pace or Pace())

    def make(self, pace):
        return PoliteFetcher(
            "me@example.org", httpx.MockTransport(self.answer), self.resolve,
            clock=lambda: self.time, sleep=self.sleep, now=lambda: NOW, pace=pace,
        )  # fmt: skip

    def sleep(self, seconds):
        self.sleeps.append(seconds)
        self.time += seconds

    def resolve(self, host, port):
        self.lookups.append(host)
        return self.addresses

    def answer(self, request):
        self.starts.append(self.time)
        self.requests.append(request)
        reply = self.replies.pop(0) if self.replies else page()
        if isinstance(reply, Exception):
            raise reply
        return reply

    def fails(self, error, url=URL):
        with pytest.raises(error) as caught:
            self.fetcher.get(url)
        return caught.value


# --- who asks ---------------------------------------------------------------


def test_a_page_is_fetched_as_an_identified_bot():
    r = Rig()
    got = r.fetcher.get(URL)
    assert got.url == URL and got.html == "<p>hello</p>"
    (request,) = r.requests
    assert request.headers["User-Agent"] == "meal-planner-bot/1.0 (+me@example.org)"
    assert request.headers["Host"] == "www.mathem.se" and request.url.host == ADDRESS
    assert request.extensions["sni_hostname"] == "www.mathem.se"
    assert r.sleeps == []


@pytest.mark.parametrize("contact", ["a@b.se\r\nX-Evil: 1", "a@b.se\n", "a\x00b", "a\tb", "a\x7fb", "a\x85b", "å@b.se", "", "  "])
def test_a_contact_that_cannot_be_a_header_is_refused(contact):
    with pytest.raises(ValueError) as caught:
        PoliteFetcher(contact, httpx.MockTransport(lambda q: page()))
    assert contact.strip() == "" or contact not in str(caught.value)


# --- one host ---------------------------------------------------------------

ELSEWHERE = [
    "https://other.example/",
    "http://www.mathem.se/",
    "https://mathem.se/",
    "https://shop.www.mathem.se/",
    "https://www.mathem.se.evil.example/",
    "https://www.mathem.se./",
    "https://www.mathem.se:80/",
    "https://93.184.216.34/",
]


@pytest.mark.parametrize("url", ELSEWHERE)
def test_other_hosts_are_refused_before_a_lookup(url):
    r = Rig()
    assert r.fails(PageUnreadable, url).reason == "not_allowed_host"
    assert r.requests == [] and r.lookups == []


@pytest.mark.parametrize("url", ELSEWHERE)
def test_redirects_off_the_host_are_refused(url):
    r = Rig(redirect(url))
    assert r.fails(PageUnreadable).reason == "redirect_target"
    assert len(r.requests) == 1 and r.lookups == ["www.mathem.se"]


def test_user_info_is_still_refused():
    assert Rig().fails(PageUnreadable, "https://a:b@www.mathem.se/").reason == "userinfo"


def test_the_address_check_still_applies_to_the_allowed_host():
    r = Rig(addresses=[ADDRESS, "169.254.169.254"])
    assert r.fails(StoreUnavailable).reason == "unreachable"
    assert r.requests == []


def test_the_address_check_applies_after_a_redirect():
    r = Rig(redirect("/x"))
    r.fetcher._fetcher.resolver = lambda host, port: ["10.0.0.5"] if r.requests else [ADDRESS]
    assert r.fails(StoreUnavailable).reason == "unreachable"
    assert len(r.requests) == 1


def test_an_allowed_host_that_is_internal_is_still_refused():
    fetcher = PageFetcher(httpx.MockTransport(lambda q: page()), lambda h, p: [ADDRESS], allowed_host="localhost")
    with pytest.raises(PageUnreadable) as caught:
        fetcher.fetch("https://localhost/")
    assert caught.value.reason == "host_name"


# --- robots.txt -------------------------------------------------------------


@pytest.mark.parametrize("query", ["q=ost&filter_brand=x", "q=ost&filter%5Fbrand=x"])
def test_a_search_with_a_filter_is_not_fetched(query):
    url = f"https://www.mathem.se/se/search/products/?{query}"
    r = Rig()
    assert r.fails(PageUnreadable, url).reason == "robots"
    assert r.requests == []
    r = Rig(redirect(url))
    assert r.fails(PageUnreadable).reason == "robots"
    assert len(r.requests) == 1


def test_a_plain_search_is_fetched():
    Rig().fetcher.get("https://www.mathem.se/se/search/products/?q=kaffefilter")


# --- the pace ---------------------------------------------------------------


def test_requests_start_a_second_apart():
    r = Rig()
    r.fetcher.get(URL)
    r.time += 0.25
    r.fetcher.get(URL)
    r.time += 7
    r.fetcher.get(URL)
    assert r.starts == [100.0, 101.0, 108.0] and r.sleeps == [0.75]


def test_a_redirect_is_a_request_too():
    r = Rig(redirect("/x"), page())
    r.fetcher.get(URL)
    assert r.starts == [100.0, 101.0]


def test_a_failed_request_counts():
    r = Rig(page(404), page())
    r.fails(ProductNotFound)
    r.fetcher.get(URL)
    assert r.starts == [100.0, 101.0]


def test_two_threads_and_two_fetchers_share_one_pace():
    pace = Pace()
    r = Rig(pace=pace)
    fetchers = [r.fetcher, r.make(pace)]
    inside = threading.Event()
    release = threading.Event()
    waiting = threading.Event()
    plain_answer = r.answer

    def held_answer(request):
        reply = plain_answer(request)
        inside.set()
        assert release.wait(10)
        return reply

    fetchers[0]._fetcher.transport._inner = httpx.MockTransport(held_answer)

    def second():
        waiting.set()
        fetchers[1].get(URL)

    threads = [threading.Thread(target=fetchers[0].get, args=(URL,)), threading.Thread(target=second)]
    threads[0].start()
    assert inside.wait(10)
    threads[1].start()
    assert waiting.wait(10)
    assert pace.lock.locked() and len(r.starts) == 1  # the second waits for the first
    release.set()
    for thread in threads:
        thread.join(10)
    assert r.starts == [100.0, 101.0]


def test_the_pace_is_the_process_s_unless_a_test_gives_one():
    made = [PoliteFetcher("me@example.org", httpx.MockTransport(lambda q: page())) for _ in range(2)]
    assert made[0]._pace is made[1]._pace is polite._process_pace


# --- backing off ------------------------------------------------------------


@pytest.mark.parametrize("status", [429, 500, 502, 503, 504])
def test_a_second_try_after_five_seconds(status):
    r = Rig(busy(status), page())
    assert r.fetcher.get(URL).html == "<p>hello</p>"
    assert r.starts == [100.0, 105.0]


@pytest.mark.parametrize(("status", "reason"), [(429, "blocked"), (500, "unreachable"), (503, "unreachable")])
def test_only_one_second_try(status, reason):
    r = Rig(busy(status), busy(status))
    assert r.fails(StoreUnavailable).reason == reason
    assert len(r.requests) == 2


@pytest.mark.parametrize(
    ("value", "start"),
    [
        ("12", 112.0),
        ("30", 130.0),
        ("0", 101.0),  # the pace still holds
        ("Mon, 28 Dec 2026 12:00:20 GMT", 120.0),
        ("Mon, 28 Dec 2026 11:00:00 GMT", 101.0),
        ("soon", 105.0),
        ("-3", 105.0),
        ("1.5", 105.0),
        ("", 105.0),
        ("Mon, 99 Dec 2026 12:00:20 GMT", 105.0),
    ],
)
def test_retry_after_is_waited_for(value, start):
    r = Rig(busy(429, value), page())
    r.fetcher.get(URL)
    assert r.starts == [100.0, start]


@pytest.mark.parametrize("value", ["31", "9" * 5000, "Mon, 28 Dec 2026 12:00:31 GMT", "Fri, 31 Dec 9999 23:59:59 GMT"])
@pytest.mark.parametrize(("status", "reason"), [(429, "blocked"), (503, "unreachable")])
def test_a_long_retry_after_is_not_waited_for(value, status, reason):
    r = Rig(busy(status, value))
    assert r.fails(StoreUnavailable).reason == reason
    assert len(r.requests) == 1 and r.sleeps == []


def test_the_second_answer_decides():
    r = Rig(busy(503), page(404))
    r.fails(ProductNotFound)


# --- left alone -------------------------------------------------------------


def blocked_until(r, seconds):
    """That nothing is sent until so long after the last answer, by a second
    fetcher either, and that both work again then."""
    answered, sent = r.time, len(r.requests)
    fetchers = [r.fetcher, r.make(r.fetcher._pace)]
    for later in (0, seconds / 2, seconds - 0.5):
        r.time = answered + later
        for fetcher in fetchers:
            with pytest.raises(StoreUnavailable) as caught:
                fetcher.get(URL)
            assert caught.value.reason == "blocked"
    assert len(r.requests) == sent and all(fetcher.is_left_alone() for fetcher in fetchers)
    slept = len(r.sleeps)
    r.time = answered + seconds
    for fetcher in fetchers:
        assert not fetcher.is_left_alone()
        fetcher.get(URL)
    assert len(r.requests) == sent + 2 and len(r.sleeps) == slept + 1  # the pace between the two


@pytest.mark.parametrize(
    ("value", "seconds"),
    [
        ("60", 60),
        ("3600", 3600),
        ("86400", 3600),
        ("9" * 5000, 3600),
        ("Mon, 28 Dec 2026 12:20:00 GMT", 1200),
        ("Fri, 31 Dec 9999 23:59:59 GMT", 3600),
        (None, 600),
        ("soon", 600),
    ],
)
def test_after_forbidden_the_store_is_left_alone(value, seconds):
    r = Rig(busy(403, value))
    assert r.fails(StoreUnavailable).reason == "blocked"
    blocked_until(r, seconds)


@pytest.mark.parametrize(
    ("replies", "seconds"),
    [
        ([busy(429, "3600")], 3600),
        ([busy(429), busy(429)], 600),
        ([busy(429, "20"), busy(429, "90")], 90),  # the last answer decides
        ([busy(503), page(403)], 600),
    ],
)
def test_after_too_many_requests_the_store_is_left_alone(replies, seconds):
    r = Rig(*replies)
    assert r.fails(StoreUnavailable).reason == "blocked"
    assert len(r.requests) == len(replies)
    blocked_until(r, seconds)


@pytest.mark.parametrize("value", ["0", "Mon, 28 Dec 2026 11:00:00 GMT"])
def test_a_retry_after_that_has_passed_holds_nothing_back(value):
    r = Rig(busy(403, value))
    r.fails(StoreUnavailable)
    r.fetcher.get(URL)
    assert r.starts == [100.0, 101.0]


@pytest.mark.parametrize("replies", [[busy(429), page()], [busy(503, "3600")], [page(404)], [httpx.ReadTimeout("x")]])
def test_other_trouble_does_not_hold_the_next_call_back(replies):
    r = Rig(*replies)
    try:
        r.fetcher.get(URL)
    except (StoreUnavailable, ProductNotFound):
        pass
    r.fetcher.get(URL)
    assert len(r.requests) == len(replies) + 1


def test_a_call_that_waited_for_the_one_that_was_refused_sends_nothing():
    r = Rig()
    started = threading.Event()
    waiting = threading.Event()

    def refuse(request):
        r.answer(request)
        assert waiting.wait(10)
        return page(403)

    r.fetcher._fetcher.transport._inner = httpx.MockTransport(refuse)
    reasons = []

    def call(ready):
        ready.set()
        try:
            r.fetcher.get(URL)
        except StoreUnavailable as exc:
            reasons.append(exc.reason)

    first = threading.Thread(target=call, args=(started,))
    first.start()
    while not r.requests:
        assert first.is_alive()
    second = threading.Thread(target=call, args=(waiting,))
    second.start()
    for thread in (first, second):
        thread.join(10)
    assert reasons == ["blocked", "blocked"] and len(r.requests) == 1


# --- other answers ----------------------------------------------------------


@pytest.mark.parametrize("status", [404, 410])
def test_not_found_is_not_tried_again(status):
    r = Rig(page(status))
    r.fails(ProductNotFound)
    assert len(r.requests) == 1


def test_forbidden_is_blocked_at_once():
    r = Rig(page(403))
    assert r.fails(StoreUnavailable).reason == "blocked"
    assert len(r.requests) == 1


@pytest.mark.parametrize("error", [httpx.ReadTimeout("x"), httpx.ConnectTimeout("x"), httpx.ConnectError("x"), OSError("x")])
def test_timeouts_and_network_errors_are_unreachable(error):
    r = Rig(error)
    assert r.fails(StoreUnavailable).reason == "unreachable"
    assert len(r.requests) == 1


def test_a_name_without_an_address_is_unreachable():
    assert Rig(addresses=[]).fails(StoreUnavailable).reason == "unreachable"


@pytest.mark.parametrize(
    ("reply", "reason"), [(page(400), "status"), (httpx.Response(200, json={}), "not_html")]
)
def test_a_page_of_the_wrong_kind_is_about_that_page(reply, reason):
    assert Rig(reply).fails(PageUnreadable).reason == reason


def test_the_lock_is_free_after_a_failure():
    r = Rig(page(403))
    r.fails(StoreUnavailable)
    assert not r.fetcher._pace.lock.locked()


def test_close_closes_the_transport():
    class Transport(httpx.BaseTransport):
        closed = 0

        def close(self):
            self.closed += 1

    transport = Transport()
    PoliteFetcher("me@example.org", transport, pace=Pace()).close()
    assert transport.closed == 1


def test_the_default_transport_keeps_the_deadline_and_the_resolver():
    fetcher = PoliteFetcher("me@example.org")
    assert isinstance(fetcher._fetcher.transport._inner._pool._network_backend, _DeadlineBackend)
    assert fetcher._fetcher.resolver is system_resolver
    fetcher.close()


# --- what PageUnreadable carries ---------------------------------------------


@pytest.mark.parametrize("retry_after", [None, "7", "Mon, 28 Dec 2026 12:00:20 GMT"])
def test_a_refused_status_carries_the_status_and_retry_after(retry_after):
    fetcher = PageFetcher(httpx.MockTransport(lambda q: busy(503, retry_after)), lambda h, p: [ADDRESS])
    with pytest.raises(PageUnreadable) as caught:
        fetcher.fetch("http://recipes.example/")
    assert (caught.value.status, caught.value.retry_after) == (503, retry_after)
    assert str(caught.value) == "status"


def test_other_refusals_carry_neither():
    exc = PageUnreadable("timeout")
    assert exc.status is None and exc.retry_after is None
