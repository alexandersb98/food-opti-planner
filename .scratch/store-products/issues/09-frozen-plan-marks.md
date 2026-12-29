# 09: Frozen plans keep products and marks (server)

**What to build:** A plan remembers which product each ingredient was, and which of its numbers were generic or missing. Later changes to prices, products or matches never change it.

Spec: "Data model", frozen plans; decision 10 (saved plans keep their old numbers).

- Migration `0019`: the product's name on `plan_result_meal_items`; a table with one row per item and attribute that is generic or missing (origin, and the contribution, NULL when missing); `is_price` on `plan_result_attributes`. Nothing is stored for values from a product.
- `_read` in `server/api/solve.py` ends its transaction before the solve, so capture product names, origins and exact values there as plain values, and pass them to `freeze.freeze`, which stays pure. What is frozen is what was solved, even if a price changes during the solve.
- A contribution is the item's amount × the value per unit, stored to 6 decimals.
- API: a meal's item gains `product` (null: none) and `marks` (`attribute` index, `origin`, `contribution`); a result's attribute gains `is_price`. Sums per day and plan are left to the browser.
- Insert the marks in bulk: a week can have thousands.
- Plans from before this ticket have no marks and no products, and are answered without either.

Blocked by: 06

Status: done

- [x] Freeze tests: a plan with all three origins; amounts scaled by the portion; no row for a product's value
- [x] API tests: after a price change, a switched default, a deleted ingredient and an unmapped column, the saved plan's answer is byte for byte the same
- [x] Migration test: an old plan reads as before, with empty marks

## Comments

- The table is `plan_result_marks` (`PlanResultMark`). `freeze.freeze` takes `ingredients` (a `FrozenIngredient` per ingredient name) and `prices` (attribute names), both read in `solve._read` with the rule and the rows the request is made from.
- `product` is the default product's name, also when none of its values could be used.
- A typed 0, and a contribution that rounds to 0, have a mark with contribution "0": generic, not missing.
- An ingredient on several lines of a recipe is one item in a plan, as before, so it has one mark per attribute.
- `contribution` is of the amount before it is rounded, so it can differ in the last decimals from the shown `amount` × the value.
- **For ticket 13: the marks don't add up to the planner's totals.** The planner rounds a recipe's total for one portion to the attribute's decimals, then multiplies by the portion. A recipe of 2.4286 kr counts as 2.43 kr, so 1.5 portions are 3.65 kr, while the exact sum is 3.64 kr. At 0 decimals the difference is larger, and grows with the portion and the number of meals. So a generic sum can be a little more than the total beside it, or a little less when everything is generic. Say "all generic" from the marks, not by comparing the two numbers, and don't show a generic part above the total.
- **For ticket 13:** the day of `/api/plan-results/today` has the marks too, but not the attributes that their `attribute` points into; Today's page shows neither.
- Measured on a local Postgres, with 70% of the values generic and the rest missing: a week of 28 meals with 15 ingredients and 10 attributes has 4200 marks, is stored in about 0.5 s and read in 0.1 to 0.3 s, and its answer is 270 kB. The largest plan possible (31 days of 8 meals, 12 attributes) has 45,000: 5 s to store, 1.5 s to read, 2.8 MB.
- **Not from this ticket:** on Postgres a solve still fails with a server error if one of its totals reaches 10^9 (`plan_result_totals.value` has 9 digits before the point). Only extreme typed values do this. A contribution has room for 24, so the marks add no new failure.
