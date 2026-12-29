import { api } from '../../api/client'
import { errorType, fieldErrors } from '../../api/errors'
import type { Ingredient, ReviewIngredient } from '../../api/types'

// One change of an ingredient's products, and what came of it: also when its
// answer was lost, and the ingredient must be read to know.

/** Why a change of a product was not stored; its text is the message
 * `products.failure.<failure>`. */
export type WriteFailure = 'save' | 'changed' | 'unit' | 'off' | 'number' | 'ownUnit'

/** What a change came to: null when it was stored, and `gone` when the
 * product it is about is no longer there to change. */
export type Outcome = WriteFailure | 'gone' | null

/** What the ingredient, read anew after a change that wasn't confirmed, says
 * about that change. */
export interface Aftermath {
  /** Whether the change is there after all, its answer lost; or `changed`
   * when it is there in another way than asked, so by someone else. */
  stored?: (now: ReviewIngredient) => boolean | 'changed'
  /** Whether the product is still there to change. */
  exists?: (now: ReviewIngredient) => boolean
}

export type Call = () => Promise<{ data?: Ingredient; error?: unknown; response: Response }>

export interface Carried {
  outcome: Outcome
  /** The ingredient as it is after the change, or null when it can't be read. */
  now: Ingredient | null
  /** Neither the change nor the ingredient was answered, so whether it was
   * stored can't be told; `outcome` is then `save`. */
  unsure: boolean
}

/** Makes a change. When its answer doesn't confirm it, `reread` gives the
 * ingredient as it is now, or null. */
export async function carryOut(call: Call, { stored, exists }: Aftermath, reread: () => Promise<Ingredient | null>): Promise<Carried> {
  let failure: WriteFailure = 'save'
  let refused = false
  try {
    const { data, error, response } = await call()
    if (data) return { outcome: null, now: data, unsure: false }
    failure = failureOf(response.status, error)
    refused = response.status < 500
  } catch {
    // No answer; the change may have been stored all the same.
  }
  const now = await reread() // said together with what is so now
  if (!now) return { outcome: failure, now, unsure: !refused }
  let outcome: Outcome = failure
  const found = failure === 'save' && (stored?.(now) ?? false)
  if (found) outcome = found === true ? null : found
  else if ((failure === 'save' || failure === 'changed') && exists?.(now) === false) outcome = 'gone'
  return { outcome, now, unsure: false }
}

/** An ingredient as it is now; `deleted` when it is gone, and neither when it
 * can't be read. */
export async function readIngredient(id: number): Promise<{ now: Ingredient | null; deleted: boolean }> {
  try {
    const { data, response } = await api.GET('/api/ingredients/{ingredient_id}', { params: { path: { ingredient_id: id } } })
    return { now: data ?? null, deleted: response.status === 404 }
  } catch {
    return { now: null, deleted: false }
  }
}

function failureOf(status: number, error: unknown): WriteFailure {
  const type = errorType(error)
  const fields = fieldErrors(error)
  if (type === 'unit_changed') return 'unit'
  if (type === 'store_not_configured') return 'off'
  if (fields['conversion.factor']) return 'number'
  if (fields['conversion.unit'] === 'unit_is_own_unit') return 'ownUnit'
  if (status === 404 || type === 'unknown_product' || type === 'new_default_required') return 'changed'
  return 'save'
}
