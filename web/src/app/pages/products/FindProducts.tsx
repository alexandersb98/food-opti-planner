import { useId, useSyncExternalStore } from 'react'
import type { Translate } from '../../../translator'
import { useT } from '../../i18n/i18n'
import { findProducts, findRun, type RunState } from '../../stores/productRun'
import type { FoundProducts } from '../../../api/types'
import { Button } from '../../ui/button/Button'
import type { Counts } from './reviewRows'
import { isBlocker, listsRemaining } from './runEnd'
import { RunPlace } from './RunProgress'

/** The ingredients one call takes, for two AI calls. */
const PER_CALL = 10

/** Find products: searches the store for every ingredient that was never
 * searched for, a few at a time, while the suggestions turn up below. */
export function FindProducts({ counts, off }: { counts: Counts; off: 'store' | 'ai' | null }) {
  const t = useT()
  const run = useSyncExternalStore(findRun.subscribe, findRun.getSnapshot)
  const leadId = useId()
  const never = counts.never_searched
  const none = Object.values(counts).every((count) => count === 0)

  function lead() {
    if (off === 'store') return t('review.off')
    if (off === 'ai') return t('review.find.aiOff')
    if (none) return t('review.find.noIngredients')
    if (run.end) return null // how it ended says what to do
    return never > 0 ? t('review.find.lead', { n: never, calls: 2 * Math.ceil(never / PER_CALL) }) : t('review.find.allSearched')
  }
  const text = lead()

  return (
    <RunPlace
      name={t('review.find.title')}
      words={{
        starting: t('review.find.starting'),
        progress: (so) => t('review.find.progress', so),
        first: t('review.find.first'),
      }}
      run={run}
      onStop={findRun.stop}
      outcome={run.end && !off ? outcomeText(t, run) : null}
      problem={isBlocker(run.end)}
    >
      {text ? (
        <p id={leadId} className={off ? 'rev-off' : 'run-lead'}>
          {text}
        </p>
      ) : null}
      {none ? null : (
        <Button
          variant={never > 0 ? 'primary' : 'outline'}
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
function outcomeText(t: Translate, run: RunState<FoundProducts>): string {
  const { end, done, failed, remaining } = run
  const suggested = run.answers.reduce((sum, answer) => sum + answer.with_suggestions, 0)
  const came = done > 0 ? [t('review.find.searched', done), t('review.find.suggested', suggested)] : []
  const unread = failed.length > 0 && listsRemaining(run) ? [t('review.find.unread', failed.length)] : []
  if (end === 'ai_failed' && listsRemaining(run)) return [t('review.find.end.ai_failed_few', remaining ?? 0), ...came].join(' ')
  if (end === 'finished') return [...(run.answers.length > 0 && done + failed.length === 0 ? [t('review.find.nothing')] : came), ...unread].join(' ')
  // At the end there is nothing more to stop for.
  if (end === 'unreadable' && done > 0 && !remaining) return [...came, ...unread].join(' ')
  // One bad page is no sign that the site has changed.
  const why = end === 'unreadable' && done > 0 ? 'unreadable_some' : end
  const left = remaining ? [t('review.find.remaining', remaining)] : []
  return [t(`review.find.end.${why}`), ...came, ...unread, ...left].join(' ')
}
