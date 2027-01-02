import type { Attribute, Conversion, ImportedLine, ImportedRecipe, DataSource, DataSourceSummary, FoodPreview, FoodSummary, IngredientSource, SourceColumn, Goal, Ingredient, IngredientProduct, Label, Plan, PlanResult, PlanResultSummary, Preferences, ProductHit, Recipe, ResultGoal, ResultMeal, ResultMiss, Tag, Total, UnitCatalogue, UnitChange, UnitChangeRefusal, ValueInUse } from './api/types'
import { fraction, over } from './fractions'
import unitFixture from './test-units.json'

// Rows as the server answers them, for tests: give what the test is about,
// the rest gets a plain default. Typed, so a change to the API shows up
// here instead of leaving tests with stale rows.

type Given<T, Required extends keyof T> = Pick<T, Required> & Partial<T>

export function attribute(fields: Given<Attribute, 'id' | 'name'>): Attribute {
  return { unit: '', decimals: 0, ingredient_count: 0, goal_count: 0, mapping_count: 0, is_price: false, ...fields }
}

export function tag(fields: Given<Tag, 'id' | 'name'>): Tag {
  return { derive: 'all', source: null, group: [], ingredient_count: 0, recipe_count: 0, filter_count: 0, ...fields }
}

/** A label of three options, run on all of its 10 foods. */
export function label(fields: Given<Label, 'id' | 'name'>): Label {
  return {
    kind: 'choice',
    question: 'What kind of food is this?',
    add_tag: false,
    tag_cutoff: 80,
    options: [
      { id: 11, name: 'Base ingredient', description: 'raw or barely processed', tag_id: null },
      { id: 12, name: 'Complete dish', description: null, tag_id: null },
      { id: 13, name: 'Neither', description: null, tag_id: null },
    ],
    food_count: 10,
    answered: 10,
    outdated: 0,
    corrected: 0,
    due: 0,
    ...fields,
  }
}

/** What an ingredient's answers say of its products when nobody searched. */
export const NO_PRODUCTS = {
  products: [],
  rejected_product_ids: [],
  products_searched: false,
  no_product_needed: false,
  review_group: 'never_searched',
} satisfies Partial<Ingredient>

/** An ingredient; its values are in use as they are (it has no product),
 * unless `values_in_use` is given. */
export function ingredient(fields: Given<Ingredient, 'id' | 'name'>): Ingredient {
  const row = { unit: 'g', basis: '100', values: [], tag_ids: [], recipe_count: 0, source: null, conversions: [], updated_values: [], ...NO_PRODUCTS, ...fields }
  return { values_in_use: genericValues(row.values, row.basis), ...row }
}

/** An ingredient's own values as the server answers them in use: generic. */
export function genericValues(values: Ingredient['values'], basis: string): ValueInUse[] {
  return values.map(({ attribute_id, value }) => {
    const { num, den } = over(fraction(value), fraction(basis))
    return { attribute_id, origin: 'generic', num: `${num}`, den: `${den}`, value, problem: null }
  })
}

/** A hit of the store's search: a pack of 200 g for 4 kr, in stock. */
export function productHit(fields: Given<ProductHit, 'store_id' | 'name'>): ProductHit {
  return {
    brand: '',
    pack_text: 'Sverige, 200 g',
    pack_amount: '200',
    pack_unit: 'g',
    price: '4',
    unit_price: '20',
    unit_price_unit: 'kg',
    availability: 'available',
    url: `https://store.invalid/products/${fields.store_id}/`,
    ...fields,
  }
}

/** A product accepted for an ingredient, not the default. Its store id is its
 * id unless given. */
export function product(fields: Given<IngredientProduct, 'product_id' | 'name'>): IngredientProduct {
  return {
    ...productHit({ store_id: String(fields.product_id), name: fields.name }),
    status: 'accepted',
    is_default: false,
    conversion: null,
    fetched_at: '2026-12-20T12:00:00Z',
    removed_at: null,
    ...fields,
  }
}

/** A conversion of an ingredient: "1 dl = 40 g", made by the user. */
export function conversion(fields: Given<Conversion, 'id'> = { id: 1 }): Conversion {
  return { unit: 'dl', factor: '40', source: 'user', recipe_count: 0, ...fields }
}

export function recipe(fields: Given<Recipe, 'id' | 'name'>): Recipe {
  return {
    servings: 1,
    instructions: '',
    source_url: '',
    sections: [{ name: '', items: [] }],
    extra_tag_ids: [],
    min_multiplier: '0.5',
    max_multiplier: '2',
    step: null,
    hard_max_multiplier: null,
    serving_cap_weight: '1',
    derived_tag_ids: [],
    unconvertible: false,
    totals: [],
    ...fields,
  }
}

/** A total of a recipe, by default all of it from products. */
export function total(fields: Given<Total, 'attribute_id' | 'value'>): Total {
  return { generic: '0', generic_ingredient_ids: [], missing_ingredient_ids: [], ...fields }
}

/** A line of an imported recipe the server answered: 100 g of oats, matched. */
export function importedLine(fields: Partial<ImportedLine> = {}): ImportedLine {
  return {
    original_text: '100 g oats',
    food: 'oats',
    amount: '100',
    unit: '',
    ingredient_id: null,
    status: 'unmatched',
    suggested_factor: null,
    ...fields,
  }
}

/** An imported recipe: one unnamed section of `lines` (one by default). */
export function importedRecipe(fields: Partial<ImportedRecipe> = {}): ImportedRecipe {
  return {
    name: 'Imported porridge',
    servings: 2,
    instructions: 'Boil.\nStir.',
    source_url: '',
    cut: false,
    needs_you: 0,
    sections: [{ name: '', lines: [importedLine()] }],
    ...fields,
  }
}

/** One unnamed section of lines, from (ingredient id, amount) pairs, for a
 * recipe's `sections`. */
export function lines(...pairs: [number, string][]): Recipe['sections'] {
  return [{ name: '', items: pairs.map(([ingredient_id, amount]) => ({ ingredient_id, amount, unit: '', original_text: '' })) }]
}

/** A goal, by default Prefer at importance 3, each day, with a minimum and
 * no advanced settings. */
export function goal(fields: Given<Goal, 'id' | 'attribute_id'>): Goal {
  return {
    name: 'Goal',
    min: '100',
    max: null,
    applies_to: 'day',
    must: false,
    importance: 3,
    zero_reference: null,
    custom_name: null,
    importance_below: null,
    importance_above: null,
    day_guard_rail: true,
    guard_rail_importance: null,
    ...fields,
  }
}

/** The plan setup, by default the server's first one: 7 days from Mon 21
 * Sep 2026, Breakfast / Lunch / Dinner, every meal planned, 30 s. */
export function plan(fields: Partial<Plan> = {}): Plan {
  return {
    start_date: '2026-09-21',
    days: 7,
    meals: [
      { id: 1, name: 'Breakfast' },
      { id: 2, name: 'Lunch' },
      { id: 3, name: 'Dinner' },
    ],
    skips: [],
    minimums: [],
    goals: [],
    tag_filters: [],
    solve_time_limit: 30,
    ...fields,
  }
}

/** A made plan without its days, by default saved, best possible, for the
 * same week as `plan()` and saved the evening before it starts. */
export function planSummary(fields: Given<PlanResultSummary, 'id'>): PlanResultSummary {
  return {
    saved: true,
    status: 'optimal',
    start_date: '2026-09-21',
    days: 7,
    created_at: '2026-09-20T16:04:00Z',
    saved_at: '2026-09-20T16:04:00Z',
    ...fields,
  }
}

/** A meal of a made plan, by default not planned. */
export function resultMeal(fields: Given<ResultMeal, 'name'>): ResultMeal {
  return { planned: false, recipe: null, portion: null, totals: [], items: [], ...fields }
}

/** A goal of a made plan, by default on the first attribute, each day, Prefer,
 * with a minimum. */
export function resultGoal(fields: Given<ResultGoal, 'name'>): ResultGoal {
  return { attribute: 0, applies_to: 'day', must: false, min: '100', max: null, ...fields }
}

/** A miss of a made plan, by default of the first goal, below its bound on
 * the first day, by 20 of 100 (20%). */
export function resultMiss(fields: Partial<ResultMiss> = {}): ResultMiss {
  return { goal: 0, day: 0, side: 'below', bound: '100', actual: '80', amount: '20', percent: '20', ...fields }
}

/** A made plan in full, by default with no attributes and no meals. */
export function planResult(fields: Given<PlanResult, 'id'>): PlanResult {
  const days = fields.days ?? 7
  return {
    ...planSummary(fields),
    attributes: [],
    totals: [],
    averages: [],
    day_totals: Array.from({ length: days }, () => []),
    meals: Array.from({ length: days }, () => []),
    goals: [],
    misses: [],
    ...fields,
  }
}

/** A data source as the list answers it, by default the fake TEST source. */
export function dataSourceSummary(fields: Partial<DataSourceSummary> = {}): DataSourceSummary {
  return {
    key: 'testsource',
    kind: 'file',
    name: 'TEST Source',
    colour: '#1976d2',
    version: '2026-01-01',
    imported_at: '2026-01-01T12:00:00Z',
    food_count: 3,
    column_count: 3,
    mapped_count: 0,
    ...fields,
  }
}

/** A column of a data source, by default active, in grams. */
export function sourceColumn(fields: Given<SourceColumn, 'id' | 'name'>): SourceColumn {
  return { key: `C${fields.id}`, unit: 'g', withdrawn: false, attribute_id: null, ...fields }
}

/** A data source in full, by default with an attribution and no columns. */
export function dataSource(fields: Partial<DataSource> = {}): DataSource {
  return {
    ...dataSourceSummary(fields),
    attribution: 'TEST data, not real: for tests only.',
    columns: [],
    ...fields,
  }
}

/** A food of a data source as the search lists it. */
export function foodSummary(fields: Given<FoodSummary, 'id' | 'name'>): FoodSummary {
  return { groups: [], numbers: [], ...fields }
}

/** The ingredient a food would become, as the preview answers: TEST Oats in g, no values. */
export function foodPreview(fields: Partial<FoodPreview> = {}): FoodPreview {
  return {
    id: 1,
    name: 'TEST Oats',
    withdrawn: false,
    source: { key: 'testsource', name: 'TEST Source', colour: '#1976d2' },
    suggested_name: 'TEST Oats',
    unit: 'g',
    basis: '100',
    values: [],
    skipped: [],
    groups: [],
    labels: [],
    label_tags: [],
    existing: [],
    ...fields,
  }
}

/** The link of an ingredient made from TEST Oats. */
export function ingredientSource(fields: Partial<IngredientSource> = {}): IngredientSource {
  return { key: 'testsource', name: 'TEST Source', colour: '#1976d2', food_id: 1, food_name: 'TEST Oats', withdrawn: false, ...fields }
}

/** The unit catalogue as the server sends it: the committed fixture, which a
 * server test keeps equal to the real answer. */
export function unitCatalogue(): UnitCatalogue {
  return structuredClone(unitFixture) as UnitCatalogue
}

/** The preferences as a fresh database answers them. */
export function preferences(fields: Partial<Preferences> = {}): Preferences {
  return { 'unit.mass': 'g', 'unit.volume': 'dl', 'unit.energy': 'kcal', last_data_source: null, ...fields }
}

/** A unit-change preview as the server answers: converting, 12 values and 2 goals. */
export function unitChange(fields: Partial<UnitChange> = {}): UnitChange {
  return {
    kind: 'convert',
    factor: '1000',
    counts: { ingredient_values: 12, goals: 2 },
    rounded: 0,
    refusal: null,
    ...fields,
  }
}

/** A refusal inside a preview, as the server answers. */
export function unitChangeRefusal(fields: Given<UnitChangeRefusal, 'type'>): UnitChangeRefusal {
  return { msg: 'refused', kind: null, name: null, field: null, number: null, converted: null, decimals_needed: null, ...fields }
}
