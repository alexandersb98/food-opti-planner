import { useRef, useState } from 'react'
import type { Ingredient } from '../../../api/types'
import { carryOut, type Aftermath, type Call, type Outcome } from '../../stores/productWrite'

export type { Aftermath, Outcome, WriteFailure } from '../../stores/productWrite'

export interface ProductHost {
  /** The ingredient as the server answered it after a change. */
  onChange: (ingredient: Ingredient) => void
  /** Reads the ingredient anew and gives it to the page. Settles when that
   * is done, with the ingredient, or null if it could not be read. */
  onReread: () => Promise<Ingredient | null>
}

/** Changes an ingredient's products, one change at a time: `write` answers
 * undefined, sending nothing, while another is on its way (a double tap).
 * After each change the page reads the ingredient anew, as something else of
 * it can have changed meanwhile; and after a refusal too, as the page was
 * then old. */
export function useProductWrite({ onChange, onReread }: ProductHost) {
  const [busy, setBusy] = useState(false)
  const sending = useRef(false)

  async function write(call: Call, after: Aftermath = {}): Promise<Outcome | undefined> {
    if (sending.current) return undefined
    sending.current = true
    setBusy(true)
    let reread = false
    try {
      const { outcome, now } = await carryOut(call, after, () => {
        reread = true
        return onReread()
      })
      if (!reread && now) {
        onChange(now)
        void onReread()
      }
      return outcome
    } finally {
      sending.current = false
      setBusy(false)
    }
  }
  return { busy, write }
}
