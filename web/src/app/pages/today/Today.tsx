import { useEffect, useRef, useSyncExternalStore } from 'react'
import { Link } from 'react-router'
import { api } from '../../../api/client'
import type { PlanResultSummary } from '../../../api/types'
import { localDate, longDate } from '../../../dates'
import { loadAll } from '../../../load'
import { useLoad } from '../../hooks/useLoad'
import { useLocale, useT } from '../../i18n/i18n'
import { registryPage } from '../../shell/registry'
import * as solve from '../../stores/solve'
import { buttonClass } from '../../ui/button/Button'
import { LoadState } from '../../ui/loadState/LoadState'
import { StatusLine } from './StatusLine'
import { TodayMeals } from './TodayMeals'
import './today.css'

const isSolving = () => solve.getSnapshot().running

/** The saved plan that starts first after `date`, if any. */
function nextPlan(saved: PlanResultSummary[], date: string): PlanResultSummary | undefined {
  return saved
    .filter((plan) => plan.start_date > date)
    .sort((a, b) => a.start_date.localeCompare(b.start_date))[0]
}

/**
 * Today, the start page: what to eat today, from the plan used for today,
 * and the way to plan a new week. Without a plan for today, only the
 * invitation, and when a saved plan starts later, which one. It loads
 * nothing of the setup: planning has pages of its own.
 */
export function Today() {
  const t = useT()
  const { locale } = useLocale()
  const solving = useSyncExternalStore(solve.subscribe, isSolving)
  const page = useLoad((signal) =>
    loadAll({
      results: api.GET('/api/plan-results', { signal }),
      today: api.GET('/api/plan-results/today', { params: { query: { date: localDate() } }, signal }),
    }),
  )

  // A solve that ends while this page is open may have made a plan.
  const { reload } = page
  const wasSolving = useRef(solving)
  useEffect(() => {
    if (wasSolving.current && !solving) reload()
    wasSolving.current = solving
  }, [solving, reload])

  const today = page.data?.today
  const date = today?.date ?? localDate()
  const next = page.data && !today ? nextPlan(page.data.results.saved, date) : undefined

  return (
    <article className="today">
      <div className="cover today-cover">
        <p className="kicker">{longDate(date, locale.code)}</p>
        <h1 className="cover-title display">
          <em>{t('today.title')}</em>
        </h1>
      </div>
      {page.data ? (
        <>
          <StatusLine solving={solving} unsaved={page.data.results.unsaved} />
          {today ? <TodayMeals today={today} /> : <p className="today-empty">{t('today.empty')}</p>}
          {next ? (
            <p className="today-next">
              {t('today.next', { date: longDate(next.start_date, locale.code) })}{' '}
              <Link className={buttonClass({ variant: 'text-plain' })} to={`/plans/${next.id}`}>
                {t('today.openNext')}
              </Link>
            </p>
          ) : null}
          <div className="today-actions">
            {today ? (
              <Link className={buttonClass({ variant: 'text' })} to={`/plans/${today.id}?day=${today.day}`}>
                <span>
                  {t('today.week')} <span aria-hidden="true">→</span>
                </span>
              </Link>
            ) : null}
            <Link className="today-plan" to={registryPage('plan').path}>
              <span className="today-plan-card">{t('today.plan')}</span>
            </Link>
          </div>
        </>
      ) : (
        <LoadState of={page} message={t('today.loadFailed')} />
      )}
    </article>
  )
}
