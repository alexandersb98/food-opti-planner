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

Status: done

- [x] Tests: price change; sold out; removed, and removed again; back after being removed; network error; unreadable page; a run where all are unreadable
- [x] Tests: 23 due products take three calls; a forced run ends; `skip` is respected
- [x] A saved plan and a product that is only suggested are untouched

## Comments

**For ticket 16**
- A run: post `{force}`, then post `{force, cutoff, skip}` with the first answer's `cutoff` as it is and every id in `failed` so far. It is over when `remaining` is 0 or `stopped` is set. `remaining` leaves out the failed and the skipped, so the total for the progress is `done` + `failed` + `remaining` of the first answer.
- `done` counts removed products too, and `removed` those newly marked as no longer sold. `rematch` holds ingredients, and only those that had the product as default.
- `stopped: "unreadable"` is about one call. The last call of a long run may hold one product, and stop with it. "Mathem's site may have changed" is only true when nothing in the whole run was read.
- `stopped` is `unreachable`, `blocked` or `unreadable`; 409 has the type `already_running`, 503 `store_not_configured`.

**How it works**
- A product already marked as removed that is still gone changes nothing but `fetched_at`. Without that a forced run would never end.
- The products due are taken in random order. Ten that never read, or one that always times out, end a run; in a fixed order every later run would end at the same place, and the rest would never be refreshed.
- Each page is stored before the next is fetched, so whatever ends a call keeps the pages before it. An unexpected error in the reader counts as a page that can't be read.
- **A changed site.** Products the store no longer has are marked once a page of the same call was read, or at the call's end if fewer than 5 (`ALL_GONE`) wait. Else none is marked or searched again, they stay in `remaining`, and `stopped` is `unreadable`, also if the store then went down. Pages that can't be read prove nothing, and products marked before don't count.
- No page is started after 240 seconds in a call (`MAX_SECONDS`); the rest stays in `remaining` with `stopped` null.
- A product whose page an accept read after the refresh was told it is gone is not marked.
- A cutoff in the future counts as now, and one without a zone is refused (422). With a cutoff, `force` has no effect.
- A product that loses its last ingredient while its page is read is still updated.
- The lock is the process's own (`threading.Lock` from ticket 05), as Cloud Run runs one instance. During a deploy two instances can overlap, and could then each have a run.

**Left as it is**
- Up to 4 products due on their own that all answer 404 are marked, also if the site has changed. The next page that is read, or a fresh hit in ticket 11, clears the mark.
- Five or more that really are gone, and are the only ones due, stay due and give `unreadable` until another page is read in the same call, at the latest when the others are due again.
