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

Status: ready-for-agent

- [ ] App tests: search, accept the first (default) and a second (asked); switch; remove a default with each answer; add and clear a conversion
- [ ] App tests: no hits, unreachable, blocked, unreadable and Mathem off each say what happened, and typed form edits survive
- [ ] Checked with the web-design-guidelines skill; screenshots compared as the README says
