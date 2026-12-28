# 06: The value rule, in recipe totals and the planner

**What to build:** Once an ingredient has a default product, its nutrition and price count in recipe totals and in plans, one attribute at a time, falling back to the ingredient's own value and then to missing. Every total knows how much of it is generic and what is missing. This is the heart of the feature.

Spec: decisions 5, 6, 7 and 9; "The value rule in detail", all of it.

- `server/values_in_use.py` as in the README's Shared interfaces. `rule.value` is pure once loaded.
- Order for one attribute: the default product's value from the store column mapped to it, if it converts; else the ingredient's own value (a typed 0 counts); else missing.
- Units: one route from the product's unit (g, ml, or the pack's) to the ingredient's own, by `line_units.route` with the match's conversion placed before the ingredient's own conversions. Then column unit to attribute unit.
- Nutrition per own unit = value ÷ (100 × route factor). Price per own unit = price ÷ (pack amount × route factor from the pack's unit). If the pack size could not be read or its unit doesn't convert, unit price ÷ route factor from the unit price's unit. Both are first tried by the unit catalogue and the match's conversion alone, then with the ingredient's own conversions (refined 2026-12-28 after the review). A price per "st" chosen this way, not by the match's conversion, gives way to the price by weight or volume when they differ by more than a factor of 2 (the same review). Only when none converts is the product's price unusable.
- When the default product has a value that doesn't convert, fall through and set `problem`.
- Removed and sold-out products still count: only the match matters.
- Users of the rule: `translate.ingredient` (so the solver), the recipe API's totals, and the ingredient API. Load matches and product values in `queries.recipes`, without a query per ingredient.
- API: each recipe total gains `generic` (the generic part, rounded like the total), `generic_ingredient_ids` and `missing_ingredient_ids`. The ingredient gains `values_in_use`: per attribute the origin, `num` and `den` (whole numbers as strings: the exact value per own unit), the value per the ingredient's basis for display, and `problem`. Attributes gain `is_price`.
- `web/src/totals.ts` reads `values_in_use` in place of `values`, and answers the same marks as the server beside each number. Callers keep showing only the number; ticket 08 shows the marks.

Blocked by: 04 (tests insert products through the models, so 05 is not needed)

Status: done

- [x] Rule tests, a table of cases: each origin; g, volume and piece routes; the match's conversion winning over the ingredient's; pack price and unit price; typed 0; no default; an unmapped column; no route, with its `problem`
- [x] The spec's example: 150 g of onion at 3.95 kr for 200 g is 2.96 kr. Eggs at 4.10 kr/st on an ingredient in g are unpriced while their protein works; with 1 st = 58 g both do
- [x] A pepper with pack "1 st" and unit price 40 kr/kg, on an ingredient in g with no conversion: 200 g is 8 kr, from the product, without a `problem`. The same with an unreadable pack size
- [x] A shared table of cases is run by both the server's totals and `totals.ts`, and they agree exactly, with a value that is a third among them
- [x] A solve with a cost goal picks the cheaper of two recipes that differ only in their products' prices
- [x] With no products anywhere, all existing totals and solve tests pass unchanged

## Comments

**The rule**
- A match's conversion comes first in the route, and the ingredient's own conversions that convert with its unit are left out. Otherwise the ingredient's "1 ml = 0.5 g" would win over the match's "1 l = 1000 g" for nutrition per 100 ml, as the route takes the very same unit first.
- **The price order** (changed after the review): pack, then unit price, without the ingredient's own conversions; then pack, then unit price, with them. Nutrition uses all conversions at once, as before.
- **A price per piece is checked** (from the review too, not the owner's answer): the store's "1 st" may be a bag, also for an ingredient counted in st. If the chosen price is per a counted catalogue unit and the match's conversion was not used, the product's price by weight or volume (pack first, else unit price, by any conversion) replaces it when they differ by more than `SAME_PIECE` = 2 times, either way. At exactly 2 the choice stands. A unit price per litre takes part only when the product's nutrition is per 100 ml: for stock cubes it may be per litre of made stock. Free text such as "bag" is not a counted unit.
- **For ticket 07:** when a product has only a "st" price, nothing can check it. The section shows what one piece is taken to be, so that the user can correct it with a conversion on the product.
- When the price has no unit at all (unreadable pack size, no unit price), the `problem` has an empty `from_unit`. **For ticket 07:** no conversion helps there, so offer none.
- Withdrawn store columns are not used, as in Livsmedelsverket's.
- The solver gets Decimals of 28 digits, made once from the exact fraction (`translate.library_values`). `translate.ingredient` and `translate.recipe` give no values unless they are passed `values`; that is enough for tags.
- **For ticket 09:** `solve._read` has the rule at hand before the transaction ends; `ingredient.default_match.product.name` is the product's name, loaded already.
- **Also for ticket 09:** a plan and a recipe can show the same total with a difference of one in the last decimal. The recipe sums exact fractions, the solver 28-digit Decimals, so a sum of thirds that lands on a rounding tie can go either way. Don't test the two for equality on such values.
- **For ticket 10:** unpriced is `rule.value(ingredient, attribute).origin == "missing"` for the attribute where `rule.is_price(attribute)`.
- `is_price` follows the mapping: true for no attribute after Price is unmapped.

**The API**
- An ingredient's `values_in_use` leaves out an attribute that is missing without a `problem`, to keep the list of all ingredients small. So absent means missing.
- `value` there is per the ingredient's basis, to at most 6 decimals, for showing. Sums use `num` and `den`.
- `generic_ingredient_ids` holds every ingredient whose own value counts, a typed 0 too, so `generic` can be "0" while the list is not empty. **For ticket 08:** decide whether to show such a mark.
- Ids come in line order, each once. A line whose unit doesn't convert is in neither list; the recipe's `unconvertible` tells about it.

- One ingredient's answer, the product routes' included, is read with the same options as the list, so its number of queries does not grow with its products, and read anew (`populate_existing`), so a default product loaded before a write is not kept. Call `_one` after the commit.

**The browser**
- `portionTotals` and `spreadTotals` answer the API's `Total` by attribute id.
- `web/src/test-totals.json` has the shared cases, run by `tests/server/test_recipe_totals.py` and `web/src/totals.test.ts`. The server test also checks the `values_in_use` the browser's side starts from.
- No write of this ticket needed a new line in `sharedLists.ts` (ticket 05 added the product routes'): an attribute's PUT, a column's mapping, conversions and recipes invalidate the ingredients already. But a page that keeps an ingredient after a conversion is saved has old `values_in_use`, so the recipe editor and the ingredient page ask for the ingredient again (`useFreshIngredient`). If that fails they say that the numbers may be old, with Try again. **For ticket 07:** do the same after accepting, switching or removing a product.
- **Known gap:** on the import review, a conversion that is accepted but not saved yet is known to the browser only, so the live totals can differ from the saved ones until Save. Two cases, checked with random ingredients and products:
  - A price or nutrition value that no conversion reached becomes the product's: it was missing or generic before.
  - A product's price changes to another product price, in two ways. The unit price went through one of the ingredient's own conversions, and the new conversion reaches the pack, which comes before it: an ingredient in g with "1 l = 1000 g", a product sold as "1 st" at 40 kr/l, and a new "1 st = 150 g". Or the price is per "st", and the new conversion reaches a price by weight or volume that is more than 2 times off: onions in st, a bag sold as "1 st" at 20 kr/kg, and a new "1 kg = 16 st".
  - Nothing else changes: any other price that needs none of the ingredient's own conversions stays, and so does a product's nutrition.
- In tests, `ingredient()` in `test-data.ts` fills `values_in_use` from its `values`, and `total()` makes a recipe's total.
