import { expect, test } from 'vitest'
import type { Ingredient } from '../../../api/types'
import { ingredient, unitCatalogue } from '../../../test-data'
import { catalogue } from '../../stores/units'
import { followStored, startDraft } from './ingredientDraft'

const { ratio } = catalogue(unitCatalogue().units)
const food = (fields: Partial<Ingredient> = {}) =>
  ingredient({ id: 3, name: 'Onion', unit: 'g', basis: '100', values: [{ attribute_id: 1, value: '1.2' }, { attribute_id: 2, value: '4' }], ...fields })
const half = { basis: '50', values: [{ attribute_id: 1, value: '0.6' }, { attribute_id: 2, value: '2' }] }

const before = food()
const untouched = startDraft(before, undefined)
const typed = { ...untouched, values: { ...untouched.values, 1: '9.9' } }

const shown = (draft: ReturnType<typeof followStored>) => [draft.unit, draft.basis, draft.values[1], draft.values[2]]

test('a draft without edits follows the stored ingredient, its measure too', () => {
  expect(shown(followStored(untouched, before, food(half), ratio))).toEqual(['g', '50', '0.6', '2'])
})

test('with a value typed here, the measure stays when the new one is another amount, and so do all values', () => {
  const kept = followStored(typed, before, food(half), ratio)
  expect(shown(kept)).toEqual(['g', '100', '9.9', '4'])
  // and again when the ingredient is read anew
  expect(shown(followStored(kept, food(half), food(half), ratio))).toEqual(['g', '100', '9.9', '4'])
  expect(shown(followStored(typed, before, food({ unit: 'st', basis: '1' }), ratio))).toEqual(['g', '100', '9.9', '4'])
})

test('a new unit for the same amount is followed, as typed values stay right', () => {
  const after = food({ unit: 'kg', basis: '0.1', values: [{ attribute_id: 1, value: '1.3' }, { attribute_id: 2, value: '5' }] })
  expect(shown(followStored(typed, before, after, ratio))).toEqual(['kg', '0.1', '9.9', '5'])
})

test('a basis typed here stays, with the values typed or left for it', () => {
  const rebased = { ...untouched, basis: '200' }
  expect(shown(followStored(rebased, before, food(half), ratio))).toEqual(['g', '200', '1.2', '4'])
  expect(shown(followStored({ ...untouched, basis: '' }, before, food(half), ratio))).toEqual(['g', '', '1.2', '4'])
})

test('the name and the tags follow on their own', () => {
  const after = followStored(typed, before, food({ ...half, name: 'Yellow onion', tag_ids: [7] }), ratio)
  expect([after.name, [...after.tagIds]]).toEqual(['Yellow onion', [7]])
})
