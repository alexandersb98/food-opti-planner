import { useEffect, useId, useRef, useState, type FormEvent, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import type { ProductHit } from '../../../api/types'
import { useT } from '../../i18n/i18n'
import { toast } from '../../shell/toast'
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
  type ProductFood,
} from './AcceptProduct'
import { ProductFacts, ProductName } from './ProductFacts'
import { useProductWrite, type ProductHost, type WriteFailure } from './useProductWrite'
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
 */
export function FindProductSheet({
  open,
  onClose,
  ...body
}: { open: boolean; onClose: () => void; ingredient: ProductFood } & ProductHost) {
  const t = useT()
  // A fresh search each time the sheet opens.
  const [opened, setOpened] = useState({ open, count: 0 })
  if (open !== opened.open) setOpened({ open, count: opened.count + (open ? 1 : 0) })
  const phraseRef = useRef<HTMLInputElement>(null)
  return createPortal(
    <Sheet open={open} onClose={onClose} title={t('products.search.title')} fullScreen initialFocus={phraseRef}>
      <Finder key={opened.count} phraseRef={phraseRef} onClose={onClose} {...body} />
    </Sheet>,
    document.body,
  )
}

function Finder({
  ingredient,
  onClose,
  phraseRef,
  ...host
}: { ingredient: ProductFood; onClose: () => void; phraseRef: RefObject<HTMLInputElement | null> } & ProductHost) {
  const t = useT()
  const [phrase, setPhrase] = useState(ingredient.name.slice(0, MAX_PHRASE))
  const [phraseError, setPhraseError] = useState<string>()
  const { search, start, stop } = useStoreSearch()
  const { busy, write } = useProductWrite(host)
  const questionsFor = useAcceptQuestions(ingredient)
  // The hit whose questions are shown, and the one last tried with what came of it.
  const [asked, setAsked] = useState<ProductHit | null>(null)
  const [tried, setTried] = useState<{ hit: ProductHit; failure: WriteFailure | null } | null>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const backTo = useRef<string | null>(null)
  const here = useRef(true)
  const headId = useId()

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
    const row = [...(listRef.current?.children ?? [])].find((li) => (li as HTMLElement).dataset.hit === backTo.current)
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

  function choose(hit: ProductHit) {
    if (busy) return
    const { unit, current } = questionsFor(hit)
    if (!unit && !current) return void accept(hit, NO_QUESTIONS)
    setTried(null)
    setAsked(hit)
  }

  async function accept(hit: ProductHit, answers: AcceptAnswers) {
    if (busy) return
    setTried({ hit, failure: null })
    const failure = await write(() => acceptCall(ingredient, hit, answers), { stored: acceptStored(hit, answers) })
    if (failure === undefined) return
    if (failure === null) {
      toast(t('products.nowAccepted', { name: hit.name }))
      if (here.current) onClose()
    } else if (here.current) {
      setTried({ hit, failure: failure === 'gone' ? 'changed' : failure })
    } else {
      toast(t('products.failure.accept', { name: hit.name })) // the sheet was left meanwhile
    }
  }

  const accepted = new Set(ingredient.products.filter((p) => p.status === 'accepted').map((p) => p.store_id))
  const failure = tried?.failure ?? null

  return (
    <>
      <div className="prod-find" hidden={asked !== null}>
        <form role="search" className="prod-search" noValidate onSubmit={submit}>
          <Field
            label={t('products.search.label')}
            hint={t('products.search.hint', { name: ingredient.name })}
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
          <Button type="submit" variant="primary">
            {t('products.search.submit')}
          </Button>
        </form>

        <div className="prod-status" role="status">
          {search.state === 'searching' ? <Searching key={search.phrase} /> : null}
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
        {search.state === 'searching' ? (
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
            {search.failure === 'store_not_configured' ? null : (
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

        {search.state === 'found' && search.hits.length > 0 ? (
          <>
            <h3 id={headId} className="visually-hidden">
              {t('products.search.results')}
            </h3>
            <ul ref={listRef} className="prod-list" aria-labelledby={headId}>
              {search.hits.map((hit) => {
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
              })}
            </ul>
          </>
        ) : null}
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

/** "Searching Mathem…", and after a while that it can take long. */
function Searching() {
  const t = useT()
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SLOW)
    return () => clearTimeout(timer)
  }, [])
  return <p className="prod-searching">{slow ? t('products.search.slow') : t('products.search.searching')}</p>
}
