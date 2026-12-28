"""Fetch Mathem's pages politely (store products spec, "Fetching from Mathem").

`PoliteFetcher` is a `PageFetcher` that may only reach `HOST`, says who it is,
starts at most one request a second and backs off when asked to. Once the store
refuses it, nothing is sent for a while, whoever asks. The pace is
kept at the transport, so redirects and further addresses count as requests
too, and so does the `robots.txt` rule."""

import logging
import re
import threading
import time
from collections.abc import Callable
from datetime import UTC, datetime
from email.utils import parsedate_to_datetime
from urllib.parse import unquote

import httpx

from ..page_fetch import FetchedPage, PageFetcher, PageUnreadable, Resolver
from .errors import ProductNotFound, StoreUnavailable

log = logging.getLogger(__name__)

HOST = "www.mathem.se"
SECONDS_BETWEEN_REQUESTS = 1.0
DEFAULT_BACKOFF_SECONDS = 5.0
MAX_BACKOFF_SECONDS = 30.0
# How long the store is left alone once it has refused us: as long as it says,
# up to the second number, or the first when it doesn't say.
DEFAULT_BLOCK_SECONDS = 600.0
MAX_BLOCK_SECONDS = 3600.0

_UNREACHABLE = ("timeout", "network", "unresolved", "refused_address")


class Pace:
    """When the last request started, until when the store is left alone, and
    the lock a fetch holds from its start to its end, back-off included."""

    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.last_start: float | None = None
        self.blocked_until: float | None = None


_process_pace = Pace()  # one for the whole process, however many fetchers there are


class _PoliteTransport(httpx.BaseTransport):
    """Every request waits for its turn; one that robots.txt disallows is not sent."""

    def __init__(
        self, inner: httpx.BaseTransport, pace: Pace, clock: Callable[[], float], sleep: Callable[[float], None]
    ):
        self._inner = inner
        self._pace = pace
        self._clock = clock
        self._sleep = sleep

    def handle_request(self, request: httpx.Request) -> httpx.Response:
        if _disallowed(request.url):
            raise PageUnreadable("robots")
        if self._pace.last_start is not None:
            wait = self._pace.last_start + SECONDS_BETWEEN_REQUESTS - self._clock()
            if wait > 0:
                self._sleep(wait)
        self._pace.last_start = self._clock()
        return self._inner.handle_request(request)

    def close(self) -> None:
        self._inner.close()


class PoliteFetcher:
    """`clock` is monotonic; `now` is the time of day, for a `Retry-After` that
    is a date. These, `pace`, `transport` and `resolver` are for tests."""

    def __init__(
        self,
        contact: str,
        transport: httpx.BaseTransport | None = None,
        resolver: Resolver | None = None,
        *,
        clock: Callable[[], float] = time.monotonic,
        sleep: Callable[[float], None] = time.sleep,
        now: Callable[[], datetime] = lambda: datetime.now(UTC),
        pace: Pace | None = None,
    ):
        # Printable ASCII is what a header can carry; a line break would add a header.
        if not contact.strip() or not re.fullmatch(r"[\x20-\x7e]+", contact):
            raise ValueError("The contact for the store must be printable ASCII text")
        self._pace = pace or _process_pace
        self._clock = clock
        self._sleep = sleep
        self._now = now
        self._fetcher = PageFetcher(
            transport,
            resolver,
            clock=clock,
            user_agent=f"meal-planner-bot/1.0 (+{contact})",
            allowed_host=HOST,
        )
        self._fetcher.transport = _PoliteTransport(self._fetcher.transport, self._pace, clock, sleep)

    def close(self) -> None:
        self._fetcher.close()

    def is_left_alone(self) -> bool:
        """Whether the store refused us and the time to wait hasn't passed."""
        until = self._pace.blocked_until
        return until is not None and self._clock() < until

    def get(self, url: str) -> FetchedPage:
        """The page. Raises `ProductNotFound`, `StoreUnavailable`, or
        `PageUnreadable` when only this page is the problem: its URL is refused,
        it redirects elsewhere, or what came is not a page we read. While the
        store is left alone it raises `StoreUnavailable("blocked")` at once."""
        with self._pace.lock:
            if self.is_left_alone():
                raise StoreUnavailable("blocked")
            try:
                return self._fetcher.fetch(url)
            except PageUnreadable as exc:
                wait = self._backoff(exc)
                if wait is None:
                    raise self._failure(exc) from None
                log.info("store answered %s, trying again in %.0f s", exc.status, wait)
            self._sleep(wait)
            try:
                return self._fetcher.fetch(url)
            except PageUnreadable as exc:
                raise self._failure(exc) from None

    def _failure(self, exc: PageUnreadable) -> Exception:
        """What a call that ends with `exc` raises. After a refusal the whole
        process leaves the store alone."""
        error = _store_error(exc)
        if isinstance(error, StoreUnavailable) and error.reason == "blocked":
            wait = _retry_after_seconds(exc.retry_after, self._now())
            wait = DEFAULT_BLOCK_SECONDS if wait is None else min(wait, MAX_BLOCK_SECONDS)
            self._pace.blocked_until = self._clock() + wait
            log.warning("store answered %s, leaving it alone for %.0f s", exc.status, wait)
        return error

    def _backoff(self, exc: PageUnreadable) -> float | None:
        """Seconds to wait before the second try, or None for no second try."""
        if exc.status is None or not (exc.status == 429 or exc.status >= 500):
            return None
        wait = _retry_after_seconds(exc.retry_after, self._now())
        if wait is None:
            return DEFAULT_BACKOFF_SECONDS
        return wait if wait <= MAX_BACKOFF_SECONDS else None


def _disallowed(url: httpx.URL) -> bool:
    """Mathem's robots.txt disallows search URLs with `filter_`."""
    target = unquote(url.raw_path.decode("ascii"))
    return "/search" in target and "filter_" in target


def _retry_after_seconds(value: str | None, now: datetime) -> float | None:
    """`Retry-After` as seconds from `now`, never negative; None when it is
    missing or is neither a number of seconds nor a date."""
    text = (value or "").strip()
    if re.fullmatch(r"[0-9]+", text):
        return float(text)  # inf when absurdly long
    try:
        when = parsedate_to_datetime(text)
        if when.tzinfo is None:
            when = when.replace(tzinfo=UTC)
        return max(0.0, (when - now).total_seconds())
    except (ValueError, TypeError, IndexError, OverflowError):
        return None


def _store_error(exc: PageUnreadable) -> Exception:
    if exc.status in (404, 410):
        return ProductNotFound()
    if exc.status in (403, 429):
        return StoreUnavailable("blocked")
    if exc.reason in _UNREACHABLE or (exc.status is not None and exc.status >= 500):
        return StoreUnavailable("unreachable")
    return exc
