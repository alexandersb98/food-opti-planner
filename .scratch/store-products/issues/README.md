# Store products and prices from Mathem: tickets

Tickets for [the spec](../../../docs/superpowers/specs/2026-12-27-store-products-design.md) ("the spec"), one file per ticket, numbered in dependency order (blockers first). An agent in a fresh context needs three things: the spec, this README, and its one ticket.

The owner approved the spec on 2026-12-28. The integration branch is `claude/fervent-ramanujan-9bhk77`.

## Tickets

| # | Ticket | Blocked by | Wave | Spec phase |
|---|---|---|---|---|
| 01 | [A blank value is missing, not 0](01-blank-is-missing.md) | none | 1 | P2 prefactor |
| 02 | [Polite fetching from one host](02-polite-fetching.md) | none | 1 | P1 |
| 03 | [Reading Mathem's pages, and a fake store](03-reading-mathem-pages.md) | none | 1 | P1 |
| 04 | [Product tables, and Mathem as a data source](04-product-tables-and-source.md) | 01 | 2 | P1 |
| 05 | [Search and accept a product (server)](05-search-and-accept-server.md) | 02, 03, 04 | 3 | P1 |
| 06 | [The value rule, in recipe totals and the planner](06-value-rule.md) | 04 | 3 | P2 |
| 07 | [Products on the ingredient page](07-ingredient-page-products.md) | 05, 06 | 4 | P1 |
| 08 | [Marks on recipes, and the value in use on the ingredient page](08-marks-on-recipes.md) | 06 | 4 | P2 |
| 09 | [Frozen plans keep products and marks (server)](09-frozen-plan-marks.md) | 06 | 4 | P2 |
| 10 | [Warn about unpriced ingredients before planning](10-unpriced-warning.md) | 06 | 4 | P2 |
| 11 | [AI matching, one batch per call (server)](11-ai-matching-server.md) | 05 | 4 | P3 |
| 12 | [Refreshing products, one batch per call (server)](12-refresh-server.md) | 05 | 4 | P4 |
| 13 | [Marks and product names on The Menu](13-marks-on-the-menu.md) | 08, 09 | 5 | P2 |
| 14 | [The Products page: reviewing suggestions](14-products-page.md) | 07, 11 | 5 | P3 |
| 15 | [Find products: the run and its progress](15-find-products-run.md) | 11, 14 | 6 | P3 |
| 16 | [Refresh on open, Refresh prices, and removed products](16-refresh-in-the-app.md) | 12, 15 | 7 | P4 |
| 17 | [End-to-end flow, sample data, settings and docs](17-end-to-end-and-docs.md) | 10, 13, 16 | 8 | all |
| 18 | [Gaps between the tickets](18-gaps-between-tickets.md) | 16 | 8 | all |

## Parallel waves

A ticket's wave is one more than the latest wave among its blockers. A ticket can start as soon as its own blockers are done; the waves are the coarse schedule.

| Wave | Tickets | Subagents | What exists afterwards |
|---|---|---|---|
| 1 | 01, 02, 03 | 3 | Blanks are missing; a polite fetcher; a page reader with a fake store |
| 2 | 04 | 1 | Tables, and Mathem's columns can be mapped |
| 3 | 05, 06 | 2 | Products can be accepted through the API; their values count in totals and plans |
| 4 | 07, 08, 09, 10, 11, 12 | 6 | Products by hand in the app (P1); most of P2; servers for P3 and P4 |
| 5 | 13, 14 | 2 | P2 complete: costs visible everywhere. The review page |
| 6 | 15 | 1 | P3 complete |
| 7 | 16 | 1 | P4 complete |
| 8 | 17 | 1 | One end-to-end flow, docs, deploy setting |

The longest chain is 01 → 04 → 05 → 07 → 14 → 15 → 16 → 17, so eight steps is the minimum however many agents run.

If fewer than six agents run in wave 4, start 07 first (it is on the longest chain), then 11 and 12, then 08 and 09 (13 needs both), then 10.

**A good place to stop and look** is after 13: the phases P1 and P2 are then complete, and the app is useful with products picked by hand.

## Dependency graph

```mermaid
graph LR
  T01[01 Blank is missing] --> T04[04 Tables + source]
  T02[02 Polite fetching] --> T05[05 Search + accept, server]
  T03[03 Page reader + fake] --> T05
  T04 --> T05
  T04 --> T06[06 Value rule]
  T05 --> T07[07 Ingredient page products]
  T06 --> T07
  T06 --> T08[08 Marks on recipes]
  T06 --> T09[09 Frozen plan marks]
  T06 --> T10[10 Unpriced warning]
  T05 --> T11[11 AI matching, server]
  T05 --> T12[12 Refresh, server]
  T08 --> T13[13 Marks on The Menu]
  T09 --> T13
  T07 --> T14[14 Products page]
  T11 --> T14
  T11 --> T15[15 Find products run]
  T14 --> T15
  T12 --> T16[16 Refresh in the app]
  T15 --> T16
  T10 --> T17[17 End to end + docs]
  T13 --> T17
  T16 --> T17
```

## Shared interfaces

Names that more than one ticket uses. The owning ticket creates them exactly like this; if it must differ, it changes this section in the same commit.

**Fetching (02),** `server/stores/errors.py` and `server/stores/polite.py`
- `ProductNotFound(Exception)`: the page answered 404 or 410.
- `StoreUnavailable(Exception)` with `reason: Literal["unreachable", "blocked"]`.
- `PoliteFetcher(contact: str)`, `.get(url: str) -> FetchedPage` and `.close()`. Besides the two errors above, `get` raises `PageUnreadable` (`server/page_fetch.py`) when only that page is the problem, e.g. not HTML, too large or redirected off the site. After `StoreUnavailable("blocked")` every fetcher of the process raises it at once, without a request, for as long as the store asks (18).

**Store (03),** `server/stores/base.py`
- `StoreUnreadable(Exception)`: the page came, but is not in the shape we know.
- `ProductHit` (frozen dataclass): `store_id, name, brand, pack_text: str`; `pack_amount: Decimal | None`, `pack_unit: str | None`; `price: Decimal`; `unit_price: Decimal | None`, `unit_price_unit: str | None`; `availability: Literal["available", "available_later", "sold_out"]`; `url: str`.
- `ProductPage` (frozen dataclass): `hit: ProductHit`, `category: str`, `ingredients_text: str`, `nutrition_basis: Literal["g", "ml"] | None` (per 100 of it), `nutrition: dict[str, Decimal]` by column key.
- `Store` (Protocol): `key: str`, `search(phrase: str) -> list[ProductHit]`, `product(url: str) -> ProductPage`, `product_id(url: str) -> str | None` (the id in the address of a product's page at this store, None for any other address; fetches nothing), `is_left_alone() -> bool` (it refused us so lately that a call would only raise `StoreUnavailable("blocked")`; 18). `search` and `product` raise only `ProductNotFound`, `StoreUnavailable` or `StoreUnreadable`. Implementations: `MathemStore(get: Callable[[str], str])` (a URL in, HTML out) and `FakeStore()`.
- Column keys, names, units (`MATHEM_COLUMNS`): `price` Price kr · `energy_kj` Energy kJ · `energy_kcal` Energy kcal · `fat` · `saturated_fat` · `carbohydrates` · `sugars` · `protein` · `salt` · `fibre`, the last seven in g.

**Tables (04),** `server/models.py`: `Product`, `ProductValue`, `ProductMatch`; `Ingredient.product_matches`, `.products_searched_at`, `.no_product_needed`; `DataSource.kind` (`"file"` or `"store"`). `ProductMatch`: `status`, `rank`, `is_default`, `conversion_unit`, `conversion_factor` (the last two both set or both None, and None on a rejected match). `Settings.mathem_contact`, `.store_fake` and `.store_on` (either is set). `MATHEM_KEY` in `server/stores/base.py`.

**App state (05):** `app.state.store: Store | None`, None when Mathem is off. Routes that need it answer 503 `store_not_configured`. `app.state.store_run`: one lock for matching and refresh runs; a second run answers 409 `already_running`, Find products, Search again and a refresh with `force` only after waiting 20 s for it (16). `/api/health` answers `store_configured` beside `ai_configured`: whether Mathem is on. `create_app(store=...)` is for tests.

**Products (05),** `server/products.py` (no FastAPI) and `server/api/products.py`
- `search(store, phrase)`: the first 20 hits. `save_hit(db, store_key, hit) -> Product`: the hit's product, made if it is new; the hit fills it only as long as its page was never read. `apply_page(db, product, page)`: a fetched page in place of all the product had, with `fetched_at` set and `removed_at` cleared. The caller commits. `save_hit(..., fresh=True)` is for a hit the server has just fetched itself: it also fills a product whose page was read, and clears `removed_at` (11).
- `write(db, change)`: runs `change()` and commits, again if a constraint refused it. `locked_ingredient(db, id)`: the ingredient with its row locked, or `NoSuchRow`. `set_conversion(ingredient, match, Conversion(unit, factor) | None)`, or `Refused`. Whoever writes a match's conversion locks the ingredient first, in the same transaction; an ingredient's unit change does too.
- In `server/api/products.py`: `ActiveStore`, the route parameter that answers 503 when Mathem is off. The store's failures answer 502 with the type `store_unreachable`, `store_blocked` or `store_unreadable`.
- A conversion goes with `ingredient_unit`, the ingredient's own unit when it was typed (422 without it). If the unit is another one by now, the answer is 409 `unit_changed` and nothing is stored (07).
- `Ingredient.products` in the API: the accepted matches, the default first, then the suggested by rank (`server/api/product_answers.py`).

**Matching (11),** `server/product_matching.py` (no FastAPI) and `server/api/product_matching.py`
- `POST /api/products/find`: `ingredient_ids` (null: all due), `skip`; answers as under Runs, plus `with_suggestions`. `stopped`: null, `ai_limit`, `ai_failed`, `unreachable`, `blocked` or `unreadable`. 503 `ai_not_configured` without AI.
- `POST /api/ingredients/{id}/products/suggest`: `phrase`; answers `ingredient`, `hits`, `ranked` and `reason` (null when ranked, else `ai_not_configured`, `ai_limit` or `ai_failed`). A store that fails answers 502, as the search does.
- `GET /api/products/review` (`server/product_review.py`): `to_review`, `without_match`, `no_product` and `counts` (`to_review`, `without_match`, `never_searched`, `done`); every ingredient is in exactly one group. `counts.to_review` is the lists `to_review` and `to_replace` together, and `Counts.to_review` in `GET /api/counts` is the same number (18). Every answer that is an ingredient carries `review_group` (the rule exists there only), `no_product_needed`, `products_searched` and `rejected_product_ids`.
- `POST /api/ingredients/{id}/products/reject` (`product_ids`: those shown), `POST .../products/reopen` (`answer: "none"` with `suggestions`, or `answer: "accept"` with `product_id`, `was`, `conversion`, `default_product_id`, `searched`; both with `ingredient_unit`) and `PUT /api/ingredients/{id}/no-product` (`no_product_needed`). All answer the ingredient, and none needs the store.
- `FindProductSheet`: `onSuggested` turns on the AI mode (Search again), and `finalFocus` says where the focus goes when it closes; `accepting` lets the page send the accept itself. `usePieceWords` (`pieceWords.ts`) explains what "1 st" is; `conversionPrice` and `smallMoney` (`products.ts`) give the price a conversion leads to.
- `stores/productWrite.ts` (`carryOut`): one change of an ingredient's products and what came of it, also when its answer is lost. `stores/reviewAnswers.ts`: the Products page's answers on their way, at most 4 accepts at a time. `pages/products/reviewRows.ts` (`merged`, `withResult`, `countsNow`): the page's list as plain data.

**Runs in the browser (15),** `web/src/app/stores/productRun.ts`
- `createRun<Answer>()`: a run with `start(call)`, `stop()` and a state (`phase`, `answers`, `done`, `failed`, `remaining`, `end`, and `unsure` when the last call may still be stored). The runs of a tab take turns; one made with `callByCall` does so for each of its calls, and doesn't go on after another met trouble at the store (16). `start(call, before)` counts the answers of a run it takes over from (`before` in the state). `isDone(state)`: nothing was left to do, though the last answer may have been unreadable; the page, the toast and the search for replacements all go by it. `quietly(call)` is for calls through `quietApi`, and `underWay` says how many calls are on their way. `findRun` and `findProducts(ids?)` are the one on the Products page, `findNew(id)` searches for a new ingredient in the background, and `answered` changes after each answer and each end of any run.
- `RunPlace` (`pages/products/RunProgress.tsx`) shows a run.
- `stores/productRefresh.ts` (16): `opened()` refreshes what is due, quietly and once per visit; `refreshPrices()` and `refreshRun` are the refresh on the Products page. Two marks in local storage keep page loads from asking the store again: an hour after trouble, 10 minutes after a call whose end nobody saw.
- `GET /api/products/review` also answers `to_replace` (every ingredient whose default is no longer sold, with the group `to_review`, 18), `sold_out` and `accepted` (`products`, `never_read`, `oldest`) (16).

**Value rule (06),** `server/values_in_use.py`
- `Origin = Literal["product", "generic", "missing"]`
- `ValueInUse` (frozen dataclass): `per_unit: Fraction | None` (per one of the ingredient's own unit; None when missing), `origin: Origin`, `problem: Problem | None`; `Problem(from_unit: str, to_unit: str)` says why the default product's value could not be used (for the price: neither the pack's nor the unit price converts, in the order the spec gives; `from_unit` is the pack's unit, or the unit price's when the pack's size is unknown, or "" when there is neither price per a unit).
- `ValueRule.load(db: Session) -> ValueRule`, `rule.value(ingredient, attribute) -> ValueInUse`, `rule.values(ingredient, attributes) -> dict[int, ValueInUse]` by attribute id (use this for more than one attribute) and `rule.is_price(attribute) -> bool`. `Ingredient.default_match` (read-only) is the match whose product counts, or None; `queries.with_product()` loads it with the product and its values, and `queries.recipes()` does so already. No other code reads `ingredient.values` or a product's values to add up a total.
- `Attribute.is_price: bool` in the API: Mathem's `price` column is mapped to it. Its missing values are called "unpriced"; every other attribute's are "missing".

**Runs (11, 12).** Both work in small calls that the browser repeats, never in a server task. Common to both: the request has `skip: list[int]` (ids that failed earlier in this run, so one bad page cannot loop forever); the answer has `done: int`, `failed: list[int]`, `remaining: int` and `stopped` (null, or why the run must end). `remaining` leaves out what failed or was skipped, so a run is over at 0.
- The refresh's answer (12) also has `cutoff`, `rematch` and `removed: int`: how many of `done` were newly marked as no longer sold.
- `server/store_run.py`: `with only_run(app.state.store_run):` holds the lock for one call, or raises `AlreadyRunning`: at once, or with `wait=store_run.WAIT` after 20 s, which is for what the user waits for (16). It gives the seconds waited, which the call takes from its own time. Such a call must not have asked the database anything before. The route answers `AlreadyRunning` with 409 (loc `["store"]`, type `already_running`). Use it inside the route, not as a dependency: a dependency lets go only after the answer is sent.

## Conventions (all tickets)

- **Branches.** The feature has one integration branch, and each ticket its own worktree and branch from it. A ticket merges the integration branch into its own before it reports done. Don't merge the feature to `main` between 01 and 08: a blank changes meaning before the screens show it, and `main` deploys.
- **Migrations are serial.** `0017` belongs to 01, `0018` to 04, `0019` to 09. No other ticket adds one; one that finds it must takes the next number and says so in Comments. Each migration has a test in `tests/server/test_migrations.py` that starts from a database with rows.
- **Generated files.** `web/openapi.json`, `web/src/api/schema.ts` and `web/src/test-units.json` come from `npm run gen:api`. Never merge them by hand: take either side and generate again.
- **Shared lists.** `web/src/app/stores/sharedLists.ts` names what every write invalidates. A ticket that adds a write route adds its line, in the same commit as `gen:api`.
- **Hot files in wave 4.** 07 and 08 both touch `IngredientForm.tsx`: each adds one line to it and keeps the rest in its own component file. 07 to 12 add messages to `en.json`, inside their own namespace and never at the end of the file. On a conflict, keep both sides.
- **Exact numbers.** Values, prices and amounts are `Decimal` or `Fraction` on the server, strings in the API and `Fraction` (`web/src/fractions.ts`) in the browser. Never `float`, never `Number()` for arithmetic.
- **No internet, no Mathem content.** Tests and fixtures use invented products in the shape of Mathem's pages. Nothing copied from the site is committed. No CI job contacts Mathem.
- **Untrusted text.** Product names, categories and ingredient texts are data: never HTML, and in a prompt they go in a marked block, as the recipe import does.
- **Tests.** Test first. Server: `python3 -m pytest`, and CI runs it on Postgres too (`TEST_DATABASE_URL`). Web: `npm run lint`, `npm run typecheck` and `npm test` in `web/`, through `mountApp` and `fakeServer`. All green before a ticket is done.
- **Look.** UI tickets follow the look and primitives of the React app: the Conventions in [the React frontend's README](../../react-frontend/issues/README.md), and its "Screenshot checks" (390 × 844 and 1280 × 800, paper and evening), with the backend started with `STORE_FAKE=true` once 05 has landed. Screenshots are not committed.
- **Status.** Set `Status: in-progress` when starting and `Status: done` when finished; append what the next tickets need to know under `## Comments`.

## Review focus

Situations the spec implies that are easy to miss. Each has a test in the ticket named.

1. An ingredient's unit is changed (g to kg) while a match has its own conversion: the conversion's factor must follow, or prices are wrong by 1000 (04).
2. The user answers **Keep mine** on a blank value, then saves the form: the value stays blank and the question does not come back (01).
3. One product page that never parses must not make a run repeat for ever (11, 12, 15, 16).
4. The app is open in two tabs and both start a run: no double AI calls, no error shown to the user (15, 16).
5. The user edits a recipe in the browser: its live totals and the server's agree to the last decimal, also for a product priced per pack with a conversion (06).

## Decided here, not in the spec

Small calls made while splitting the work. Say so if one is wrong.

1. **The Cost attribute and Mathem's data source row are created the first time the server starts with the contact setting,** not by a migration. A migration would give every installation a Cost attribute, also those that never use Mathem, and break the sample data, which needs an empty catalogue. If the user later unmaps or deletes Cost, it does not come back.
2. **If an attribute named Cost exists with another unit,** the new one is called "Cost (Mathem)".
3. **The setting is `MATHEM_CONTACT`.** `STORE_FAKE=true` swaps in the fake store for tests, screenshots and the end-to-end run; the deploy job refuses it, as it does the fake AI.
4. **A removed product** clears "last searched" on the ingredients that have it as default, so the normal matching run finds replacements for the review list.
5. **Pages:** Products comes after Ingredients in the Contents.
6. **Design decision #32** (ingredients and products as separate concepts) in the main design document is amended in ticket 17, when the code matches.

## Answered by the owner (2026-12-28)

1. **"Search again" uses AI:** it ranks the hits for the phrase the user types, one call each time. Without an AI key or calls left, the hits are listed unranked. (11, 14)
2. **Any price that converts is used:** the pack's price and size first, else the unit price. A pepper sold as "1 st" at 40 kr/kg costs 8 kr for 200 g. (06) The order was refined on 2026-12-28, after the review of ticket 06 and not by the owner: both prices are first tried without the ingredient's own conversions, then with them. Otherwise an ingredient's "1 st = 60 g" (one onion) made one onion cost as much as a whole bag sold as "1 st". A second refinement from the same review, also not the owner's answer: a price per "st" that the match's own conversion didn't convert gives way to the product's price by weight or volume, if that converts and the two differ by more than a factor of 2.
3. **Every value that does not come from a product is marked generic,** also for attributes that Mathem has no column for. This is a starting point; it may be narrowed after use. (06)
4. **A data source's 0 is offered for a blank value,** in the "updated values" note, so that a known 0 isn't shown as missing. (01)

## Found on the way, not part of this feature

- **A solve fails on Postgres when a total reaches 10^9:** `plan_result_totals.value` is too narrow. Only extreme typed values cause it. (Seen in ticket 09.)
- **Changing an ingredient's unit can answer 500 while a recipe that uses it is being saved** in the same moment, on Postgres. Nothing is lost. (Seen in the review of ticket 05.)
