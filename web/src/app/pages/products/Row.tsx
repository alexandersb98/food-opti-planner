import { memo, useEffect, useId, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type RefObject } from 'react'
import { Link } from 'react-router'
import { api } from '../../../api/client'
import type { Ingredient, IngredientProduct } from '../../../api/types'
import { conversionPrice, defaultProduct, priceUse, productPage, smallMoney } from '../../../products'
import { useUnits } from '../../hooks/useUnits'
import { useT } from '../../i18n/i18n'
import { toast } from '../../shell/toast'
import { Button } from '../../ui/button/Button'
import {
  acceptCall,
  acceptStored,
  AcceptSheet,
  useAcceptQuestions,
  type AcceptAnswers,
  type Candidate,
  type ProductFood,
} from '../ingredient/AcceptProduct'
import { FindProductSheet } from '../ingredient/FindProductSheet'
import { usePieceWords } from '../ingredient/pieceWords'
import { ProductFacts } from '../ingredient/ProductFacts'
import { useProductWrite, type Aftermath, type Outcome, type ProductHost } from '../ingredient/useProductWrite'
import { renewed, suggestions, type Answer, type ReviewRow } from './reviewRows'

export type ChangeRow = (id: number, fields: Partial<Pick<ReviewRow, 'food' | 'answer'>>) => void

type Opened = { sheet: 'find' } | { sheet: 'accept'; product: IngredientProduct }
type Call = Parameters<ReturnType<typeof useProductWrite>['write']>[0]

/**
 * One ingredient: its suggestions with the best one chosen, and the ways to
 * answer. An answer shows at once and the focus goes on to the next
 * ingredient, while the server is still storing it; a refusal opens the
 * ingredient again with what was wrong. The row stays where it is with its
 * height, saying what was answered, and Undo takes that back.
 */
export const Row = memo(function Row({
  row: { id, section, food, answer },
  storeOff,
  change,
  say,
  fallback,
}: {
  row: ReviewRow
  storeOff: boolean
  change: ChangeRow
  say: (name: string, answer: string) => void
  /** Takes the focus when no ingredient of the section is left to answer. */
  fallback: RefObject<HTMLElement | null>
}) {
  const t = useT()
  const rowRef = useRef<HTMLLIElement>(null)
  const nameId = useId()
  const [chosenId, setChosenId] = useState<number | null>(null)
  // The products whose suggested conversion the user doesn't agree to.
  const [unticked, setUnticked] = useState<ReadonlySet<number>>(new Set())
  const [failure, setFailure] = useState<Exclude<Outcome, null> | null>(null)
  // The last sheet opened stays drawn, closed, while it slides away.
  const [sheet, setSheet] = useState<{ opened: Opened; open: boolean; count: number } | null>(null)
  const here = useRef(true)
  const answerNow = useRef(answer)
  const questionsFor = useAcceptQuestions(food)

  const options = suggestions(food)
  const chosen = options.find((product) => product.product_id === chosenId) ?? options[0]
  const agreed = chosen !== undefined && !unticked.has(chosen.product_id)
  const mark = answer?.kind === 'noProduct' && answer.earlier === true

  useEffect(() => {
    here.current = true
    return () => {
      here.current = false
    }
  }, [])

  useEffect(() => {
    answerNow.current = answer
  }, [answer])

  // Where the focus goes once the row is drawn anew: on to the next
  // ingredient, or back into this one.
  const focusTo = useRef<{ where: 'next' | 'here'; byKeyboard: boolean } | null>(null)
  useEffect(() => {
    const wanted = focusTo.current
    focusTo.current = null
    if (!wanted || !rowRef.current) return
    const target = wanted.where === 'here' ? entry(rowRef.current) : (nextOpen(rowRef.current) ?? fallback.current)
    if (target) moveFocus(target, wanted.byKeyboard)
  }, [answer, fallback])

  // What the server last said of the ingredient. An answer it confirmed needs
  // no second reading: the row shows nothing more of it.
  const latest = useRef<{ now: Ingredient | null; confirmed: boolean; deleted: boolean }>({ now: null, confirmed: false, deleted: false })
  async function reread(): Promise<Ingredient | null> {
    if (latest.current.confirmed) {
      latest.current.confirmed = false
      return latest.current.now
    }
    try {
      const { data, response } = await api.GET('/api/ingredients/{ingredient_id}', { params: { path: { ingredient_id: id } } })
      if (response.status === 404) latest.current.deleted = true
      if (data) latest.current.now = data
      return data ?? null
    } catch {
      return null
    }
  }
  const take = (ingredient: Ingredient) => {
    latest.current = { now: ingredient, confirmed: true, deleted: false }
  }
  const { busy, write } = useProductWrite({ onChange: take, onReread: reread })

  const close = () => setSheet((last) => last && { ...last, open: false })
  const show = (opened: Opened) => {
    setFailure(null)
    setSheet((last) => ({ opened, open: true, count: (last?.count ?? 0) + 1 }))
  }
  // A closed sheet leaves the focus where the answer would have, or in the row.
  const finalFocus = useMemo<RefObject<HTMLElement | null>>(
    () => ({
      get current() {
        if (!rowRef.current) return null
        const isOpen = rowRef.current.hasAttribute('data-open') // as drawn just now
        const target = isOpen ? entry(rowRef.current) : (nextOpen(rowRef.current) ?? fallback.current)
        if (target && document.activeElement?.matches(':focus-visible')) reveal(target)
        return target
      },
    }),
    [fallback],
  )

  /** Shows a change, sends it, and shows what came of it. */
  async function settle(given: { optimistic: Answer | null; stored: () => Answer | null; refused: Answer | null }, call: Call, after: Aftermath) {
    if (busy) return
    setFailure(null)
    latest.current = { now: null, confirmed: false, deleted: false }
    if (given.optimistic) {
      focusTo.current = { where: 'next', byKeyboard: usesKeyboard() }
      change(id, { answer: given.optimistic })
    }
    const outcome = await write(call, after)
    if (outcome === undefined) return
    const { now, deleted } = latest.current
    if (deleted) {
      tellDeleted()
      return
    }
    if (outcome === null) {
      const stored = given.stored()
      // Undone, it is as the server has it now; else as it was, for an undo.
      if (!stored) {
        focusTo.current = isIn(rowRef.current) ? { where: 'here', byKeyboard: usesKeyboard() } : null
        change(id, { answer: null, ...(now ? { food: renewed(food, now) } : {}) })
      } else {
        change(id, { answer: stored })
        say(food.name, answerText(stored))
      }
      return
    }
    setFailure(outcome)
    change(id, { answer: given.refused, ...(now && !given.refused ? { food: renewed(food, now) } : {}) })
    // The user has gone on, and wouldn't see it on the row.
    if (!here.current || isOffScreen(rowRef.current)) toast(t('review.failure.elsewhere', { name: food.name }))
  }

  const acceptance = (product: Candidate, answers: AcceptAnswers): Aftermath => ({
    stored: acceptStored(product, answers),
    exists: (now) => now.products.some((p) => p.store_id === product.store_id),
  })
  const accepted = (product: Candidate, pending = false): Answer => ({ kind: 'accepted', product, pending, after: latest.current.now })

  function accept(product: IngredientProduct, answers: AcceptAnswers) {
    void settle(
      { optimistic: accepted(product, true), stored: () => accepted(product), refused: null },
      () => acceptCall(food, product, answers),
      acceptance(product, answers),
    )
  }

  /** Accepts from the questions, which stay open until it is stored. */
  async function acceptAsked(product: IngredientProduct, answers: AcceptAnswers) {
    await settle(
      { optimistic: null, stored: () => accepted(product), refused: null },
      () => acceptCall(food, product, answers),
      acceptance(product, answers),
    )
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (busy || answer || storeOff || !chosen) return
    const product = agreed ? chosen : { ...chosen, conversion: null }
    const { unit, current } = questionsFor(product)
    // A suggested conversion is agreed to, or not, on the row itself.
    if (current || (unit && !chosen.conversion)) return show({ sheet: 'accept', product })
    accept(chosen, { conversion: product.conversion, makeDefault: null })
  }

  function none() {
    if (answer) return
    void settle(
      { optimistic: { kind: 'none', pending: true }, stored: () => ({ kind: 'none', pending: false }), refused: null },
      () => api.POST('/api/ingredients/{ingredient_id}/products/reject', { params: { path: { ingredient_id: id } } }),
      { stored: (now) => suggestions(now).length === 0 },
    )
  }

  const markCall = (no_product_needed: boolean) => () =>
    api.PUT('/api/ingredients/{ingredient_id}/no-product', { params: { path: { ingredient_id: id } }, body: { no_product_needed } })

  function needNone() {
    if (answer) return
    void settle({ optimistic: { kind: 'noProduct', pending: true }, stored: () => ({ kind: 'noProduct', pending: false }), refused: null }, markCall(true), {})
  }

  function undo() {
    if (!answer || answer.pending || answer.kind === 'deleted') return
    const back = { optimistic: null, stored: () => null, refused: answer }
    if (answer.kind === 'noProduct') return void settle(back, markCall(false), {})
    const wasDefault = defaultProduct(food)?.product_id
    const reopen = (products: readonly IngredientProduct[]) => () =>
      api.POST('/api/ingredients/{ingredient_id}/products/reopen', {
        params: { path: { ingredient_id: id } },
        body: {
          suggestions: products.map(({ product_id, conversion }) => ({ product_id, conversion })),
          ingredient_unit: food.unit,
          default_product_id: wasDefault ?? null,
        },
      })
    if (answer.kind === 'none') return void settle(back, reopen(options), {})
    const { store_id } = answer.product
    const suggested = options.find((p) => p.store_id === store_id)
    const found = answer.after?.products.find((p) => p.store_id === store_id)
    // One found by hand was no suggestion before, so it goes altogether.
    const call: Call | null = suggested
      ? reopen([suggested])
      : found
        ? () =>
            api.DELETE('/api/ingredients/{ingredient_id}/products/{product_id}', {
              params: { path: { ingredient_id: id, product_id: found.product_id }, query: { new_default: wasDefault ?? 'none' } },
            })
        : null
    if (!call) return
    void settle(back, call, { stored: (now) => !now.products.some((p) => p.store_id === store_id && p.status === 'accepted') })
  }

  function tellDeleted() {
    const gone: Answer = { kind: 'deleted', pending: false }
    change(id, { answer: gone })
    say(food.name, answerText(gone))
  }

  /** Search again has other suggestions. They can come long after the sheet
   * was closed, when the ingredient may have been answered. */
  function suggested(now: Ingredient) {
    const given = answerNow.current
    if (given && (given.kind !== 'none' || suggestions(now).length === 0)) return
    setChosenId(null)
    setUnticked(new Set())
    change(id, { answer: null, food: renewed(food, now) })
  }

  /** The search sheet's host: a product it accepted answers the ingredient. */
  const finder: ProductHost = {
    onChange: (ingredient) => {
      take(ingredient)
      fromFinder(ingredient)
    },
    onReread: async () => {
      latest.current.deleted = false
      const now = await reread()
      if (latest.current.deleted) tellDeleted()
      else if (now) fromFinder(now)
      return now
    },
  }
  function fromFinder(now: Ingredient) {
    const before = new Set(food.products.filter((p) => p.status === 'accepted').map((p) => p.store_id))
    const product = now.products.find((p) => p.status === 'accepted' && !before.has(p.store_id))
    if (!product) return change(id, { food: renewed(food, now) })
    const stored: Answer = { kind: 'accepted', product, pending: false, after: now }
    change(id, { answer: stored })
    say(food.name, answerText(stored))
  }

  function answerText(given: Answer): string {
    if (given.kind !== 'accepted') return t(`review.answered.${given.kind}`)
    const current = given.after && defaultProduct(given.after)
    if (current && current.store_id !== given.product.store_id) return t('review.answered.acceptedNotDefault', { current: current.name })
    const inSight = options.some((p) => p.store_id === given.product.store_id)
    return inSight ? t('review.answered.accepted') : t('review.answered.acceptedName', { product: given.product.name })
  }

  const again = storeOff ? null : (
    <Button
      variant="text-plain"
      aria-label={t('review.againOf', { name: food.name })}
      onClick={() => show({ sheet: 'find' })}
    >
      {t('review.again')}
    </Button>
  )
  const isAnswered = answer !== null
  const notes = failure ? (
    <p className="prod-alert rev-alert" role="alert">
      {failure === 'unit' || failure === 'gone' ? t(`review.failure.${failure}`) : t(`products.failure.${failure}`)}
    </p>
  ) : null

  return (
    <li ref={rowRef} className="rev-row" data-open={!isAnswered || undefined} data-answered={answer?.kind} data-mark={mark || undefined}>
      <form
        aria-labelledby={nameId}
        noValidate
        onSubmit={submit}
        // A key held down must not go on to answer the next ingredient.
        onKeyDown={(event: KeyboardEvent) => {
          if (event.key === 'Enter' && event.repeat) event.preventDefault()
        }}
      >
        <div className="rev-head">
          <h3 id={nameId} className="rev-name">
            {answer?.kind === 'deleted' ? food.name : <Link to={`/ingredients/${id}`}>{food.name}</Link>}
          </h3>
          <span className="rev-unit" translate="no">
            {food.unit}
          </span>
        </div>
        {mark ? null : chosen ? (
          <>
            <Options food={food} options={options} chosen={chosen} disabled={isAnswered} onChoose={setChosenId} />
            <Conversion
              food={food}
              product={chosen}
              agreed={agreed}
              disabled={isAnswered}
              storeOff={storeOff}
              onAgree={(agree) => {
                const next = new Set(unticked)
                if (agree) next.delete(chosen.product_id)
                else next.add(chosen.product_id)
                setUnticked(next)
              }}
              onChange={() => show({ sheet: 'accept', product: chosen })}
            />
          </>
        ) : section === 'without_match' ? null : ( // the section says so already
          <p className="rev-no-match">{t('review.noMatch')}</p>
        )}
        <div className="rev-answers">
          {/* An answer takes the buttons' place without changing the row's height. */}
          {mark ? null : (
            <div className="rev-actions" data-hidden={isAnswered || undefined} inert={isAnswered}>
              {chosen ? (
                <>
                  {storeOff ? null : (
                    <Button type="submit" small variant="primary" aria-label={t('review.acceptOf', { name: food.name })}>
                      {t('review.accept')}
                    </Button>
                  )}
                  <Button small aria-label={t('review.noneOf', { name: food.name })} onClick={none}>
                    {t('review.none')}
                  </Button>
                </>
              ) : null}
              <span className="rev-words">
                {again}
                <Button variant="text-plain" aria-label={t('review.needNoneOf', { name: food.name })} onClick={needNone}>
                  {t('review.needNone')}
                </Button>
              </span>
            </div>
          )}
          {answer ? (
            <div className="rev-answered">
              <p className="rev-answer" data-pending={answer.pending || undefined}>
                {answer.pending ? t(answer.kind === 'accepted' ? 'review.accepting' : 'review.saving') : mark ? '' : answerText(answer)}
              </p>
              {answer.kind === 'none' && !answer.pending ? again : null}
              {answer.pending || answer.kind === 'deleted' ? null : (
                <Button variant="text" aria-label={t('review.undoOf', { name: food.name })} aria-busy={busy} onClick={undo}>
                  {t('review.undo')}
                </Button>
              )}
            </div>
          ) : null}
        </div>
        {notes}
      </form>
      {sheet ? (
        <>
          <FindProductSheet
            open={sheet.open && sheet.opened.sheet === 'find'}
            onClose={close}
            finalFocus={finalFocus}
            ingredient={food}
            onSuggested={suggested}
            {...finder}
          />
          {sheet.opened.sheet === 'accept' ? (
            <AcceptSheet
              key={sheet.count}
              open={sheet.open && !isAnswered}
              onClose={close}
              finalFocus={finalFocus}
              ingredient={food}
              product={sheet.opened.product}
              busy={busy}
              failure={failure === 'gone' ? 'changed' : failure}
              onAccept={(answers) => void acceptAsked((sheet.opened as { product: IngredientProduct }).product, answers)}
            />
          ) : null}
        </>
      ) : null}
    </li>
  )
})

/** The suggestions, the best first, as radio buttons: the whole line chooses,
 * apart from the link to the store. */
function Options({
  food,
  options,
  chosen,
  disabled,
  onChoose,
}: {
  food: ProductFood
  options: readonly IngredientProduct[]
  chosen: IngredientProduct
  disabled: boolean
  onChoose: (id: number) => void
}) {
  const t = useT()
  const id = useId()
  return (
    <fieldset className="rev-options" inert={disabled}>
      <legend className="visually-hidden">{t('review.optionsOf', { name: food.name })}</legend>
      {options.map((product) => {
        const page = productPage(product)
        const mine = `${id}-${product.product_id}`
        return (
          <div key={product.product_id} className="rev-option" data-chosen={product === chosen || undefined}>
            <input
              type="radio"
              id={mine}
              name={id}
              checked={product === chosen}
              aria-describedby={`${mine}-facts`}
              onChange={() => onChoose(product.product_id)}
            />
            <div className="rev-about">
              <label htmlFor={mine} className="rev-product" lang="sv" translate="no">
                {product.name}
              </label>
              <div id={`${mine}-facts`}>
                <ProductFacts product={product} />
              </div>
            </div>
            {page ? (
              <a className="rev-store" href={page} target="_blank" rel="noreferrer" aria-label={t('review.storeOf', { name: product.name })} translate="no">
                {t('review.store')}
              </a>
            ) : null}
          </div>
        )
      })}
    </fieldset>
  )
}

/** What the chosen product's price needs before it counts: the conversion the
 * AI suggests, in plain words with the price it gives; what "1 st" is taken to
 * be; or that it can't be used yet. */
function Conversion({
  food,
  product,
  agreed,
  disabled,
  storeOff,
  onAgree,
  onChange,
}: {
  food: ProductFood
  product: IngredientProduct
  agreed: boolean
  disabled: boolean
  storeOff: boolean
  onAgree: (agree: boolean) => void
  onChange: () => void
}) {
  const t = useT()
  const id = useId()
  const units = useUnits()
  const pieceWords = usePieceWords()
  const own = food.unit
  const { conversion } = product
  if (conversion) {
    const { unit, factor } = conversion
    const price = units.units.length > 0 ? conversionPrice(units, own, product, conversion) : null
    const verb = units.findUnit(own)?.category === 'mass' ? 'weighs' : 'makes'
    const said = price
      ? t(`review.${verb}`, { unit, factor, own, price: smallMoney(price) })
      : t(`review.${verb}Only`, { unit, factor, own })
    return (
      <div className="rev-conversion" inert={disabled}>
        <label className="rev-tick">
          <input type="checkbox" checked={agreed} aria-describedby={id} onChange={(event) => onAgree(event.target.checked)} />
          <span translate="no">{t('review.suggestedConversion', { unit, factor, own })}</span>
        </label>
        <p id={id} className="rev-words-of">
          {agreed ? `${said} ${pieceWords(product, unit)}`.trim() : t('review.unticked')}
        </p>
        {storeOff ? null : (
          <Button variant="text-plain" className="rev-change" aria-label={t('review.changeOf', { name: food.name })} onClick={onChange}>
            {t('review.change')}
          </Button>
        )}
      </div>
    )
  }
  const use = units.units.length > 0 ? priceUse(units, food, product, null) : null
  if (!use || use.kind === 'fine' || (use.kind === 'unusable' && storeOff)) return null
  return (
    <p className="rev-conversion rev-words-of">
      {use.kind === 'unusable'
        ? use.unit
          ? t('review.willAsk', { from: use.unit, to: own })
          : t('products.priceNoUnit')
        : use.own
          ? t('products.pieceIsOwn')
          : `${t('products.piece', { unit: use.unit, factor: use.factor, own })} ${pieceWords(product, use.unit)}`}
    </p>
  )
}

/** Where an ingredient is answered from: Enter on the chosen product accepts
 * it, and the arrows choose another. */
function entry(row: Element): HTMLElement | null {
  return row.querySelector<HTMLElement>('input[type="radio"]:checked') ?? row.querySelector<HTMLElement>('.rev-actions:not([inert]) button, .rev-answered button')
}

/** The next ingredient of the section to answer, or else the first. */
function nextOpen(row: HTMLElement): HTMLElement | null {
  const open = [...(row.parentElement?.children ?? [])].filter((other) => other !== row && other.hasAttribute('data-open'))
  const next = open.find((other) => row.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING) ?? open[0]
  return next ? entry(next) : null
}

const isIn = (row: HTMLElement | null) => {
  const focused = document.activeElement
  return !focused || focused === document.body || !!row?.contains(focused)
}

const usesKeyboard = () => document.activeElement?.matches(':focus-visible') === true

function reveal(target: HTMLElement) {
  ;(target.closest('.rev-row') ?? target).scrollIntoView?.({ block: 'nearest' })
}

/** Moves the focus. Only a keyboard's scrolls the page: under a finger
 * nothing may move. */
function moveFocus(target: HTMLElement, byKeyboard: boolean) {
  target.focus({ preventScroll: true })
  if (byKeyboard) reveal(target)
}

function isOffScreen(row: HTMLElement | null) {
  if (!row) return true
  const { top, bottom } = row.getBoundingClientRect()
  return bottom < 0 || top > window.innerHeight
}
