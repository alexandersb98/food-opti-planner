import { useEffect, useId, useRef, useState, type FormEvent, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { api } from '../../../api/client'
import type { Conversion, Ingredient, IngredientProduct, ProductHit } from '../../../api/types'
import { defaultProduct, packCount, priceUse, sameConversion, unitToAsk } from '../../../products'
import { useUnits } from '../../hooks/useUnits'
import { useT } from '../../i18n/i18n'
import { Button } from '../../ui/button/Button'
import { Sheet } from '../../ui/sheet/Sheet'
import { OwnUnitNumber, useOwnUnitNumber } from './OwnUnitNumber'
import { ProductFacts, ProductName } from './ProductFacts'
import type { WriteFailure } from './useProductWrite'
import './products.css'

/** What accepting needs of the ingredient. */
export type ProductFood = Pick<Ingredient, 'id' | 'name' | 'unit' | 'products'> & {
  conversions: readonly Pick<Conversion, 'unit' | 'factor'>[]
}

/** A product to accept: a hit of a search, or one suggested for the ingredient. */
export type Candidate = ProductHit | IngredientProduct

/** The answers to what was asked: the number for the conversion (null: none
 * was typed), and whether the product takes over as the default (null: that
 * wasn't asked). */
export interface AcceptAnswers {
  conversion: { unit: string; factor: string } | null
  makeDefault: boolean | null
}

export const NO_QUESTIONS: AcceptAnswers = { conversion: null, makeDefault: null }

/** Accepts a product for the ingredient. Without a number the conversion is
 * left out, so that one stored meanwhile is kept. */
export function acceptCall(ingredient: ProductFood, product: Candidate, { conversion, makeDefault }: AcceptAnswers) {
  const { store_id, name, brand, pack_text, pack_amount, pack_unit, price, unit_price, unit_price_unit, availability, url } = product
  const which =
    'product_id' in product
      ? { product_id: product.product_id }
      : { hit: { store_id, name, brand, pack_text, pack_amount, pack_unit, price, unit_price, unit_price_unit, availability, url } }
  return api.POST('/api/ingredients/{ingredient_id}/products', {
    params: { path: { ingredient_id: ingredient.id } },
    body: { ...which, make_default: makeDefault, ...(conversion ? { conversion, ingredient_unit: ingredient.unit } : {}) },
  })
}

/** Whether the accept is there after all when its answer was lost. */
export function acceptStored(product: Candidate, { conversion, makeDefault }: AcceptAnswers) {
  return (now: Pick<Ingredient, 'products'>): boolean | 'changed' => {
    const found = now.products.find((p) => p.store_id === product.store_id && p.status === 'accepted')
    if (!found) return false
    const asAsked =
      (makeDefault !== true || found.is_default) &&
      (!conversion || sameConversion(found.conversion, conversion))
    return asAsked || 'changed'
  }
}

/** What must be asked before a product is accepted: the unit whose size in
 * the ingredient's own unit isn't known, and the default it may replace. */
export function useAcceptQuestions(ingredient: ProductFood) {
  const units = useUnits()
  return (product: Candidate) => {
    const suggested = 'conversion' in product ? product.conversion : null
    // Without the unit catalogue nothing can be told about units, so nothing is asked.
    const use = units.units.length > 0 ? priceUse(units, ingredient, product, null) : null
    const missing = use?.kind === 'unusable' && use.unit ? unitToAsk(units, use.unit, ingredient.unit) : null
    const unit = suggested?.unit ?? missing
    const current = defaultProduct(ingredient)
    return {
      unit,
      suggested: suggested?.factor ?? '',
      /** Whether the price can't be used without this conversion. */
      needed: unit !== null && missing !== null && units.ratio(missing, unit) !== null,
      /** Whether the unit is a piece, which the store may mean otherwise. */
      piece: unit !== null && units.findUnit(unit)?.category === null,
      /** How many of the unit the pack counts, if it does. */
      count: unit === null ? null : packCount(units.ratio, product, unit),
      // A product accepted meanwhile doesn't take over from itself.
      current: current?.store_id === product.store_id ? undefined : current,
    }
  }
}

/** The questions about one product, in one step, and the answers that accept
 * it. With a default already, the answer is one of two buttons. */
export function AcceptQuestions({
  ingredient,
  product,
  busy,
  failure,
  onAccept,
  onBack,
  backLabel,
}: {
  ingredient: ProductFood
  product: Candidate
  busy: boolean
  failure: WriteFailure | null
  onAccept: (answers: AcceptAnswers) => void
  onBack: () => void
  backLabel: string
}) {
  const t = useT()
  const { unit, suggested, needed, piece, count, current } = useAcceptQuestions(ingredient)(product)
  const number = useOwnUnitNumber(ingredient.unit, suggested)
  const [error, setError] = useState<string>()
  const numberRef = useRef<HTMLInputElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const switchRef = useRef<HTMLButtonElement>(null)
  const askedId = useId()
  const own = ingredient.unit
  // A default that is no longer sold: that this one takes over is then the
  // answer that is ready, for Enter too.
  const isReplacing = !!current?.removed_at
  const startsAtSwitch = useRef(isReplacing && !unit)

  useEffect(() => {
    ;(startsAtSwitch.current ? switchRef : headingRef).current?.focus()
  }, [])
  useEffect(() => {
    if (failure === 'number') numberRef.current?.focus()
  }, [failure])

  function answer(makeDefault: boolean | null) {
    if (unit && !number.empty && number.wrong) {
      setError(t(`products.question.${number.wrong}`))
      numberRef.current?.focus()
      return
    }
    setError(undefined)
    const conversion = unit && number.factor !== null ? { unit, factor: number.factor } : null
    onAccept({ conversion, makeDefault })
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    event.stopPropagation() // React passes it on to the ingredient's form
    answer(current ? isReplacing : null)
  }

  return (
    <form className="prod-questions" noValidate onSubmit={submit}>
      <div className="prod-asked">
        <h3 ref={headingRef} className="prod-asked-name" tabIndex={-1}>
          <ProductName product={product} />
        </h3>
        <ProductFacts product={product} />
      </div>
      {unit ? (
        <div className="prod-question">
          <p className="prod-text">
            {t(needed ? 'products.question.neededLead' : 'products.question.suggestedLead', { unit, own })}{' '}
            {count !== null
              ? t('products.question.howManyCounted', { unit, own, n: count })
              : t(piece ? 'products.question.howManyPiece' : 'products.question.howMany', { unit, own })}
          </p>
          <OwnUnitNumber
            unit={unit}
            own={own}
            number={number}
            error={error ?? (failure === 'number' ? t('products.failure.number') : undefined)}
            hint={t(suggested && !number.unitChanged ? 'products.question.suggestedHint' : needed ? 'products.question.conversionHint' : 'products.question.optionalHint')}
            inputRef={numberRef}
          />
        </div>
      ) : null}
      {current ? (
        <p id={askedId} className="prod-text">
          {t(isReplacing ? 'products.question.defaultGone' : 'products.question.default', { current: current.name })}
        </p>
      ) : null}
      <WriteAlert failure={failure === 'number' ? null : number.failureNow(failure)} unitChangedTo={number.unitChanged ? own : null} />
      <Accepting busy={busy} />
      <div className="sheet-actions">
        <Button variant="ghost" onClick={onBack}>
          {backLabel}
        </Button>
        <Button
          type={isReplacing ? 'button' : 'submit'}
          variant={current ? 'outline' : 'primary'}
          aria-busy={busy}
          onClick={isReplacing ? () => answer(false) : undefined}
        >
          {current ? t('products.question.keep') : t('products.accept')}
        </Button>
        {current ? (
          <Button
            ref={switchRef}
            type={isReplacing ? 'submit' : 'button'}
            variant="primary"
            aria-busy={busy}
            aria-describedby={isReplacing ? askedId : undefined}
            onClick={isReplacing ? undefined : () => answer(true)}
          >
            {t('products.question.switch')}
          </Button>
        ) : null}
      </div>
    </form>
  )
}

/** Why a change was not stored, or that the ingredient's unit changed under
 * the number being typed. */
export function WriteAlert({ failure, unitChangedTo = null }: { failure: WriteFailure | null; unitChangedTo?: string | null }) {
  const t = useT()
  if (unitChangedTo === null && failure === null) return null
  return (
    <p className="prod-alert" role="alert">
      {unitChangedTo !== null ? t('products.unitChanged', { own: unitChangedTo }) : t(`products.failure.${failure!}`)}
    </p>
  )
}

/** Says that the product is being accepted: the server reads its page, at the
 * store's pace. The region is always there, to be read out when it fills. */
export function Accepting({ busy }: { busy: boolean }) {
  const t = useT()
  return (
    <p className="prod-working" role="status">
      {busy ? t('products.accepting') : ''}
    </p>
  )
}

/** The questions about a suggested product, in a sheet of their own. */
export function AcceptSheet({
  open,
  onClose,
  finalFocus,
  ...questions
}: { open: boolean; onClose: () => void; finalFocus: RefObject<HTMLElement | null> } & Omit<Parameters<typeof AcceptQuestions>[0], 'onBack' | 'backLabel'>) {
  const t = useT()
  return createPortal(
    <Sheet open={open} onClose={onClose} title={t('products.question.title')} finalFocus={finalFocus}>
      <AcceptQuestions {...questions} onBack={onClose} backLabel={t('common.cancel')} />
    </Sheet>,
    document.body,
  )
}
