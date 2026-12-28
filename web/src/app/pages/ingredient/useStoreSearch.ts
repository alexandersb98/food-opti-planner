import { useEffect, useRef, useState } from 'react'
import { api } from '../../../api/client'
import { errorType } from '../../../api/errors'
import type { ProductHit } from '../../../api/types'

/** Why a search failed; its text is the message `products.failure.<failure>`. */
export type SearchFailure = 'store_unreachable' | 'store_blocked' | 'store_unreadable' | 'store_not_configured' | 'search'

const SAID: readonly string[] = ['store_unreachable', 'store_blocked', 'store_unreadable', 'store_not_configured']

export type StoreSearch =
  | { state: 'idle' }
  | { state: 'searching'; phrase: string }
  | { state: 'found'; phrase: string; hits: ProductHit[] }
  | { state: 'failed'; phrase: string; failure: SearchFailure }

/** Searches the store when told to, not while typing: it is asked slowly, at
 * most once a second. A new search or `stop` drops the one on its way, as
 * does leaving; the same phrase again is not sent twice. */
export function useStoreSearch() {
  const [search, setSearch] = useState<StoreSearch>({ state: 'idle' })
  const running = useRef<{ phrase: string; controller: AbortController } | null>(null)

  useEffect(() => () => running.current?.controller.abort(), [])

  async function start(phrase: string) {
    if (running.current?.phrase === phrase) return
    running.current?.controller.abort()
    const controller = new AbortController()
    running.current = { phrase, controller }
    setSearch({ state: 'searching', phrase })
    let result: StoreSearch = { state: 'failed', phrase, failure: 'search' }
    try {
      const { data, error } = await api.GET('/api/products/search', {
        params: { query: { q: phrase } },
        signal: controller.signal,
      })
      const type = errorType(error)
      if (data) result = { state: 'found', phrase, hits: data }
      else if (type && SAID.includes(type)) result = { state: 'failed', phrase, failure: type as SearchFailure }
    } catch {
      // No connection; or dropped, and then no one is waiting.
    }
    if (controller.signal.aborted) return
    running.current = null
    setSearch(result)
  }

  function stop() {
    running.current?.controller.abort()
    running.current = null
    setSearch({ state: 'idle' })
  }

  return { search, start, stop }
}
