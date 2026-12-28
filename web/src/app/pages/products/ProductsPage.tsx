import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { api } from '../../../api/client'
import type { ProductReview } from '../../../api/types'
import { useLoad } from '../../hooks/useLoad'
import { useStoreConfigured } from '../../hooks/useStoreConfigured'
import { useT } from '../../i18n/i18n'
import { toast } from '../../shell/toast'
import { Button } from '../../ui/button/Button'
import { LoadState } from '../../ui/loadState/LoadState'
import * as answers from '../../stores/reviewAnswers'
import type { Answer, Writing } from '../../stores/reviewAnswers'
import { answerText } from './answerText'
import { countsNow, isInTrouble, merged, NOTHING, withResult, type Group, type ReviewRow, type ReviewState, type Section } from './reviewRows'
import { Row } from './Row'
import { goTo, isOutOfSight } from './rowFocus'
import './review.css'

/** How many unanswered ingredients of a section are drawn at a time. */
const BATCH = 20

/** The Products page: the suggestions from the store, reviewed one
 * ingredient at a time. */
export function ProductsPage() {
  const t = useT()
  const page = useLoad(async (signal): Promise<{ data?: Loaded }> => {
    const at = answers.mark()
    const { data } = await api.GET('/api/products/review', { signal })
    return { data: data && { review: data, at } }
  })
  return (
    <article className="rev">
      <div className="cover rev-cover">
        <h1 className="cover-title display rev-title">
          <em>{t('shell.pages.products.title')}</em>
        </h1>
        <p className="standfirst">{t('review.intro')}</p>
        {/* ticket 15: Find products */}
        {/* ticket 16: Refresh prices */}
      </div>
      {page.data ? <Review loaded={page.data} /> : <LoadState of={page} message={t('review.loadFailed')} />}
    </article>
  )
}

/** The server's list, asked for `at` a mark: answers since then may not be in it. */
interface Loaded {
  review: ProductReview
  at: number
}

const opened = (state: ReviewState, { review, at }: Loaded) => answers.since(at).reduce(withResult, merged(state, review))

/** The list. When `page` is loaded again it is merged into what is there. */
function Review({ loaded }: { loaded: Loaded }) {
  const t = useT()
  const storeOff = useStoreConfigured() === false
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
      {storeOff ? <p className="rev-off">{t('review.off')}</p> : null}
      {toReview.length > 0 ? (
        <RowList {...shared} rows={toReview} title={t('review.toReview')} end={t('review.allDone')} />
      ) : (
        <div className="empty-state">
          <p>{t('review.emptyTitle')}</p>
          <p className="empty-state-hint">
            {t(`review.${emptyHint(counts)}`)}
          </p>
        </div>
      )}
      <RowList {...shared} rows={of('without_match')} title={t('review.withoutMatch')} />
      <RowList {...shared} rows={of('no_product')} title={t('review.noProduct')} lead={t('review.noProductLead')} />
    </>
  )
}

function emptyHint({ without_match, never_searched, done }: ProductReview['counts']) {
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
