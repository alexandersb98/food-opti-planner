# 12: Refreshing products, one batch per call (server)

**What to build:** One call reads the pages of up to 10 accepted products that are due and updates price, availability and nutrition. The browser repeats it (ticket 16).

Spec: decisions 10 and 11; "Fetching from Mathem", Refresh and unreadable pages.

- `POST /api/products/refresh`, body `force`, `cutoff` and `skip`; answer as in the README's Shared interfaces, plus `cutoff` and `rematch`. Same 503 and 409 as ticket 11.
- Due: accepted by at least one ingredient, and `fetched_at` empty or before the cutoff. The cutoff is 7 days ago, or now with `force`. The first answer gives it and the browser sends it back, so a forced run ends.
- A page read: `products.apply_page` (from ticket 05) replaces the values, sets `fetched_at` and clears `removed_at`. A nutrient that is gone from the page loses its value.
- `ProductNotFound`: set `removed_at` and `fetched_at`, keep all other values, and clear `products_searched_at` on the ingredients that have it as default. Their ids are answered in `rematch`. Only the first time: a product already marked as removed changes nothing.
- A page that can't be read, or a page about another product: change nothing, and put the id in `failed`. If none of the call's pages could be read, `stopped` is `unreadable`.
- `StoreUnavailable`: stop, keeping what was done. Nothing is marked as removed.
- The default never changes here.

Blocked by: 05

Status: ready-for-agent

- [ ] Tests: price change; sold out; removed, and removed again; back after being removed; network error; unreadable page; a run where all are unreadable
- [ ] Tests: 23 due products take three calls; a forced run ends; `skip` is respected
- [ ] A saved plan and a product that is only suggested are untouched
