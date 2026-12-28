import { useId, useSyncExternalStore } from 'react'
import type { ProductReview, ProductsRefreshed } from '../../../api/types'
import { shortDay } from '../../../dates'
import type { Translate } from '../../../translator'
import { useLocale, useT } from '../../i18n/i18n'
import { refreshPrices, refreshRun } from '../../stores/productRefresh'
import type { RunState } from '../../stores/productRun'
import { Button } from '../../ui/button/Button'
import { isBlocker } from './runEnd'
import { RunPlace } from './RunProgress'

/** Refresh prices: reads the pages of all accepted products again, while the
 * one on opening the app takes only those over 7 days old. */
export function RefreshPrices({
  accepted,
  isListed,
  off,
}: {
  /** Null until it is known. */
  accepted: ProductReview['accepted'] | null
  /** Whether the page lists ingredients whose product is no longer sold. */
  isListed: boolean
  off: boolean
}) {
  const t = useT()
  const { locale } = useLocale()
  const run = useSyncExternalStore(refreshRun.subscribe, refreshRun.getSnapshot)
  const leadId = useId()
  if (run.phase === 'idle' && !run.end && !accepted?.products) return null

  function lead() {
    if (off) return t('review.refresh.off')
    if (!accepted?.products) return null
    const { products, oldest } = accepted
    const age = oldest ? t('review.refresh.oldest', { date: shortDay(oldest, locale.code) }) : t('review.refresh.unread')
    if (run.end) return age // how it ended says the rest
    // A second for each, as the store is asked no faster.
    return `${age} ${t('review.refresh.lead', { time: t('review.find.time', Math.ceil(products / 60)) }, products)}`
  }
  const text = lead()

  return (
    <RunPlace
      name={t('review.refresh.title')}
      words={{
        starting: t('review.refresh.starting'),
        progress: (so) => t('review.refresh.progress', so),
        first: t('review.refresh.first'),
        slow: t('review.refresh.slow'),
        leave: t('review.refresh.leave'),
        stopping: t('review.refresh.stopping'),
      }}
      run={run}
      onStop={refreshRun.stop}
      outcome={run.end && !off ? outcomeText(t, run, isListed) : null}
      problem={isBlocker(run.end) && !isDone(run)}
    >
      {text ? (
        <p id={leadId} className={off ? 'rev-off' : 'run-lead'}>
          {text}
        </p>
      ) : null}
      <Button disabled={off} aria-describedby={text ? leadId : undefined} onClick={() => void refreshPrices()}>
        {t('review.refresh.title')}
      </Button>
    </RunPlace>
  )
}

/** Whether nothing was left to read: then a last page that can't be read
 * stopped nothing. */
const isDone = ({ end, done, remaining }: RunState<ProductsRefreshed>) => end === 'finished' || (end === 'unreadable' && done > 0 && !remaining)

/** How a run ended, worded from all of its answers. */
function outcomeText(t: Translate, run: RunState<ProductsRefreshed>, isListed: boolean): string {
  const { end, done, failed, remaining, unsure } = run
  // Of a run in which some pages were read this isn't true.
  if (end === 'unreadable' && done === 0) return t('review.refresh.end.unreadable')
  const removed = run.answers.reduce((sum, answer) => sum + answer.removed, 0)
  const updated = done - removed
  const came = [
    ...(updated > 0 ? [t('review.refresh.updated', updated)] : []),
    ...(removed > 0 ? [t('review.refresh.removed', removed)] : []),
  ]
  const closing = [
    ...(came.length > 0 ? [`${came.join(', ')}.`] : []),
    ...(removed > 0 && isListed ? [t('review.refresh.listed')] : []),
    ...(failed.length > 0 ? [t('review.refresh.unread_pages', failed.length)] : []),
  ]
  if (isDone(run)) return closing.length > 0 ? closing.join(' ') : t('review.refresh.nothing')
  // What was read by the last call, or another's, isn't known when unsure.
  const remain = !unsure && remaining ? [t('review.refresh.remaining', remaining)] : []
  return [t(`review.refresh.end.${end === 'unreadable' ? 'unreadable_some' : end!}`), ...closing, ...remain].join(' ')
}
