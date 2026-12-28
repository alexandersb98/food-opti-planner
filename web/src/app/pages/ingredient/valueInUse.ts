import type { Attribute, CatalogueUnit, Ingredient } from '../../../api/types'
import { fraction, same } from '../../../fractions'
import { typedNumber } from '../../../numbers'
import { roundedText } from '../../../totals'
import type { Translate } from '../../../translator'
import type { Draft } from './ingredientDraft'

// What a value's field says below it when the ingredient has a product: the
// product's value, which counts instead of the field's, or why it can't be
// used and the conversion that would fix it. A value of the ingredient's own
// that counts, or none at all, is what the field shows already.

type FindUnit = (text: string) => CatalogueUnit | undefined

/** The text below the attribute's field, or null when the field's own value is
 * the one in use (or there is none) and nothing is wrong with a product's. */
export function inUseText(
  t: Translate,
  findUnit: FindUnit,
  stored: Ingredient,
  draft: Pick<Draft, 'unit' | 'basis'>,
  attribute: Attribute,
): string | null {
  const inUse = stored.values_in_use.find((v) => v.attribute_id === attribute.id)
  if (inUse?.problem) return problemText(t, findUnit, stored, attribute, inUse.problem)
  if (inUse?.origin !== 'product' || inUse.value === null) return null
  const amount = `${shown(inUse.value, attribute.decimals)} ${attribute.unit}`.trim()
  return t('ingredients.fromProduct', {
    // The value is per the stored basis: say so once the fields say another.
    value: isStoredBasis(stored, draft)
      ? amount
      : t('ingredients.perStored', { value: amount, basis: stored.basis, unit: stored.unit }),
    product: stored.products.find((product) => product.is_default)?.name ?? '',
  })
}

function problemText(
  t: Translate,
  findUnit: FindUnit,
  stored: Ingredient,
  attribute: Attribute,
  { from_unit: from, to_unit: to }: { from_unit: string; to_unit: string },
): string {
  if (!from) return t('ingredients.productPriceNoUnit')
  // The product's unit is not the attribute's: no conversion of food helps.
  if (to !== stored.unit) return t('ingredients.productUnitUnusable', { from, to })
  const key = attribute.is_price ? 'ingredients.productPriceUnusable' : 'ingredients.productValueUnusable'
  return t(key, { from, to, unit: unitToAsk(findUnit, from, to), own: to })
}

/** The unit to ask the conversion in: one a person can answer for ("1 dl = …
 * g", "1 kg = … st") that the product's converts to. */
function unitToAsk(findUnit: FindUnit, unit: string, own: string): string {
  const category = findUnit(unit)?.category
  if (category === 'mass') return 'kg'
  if (category === 'volume') return findUnit(own)?.symbol === 'g' ? 'dl' : 'l'
  return unit
}

function isStoredBasis(stored: Ingredient, draft: Pick<Draft, 'unit' | 'basis'>): boolean {
  const basis = typedNumber(draft.basis)
  return basis !== null && draft.unit.trim() === stored.unit && same(fraction(basis), fraction(stored.basis))
}

/** Rounded as the attribute is, but to two figures at least: a price per 1 g
 * is not "0 kr". */
function shown(value: string, decimals: number): string {
  const zeros = /^-?0*\.(0*)[1-9]/.exec(value)?.[1].length
  return roundedText(value, zeros === undefined ? decimals : Math.max(decimals, zeros + 2))
}
