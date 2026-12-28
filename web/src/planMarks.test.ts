import { expect, test } from 'vitest'
import type { ResultItem, ResultMark } from './api/types'
import { genericPart, planMarks } from './planMarks'

const cost = { decimals: 2 }
const protein = { decimals: 0 }

/** An item with its marks as (attribute index, contribution or null) pairs. */
function item(ingredient: string, ...marks: [number, string | null][]): ResultItem {
  return {
    ingredient,
    unit: 'g',
    amount: '100',
    product: null,
    marks: marks.map(([attribute, contribution]): ResultMark => ({
      attribute,
      origin: contribution === null ? 'missing' : 'generic',
      contribution,
    })),
  }
}

const names = (marked: readonly { name: string }[]) => marked.map(({ name }) => name)

test('an ingredient in three meals is listed once and added three times', () => {
  const week = [item('Oats', [0, '1.25']), item('Milk'), item('Oats', [0, '1.25']), item('Oats', [0, '2.5'])]
  const [marks] = planMarks(week, [cost])
  expect(names(marks!.genericIngredients)).toEqual(['Oats'])
  expect(genericPart(marks!, cost)).toBe('5')
  expect(marks!.fromProduct).toBe(true)
})

test('a missing one is listed once too, and adds nothing', () => {
  const [marks] = planMarks([item('Salt', [0, null]), item('Oats', [0, '3']), item('Salt', [0, null])], [cost])
  expect(names(marks!.missingIngredients)).toEqual(['Salt'])
  expect(names(marks!.genericIngredients)).toEqual(['Oats'])
  expect(genericPart(marks!, cost)).toBe('3')
  expect(marks!.fromProduct).toBe(false)
})

test('the sum is exact and rounded once, half away from zero', () => {
  // each rounds to 0, and in floating point 0.1 + 0.2 is not 0.3
  const small = planMarks([item('A', [0, '0.1']), item('B', [0, '0.2']), item('C', [0, '0.200000'])], [protein])
  expect(genericPart(small[0]!, protein)).toBe('1')
  const negative = planMarks([item('A', [0, '-1.25']), item('B', [0, '-0.25'])], [protein])
  expect(genericPart(negative[0]!, protein)).toBe('-2')
})

test('a daily average divides the exact sum, not the rounded one', () => {
  const [marks] = planMarks([item('A', [0, '3.4']), item('B', [0, '0.05'])], [protein])
  expect(genericPart(marks!, protein)).toBe('3')
  expect(genericPart(marks!, { decimals: 2 }, 7)).toBe('0.49')
  expect(genericPart(marks!, protein, 7)).toBe('0')
})

test('each attribute has its own marks, in the attributes’ order', () => {
  const [first, second] = planMarks([item('A', [1, '4']), item('B', [0, null], [1, '5'])], [cost, protein])
  expect(names(first!.missingIngredients)).toEqual(['B'])
  expect(first!.genericIngredients).toEqual([])
  expect(first!.fromProduct).toBe(true) // A's value came from its product
  expect(names(second!.genericIngredients)).toEqual(['A', 'B'])
  expect(second!.fromProduct).toBe(false)
})

test('a typed 0 is generic, not from a product', () => {
  const [marks] = planMarks([item('Water', [0, '0'])], [cost])
  expect(names(marks!.genericIngredients)).toEqual(['Water'])
  expect(genericPart(marks!, cost)).toBe('0')
  expect(marks!.fromProduct).toBe(false)
})

test('no marks, no items', () => {
  for (const items of [[], [item('Oats')]]) {
    const [marks] = planMarks(items, [cost])
    expect(marks!.genericIngredients).toEqual([])
    expect(marks!.missingIngredients).toEqual([])
    expect(genericPart(marks!, cost, 7)).toBe('0')
  }
})

test('the sum of the largest plan stays a small number', () => {
  const items = Array.from({ length: 5000 }, (_, i) => item(`I${i % 40}`, [0, i % 2 ? '0.333333' : '12.5']))
  const [marks] = planMarks(items, [cost])
  expect(marks!.genericIngredients).toHaveLength(40)
  expect(genericPart(marks!, cost)).toBe('32083.33')
  expect(marks!.generic.den).toBe(1_000_000n)
})
