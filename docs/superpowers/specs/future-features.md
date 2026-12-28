# Meal Plan Optimizer — Future Features & Alternatives Considered

Candidates deliberately deferred past v1. None of these require the v1
engine to be redesigned around them, but each would need its own design
pass before implementation.

**Note:** recipes/dishes as the meal-composition unit were originally
listed here as a deferred feature (v1 was scoped to raw-food buckets
only, design doc decision #1) but were promoted into v1 by decision #22
after design review — see decisions #1 and #22 in
[`2026-09-15-meal-optimizer-design.md`](2026-09-15-meal-optimizer-design.md).

## Deferred product features

- **Per-meal constraints.** v1 constraints apply at day or horizon scope
  only (decision #4). Constraining an individual meal slot (e.g. "dinner
  ≥ 30g protein") is a possible later extension.
- **External nutrition/price data import.** v1 uses a user-maintained
  local ingredient database only (decision #8). An importer from a public
  dataset (USDA FoodData Central, Open Food Facts, etc.) is a clean
  later addition. **Built since:** ingredients from Livsmedelsverket
  ([`2026-11-03-ingredient-data-sources-design.md`](2026-11-03-ingredient-data-sources-design.md)),
  recipes from a link or text
  ([`2026-11-07-recipe-import-design.md`](2026-11-07-recipe-import-design.md)), and
  products with prices and nutrition from Mathem
  ([`2026-12-27-store-products-design.md`](2026-12-27-store-products-design.md)).
- **Show and type every amount in the preferred unit (user request).**
  [`2026-11-03-units-design.md`](2026-11-03-units-design.md) uses the
  preferred unit per category only as the default for new things. A
  later version would show every amount (recipe amounts, values, goals)
  in the preferred unit and convert what is typed back.
- **Mass ↔ volume per ingredient (user request).** Converting g of
  oats to dl needs the ingredient's density, so the units spec converts
  within a category only. A density per ingredient (possibly from a
  data source) would allow it.
- **Scheduled update of data source files.** A GitHub Action that runs
  an import script on a schedule and opens the pull request with the
  new data file, instead of running it by hand.
- **UI.** Web, desktop, or mobile front end. None planned for v1.
- **Persistence.** Database, saved plans, user accounts. None planned
  for v1.
- **CLI.** v1 is a library only, driven by tests (decision #12).
- **GUI: recipe management screens (user request).** The first GUI
  design covers setting up a plan only and assumes the recipe catalog
  exists. A later screen (or set of screens) adds, edits and removes
  recipes, and with them ingredients, attributes and tags. Storing them
  between sessions rides on the persistence item above.
- **GUI: Swedish and English text (user request).** All GUI text kept
  as translatable resources with Swedish and English to choose from.
  The first GUI ships English only, so the Swedish wording of the
  domain terms (goals, must and prefer, serving multiplier, and so on)
  can be settled later.
- **GUI: export and import as a JSON file (user request).** Neon's free
  plan can only restore to a point in the last 6 hours
  ([`2026-10-22-gui-tech-stack-design.md`](2026-10-22-gui-tech-stack-design.md)).
  One endpoint each to download all data as a JSON file and load it
  back would give the owner a copy on their own machine. Left out of
  the first version.
- **GUI: recipes that serve several portions. Built in R2.** The library
  has no "serves N" field, so the GUI enters a recipe for one portion. A
  "serves [4]" field that divides the amounts makes typing in
  cookbook recipes easier. **Designed** in
  [`2026-11-07-recipe-import-design.md`](2026-11-07-recipe-import-design.md)
  (decision 9 there).
- **Clashing Must goals: suggest a bound that works (user request).**
  When STRICT mode finds no plan, the GUI shows the clashing hard
  constraints with their bounds editable, but the library only says
  *which* constraints clash (decision #14, minimal conflict report), not
  how far a bound must move. Finding a bound that works is trial and
  error today. A later version should suggest the smallest change that
  makes the plan possible, e.g. "Cost at most 340 kr would work". This
  is close to RELAX mode (also decision #14), which already plans to
  solve with the clashing constraints softened and report the misses.
- **Clashing Must goals: say which side of a range clashes (user
  request).** A range constraint (both `min` and `max`) has one guard
  switch per constraint and day (`builder/limits.py`), covering both
  sides, so the conflict report cannot tell whether the minimum or the
  maximum is the problem. The GUI therefore shows both bounds for such
  a goal. A later version should report the side, e.g. by giving each
  side its own switch.

- **Planned batch cooking / leftovers.** Decision #26 lets a pivot
  *ingest* leftovers that already exist, but v1 never plans them. A
  later extension would let the optimizer choose to cook a batch once
  (cost and effort charged once) and spread its portions across several
  slots or days, with shelf-life limits.

- **Pantry persistence and management UI.** Decision #27 defines an
  in-memory `Pantry` with add/remove/adjust/expiring-soon operations, but
  saving it between sessions, plus the screens/CLI for day-to-day
  stock-keeping, ride on the persistence and UI items above. Natural
  extras: barcode/receipt entry, "expiring soon" notifications, and
  suggesting a recipe for what is about to go off even when no plan is
  being generated.
- **Shopping list with pack sizes and store prices.** The products of
  Mathem now have both, for a later list to use. Decision #27 yields
  a raw per-ingredient `buy` quantity for free; rounding to purchasable pack
  sizes and carrying the pack leftovers forward as pantry lots (open
  question #17) is a later refinement.
- **Product selection inside the optimizer.** Decision #35 picks
  products after the meal plan is solved. A later version would add
  integer pack-count variables per product to the MILP so recipes and
  products are chosen together: honest cost, leftover-aware planning and
  budget constraints on real prices (open question #17, option C). Costs
  to design for: more integer variables, shelf-life rules for leftover
  lots, and solve time against the #24 reference scale. Today the user's
  default product is the one that counts.
- **Cook-ahead (separate cook day).** Decision #34 draws pantry stock on
  the eat day. A later feature, best built with planned batch cooking,
  would give a dish a cook day distinct from its eat day (per-recipe
  offset or per-slot prep day were the options discussed) so pantry
  draw-down and expiry checks use the cook day.

- **Staple ingredients.** Decision #33 treats every ingredient alike in
  v1. A later per-ingredient `staple: true` flag would mean "assumed
  always on hand" for things like salt, oil, spices and water: no pantry
  lots, never in the `buy` list, no waste penalty. Nutrients would still
  count either way (oil has calories). Options discussed for cost:
  charge it at eat-time from its per-unit price (keeps budgets honest
  for staples that are not negligible, like olive oil), or ignore it
  (simplest, fine for water, salt and spices). Leaning towards the
  former if built.

- **Constraints on selected days and dates (user request).** Today a
  day-scope constraint applies to every day of the plan (decision #39
  sets only day vs. horizon scope). The user wants a constraint to apply
  to chosen days only, for example:
  - one weekday ("only Mondays");
  - a set of weekdays ("Monday to Friday", "Saturday and Sunday");
  - specific calendar dates ("on 2 October").

  This needs the plan to know real dates, not just day indices: the
  request gets a `start_date` (calendar date of day 0), which decision
  #27 (pantry with lots and expiry dates) already introduces for expiry
  dates; each day's date and weekday follow from it. A constraint would
  then take an optional day selector (weekdays and/or dates; none means
  every day). Open points: whether horizon-scope constraints can also be
  restricted (e.g. "average over weekdays only", where
  `average_per_day` would divide by the number of selected days), and
  how a selector naming a date outside the plan is reported. It stays
  linear, so it adds no solver cost: the builder just emits the
  constraint for the selected days.

- **Configurable penalty shape for soft constraints, e.g. squared
  error (user request).** Today a missed soft bound costs
  `weight * miss / reference`: linear in the miss, and expressed as a
  fraction of the bound (decision #17, penalties as percent of the
  violated bound). The user wants to try a least-squares style instead,
  where the cost grows with the square of the miss, so one large miss
  costs more than several small ones adding up to the same total.
  - **Units:** squaring raw misses (10 g protein vs. 100 in cost) would
    not be comparable. Squaring the already normalized miss avoids this:
    `weight * (miss / reference)^2`, so a 10 % miss costs 0.01 whatever
    the unit.
  - **Configuration:** a penalty shape per constraint (or a request
    default), e.g. `linear` (today) or `squared`, possibly more later
    (dead zone, capped).
  - **Solver cost:** the model is linear today. A squared penalty is
    convex, so a piecewise-linear approximation (a few slack segments
    with rising slopes) keeps it linear and exact enough. CP-SAT can
    also model products of integers directly, but that tends to solve
    more slowly. Measure against decision #24's reference scale (200
    recipes, 14 days, 3 meals) before choosing.
  - **Open point:** squared penalties are harder to read in the
    violation report; report the miss and its percent as now, plus the
    penalty it cost.

## Deferred from the recipe import design

Left out of
[`2026-11-07-recipe-import-design.md`](2026-11-07-recipe-import-design.md)
on purpose (user decisions, 2026-11-04 to 2026-11-07).

- **Recipe lists (user request).** Named subsets of the recipe
  catalog, like playlists. On the Plan page the user picks a list, and
  only its recipes reach the solver; the tag filters (slice 10) narrow
  it further, and the recipe count reflects both. The library does not
  change: the server passes only the list's recipes. Worth building
  once the catalog has several hundred recipes. Sub-project 2 of the
  recipe import work; needs its own spec.
- **New ingredients suggested from Livsmedelsverket (user request).**
  When an imported line matches none of the user's ingredients, look
  the food up in Livsmedelsverket's open food database and propose a
  new ingredient with the user's attributes filled in, for the user to
  confirm. Needs a one-time mapping from the user's attribute names to
  Livsmedelsverket's nutrients (e.g. `protein` = Protein, g per
  100 g); attributes with no counterpart, like price, stay empty. USDA
  FoodData Central and Open Food Facts are alternatives.
- **Import from a photo.** A cookbook page or handwritten recipe,
  through a model that reads images, into the same draft and review.
- **Reusable sub-recipes.** A recipe used inside another ("1 batch
  guacamole" in a burrito), expanded into ingredients when a plan is
  made. Open: amounts of a component (batches or grams), nesting,
  refusing loops, whether a component can be a meal on its own, and
  recognizing an existing component on import. A section could later
  become "use my guacamole recipe here".
- **Per-section instructions.** Instructions are one text per recipe;
  split them by section if that turns out to be missed.
- **Bulk import.** Feeding many recipes through the same pipeline from
  a dataset or by scraping whole sites. Check each source's terms and
  copyright first: ingredient lists are mostly facts, instruction text
  is not.

## Deferred from the store products design

Left out of
[`2026-12-27-store-products-design.md`](2026-12-27-store-products-design.md)
on purpose, or found while building it.

- **Other stores.** The tables record the store, and a store is one small
  interface (search, and read one product). The app's texts and the server's
  setting name Mathem.
- **Multi-buy offers ("4 för 14 kr").** The page has them; the price used is that
  of one pack. An ordinary sale counts, since it is the current price.
- **Price history and price comparison.** Only the latest price is kept.
- **Filling a Mathem cart,** which needs signing in there.
- **Refreshing prices at night.** Prices over 7 days old are refreshed when the
  app is opened. A scheduled run would need something that wakes the server.
- **Tags from a product's allergens or labels.** The ingredients text is stored
  with the product, and used for nothing yet.
- **Fewer generic marks.** Every value that doesn't come from a product is marked
  "generic", also in recipes and plans without any product. It is a starting point,
  to be narrowed if it turns out to be noise.
- **AI calls left today.** The Products page says how many calls a search will
  take, but not how many are left, as the server doesn't tell.

## Alternative optimization approaches considered (not chosen for v1)

v1 uses a single MILP model per plan-generation call (decision #13:
option A). Two alternatives were sketched during design and set aside —
kept here in case v1's approach hits a wall (e.g. solve times become
impractical at large horizons/ingredient catalogs) and is worth revisiting:

- **Two-phase.** Solve day-level nutrient/cost totals first (ignoring
  meal structure), then distribute those totals across meal slots
  separately. Simpler individual models, but variety and cross-meal
  trade-offs end up split across two disconnected problems — added
  complexity without a clear payoff given per-meal constraints are out
  of scope for v1 anyway. Might become attractive if the single-model
  approach doesn't scale.
- **Metaheuristic (genetic algorithm / simulated annealing).** More
  flexible for nonlinear penalty shapes, but every constraint/attribute
  in this problem is linear (sum of per-unit value × quantity), so an
  exact/MILP solver is simpler to reason about and deterministic. Would
  only be worth reconsidering if a future extension introduces
  genuinely nonlinear objectives/constraints that a MILP can't express.
