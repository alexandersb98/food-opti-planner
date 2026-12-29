import type { ProductHit } from '../../../api/types'
import { packCount } from '../../../products'
import { useUnits } from '../../hooks/useUnits'
import { useT } from '../../i18n/i18n'

/** Says what the store's "1 st" is: one of those the pack counts, or the
 * piece as it is sold, which can be a whole bag. Empty for any other unit. */
export function usePieceWords() {
  const t = useT()
  const { findUnit, ratio } = useUnits()
  return (product: ProductHit, unit: string): string => {
    if (findUnit(unit)?.category !== null) return ''
    const count = packCount(ratio, product, unit)
    return count === null ? t('products.pieceMeans') : t('products.pieceCounted', { n: count })
  }
}
