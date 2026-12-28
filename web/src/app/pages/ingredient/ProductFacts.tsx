import { Fragment } from 'react'
import type { ProductHit } from '../../../api/types'
import { money, packSize, productPage } from '../../../products'
import { useT } from '../../i18n/i18n'

/** A product's name, a link to its page at the store. All of it is the
 * store's text: shown as text, never as HTML. */
export function ProductName({ product }: { product: ProductHit }) {
  const t = useT()
  const page = productPage(product)
  const name = (
    <span lang="sv" translate="no">
      {product.name}
    </span>
  )
  if (!page) return <span className="prod-name">{name}</span>
  return (
    <a className="prod-name" href={page} target="_blank" rel="noreferrer">
      {name}
      <span className="visually-hidden"> {t('products.newTab')}</span>
    </a>
  )
}

/** "200 g · 4.00 kr · 20.00 kr/kg", and that it is not in stock. */
export function ProductFacts({ product }: { product: ProductHit }) {
  const t = useT()
  // Numbers keep their unit; a size that is the store's own words may break.
  const facts = [
    { text: packSize(product), nowrap: product.pack_amount !== null },
    { text: t('products.price', { price: money(product.price) }), nowrap: true },
  ].filter(({ text }) => text)
  if (product.unit_price && product.unit_price_unit) {
    facts.push({ text: t('products.unitPrice', { price: money(product.unit_price), unit: product.unit_price_unit }), nowrap: true })
  }
  return (
    <>
      <p className="prod-facts" translate="no">
        {facts.map(({ text, nowrap }, i) => (
          <Fragment key={i}>
            <span className={nowrap ? 'prod-fact' : undefined}>{i < facts.length - 1 ? `${text} ·` : text}</span>{' '}
          </Fragment>
        ))}
      </p>
      {product.availability === 'sold_out' ? <p className="prod-warning">{t('products.soldOut')}</p> : null}
      {product.availability === 'available_later' ? <p className="prod-quiet">{t('products.later')}</p> : null}
    </>
  )
}
