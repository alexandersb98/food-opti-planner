import { expect, test } from 'vitest'
import type { IngredientProduct, ProductReview } from '../../../api/types'
import { ingredient, NO_PRODUCTS, product } from '../../../test-data'
import type { Answer, Food, Result } from '../../stores/reviewAnswers'
import { countsNow, isUnsearched, merged, NOTHING, withResult, type ReviewRow, type ReviewState } from './reviewRows'

// The page's list as data: a fresh list from the server merged into it, and
// the counts through it all.

const lok = product({ product_id: 1, name: 'Lök', status: 'suggested' })
const rodlok = product({ product_id: 2, name: 'Rödlök', status: 'suggested' })
const took = (p: IngredientProduct): IngredientProduct => ({ ...p, status: 'accepted', is_default: true })

const food = (id: number, name: string, fields: Partial<Food> = {}): Food => ({
  id, name, unit: 'g', conversions: [], ...NO_PRODUCTS, products_searched: true, products: [lok], review_group: 'to_review', ...fields,
})
const unmatched = (id: number, name: string) => food(id, name, { products: [], review_group: 'without_match' })
const unneeded = (id: number, name: string) => food(id, name, { no_product_needed: true, review_group: 'done' })

/** The server's list; `done` and `never` are the ingredients it only counts. */
function review(foods: Food[], done = 0, never_searched = 0): ProductReview {
  const no_product = foods.filter((f) => f.no_product_needed)
  const isGone = (f: Food) => f.products.some((p) => p.is_default && p.removed_at)
  const of = (group: string) => foods.filter((f) => f.review_group === group && !f.no_product_needed)
  const waiting = of('to_review')
  const [to_review, to_replace, without_match] = [waiting.filter((f) => !isGone(f)), waiting.filter(isGone), of('without_match')]
  return {
    to_review, without_match, no_product, to_replace, sold_out: [], accepted: { products: 0, never_read: 0, oldest: null },
    counts: { to_review: waiting.length, without_match: without_match.length, never_searched, done: done + no_product.length },
  }
}
const names = ({ rows }: ReviewState, section = 'to_review') => rows.filter((r) => r.section === section).map((r) => r.food.name)
const row = ({ rows }: ReviewState, id: number): ReviewRow => rows.find((r) => r.id === id)!
const counts = (state: ReviewState) => {
  const { to_review, without_match, never_searched, done } = countsNow(state)
  return [to_review, without_match, never_searched, done]
}

/** What came of an answer about a food, which leaves it as `now`. */
function result(before: Food, meant: Answer | null, now: Partial<Food>, fields: Partial<Result> = {}): Result {
  const { id, name } = before
  return {
    id, outcome: null, unsure: false, deleted: false, now: ingredient({ id, name, ...now, conversions: [] }),
    write: { id, food: before, was: null, meant, stored: () => true }, ...fields,
  }
}
const accept = (before: Food, fields: Partial<Result> = {}) =>
  result(before, { kind: 'accepted', product: lok }, { products: [took(lok)], review_group: 'done' }, fields)

const onion = food(1, 'Onion')
const egg = food(2, 'Egg')

test('fresh ingredients go last in their section, by name, and none is there twice', () => {
  const first = merged(NOTHING, review([onion, unmatched(3, 'Salt')], 0, 4))
  const fresh = review([onion, unmatched(3, 'Salt'), egg, food(4, 'Basil'), unmatched(5, 'Oil')], 0, 1)
  const next = merged(first, fresh)
  expect([names(next), names(next, 'without_match')]).toEqual([['Onion', 'Basil', 'Egg'], ['Salt', 'Oil']])
  expect(counts(next)).toEqual([3, 2, 1, 0])
  expect(merged(next, fresh)).toEqual(next)
})

test('one to replace has a section of its own, and keeps its place when a replacement is suggested', () => {
  const gone = product({ ...took(lok), removed_at: '2026-12-28T12:00:00Z' })
  const old = food(3, 'Salt', { products: [gone], products_searched: false })
  const first = merged(NOTHING, review([onion, old]))
  expect([names(first), names(first, 'to_replace'), counts(first)]).toEqual([['Onion'], ['Salt'], [2, 0, 0, 0]])
  expect([isUnsearched(row(first, 3)), isUnsearched(row(first, 1))]).toEqual([true, false])
  const none = merged(first, review([onion, { ...old, products_searched: true }]))
  expect([names(none, 'to_replace'), isUnsearched(row(none, 3)), counts(none)]).toEqual([['Salt'], false, [2, 0, 0, 0]])
  const found = { ...old, products: [gone, lok], products_searched: true }
  const next = merged(first, review([onion, found]))
  expect([names(next), names(next, 'to_replace'), counts(next)]).toEqual([['Onion'], ['Salt'], [2, 0, 0, 0]])
  // the store has it again, or it was answered in another tab: the row offers to look
  const back = merged(first, review([onion], 1))
  expect(row(back, 3).answer).toMatchObject({ kind: 'unsure', moved: true })
  expect(counts(back)).toEqual([1, 0, 0, 1])
  // unless all ingredients were read, which say so
  const known = merged(first, review([onion], 1), [], [{ ...old, products: [took(lok)], review_group: 'done' }])
  expect([row(known, 3).answer, counts(known)]).toEqual([{ kind: 'settled' }, [1, 0, 0, 1]])
})

test('one to replace still counts as to review after None of these', () => {
  const gone = product({ ...took(lok), removed_at: '2026-12-28T12:00:00Z' })
  const old = food(3, 'Salt', { products: [gone, rodlok] })
  const state = withResult(merged(NOTHING, review([old])), result(old, { kind: 'none' }, { products: [gone], products_searched: true, review_group: 'to_review' }))
  expect([row(state, 3).answer, counts(state)]).toEqual([{ kind: 'none' }, [1, 0, 0, 0]])
})

test('an unanswered ingredient is updated where it is, also when it got its suggestions now', () => {
  const first = merged(NOTHING, review([egg, onion, unmatched(3, 'Salt')]))
  const next = merged(first, review([{ ...egg, name: 'Eggs', products: [rodlok] }, onion, food(3, 'Salt')]))
  expect([names(next), names(next, 'without_match')]).toEqual([['Eggs', 'Onion'], ['Salt']])
  expect(row(next, 2).food.products).toEqual([rodlok])
  expect(counts(next)).toEqual([3, 0, 0, 0])
})

test('an answer given stays with its undo, and the counts are right before and after a fresh list', () => {
  let state = merged(NOTHING, review([egg, onion]))
  state = withResult(state, accept(egg))
  expect(counts(state)).toEqual([1, 0, 0, 1])
  state = merged(state, review([onion, food(4, 'Basil')], 1))
  expect(names(state)).toEqual(['Egg', 'Onion', 'Basil'])
  expect([row(state, 2).answer?.kind, row(state, 2).food]).toEqual(['accepted', egg])
  expect(counts(state)).toEqual([2, 0, 0, 1])
  // Undone after the fresh list, it counts as to review again.
  state = withResult(state, result(egg, null, egg))
  expect([row(state, 2).answer, counts(state)]).toEqual([null, [3, 0, 0, 0]])
})

test('an answer the fresh list came too early for is applied to it again', () => {
  const stale = review([egg, onion])
  const state = withResult(merged(withResult(merged(NOTHING, stale), accept(egg)), stale), accept(egg))
  expect(row(state, 2)).toMatchObject({ answer: { kind: 'accepted' }, food: egg })
  expect(counts(state)).toEqual([1, 0, 0, 1])
})

test('an answer that no longer stands goes, and the ingredient is open again', () => {
  const state = withResult(merged(NOTHING, review([egg])), accept(egg))
  const next = merged(state, review([egg]))
  expect([row(next, 2).answer, counts(next)]).toEqual([null, [1, 0, 0, 0]])
})

test('one gone from the fresh list was changed somewhere else, and counts right once it is read', () => {
  const first = merged(NOTHING, review([egg, onion]))
  const next = merged(first, review([onion], 1))
  const { answer } = row(next, 2)
  expect(answer).toMatchObject({ kind: 'unsure', moved: true })
  expect(counts(next)).toEqual([1, 0, 0, 1])
  if (answer?.kind !== 'unsure') throw new Error()
  const read = withResult(next, { ...accept(egg), write: answer.check })
  expect([row(read, 2).answer, counts(read)]).toEqual([{ kind: 'settled' }, [1, 0, 0, 1]])
  const gone = withResult(next, { ...accept(egg), write: answer.check, now: null, deleted: true })
  expect([row(gone, 2).answer, counts(gone)]).toEqual([{ kind: 'deleted' }, [1, 0, 0, 1]])
})

test('counts go by the server’s group, whoever answered', () => {
  const state = merged(NOTHING, review([egg, onion, unneeded(5, 'Water')]))
  // None of these, while another tab accepted one of them.
  const next = withResult(state, result(egg, { kind: 'none' }, { products: [took(lok)], review_group: 'done' }))
  expect([row(next, 2).answer, counts(next)]).toEqual([{ kind: 'settled' }, [1, 0, 0, 2]])
})

test('those the last run could not get have a section, until a later run finds them where they are', () => {
  const never = food(7, 'Saffron', { products: [], products_searched: false, review_group: 'never_searched' })
  const first = merged(NOTHING, review([onion], 0, 3), [never])
  expect([names(first, 'left_over'), counts(first)]).toEqual([['Saffron'], [1, 0, 3, 0]])
  // a new run is going on, and the server only counts them
  const during = merged(first, review([onion, egg], 0, 2))
  expect([row(during, 7).answer, counts(during)]).toEqual([null, [2, 0, 2, 0]])
  const after = merged(during, review([onion, egg, food(7, 'Saffron')]))
  expect([row(after, 7).section, row(after, 7).food.products, counts(after)]).toEqual(['left_over', [lok], [3, 0, 0, 0]])
})

test('one never searched for that was deleted or accepted elsewhere, when all ingredients were read', () => {
  const never = (id: number, name: string) => food(id, name, { products: [], products_searched: false, review_group: 'never_searched' })
  const [saffron, tofu, miso] = [never(7, 'Saffron'), never(8, 'Tofu'), never(9, 'Miso')]
  const first = merged(NOTHING, review([], 0, 3), [saffron, tofu, miso])
  const next = merged(first, review([], 1, 1), [], [{ ...tofu, products: [took(lok)], review_group: 'done' }, miso])
  expect([7, 8, 9].map((id) => row(next, id).answer)).toEqual([{ kind: 'deleted' }, { kind: 'settled' }, null])
  expect(counts(next)).toEqual([0, 0, 1, 1])
})

test('one that was never searched for is only counted by the server, so its row stays as it is', () => {
  const due: Partial<Food> = { products_searched: false, products: [], review_group: 'never_searched' }
  const water = unneeded(5, 'Water')
  let state = merged(NOTHING, review([egg, water]))
  // An earlier mark is taken back, and None of these is said to one due for a new search.
  state = withResult(state, result(water, null, due))
  state = withResult(state, result(egg, { kind: 'none' }, { ...due, rejected_product_ids: [1] }))
  const next = merged(state, review([onion], 0, 2))
  expect([row(next, 5).answer, row(next, 2).answer, row(next, 2).food]).toEqual([null, { kind: 'none' }, egg])
  expect(counts(next)).toEqual([1, 0, 2, 0])
  expect(counts(withResult(next, result(egg, null, egg)))).toEqual([2, 0, 1, 0])
})
