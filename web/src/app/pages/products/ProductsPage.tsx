import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from 'react'
import { api } from '../../../api/client'
import type { ProductReview } from '../../../api/types'
import { useLoad } from '../../hooks/useLoad'
import { useT } from '../../i18n/i18n'
import { toast } from '../../shell/toast'
import { Button } from '../../ui/button/Button'
import { LoadState } from '../../ui/loadState/LoadState'
import * as answers from '../../stores/reviewAnswers'
import { answered, findRun } from '../../stores/productRun'
import type { Answer, Food, Writing } from '../../stores/reviewAnswers'
import { ingredientsList } from '../../stores/sharedLists'
import { answerText } from './answerText'
import { FindProducts } from './FindProducts'
import { countsNow, isInTrouble, merged, NOTHING, withResult, type Group, type ReviewRow, type ReviewState, type Section } from './reviewRows'
import { Row } from './Row'
import { goTo, isOutOfSight } from './rowFocus'
import { isLeft, listsRemaining } from './runEnd'
import { Steady } from './Steady'
import './review.css'

/** How many unanswered ingredients of a section are drawn at a time. */
const BATCH = 20

/** The Products page: the suggestions from the store, reviewed one
 * ingredient at a time, while a run finds more of them. */
export function ProductsPage() {
  const t = useT()
  const page = useLoad(load)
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

  return (
    <Steady>
      <div className="cover rev-cover">
        <h1 className="cover-title display rev-title">
          <em>{t('shell.pages.products.title')}</em>
        </h1>
        <p className="standfirst">{t('review.intro')}</p>
        {page.data || running ? <FindProducts counts={page.data?.review.counts ?? NOTHING.counts} off={off} /> : null}
        {/* ticket 16: Refresh prices */}
      </div>
      {page.data && page.failed ? <LoadState of={page} message={t('review.reloadFailed')} /> : null}
      {page.data ? <Review loaded={page.data} storeOff={off === 'store'} finding={running ? 'now' : off ? 'off' : 'ready'} /> : <LoadState of={page} message={t('review.loadFailed')} />}
    </Steady>
  )
}

/** The server's list, asked for `at` a mark: answers since then may not be in
 * it. `notSearched`: those the last run couldn't get, which it only counts. */
interface Loaded {
  review: ProductReview
  notSearched: readonly Food[]
  at: number
}

async function load(signal: AbortSignal): Promise<{ data?: Loaded }> {
  const at = answers.mark()
  const { data: review } = await api.GET('/api/products/review', { signal })
  const run = findRun.getSnapshot()
  if (!review || !listsRemaining(run)) return { data: review && { review, notSearched: [], at } }
  const { data: foods } = await ingredientsList.loadCall()
  const listed = new Set([review.to_review, review.without_match, review.no_product].flat().map((food) => food.id))
  const notSearched = foods?.filter((food) => food.review_group === 'never_searched' && !listed.has(food.id) && isLeft(run, food))
  return { data: notSearched && { review, notSearched, at } }
}

const opened = (state: ReviewState, { review, notSearched, at }: Loaded) =>
  answers.since(at).reduce(withResult, merged(state, review, notSearched))

/** The list. When `page` is loaded again it is merged into what is there. */
function Review({
  loaded,
  storeOff,
  finding,
}: {
  loaded: Loaded
  storeOff: boolean
  /** Whether products are being searched for, can be, or can't. */
  finding: 'now' | 'ready' | 'off'
}) {
  const t = useT()
  const [shown, setShown] = useState(() => ({ loaded, state: opened(NOTHING, loaded), writing: answers.getSnapshot().writing }))
  if (shown.loaded !== loaded) setShown({ ...shown, loaded, state: opened(shown.state, loaded) })
  const { state, writing } = shown
  const { rows } = state
  const [said, setSaid] = useState<{ name: string; answer: string } | null>(null)
  const counts = useMemo(() => countsNow(state), [state])

  const answered = useRef(new Set<number>())
  // A layout effect, so that no answer comes between the drawing and this.
  useLayoutEffect(
    () =>
      answers.attend((result) => {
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
      }),
    [t],
  )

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

  const of = (section: Section) => rows.filter((row) => row.section === section)
  const shared = { storeOff, writing }
  const toReview = of('to_review')

  return (
    <>
      <Counts counts={counts} />
      <p className="visually-hidden" role="status">
        {said ? t('review.said', { ...said, left: t('review.count.to_review', counts.to_review) }) : ''}
      </p>
      {toReview.length > 0 ? (
        <RowList {...shared} rows={toReview} title={t('review.toReview')} end={t('review.allDone')} />
      ) : (
        <div className="empty-state">
          <p>{t('review.emptyTitle')}</p>
          <p className="empty-state-hint">
            {t(`review.${emptyHint(counts, finding)}`)}
          </p>
        </div>
      )}
      <RowList {...shared} rows={of('not_searched')} title={t('review.notSearched')} lead={t('review.notSearchedLead')} />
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
