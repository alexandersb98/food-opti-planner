import { useEffect, useRef, useState, type FormEvent, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { api } from '../../../api/client'
import type { Ingredient, IngredientProduct, ProductHit } from '../../../api/types'
import { defaultProduct, priceUse, unitToAsk } from '../../../products'
import { useUnits } from '../../hooks/useUnits'
import { useT } from '../../i18n/i18n'
import { Button } from '../../ui/button/Button'
import { Sheet } from '../../ui/sheet/Sheet'
import { OwnUnitNumber, useOwnUnitNumber } from './OwnUnitNumber'
import { ProductFacts, ProductName } from './ProductFacts'
import type { WriteFailure } from './useProductWrite'
import './products.css'

/** What accepting needs of the ingredient. */
export type ProductFood = Pick<Ingredient, 'id' | 'name' | 'unit' | 'conversions' | 'products'>

/** A product to accept: a hit of a search, or one suggested for the ingredient. */
export type Candidate = ProductHit | IngredientProduct

/** The answers to what was asked: the number for the conversion, and whether
 * the product takes over as the default (null: there is none). */
export interface AcceptAnswers {
  conversion: { unit: string; factor: string } | null
  makeDefault: boolean | null
}

export const NO_QUESTIONS: AcceptAnswers = { conversion: null, makeDefault: null }

/** Accepts a product for the ingredient. */
export function acceptCall(ingredient: ProductFood, product: Candidate, { conversion, makeDefault }: AcceptAnswers) {
  const { store_id, name, brand, pack_text, pack_amount, pack_unit, price, unit_price, unit_price_unit, availability, url } = product
  const which =
    'product_id' in product
      ? { product_id: product.product_id }
      : { hit: { store_id, name, brand, pack_text, pack_amount, pack_unit, price, unit_price, unit_price_unit, availability, url } }
  return api.POST('/api/ingredients/{ingredient_id}/products', {
    params: { path: { ingredient_id: ingredient.id } },
    body: { ...which, conversion, make_default: makeDefault, ...(conversion ? { ingredient_unit: ingredient.unit } : {}) },
  })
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
    return { unit: suggested?.unit ?? missing, suggested: suggested?.factor ?? '', current: defaultProduct(ingredient) }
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
  const { unit, suggested, current } = useAcceptQuestions(ingredient)(product)
  const number = useOwnUnitNumber(ingredient.unit, suggested)
  const [error, setError] = useState<string>()
  const numberRef = useRef<HTMLInputElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const own = ingredient.unit

  useEffect(() => {
    headingRef.current?.focus()
  }, [])

  function answer(makeDefault: boolean | null) {
    if (unit && !number.empty && number.factor === null) {
      setError(t('conversions.factorInvalid'))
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
    answer(current ? false : null)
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
          <p className="prod-text">{t('products.question.conversionLead', { unit, own })}</p>
          <OwnUnitNumber
            unit={unit}
            own={own}
            number={number}
            error={error ?? (failure === 'number' ? t('products.failure.number') : undefined)}
            hint={suggested && !number.unitChanged ? t('products.question.suggestedHint') : t('products.question.conversionHint')}
            inputRef={numberRef}
          />
        </div>
      ) : null}
      {current ? <p className="prod-text">{t('products.question.default', { current: current.name })}</p> : null}
      <WriteAlert failure={failure === 'number' ? null : number.failureNow(failure)} unitChangedTo={number.unitChanged ? own : null} />
      <Accepting busy={busy} />
      <div className="sheet-actions">
        <Button variant="ghost" onClick={onBack}>
          {backLabel}
        </Button>
        <Button type="submit" variant={current ? 'outline' : 'primary'} aria-busy={busy}>
          {current ? t('products.question.keep') : t('products.accept')}
        </Button>
        {current ? (
          <Button variant="primary" aria-busy={busy} onClick={() => answer(true)}>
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
