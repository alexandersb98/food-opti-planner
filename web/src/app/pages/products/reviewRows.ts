import type { Ingredient, ProductReview, ReviewIngredient } from '../../../api/types'
import { sortByName } from '../../../lists'
import type { Candidate } from '../ingredient/AcceptProduct'

export type Section = 'to_review' | 'without_match' | 'no_product'
export type Group = keyof ProductReview['counts']

/** What the user answered about an ingredient. It is `pending` until the
 * server has stored it. */
export type Answer =
  /** `after` is the ingredient as the accept left it, once that is known. */
  | { kind: 'accepted'; product: Candidate; pending: boolean; after: Ingredient | null }
  | { kind: 'none'; pending: boolean }
  /** `earlier`: marked before the page was opened. */
  | { kind: 'noProduct'; pending: boolean; earlier?: boolean }
  /** Not an answer: the ingredient is gone. */
  | { kind: 'deleted'; pending: false }

/** One ingredient on the page. It keeps its place for as long as the page is
 * open, answered or not, so that nothing moves under the finger. */
export interface ReviewRow {
  id: number
  section: Section
  /** The group the server counted it in. */
  counted: Group
  /** As it was before the answer, if there is one: what an undo goes back to. */
  food: ReviewIngredient
  answer: Answer | null
}

export function reviewRows(review: ProductReview): ReviewRow[] {
  const rows = (section: Section, counted: Group) =>
    sortByName(review[section]).map((food): ReviewRow => ({
      id: food.id,
      section,
      counted,
      food,
      answer: section === 'no_product' ? { kind: 'noProduct', pending: false, earlier: true } : null,
    }))
  return [...rows('to_review', 'to_review'), ...rows('without_match', 'without_match'), ...rows('no_product', 'done')]
}

export function suggestions(food: Pick<ReviewIngredient, 'products'>) {
  return food.products.filter((product) => product.status === 'suggested')
}

/** The ingredient as a later answer gives it. */
export function renewed(food: ReviewIngredient, { name, unit, conversions, products }: Ingredient): ReviewIngredient {
  return { ...food, name, unit, conversions, products }
}

function groupOf({ food, answer }: ReviewRow): Group | null {
  if (answer && !answer.pending) {
    if (answer.kind === 'deleted') return null
    if (answer.kind !== 'none') return 'done'
  } else if (suggestions(food).length > 0) {
    return 'to_review'
  }
  return food.searched ? 'without_match' : 'never_searched'
}

/** The server's counts with what has been answered since. */
export function countsNow(counts: ProductReview['counts'], rows: readonly ReviewRow[]): ProductReview['counts'] {
  const now = { ...counts }
  for (const row of rows) {
    now[row.counted] -= 1
    const group = groupOf(row)
    if (group) now[group] += 1
  }
  return now
}
