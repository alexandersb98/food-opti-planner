import { api } from '../../../api/client'
import { defaultProduct } from '../../../products'
import type { Answer, Food, Write } from '../../stores/reviewAnswers'
import { acceptCall, acceptStored, type AcceptAnswers, type Candidate } from '../ingredient/AcceptProduct'
import { suggestions, type ReviewRow } from './reviewRows'

// What each answer on a row sends, and how to tell from the ingredient
// whether it was stored should the server's answer be lost.

const at = (id: number) => ({ path: { ingredient_id: id } })

export function acceptWrite({ now: food, answer }: ReviewRow, product: Candidate, answers: AcceptAnswers): Write {
  return {
    id: food.id,
    food,
    was: answer,
    meant: { kind: 'accepted', product },
    call: () => acceptCall(food, product, answers),
    stored: acceptStored(product, answers),
    exists: (now) => !('product_id' in product) || now.products.some((p) => p.store_id === product.store_id),
    slow: true,
  }
}

/** None of these: only the suggestions shown. */
export function noneWrite(food: Food): Write {
  const product_ids = suggestions(food).map((p) => p.product_id)
  return {
    id: food.id,
    food,
    was: null,
    meant: { kind: 'none' },
    call: () => api.POST('/api/ingredients/{ingredient_id}/products/reject', { params: at(food.id), body: { product_ids } }),
    stored: (now) => !suggestions(now).some((p) => product_ids.includes(p.product_id)),
  }
}

export function noProductWrite(food: Food): Write {
  return { id: food.id, food, was: null, meant: { kind: 'noProduct' }, ...marking(food.id, true) }
}

function marking(id: number, no_product_needed: boolean): Pick<Write, 'call' | 'stored'> {
  return {
    call: () => api.PUT('/api/ingredients/{ingredient_id}/no-product', { params: at(id), body: { no_product_needed } }),
    stored: (now) => now.no_product_needed === no_product_needed,
  }
}

/** Whether an answer can be taken back here. */
export const canUndo = (answer: Answer) => answer.kind === 'accepted' || answer.kind === 'none' || answer.kind === 'noProduct'

/** Takes a row's answer back, to how the ingredient was before it. */
export function undoWrite({ id, food, now, answer }: ReviewRow): Write | null {
  const back = { id, food, was: answer, meant: null }
  const ingredient_unit = food.unit
  if (answer?.kind === 'noProduct') return { ...back, ...marking(id, false) }
  if (answer?.kind === 'none') {
    const rejected = suggestions(food).map(({ product_id, conversion }) => ({ product_id, conversion }))
    return {
      ...back,
      call: () =>
        api.POST('/api/ingredients/{ingredient_id}/products/reopen', {
          params: at(id),
          body: { answer: 'none', suggestions: rejected, ingredient_unit },
        }),
      stored: (after) => !rejected.some((p) => after.rejected_product_ids.includes(p.product_id)),
    }
  }
  if (answer?.kind !== 'accepted') return null
  const { store_id } = answer.product
  const product_id = now.products.find((p) => p.store_id === store_id)?.product_id
  if (product_id === undefined) return null
  const suggested = suggestions(food).find((p) => p.product_id === product_id)
  return {
    ...back,
    call: () =>
      api.POST('/api/ingredients/{ingredient_id}/products/reopen', {
        params: at(id),
        body: {
          answer: 'accept',
          product_id,
          was: suggested ? 'suggested' : food.rejected_product_ids.includes(product_id) ? 'rejected' : null,
          conversion: suggested?.conversion ?? null,
          ingredient_unit,
          default_product_id: defaultProduct(food)?.product_id ?? null,
          searched: food.products_searched,
        },
      }),
    stored: (after) => !after.products.some((p) => p.product_id === product_id && p.status === 'accepted'),
  }
}
