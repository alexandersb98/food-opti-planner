import { useEffect, useRef } from 'react'
import { useT } from '../i18n/i18n'
import { findRun, type RunEnd } from '../stores/productRun'
import { toast } from './toast'

// What the user did, or is told of by the login page.
const QUIET: readonly (RunEnd | null)[] = [null, 'stopped', 'signed_out']

/** Says when Find products ends while the user is elsewhere in the app. The
 * Products page itself says how it ended. */
export function useRunEnd(onPage: boolean) {
  const t = useT()
  const seen = useRef(onPage)
  useEffect(() => {
    seen.current = onPage
  })
  useEffect(() => {
    let last = findRun.getSnapshot().end
    return findRun.subscribe(() => {
      const { end } = findRun.getSnapshot()
      if (end === last) return
      last = end
      if (seen.current || QUIET.includes(end)) return
      toast(t(end === 'finished' ? 'review.find.elsewhere' : 'review.find.elsewhereStopped'))
    })
  }, [t])
}
