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
- Takes `attribute`, `value` and `generic` (rounded plain decimals), `genericIngredients`, `missingIngredients` (`{name, to?}`) and `fromProduct`. Without marks it is just the text. With them the amount is followed by one button that opens a sheet, so nothing on the page moves. The sheet lists the missing first.
- `fromProduct`: whether a product's value counts in the total too, a 0 included. The caller says it, as the numbers can't tell.
- The forms, the generic part beside the amount it describes and the missing count last:
  - "92 g · 15 g generic"
  - "92 g · all generic": no product counts in it
  - "4 kr · 1 generic", a count of ingredients: the generic part rounds to 0 (tap water typed as 0 kr), or is above the total by rounding
  - "38 kr + 2 unpriced", and "23.85 kr · 1.13 kr generic + 6 unpriced"
  - "2 unpriced" alone: something is missing, no product counts and the total is 0. So also beside a typed 0, which the sheet still lists. "0 kr" would look free.
- `stacked` puts the mark on a line of its own below the amount, so that the amounts of a table make one column. The touch area is 44 px high all the same: it reaches up over the amount.
- **For ticket 13:** `fromProduct` is true when some item in the meal, day or week has no mark for the attribute. In a table (the colophon) use `stacked` for every row; a count alone needs a row of 44 px, as `.spread-nutri td:has(…)` in `spread.css` gives it. Beside running text leave `stacked` out: the button is then 44 px high itself. A plan from before ticket 09 has no marks, so it shows none.
- **With the owner:** whether "all generic" is shown for recipes without any product. When it is said is one condition, `allGeneric` in `TotalMark.tsx`. To hide generic marks when no ingredient of the recipe has a product in use, `Nutrition.tsx` is the place: it has every total's `hasProduct`, and can pass no `genericIngredients`.

**Recipes**
- `Nutrition.tsx` is the one table for the view and the editor. While editing, the list has no links, as a link would leave the page and throw the edits away.
- Without the unit catalogue the server's marks are used. If the server also says that some line doesn't convert, it doesn't say which. An ingredient then counts if a line is in its own unit, or if any total marks it (`spreadCounted`). **What is left:** an ingredient in another unit that no total marks either doesn't convert or has a product's value for every attribute. If such a product adds 0 to a total that is otherwise generic, the total says "all generic". Telling them apart needs the ids of the lines that don't convert from the server.
- In tests, `printedTotal` gives a total with its mark and `totalAmount` the amount alone (`test-app.tsx`).

**The ingredient page**
- `valueInUse.ts` makes the text below a field: "In use: 12.5 g, from <product>", or why the product's value isn't used and the conversion that would fix it. A generic or missing value without a problem says nothing: the field shows it.
- The value is per the stored basis, so the text names that basis once the fields say another. It keeps two figures at least, so that a price per 1 g isn't "0 kr".
- If the values in use could not be read again after a conversion, a line says that they may be old, and points to Try again under Conversions.
- `unitToAsk` here is the same rule as ticket 07's in `web/src/products.ts`. Use that one, and its `defaultProduct`, once both are merged.

**Checks**
- web-design-guidelines: nothing to change beyond the app's own conventions (its number format, a sheet that is not in the address).
- Screenshots of a recipe with 12 ingredients and 10 attributes (view, editor, open list), the ingredient page, the specimen, and a more ordinary one (6 ingredients, 4 attributes), both sizes and editions. In Chromium: the amounts share their right edge, a row with a mark is 57 px high and its touch area 44 px, the list opens by Enter and by a tap, the mark doesn't move, and the focus comes back.
