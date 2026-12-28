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

Status: ready-for-agent

- [ ] Freeze tests: a plan with all three origins; amounts scaled by the portion; no row for a product's value
- [ ] API tests: after a price change, a switched default, a deleted ingredient and an unmapped column, the saved plan's answer is byte for byte the same
- [ ] Migration test: an old plan reads as before, with empty marks
