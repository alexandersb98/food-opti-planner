# 13: Marks and product names on The Menu

**What to build:** A composed or saved plan shows its cost with the same marks as recipes, for each meal, each day and the whole week, and names the product beside each ingredient. This completes "costs are visible".

Spec: decision 8; "Screens", Recipes and The Menu.

- A pure function beside `web/src/totals.ts` adds up the items' `marks` for a meal, a day or the plan: the generic sum, and the distinct ingredients that are generic or missing. Exact, rounded once at the end.
- `TotalMark` (ticket 08), without links, at the meal's totals, the day's totals and the colophon's totals table. In the averages column the generic part is divided by the days too; the count of ingredients is not.
- An ingredient's line shows its product's name, quieter than the ingredient's own.
- **The marks don't add up exactly to the totals beside them** (found in ticket 09): the planner rounds a portion before it multiplies. So "everything is generic" and "everything is missing" are decided from the marks and items, never by comparing sums, and a generic part is never shown larger than its total.
- Today's page shows neither; it stays as it is.

Blocked by: 08, 09

Status: ready-for-agent

- [ ] Unit tests: one ingredient in three meals counts once in the week's list and three times in its sum; rounding; no marks
- [ ] App tests: marks at each of the three levels; product names; an older plan with none of it looks as before
- [ ] Screenshots of a week with many marks at 390 px: a day still reads at a glance
