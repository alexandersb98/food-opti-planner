import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from 'react'
import { api } from '../../../api/client'
import type { ProductReview } from '../../../api/types'
import { useLoad } from '../../hooks/useLoad'
import { useT } from '../../i18n/i18n'
import { toast } from '../../shell/toast'
import { Button } from '../../ui/button/Button'
import { LoadState } from '../../ui/loadState/LoadState'
import * as answers from '../../stores/reviewAnswers'
import { refreshRun } from '../../stores/productRefresh'
import { answered, findRun, type RunAnswer, type RunState } from '../../stores/productRun'
import type { Answer, Food, Writing } from '../../stores/reviewAnswers'
import { answerText } from './answerText'
import { FindProducts } from './FindProducts'
import { MathemFills } from './MathemFills'
import { countsNow, isInTrouble, isUnsearched, merged, NOTHING, withResult, type Group, type ReviewRow, type ReviewState, type Section } from './reviewRows'
import { RefreshPrices } from './RefreshPrices'
import { Row } from './Row'
import { goTo, isOutOfSight } from './rowFocus'
import { isLeft, listsRemaining } from './runEnd'
import { SoldOut } from './SoldOut'
import { Steady } from './Steady'
import { useAccepted } from './useAccepted'
import './review.css'

/** How many unanswered ingredients of a section are drawn at a time. */
const BATCH = 20
/** ms between two looks at the server because the user came back to the page. */
const LOOK_AGAIN = 5000

/** The Products page: the suggestions from the store, reviewed one
 * ingredient at a time, while a run finds more of them. */
export function ProductsPage() {
  const t = useT()
  const hasUnsearched = useRef(false)
  const page = useLoad((signal) => load(signal, hasUnsearched.current))
  const run = useSyncExternalStore(findRun.subscribe, findRun.getSnapshot)
  const { reload } = page

  // After each answer of a run, what it stored is merged into the list.
  const heard = useSyncExternalStore(answered.subscribe, answered.getSnapshot)
  const read = useRef(heard)
  useEffect(() => {
    if (read.current === heard) return
    read.current = heard
    reload()
  }, [heard, reload])

  // Until this answers, and if it can't be read, nobody has said that
  // anything is off: a run or a search then says what is wrong itself.
  const health = useLoad((signal) => api.GET('/api/health', { signal })).data
  const off = health?.store_configured === false ? 'store' : health?.ai_configured === false ? 'ai' : null
  const running = run.phase !== 'idle'

  // What the last call or another tab's run found may be stored only later:
  // the user is likely to come back to see.
  const { unsure: isRefreshUnsure } = useSyncExternalStore(refreshRun.subscribe, refreshRun.getSnapshot)
  const review = useReview(page.data)
  const counts = page.data ? review.counts : null
  const accepted = useAccepted(page.data ? { accepted: page.data.review.accepted, at: page.data.at } : null)
  // Those to replace count as to review, whether they were searched for or not.
  const never = counts && counts.never_searched + review.rows.filter((row) => row.group === 'to_review' && isUnsearched(row)).length
  const looksAgain = isRefreshUnsure || (run.unsure && never !== 0)
  useEffect(() => {
    if (!looksAgain) return
    let last = -Infinity
    const look = () => {
      if (document.visibilityState !== 'visible' || Date.now() - last < LOOK_AGAIN) return
      last = Date.now()
      reload()
    }
    document.addEventListener('visibilitychange', look)
    window.addEventListener('focus', look)
    return () => {
      document.removeEventListener('visibilitychange', look)
      window.removeEventListener('focus', look)
    }
  }, [looksAgain, reload])

  const { rows } = review
  const idsIn = (section: Section) => rows.filter((row) => row.section === section).map((row) => row.id)
  // One replaced by a product that is sold out is told of where it was.
  const soldOut = (page.data?.review.sold_out ?? []).filter((food) => !rows.some((row) => row.id === food.id))
  useEffect(() => {
    hasUnsearched.current = rows.some(isUnsearched)
  }, [rows])
  const unsearched = rows.filter((row) => row.section === 'left_over' && row.group === 'never_searched').length
  // Until the list read after the end is there, or can't be had.
  const isListed = page.data?.run === run
  const left = !listsRemaining(run) ? 0 : isListed ? unsearched : page.failed ? 0 : null

  return (
    <Steady>
      <div className="cover rev-cover">
        <h1 className="cover-title display rev-title">
          <em>{t('shell.pages.products.title')}</em>
        </h1>
        <p className="standfirst">{t('review.intro')}</p>
        <MathemFills list={page.data} />
        {counts || running ? <FindProducts counts={counts} never={never} left={left} off={off} /> : null}
        <RefreshPrices
          accepted={accepted}
          toReplace={idsIn('to_replace')}
          toReview={idsIn('to_review')}
          off={off === 'store'}
        />
      </div>
      {counts && page.failed ? <LoadState of={page} message={t('review.reloadFailed')} /> : null}
      {counts ? (
        <Review
          review={review}
          storeOff={off === 'store'}
          finding={running ? 'now' : off ? 'off' : 'ready'}
          unsearched={unsearched}
          isLast={listsRemaining(run)}
          hasEnded={run.end !== null}
          soldOut={soldOut}
        />
      ) : (
        <LoadState of={page} message={t('review.loadFailed')} />
      )}
    </Steady>
  )
}

/** The server's list, asked for `at` a mark: answers since then may not be in
 * it. `leftOver`: those the `run` couldn't get, which it only counts. */
interface Loaded {
  review: ProductReview
  leftOver: readonly Food[]
  /** All ingredients, if they were read. */
  foods?: readonly Food[]
  run: RunState<RunAnswer>
  at: number
}

/** `hasUnsearched`: whether the page lists any never searched for, of which
 * the review doesn't say what became. */
async function load(signal: AbortSignal, hasUnsearched: boolean): Promise<{ data?: Loaded }> {
  const at = answers.mark()
  const run = findRun.getSnapshot()
  const { data: review } = await api.GET('/api/products/review', { signal })
  if (!review) return {}
  const isNeeded = listsRemaining(run)
  if (!isNeeded && !hasUnsearched) return { data: { review, leftOver: [], run, at } }
  // Not the list the app keeps, which may be from before another tab's change.
  const { data: foods } = await api.GET('/api/ingredients', { signal })
  if (!foods) return { data: isNeeded ? undefined : { review, leftOver: [], run, at } }
  const listed = new Set([review.to_review, review.to_replace, review.without_match, review.no_product].flat().map((food) => food.id))
  const leftOver = foods.filter((food) => food.review_group === 'never_searched' && !listed.has(food.id) && isLeft(run, food))
  return { data: { review, leftOver, foods, run, at } }
}

const opened = (state: ReviewState, { review, leftOver, foods, at }: Loaded) =>
  answers.since(at).reduce(withResult, merged(state, review, leftOver, foods))

interface Reviewed {
  rows: readonly ReviewRow[]
  counts: ProductReview['counts']
  writing: ReadonlyMap<number, Writing>
  /** The last answer, for those who listen. */
  said: { name: string; answer: string } | null
}

/** The list with the user's answers in it. One that is loaded again is merged
 * into what is there. */
function useReview(loaded: Loaded | undefined): Reviewed {
  const t = useT()
  const [shown, setShown] = useState(() => ({
    loaded,
    state: loaded ? opened(NOTHING, loaded) : NOTHING,
    writing: answers.getSnapshot().writing,
  }))
  if (loaded && shown.loaded !== loaded) setShown({ loaded, state: opened(shown.state, loaded), writing: answers.getSnapshot().writing })
  const { state, writing } = shown
  const { rows } = state
  const [said, setSaid] = useState<Reviewed['said']>(null)
  const counts = useMemo(() => countsNow(state), [state])

  const isOpen = loaded !== undefined
  const answered = useRef(new Set<number>())
  // A layout effect, so that no answer comes between the drawing and this.
  useLayoutEffect(() => {
    if (!isOpen) return
    return answers.attend((result) => {
      // In one go, so that a row is never drawn between its answer being
      // on its way and being there.
      setShown((last) => ({ ...last, writing: answers.getSnapshot().writing, state: result ? withResult(last.state, result) : last.state }))
      if (!result) return
      if (result.write) answered.current.add(result.id)
      const { write, outcome, unsure, now, deleted } = result
      if (deleted && write) setSaid({ name: write.food.name, answer: t('review.answered.deleted') })
      else if (write?.meant && now && outcome === null && !unsure) {
        setSaid({ name: write.food.name, answer: answerText(t, write.meant, write.food, now) })
      }
    })
  }, [t, isOpen])

  // Trouble is told on its row; if that is out of sight, in a toast as well,
  // together with any other that is.
  useEffect(() => {
    const isNews = rows.some((row) => answered.current.has(row.id) && isInTrouble(row) && isOutOfSight(row.id))
    answered.current.clear()
    if (!isNews) return
    const hidden = rows.filter((row) => isInTrouble(row) && !writing.has(row.id) && isOutOfSight(row.id))
    const failed = hidden.filter((row) => row.message !== 'added')
    const told = failed.length > 0 ? failed : hidden
    const key = failed.length === 0 ? 'hiddenAdded' : failed.some((row) => row.answer?.kind === 'unsure') ? 'hiddenUnsure' : 'hidden'
    const { id, food } = told[0]!
    toast(t(`review.failure.${key}`, { name: food.name, n: told.length }, told.length), { label: t('review.failure.show'), run: () => goTo(id) })
  }, [rows, writing, t])

  return { rows, counts, writing, said }
}

function Review({
  review: { rows, counts, writing, said },
  storeOff,
  finding,
  unsearched,
  isLast,
  hasEnded,
  soldOut,
}: {
  review: Reviewed
  storeOff: boolean
  /** Whether products are being searched for, can be, or can't. */
  finding: 'now' | 'ready' | 'off'
  /** How many of those left over still are to be searched for. */
  unsearched: number
  /** Whether it is the last run that left them. */
  isLast: boolean
  /** Whether the end of a run is told above, with what to do next. */
  hasEnded: boolean
  soldOut: readonly Food[]
}) {
  const t = useT()
  const of = (section: Section) => rows.filter((row) => row.section === section)
  const shared = { storeOff, writing }
  const toReview = of('to_review')
  const leftOver = of('left_over')
  // Found after they were put in another section, where they stay.
  const further = rows.filter((row) => row.section !== 'to_review' && row.group === 'to_review').length

  function leftOverLead() {
    const parts = [t('review.leftOver.lead', leftOver.length)]
    if (leftOver.every((row) => row.answer?.kind === 'deleted')) parts.push(t('review.leftOver.gone', leftOver.length))
    else if (unsearched === 0) parts.push(t('review.leftOver.none', leftOver.length))
    else {
      if (unsearched < leftOver.length) parts.push(t('review.leftOver.some', unsearched))
      if (finding === 'now') parts.push(t('review.leftOver.now'))
      else if (isLast) parts.push(t('review.leftOver.one', unsearched))
    }
    return parts.join(' ')
  }

  const toReplace = of('to_replace')
  function toReplaceLead() {
    if (!toReplace.some(isUnsearched)) return undefined
    if (finding === 'now') return t('review.toReplace.now')
    return storeOff ? undefined : t(`review.toReplace.${finding}`)
  }

  function hint() {
    if (isLast && unsearched > 0) return 'emptyLeft'
    // Not another piece of advice beside the one the end gives.
    return emptyHint(counts, finding === 'ready' && hasEnded && counts.never_searched > 0 ? 'now' : finding)
  }

  return (
    <>
      <Counts counts={counts} />
      <p className="visually-hidden" role="status">
        {said ? t('review.said', { ...said, left: t('review.count.to_review', counts.to_review) }) : ''}
      </p>
      {toReview.length > 0 ? (
        <RowList {...shared} rows={toReview} title={t('review.toReview')} end={further > 0 ? t('review.further', further) : t('review.allDone')} />
      ) : (
        <div className="empty-state">
          {further > 0 ? (
            <p>{t('review.further', further)}</p>
          ) : (
            <>
              <p>{t('review.emptyTitle')}</p>
              <p className="empty-state-hint">{t(`review.${hint()}`)}</p>
            </>
          )}
        </div>
      )}
      <RowList {...shared} rows={toReplace} title={t('review.toReplace.title')} lead={toReplaceLead()} />
      <SoldOut foods={soldOut} />
      <RowList {...shared} rows={leftOver} title={t('review.leftOver.title')} lead={leftOverLead()} />
      <RowList {...shared} rows={of('without_match')} title={t('review.withoutMatch')} />
      <RowList {...shared} rows={of('no_product')} title={t('review.noProduct')} lead={t('review.noProductLead')} />
    </>
  )
}

function emptyHint({ without_match, never_searched, done }: ProductReview['counts'], finding: 'now' | 'ready' | 'off') {
  if (finding === 'now') return 'emptyNow'
  if (without_match + never_searched + done === 0) return 'emptyNone'
  if (finding === 'off' && never_searched > 0) return 'emptyOff'
  if (without_match + done === 0) return 'emptyNever'
  if (never_searched > 0) return 'emptySome'
  return without_match > 0 ? 'emptyRest' : 'emptyDone'
}

function Counts({ counts }: { counts: ProductReview['counts'] }) {
  const t = useT()
  const always: readonly Group[] = ['to_review', 'done']
  const shown = (['to_review', 'without_match', 'never_searched', 'done'] as const).filter((group) => counts[group] > 0 || always.includes(group))
  return (
    <ul className="rev-counts">
      {shown.map((group) => (
        <li key={group}>{t(`review.count.${group}`, counts[group])}</li>
      ))}
    </ul>
  )
}

/** The ingredients of one section. Only the first unanswered ones are drawn,
 * and one more for each answer, so that a long list is quick and what comes
 * after it can be reached. What is drawn stays, also when an answer fails, and
 * one that is being answered or in trouble always is. */
function RowList({
  rows,
  title,
  lead,
  end,
  storeOff,
  writing,
}: {
  rows: readonly ReviewRow[]
  title: string
  lead?: string
  /** What stands after the last one once all are answered. */
  end?: string
  storeOff: boolean
  writing: ReadonlyMap<number, Writing>
}) {
  const t = useT()
  const [unanswered, setUnanswered] = useState(BATCH)
  const [drawn, setDrawn] = useState(0)
  const headId = useId()
  // Where the focus goes when nothing in the section is left to answer.
  const endRef = useRef<HTMLParagraphElement>(null)
  const headRef = useRef<HTMLHeadingElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const fallback = useCallback(() => endRef.current ?? headRef.current, [])
  if (rows.length === 0) return null

  const isOpen = ({ id, answer }: ReviewRow) => (answer === null && !writing.has(id)) || (answer !== null && isMark(answer))
  const answered = rows.length - rows.filter(isOpen).length
  const wanted = Math.max(unanswered + answered, ...rows.map((row, i) => (writing.has(row.id) || isInTrouble(row) ? i + 1 : 0)))
  if (wanted > drawn) setDrawn(wanted)
  const shown = rows.slice(0, Math.max(wanted, drawn))
  const more = Math.min(BATCH, rows.length - shown.length)

  return (
    <section className="rev-section" aria-labelledby={headId}>
      <h2 ref={headRef} id={headId} className="rev-section-title" tabIndex={-1}>
        {title}
      </h2>
      {lead ? <p className="rev-lead">{lead}</p> : null}
      <ul ref={listRef} className="rev-list">
        {shown.map((row) => (
          <Row key={row.id} row={row} writing={writing.get(row.id)} storeOff={storeOff} fallback={fallback} />
        ))}
      </ul>
      {more > 0 ? (
        <Button
          block
          onClick={() => {
            setUnanswered(shown.length + BATCH - answered)
            focusOnNew(listRef, shown.length)
          }}
        >
          {t('review.more', { n: more })}
        </Button>
      ) : null}
      {end && answered === rows.length && !rows.some((row) => row.answer?.kind === 'unsure') ? (
        <p ref={endRef} className="rev-end" tabIndex={-1}>
          {end}
        </p>
      ) : null}
    </section>
  )
}

const isMark = (answer: Answer) => answer.kind === 'noProduct' && answer.earlier === true

/** "Show more" may go: the focus continues at the first ingredient it added. */
function focusOnNew(list: RefObject<HTMLUListElement | null>, index: number) {
  requestAnimationFrame(() => list.current?.children[index]?.querySelector<HTMLElement>('input:checked, button')?.focus({ preventScroll: true }))
}
