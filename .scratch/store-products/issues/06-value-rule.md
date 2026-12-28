# 06: The value rule, in recipe totals and the planner

**What to build:** Once an ingredient has a default product, its nutrition and price count in recipe totals and in plans, one attribute at a time, falling back to the ingredient's own value and then to missing. Every total knows how much of it is generic and what is missing. This is the heart of the feature.

Spec: decisions 5, 6, 7 and 9; "The value rule in detail", all of it.

- `server/values_in_use.py` as in the README's Shared interfaces. `rule.value` is pure once loaded.
- Order for one attribute: the default product's value from the store column mapped to it, if it converts; else the ingredient's own value (a typed 0 counts); else missing.
- Units: one route from the product's unit (g, ml, or the pack's) to the ingredient's own, by `line_units.route` with the match's conversion placed before the ingredient's own conversions. Then column unit to attribute unit.
- Nutrition per own unit = value ÷ (100 × route factor). Price per own unit = price ÷ (pack amount × route factor from the pack's unit). If the pack size could not be read or its unit doesn't convert, unit price ÷ route factor from the unit price's unit. Only when neither converts is the product's price unusable.
- When the default product has a value that doesn't convert, fall through and set `problem`.
- Removed and sold-out products still count: only the match matters.
- Users of the rule: `translate.ingredient` (so the solver), the recipe API's totals, and the ingredient API. Load matches and product values in `queries.recipes`, without a query per ingredient.
- API: each recipe total gains `generic` (the generic part, rounded like the total), `generic_ingredient_ids` and `missing_ingredient_ids`. The ingredient gains `values_in_use`: per attribute the origin, `num` and `den` (whole numbers as strings: the exact value per own unit), the value per the ingredient's basis for display, and `problem`. Attributes gain `is_price`.
- `web/src/totals.ts` reads `values_in_use` in place of `values`, and answers the same marks as the server beside each number. Callers keep showing only the number; ticket 08 shows the marks.

Blocked by: 04 (tests insert products through the models, so 05 is not needed)

Status: ready-for-agent

- [ ] Rule tests, a table of cases: each origin; g, volume and piece routes; the match's conversion winning over the ingredient's; pack price and unit price; typed 0; no default; an unmapped column; no route, with its `problem`
- [ ] The spec's example: 150 g of onion at 3.95 kr for 200 g is 2.96 kr. Eggs at 4.10 kr/st on an ingredient in g are unpriced while their protein works; with 1 st = 58 g both do
- [ ] A pepper with pack "1 st" and unit price 40 kr/kg, on an ingredient in g with no conversion: 200 g is 8 kr, from the product, without a `problem`. The same with an unreadable pack size
- [ ] A shared table of cases is run by both the server's totals and `totals.ts`, and they agree exactly, with a value that is a third among them
- [ ] A solve with a cost goal picks the cheaper of two recipes that differ only in their products' prices
- [ ] With no products anywhere, all existing totals and solve tests pass unchanged
