# 07: Products on the ingredient page

**What to build:** An ingredient's page has a Products section: search Mathem, accept a product, see the accepted ones with price and when they were last checked, switch the default, and fix a missing conversion. This completes products by hand.

Spec: "Screens", ingredient page and the points on Accept; "Errors".

- The section is a component of its own, placed by one line in `IngredientForm.tsx`, for saved ingredients only. A sheet holds the search; build it as `FindProductSheet`, given an ingredient, as ticket 14 opens it too.
- Each product: name (a link to its page at Mathem, opening a new tab), pack, price, unit price, "default", last checked, and warnings for sold out, removed and needs a conversion (`problem`). The other suggestions are listed below, each with Accept.
- Accept: with a default already set, ask whether to switch. Where the units don't meet (for the price: neither the pack's nor the unit price's), offer "1 st = … g" in the same step; it is stored on the match.
- Remove: if it is the default and others are accepted, ask which takes over, "none" included.
- Every write answers the ingredient: hand it to the form's `setStored`, so the values in use follow. Unsaved edits in the form stay.
- With Mathem off (`store_configured` in `/api/health` is false) the section says why, and what to set. Rows already accepted stay visible.

- A newly accepted product becomes the default by itself when there is none. When there is one, send the answer to the question as `make_default`, true or false.
- **A conversion typed for another unit is refused.** The accept and the change of a match send `ingredient_unit`, the unit the page showed when the conversion was typed. If the ingredient's unit differs by then (changed in another tab), the server answers 409 and stores nothing, and the page says so and shows the ingredient as it is now. Small server change in `server/products.py` and `server/api/products.py`; found in the review of ticket 05, where "1 clove = 80" typed for g was stored for kg.

Blocked by: 05, 06

Status: done

- [x] App tests: search, accept the first (default) and a second (asked); switch; remove a default with each answer; add and clear a conversion
- [x] App tests: no hits, unreachable, blocked, unreadable and Mathem off each say what happened, and typed form edits survive
- [x] Checked with the web-design-guidelines skill; screenshots compared as the README says

## Comments

**The server**
- A non-null `conversion` in the accept (POST) and the change (PUT) must come with `ingredient_unit`, else 422. If that isn't the ingredient's unit any more, the answer is 409 `unit_changed` and nothing is stored. Another spelling of the same unit is fine. In `server/products.py` it is `Conversion.typed_for`; leave it out for a conversion that nobody typed.

**For ticket 14** (all in `web/src/app/pages/ingredient/`)
- `FindProductSheet` takes `open`, `onClose`, `ingredient`, `onChange(ingredient)` and `onReread()`. `onChange` gets the answered ingredient. `onReread` must read it anew and settle with it when that is done, or with null if it can't be read: the sheet calls it after each accept and each refusal. An accept goes on when the sheet is left, and still reaches `onChange`.
- `AcceptProduct.tsx` has the call (`acceptCall`), what must be asked (`useAcceptQuestions`) and the questions (`AcceptQuestions`, `AcceptSheet`), for a hit or a suggestion. A suggestion's own conversion is filled in, to be agreed to. `useProductWrite` sends one change at a time and names the refusals. If an answer is lost, the ingredient read anew tells whether the change is stored after all (`acceptStored`), or the product is gone.
- `web/src/products.ts` has the prices, the pack's size and `priceUse`: whether a price converts, before the server has the product. It follows the server's order of prices; change both together.
- With Mathem off, suggestions are listed without Accept, as accepting needs the store.

**For ticket 08**
- The section says on the default product when its price or nutrition can't be used, and offers the conversion. It names the two kinds, not each attribute.
- `followStored` in `ingredientDraft.ts`: after a change of a product, fields that weren't edited follow the ingredient as it is now, and edited ones stay. If a value, the unit or the basis was edited and the stored unit and basis are another amount by now, the form keeps its own amount and all values, as they belong together. The basis is then rewritten when the stored unit changed (100 g becomes 0.1 kg), as the server reads it in the stored unit; the function's docstring has the rule.

**Choices**
- A conversion is asked in a unit a person can answer for: "1 dl = … g" for a product in ml, "1 kg = … st" for an ingredient in st. It may be left empty: the price is then unused until it is added.
- A number typed as "1 000" is refused, as in every number field of the app (`typedNumber`), with a message that says how to write it.
- "1 st" is the piece as the store sells it, which can be a whole bag; the section and the questions say so, or that it is one of the 10 in the pack when the pack counts them (`packCount`). For an ingredient counted in st that is said only when the pack doesn't count its pieces.
- A product has room for one conversion. If it has one and still lacks another, the section points to the ingredient's Conversions.
- The search is sent on Enter or Search, not while typing, as the store is asked slowly.
- The API doesn't tell a product's nutrition basis. So for a price per piece beside a price per litre that converts, the section doesn't say what a piece is taken to be: the server may have used either.
- Accepted products other than the default only show a problem with the price; the server tells about nutrition only for the default.

**Checks**
- web-design-guidelines: Try again in the search took the focus with it when it went; it now goes to the search field. Numbers use the app's own format (a point, two decimals for money), not `Intl.NumberFormat`.
- Screenshots of the section, the search and the conversion question in both sizes and editions; the other sheets and Mathem off on the phone in the evening edition, driven by keyboard in Chromium. No D2 view has products.
- `npm run sample-data` refuses a database that was started with `STORE_FAKE=true`, as the Cost attribute is there already. Start once without it, add the data, then restart with it.
