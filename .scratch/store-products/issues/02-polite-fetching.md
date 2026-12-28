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

Status: ready-for-agent

- [ ] The existing `test_page_fetch.py` passes unchanged
- [ ] Tests with a stub transport and a fake clock: spacing of one second, also from two threads; each status above; both forms of `Retry-After`; the long one that is not waited for
- [ ] A redirect to another host, to http and to a subdomain are each refused
- [ ] No test sleeps for real or opens a connection
