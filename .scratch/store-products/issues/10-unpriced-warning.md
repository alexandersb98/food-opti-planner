# 10: Warn about unpriced ingredients before planning

**What to build:** With a goal on cost, the planning review names the ingredients without a price in the recipes the plan could use, each linking to its page. The user can still compose.

Spec: decision 8, last sentence; "Screens", planning review.

- `GET /api/plan/unpriced` answers the price attribute's name and the unpriced ingredients (id, name, by name), or null when no goal is on the attribute that Price fills.
- "Could use" is the planner's own rule: recipes that convert and pass the filters (`translate.converts`, `usable_recipes`).
- `ReviewStep` shows it as a note, not an error. A long list shows the first ones and "and 12 more", which opens the rest. A failed request shows nothing and never blocks **Compose the week**.
- Goals on other attributes give no warning.

Blocked by: 06

Status: done

- [x] API tests: no cost goal; all priced; one unpriced; one that only a filtered-out recipe uses; a typed cost of 0 counts as priced
- [x] App tests: the note with its links, the long list, no note, and Compose working with the note showing

## Comments

- The route is in `server/api/unpriced.py`. With a price goal and nothing unpriced it answers an empty list, not null; the note is then not shown.
- `translate.could_use(plan, tags, recipes)` is the planner's rule (converts and passes the setup's filters) in one function. The solve asks it too, to tell whether any recipe is usable.
- An ingredient whose product has a price that doesn't convert is unpriced.
- The web part is `web/src/app/pages/brief/Unpriced.tsx`. It asks each time the review opens, after the setup's changes are saved, and shares nothing with other pages, so a write needs no line in `sharedLists.ts` for it.
- Five names are shown; the rest open under "and 12 more", which is the `Disclosure` primitive (it closes again too).
- The note comes after the page has opened, so it stands last, below Compose and Back (rendered by `PlanSteps`, on the review only). Measured in a browser with a delayed answer at 390 × 844 and 1280 × 800: no link or button moves when it arrives, and its sentence is on the screen without scrolling. Keep anything tappable above it.
- Only its sentence is announced (`role="status"`); that element is there, empty, before the answer.
- **For ticket 17:** `npm run sample-data` needs a database without the Cost attribute. For the screenshots it was filled first, and the server then started again with `STORE_FAKE=true`.
- Screenshots checked at 390 × 844 and 1280 × 800 in both editions, with 3 and 203 unpriced ingredients and long names: nothing is wider than the page.
