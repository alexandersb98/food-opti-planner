import type { ProductReview } from '../../../api/types'
import { sortByName } from '../../../lists'
import type { Outcome } from '../../stores/productWrite'
import type { Answer, Check, Food, Result } from '../../stores/reviewAnswers'

// The Products page's list as plain data: how the server's answers change it.
// Which group an ingredient is in is the server's to say (`review_group`).

/** `to_replace`: those whose product is no longer sold. The server counts them
 * as to review, also without a suggestion.
 * `left_over`: those never searched for that a run couldn't get, to be
 * searched for one at a time. Both stay there when they have been answered. */
export type Section = 'to_review' | 'to_replace' | 'left_over' | 'without_match' | 'no_product'
export type Counts = ProductReview['counts']
export type Group = keyof Counts

const SECTIONS: readonly Section[] = ['to_review', 'to_replace', 'left_over', 'without_match', 'no_product']

/** One ingredient on the page. It keeps its place for as long as the page is
 * open, answered or not, so that nothing moves under the finger. */
export interface ReviewRow {
  id: number
  section: Section
  /** What the row shows: the ingredient as it was before its answer, if it
   * has one. An undo goes back to it. */
  food: Food
  /** As the server last gave it. */
  now: Food
  answer: Answer | null
  /** What went wrong last; `added`: None of these was stored, but there are
   * suggestions that weren't shown then. */
  message: Exclude<Outcome, null> | 'added' | null
  /** The group it is in within `ReviewState.counts`, and the one it is in
   * now. Null: none, or none that is known. */
  counted: Group | null
  group: Group | null
}

export interface ReviewState {
  /** As the server last counted. */
  counts: Counts
  rows: readonly ReviewRow[]
}

/** Whether the row says that something went wrong with an answer. */
export const isInTrouble = ({ message, answer }: ReviewRow) => message !== null || (answer?.kind === 'unsure' && !answer.moved)

/** Whether a search for all takes the row's ingredient: it was never searched
 * for, or not since its product went. */
export const isUnsearched = ({ group, now }: ReviewRow) => group === 'never_searched' || (group === 'to_review' && !now.products_searched)

export const NOTHING: ReviewState = { counts: { to_review: 0, without_match: 0, never_searched: 0, done: 0 }, rows: [] }

export function suggestions(food: Pick<Food, 'products'>) {
  return food.products.filter((product) => product.status === 'suggested')
}

/** The counts as they are after the answers since the server counted. */
export function countsNow({ counts, rows }: ReviewState): Counts {
  const now = { ...counts }
  for (const { counted, group } of rows) {
    if (counted) now[counted] -= 1
    if (group) now[group] += 1
  }
  return now
}

/**
 * The list with the server's fresh one merged in: for the first load, and for
 * every later one while the page is open.
 *
 * - An ingredient not on the page goes last in its section.
 * - One on the page keeps its place, and is updated if it is unanswered or if
 *   its answer no longer stands. An answer that stands keeps its Undo.
 * - One that the fresh list lacks is done, if it was accepted. Else it was
 *   answered or deleted somewhere else, and the row offers to look. But one
 *   never searched for is not in the server's lists, so it stays as it is,
 *   unless `foods`, all ingredients, says what became of it.
 */
export function merged(
  { rows }: ReviewState,
  review: ProductReview,
  leftOver: readonly Food[] = [],
  foods?: readonly Food[],
): ReviewState {
  const lists = { ...review, left_over: leftOver }
  const fresh = new Map(SECTIONS.flatMap((section) => lists[section].map((food) => [food.id, { section, food }] as const)))
  const all = foods && new Map(foods.map((food) => [food.id, food]))
  const known = new Set(rows.map((row) => row.id))
  const kept = rows.map((row) => {
    const food = fresh.get(row.id)?.food
    return food ? stood({ ...row, counted: food.review_group }, row.answer, row.food, food) : withdrawn(row, all)
  })
  const added = SECTIONS.flatMap((section) =>
    sortByName(lists[section])
      .filter((food) => !known.has(food.id))
      .map((food): ReviewRow => ({
        id: food.id,
        section,
        food,
        now: food,
        answer: section === 'no_product' ? { kind: 'noProduct', earlier: true } : null,
        message: null,
        counted: food.review_group,
        group: food.review_group,
      })),
  )
  return { counts: review.counts, rows: [...kept, ...added] }
}

/** The list after a change of one ingredient, or a reading of it. */
export function withResult(state: ReviewState, result: Result): ReviewState {
  return { ...state, rows: state.rows.map((row) => (row.id === result.id ? resultOf(row, result) : row)) }
}

function resultOf(row: ReviewRow, { write, outcome, unsure, now, deleted }: Result): ReviewRow {
  if (deleted) return { ...row, answer: { kind: 'deleted' }, message: null, group: null }
  if (unsure && write) return { ...row, answer: { kind: 'unsure', check: write, ...(isMoved(row) ? { moved: true } : {}) }, message: null }
  if (!now) return write ? { ...row, answer: write.was, message: outcome } : row
  // One that had left the lists was counted wherever it is now.
  const counted = isMoved(row) ? now.review_group : row.counted
  if (!write) return stood({ ...row, counted }, row.answer, row.food, now)
  const given = outcome === null ? write.meant : write.was
  const next = stood({ ...row, counted }, given, write.food, now)
  const isAdded = given?.kind === 'none' && outcome === null && next.answer === null
  return { ...next, message: outcome ?? (isAdded ? 'added' : null) }
}

/** The row with its answer, given about `food`, if that still stands in the
 * ingredient as it is `now`; else as the ingredient is. */
function stood(row: ReviewRow, answer: Answer | null, food: Food, now: Food): ReviewRow {
  const given = answer?.kind === 'unsure' ? (answer.check.stored(now) === true ? answer.check.meant : answer.check.was) : answer
  const shared = { ...row, now, group: now.review_group }
  if (given && stands(given, now)) return { ...shared, answer: given, food }
  const next: Answer | null = now.no_product_needed ? { kind: 'noProduct' } : now.review_group === 'done' ? { kind: 'settled' } : null
  return { ...shared, answer: next, food: now, message: answer ? null : row.message }
}

function stands(answer: Answer, now: Food): boolean {
  switch (answer.kind) {
    case 'accepted':
      return now.products.some((p) => p.store_id === answer.product.store_id && p.status === 'accepted')
    case 'none':
      return now.review_group !== 'done' && suggestions(now).length === 0
    case 'noProduct':
      return now.no_product_needed
    case 'settled':
      return now.review_group === 'done' && !now.no_product_needed
    default:
      return false
  }
}

/** A row that is not in the server's lists. */
function withdrawn(row: ReviewRow, all?: ReadonlyMap<number, Food>): ReviewRow {
  const { id, food, answer } = row
  // Without all of them, one to replace is known to have changed: the server
  // lists each that still is.
  if (row.group === 'never_searched' || (all && isUnsearched(row))) {
    if (!all) return { ...row, counted: row.group }
    const now = all.get(id)
    if (!now) return { ...row, answer: { kind: 'deleted' }, message: null, counted: null, group: null }
    // Found since the lists were read, if it isn't done.
    return stood({ ...row, counted: now.review_group === 'done' ? 'done' : 'never_searched' }, answer, food, now)
  }
  if (answer?.kind === 'accepted' || answer?.kind === 'settled') return { ...row, counted: 'done', group: 'done' }
  const unknown = { ...row, message: null, counted: null, group: null }
  if (answer?.kind === 'deleted') return unknown
  const check: Check = answer?.kind === 'unsure' ? answer.check : { id, food, was: answer, meant: answer, stored: () => true }
  return { ...unknown, answer: { kind: 'unsure', check, moved: true } }
}

const isMoved = ({ answer }: ReviewRow) => answer?.kind === 'unsure' && answer.moved === true
