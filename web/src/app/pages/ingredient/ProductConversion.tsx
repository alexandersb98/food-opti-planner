import { useRef, useState, type FormEvent, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { api } from '../../../api/client'
import type { IngredientProduct } from '../../../api/types'
import { isAccepted, packCount, sameConversion } from '../../../products'
import { useUnits } from '../../hooks/useUnits'
import { useT } from '../../i18n/i18n'
import { Button } from '../../ui/button/Button'
import { Sheet } from '../../ui/sheet/Sheet'
import { WriteAlert, type ProductFood } from './AcceptProduct'
import { OwnUnitNumber, useOwnUnitNumber } from './OwnUnitNumber'
import { ProductName } from './ProductFacts'
import { useProductWrite, type ProductHost, type WriteFailure } from './useProductWrite'

type FormProps = {
  ingredient: ProductFood
  product: IngredientProduct
  /** The unit of the conversion: the product's own, or one it lacks. */
  unit: string
  onSaved: () => void
  /** The product was removed somewhere else. */
  onGone: () => void
  onClose: () => void
  /** Where focus goes on closing, when what opened the sheet is gone. */
  finalFocus: RefObject<HTMLElement | null>
} & ProductHost

/** Adds, changes or removes an accepted product's own conversion. */
export function ProductConversion({ open, finalFocus, ...form }: { open: boolean } & FormProps) {
  const t = useT()
  const numberRef = useRef<HTMLInputElement>(null)
  return createPortal(
    <Sheet open={open} onClose={form.onClose} title={t('products.convert.title')} initialFocus={numberRef} finalFocus={finalFocus}>
      <ConversionForm numberRef={numberRef} {...form} />
    </Sheet>,
    document.body,
  )
}

function ConversionForm({
  ingredient,
  product,
  unit,
  onSaved,
  onGone,
  onClose,
  numberRef,
  ...host
}: Omit<FormProps, 'finalFocus'> & { numberRef: RefObject<HTMLInputElement | null> }) {
  const t = useT()
  const { findUnit, ratio } = useUnits()
  const count = packCount(ratio, product, unit)
  const pieceMeans =
    findUnit(unit)?.category !== null ? '' : count !== null ? t('products.pieceCounted', { n: count }) : t('products.pieceMeans')
  const { busy, write } = useProductWrite(host)
  const number = useOwnUnitNumber(ingredient.unit, product.conversion?.factor)
  const [error, setError] = useState<string>()
  const [failure, setFailure] = useState<WriteFailure | null>(null)

  async function save(conversion: { unit: string; factor: string } | null) {
    setError(undefined)
    setFailure(null)
    const result = await write(
      () =>
        api.PUT('/api/ingredients/{ingredient_id}/products/{product_id}', {
          params: { path: { ingredient_id: ingredient.id, product_id: product.product_id } },
          body: { conversion, make_default: false, ...(conversion ? { ingredient_unit: ingredient.unit } : {}) },
        }),
      {
        stored: (now) => {
          const found = now.products.find((p) => p.product_id === product.product_id)
          return found !== undefined && isAccepted(product.product_id)(now) && sameConversion(found.conversion, conversion)
        },
        exists: isAccepted(product.product_id),
      },
    )
    if (result === null) return onSaved()
    if (result === 'gone') return onGone()
    if (result === 'number') setError(t('products.failure.number'))
    else if (result) setFailure(result)
    numberRef.current?.focus()
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    event.stopPropagation() // React passes it on to the ingredient's form
    if (number.factor === null) {
      setError(t(`products.question.${number.wrong!}`))
      numberRef.current?.focus()
      return
    }
    void save({ unit, factor: number.factor })
  }

  return (
    <form className="prod-questions" noValidate onSubmit={submit}>
      <p className="prod-asked">
        <ProductName product={product} />
      </p>
      <OwnUnitNumber
        unit={unit}
        own={ingredient.unit}
        number={number}
        error={error}
        hint={`${pieceMeans} ${t('products.convert.hint')}`.trim()}
        inputRef={numberRef}
      />
      <WriteAlert failure={number.failureNow(failure)} unitChangedTo={number.unitChanged ? ingredient.unit : null} />
      {product.conversion ? (
        <Button variant="text" className="prod-clear" aria-busy={busy} onClick={() => void save(null)}>
          {t('products.convert.clear')}
        </Button>
      ) : null}
      <div className="sheet-actions">
        <Button variant="ghost" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" variant="primary" aria-busy={busy}>
          {t('common.save')}
        </Button>
      </div>
    </form>
  )
}
