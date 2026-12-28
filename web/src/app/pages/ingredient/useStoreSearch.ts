import { useEffect, useRef, useState } from 'react'
import { api } from '../../../api/client'
import { errorType } from '../../../api/errors'
import type { Ingredient, IngredientProduct, ProductHit } from '../../../api/types'
import { mark } from '../../stores/reviewAnswers'

/** Why a search failed; its text is the message `products.failure.<failure>`. */
export type SearchFailure =
  | 'store_unreachable'
  | 'store_blocked'
  | 'store_unreadable'
  | 'store_not_configured'
  | 'already_running'
  | 'deleted'
  | 'search'

const SAID: readonly string[] = ['store_unreachable', 'store_blocked', 'store_unreadable', 'store_not_configured', 'already_running']

/** What AI made of the hits: its picks, the best first, which are now the
 * ingredient's suggestions; or why it did not rank them. */
export interface Ranking {
  picks: IngredientProduct[]
  reason: 'ai_not_configured' | 'ai_limit' | 'ai_failed' | null
}

/** Has AI rank what a search finds and suggest the best for an ingredient. */
export interface Suggesting {
  ingredientId: number
  /** The ingredient with its new suggestions, also when no one waits any
   * more; `asked` is the `mark` of when it was asked for. */
  onSuggested: (ingredient: Ingredient, asked: number) => void
  /** The ingredient is gone, or has new suggestions though the answer was
   * lost: it must be read to know. */
  onUnsure: () => void
}

export type StoreSearch =
  | { state: 'idle' }
  | { state: 'searching'; phrase: string }
  | { state: 'found'; phrase: string; hits: ProductHit[]; ranking: Ranking | null }
  | { state: 'failed'; phrase: string; failure: SearchFailure }

/** Searches the store when told to, not while typing: it is asked slowly, at
 * most once a second. A new search or `stop` drops the one on its way, as
 * does leaving; the same phrase again is not sent twice.
 *
 * With `suggesting` the server stores what it finds, so such a search is never
 * dropped: another one waits until it has answered. */
export function useStoreSearch(suggesting: Suggesting | null = null) {
  const [found, setSearch] = useState<StoreSearch>({ state: 'idle' })
  const running = useRef<{ phrase: string; controller: AbortController } | null>(null)

  useEffect(() => () => running.current?.controller.abort(), [])

  async function start(phrase: string) {
    if (running.current && (suggesting || running.current.phrase === phrase)) return
    running.current?.controller.abort()
    const controller = new AbortController()
    running.current = { phrase, controller }
    setSearch({ state: 'searching', phrase })
    let result: StoreSearch = { state: 'failed', phrase, failure: 'search' }
    try {
      const { data, error, response } = await (suggesting ? suggest(suggesting, phrase) : search(phrase, controller.signal))
      const type = errorType(error)
      if (data) result = { state: 'found', phrase, ...data }
      else if (suggesting && response.status === 404) {
        result = { state: 'failed', phrase, failure: 'deleted' }
      }
      if (!data && type && SAID.includes(type)) result = { state: 'failed', phrase, failure: type as SearchFailure }
    } catch {
      // No connection; or dropped, and then no one is waiting.
    }
    if (suggesting && result.state === 'failed' && (result.failure === 'deleted' || result.failure === 'search')) suggesting.onUnsure()
    if (controller.signal.aborted) return
    running.current = null
    setSearch(result)
  }

  function stop() {
    running.current?.controller.abort()
    running.current = null
    setSearch({ state: 'idle' })
  }

  return { search: found, start, stop }
}

async function search(phrase: string, signal: AbortSignal) {
  const { data, error, response } = await api.GET('/api/products/search', { params: { query: { q: phrase } }, signal })
  return { data: data && { hits: data, ranking: null }, error, response }
}

async function suggest({ ingredientId, onSuggested }: Suggesting, phrase: string) {
  const asked = mark()
  const { data, error, response } = await api.POST('/api/ingredients/{ingredient_id}/products/suggest', {
    params: { path: { ingredient_id: ingredientId } },
    body: { phrase },
  })
  if (!data) return { data, error, response }
  onSuggested(data.ingredient, asked)
  const picks = data.ranked ? data.ingredient.products.filter((p) => p.status === 'suggested') : []
  return { data: { hits: data.hits, ranking: { picks, reason: data.reason } }, error, response }
}
