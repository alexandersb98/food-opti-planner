# 08: Marks on recipes, and the value in use on the ingredient page

**What to build:** A recipe's totals show what is not from a real product: "Protein 92 g · 15 g generic", "38 kr + 2 unpriced". Tapping the mark lists the ingredients behind it. The ingredient's page shows the value in use beside its own.

Spec: decision 8; "Screens".

- One shared component, `ui/totalMark/TotalMark.tsx` with a specimen, takes a total, its generic part, and the generic and missing ingredients (name, and a link when there is one). Ticket 13 uses it for plans, where there are no links.
- The words are in one place: "generic" for a generic part; "unpriced" when the attribute is the price one, else "missing". A total in which everything is missing shows the count alone ("2 unpriced"), never "0 kr".
- A generic part that rounds to 0 shows no amount, but its ingredients are still listed.
- Used by the recipe's view and by its editor, whose marks follow the typing. Where the page falls back to the server's totals, it uses the server's marks.
- The ingredient page's values: beside each field, the value in use and its origin when it comes from the product; where the product's value can't be used, why, and the conversion that would fix it.

Blocked by: 06

Status: done

- [x] App tests: each form of the mark; the list opens by keyboard and names the ingredients; the editor's marks change with a line
- [x] App tests: the ingredient page with a product's value, a generic one, a missing one and one that doesn't convert
- [x] A recipe without marks looks as it does today; screenshots of a recipe with many marks at 390 px

## Comments

**`TotalMark`** (`web/src/app/ui/totalMark/`)
- Takes `attribute`, `value` and `generic` (rounded plain decimals), `genericIngredients`, `missingIngredients` (`{name, to?}`) and `fromProduct`. Without marks it is just the text. With them the amount is followed by one button that opens a sheet, so nothing on the page moves.
- `fromProduct`: whether a product's value counts in the total too, a 0 included. The caller says it, as the numbers can't tell. **For ticket 13:** true when some item in the meal, day or week has no mark for the attribute. A plan from before ticket 09 has no marks, so it shows none.
- The forms: "92 g · 15 g generic"; "92 g · all generic" when no product counts in it; "92 g · partly generic" when the generic part rounds to 0 (tap water typed as 0 kr) or is above the total by rounding; "38 kr + 2 unpriced"; both, the missing first; and "2 unpriced" alone when nothing has a value.
- "All generic" is not in the spec. Without products every total is generic, and "389 kcal · 389 kcal generic" on each line says less in more room.

**Recipes**
- `Nutrition.tsx` is the one table for the view and the editor. While editing, the list has no links, as a link would leave the page and throw the edits away.
- Without the unit catalogue the server's marks are used. If the server also says that some line doesn't convert, the page can't know which, so whether a product counts is judged by the total and its generic part being different.
- In tests, `printedTotal` gives a total with its mark and `totalAmount` the amount alone (`test-app.tsx`).

**The ingredient page**
- `valueInUse.ts` makes the text below a field: "In use: 12.5 g, from <product>", or why the product's value isn't used and the conversion that would fix it. A generic or missing value without a problem says nothing: the field shows it.
- The value is per the stored basis, so the text names that basis once the fields say another. It keeps two figures at least, so that a price per 1 g isn't "0 kr".
- If the values in use could not be read again after a conversion, a line says that they may be old, and points to Try again under Conversions.
- `unitToAsk` here is the same rule as ticket 07's in `web/src/products.ts`. Use that one, and its `defaultProduct`, once both are merged.

**Checks**
- web-design-guidelines: nothing to change beyond the app's own conventions (its number format, a sheet that is not in the address).
- Screenshots of a recipe with 12 ingredients and 10 attributes (view, editor, open list), the ingredient page and the specimen, both sizes and editions. In Chromium: the list opens by Enter and by a tap, the mark doesn't move, and the focus comes back.
