# 17: End-to-end flow, sample data, settings and docs

**What to build:** The whole feature is proved in the built container, can be deployed with one setting, and is described where the user and later agents look.

Spec: "Testing", the end-to-end flow; the introduction to the Decisions (the change to the main design).

- `web/e2e/catalog.e2e.ts`: find products, accept, see a recipe's cost, compose with a cost goal. CI's container gets `STORE_FAKE=true` beside the fake AI. Nothing contacts Mathem.
- `web/scripts/sample-data.ts`: with the fake store on, a few accepted products, one waiting for review and one unpriced ingredient. The seed must accept a catalogue that holds only the Cost attribute made at startup, which it now refuses as not empty.
- Deploy job: pass `MATHEM_CONTACT` when the repository variable is set and remove it when not, as for `AI_MODEL`; refuse `STORE_FAKE`. `docs/deploy.md` and `README.md` explain the setting, and that the contact is sent to Mathem with every request.
- Amend decision #32 in the main design document to match the spec's decisions 5, 6 and 9, and set the spec's status to built. Update `future-features.md`.
- Try it once against the real site, on the owner's say-so and with their contact: one search, one product, one refresh. Note under Comments what differed from the fixtures, without copying any of the site's content.

Blocked by: 10, 13, 16

Status: done

- [ ] The end-to-end test passes in CI, and the older steps in it still do
- [x] Sample data on a fresh database with and without the fake store
- [x] The workflow lint passes; `STORE_FAKE` in a deploy fails the job
- [x] Every row of the spec's Errors table has a test somewhere; list where under Comments

## Comments

**Checked, and not checked**
- The end-to-end flow passes against the built app (not in its container, as there was no Docker here) with the fake store, on SQLite and on Postgres 16, and without the fake store on SQLite. Its first box is ticked once CI has run it.
- The deploy step's shell was run with fake values and a stub in place of `gcloud`, and its flags were read back with gcloud's own parser: contacts with spaces, commas, `@`, `+`, `=` and quotes arrive whole. No deploy was made.

**End to end.** `catalog.e2e.ts` has a second, short test for the products (9 s; the first takes about 90 s). It makes its own ingredients and recipe through the API. It is skipped without the fake store, but not in CI, where a missing store fails it. The first test passes with and without the store.

**Sample data** tells a fake store from a real one by accepting a product with the fake's address, which Mathem's reader refuses without fetching anything. It refuses a database in which anything was changed since its first start, as far as that can be told: the plan's setup, a preference, a source tag's rule, a Cost that was deleted or unmapped. A source's colour and the plan's start date can't be told, and are kept. Beyond the ticket: a cost goal, and own costs for most ingredients.

**The deploy**
- `MATHEM_CONTACT` is read from a repository **secret**, else from the variable the ticket names. A variable is printed in the job's log, which is public when the repository is. `docs/deploy.md` recommends the secret.
- A value may not contain `|~|` or end in `|~`, as `|~|` separates the values for gcloud.
- Any value of the repository variable `STORE_FAKE` fails the job, and the deploy removes it from the service if someone set it there by hand.

**Where each row of the spec's Errors table is tested** (none was missing). Server tests are in `tests/server/`, app tests in `web/src/app/pages/`.

| Row | Server | App |
|---|---|---|
| Can't be reached, or blocks | `test_product_matching.py`: `test_a_store_that_fails_midway_keeps_what_was_found`; `test_product_refresh.py`: `test_a_store_that_is_down_stops_the_run_and_keeps_what_was_done`; `test_store_polite.py` | `products/FindProducts.test.tsx` and `RefreshPrices.test.tsx`: "why it stopped, and how many remain"; `ingredient/Products.test.tsx` for the search by hand |
| Can't be read | `test_a_run_where_nothing_can_be_read`, `test_when_no_page_can_be_read_the_run_stops`, `test_a_page_that_cant_be_read_changes_nothing`; `test_store_mathem.py` | "when nothing at all could be read the site may have changed…"; `RefreshPrices.test.tsx`: "no page read" |
| Nothing suitable | `test_no_ranking_when_every_search_is_empty`; `test_product_review.py` for the group | `products/ProductsPage.test.tsx`: "the sections by name…" and the Search again tests; the end-to-end flow (thyme) |
| AI limit | `test_the_limit_stops_the_run_and_stores_nothing`, `test_unranked_hits_leave_the_suggestions` | `FindProducts.test.tsx`: `ai_limit` in "why it stopped…"; `ProductsPage.test.tsx`: Search again, unranked |
| Default removed | `test_a_removed_product_keeps_its_values_and_its_ingredients_are_searched_again`; `test_values_in_use.py`: `test_a_sold_out_or_removed_product_still_counts` | `RefreshPrices.test.tsx`: "a product no longer sold…"; `ProductsPage.test.tsx`: "replacing a product that is no longer sold…"; `ingredient/Products.test.tsx`: "sold out and removed products say so and stay" |
| Units don't convert | `test_values_in_use.py`: the two `…does_not_convert_falls_through_and_says_why` | `ingredient/ValueInUse.test.tsx`: "each value says what is in use…"; `ingredient/Products.test.tsx`: "a conversion the default lacks can be added, then removed" |

**Where the built app differs from the approved spec** (its text is corrected)
1. The product page is read from its embedded data, not from JSON-LD and the HTML.
2. The order of prices, and the check of a price per "st" against the price by weight.
3. A data source's 0 is offered for a blank value.
4. Cost is made at the first start with the contact, once, and is called "Cost (Mathem)" beside a Cost in another unit.
5. A rejected match has no conversion. A unit change converts a match's conversion, or is refused.
6. A total without any product says "all generic", and one of which nothing is known shows only the count.
7. A plan's marks can differ from its totals in the last decimal.
8. A run takes ingredients never searched, not all without a product. A removed default makes its ingredients count as never searched.
9. The AI names no unit for a conversion, only the factor, and only for the price.
10. A run goes on while the user is elsewhere in the app; closing the tab ends it.
11. A 429 or 5xx is tried again once, and not when the wait is over 30 seconds.
12. When five or more pages of a batch are gone or unreadable and none is read, no product is marked as removed.
13. The refresh on opening is silent, once per page load, and rests for an hour after trouble.
14. An answered ingredient stays on the Products page with Undo until the next visit. The page has more lists: no longer sold, sold out, left over from the search, no product needed.
15. "No match found" became the list "Without a match".
16. The ingredient's page shows the value in use only where it comes from the product, or why it can't.

**The try against the real site** (2026-12-28, on the owner's say-so and with their contact; three requests: one search, one product, one refresh of it)
- **Search:** all 42 items on the page were read, of which the app uses the first 20. Every one had a price, a unit price and an availability, and 41 had a pack size. The one refused was right to refuse: its pack price and unit price disagree, probably as the unit price goes by the drained weight. A country before the size is no trouble, and multipacks came as their total weight.
- **Product page:** name, price, category and list of ingredients were read, and every nutrient was the same as in the table on the page. Only fibre was missing: the page lists it and the app didn't read it. It is now a tenth column, which the user maps to an attribute like the others.
- **Refresh:** one checked, none removed, and nothing changed but the time it was read.
- The pages were about 770 kB (search) and 515 kB (product), well under the 2 MB limit. They came in 0.6 to 1.2 seconds, without redirects.

Beyond this and fibre nothing differed from the fixtures. **Still not tried:**
- the phrases and the ranking of a real AI (there was no key), and the conversions it suggests;
- a product that is no longer sold, one sold by volume or by the piece, and a search without hits;
- the app's own connection to the address it has checked, as the requests went through a proxy. The first search in the deployed app shows whether that works.
