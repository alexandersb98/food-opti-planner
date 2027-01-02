import { expect, test } from 'vitest'
import { label } from '../../../test-data'
import { findLocale, makeTranslator } from '../../../translator'
import { check, filterParam, newFilter, numbersOf, parseNumberKey, rowText, sortParam, withNumber, type DraftFilter } from './labelQuery'

const kind = label({ id: 1, name: 'Kind of food' })
const spice = label({
  id: 2,
  name: 'Spice',
  kind: 'yes_no',
  options: [
    { id: 21, name: 'No', description: null, tag_id: null },
    { id: 22, name: 'Yes', description: null, tag_id: null },
  ],
})
const sweet = label({ id: 3, name: 'Sweetness', kind: 'score' }) // three levels: 0 to 2

const draft = (fields: Partial<DraftFilter>): DraftFilter => ({ key: 1, labelId: 1, number: 11, name: '', min: '', max: '', ...fields })

test('a filter and a sort are written as the server reads them', () => {
  expect(filterParam({ labelId: 1, number: 11, min: 80, max: null })).toBe('1:11:80:')
  expect(filterParam({ labelId: 1, number: 11, min: 0, max: 60 })).toBe('1:11:0:60')
  expect(filterParam({ labelId: 3, number: 'score', min: null, max: 1.5 })).toBe('3:score::1.5')
  expect(sortParam({ labelId: 1, number: 11, desc: true })).toBe('1:11:desc')
  expect(sortParam({ labelId: 3, number: 'confidence', desc: false })).toBe('3:confidence:asc')
})

test('a choice has a number for each option, yes/no only Yes, a score its score and confidence', () => {
  expect([kind, spice, sweet].map(numbersOf)).toEqual([[11, 12, 13], [22], ['score', 'confidence']])
})

test('a number’s key is read back', () => {
  expect(parseNumberKey('1:11')).toEqual({ labelId: 1, number: 11 })
  expect(parseNumberKey('3:score')).toEqual({ labelId: 3, number: 'score' })
})

test('a new filter starts at least 80 %, a score’s without a bound', () => {
  expect(newFilter(kind, 11, 'x')).toMatchObject({ labelId: 1, number: 11, min: '80', max: '' })
  expect(newFilter(sweet, 'score', 'x')).toMatchObject({ labelId: 3, number: 'score', min: '', max: '' })
})

test('another number keeps the bounds unless they are of another scale', () => {
  const range = draft({ min: '40', max: '60' })
  expect(withNumber(range, { labelId: 2, number: 22 }, 'x')).toMatchObject({ key: 1, labelId: 2, min: '40', max: '60' })
  expect(withNumber(range, { labelId: 3, number: 'score' }, 'x')).toMatchObject({ min: '', max: '' })
  expect(withNumber(draft({ labelId: 3, number: 'score', min: '1.5' }), { labelId: 3, number: 'confidence' }, 'x')).toMatchObject({ min: '80', max: '' })
})

test.each([
  ['80', '', { min: 80, max: null }],
  ['', ' 60 ', { min: null, max: 60 }],
  ['0', '100', { min: 0, max: 100 }],
  ['50', '50', { min: 50, max: 50 }],
])('a percent from %j to %j is a filter', (min, max, bounds) => {
  expect(check(draft({ min, max }), kind)).toEqual({ filter: { labelId: 1, number: 11, ...bounds } })
})

test.each([
  ['', '', 'empty'],
  ['101', '', 'bound'],
  ['7.5', '', 'bound'],
  ['-1', '', 'bound'],
  ['abc', '50', 'bound'],
  ['60', '40', 'crossed'],
])('a percent from %j to %j is not', (min, max, problem) => {
  expect(check(draft({ min, max }), kind)).toEqual({ problem })
})

test('a score’s bounds have at most one decimal and end at the highest level', () => {
  const score = (min: string, max = '') => check(draft({ labelId: 3, number: 'score', min, max }), sweet)
  expect(score('1.5', '2')).toEqual({ filter: { labelId: 3, number: 'score', min: 1.5, max: 2 } })
  expect(score('0,5')).toEqual({ filter: { labelId: 3, number: 'score', min: 0.5, max: null } }) // a Swedish decimal comma
  expect([score('2.1'), score('1.25'), score('1.'), score('1.5', '1.4')]).toEqual([
    { problem: 'bound' },
    { problem: 'bound' },
    { problem: 'bound' },
    { problem: 'crossed' },
  ])
})

test('a row names the label too where two numbers have the same name', () => {
  const t = makeTranslator(findLocale('en'), () => {})
  const other = label({ id: 4, name: 'Meal', options: [{ id: 41, name: 'Neither', description: null, tag_id: null }] })
  const number = (label_id: number, id: number) => ({ label_id, number: id, value: 90, corrected: false })
  const texts = (all: ReturnType<typeof number>[]) => all.map((_, i) => rowText(t, [kind, other], all, i)?.replaceAll('\u00a0', ' '))
  expect(texts([number(1, 13), number(4, 41)])).toEqual(['Kind of food: Neither 90 %', 'Meal: Neither 90 %'])
  expect(texts([number(1, 11), number(4, 41)])).toEqual(['Base ingredient 90 %', 'Neither 90 %'])
})
