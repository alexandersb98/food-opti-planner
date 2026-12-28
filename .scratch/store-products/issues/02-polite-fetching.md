# 02: Polite fetching from one host

**What to build:** A fetcher the store reader can trust: only `https://www.mathem.se`, at most one request a second, identified as a bot, and backing off when asked to. Nothing in the app uses it yet.

Spec: "Fetching from Mathem", first three bullets.

- `PageFetcher` in `server/page_fetch.py` already has the address checks, time, size and redirect limits. Give it a user agent and an optional allowed host (default: today's behaviour, so recipe import does not change). With an allowed host, every hop, redirects included, must be https to exactly that host.
- `PageUnreadable` also carries the HTTP status and the `Retry-After` value (seconds or a date), when there are any.
- `PoliteFetcher` as in the README's Shared interfaces, with an injected clock and sleep. One lock for the whole process, so two requests at once still make one fetch a second.
- User agent: `meal-planner-bot/1.0 (+<contact>)`. A contact with control characters is refused when the fetcher is made.
- 429 or 5xx: wait for `Retry-After`, or 5 seconds without one, then try once more. If `Retry-After` is over 30 seconds, don't wait. Then `StoreUnavailable("blocked")` for 429 and 403, `StoreUnavailable("unreachable")` for 5xx, timeouts and network errors. 404 and 410 are `ProductNotFound`, without a retry.
- `robots.txt` disallows search URLs with `filter_`: refuse to fetch one.

Blocked by: none

Status: done

- [x] The existing `test_page_fetch.py` passes unchanged
- [x] Tests with a stub transport and a fake clock: spacing of one second, also from two threads; each status above; both forms of `Retry-After`; the long one that is not waited for
- [x] A redirect to another host, to http and to a subdomain are each refused
- [x] No test sleeps for real or opens a connection

## Comments

- `get` raises a third error, `PageUnreadable`, for a problem with one page: a refused URL (`not_allowed_host`, `robots`, ...), a redirect off the site, not HTML, too large, or a 4xx other than 403, 404, 410 and 429. 05 must catch it (it fits `StoreUnreadable`), 11 and 12 count it as a failed page and don't end the run. A search phrase that contains `filter_` ends here too.
- A timeout, a network error, a name that doesn't resolve and a refused address are `StoreUnavailable("unreachable")`, without a second try.
- One fetch at a time in the whole process: the lock is held from start to end, also while backing off. A `get` can therefore take up to about 50 seconds (10 + 30 + 10), and another one waits for it.
- Redirects and connection attempts to further addresses count as requests in the pace. Their waiting is part of the fetch's 10 seconds.
- A `Retry-After` over 30 seconds is not remembered: the next `get` asks again. A run that stops on `StoreUnavailable` respects it; the browser should not start a new one by itself.
- The contact must be printable ASCII and not blank, otherwise `PoliteFetcher(contact)` raises `ValueError`, whose message leaves the contact out.
- Tests that go through `PoliteFetcher` pass their own `pace=Pace()` with a fake clock, as `tests/server/test_store_polite.py` does.

**From the review (nothing blocking, left as they are)**
- The one-second pace counts from the start of a connection attempt, so two GETs can reach the site slightly closer together than a second.
- No test shows a second thread waiting during a back-off. Add one if `PoliteFetcher.get` is changed.
- A long `Retry-After` is not remembered, so a run must really end on `StoreUnavailable` (tickets 11 and 12).
