---
status: accepted
---

# Plans feed several eaters, each with their own meals

A plan feeds one or more eaters, not just the user. Each eater has their own goals, skipped meals and meals. A meal is one eater's dish and meal size at a mealtime on a day, and the planner tunes each meal size to that eater's goals. A dish is one cooking of a recipe, and several eaters' meals can be served from it. How much eaters share is set per mealtime: Together (one dish, a must), Prefer together (each extra dish counts against the plan, with an importance) or Separate. Goals belong to one eater or to the household (everyone's totals combined, which is what cost needs). For now, eaters belong to the plan setup. Nothing of this is built yet. The app and the solver still assume one eater, with one recipe and one portion per mealtime on a day.

## Considered options

- **One eater only.** It is what the code does today and it is cheapest now. It was rejected because the user wants to plan for a household. Adding eaters later, once the storage, API and UI have grown around one portion per mealtime, costs moderate-to-expensive churn in every layer.
- **One shared recipe per mealtime for all eaters.** It is cheap in the solver, but it rules out different breakfasts. It became one setting (Together) instead of the model.
- **An "appetite" factor per eater** that scales each recipe's meal size limits, so a small child is not held to the 0.5-portion floor. It was dropped as an odd concept, because goals already tune meal sizes. Per-eater meal size limits are listed in `docs/superpowers/specs/future-features.md` in case children turn out to be squeezed.

## Consequences

- The plan stores meals per eater, with the dish as a separate thing that meals point to. Eaters therefore share a dish by reference, not because a meal has one recipe.
- The solver chooses a dish per eater and mealtime on a day, so the model grows with the number of eaters, and solve times grow with it.
- Without a sharing preference, a household could get one dish per person at every mealtime. The Sharing setting is what keeps cooking effort sane.
