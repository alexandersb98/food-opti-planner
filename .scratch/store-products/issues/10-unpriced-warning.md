# 10: Warn about unpriced ingredients before planning

**What to build:** With a goal on cost, the planning review names the ingredients without a price in the recipes the plan could use, each linking to its page. The user can still compose.

Spec: decision 8, last sentence; "Screens", planning review.

- `GET /api/plan/unpriced` answers the price attribute's name and the unpriced ingredients (id, name, by name), or null when no goal is on the attribute that Price fills.
- "Could use" is the planner's own rule: recipes that convert and pass the filters (`translate.converts`, `usable_recipes`).
- `ReviewStep` shows it as a note, not an error. A long list shows the first ones and "and 12 more", which opens the rest. A failed request shows nothing and never blocks **Compose the week**.
- Goals on other attributes give no warning.

Blocked by: 06

Status: ready-for-agent

- [ ] API tests: no cost goal; all priced; one unpriced; one that only a filtered-out recipe uses; a typed cost of 0 counts as priced
- [ ] App tests: the note with its links, the long list, no note, and Compose working with the note showing
