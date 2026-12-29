# Store Products and Prices, Starting with Mathem

**Status:** Built (all four phases, 2026-12-28), from the tickets in
[`.scratch/store-products/issues/`](../../../.scratch/store-products/issues/README.md).
Approved by the user on 2026-12-28, the parts marked *(proposed)* included. The
text was corrected afterwards to match what was built; the last ticket there
(end-to-end flow and docs) lists the differences. Its reader was tried
against the real site on 2026-12-28 (one search, one product, one refresh); a real
AI hasn't been tried yet.

**Path:** Architectural (new tables, a scraper, a new use of AI, a change to
which values the planner uses, new screens).

**Context:** This is the third of the outside-data sub-projects named in
[`2026-11-03-ingredient-data-sources-design.md`](2026-11-03-ingredient-data-sources-design.md)
(the "data source spec"): ingredients, then recipes, now prices.

## Why

The user wants to know what ingredients, recipes and weeks cost, and wants a
plan's numbers to match what they actually buy. An ingredient is generic; what
is bought and eaten is a product. A plan that says 90 g of protein is only right
if the products in the kitchen agree with the ingredients in the app.

**Success:** most ingredients have a verified default product after a short
review, a composed week shows a believable cost, and every number that does not
come from a real product says so.

**Failure, even if it works:** the user can't tell verified numbers from
guesses, an unpriced meal looks free, or the review is so tedious that nobody
finishes it.

## Goals and non-goals

Goals: products from Mathem, AI-suggested matches that the user verifies, prices
and nutrition from the default product in totals and plans, visible fallbacks.

Not in this version:

- Shopping lists, whole packs and leftovers (open question #17, package sizes
  when buying, stays deferred).
- Filling a Mathem cart, or signing in to Mathem.
- Other stores. The tables record the store, so one can be added.
- Multi-buy offers ("4 för 14 kr"), price history and price comparison.
- The optimizer choosing between products.
- Changing an ingredient's tags from its product's allergens or labels.
- Unattended nightly runs.

## Decisions

1. **Matching starts from the ingredients.** For each ingredient the app
   searches Mathem, AI ranks the hits, and only the suggested candidates are
   stored. The whole catalogue is never copied.
2. **The data is scraped from Mathem's web pages.** The official MCP server was
   the alternative; see Approaches.
3. **The user verifies every match.** A suggestion affects nothing until it is
   accepted. A rejected product is remembered and not suggested again for that
   ingredient.
4. **An ingredient can have several accepted products, one of them the
   default.** The first accepted becomes the default, and the user can switch at
   any time. Only the default is used in calculations.
5. **Values come from the default product first.** For each attribute on its own:
   the default product's value; else the ingredient's own value, marked
   *generic*; else the value is *missing*. This holds for every attribute.
6. **Cost is an attribute.** It works in totals and goals like any other. An
   ingredient may have its own cost (an estimate, or 0 for tap water), which is
   generic. Without that or a product, the ingredient is unpriced.
7. **A meal costs the amount used,** not the packs that must be bought.
8. **Generic and missing values are shown.** An affected total reads
   "Protein 92 g · 15 g generic" or "38 kr + 2 unpriced"; tapping the mark lists
   the ingredients behind it. A total that no product counts in says "all generic",
   and one of which nothing is known only "2 unpriced", never "0 kr". Before planning with a cost goal, the app warns if
   recipes have unpriced ingredients.
9. **Product values are looked up when needed,** never copied onto the
   ingredient. One shared rule does the lookup.
10. **Prices refresh** when the app is opened and they are over 7 days old, or
    with **Refresh prices**, which reads all of them. New values apply without review: the user verified
    the match, not the price. Saved plans keep their old numbers.
11. **The app never switches product by itself.** A sold-out default stays in
    use. A removed one keeps its last known values with a warning, and
    replacements go to the review list.
12. **Matching runs** when an ingredient is added, and with **Find products** for
    all ingredients that were never searched for, showing progress.

Decisions 5, 6 and 9 change design decision #32 (ingredients and products as
separate concepts) in
[`2026-09-15-meal-optimizer-design.md`](2026-09-15-meal-optimizer-design.md),
which kept nutrients on the ingredient, priced an ingredient by its cheapest
product and gave an ingredient no price of its own. It is amended there.

## Approaches

**Where the data comes from.**

- *Mathem's MCP server.* Official and stable, but needs the user's account, and
  its published search result has no pack size or nutrition fields.
- *Web pages (chosen).* Public, no login, and complete: price, unit price, pack
  size, nutrition, ingredients, category. The cost is that a redesign of the
  site can break the reader.

Mathem's terms do not allow its content to be copied without permission. The
user has decided to go ahead because the app is private and not sold. The
design keeps the use small: only products for the user's own ingredients, slowly
and with the bot identified.

**How product values reach the planner.**

- *Look them up when needed (chosen).* Every number's origin is known and
  switching product is instant. Every place that adds up totals must use the
  shared rule.
- *Copy them onto the ingredient on Accept.* Less work, but the generic values
  are overwritten, so there is nothing to fall back on.

## What Mathem's pages give

Checked on 2026-12-27 with a few requests:

- **Search** (`/se/search/products/?q=…`) embeds JSON in the page's scripts, with
  about 40 products a page: id, full name, brand, `nameExtra` ("1,5 l",
  "Sverige, 200 g", "20 st"), `grossPrice`, `grossUnitPrice`, the unit of the
  unit price (`l`, `kg`, `st`), discount, availability (`available`,
  `available_later`, `sold_out`) and URL. No browser is needed.
- **Product page** (`/se/products/<id>-<slug>/`) embeds the same JSON record as
  the search, and in it the categories, the ingredients and "Näringsvärde per
  100g/ml" with energy (kJ and kcal), fat, saturated fat, carbohydrates, sugars,
  fibre, protein and salt. This record is what is read. The page also has schema.org
  `Product` JSON-LD, which is not used: its name lacks the brand, and it calls a
  product that is only `available_later` in stock (corrected 2026-12-28).
- **`robots.txt`** disallows neither page type (only search URLs with `filter_`).
  It asks bots for a User-Agent containing "bot", a program name, and a company
  name or contact email, and for backoff that respects `Retry-After`.

## The value rule in detail *(proposed)*

One module, used by recipe totals, the planner, frozen plans and the ingredient
API, answers for an ingredient and an attribute: a value per the ingredient's own
unit, and its origin (`product`, `generic` or `missing`).

- A product's nutrition is per 100 g, or per 100 ml when the pack is sold by
  volume. Its price is per pack, and per kg, l or st.
- Values are converted to the ingredient's own unit with the unit catalogue and
  the ingredient's stored conversions (`server/line_units.py`), and to the
  attribute's unit as for data source columns.
- **If the units don't convert,** the product's value can't be used, and the rule
  falls through to the generic value. The ingredient's page says why and offers
  the conversion that would fix it.
- **Cost** uses whichever price converts to the ingredient's own unit. A pepper
  sold as "1 st" at 40 kr/kg costs 8 kr for 200 g. The ingredient is unpriced
  only when no price converts (agreed 2026-12-28). The price is the current one,
  so an ordinary sale counts and multi-buy offers don't. The first of these that
  converts is used (order refined 2026-12-28, after the review of ticket 06):
  1. pack price ÷ pack size, by the unit catalogue or the match's conversion;
  2. the unit price, by the same;
  3. pack price ÷ pack size, by the ingredient's own conversions;
  4. the unit price, by the ingredient's own conversions.

  The ingredient's own conversions come last because its "1 st" may be another
  piece than the store's: with "1 st = 60 g" (one onion), a bag sold as "1 st"
  for 20 kr, 20 kr/kg, must cost 4 kr for 200 g, not 66.67 kr.

  "st" to "st" isn't certain either. When the price chosen above is per a counted
  unit ("st") and the match's own conversion didn't convert it, it is compared
  with the product's price by weight or volume: the pack's first, else the unit
  price, by any conversion. If that exists and the two differ by more than a
  factor of 2 either way, the one by weight or volume is used. Otherwise the
  choice stands. A unit price per litre is compared only when the product's
  nutrition is per 100 ml, as for stock cubes it may be per litre of made stock.
  So with "1 kg = 16 st", the same bag gives 1.25 kr per onion, not
  20 kr, while a pepper at 9.90 kr each, 6 kr by weight, stays at 9.90 kr (a
  second refinement from the review, 2026-12-28).
- **A conversion accepted with a product belongs to that match,** and is used only
  for that product's values, where it wins over the ingredient's own. Mathem's
  "st" can be a whole bag, and must not redefine "1 st" in recipes.
- **A typed 0 is a value; a blank is missing.** Before this feature the app
  treated a blank as 0. Blanks already stored became missing, since the app can't
  know which were meant as 0. The ingredient form says so, and **Keep mine** on a
  blank leaves it blank (it used to write 0). A data source's 0 is offered for a
  blank under "Updated values available", so that a known 0 isn't shown as missing
  (decided by the user, 2026-12-28). The solver still counts a missing value as 0.
- Which attribute each Mathem nutrient fills is set by the user once, on the
  Mathem source's page, with the column mapping that exists for Livsmedelsverket.
  Price is one of the columns. A **Cost** attribute (kr, 2 decimals) is created
  and mapped to it the first time the server starts with the contact set; an
  existing attribute with that name and unit is used instead. If Cost exists in
  another unit, the new one is called "Cost (Mathem)". This happens once: what the
  user then deletes or unmaps does not come back.

Example: yellow onion is measured in g. Its default is "Lök Gul styck", 3.95 kr
for 200 g. 150 g in a recipe costs 150 × 3.95 / 200 = 2.96 kr. Eggs measured in g
but priced at 4.10 kr/st need "1 st = 58 g" on the match or the ingredient; until
then eggs are unpriced, while their protein per 100 g still works.

## Data model *(proposed)*

- **`products`**: store, the store's id (unique together), name, brand, pack
  text, pack amount and unit (empty when unreadable), price, unit price and its
  unit, availability, URL, category, ingredients text, nutrition basis (100 g or
  100 ml), `fetched_at`, `removed_at`.
- **`product_values`**: product, source column, value. No row means missing.
- **`product_matches`**: ingredient, product, status (`suggested`, `accepted`,
  `rejected`), rank, whether it is the default, and its conversion if one is
  needed (suggested or accepted; a rejected match has none). Unique per
  ingredient and product; at most one default per ingredient. Deleted with the
  ingredient. When the ingredient's unit changes, the conversion's factor follows;
  a change to a unit it would have no meaning for is refused.
- **`ingredients`** gains when products were last searched for, so "not searched"
  and "nothing found" differ, and a **No product needed** mark (tap water).
- **Mathem is a row in `data_sources`** with its columns in `source_columns`, so
  the mapping and its page are reused. It has no data file, and the file loader
  must leave it alone.
- **Frozen plans** gain, per meal item, the product's name, and per item and
  attribute the origin and contribution for generic and missing values. Plans
  from before this feature have no such data and show no marks. The contributions
  can differ from the plan's totals in the last decimal, as the planner rounds a
  portion before it multiplies.

A product may be accepted for more than one ingredient ("Onion" and "Yellow
onion"). Design decision #32 ties a product to one ingredient, but refusing would
leave the second one without a price.

## Finding matches *(proposed)*

The server has almost no CPU between requests and shuts down when idle, so there
is no free-running task. The app calls the server repeatedly, up to 10
ingredients per call, until none remain. A run takes the ingredients that were
never searched and are not marked **No product needed**, so it never spends AI calls
on the same one twice; **Search again** is how to retry one. An ingredient whose
default product is removed counts as never searched again. Progress is saved after
each call: closing the app's tab stops the run after the current one, and **Find
products** continues it later. The run goes on while the user is on other pages of
the app. Matching and refreshing never run at the same time.

For each batch:

1. **AI writes a Swedish search phrase** per ingredient. Names such as "Mjölk
   fett 3% berikad" are poor searches.
2. **The server searches Mathem** once per ingredient and keeps the first 20 hits,
   without those already accepted, suggested or rejected.
3. **AI ranks the hits,** up to 3 per ingredient or none, preferring the plain
   version in a normal household size. It suggests a conversion where the price's
   units don't meet; the server names the unit, and the AI only the factor. An id
   that was not among the hits is dropped.
4. **The suggestions are stored** for review.

That is 2 AI calls per 10 ingredients, about 20 for 100, against a default limit
of 50 a day. When the limit is reached the run stops, says so, and continues
another day. Without an AI key, the user can still search Mathem by hand and
pick a product.

If the AI's answer can't be used, the run stops, and nothing of that batch counts as
searched. A search that can't be read is skipped and named at the end, for **Search
again**.

On **Accept** the match is stored, and then the product's page is fetched for its
nutrition. If that fails, the match stands with the price from the search, and
nutrition comes with the next refresh.

Product text is untrusted. It goes to a model with no tools, whose answer is
checked against a schema.

## Fetching from Mathem *(proposed)*

- Only `https://www.mathem.se`, at most one request a second, with the existing
  limits on time, size and redirects.
- The User-Agent has "bot", the app's name and a contact from the server setting
  `MATHEM_CONTACT`. Without that setting, everything that contacts Mathem is off,
  and the app says why. Products accepted before stay in use.
- A 429 or 5xx backs off once: it waits as long as `Retry-After` says, or 5
  seconds, and tries again. A second failure, or a wait of more than 30 seconds,
  ends the run with a message.
- Once Mathem refuses the app (403, or 429 at the end), nothing is sent for as long as
  `Retry-After` says, at most an hour, or 10 minutes if it doesn't say.
- Reading a page is one module behind a small store interface: search, and get
  one product. A second store would be another implementation.
- A page that can't be read never changes stored values. If a whole run can't be
  read, the message says that Mathem's site may have changed.

**Refresh** fetches the page of each accepted product last read over 7 days ago or
never, in batches like the matching. "Not found" marks the product as removed. A
network error does not. If five or more pages of one batch are gone or can't be
read, and none can be read, that says more about the site than about the products:
none is marked, and the run stops as unreadable.

The refresh on opening the app starts a moment after the page, once per page load, and
shows nothing. After trouble with Mathem it doesn't start by itself for an hour.
When a refresh finds a default product removed, a search for replacements follows,
if the server has an AI key.

## Screens *(proposed)*

**Products** (new, in the Contents, with a count of ingredients to review):

```
PRODUCTS                 Find products · Refresh prices
12 to review · 3 without a match · 5 not searched · 64 done

Yellow onion                                     g
  ● Lök Gul styck       200 g    3,95 kr   19,75 kr/kg
  ○ Lök Gul Påse        1000 g  15,50 kr   15,50 kr/kg
  [Accept]  [None of these]  Search again…

Egg                                              g
  ● Kronägg Frigående   10 st   39,70 kr    3,97 kr/st
  ☑ 1 st = 58 g (suggested)
  [Accept]  [None of these]  Search again…
```

- The top suggestion is preselected, so the usual review is one tap per
  ingredient. Each product links to its page at Mathem.
- **Accept** takes the selected product and stores the ticked conversion on the
  match. It becomes the default only if the ingredient has none; otherwise the
  user is asked whether to switch. The other suggestions stay available on the
  ingredient's page.
- An answered ingredient stays where it is, with its answer and **Undo**, until the
  page is opened again, so nothing moves under the finger.
- Below the ingredients to review are lists of those whose product is no longer sold,
  those whose product is sold out, those the last search couldn't get, those
  without a match and those that need no product.
- **None of these** rejects all of them. **No product needed** takes the
  ingredient out of the list. **Search again** takes a phrase the user
  types, and AI ranks the hits with one call (agreed 2026-12-28). Without an AI
  key or calls left, the hits are listed unranked.

**Ingredient page:** a Products section with the accepted products, the default,
when it was last checked, and any warning (sold out, removed, needs a
conversion). Actions: make default, remove, find another. Removing the default
while others are accepted asks which one takes over; if none is chosen, the
generic values are used. Below each of the ingredient's own values stands the
value in use if it comes from the product, or why the product's can't be used.

**Recipes and The Menu:** totals carry the marks in decision 8. A plan's
ingredient shows its product's name.

**Planning review:** with a goal on the attribute that Price fills, a warning names
the unpriced ingredients in recipes the plan could use, with a link. Composing is
still allowed. Other goals give no warning; their totals show what is missing.

## Errors

| What happens | What the user sees |
|---|---|
| Mathem can't be reached or blocks the app | The run stops with the reason and how many remain; finished ingredients are kept. The refresh on opening the app says nothing |
| Mathem's pages can't be read | "Mathem's site may have changed" if nothing in the run could be read; every product keeps its values |
| Search finds nothing suitable | The ingredient is listed under "Without a match", with Search again |
| AI limit reached | "Today's AI calls are used up", and how many remain to match |
| Default product removed | Warning; last known values stay in use, and replacements are searched for |
| Units don't convert | Generic value used, or missing without one, with the conversion to add |

## Testing

- The value rule: product, generic and missing for each attribute; conversions
  through mass, volume and pieces; a typed 0; no route between units.
- Recipe totals in the editor and on the server agree, as they do today.
- The page reader runs on small invented fixtures in the shape of Mathem's pages.
  No test touches the internet, and no Mathem content is committed.
- Matching with the fake AI provider: unknown ids dropped, rejected products not
  suggested again, limit reached mid-run, a run continued.
- Refresh: price change, sold out, removed, network error, unreadable page.
- Frozen plans don't change when a price does.
- One end-to-end flow: find, accept, see a recipe's cost, compose with a cost
  goal.

## Build order *(proposed)*

1. **P1 · Products by hand:** tables, Mathem reader, search and accept on the
   ingredient page, column mapping.
2. **P2 · Values in use:** the value rule in totals, planner and saved plans,
   with the generic and missing marks and the planning warning.
3. **P3 · AI matching:** Find products and the Products page.
4. **P4 · Refresh:** the 7-day refresh, sold-out and removed products.

Costs are visible after P2. All four are built.

## Left to the builder

Module names, API shapes, batch sizes within the limits above, the exact wording,
and the look of the new screens within the current design.
