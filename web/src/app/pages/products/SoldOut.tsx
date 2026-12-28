import { useId } from 'react'
import { Link } from 'react-router'
import { shortDay } from '../../../dates'
import { defaultProduct } from '../../../products'
import { useLocale, useT } from '../../i18n/i18n'
import type { Food } from '../../stores/reviewAnswers'
import { ProductName } from '../ingredient/ProductFacts'

/** The ingredients whose default is sold out. It stays in use, so there is
 * nothing to answer: another product is found on the ingredient's page. */
export function SoldOut({ foods }: { foods: readonly Food[] }) {
  const t = useT()
  const { locale } = useLocale()
  const headId = useId()
  if (foods.length === 0) return null
  return (
    <section className="rev-section" aria-labelledby={headId}>
      <h2 id={headId} className="rev-section-title">
        {t('review.soldOut.title')}
      </h2>
      <p className="rev-lead">{t('review.soldOut.lead')}</p>
      <ul className="rev-list">
        {foods.map((food) => {
          const product = defaultProduct(food)
          return (
            <li key={food.id} className="rev-out">
              <h3 className="rev-name">
                <Link to={`/ingredients/${food.id}`}>{food.name}</Link>
              </h3>
              {product ? (
                <div>
                  <ProductName product={product} />
                  {product.fetched_at ? <p className="prod-quiet">{t('products.checked', { date: shortDay(product.fetched_at, locale.code) })}</p> : null}
                </div>
              ) : null}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
