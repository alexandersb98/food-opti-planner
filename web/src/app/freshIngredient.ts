import { api } from '../api/client'
import type { Ingredient } from '../api/types'
import { latestQuestion } from '../latest'

// An added, changed or deleted conversion is answered alone, but it can also
// change which of the ingredient's values count (`values_in_use`): a price
// per piece needs one to be a price per gram. Only the server knows the
// product, so a page that keeps the ingredient asks for it again.

const questions = new Map<number, ReturnType<typeof latestQuestion>>()

/** The ingredient as the server has it now, or null when it can't be had or
 * was asked for again since (then the later answer is the one to use). */
export async function freshIngredient(id: number): Promise<Ingredient | null> {
  if (!questions.has(id)) questions.set(id, latestQuestion())
  const isLatest = questions.get(id)!()
  try {
    const { data } = await api.GET('/api/ingredients/{ingredient_id}', { params: { path: { ingredient_id: id } } })
    return data && isLatest() ? data : null
  } catch {
    return null
  }
}
