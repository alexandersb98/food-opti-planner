import { useId, useState, type FormEvent, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { api } from '../../../api/client'
import type { IngredientProduct } from '../../../api/types'
import { isAccepted } from '../../../products'
import { useT } from '../../i18n/i18n'
import { Button } from '../../ui/button/Button'
import { Fieldset } from '../../ui/field/Field'
import { Sheet } from '../../ui/sheet/Sheet'
import { WriteAlert, type ProductFood } from './AcceptProduct'
import { useProductWrite, type ProductHost, type WriteFailure } from './useProductWrite'

/** Asks before an accepted product is taken off the ingredient, and when it
 * is the default and others are accepted, which of them takes over. */
export function RemoveProduct({
  open,
  onClose,
  onRemoved,
  onGone,
  finalFocus,
  product,
  storeOff,
  ...body
}: {
  open: boolean
  onClose: () => void
  onRemoved: () => void
  /** It was removed somewhere else. */
  onGone: () => void
  finalFocus: RefObject<HTMLElement | null>
  ingredient: ProductFood
  product: IngredientProduct
  /** Mathem is off, so the product can't be accepted again. */
  storeOff: boolean
} & ProductHost) {
  const t = useT()
  const textId = useId()
  const offId = useId()
  return createPortal(
    <Sheet
      open={open}
      onClose={onClose}
      title={t('products.removal.title', { name: product.name })}
      role="alertdialog"
      describedBy={storeOff ? `${textId} ${offId}` : textId}
      finalFocus={finalFocus}
    >
      <RemovalForm textId={textId} offId={storeOff ? offId : null} product={product} onClose={onClose} onRemoved={onRemoved} onGone={onGone} {...body} />
    </Sheet>,
    document.body,
  )
}

function RemovalForm({
  ingredient,
  product,
  textId,
  offId,
  onClose,
  onRemoved,
  onGone,
  ...host
}: {
  ingredient: ProductFood
  product: IngredientProduct
  textId: string
  /** Of the warning that Mathem is off, if it is. */
  offId: string | null
  onClose: () => void
  onRemoved: () => void
  onGone: () => void
} & ProductHost) {
  const t = useT()
  const group = useId()
  const { busy, write } = useProductWrite(host)
  const [failure, setFailure] = useState<WriteFailure | null>(null)
  const [picked, setPicked] = useState<number | 'none' | null>(null)
  // As the page has it now, which may be newer than when the sheet opened.
  const isDefault = (ingredient.products.find((p) => p.product_id === product.product_id) ?? product).is_default
  const others = ingredient.products.filter((p) => p.status === 'accepted' && p.product_id !== product.product_id)
  const asks = isDefault && others.length > 0
  const heir = picked === 'none' || others.some((p) => p.product_id === picked) ? picked : (others[0]?.product_id ?? 'none')

  async function remove(event: FormEvent) {
    event.preventDefault()
    event.stopPropagation() // React passes it on to the ingredient's form
    setFailure(null)
    const isThere = isAccepted(product.product_id)
    const result = await write(
      () =>
        api.DELETE('/api/ingredients/{ingredient_id}/products/{product_id}', {
          params: {
            path: { ingredient_id: ingredient.id, product_id: product.product_id },
            query: asks ? { new_default: heir } : {},
          },
        }),
      { stored: (now) => !isThere(now), exists: isThere },
    )
    if (result === null) onRemoved()
    else if (result === 'gone') onGone()
    else if (result) setFailure(result)
  }

  return (
    <form className="prod-questions" noValidate onSubmit={remove}>
      {asks ? (
        <Fieldset legend={<span id={textId}>{t('products.removal.heir')}</span>} className="prod-heirs">
          {[...others.map((p) => ({ value: p.product_id as number | 'none', name: p.name })), { value: 'none' as const, name: null }].map(
            ({ value, name }) => (
              <label key={value} className="prod-heir">
                <input type="radio" name={group} checked={heir === value} onChange={() => setPicked(value)} />
                {name === null ? (
                  <span>{t('products.removal.none')}</span>
                ) : (
                  <span lang="sv" translate="no">
                    {name}
                  </span>
                )}
              </label>
            ),
          )}
        </Fieldset>
      ) : (
        <p id={textId} className="prod-text">
          {isDefault ? t('products.removal.only') : t('products.removal.other')}
        </p>
      )}
      {offId ? (
        <p id={offId} className="prod-text">
          {t('products.removal.off')}
        </p>
      ) : null}
      <WriteAlert failure={failure} />
      <div className="sheet-actions">
        <Button variant="ghost" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" variant="accent" aria-busy={busy}>
          {t('products.remove')}
        </Button>
      </div>
    </form>
  )
}
