# Meal Plan Optimizer — Design Notes (IN PROGRESS)

**Status:** All architectural decisions made, including all 10
holes/questions turned up by design review — see
[`open-questions.md`](open-questions.md). Decisions #26 (plan pivoting)
and #27 (pantry inventory with expiry) raised further open questions
there. Next up:
the concrete data model / constraint DSL, then the full architectural
design doc — see "Next steps" below.

**Path:** Architectural (new project, no existing code to change).

## Purpose

An app that generates a multi-day eating plan (which foods, in what
quantities, per meal, per day) that satisfies a set of user-defined
constraints (e.g. "protein ≥ 120g/day", "cost ≤ $15/day") as well as
possible. Constraints may conflict or be jointly infeasible — the app
should not simply fail in that case, but produce a "good enough"
compromise and be transparent about what was sacrificed and by how much.

The core optimization logic is the priority. No UI, persistence, or CLI
until the logic is solid.

## Decisions made so far

1. **Meal composition: recipes, not raw-food buckets.** Originally
   scoped for v1 as raw-food buckets (the optimizer freely combining
   individual ingredients per slot, no recipe concept, with a recipe-based
   mode deferred to later — see `future-features.md`'s history).
   **Reversed by decision #22**: freely-combined raw ingredients produced
   plans that don't read as real meals, so recipes are pulled into v1
   as the actual composition unit. The optimizer now selects one recipe
   (a fixed, named composition of ingredients) per `generated` slot, at a
   scalable serving size — see decision #22 for the full model. Raw
   ingredients still exist, just as recipe components rather than
   directly-selectable slot contents.

2. **Multi-day horizon.** The number of days in a plan is a configurable
   input to each plan-generation run (not fixed).

3. **Meals per day: configurable.** The number of meal slots per day
   (e.g. 3, or 4 with a snack) is also a configurable input per run, not
   hardcoded to 3. Refined by decision #19 into a per-day (not just
   per-run) configuration, with slots that can be generated, external,
   or absent.

4. **No per-meal constraints in v1.** Constraints apply at the **day**
   level (must hold for each individual day) or the **horizon** level
   (total/average across the whole plan) — not to individual meal slots.
   Meals are purely how the day's foods are grouped for output/display.

5. **Constraint scope: both day and horizon.** A constraint can require,
   e.g., "≥120g protein every day" (day-scoped) or "average ≤ 50g sugar
   per day over the week" / "total cost ≤ $100 for the week"
   (horizon-scoped). Both kinds must be supported.

6. **Compromise strategy: weighted penalties (goal programming).** Every
   constraint has a weight. Some constraints can be marked **hard**
   (must never be violated — e.g. a budget cap) while the rest are soft.
   The optimizer minimizes the total weighted violation of soft
   constraints, subject to all hard constraints holding. Example:

   ```
   Cost ≤ $15/day        [HARD]
   Protein ≥ 120g/day    weight 5
   Calories 1800-2200/day weight 3
   Sugar ≤ 50g/day       weight 1

   minimize: 5×(protein shortfall) + 3×(calorie deviation) + 1×(sugar excess)
   subject to: cost ≤ $15 always
   ```

7. **Ingredient attributes are fully user-definable.** There is no fixed
   nutrient list baked into the app. An ingredient carries an arbitrary set of
   named attributes (protein, calories, sugar, cost, glycemic index,
   caffeine — whatever the user wants to track), each with a per-unit
   value. Constraints are written against attribute names, so adding a
   new trackable attribute never requires a data-model or engine change.

8. **Ingredient data source: user-maintained local database only (v1).** No
   external nutrition API / public dataset integration yet. The user
   enters their own ingredients (name, per-unit attribute values, per-unit
   price). An importer from a public dataset (USDA FoodData Central,
   Open Food Facts, etc.) is a clean later addition and must not require
   changing the optimizer itself.

9. **Quantity granularity is per-ingredient, not global.** Each ingredient declares
   its own granularity:
   - **continuous** — any gram amount (e.g. rice, oil), or
   - **discrete** — must be an integer multiple of a defined unit size
     (e.g. "1 egg = 50g", "1 can = 400g").

   This means the solver must handle a genuine **mixed-integer** linear
   program (continuous variables for some ingredients, integer variables for
   others) — not a pure LP. Decision #22 reuses this same
   continuous/discrete choice for a recipe's serving-size multiplier.

10. **Variety is encouraged, via the same generic mechanism.** Rather
    than a special-cased "variety" feature, repetition is discouraged
    using the same weighted-constraint machinery as everything else —
    e.g. a default soft rule like "using the same ingredient more than N times
    across the horizon costs W per excess use," with sensible defaults
    that the user can override or disable like any other constraint.

11. **Tech stack: Python.** Reason: mature, free, well-documented
    mixed-integer solvers exist for Python (OR-Tools, PuLP+CBC); the
    JS/TS ecosystem's MILP support is comparatively weak and risky for a
    problem that structurally requires integer variables (see #9).

12. **Interface for v1: library only, driven by tests.** No CLI, no
    persistence layer, no UI. The deliverable is a well-tested Python
    package/API that a future CLI, API service, or UI can import. Manual
    poking-around happens through the test suite, not a REPL/CLI.

13. **Optimization structure: single MILP model per plan-generation
    call.** One optimization problem covers everything: quantity
    variables per ingredient per meal-slot per day (mixed continuous/integer
    per ingredient's granularity), binary "is this ingredient used here" indicators
    (needed for unit-linking and for detecting repeats for variety), and
    goal-programming slack variables for every soft constraint at
    whatever scope (day/horizon) it's defined at. Objective = weighted
    sum of all slack/violation terms + variety penalty, subject to hard
    constraints. Solve with OR-Tools (backend and continuous-vs-integer
    representation finalized in decision #15). Deterministic, one
    coherent model. Two alternatives (two-phase solving, metaheuristics)
    were considered and set aside — see
    [`future-features.md`](future-features.md) for why, and for when
    they might be worth revisiting.

    Decision #22 updates the per-slot decision variables described
    above: instead of a quantity variable and "used" indicator per
    *ingredient* per slot, each `generated` slot now gets a "recipe R used
    here" binary per recipe and a serving-multiplier variable — the
    single-MILP structure and solve approach are unchanged.

14. **Hard-constraint infeasibility: two solve modes, automatic minimal
    relaxation, per-constraint `relaxable` flag.** Resolves open
    question #1 from [`open-questions.md`](open-questions.md).

    - **STRICT mode.** All hard constraints are enforced exactly as
      given. If the hard-constraint set alone is infeasible, no plan is
      produced. Instead the engine returns a conflict diagnostic naming
      the hard constraints involved, found via an elastic/phased
      formulation: give every hard constraint a slack variable gated by
      a "violated?" binary, and first minimize the *count* of
      nonzero-slack binaries. The constraints flagged nonzero in that
      minimal solution are the reported conflicting set (a minimal, not
      necessarily unique, explanation of the infeasibility). On the v1
      CP-SAT backend this is implemented via CP-SAT's native
      solve-with-assumptions / minimal-unsat-core support rather than
      hand-rolled slack/binary pairs — see decision #15.

    - **RELAX mode.** Automatically finds and applies the smallest
      relaxation that restores feasibility, in three phases: (1) the
      same minimal-count phase as STRICT to find *which* hard
      constraints must give (restricted to constraints with
      `relaxable: true`), (2) minimize the *total slack magnitude* on
      just that flagged set to find *by how much* each must loosen at
      minimum, (3) fix those as new, looser bounds and solve the normal
      goal-programming objective over everything else as usual. The
      result's report lists exactly which hard constraints were
      relaxed and by how much. If the minimal conflicting set can only
      be resolved by loosening a constraint marked `relaxable: false`,
      RELAX mode reports the same infeasibility diagnostic as STRICT
      instead of touching it.

    - **`relaxable` flag.** Every hard constraint has a `relaxable: bool`
      field, default `true` (irrelevant for soft constraints). Set it
      `false` to pin a constraint (e.g. a hard allergy exclusion) as
      immovable even under RELAX mode.

    - **Manual override.** After either mode reports a conflict, the
      user can hand-edit the `PlanRequest` (loosen specific bounds by
      their own chosen amount, change `relaxable` flags, etc.) and
      re-run in STRICT mode. This isn't a separate engine mode — it's
      just STRICT/RELAX plus a caller free to change the request between
      calls.

    - **Hard constraints are inequalities only** (`≤`/`≥`), never exact
      equality — equality combined with discrete/integer quantities is a
      common accidental-infeasibility source (can't always hit an exact
      number with whole eggs/cans). A soft constraint can still target
      an exact value via a two-sided deviation penalty.

15. **Solver backend: OR-Tools CP-SAT for v1, behind a swappable
    interface.** Resolves open question #2 from
    [`open-questions.md`](open-questions.md).

    - **v1 uses CP-SAT.** CP-SAT only works over integers, so decision
      #9's genuinely continuous ingredients (e.g. rice, oil) are represented
      as integers at a fixed, documented precision rather than true
      reals — a deliberate, bounded rounding, not an approximation
      users need to reason about. Default precision (overridable):
      ingredient quantities in **centigrams** (0.01g resolution, i.e. grams ×
      100), monetary values in **tenths of a cent**, and each
      user-defined attribute (decision #7) carries a `precision`
      (decimal places, default 3) used to scale its per-unit value to
      an integer at model-build time. At these resolutions the rounding
      is not meal-planning-relevant in practice.
    - **Why CP-SAT over a true-continuous MILP backend (MPSolver +
      CBC/SCIP):** this problem is binary/combinatorics-heavy (the
      "used here" indicators, variety-counting, and decision #14's
      relaxation phases), where CP-SAT tends to be faster and more
      robust than CBC. CP-SAT also has native solve-with-assumptions /
      minimal-unsat-core support, which directly implements decision
      #14's "find the minimal conflicting set of hard constraints" step
      — no hand-built elastic/big-M encoding needed for that part.
    - **Kept swappable, not hardcoded.** The engine's model-building
      code (turning `Ingredient`/`Constraint`/`PlanRequest` into
      variables/constraints/objective) is written against a
      solver-agnostic internal representation; the translation to
      CP-SAT's API is isolated behind a single backend adapter. A future
      true-continuous backend (MPSolver/CBC/SCIP) can be added as an
      alternative adapter — using real-valued variables directly, no
      scaling — and exposed as a user-selectable option, without
      rewriting the model-building layer. Not built in v1; just
      designed so it's an additive change later.

16. **Per-slot quantity cap: soft, via the same weighted-constraint
    mechanism as variety, with a required per-ingredient declared serving
    size.** Resolves open question #3 from
    [`open-questions.md`](open-questions.md).

    - Every ingredient declares its own `max_serving_size` (a quantity, in the
      same units as its granularity — decision #9), required alongside
      granularity, since a sensible max varies hugely by ingredient (a
      tablespoon of oil vs. a bowl of rice — no single global number
      fits both).
    - Not a new hard-limit concept: it's a default soft constraint using
      the same goal-programming mechanism as everything else (decision
      #6) — the same pattern decision #10 already uses for variety.
      "Quantity of an ingredient in one slot beyond its `max_serving_size`"
      is treated exactly like any other constraint's shortfall/excess:
      it costs `weight × excess` toward the total penalty the optimizer
      minimizes, with a sensible default weight, user-overridable or
      disableable per ingredient like any other constraint.
    - Staying soft (rather than hard) avoids introducing a second
      hard-limit concept alongside the hard/soft constraint system, and
      avoids adding a new way to trigger decision #14's infeasibility
      handling if a cap is set too tight.
    - **Retargeted by decision #22**: since `generated` slots now hold
      one recipe rather than freely-chosen raw ingredients, this cap applies
      to a recipe's serving-size multiplier (`max_serving_multiplier`)
      instead of a raw ingredient's quantity. Same mechanism, same rationale,
      just relabeled from ingredient to recipe.

17. **Weights are normalized: deviation is measured as percent of the
    violated bound, not a raw absolute amount.** Resolves open question
    #4 from [`open-questions.md`](open-questions.md).

    - Every soft constraint's contribution to the objective is
      `weight × (deviation / reference)` instead of `weight × deviation`.
      This makes weights comparable across attributes on wildly
      different scales (protein grams, calories, dollars, …) — a
      "weight 5" now means the same thing regardless of the attribute's
      natural units.
    - **Default reference: the bound being violated.** For "protein ≥
      120g," reference = 120 (a 12g shortfall = 10% deviation). For a
      range like "calories 1800-2200," reference = whichever bound
      (1800 or 2200) is violated. No extra input needed for the common
      case — it falls out of the constraint already written.
    - **Override for zero/awkward targets.** A constraint may specify
      an explicit `normalization_reference` to use instead of its own
      target/bound, for cases where the target is 0 or otherwise a bad
      denominator (e.g. a goal expressed as "minimize toward zero").
    - This applies uniformly to the goal-programming objective
      (decision #6), and therefore also to the default variety
      (decision #10) and per-slot-quantity (decision #16) constraints,
      whose "reference" is their own threshold/serving-size value.

18. **Horizon-average constraints auto-generate a same-valued day-level
    guard-rail.** Resolves open question #5 from
    [`open-questions.md`](open-questions.md).

    - Whenever a horizon-scoped average constraint is declared (e.g.
      "average sugar ≤ 50g/day over the week"), the engine automatically
      adds a companion **day-scoped soft constraint** with the same
      value and comparator (e.g. "sugar ≤ 50g" applied to each
      individual day), at a lower default weight than an explicit
      user-written day constraint would get. This prevents the average
      being satisfied by concentrating everything into one or two days
      while the rest are near-zero, without inventing an arbitrary
      multiplier — it reuses the number the user already wrote.
    - **Overridable per constraint**, via an `add_day_guardrail: bool`
      field (default `true`) and its own weight if the user wants to
      tune the guard-rail's strength independently of the horizon
      constraint's weight.
    - Follows the same "sensible default, always overridable" shape as
      the variety (#10) and per-slot-quantity (#16) defaults, and is
      itself subject to the weight normalization from decision #17.

19. **Per-day slot configuration, with three slot kinds: `generated`,
    `external`, `absent`.** Refines decision #3 (which fixed "meals per
    day" as one number for the whole run) into a per-day configuration:
    each day in the horizon declares its own list of meal-slots, and
    each slot has a `kind`:

    - **`generated`** — today's only behavior: the optimizer selects a
      recipe and serving-size multiplier for this slot (decision #22),
      subject to the per-slot serving cap (#16, retargeted by #22) and
      counted for variety (#10, generalized by #23).
    - **`external`** — the slot exists on that day but is *not*
      optimized: no food selection happens for it. The caller instead
      supplies a fixed attribute-value vector for it directly (plain
      attribute-name → value pairs, same free-form attributes as
      decision #7, e.g. `{calories: 700, cost: 25, protein: 40}` for a
      restaurant meal). These fixed values are added as constants into
      that day's attribute totals wherever day-scoped constraints (#5)
      or their derived guard-rails (#18) sum things up. An `external`
      slot contributes no decision variables and doesn't participate in
      variety tracking or the per-slot serving cap, since no specific
      food was chosen for it.
    - **`absent`** — the slot doesn't exist for that day at all (e.g. no
      breakfast on a given day) — contributes nothing to that day's
      totals, and isn't counted toward decision #20's "meals served"
      floor for that day.

    This lets a horizon mix days freely — e.g. Monday has
    breakfast/lunch/dinner all `generated`; Tuesday has breakfast
    `absent` but the same daily-calorie constraint still holds across
    the remaining `generated` slots; Wednesday has dinner marked
    `external` with an assumed restaurant-meal contribution, while
    breakfast/lunch stay `generated`.

20. **"Eat nothing" guard: configurable, per-day minimum number of
    served `generated` slots.** Resolves open question #6 from
    [`open-questions.md`](open-questions.md), building on decision #19.

    - Each day specifies `min_meals_per_day`: the minimum number of
      that day's `generated` slots which must end up with a recipe
      selected (decision #22). Defaults to *all* of that day's
      `generated` slots (the strictest, traditional setting),
      overridable down to any lower count, or to `0` to disable the
      floor entirely for that day.
    - A slot counts as "served" using the same per-slot recipe-used
      indicators the MILP already has from decision #22, aggregated
      per slot: "at least `min_meals_per_day` of this day's `generated`
      slots have a recipe-used indicator = 1."
    - `external` and `absent` slots don't participate in this count in
      either direction — they neither need to be "served" nor count
      toward satisfying the minimum.
    - Enforced as a **hard** constraint, `relaxable: true` by default
      like other hard constraints (decision #14), so RELAX mode can
      still loosen it in a genuinely constrained scenario rather than
      just reporting infeasible.

21. **Range constraints get a richer `Constraint` shape with explicit
    `min`/`max`, replacing the single `(attribute, comparator, target)`
    sketch.** Resolves open question #7 from
    [`open-questions.md`](open-questions.md).

    - A `Constraint` carries optional `min` and `max` bounds on an
      attribute (either may be omitted for a one-sided constraint, both
      present for a range like "1800–2200 kcal").
    - Deviation is computed independently against whichever bound is
      violated, using decision #17's normalization (percent of the
      violated bound) — a value below `min` is only measured against
      `min`, a value above `max` only against `max`; a value inside the
      range contributes zero deviation.
    - `weight` defaults to a single value applied symmetrically to both
      sides. An optional `weight_below`/`weight_above` override lets a
      caller penalize the two directions differently (e.g. going over a
      calorie/cost budget hurts more than going under).
    - A range constraint is still one `Constraint` object: one
      `relaxable` flag (decision #14) and one day-guardrail setting
      (decision #18) apply to both sides together, rather than risking
      two independently-edited constraints drifting out of sync. A
      caller who genuinely wants independent relaxability/guardrails per
      side can still express the range as two separate one-sided
      constraints on the same attribute — that shape remains valid, it's
      just not the default for an ordinary two-sided range.

22. **Recipes are the meal-composition unit for `generated` slots: one
    recipe per slot, with a scalable serving-size multiplier.** Reverses
    decision #1's original "buckets, not recipes" scope — recipes are
    pulled into v1 because freely-combined raw ingredients produced meal plans
    that don't read as real meals.

    - **Recipe definition.** A `Recipe` is a named catalog entry: a
      fixed list of `(ingredient, quantity)` pairs at defined proportions
      (its "1×" / base serving). A recipe's attribute totals (calories,
      cost, protein, etc. — decision #7's free-form attributes) are
      *derived*, not separately entered: summed from its ingredients'
      per-unit attribute values × their fixed quantities. Editing a
      ingredient's attribute value automatically updates every recipe that
      uses it.
    - **One recipe per `generated` slot.** Each `generated` slot
      (decision #19) selects at most one recipe from the catalog — a
      binary "recipe R used in this slot" indicator, the same shape as
      decision #13's old per-ingredient "used here" indicator, just
      recipe-indexed. Raw ingredients are no longer directly selectable
      within a `generated` slot; they only appear as recipe
      ingredients.
    - **Scalable serving-size multiplier.** When a recipe is selected,
      the optimizer also picks a serving multiplier (base recipe =
      1.0×) that scales every ingredient's quantity — and therefore the
      recipe's whole attribute vector — proportionally, preserving the
      recipe's ingredient ratios. This is what lets the optimizer
      fine-tune totals without inventing odd food combinations. The
      multiplier is a continuous quantity, integer-scaled per decision
      #15 like any other continuous decision variable.
    - **Granularity per recipe.** Whether a recipe's multiplier is
      continuous or must land on discrete steps (e.g. only half-serving
      increments) is declared per recipe, mirroring decision #9's
      per-ingredient continuous/discrete granularity — some recipes make
      sense scaled smoothly, others don't.
    - **Serving-size cap retargeted from decision #16.** The soft
      per-slot quantity cap now applies to a recipe's serving
      multiplier instead of a raw ingredient's quantity: every recipe
      declares a `max_serving_multiplier`, penalized softly like any
      other constraint if exceeded — same mechanism, same rationale, as
      decision #16.
    - **Ingredient-level totals stay fully derivable.** Because a
      recipe's composition is fixed and known, "how much chicken was
      served this horizon" is still a computable linear expression (sum,
      across every slot/recipe containing chicken, of that slot's
      recipe-used indicator × multiplier × chicken's fixed quantity in
      that recipe) — moving to recipes as the selection unit doesn't
      lose ingredient-level visibility, it's just derived rather than
      directly selected. Decision #23 builds ingredient-level variety on
      this.

23. **Variety (resolves open question #8) operates over groups, at
    three levels, counted per occurrence.** Generalizes decision #10 now
    that recipes (decision #22) are the selection unit.

    - **Recipe-level.** "Don't use the same recipe more than N times
      across the horizon" — the direct case, using the recipe-used
      indicator from #22.
    - **Ingredient-level.** "Don't overuse chicken across all recipes" —
      a derived group: every recipe containing that ingredient
      contributes to one shared usage count, using the linear
      derivation from decision #22's last point.
    - **Tag/category-level.** "Alternate meat and vegetarian meals" —
      recipes carry optional user-defined tags (e.g. `meat`,
      `vegetarian`, `vegan`); a group is every recipe sharing a tag,
      again a shared usage count.
    - All three are the same generic weighted-cap mechanism (decisions
      #10/#6/#17) applied to different groupings of the same underlying
      recipe-used indicators — no separate variety concept per level. A
      single recipe with no tags is just a group of one, so recipe-level
      variety is a special case, not a different mechanism.
    - **Counting rule.** A group's usage count increments once per
      **occurrence** — once per `(day, slot)` where a group-member
      recipe was selected — so the same recipe (or two different
      recipes in the same tag group) appearing in both breakfast and
      dinner on one day counts as two uses, not one. This directly
      reflects monotony: eating the same thing twice in a day is more
      repetitive than once.

24. **Reference scale, solve-time budget, and `solve_status` reporting.**
    Resolves open question #9 from [`open-questions.md`](open-questions.md).

    - **Reference scale.** The engine is designed and tested to
      comfortably solve to proven optimality within the default time
      budget at: up to **200 recipes** in the catalog, a **14-day**
      horizon, and **3 slots/day** (up to 8,400 recipe×slot×day "used
      here" binaries, decision #22, plus one serving-multiplier
      variable each). This isn't a hard cap enforced by the code —
      larger inputs are still accepted — it's the benchmark the test
      suite and default timeout are chosen against. Handling larger
      inputs well is a welcome bonus, not a requirement, for v1.
    - **Solve-time budget.** `PlanRequest` gets an optional
      `solve_time_limit` (default **30 seconds**, user-overridable),
      passed to CP-SAT as a wall-clock cutoff.
    - **`solve_status` on the result.** Every `Plan` result reports which
      of these applied: `OPTIMAL` (solved and proven best within the
      budget), `FEASIBLE` (time limit hit, but a usable plan was found —
      not proven best), `INFEASIBLE` (proven no hard-constraint-satisfying
      plan exists — see decision #14), or a distinct timeout-with-nothing
      case when the limit is hit before any feasible plan is found at
      all. Callers can tell a proven-best plan from a "good enough for
      now" one.

25. **Solver determinism: fixed seed and single-threaded CP-SAT, plus a
    mix of exact-output and property-based tests.** Resolves open
    question #10 from [`open-questions.md`](open-questions.md).

    - **Pin CP-SAT's determinism knobs.** A fixed random seed and
      `num_search_workers=1` (single-threaded search) make a given model
      solve to the same result every run on a given OR-Tools version —
      this is close to free and removes most run-to-run nondeterminism.
      It does not, by itself, give a *documented* tie-breaking rule for
      which of several equally-optimal plans is returned — just a
      reproducible one.
    - **No invented tie-breaking rule.** Defining one (e.g. "prefer
      lower total quantity," "prefer alphabetically-first recipe") would
      add real modeling complexity for little payoff, since it's rarely
      something a user-facing decision actually depends on. Not pursued.
    - **Two test styles, used where each fits:**
      - **Small, deliberately-designed scenarios** (few recipes, short
        horizon, an objective with a clear unique optimum — chosen so no
        plausible tie exists) assert the **exact plan output** directly.
      - **Larger or tie-plausible scenarios** assert on **properties**
        instead: all hard constraints hold, the objective/penalty value
        matches the expected optimum, `solve_status` (decision #24) is
        as expected, specific attributes/recipes fall within expected
        bounds — without pinning down the exact plan contents.
    - Both styles coexist in the test suite (decision #12); which one
      applies is a per-test-scenario design choice, not a global rule.

26. **Plan pivoting: re-plan mid-horizon around what's already been
    cooked and eaten.** Driven by the user story: *"As a user, I want to
    pivot a meal plan after having cooked one or more of the meals in
    it, so I'm not locked into an already generated plan."* Example: a
    two-week plan exists; one meal was cooked yielding three portions,
    one eaten and two stored in food boxes; the user's schedule then
    changes and they need to re-generate or re-schedule — with the
    stored boxes counted as part of the new plan.

    Pivoting is **not a new solver mode**. It's a new kind of
    `PlanRequest` input to the same single-MILP engine (decision #13):
    a re-plan is a fresh solve over the remaining horizon, seeded with
    two extra pieces of state — *history* and *inventory*.

    - **History: a new slot kind, `consumed`** (extends decision #19's
      `generated` / `external` / `absent`). A `consumed` slot is a past
      slot that was actually eaten. Like `external` it is fixed and
      contributes no decision variables; its attribute vector is added
      as a constant to day and horizon totals. Unlike `external` it also
      records which recipe (and multiplier) was eaten, so it **counts
      toward variety groups** (decision #23) and toward ingredient-level
      totals. Day-scoped constraints are not evaluated for fully-past
      days (they can't be changed); **horizon-scoped constraints still
      span the whole original horizon** and include consumed slots, so
      "average sugar ≤ 50g/day over the two weeks" stays honest across
      a pivot rather than silently resetting.
    - **Inventory: stored portions as selectable, fixed-attribute
      items.** A `StoredPortion` group is `(recipe, attribute vector per
      portion, count_available, optional use_by_day)`. The attribute
      vector is captured when the batch was cooked (per-portion
      quantity at the cooked multiplier), not re-derived from the
      current recipe/ingredient data, so editing an ingredient later doesn't
      retroactively change a meal that already exists. Cooking a batch
      is recorded as a `CookedBatch` (recipe, multiplier, portions
      yielded, portions eaten, portions stored); the stored remainder
      becomes inventory.
    - **How the optimizer uses inventory.** Each `generated` slot may be
      filled by either a catalog recipe (decision #22) *or* a stored
      portion. Stored portions add a binary "portion group G used in
      this slot" indicator per slot (no serving-multiplier variable —
      the amount is fixed at one portion), with a per-group cap
      `Σ used ≤ count_available` and, if `use_by_day` is set, the
      indicator is forced to 0 for slots after that day (hard — food
      safety). Stored portions count toward variety groups under their
      source recipe, exactly like a freshly-planned occurrence.
    - **Use stored food first: a default soft constraint.** Same
      mechanism as variety (#10/#23) and the serving cap (#16): every
      stored portion left unused at the end of the horizon costs
      `weight × (unused portions / count_available)` (decision #17
      normalization), default weight high but not hard, overridable per
      group (e.g. a portion near its `use_by_day` can carry a higher
      weight). Soft by default so a pivot is never infeasible just
      because the user's new schedule can't fit all leftovers; a caller
      can set it to hard (relaxable per #14) to demand "must eat the
      boxes".
    - **Two pivot intents, both expressible as requests:**
      1. *Re-generate* — new slot configuration (decision #19), new or
         changed constraints, solve over the remaining horizon with
         history + inventory. The prior plan's uncooked meals are simply
         discarded.
      2. *Re-schedule* — keep the previously planned but uncooked
         recipes and just move them. Expressed as an optional
         `keep_planned` list on the request: recipes (with multipliers)
         the new plan should still contain, each a soft "include
         exactly once" requirement with its own weight (hard on request).
         Placement is left to the optimizer. Same mechanism as the
         stored-portion preference; no separate scheduler.
    - **Ownership of the "what happened" record.** v1 is library-only
      (decision #12) with no persistence, so the engine never mutates a
      plan. The caller passes `history` and `inventory` into a new
      `PlanRequest`; a thin helper, `Plan.pivot_request(as_of_day,
      cooked_batches, eaten)`, builds the follow-up request from a prior
      `Plan` plus what actually happened. Persisting that record is
      deferred with the rest of persistence.
    - **Solve cost.** A pivot shrinks the free variable set (fewer
      remaining `generated` slots) and adds only a handful of stored-
      portion binaries per slot, so it stays well inside decision #24's
      reference scale.
    - **Not covered here:** *planning* batch cooking in the first place
      (the optimizer choosing to cook once and eat across several
      slots). v1 plans one recipe per slot; the pivot story only needs
      to *ingest* leftovers that already exist. Deliberately-planned
      leftovers are listed in `future-features.md`. Open details —
      cost accounting for already-paid portions, shelf-life defaults,
      partial portions — are tracked as open questions #11-#13 in
      [`open-questions.md`](open-questions.md).

27. **Ingredient inventory ("pantry") with expiry: the plan consumes
    stock before it spoils.** Driven by the requirement: *the app should
    help the user manage the ingredients they have at home, and meal-plan
    generation should select recipes that use those ingredients — more
    precisely, it should make sure ingredients are used before they
    expire.*

    Like pivoting (#26), this is **not a new solver mode**: it is more
    `PlanRequest` input to the same single-MILP engine (#13) plus a small
    in-memory management API. The raw-ingredient store is called the
    **pantry**, to keep it distinct from #26's `inventory` of already
    *cooked* `StoredPortion`s.

    - **Data model.** A `PantryLot` is `(ingredient, quantity, expires_on?,
      acquired_on?)`. Quantity is in the ingredient's own unit (#9). An ingredient
      can have several lots with different expiry dates (e.g. two milk
      cartons). `expires_on` is the last day the lot is safe to eat
      (inclusive); omitted means non-perishable (dry goods, tins).
      Each lot also has `expiry_kind: use_by | best_before` (default
      `use_by`). `use_by` is the hard ban described below; `best_before`
      is advisory: usage after the date is allowed but costs a soft
      penalty (same #17 normalization, per unit used after expiry,
      default weight lower than the waste weight). Resolves open
      question #15. The
      request also gets a `start_date` (calendar date of day 0), required
      whenever any lot has `expires_on`, since horizon days are otherwise
      only indices.
    - **Demand, usage, purchase.** For each ingredient `f` and day `d`, recipe
      choices (#22) already determine demand `D[f,d]` as a linear
      expression (Σ over slots of recipe-used × multiplier × the
      recipe's fixed quantity of `f`). New continuous variables
      `use[lot,d] ≥ 0` say how much of a lot is eaten on day `d`:
      - `Σ_d use[lot,d] ≤ lot.quantity` (can't use more than owned),
      - `use[lot,d] = 0` for any `d` after `lot.expires_on` — **hard** for
        `use_by` lots (food safety, same posture as `use_by_day` in
        #26); for `best_before` lots, the soft penalty above instead,
      - `Σ_lot use[lot,d] ≤ D[f,d]` per ingredient and day, and
        **`buy[f,d] = D[f,d] − Σ_lot use[lot,d]`** is the quantity that
        must be bought fresh. Running out is never infeasible: the
        shortfall is simply purchased. Usage is tracked per day, not per
        slot; v1 assumes ingredients are used on the day they're eaten
        (no cook-ahead, consistent with the "not covered" note in #26).
    - **Use-before-expiry: a default soft constraint.** Same mechanism
      as variety (#10/#23), the serving cap (#16) and stored portions
      (#26). For each lot that expires within the horizon plus a
      `waste_lookahead_days` window (default 3), the unused remainder
      costs `weight × (unused / lot.quantity)` (#17 normalization), with
      a default weight high but not hard, overridable per lot or per ingredient.
      Lots that expire later than that window, and lots with no expiry,
      carry no waste penalty. Soft by default because a lot is sometimes
      unusable in any recipe (so hard would often be infeasible); a
      caller may set it hard (relaxable per #14) per lot, e.g. for
      anything it considers must-use. Lots already expired as of
      `start_date` are excluded from the solve and listed in the report.
    - **Pantry stock should look cheap: purchase-only cost accounting.**
      Food already at home is a sunk cost. Attributes flagged
      `accrues_on: purchase` (default for `cost`; resolves the cost half
      of open question #11 for raw ingredients) are totalled from
      `buy[f,d]` at the ingredient's per-unit price, not from recipe-derived
      totals. Nutrient-style attributes stay recipe-derived and are
      unaffected. So a recipe built from stock costs ~0 against a budget
      constraint — this is the *pull* toward pantry recipes, and the
      waste penalty is the *push* toward the soonest-expiring ones.
      Both are needed: without the waste term a non-binding budget would
      leave the optimizer indifferent to spoilage.
    - **Interplay with #26.** Pantry and pivots compose: when
      `Plan.pivot_request` records a `CookedBatch`, the batch's
      ingredient quantities are deducted from the pantry lots
      (earliest-expiring lot first) before the next solve. Stored
      portions (#26) use the same expiry-hard / waste-soft rules, just at
      the cooked-meal level.
    - **Outputs.** `Plan` gains a `pantry_report`: per lot, quantity used
      and quantity left unused with its expiry (i.e. predicted waste),
      lots excluded as already expired, and the aggregate `buy` list per
      ingredient, which is a shopping list for free.
    - **Management API (in-memory, no persistence) — confirmed.** The v1 library
      (#12) offers a plain `Pantry` object: `add(lot)`,
      `remove(lot_id)`, `adjust(lot_id, delta)`, `expiring_within(days,
      as_of)`, `expired(as_of)`, and `apply_cooked(batch)`. It is a
      value type the caller owns and passes into `PlanRequest`.
      *Persisting* it, and any UI/CLI around it, remain deferred with
      the rest of persistence and UI (see `future-features.md`).
    - **Solve cost.** Adds `lots × days` continuous (integer-scaled per
      #15) usage variables, only for ingredients that appear in some recipe.
      Reference scale (#24) extends to **≤150 lots**; the rest of the
      model is unchanged.
    - Open details — shelf life after opening, package sizes, staples, and
      cook-ahead — are open questions #17-#19 in
      [`open-questions.md`](open-questions.md).

28. **Attributes declare when they accrue: `accrues_on: purchase |
    cooked | eaten`.** Resolves open question #11 and generalizes the
    purchase-only cost rule in decision #27.

    - Every attribute (#7) carries `accrues_on`. Defaults: `cost` →
      `purchase`; all nutrient-style attributes → `eaten`. `cooked` is
      available for anything charged when a batch is made rather than
      when it is bought or eaten (e.g. effort/time, energy use).
    - **`purchase`**: totalled from `buy[f,d]` (#27), so pantry stock is
      free at eat-time because it was paid for at purchase.
    - **`cooked`**: lands on the day a batch is cooked, at that batch's
      full amount. In a pivot, a `CookedBatch` (#26) books its `cooked`
      attributes into history on its cooking day.
    - **`eaten`**: lands on the day a portion is eaten (the behaviour of
      every attribute before this decision).
    - **Stored portions (#26).** A stored portion contributes only its
      `eaten`-accruing attributes when used; its `purchase`/`cooked`
      attributes were already booked in history, so eating it never
      double-charges a horizon budget and never hides real spend.
    - **Consumed slots (#26)** likewise add only `eaten` attributes, and
      horizon-scoped constraints still span the whole original horizon
      including the cooked-day charges.
    - Cooked-from-scratch plan slots in v1 (one recipe per slot, #22)
      accrue `cooked` and `eaten` attributes in the same slot, so the
      flag changes nothing for them; it matters for pantry and pivots.

29. **Shelf life: optional defaults, always overridable by the caller.**
    Resolves open questions #12 and #16.

    - **Recipes** may declare `shelf_life_days`. When a `CookedBatch`
      (#26) is recorded without an explicit `use_by_day`, the stored
      portion's `use_by_day` is derived as cooking date + the recipe's
      `shelf_life_days`. No default means no derived date (the portion
      never expires unless the caller says so).
    - **Ingredients** may declare `shelf_life_after_opening_days`. When a
      pantry lot (#27) is marked opened (`opened_on`) without an
      explicit new `expires_on`, its effective expiry becomes
      `min(expires_on, opened_on + shelf_life_after_opening_days)`.
      `Pantry` gains `open(lot_id, on)` for this.
    - **Caller always wins.** An explicit `use_by_day` / `expires_on`
      supplied on a batch or lot overrides any derived value, in both
      directions.
    - **Freezing is not a separate state.** Freezing is modeled as the
      caller overriding the date (or splitting a lot and giving the
      frozen part a later `expires_on`). No per-ingredient frozen shelf life
      is stored, which keeps the data the user maintains small.
    - Derived dates feed the existing rules unchanged: `use_by` hard
      ban and waste penalty (#27), stored-portion rules (#26).

30. **Stored portions are whole, indivisible units.** Resolves open
    question #13.

    - A stored portion group's `count_available` is a non-negative
      integer, and a slot uses exactly one whole portion (as already
      stated in #26). The optimizer never plans fractions of a portion.
    - **Half-eaten or uneven portions are the caller's to re-record.**
      Eating half a box means the caller removes that portion from its
      group and adds a new group with the remaining amount: a
      `StoredPortion` with its own attribute vector (e.g. "half box",
      attributes scaled accordingly). Uneven batch yields are recorded
      the same way, as separate groups per portion size.
    - Both fall out of the existing model with no new variables or
      fields, so the pivot solve cost (#26) is unchanged. A small
      helper, `StoredPortion.split(fraction)`, builds the scaled
      remainder group from an existing one to keep that re-recording
      cheap for callers.

31. **Pivot boundary: `as_of = (day, slot)`.** Resolves open question
    #14.

    - `Plan.pivot_request(as_of, cooked_batches, eaten)` (#26) takes
      `as_of` as a `(day, slot)` pair instead of a bare day. Every slot
      strictly before it is **history**: it keeps whatever the caller
      recorded (`consumed`, `external`, or `absent`, per #19/#26). Every
      `generated` slot at or after it is re-planned.
    - **Partly-past days.** On the `as_of` day, day-scoped constraints
      (#5) still apply, evaluated over the whole day: past slots'
      attribute vectors enter as constants and the remaining
      `generated` slots are solved to meet the day's targets. Days
      wholly before `as_of` are not evaluated (#26); horizon-scoped
      constraints include all history as before.
    - **`min_meals_per_day` (#20)** on the `as_of` day counts only the
      still-`generated` slots; slots already `consumed` count as served
      toward the floor, so a pivot after lunch is not forced to
      re-serve lunch.
    - **Un-recorded past slots.** If a slot before `as_of` was planned
      but the caller reports nothing eaten, `pivot_request` marks it
      `absent` (nothing was eaten) rather than silently treating it as
      consumed; `eaten` is the only way to mark `consumed`.
    - Pantry (#27) and stored portions (#26) are valid from `as_of`
      onward only; usage variables for slots/days before it are not
      created.

32. **Domain model: `Ingredient` and `Product` are distinct concepts;
    each ingredient has its own unit.** Refines decisions #7-#9, #15,
    #22, #27 and #29; sets up open questions #17 and #20-#21. **Amended
    2026-12-28** by decisions 5, 6 and 9 of
    [`2026-12-27-store-products-design.md`](2026-12-27-store-products-design.md),
    which is built: where nutrients and prices come from, below.

    - **Terminology.** *Ingredient* is the canonical name for the thing
      recipes (#22), pantry lots (#27) and constraints refer to. It
      replaces the earlier term `Food`, which was renamed throughout
      these docs. "Food" now appears only in its ordinary sense (food
      safety, stored food, "raw-food buckets" as the historical name of
      the pre-#22 approach) and in dataset names.
    - **Ingredient** carries: a name; one **unit** (below); the
      free-form per-unit attributes (#7); granularity and
      `max_serving_size` (#9/#16); and `shelf_life_after_opening_days` (#29).
    - **Unit is per ingredient, fixed, and single.** Each ingredient
      declares exactly one unit, chosen to suit it: milk in litres,
      meat in grams, eggs in pieces. Every quantity involving that
      ingredient (ingredient amounts, pantry lots, `buy`/`use`, attribute
      per-unit values, `max_serving_size`) is in that unit. A unit has a
      dimension (mass, volume, count) used only for display and input
      validation. The solver and `Pantry` never convert; input
      conversion is an optional load-time step (decision #36).
    - **Precision follows the unit (revises #15).** #15's "centigrams,
      grams x 100" becomes a per-unit default scale chosen by dimension
      (e.g. 0.01 g for mass-in-grams, 1 ml for volume-in-litres stored
      at millilitre resolution, 1 piece for count), overridable per
      ingredient, so a litre-unit ingredient is not forced to gram-style
      scaling. Attribute `precision` (#7) is unchanged.
    - **Product** is a fixed purchasable amount of one ingredient:
      `(ingredient, amount, price, optional name/brand, optional
      sealed_shelf_life_days)`. `amount` is in the ingredient's unit
      (a 1 L carton of milk for a litre-unit ingredient, a 6-pack of
      eggs for a piece-unit ingredient). `price` is per pack.
    - **Many products per ingredient.** The same ingredient can be sold
      as any number of products of different amounts (and brands,
      prices): milk as 0.5 L, 1 L and 1.5 L cartons; mince as 400 g and
      800 g trays. Products reference ingredients, never the reverse, so
      adding a pack size never changes an ingredient or any recipe.
    - **Recipes and constraints stay in ingredient space.** Planning
      chooses *how much of an ingredient* is eaten; products only matter
      when buying, and as the source of values (next point).
    - **Values come from the default product first (amended 2026-12-28).**
      The user accepts products for an ingredient, and one of them is its
      *default*. For each attribute on its own, nutrients and cost alike:
      the default product's value; else the ingredient's own, marked
      *generic*; else it is *missing*, and adds nothing. Which of these it was
      is shown beside every total. Only the default counts, never the
      cheapest, and the solver chooses among recipes, not products.
      *Before: nutrients stayed on the ingredient, without overrides by a
      product.*
    - **Cost is an attribute like any other (amended 2026-12-28; amends
      #8).** It is filled by the default product's price for the amount used, not
      for whole packs. An ingredient may have a cost of its own: an estimate,
      or 0 for tap water. With neither it is "unpriced", which is shown, and
      is no error. *Before: an ingredient had no price of its own, and was
      priced by its cheapest product.*
    - **Product values are looked up when needed (amended 2026-12-28),**
      by one shared rule (`server/values_in_use.py`), and never copied to the
      ingredient. A saved plan keeps the numbers it was made with.
    - **A product may be accepted for several ingredients (amended
      2026-12-28),** such as "Onion" and "Yellow onion". Its pack size and
      prices are in the store's units, and convert to the ingredient's unit with
      the unit catalogue and conversions (#36) when they are looked up.
    - **Pantry lots may reference a product.** `PantryLot` (#27) gains
      an optional `product`; quantity stays in ingredient units, so the
      solver is unaffected. A product with `sealed_shelf_life_days`
      lets `expires_on` be derived from `acquired_on` (#29's caller-wins
      rule still applies).
    - **v1 solver behaviour is unchanged.** The model in #27 still
      reasons in continuous/discrete ingredient quantities. Products are
      domain data that open question #17's options A-C plug into: A
      ignores them, B rounds the report up to products, C makes them
      integer purchase variables.

33. **No staple concept in v1.** Resolves open question #18.

    - Every ingredient is treated alike: it can have pantry lots (#27),
      appears in `buy` when stock runs short, and is subject to the
      waste penalty. There is no `staple` flag and no "always on hand"
      exemption.
    - Users who find salt, oil or spices noisy in the shopping list have
      two workarounds that need no new model: keep a large non-expiring
      pantry lot for them, or leave them out of recipes and the
      attribute totals they don't matter for.
    - Deferred, not rejected: a per-ingredient `staple` flag is recorded
      in [`future-features.md`](future-features.md) with the design
      options discussed, since it can be added later without changing
      the engine's core model (it only changes which ingredients pantry
      accounting applies to).

34. **Cook-ahead is not modeled in v1.** Resolves open question #19.

    - Pantry demand is drawn on the day the dish is eaten (#27). The
      model has no notion of a separate cook day.
    - Known limitation: if a dish would really be cooked the evening
      before, its ingredients leave the pantry a day earlier than the
      model assumes. Cooking earlier only uses stock sooner, so the error
      is conservative for expiry, except that a lot acquired on the eat
      day could not actually have been used the evening before.
    - Callers can approximate cook-ahead today by recording the dish as
      already cooked (a stored portion, #26) when it is made.
    - Deferred together with planned batch cooking: the real fix is a
      cook day distinct from the eat day, which belongs with that
      feature. Recorded in [`future-features.md`](future-features.md).

35. **Product selection is a post-solve step in v1.** Resolves open
    question #20.

    - The meal-plan MILP is unchanged (#27, #32): it prices each
      ingredient at a single derived per-unit price (its default product's,
      since #32 was amended on 2026-12-28) and yields a per-ingredient `buy` quantity.
    - After solving, a separate selector turns each ingredient's `buy`
      quantity into a product mix. It chooses the most suitable products
      for the user's constraints, not by a fixed rule. It minimizes cost
      and leftover waste, and honours caller-supplied constraints:
      preferred or excluded products, a budget cap and a maximum pack
      count. Leftover amounts are reported and can be added back to the
      `Pantry` as lots (carrying over `sealed_shelf_life_days`).
    - The selector sits behind an interface so an in-model version can
      replace it later without changing callers.
    - Known limitation: the meal plan is blind to packs, so it will not
      plan around finishing a partly used pack, and budget constraints
      see the unrounded derived price. Pack rounding and the exact
      selection objective are specified with the shopping-list feature
      (#17, options A/B); until then v1 may simply report raw `buy`
      quantities.
    - Deferred, not rejected: choosing products inside the MILP is
      recorded in [`future-features.md`](future-features.md).

36. **Optional per-ingredient conversion table; recipes are lists of
    `IngredientAmount`s.** Resolves open question #21.

    - Terminology: a recipe's ingredient list is a list of
      `IngredientAmount`s, each an ingredient plus a quantity (e.g.
      "3 dl flour"). `Ingredient` stays the catalog entry (#32).
    - An `Ingredient` may carry an optional table of named conversions
      into its own unit: `1 dl = 60 g` for flour, `1 piece = 150 g` for
      an onion counted by weight, `1 tbsp = 15 g` for butter. Conversions
      are per ingredient because they depend on density or piece size;
      none are shared across ingredients.
    - An `IngredientAmount` may name a unit. If it is the ingredient's
      own unit it is used as is; if the table has a conversion for it,
      the amount is converted when the recipe is loaded. Otherwise
      loading fails with an error naming the ingredient and unit. An
      amount with no unit means the ingredient's own unit.
    - Conversion happens once, at load time, before any model is built.
      The solver, `Pantry`, `buy`/`use` and reports only ever see the
      ingredient's own unit, so decisions #27 and #32 are unchanged.
    - Converted quantities are rounded to the ingredient's precision
      scale (#32); the rounding is deterministic.
    - Within a dimension (ml/dl/L, g/kg) built-in factors are not
      assumed in v1: if a table is wanted, the caller supplies the
      factors. Whether to ship standard factors is left to the
      data-model step.

37. **Tags on ingredients, derived onto recipes; `TagDef` declares the
    derive rule.** Extends decision #23 (variety over tag groups), where
    recipe tags were hand-written.

    - Labels such as `vegan`, `organic` or `contains-nuts` are tags, not
      numeric attributes (#7), because a yes/no property has no meaningful
      sum.
    - Every tag is declared by a `TagDef(name, derive)`, where `derive` is
      `all` (a recipe has the tag only if every ingredient does, e.g.
      `vegan`) or `any` (a recipe has the tag if any ingredient does, e.g.
      `contains-nuts`).
    - `Ingredient` has `tags`. A recipe's tags are derived from its
      ingredients (so editing an ingredient updates every recipe, as with
      attribute totals in #22), plus an optional hand-written
      `extra_tags`. There is no way to remove a derived tag.
    - `exclude_tags` and `require_tags` on the request filter the recipe
      catalog before solving. Tag-count constraints (e.g. "at least 3
      organic dinners a week") are built with variety (#23), not in the
      first slice.
    - Specified in
      [`2026-10-13-meal-planner-core-design.md`](2026-10-13-meal-planner-core-design.md).

38. **Recipe serving multiplier bounds.** Fills a gap in #22 (scalable
    serving size): the optimizer needs finite bounds.

    - Defaults, overridable per recipe: `min_multiplier=0.5` (when a recipe
      is used, it is at least half a serving), `max_multiplier=2.0` as the
      soft cap of #16/#22, and a hard ceiling of 3x the soft cap.
    - Multipliers are held in thousandths when scaled to integers (#15).
      Discrete recipes use whole steps; their minimum must be a multiple of
      the step.

39. **Horizon constraints declare `aggregate: total | average_per_day`.**
    Makes explicit what #5 and #18 left implicit.

    - `total`: the bound applies to the sum over the whole horizon.
    - `average_per_day`: the bound is a per-day figure; the engine
      multiplies it by the number of days (absent days count) to get the
      horizon total. The day guard-rail of #18 applies only to this form,
      because it needs a per-day number to reuse.
    - Both forms are mathematically equivalent for a fixed horizon; the
      field exists so the user writes the natural number and the guard-rail
      has a per-day value to copy.

## Explicitly out of scope for v1 (later candidates)

See [`future-features.md`](future-features.md) for the full list
(recipes/dishes, per-meal constraints, external data import, UI,
persistence, CLI) and the alternative optimization approaches considered
for #13.

## Next steps when resuming this work

1. Resolve the open holes/questions in
   [`open-questions.md`](open-questions.md), since several of them
   change what the data model needs to represent.
2. Nail down the concrete data model / "constraint DSL": `Ingredient`,
   `Constraint` (attribute, scope: day|horizon, comparator, target,
   hard|soft, weight), `PlanRequest` (days, meals/day, ingredients available,
   constraints), `Plan` (result), `ViolationReport` (which soft
   constraints were compromised, by how much).
   Also model decision #26's pivot types: `consumed` slot kind,
   `CookedBatch`, `StoredPortion`, `keep_planned`, and decision #27's
   `PantryLot`, `Pantry`, `start_date`, `pantry_report`, the
   `accrues_on` attribute flag, and decision #32's `Ingredient` (with
   per-ingredient unit) and `Product`.
3. Choose the specific optimization library (OR-Tools vs PuLP vs Pyomo)
   and confirm it installs cleanly in the target environment.
4. Write the full architectural design doc (per
   `superpowers:brainstorming`), get it approved section by section,
   commit it, then hand off to `superpowers:writing-plans` for an
   implementation plan.
5. Implement the core engine with `superpowers:test-driven-development`.
