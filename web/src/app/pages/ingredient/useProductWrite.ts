import { useRef, useState } from 'react'
import { errorType, fieldErrors } from '../../../api/errors'
import type { Ingredient } from '../../../api/types'

/** Why a change of a product was not stored; its text is the message
 * `products.failure.<failure>`. */
export type WriteFailure = 'save' | 'changed' | 'unit' | 'off' | 'number' | 'ownUnit'

export interface ProductHost {
  /** The ingredient as the server answered it after a change. */
  onChange: (ingredient: Ingredient) => void
  /** Reads the ingredient anew and gives it to the page. Settles when that
   * is done, with the ingredient, or null if it could not be read. */
  onReread: () => Promise<Ingredient | null>
}

/** What a change came to: null when it was stored, and `gone` when the
 * product it is about is no longer there to change. */
export type Outcome = WriteFailure | 'gone' | null

/** What the ingredient, read anew after a change that wasn't confirmed, says
 * about that change. */
export interface Aftermath {
  /** Whether the change is there after all, its answer lost; or `changed`
   * when it is there in another way than asked, so by someone else. */
  stored?: (now: Ingredient) => boolean | 'changed'
  /** Whether the product is still there to change. */
  exists?: (now: Ingredient) => boolean
}

interface Answer {
  data?: Ingredient
  error?: unknown
  response: Response
}

/** Changes an ingredient's products, one change at a time: `write` answers
 * undefined, sending nothing, while another is on its way (a double tap).
 * After each change the page reads the ingredient anew, as something else of
 * it can have changed meanwhile; and after a refusal too, as the page was
 * then old. */
export function useProductWrite({ onChange, onReread }: ProductHost) {
  const [busy, setBusy] = useState(false)
  const sending = useRef(false)

  async function write(call: () => Promise<Answer>, { stored, exists }: Aftermath = {}): Promise<Outcome | undefined> {
    if (sending.current) return undefined
    sending.current = true
    setBusy(true)
    try {
      let failure: WriteFailure = 'save'
      try {
        const { data, error, response } = await call()
        if (data) {
          onChange(data)
          void onReread()
          return null
        }
        failure = failureOf(response.status, error)
      } catch {
        // No answer; the change may have been stored all the same.
      }
      const now = await onReread() // said together with what is so now
      if (!now) return failure
      if (failure === 'save') {
        const found = stored?.(now) ?? false
        if (found) return found === true ? null : found
      }
      return (failure === 'save' || failure === 'changed') && exists?.(now) === false ? 'gone' : failure
    } finally {
      sending.current = false
      setBusy(false)
    }
  }
  return { busy, write }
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
