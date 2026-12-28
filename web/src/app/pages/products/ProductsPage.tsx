import { useCallback, useId, useMemo, useRef, useState, type RefObject } from 'react'
import { api } from '../../../api/client'
import type { ProductReview } from '../../../api/types'
import { useLoad } from '../../hooks/useLoad'
import { useStoreConfigured } from '../../hooks/useStoreConfigured'
import { useT } from '../../i18n/i18n'
import { Button } from '../../ui/button/Button'
import { LoadState } from '../../ui/loadState/LoadState'
import { countsNow, reviewRows, type Answer, type Group, type ReviewRow, type Section } from './reviewRows'
import { Row, type ChangeRow } from './Row'
import './review.css'

/** How many unanswered ingredients of a section are drawn at a time. */
const BATCH = 20

/** The Products page: the suggestions from the store, reviewed one
 * ingredient at a time. */
export function ProductsPage() {
  const t = useT()
  const page = useLoad((signal) => api.GET('/api/products/review', { signal }))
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
      {page.data ? <Review review={page.data} /> : <LoadState of={page} message={t('review.loadFailed')} />}
    </article>
  )
}

function Review({ review }: { review: ProductReview }) {
  const t = useT()
  const storeOff = useStoreConfigured() === false
  const [rows, setRows] = useState(() => reviewRows(review))
  const [said, setSaid] = useState<{ name: string; answer: string } | null>(null)
  const counts = useMemo(() => countsNow(review.counts, rows), [review, rows])
  const change = useCallback<ChangeRow>(
    (id, fields) => setRows((all) => all.map((row) => (row.id === id ? { ...row, ...fields } : row))),
    [],
  )
  const say = useCallback((name: string, answer: string) => setSaid({ name, answer }), [])
  const of = (section: Section) => rows.filter((row) => row.section === section)
  const shared = { storeOff, change, say }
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
 * after it can be reached. */
function RowList({
  rows,
  title,
  lead,
  end,
  ...shared
}: {
  rows: readonly ReviewRow[]
  title: string
  lead?: string
  /** What stands after the last one once all are answered. */
  end?: string
  storeOff: boolean
  change: ChangeRow
  say: (name: string, answer: string) => void
}) {
  const t = useT()
  const [batches, setBatches] = useState(1)
  const headId = useId()
  // Where the focus goes when nothing in the section is left to answer.
  const endRef = useRef<HTMLParagraphElement>(null)
  const headRef = useRef<HTMLHeadingElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  if (rows.length === 0) return null

  const isOpen = ({ answer }: ReviewRow) => answer === null || isMark(answer)
  const answered = rows.length - rows.filter(isOpen).length
  const shown = rows.slice(0, batches * BATCH + answered)
  const more = Math.min(BATCH, rows.length - shown.length)

  return (
    <section className="rev-section" aria-labelledby={headId}>
      <h2 ref={headRef} id={headId} className="rev-section-title" tabIndex={-1}>
        {title}
      </h2>
      {lead ? <p className="rev-lead">{lead}</p> : null}
      <ul ref={listRef} className="rev-list">
        {shown.map((row) => (
          <Row key={row.id} row={row} fallback={end ? endRef : headRef} {...shared} />
        ))}
      </ul>
      {more > 0 ? (
        <Button
          block
          onClick={() => {
            setBatches(batches + 1)
            focusOnNew(listRef, shown.length)
          }}
        >
          {t('review.more', { n: more })}
        </Button>
      ) : null}
      {end && answered === rows.length ? (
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
