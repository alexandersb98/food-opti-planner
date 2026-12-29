import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Link, Outlet, useLocation } from 'react-router'
import type { Attribute, Plan, Tag, TagFilter } from '../../../api/types'
import { comingStart, localDate } from '../../../dates'
import { loadAll } from '../../../load'
import { useLoad } from '../../hooks/useLoad'
import { useRecipeCount, type RecipeCountReader } from '../../hooks/useRecipeCount'
import { useT } from '../../i18n/i18n'
import { planStepIndex, planSteps, type PlanStepKey } from '../../shell/planSteps'
import * as planSetup from '../../stores/planSetup'
import * as solve from '../../stores/solve'
import { attributesList, tagsList } from '../../stores/sharedLists'
import { Button, buttonClass } from '../../ui/button/Button'
import { LoadState } from '../../ui/loadState/LoadState'
import { Compose } from './Compose'
import { Composing, useCompose } from './Composing'
import { mealsToPlan } from './Standfirst'
import { Unpriced } from './Unpriced'
import './brief.css'
import './plan-steps.css'

/** What the flow gives each step (through the outlet's context). */
export interface PlanStepContext {
  plan: Plan
  attributes: Attribute[]
  tags: Tag[]
  /** How many recipes the filters leave, as the server counts it: asked
   * when the setup loads, and by the filters sheet when Done saves. */
  recipes: RecipeCountReader
  /** Tells that a change made on a step could not be saved after the step
   * was left. */
  onLost: (step: PlanStepKey) => void
}

/** The id of the page's title, the step's question. */
const TITLE_ID = 'plan-step-title'

/** Loads the setup into the plan-setup store, answering as a load call:
 * no data when it failed. Once loaded, asks the usable count for its
 * filters and moves a passed start date (neither waited for: the count
 * shows when it comes, the date at once, and `onStartStays` tells when it
 * could not be saved). */
async function loadSetup(askCount: (filters: TagFilter[]) => Promise<void>, onStartStays: (start: string) => void): Promise<{ data?: true }> {
  await planSetup.load()
  const { plan, failed } = planSetup.getSnapshot()
  if (!plan || failed) return {}
  void askCount(plan.tag_filters)
  void moveStart().then((stays) => {
    if (stays) onStartStays(stays)
  })
  return { data: true }
}

/** Moves a start date that has passed to the next one with the same weekday
 * and saves it, like any change of the setup. Not under a running solve,
 * which has read the setup already. Answers the date that stays when it
 * could not be saved. */
async function moveStart(): Promise<string | null> {
  const { plan } = planSetup.getSnapshot()
  if (!plan || isSolving()) return null
  const start_date = comingStart(plan.start_date, localDate())
  if (start_date === plan.start_date) return null
  const saved = await planSetup.change((latest) => ({ ...latest, start_date }))
  return saved.plan ? null : plan.start_date
}

const isSolving = () => solve.getSnapshot().running

/**
 * Planning the week, one setting a page: the frame around the steps. It
 * loads the data once for all of them and holds the row of step names, the
 * step's title, Back and Next, and composing, which every step offers:
 * "Compose now", or on the review "Compose the week". The setup lives in
 * the plan-setup store, so every step saves in place.
 */
export function PlanSteps() {
  const t = useT()
  const { pathname, key } = useLocation()
  const recipes = useRecipeCount()
  // a passed start date that could not be moved
  const [startStays, setStartStays] = useState<string | null>(null)
  const page = useLoad(() =>
    loadAll({
      plan: loadSetup(recipes.ask, setStartStays),
      attributes: attributesList.loadCall(),
      tags: tagsList.loadCall(),
    }),
  )
  const setup = useSyncExternalStore(planSetup.subscribe, planSetup.getSnapshot)
  const solving = useSyncExternalStore(solve.subscribe, isSolving)
  const compose = useCompose()

  // Another step: its title gets focus, so a screen reader reads where the
  // owner is now. Not when the flow opens, which is a page turn like others.
  const titleRef = useRef<HTMLHeadingElement>(null)
  const shown = useRef(pathname)
  useEffect(() => {
    if (shown.current === pathname) return
    shown.current = pathname
    titleRef.current?.focus({ preventScroll: true })
  }, [pathname])

  // The step whose change was lost, told on the page open when it was (by
  // history entry) and gone with the next.
  const [lost, setLost] = useState<{ step: PlanStepKey; on: string } | null>(null)
  const entry = useRef(key)
  useEffect(() => {
    entry.current = key
  }, [key])
  const onLost = useCallback((step: PlanStepKey) => setLost({ step, on: entry.current }), [])

  const index = planStepIndex(pathname)
  const step = planSteps[index]
  // between `/plan` and its redirect there is no step to show
  if (!step) return null
  const previous = planSteps[index - 1]
  const next = planSteps[index + 1]
  const plan = page.data ? setup.plan : null
  const disabled = !plan || solving

  return (
    <article className="brief plan-flow" aria-labelledby={TITLE_ID}>
      <nav className="plan-steps" aria-label={t('brief.steps.label')}>
        <ol>
          {planSteps.map(({ key, path, name }) => (
            <li key={key}>
              <Link to={path} aria-current={key === step.key ? 'step' : undefined}>
                {t(name)}
              </Link>
            </li>
          ))}
        </ol>
      </nav>
      <h1 ref={titleRef} className="plan-step-title display" id={TITLE_ID} tabIndex={-1}>
        {t(step.title)}
      </h1>
      <Composing />
      {startStays && plan?.start_date === startStays ? (
        <p className="plan-save-error" role="alert">
          {t('common.saveFailed')}
        </p>
      ) : null}
      {lost?.on === key ? (
        <p className="plan-save-error" role="alert">
          {t('brief.steps.lost', { step: t(planSteps.find((other) => other.key === lost.step)!.name) })}
        </p>
      ) : null}

      {plan && page.data ? (
        <Outlet context={{ plan, attributes: page.data.attributes, tags: page.data.tags, recipes, onLost } satisfies PlanStepContext} />
      ) : (
        <LoadState of={page} message={t('brief.loadFailed')} />
      )}

      <div className="plan-step-foot">
        {next ? (
          <Link className={buttonClass({ variant: 'primary' }, 'plan-step-next')} to={next.path}>
            {t('brief.steps.next', { step: t(next.name) })}
          </Link>
        ) : (
          <Compose meals={plan ? mealsToPlan(plan) : null} disabled={disabled} onCompose={() => void compose()} />
        )}
        {previous ? (
          <Link className={buttonClass({ variant: 'text-plain' }, 'plan-step-back')} to={previous.path}>
            {t('brief.steps.back')}
          </Link>
        ) : null}
        {next ? (
          <Button variant="text" className="plan-step-compose" disabled={disabled} onClick={() => void compose()}>
            {t('brief.steps.composeNow')}
          </Button>
        ) : null}
      </div>
      {/* The review's note comes late, so it is last: it moves nothing the
          owner may be about to press. */}
      {plan && !next ? <Unpriced /> : null}
    </article>
  )
}
