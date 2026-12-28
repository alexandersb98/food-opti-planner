# 18: Gaps between the tickets

**What to build:** What a review of the whole feature found before its first use: places where the app looks finished but silently isn't.

- **Unmapped nutrition is said.** At first only Mathem's Price fills an attribute, so an accepted product gives its price and nothing else until the user maps the nutrients. The Products page and an ingredient's Products section say so in one line while no nutrient column is mapped, with a link to Mathem's mapping page, and the Products page no longer claims that nutrition comes from the products then. Nothing is mapped by itself: the spec leaves that to the user.
- **Which attribute the price fills is said** on the Products page, by name ("Prices fill Cost"), with the same link. Someone whose own price attribute has another name otherwise gets two costs without knowing. If Price fills nothing, it says that. The README's text about Cost gets the way out: map Price to the old attribute, then delete the new one.
- **No longer sold stays in view.** Every ingredient whose default product is removed is listed under No longer sold, whether a replacement has been searched for or not, and counts in what Contents shows, until the user has dealt with it (another default, the product removed, or another way the page already has). An ingredient that was searched without a result says so on its row. Only never searched ones are searched automatically, as now.
- **Columns added later arrive.** `ensure_mathem` adds the columns of `MATHEM_COLUMNS` that an existing source lacks, unmapped. It changes nothing else: not a mapping, and not a Cost the user deleted.
- **The store's request to be left alone is remembered** for the whole process. After an answer that ends in `StoreUnavailable("blocked")`, no request is sent until the time in `Retry-After` has passed (at most 1 hour), or 10 minutes if there is none or it can't be read; calls in the meantime fail at once with the same error.
- After suggestions are accepted, Refresh prices names the right number of products without the page being opened again.
- Remove, while Mathem is off, says that the product can't be accepted again until it is on.

Blocked by: 16

Status: done

- [x] Server tests: missing columns are added once, also with two starts at the same time; mappings and a deleted Cost stay
- [x] Server tests: after 403 and 429, no request until the time has passed, for another fetcher too; a request afterwards
- [x] Server and app tests: a removed default, searched and not searched, is listed and counted until it is dealt with
- [x] App tests: the lines about nutrition and price, mapped and unmapped, and the two smaller texts
- [x] Checked in the browser at 390 and 1280 px, in light and dark

## Can wait

From the same review, not part of this ticket:

- Refresh prices can be pressed again and again, and reads every product each time.
- Accepting a product doesn't say when its nutrition can't be used, as for a pepper counted in pieces; the ingredient's page does.
- Without a match shows 20 at a time in name order. With 150 ingredients, search, "used in recipes" first, or marking several would help.
- A known price of 0, such as tap water's, marks a total as generic.
- The order of prices is written in three places: `values_in_use._price`, `product_matching._unit_to_convert` and `web/src/products.ts`.

## Comments

- **No longer sold** is now every ingredient whose default the store has removed, also one with suggestions, which was under To review before. Their group is `to_review`, so the counts on the page and in the Contents agree. Turning the suggestions down, or accepting one and keeping the old default, doesn't take an ingredient off the list; another default, removing the product, No product needed, or the store having the product again does.
- `counts.never_searched` leaves them out, though Find products still takes those not searched for since. The browser adds them for its number (`isUnsearched` in `reviewRows.ts`).
- The Products page's introduction names neither price nor nutrition any more. The line below it (`MathemFills.tsx`) says what they fill, from `GET /api/data-sources/mathem` (`useMathemMapping`). On a server where Mathem was never on that answers 404, and nothing is said.
- After the user's answers, once none is on its way, the page reads the review again and takes only `accepted` from it (`useAccepted.ts`). The browser can't count that itself, as a product may be accepted for an ingredient it doesn't list.
- **Left alone:** the time is in the process's memory (`Pace.blocked_until`), so a restart forgets it. A `Retry-After` of 0, or a time that has passed, holds nothing back. A 5xx is no refusal, whatever its `Retry-After` says.
- **What Find products takes** is `product_review.DUE`: not searched for, and open by the same rule as the page's groups. So an ingredient whose removed default was dealt with before a search is not searched for, also when it is asked for by id or dealt with during its search. Search again works for any.
- `Store.is_left_alone()` says that the store refused us and the time hasn't passed. Find products, and the search for a new ingredient, then answer `stopped: "blocked"` without asking the AI.
- A row whose removed default was kept beside a newly accepted product offers "Open the ingredient", as it still counts and only that page can change the default.
- The line on what Mathem's columns fill is read again with the page's list.
- Columns that are added later come unmapped, also Price if a source ever lacked it.

Not verified: a real store or AI, Safari, and a real screen reader.
