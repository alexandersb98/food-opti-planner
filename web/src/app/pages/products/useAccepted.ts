import { useEffect, useState, useSyncExternalStore } from 'react'
import { api } from '../../../api/client'
import type { ProductReview } from '../../../api/types'
import * as answers from '../../stores/reviewAnswers'

interface Read {
  accepted: ProductReview['accepted']
  /** The answers' `mark` when the server was asked. */
  at: number
}

/** How many products are accepted and how old their prices are. Only the
 * server knows: a product can be accepted for an ingredient that the page
 * doesn't list. So it is asked again after the user's answers, once none is
 * on its way. The list itself is left alone. */
export function useAccepted(loaded: Read | null): Read['accepted'] | null {
  const { writing } = useSyncExternalStore(answers.subscribe, answers.getSnapshot)
  const [later, setLater] = useState<Read | null>(null)
  const last = later && loaded && later.at > loaded.at ? later : loaded
  const at = last?.at
  useEffect(() => {
    const asked = answers.mark()
    if (at === undefined || at === asked || writing.size > 0) return
    const controller = new AbortController()
    api.GET('/api/products/review', { signal: controller.signal }).then(
      ({ data }) => {
        if (data && !controller.signal.aborted) setLater({ accepted: data.accepted, at: asked })
      },
      () => {}, // the numbers stay as they were
    )
    return () => controller.abort()
  }, [at, writing])
  return last?.accepted ?? null
}
