import { useId } from 'react'
import type { IngredientProduct } from '../../../api/types'
import { conversionPrice, priceUse, productPage, smallMoney } from '../../../products'
import { useUnits } from '../../hooks/useUnits'
import { useT } from '../../i18n/i18n'
import type { Food } from '../../stores/reviewAnswers'
import { Button } from '../../ui/button/Button'
import { usePieceWords } from '../ingredient/pieceWords'
import { ProductFacts } from '../ingredient/ProductFacts'

/** The suggestions, the best first, as radio buttons: the whole line chooses,
 * apart from the link to the store. */
export function Options({
  food,
  options,
  chosen,
  disabled,
  onChoose,
}: {
  food: Food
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
export function Conversion({
  food,
  product,
  agreed,
  disabled,
  storeOff,
  onAgree,
  onChange,
}: {
  food: Food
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
  const use = units.units.length > 0 ? priceUse(units, food, product, null) : null
  if (conversion) {
    // Without it the ingredient's own conversions may do.
    const isNeeded = use === null || use.kind === 'unusable'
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
          {agreed ? `${said} ${pieceWords(product, unit)}`.trim() : t(isNeeded ? 'review.unticked' : 'review.untickedStill')}
        </p>
        {storeOff ? null : (
          <Button variant="text-plain" className="rev-change" aria-label={t('review.changeOf', { name: food.name })} onClick={onChange}>
            {t('review.change')}
          </Button>
        )}
      </div>
    )
  }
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

/** That the store no longer sells the product in use, which an accepted one
 * can replace. It stays while the answer is given, so the row keeps its height. */
export function NoLongerSold({ product, inUse }: { product: IngredientProduct; inUse: boolean }) {
  const t = useT()
  const [before, after] = t('review.toReplace.warning', { name: '\n' }).split('\n')
  return (
    <p className="prod-warning rev-gone">
      <span>
        {before}
        <span lang="sv" translate="no">
          {product.name}
        </span>
        {after} <span data-hidden={!inUse || undefined}>{t('review.toReplace.inUse')}</span>
      </span>
    </p>
  )
}
