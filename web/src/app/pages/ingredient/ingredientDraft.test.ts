import { expect, test } from 'vitest'
import type { Ingredient } from '../../../api/types'
import { ingredient, unitCatalogue } from '../../../test-data'
import { fraction, times } from '../../../fractions'
import { catalogue } from '../../stores/units'
import { followStored, startDraft } from './ingredientDraft'

const units = catalogue(unitCatalogue().units)
const { ratio } = units
const food = (fields: Partial<Ingredient> = {}) =>
  ingredient({ id: 3, name: 'Onion', unit: 'g', basis: '100', values: [{ attribute_id: 1, value: '1.2' }, { attribute_id: 2, value: '4' }], ...fields })
const half = { basis: '50', values: [{ attribute_id: 1, value: '0.6' }, { attribute_id: 2, value: '2' }] }

const before = food()
const untouched = startDraft(before, undefined)
const typed = { ...untouched, values: { ...untouched.values, 1: '9.9' } }

const shown = (draft: ReturnType<typeof followStored>) => [draft.unit, draft.basis, draft.values[1], draft.values[2]]

test('a draft without edits follows the stored ingredient, its measure too', () => {
  expect(shown(followStored(untouched, before, food(half), units))).toEqual(['g', '50', '0.6', '2'])
})

test('with a value typed here, the measure stays when the new one is another amount, and so do all values', () => {
  const kept = followStored(typed, before, food(half), units)
  expect(shown(kept)).toEqual(['g', '100', '9.9', '4'])
  // and again when the ingredient is read anew
  expect(shown(followStored(kept, food(half), food(half), units))).toEqual(['g', '100', '9.9', '4'])
  expect(shown(followStored(typed, before, food({ unit: 'st', basis: '1' }), units))).toEqual(['g', '100', '9.9', '4'])
})

test('a new unit for the same amount is followed, as typed values stay right', () => {
  const after = food({ unit: 'kg', basis: '0.1', values: [{ attribute_id: 1, value: '1.3' }, { attribute_id: 2, value: '5' }] })
  expect(shown(followStored(typed, before, after, units))).toEqual(['kg', '0.1', '9.9', '5'])
})

test('a basis typed here stays, with the values typed or left for it', () => {
  const rebased = { ...untouched, basis: '200' }
  expect(shown(followStored(rebased, before, food(half), units))).toEqual(['g', '200', '1.2', '4'])
  expect(shown(followStored({ ...untouched, basis: '' }, before, food(half), units))).toEqual(['g', '', '1.2', '4'])
})

test('the name and the tags follow on their own', () => {
  const after = followStored(typed, before, food({ ...half, name: 'Yellow onion', tag_ids: [7] }), units)
  expect([after.name, [...after.tagIds]]).toEqual(['Yellow onion', [7]])
})

/** What the server stores for a save of unit and basis over `stored`: the
 * basis is in the stored unit and is converted to the one sent, or kept as it
 * is when the two don't convert (`update_ingredient`, `unit_change.plan`). */
function saved(stored: Ingredient, { unit, basis }: { unit: string; basis: string }): { unit: string; basis: number } {
  const step = ratio(stored.unit, unit)
  const read = step ? times(fraction(basis), step) : fraction(basis)
  return { unit, basis: Number(read.num) / Number(read.den) }
}
const measure = (draft: { unit: string; basis: string }) => [draft.unit, draft.basis]

test('a kept basis is rewritten into the new stored unit, in which the server reads it', () => {
  const after = food({ unit: 'kg', basis: '0.05' })
  const kept = followStored(typed, before, after, units)
  expect([...measure(kept), kept.values[1]]).toEqual(['kg', '0.1', '9.9'])
  expect(saved(after, kept)).toEqual({ unit: 'kg', basis: 0.1 })
  expect(measure(followStored(kept, after, after, units))).toEqual(['kg', '0.1'])
})

test('a unit edited here reads its basis in the old stored unit, also when another tab makes the same change', () => {
  const edited = { ...untouched, unit: 'kg' } // 100 g, to be converted
  const same = food({ unit: 'kg', basis: '0.1' })
  expect(measure(followStored(edited, before, same, units))).toEqual(['kg', '0.1'])
  const other = food({ unit: 'kg', basis: '0.05' })
  expect(measure(followStored(edited, before, other, units))).toEqual(['kg', '0.1'])
})

test('a stored unit that doesn’t convert leaves the draft’s, which a save then asks about', () => {
  const after = food({ unit: 'st', basis: '1' })
  const kept = followStored(typed, before, after, units)
  expect(measure(kept)).toEqual(['g', '100'])
  expect(saved(after, kept)).toEqual({ unit: 'g', basis: 100 })
  // a unit edited here as well: its basis was in g, and nothing reads it so any more
  expect(measure(followStored({ ...typed, unit: 'kg' }, before, after, units))).toEqual(['kg', '0.1'])
})

test('an emptied basis stays empty, in the unit the server will read it in', () => {
  expect(measure(followStored({ ...typed, basis: '' }, before, food({ unit: 'kg', basis: '0.05' }), units))).toEqual(['kg', ''])
})

test('whatever changes elsewhere, a save means the amount it meant before', () => {
  const measures: [string, string][] = [['g', '100'], ['g', '50'], ['kg', '0.1'], ['kg', '2'], ['dl', '1'], ['ml', '250'], ['st', '1'], ['st', '3']]
  /** The amount in the smallest unit of its kind, to compare. */
  const amount = ({ unit, basis }: { unit: string; basis: string | number }) => {
    const base = ['g', 'ml', 'st'].find((u) => ratio(unit, u))!
    const { num, den } = ratio(unit, base)!
    return `${Number((Number(basis) * Number(num)) / Number(den)).toFixed(6)} ${base}`
  }
  for (const [unit, basis] of measures) {
    for (const [draftUnit, draftBasis] of measures) {
      for (const [newUnit, newBasis] of measures) {
        const was = food({ unit, basis })
        const now = food({ unit: newUnit, basis: newBasis })
        const draft = { ...startDraft(was, undefined), unit: draftUnit, basis: draftBasis, values: { 1: '9.9', 2: '4' } }
        const next = followStored(draft, was, now, units)
        const label = `${unit} ${basis}, here ${draftUnit} ${draftBasis}, now ${newUnit} ${newBasis}`
        expect([label, amount(saved(now, next))]).toEqual([label, amount(saved(was, draft))])
        expect(next.values[1]).toBe('9.9')
      }
    }
  }
})

test('without the unit catalogue an edited draft takes the new stored unit and loses its basis, as nothing can convert it', () => {
  const none = catalogue([])
  const after = food({ unit: 'kg', basis: '0.05', values: [{ attribute_id: 1, value: '0.6' }, { attribute_id: 2, value: '2' }] })
  for (const draft of [typed, { ...untouched, unit: 'kg' }, { ...untouched, unit: 'st', basis: '1' }]) {
    const kept = followStored(draft, before, after, none)
    expect(shown(kept)).toEqual(['kg', '', draft.values[1], '4'])
    expect(measure(followStored(kept, after, after, none))).toEqual(['kg', ''])
  }
  // nothing to convert: the draft follows, or the unit is the same
  expect(shown(followStored(untouched, before, after, none))).toEqual(['kg', '0.05', '0.6', '2'])
  expect(measure(followStored(typed, before, food({ basis: '50' }), none))).toEqual(['g', '100'])
})
