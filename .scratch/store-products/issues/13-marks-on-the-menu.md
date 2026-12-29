# 13: Marks and product names on The Menu

**What to build:** A composed or saved plan shows its cost with the same marks as recipes, for each meal, each day and the whole week, and names the product beside each ingredient. This completes "costs are visible".

Spec: decision 8; "Screens", Recipes and The Menu.

- A pure function beside `web/src/totals.ts` adds up the items' `marks` for a meal, a day or the plan: the generic sum, and the distinct ingredients that are generic or missing. Exact, rounded once at the end.
- `TotalMark` (ticket 08), without links, at the meal's totals, the day's totals and the colophon's totals table. In the averages column the generic part is divided by the days too; the count of ingredients is not.
- An ingredient's line shows its product's name, quieter than the ingredient's own.
- **The marks don't add up exactly to the totals beside them** (found in ticket 09): the planner rounds a portion before it multiplies. So "everything is generic" and "everything is missing" are decided from the marks and items, never by comparing sums, and a generic part is never shown larger than its total.
- Today's page shows neither; it stays as it is.

Blocked by: 08, 09

Status: done

- [x] Unit tests: one ingredient in three meals counts once in the week's list and three times in its sum; rounding; no marks
- [x] App tests: marks at each of the three levels; product names; an older plan with none of it looks as before
- [x] Screenshots of a week with many marks at 390 px: a day still reads at a glance

## Comments

- `web/src/planMarks.ts`: `planMarks(items, attributes)` gives each attribute's marks over a meal's, a day's or the plan's items; `genericPart(marks, attribute, days?)` rounds the exact sum once, divided by the days for an average. Each is worked out once per plan, day or opened meal, not on every render.
- **`TotalMark` got two optional props:** `named` prints the attribute's name before the amount, and `after` prints something right after it (", under 120" for a missed goal). The Menu uses `stacked` in its lists of totals too, not only in the table: the amounts then stay on one line as before, with the marks quieter below, and a mark is 44 px to the touch without making the day much longer.
- A missed goal always shows its amount, also when nothing adds to it: "Protein 0 g, under 120" with "+ 6 missing" below. "Protein 6 missing, under 120" would read as if 6 were the amount.
- `misses.ts`: a day's values are now data (`DayValue`: attribute, value, bound) instead of finished text, so that the mark can go beside them.
- The average's list is titled "Cost a day: 5 kr", so that it isn't taken for the total's.
- **With the owner, as for recipes:** a plan made while no ingredient had a product says "all generic" on every total. The Menu adds no condition of its own: when it is said is `allGeneric` in `TotalMark.tsx`. To hide it for such a plan, `planMarks` is the place to leave the generic ones out; it would need to know whether any item of the plan has a `product`.
- **No "0 kr" where nothing is known:** `nothingKnown` in `totals.ts` says when (something is missing, no product counts, the total is 0), for `TotalMark` and for the two places without marks. A dish's margin then prints "– kr" ("unpriced" or "missing" to a screen reader). The colophon's large figure is the first attribute that something is known of, and is left out if there is none. On a new installation Cost is the first attribute, so this is the normal case. A partly priced figure is not marked in either place.
- **Left as it is:** an average can round to 0 while a small generic part exists. Without any product, and with something missing, the average then shows only the count ("2 unpriced"), though the total beside it has an amount. Rare.
- **For ticket 17:** `npm run sample-data` refuses a backend started with `STORE_FAKE=true` on an empty database, as the Cost attribute made at the start counts as a catalogue row. Start without it, add the sample data, then start again with it.

**Checks**
- web-design-guidelines: nothing to change beyond the app's own conventions (its number format, a sheet that is not in the address).
- Screenshots, phone and desktop, both editions: a week with few marks, with many, without any product, and an old one; an opened day; the colophon; long and hostile product names; missed goals. The old plan is the same to the pixel as before this ticket, also opened and expanded.
- In Chromium at 320, 390 and 1280 px with every meal open: nothing scrolls sideways, and every mark is at least 38 px high to the touch where marks are close (44 px otherwise). The list opens by Enter and the focus comes back.
- The end-to-end flow passes on a local SQLite database, also with ticket 07 merged in.
