import { useEffect, useId, useRef, useState, type FormEvent, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import type { Ingredient } from '../../../api/types'
import { useT } from '../../i18n/i18n'
import { toast } from '../../shell/toast'
import { underWay } from '../../stores/productRun'
import { Button } from '../../ui/button/Button'
import { Field } from '../../ui/field/Field'
import { Sheet } from '../../ui/sheet/Sheet'
import {
  acceptCall,
  acceptStored,
  Accepting,
  AcceptQuestions,
  NO_QUESTIONS,
  useAcceptQuestions,
  WriteAlert,
  type AcceptAnswers,
  type Candidate,
  type ProductFood,
} from './AcceptProduct'
import { ProductFacts, ProductName } from './ProductFacts'
import { useProductWrite, type Outcome, type ProductHost, type WriteFailure } from './useProductWrite'
import { useStoreSearch } from './useStoreSearch'
import './products.css'

/** The server's limits: a phrase's length, and the hits it answers at most. */
const MAX_PHRASE = 100
const MAX_HITS = 20
/** ms before a search says that the store can be slow */
const SLOW = 5000

/**
 * Searches the store and accepts a product for one ingredient, on a screen of
 * its own:
 *
 *   <FindProductSheet open={open} ingredient={food} onClose={() => setOpen(false)}
 *     onChange={setIngredient} onReread={readItAnew} />
 *
 * What must be asked first (a conversion, whether to switch default) takes
 * the results' place. It closes itself (`onClose`) once a product is
 * accepted. The sheet can be left at any time: a search is then dropped, and
 * an accept on its way still reaches `onChange`.
 *
 * With `onSuggested` (Search again, on the Products page) AI ranks what is
 * found: its picks come first and replace the ingredient's suggestions, which
 * `onSuggested` gets. With `accepting` the page sends the accept itself, and
 * says what came of it once the sheet is left.
 */
export function FindProductSheet({
  open,
  onClose,
  finalFocus,
  ...body
}: { open: boolean; finalFocus?: RefObject<HTMLElement | null> } & FinderProps) {
  const t = useT()
  // A fresh search each time the sheet opens.
  const [opened, setOpened] = useState({ open, count: 0 })
  if (open !== opened.open) setOpened({ open, count: opened.count + (open ? 1 : 0) })
  const phraseRef = useRef<HTMLInputElement>(null)
  return createPortal(
    <Sheet open={open} onClose={onClose} title={t('products.search.title')} fullScreen initialFocus={phraseRef} finalFocus={finalFocus}>
      <Finder key={opened.count} phraseRef={phraseRef} onClose={onClose} {...body} />
    </Sheet>,
    document.body,
  )
}

type FinderProps = {
  ingredient: ProductFood
  onClose: () => void
  onSuggested?: (ingredient: Ingredient, asked: number) => void
  accepting?: {
    busy: boolean
    /** Gives what came of it, `unsure` when that can't be told, or undefined
     * when it was not sent. */
    send: (hit: Candidate, answers: AcceptAnswers) => Promise<Outcome | 'unsure' | undefined>
  }
} & ProductHost

function Finder({
  ingredient,
  onClose,
  onSuggested,
  accepting,
  phraseRef,
  ...host
}: { phraseRef: RefObject<HTMLInputElement | null> } & FinderProps) {
  const t = useT()
  const [phrase, setPhrase] = useState(ingredient.name.slice(0, MAX_PHRASE))
  const [phraseError, setPhraseError] = useState<string>()
  const { search, start, stop } = useStoreSearch(onSuggested ? { ingredientId: ingredient.id, onSuggested, onUnsure: () => void host.onReread() } : null)
  const { busy: writing, write } = useProductWrite(host)
  const busy = accepting?.busy ?? writing
  const questionsFor = useAcceptQuestions(ingredient)
  // The hit whose questions are shown, and the one last tried with what came of it.
  const [asked, setAsked] = useState<Candidate | null>(null)
  const [tried, setTried] = useState<{ hit: Candidate; failure: WriteFailure | null } | null>(null)
  const resultsRef = useRef<HTMLDivElement>(null)
  const backTo = useRef<string | null>(null)
  const here = useRef(true)
  const headId = useId()
  const picksId = useId()

  useEffect(() => {
    here.current = true
    phraseRef.current?.select()
    return () => {
      here.current = false
    }
  }, [phraseRef])

  // Back from the questions: focus returns to the hit they were about.
  useEffect(() => {
    if (asked || backTo.current === null) return
    const row = [...(resultsRef.current?.querySelectorAll<HTMLElement>('[data-hit]') ?? [])].find((li) => li.dataset.hit === backTo.current)
    ;(row?.querySelector('button') ?? row?.querySelector('a'))?.focus()
    backTo.current = null
  }, [asked])

  function submit(event: FormEvent) {
    event.preventDefault()
    event.stopPropagation() // React passes it on to the ingredient's form
    const wanted = phrase.trim()
    setPhraseError(wanted ? undefined : t('products.search.empty'))
    if (!wanted) return void phraseRef.current?.focus()
    setTried(null)
    void start(wanted)
  }

  function choose(hit: Candidate) {
    if (busy) return
    const { unit, current } = questionsFor(hit)
    if (!unit && !current) return void accept(hit, NO_QUESTIONS)
    setTried(null)
    setAsked(hit)
  }

  async function accept(hit: Candidate, answers: AcceptAnswers) {
    if (busy) return
    setTried({ hit, failure: null })
    const failure = await (accepting
      ? accepting.send(hit, answers)
      : write(() => acceptCall(ingredient, hit, answers), { stored: acceptStored(hit, answers) }))
    if (failure === undefined) return
    if (failure === null || failure === 'unsure') {
      if (!accepting) toast(t('products.nowAccepted', { name: hit.name }))
      if (here.current) onClose()
    } else if (here.current) {
      setTried({ hit, failure: failure === 'gone' ? 'changed' : failure })
    } else if (!accepting) {
      toast(t('products.failure.accept', { name: hit.name })) // the sheet was left meanwhile
    }
  }

  const accepted = new Set(ingredient.products.filter((p) => p.status === 'accepted').map((p) => p.store_id))
  const failure = tried?.failure ?? null
  const ranking = search.state === 'found' ? search.ranking : null
  const picked = new Set(ranking?.picks.map((p) => p.store_id))
  const others = search.state === 'found' ? search.hits.filter((hit) => !picked.has(hit.store_id)) : []

  const row = (hit: Candidate) => {
    const mine = tried?.hit.store_id === hit.store_id
    return (
      <li key={hit.store_id} className="prod-row prod-hit" data-hit={hit.store_id}>
        <div className="prod-about">
          <ProductName product={hit} />
          <ProductFacts product={hit} />
        </div>
        {accepted.has(hit.store_id) ? (
          <span className="prod-done">{t('products.accepted')}</span>
        ) : (
          <Button
            small
            aria-label={t('products.acceptOf', { name: hit.name })}
            aria-busy={busy && mine}
            aria-disabled={busy}
            onClick={() => choose(hit)}
          >
            {t('products.accept')}
          </Button>
        )}
        {mine && !asked ? (
          <div className="prod-notes">
            <Accepting busy={busy} />
            <WriteAlert failure={failure} />
          </div>
        ) : null}
      </li>
    )
  }

  return (
    <>
      <div className="prod-find" hidden={asked !== null}>
        <form role="search" className="prod-search" noValidate onSubmit={submit}>
          <Field
            label={t('products.search.label')}
            hint={`${t('products.search.hint', { name: ingredient.name })}${onSuggested && ingredient.products.some((p) => p.status === 'suggested') ? ` ${t('products.search.replaces')}` : ''}`}
            error={phraseError}
            className="prod-search-field"
          >
            {(control) => (
              <input
                {...control}
                ref={phraseRef}
                type="search"
                name="product-search"
                autoComplete="off"
                spellCheck={false}
                enterKeyHint="search"
                maxLength={MAX_PHRASE}
                value={phrase}
                onChange={(event) => {
                  setPhrase(event.target.value)
                  setPhraseError(undefined)
                }}
              />
            )}
          </Field>
          <Button type="submit" variant="primary" aria-busy={search.state === 'searching' && !!onSuggested}>
            {t('products.search.submit')}
          </Button>
        </form>

        <div className="prod-status" role="status">
          {search.state === 'searching' ? <Searching key={search.phrase} suggesting={!!onSuggested} /> : null}
          {search.state === 'found' ? (
            <p>
              {search.hits.length === 0
                ? t('products.search.none', { phrase: search.phrase })
                : search.hits.length >= MAX_HITS
                  ? t('products.search.firstFound', { n: search.hits.length })
                  : t('products.search.found', { n: search.hits.length }, search.hits.length)}
            </p>
          ) : null}
        </div>
        {search.state === 'searching' && !onSuggested ? (
          <Button
            variant="text-plain"
            onClick={() => {
              stop()
              phraseRef.current?.focus()
            }}
          >
            {t('products.search.stop')}
          </Button>
        ) : null}
        {search.state === 'failed' ? (
          <div className="prod-failed">
            <p className="prod-alert" role="alert">
              {t(`products.failure.${search.failure}`)}
            </p>
            {search.failure === 'store_not_configured' || search.failure === 'deleted' ? null : (
              <Button
                onClick={() => {
                  void start(search.phrase)
                  phraseRef.current?.focus() // this button goes
                }}
              >
                {t('common.retry')}
              </Button>
            )}
          </div>
        ) : null}

        {ranking && search.state === 'found' && search.hits.length > 0 && ranking.picks.length === 0 ? (
          <p className="prod-text">{t(`products.search.unranked.${ranking.reason ?? 'noPick'}`)}</p>
        ) : null}
        <div ref={resultsRef} className="prod-results">
          {ranking && ranking.picks.length > 0 ? (
            <>
              <h3 id={picksId} className="prod-suggested-title">
                {t('products.suggested')}
              </h3>
              <ul className="prod-list" aria-labelledby={picksId}>
                {ranking.picks.map(row)}
              </ul>
            </>
          ) : null}
          {others.length > 0 ? (
            <>
              <h3 id={headId} className={picked.size > 0 ? 'prod-suggested-title' : 'visually-hidden'}>
                {t(picked.size > 0 ? 'products.search.others' : 'products.search.results')}
              </h3>
              <ul className="prod-list" aria-labelledby={headId}>
                {others.map(row)}
              </ul>
            </>
          ) : null}
        </div>
      </div>
      {asked ? (
        <AcceptQuestions
          ingredient={ingredient}
          product={asked}
          busy={busy}
          failure={failure}
          onAccept={(answers) => void accept(asked, answers)}
          onBack={() => {
            backTo.current = asked.store_id
            setAsked(null)
          }}
          backLabel={t('products.search.back')}
        />
      ) : null}
    </>
  )
}

/** "Searching Mathem…", and after a while that it can take long. A Search
 * again (`suggesting`) first waits for the call of a run that is on its way.
 * Of one in another tab nothing is known here. */
function Searching({ suggesting }: { suggesting: boolean }) {
  const t = useT()
  const [waiting, setWaiting] = useState(() => suggesting && underWay.getSnapshot() > 0)
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    if (!waiting) return
    // The run's next call is for later: this one is before it.
    const look = () => {
      if (underWay.getSnapshot() === 0) setWaiting(false)
    }
    look() // it may have ended just now
    return underWay.subscribe(look)
  }, [waiting])
  useEffect(() => {
    if (waiting) return
    const timer = setTimeout(() => setSlow(true), SLOW)
    return () => clearTimeout(timer)
  }, [waiting])
  const words = waiting ? 'waiting' : !slow ? 'searching' : suggesting ? 'slowSuggest' : 'slow'
  return <p className="prod-searching">{t(`products.search.${words}`)}</p>
}
