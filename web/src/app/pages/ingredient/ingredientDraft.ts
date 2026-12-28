import { conversionRefusal, fieldErrors } from '../../../api/errors'
import type { Attribute, Ingredient, IngredientFields, Tag } from '../../../api/types'
import { fraction, ONE, same, times } from '../../../fractions'
import type { Ratio } from '../../../lineUnits'
import { typedNumber } from '../../../numbers'
import { rounded } from '../../../totals'
import type { Translate } from '../../../translator'
import type { Catalogue } from '../../stores/units'
import { preferencesStore, preferredUnit } from '../../stores/preferences'

// The ingredient form's fields as typed, and what is wrong with them, as
// pure functions: the draft an ingredient (or a new one) starts as, the
// check before a save, and the server's refusal put on the fields.

/** The fields as typed; values by attribute id, empty or missing when unknown (0 is a value). */
export interface Draft {
  name: string
  unit: string
  basis: string
  values: Partial<Record<number, string>>
  tagIds: ReadonlySet<number>
}

export interface Errors {
  name?: string
  unit?: string
  basis?: string
  values: Partial<Record<number, string>>
  /** A failed save, for the whole form. */
  save?: string
}

export const NO_ERRORS: Errors = { values: {} }

/** The decimals of a stored basis (`VALUE_DECIMALS` on the server). */
const BASIS_DECIMALS = 6

/** The draft of `ingredient`, or of a new one: named `initialName`, in the
 * preferred mass unit (grams without one). */
export function startDraft(ingredient: Ingredient | null, initialName: string | undefined): Draft {
  if (ingredient) {
    return {
      name: ingredient.name,
      unit: ingredient.unit,
      basis: ingredient.basis,
      values: Object.fromEntries(ingredient.values.map(({ attribute_id, value }) => [attribute_id, value])),
      tagIds: new Set(ingredient.tag_ids),
    }
  }
  const unit = preferredUnit(preferencesStore.getSnapshot().preferences, 'mass') ?? 'g'
  return { name: initialName ?? '', unit, basis: '100', values: {}, tagIds: new Set() } // a mass unit: per 100
}

/** The draft once the stored ingredient has become `after`: what is as it was
 * in `before` follows, and what was edited stays as typed. Values are right
 * only for the amount they were typed for. So when the stored basis is another
 * amount than the draft's, and a value or the measure was edited, the amount
 * and all values stay as they are here.
 *
 * What amount a draft means is the server's rule for a save (`PUT`, by
 * `server/unit_change.py`): the basis is read in the unit that is STORED, and
 * then converted to the unit sent. Only when those two don't convert is it
 * read in the unit sent, as it stands. So 100 beside a unit just changed from
 * g to kg is 100 g. When the stored unit changes, the same amount therefore
 * needs another basis: 100 g is 0.1 once kg is stored. A unit that wasn't
 * edited goes along to the new one if it converts. If it doesn't (g, and now
 * st is stored), the draft keeps its unit, which then differs from the stored
 * one, so that saving asks about the change of unit first. Without the unit
 * catalogue (it could not be loaded) nobody can tell the basis in a new stored
 * unit: the draft takes that unit with an empty basis, to be typed again. */
export function followStored(
  draft: Draft,
  before: Ingredient | null,
  after: Ingredient,
  { units, ratio }: Pick<Catalogue, 'units' | 'ratio'>,
): Draft {
  const old = startDraft(before, undefined)
  const now = startDraft(after, undefined)
  const ids = Object.keys({ ...draft.values, ...old.values, ...now.values }).map(Number)
  const edited = (id: number) => (draft.values[id] ?? '') !== (old.values[id] ?? '')
  const unitEdited = draft.unit !== old.unit
  const sameTags = draft.tagIds.size === old.tagIds.size && [...draft.tagIds].every((id) => old.tagIds.has(id))
  const next: Draft = {
    ...draft,
    name: draft.name === old.name ? now.name : draft.name,
    tagIds: sameTags ? now.tagIds : draft.tagIds,
  }
  const values = Object.fromEntries(ids.map((id) => [id, edited(id) ? draft.values[id] : now.values[id]]))
  if (!unitEdited && draft.basis === old.basis && !ids.some(edited)) {
    return { ...next, unit: now.unit, basis: now.basis, values }
  }
  if (units.length === 0 && old.unit !== now.unit) return { ...next, unit: now.unit, basis: '' }
  const from = basisUnit(ratio, old.unit, draft.unit)
  const unit = !unitEdited && ratio(from, now.unit) ? now.unit : draft.unit
  if (converted(ratio, draft.basis, from, now.unit) === converted(ratio, now.basis, now.unit, now.unit)) {
    return { ...next, unit, basis: now.basis, values }
  }
  const to = basisUnit(ratio, now.unit, unit)
  return { ...next, unit, basis: same(ratio(from, to), ONE) ? draft.basis : (converted(ratio, draft.basis, from, to) ?? draft.basis) }
}

/** The unit in which the server reads the basis of a save. */
function basisUnit(ratio: Ratio, stored: string, sent: string): string {
  return ratio(stored, sent) ? stored : sent
}

/** A typed basis in another unit, with the decimals the server keeps; null
 * when it isn't a number or the units don't convert. */
function converted(ratio: Ratio, basis: string, from: string, to: string): string | null {
  const number = typedNumber(basis)
  const step = ratio(from, to)
  return number !== null && step ? rounded(times(fraction(number), step), BASIS_DECIMALS) : null
}

/** Whether any field is marked (a failed save alone is not). */
function marked(errors: Errors): boolean {
  return !!(errors.name || errors.unit || errors.basis || Object.keys(errors.values).length > 0)
}

/** The fields to send, or null; with what is wrong with each. */
export function checkDraft(
  t: Translate,
  draft: Draft,
  attributes: readonly Attribute[],
  tags: readonly Tag[],
): { fields: IngredientFields | null; errors: Errors } {
  const fields: IngredientFields = {
    name: draft.name.trim(),
    unit: draft.unit.trim(),
    basis: typedNumber(draft.basis) ?? '',
    values: [],
    tag_ids: tags.filter((tag) => draft.tagIds.has(tag.id)).map((tag) => tag.id),
  }
  const errors: Errors = { values: {} }
  if (!fields.name) errors.name = t('common.nameRequired')
  if (!fields.unit) errors.unit = t('ingredients.unitRequired')
  if (!fields.basis || !(Number(fields.basis) > 0)) errors.basis = t('ingredients.basisInvalid')
  for (const attribute of attributes) {
    const typed = draft.values[attribute.id]?.trim() ?? ''
    if (typed === '') continue // empty means unknown, which is not 0
    const value = typedNumber(typed)
    if (value === null) errors.values[attribute.id] = t('ingredients.numberInvalid')
    else fields.values.push({ attribute_id: attribute.id, value })
  }
  return { fields: marked(errors) ? null : fields, errors }
}

/** A name in use, a unit not for an ingredient (or not mass for a linked
 * one), a refused unit change, or a number with too many digits, each on
 * its field; anything else just failed. `marked` says whether a field is. */
export function serverErrors(t: Translate, error: unknown, fields: IngredientFields): { errors: Errors; marked: boolean } {
  const byField = fieldErrors(error)
  const refusal = conversionRefusal(error)
  const errors: Errors = { values: {} }
  if (byField.name === 'name_in_use') errors.name = t('ingredients.nameInUse')
  if (byField.unit === 'unit_not_for_ingredient') errors.unit = t('ingredients.unitNotForIngredient')
  if (byField.unit === 'unit_not_for_source') errors.unit = t('ingredients.unitNotForSource')
  if (refusal) errors.unit = refusal
  if (byField.basis) errors.basis = t('ingredients.numberTooLong')
  fields.values.forEach(({ attribute_id }, i) => {
    if (byField[`values.${i}.value`]) errors.values[attribute_id] = t('ingredients.numberTooLong')
  })
  const shown = marked(errors)
  if (!shown) errors.save = t('common.saveFailed')
  return { errors, marked: shown }
}
