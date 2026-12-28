import { useEffect, useRef } from 'react'
import { useT } from '../i18n/i18n'
import { refreshRun } from '../stores/productRefresh'
import { findRun, isDone, type RunEnd } from '../stores/productRun'
import { toast } from './toast'

// What the user did, or is told of by the login page.
const QUIET: readonly (RunEnd | null)[] = [null, 'stopped', 'signed_out']

/** What is said, by the run it is about. */
const RUNS = [
  { run: findRun, name: 'find' },
  { run: refreshRun, name: 'refresh' },
] as const

/** Says when Find products or Refresh prices ends while the user is elsewhere in the app. The
 * Products page itself says how it ended. */
export function useRunEnd(onPage: boolean) {
  const t = useT()
  const seen = useRef(onPage)
  useEffect(() => {
    seen.current = onPage
  })
  useEffect(() => {
    const stops = RUNS.map(({ run, name }) => {
      let last = run.getSnapshot().end
      return run.subscribe(() => {
        const { end } = run.getSnapshot()
        if (end === last) return
        last = end
        if (seen.current || QUIET.includes(end)) return
        toast(t(`review.${name}.${isDone(run.getSnapshot()) ? 'elsewhere' : 'elsewhereStopped'}`))
      })
    })
    return () => stops.forEach((stop) => stop())
  }, [t])
}
