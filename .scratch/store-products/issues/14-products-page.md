# 14: The Products page: reviewing suggestions

**What to build:** A Products page in the Contents, with the number left to review, where most ingredients take one tap: the top suggestion is already selected, and **Accept** takes it. The run that fills the page is ticket 15; tests put suggestions in through the fake server.

Spec: "Screens", Products, with its sketch and bullets.

- `GET /api/products/review`: the ingredients with suggestions (as the ingredient's `products` gives them), those searched without a match, and the counts: to review, without a match, never searched, done. Ingredients marked No product needed count as done. `Counts` gains the number to review.
- `POST /api/ingredients/{id}/products/reject` rejects all its suggestions, and clears their conversions (a constraint refuses a rejected match with one). `PUT /api/ingredients/{id}/no-product` sets or clears No product needed.
- Page registry, route and Contents: after Ingredients. This is the one ticket that edits `registry.ts`; the folios of the later pages move by one.
- Each ingredient: name, unit, its suggestions as radio buttons with pack, price and unit price, a link to Mathem, and a ticked "1 st = 58 g (suggested)" where there is one. There are usually up to 3, but there can be more: a new run adds to the suggestions an ingredient has already (ticket 11).
- A suggested conversion is the AI's guess, so before **Accept** the user sees in plain words what it says and does: the factor and unit ("1 st weighs 58 g") and the price per the ingredient's own unit it gives ("so 0.07 kr per g").
- Buttons: **Accept**, **None of these**, **Search again…** (below), and **No product needed**.
- **Search again** opens `FindProductSheet` from ticket 07, which gains a mode that sends the typed phrase to ticket 11's `suggest`: AI's picks come first, the other hits below, and any can be accepted. When the hits are unranked, a line says why ("Today's AI calls are used up"). On the ingredient page the sheet stays as it is, without AI. While a run is going, `suggest` answers 409 `already_running`: say so in a message of its own ("Products are being searched for. Try again when that is done."), and keep the phrase.
- Accept sends the ticked conversion only. If the ingredient has a default, ask whether to switch, as ticket 07 does.
- After an answer the ingredient leaves the list, focus goes to the next one, and the counts follow. A failed answer keeps it, with a message.
- A list of ingredients without a match, with Search again and No product needed. A list of those marked No product needed, to undo a mistake.
- Leave one marked line at the head of the page for **Find products** (15) and one for **Refresh prices** (16).

Blocked by: 07, 11

Status: done

- [x] API tests: each group and count; reject keeps accepted products; no product needed, set and cleared
- [x] App tests: accept the preselected and another one; the conversion ticked and unticked; none of these; search again, ranked, unranked and refused (409) while a run is going; more than 3 suggestions; the default question; a failure; the empty page
- [x] Review 5 ingredients by keyboard only; screen-reader names tell the ingredients' buttons apart
- [x] The shell's tests for folios and page turning are updated, not loosened

## Comments

What differs from the text above, or was added:

- An answered ingredient stays where it is, equally high, with its answer and **Undo**, instead of vanishing: nothing moves under the finger, and a mistake is one tap to correct. It is gone at the next visit. The focus goes to the next ingredient at once, and the counts follow.
- `POST /api/ingredients/{id}/products/reopen` is an addition, for that Undo. The request says which answer it undoes: a None of these (only products that are still rejected) or an Accept (only that product, if it is still accepted, and the default it changed). It also restores a rejection from before, and whether the ingredient was searched for.
- "To review" leaves out an ingredient with a default that is still sold, even if suggestions are left over from before the accept. An ingredient whose default the store has removed is to review again as soon as it has suggestions.
- **None of these** sends the ids of the suggestions shown, and only those are rejected. If there are others, the row shows them.
- What an ingredient has is always the server's word: its answers carry `review_group`, so the rule for the counts exists once. An answer that no longer stands goes from the row. If the ingredient was answered somewhere else the row says so, without Undo; also when an Undo leaves accepted products without a default.
- When neither an answer nor the ingredient can be read, the row says that it can't be told whether it was saved, and offers only **Check again**.
- At most 4 accepts are sent at a time, as each holds a thread on the server while it waits for the store. The rest wait in the browser, where Undo cancels them, and go on while the user is elsewhere in the app. Closing the tab warns while any wait. Failures after leaving the page come in one toast. So do those on the page whose row is out of sight, with **Show**, which leads to the row; a failure in sight is told on the row only.
- 20 unanswered ingredients of a section are drawn at a time. With 300 ingredients and 3 suggestions each the answer is 387 kB (12 kB compressed, with near-identical test products), in about 65 ms on SQLite.

For ticket 15 (Find products) and 16 (Refresh prices), in `web/src/app/pages/products/`:

- The marked lines are in the cover of `ProductsPage`. To add what a run found, call `page.reload()`: the fresh list is merged into the one on the page (see ticket 15's Comments).
- `counts.never_searched` is not the number of ingredients a run will take. Take that from `remaining` of `POST /api/products/find`.
- While a run is going, Search again answers 409 and says so; accepting and the other answers work.
- The texts for an empty page (`review.emptyNever`, `review.emptySome`) should point to Find products once it is there.
- A refresh changes prices of products on the page. `page.reload()` shows them in the unanswered rows; the answered ones keep theirs.
