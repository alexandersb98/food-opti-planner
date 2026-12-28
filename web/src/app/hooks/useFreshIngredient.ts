import { useState } from 'react'
import { api } from '../../api/client'
import type { Ingredient } from '../../api/types'
import { latestQuestion } from '../../latest'
import type { Load } from './useLoad'

// An added, changed or deleted conversion is answered alone, but it can also
// change which of the ingredient's values count (`values_in_use`): a price
// per piece needs one to be a price per gram. Only the server knows the
// product, so a page that keeps the ingredient asks for it again.

type Take = (ingredient: Ingredient) => void

/** `refresh` asks for the ingredient as the server has it now and gives it to
 * `take`, unless it was asked for again since. `state` is for a `LoadState`:
 * failed while an ingredient could not be had, so what the page shows may be
 * old; its `reload` asks again. */
export function useFreshIngredient() {
  const [failed, setFailed] = useState<ReadonlyMap<number, Take>>(new Map())
  const [questions] = useState(() => new Map<number, ReturnType<typeof latestQuestion>>())

  async function refresh(id: number, take: Take) {
    if (!questions.has(id)) questions.set(id, latestQuestion())
    const isLatest = questions.get(id)!()
    let data: Ingredient | undefined
    try {
      ;({ data } = await api.GET('/api/ingredients/{ingredient_id}', { params: { path: { ingredient_id: id } } }))
    } catch {
      // No answer: the same as a refusal.
    }
    if (!isLatest()) return
    if (data) take(data)
    setFailed((before) => {
      if (data && !before.has(id)) return before
      const after = new Map(before)
      if (data) after.delete(id)
      else after.set(id, take)
      return after
    })
  }

  const state: Pick<Load<unknown>, 'loading' | 'failed' | 'reload'> = {
    loading: false,
    failed: failed.size > 0,
    reload: () => failed.forEach((take, id) => void refresh(id, take)),
  }
  return { refresh, state }
}
