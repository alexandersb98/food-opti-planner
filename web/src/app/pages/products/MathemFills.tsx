import { Link } from 'react-router'
import { MATHEM_PAGE, useMathemMapping } from '../../hooks/useMathemMapping'
import { useT } from '../../i18n/i18n'

/** Which attributes the products' prices and nutrition fill, and where to
 * choose that. */
export function MathemFills({ list }: { /** The page's list: read again, so is this. */ list: unknown }) {
  const t = useT()
  const mapping = useMathemMapping(list)
  if (!mapping) return null
  const { price, nutrition } = mapping
  return (
    <p className="rev-fills">
      {price === undefined ? null : `${price === null ? t('review.fills.noPrice') : t('review.fills.price', { attribute: price })} `}
      {t(nutrition ? 'review.fills.nutrition' : 'review.fills.noNutrition')} <Link to={MATHEM_PAGE}>{t('review.fills.choose')}</Link>
    </p>
  )
}
