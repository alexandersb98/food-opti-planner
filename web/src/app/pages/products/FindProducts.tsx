import { useId, useSyncExternalStore } from 'react'
import type { Translate } from '../../../translator'
import { useT } from '../../i18n/i18n'
import { findProducts, findRun, isDone, type RunState } from '../../stores/productRun'
import type { FoundProducts } from '../../../api/types'
import { Button } from '../../ui/button/Button'
import type { Counts } from './reviewRows'
import { isBlocker, listsRemaining } from './runEnd'
import { RunPlace } from './RunProgress'

/** The ingredients one call takes, for two AI calls. */
const PER_CALL = 10
/** AI calls a day, unless the server is set otherwise (`AI_DAILY_LIMIT`),
 * which it doesn't tell. */
const USUAL_LIMIT = 50

/** Find products: searches the store for every ingredient that was never
 * searched for, a few at a time, while the suggestions turn up below. */
export function FindProducts({
  counts,
  never: known,
  left,
  off,
}: {
  /** Null until they are known. */
  counts: Counts | null
  /** How many were never searched for, those to replace included. */
  never: number | null
  /** How many of what the last run couldn't get the page lists to be searched
   * for one at a time; null until it has read that. */
  left: number | null
  off: 'store' | 'ai' | null
}) {
  const t = useT()
  const run = useSyncExternalStore(findRun.subscribe, findRun.getSnapshot)
  const leadId = useId()
  const never = known ?? 0
  const none = !counts || Object.values(counts).every((count) => count === 0)

  function lead() {
    if (off === 'store') return t('review.off')
    if (off === 'ai') return t('review.find.aiOff')
    if (none) return t('review.find.noIngredients')
    if (run.end) return null // how it ended says what to do
    if (never === 0) return t('review.find.allSearched')
    const calls = 2 * Math.ceil(never / PER_CALL)
    // A second for each, as the store is asked no faster.
    const text = t('review.find.lead', { calls, time: t('review.find.time', Math.ceil(never / 60)) }, never)
    return calls > USUAL_LIMIT ? `${text} ${t('review.find.days', { limit: USUAL_LIMIT })}` : text
  }
  const text = lead()

  return (
    <RunPlace
      name={t('review.find.title')}
      words={{
        starting: t('review.find.starting'),
        progress: (so) => t('review.find.progress', so),
        first: t('review.find.first'),
        slow: t('review.find.slow'),
        leave: t('review.find.leave'),
        stopping: t('review.find.stopping'),
      }}
      run={run}
      onStop={findRun.stop}
      outcome={run.end && !off ? outcomeText(t, run, known, left) : null}
      problem={isBlocker(run.end) && !isCaughtUp(run, known)}
    >
      {text ? (
        <p id={leadId} className={off ? 'rev-off' : 'run-lead'}>
          {text}
        </p>
      ) : null}
      {none ? null : (
        <Button
          variant={never > (left ?? 0) ? 'primary' : 'outline'}
          disabled={off !== null}
          aria-describedby={text ? leadId : undefined}
          onClick={() => void findProducts()}
        >
          {t('review.find.title')}
        </Button>
      )}
    </RunPlace>
  )
}

/** How a run ended: what it came to, why it stopped, what is left and what
 * to do about it. */
function outcomeText(t: Translate, run: RunState<FoundProducts>, never: number | null, left: number | null): string {
  const { end, done, failed, remaining, unsure } = run
  const suggested = run.answers.reduce((sum, answer) => sum + answer.with_suggestions, 0)
  const came = done > 0 ? [t('review.find.searched', done), t('review.find.suggested', suggested)] : []
  if (isCaughtUp(run, never)) return [t('review.find.caughtUp'), ...came].join(' ')
  const unread = failed.length > 0 && listsRemaining(run) ? [t('review.find.unread', failed.length)] : []
  if (unread.length > 0) {
    const still = left ?? failed.length
    if (still > 0) unread.push(t('review.find.unreadLeft', still))
    else if (never === 0) unread.push(t('review.find.unreadSince'))
  }
  if (end === 'finished') return [...(run.answers.length > 0 && done + failed.length === 0 ? [t('review.find.nothing')] : came), ...unread].join(' ')
  const few = left ?? remaining ?? 0
  if (end === 'ai_failed' && listsRemaining(run) && few > 0) return [t('review.find.end.ai_failed_few', few), ...came].join(' ')
  // At the end there is nothing more to stop for.
  if (isDone(run)) return [...came, ...unread].join(' ')
  // One bad page is no sign that the site has changed.
  const why = end === 'unreadable' && done > 0 ? 'unreadable_some' : end
  // Some may have been searched for on their own since.
  const remain = unsure ? 0 : Math.min(remaining ?? 0, never ?? Infinity)
  return [t(`review.find.end.${why}`), ...came, ...unread, ...(remain > 0 ? [t('review.find.remaining', remain)] : [])].join(' ')
}

/** Whether all that a run left has been searched for since, by another tab,
 * by its own last call or one at a time. */
const isCaughtUp = ({ end, unsure, remaining }: RunState<FoundProducts>, never: number | null) =>
  end !== 'finished' && never === 0 && (unsure || (remaining ?? 0) > 0)
