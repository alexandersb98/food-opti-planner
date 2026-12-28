import type { CatalogueUnit, Conversion, Ingredient, IngredientProduct, ProductHit } from './api/types'
import { fraction, ONE, over, same, type Fraction } from './fractions'
import { lineFactor, type Ratio } from './lineUnits'
import { rounded, roundedText } from './totals'

// What a store's product says and what it lacks, for the screens that show
// one: its numbers in the app's formats, and how its price reaches the
// ingredient's own unit. The value in use is the server's to decide
// (`server/values_in_use.py`); a search's hit has none yet, so what to ask
// before it is accepted is worked out here by the same order of prices.

/** The unit catalogue's lookups (`useUnits()`), given as a parameter so that
 * this file needs no store. */
interface Units {
  ratio: Ratio
  findUnit: (text: string) => CatalogueUnit | undefined
}

/** Money with two decimals: "4" is "4.00" and "19.755" is "19.76". */
export function money(amount: string): string {
  const [whole, cents = ''] = roundedText(amount, 2).split('.')
  return `${whole}.${cents.padEnd(2, '0')}`
}

/** The pack's size as the app writes amounts ("1.5 kg"), or the store's own
 * words when no size could be read from them. */
export function packSize(product: Pick<ProductHit, 'pack_amount' | 'pack_unit' | 'pack_text'>): string {
  return product.pack_amount && product.pack_unit ? `${product.pack_amount} ${product.pack_unit}` : product.pack_text
}

/** The product's page, if its address is a web page's: it is the store's
 * text, so nothing else becomes a link. */
export function productPage(product: Pick<ProductHit, 'url'>): string | null {
  return /^https:\/\//i.test(product.url) ? product.url : null
}

/** The units of a product's prices, the pack's first; none for a pack of
 * unknown size without a price per unit. */
export type Priced = Pick<ProductHit, 'pack_amount' | 'pack_unit' | 'unit_price' | 'unit_price_unit'>

function priceUnits(product: Priced): string[] {
  const units: string[] = []
  if (product.pack_amount && product.pack_unit) units.push(product.pack_unit)
  if (product.unit_price && product.unit_price_unit) units.push(product.unit_price_unit)
  return units
}

type Stored = Pick<Conversion, 'unit' | 'factor'>
type Food = Pick<Ingredient, 'unit'> & { conversions: readonly Stored[] }

export type PriceUse =
  /** A price converts, and nothing about it needs a second look. */
  | { kind: 'fine' }
  /** No price converts. `unit` is the first price's, or "" when there is
   * none, so that no conversion helps. */
  | { kind: 'unusable'; unit: string }
  /** The price is per piece and nothing else can tell how big the store's
   * piece is: one `unit` is taken to be `factor` of the ingredient's own.
   * `fix` is the unit a conversion on the product can correct it with.
   * With `own` the ingredient is itself counted in pieces, and nothing says
   * how many the store's one holds. */
  | { kind: 'piece'; unit: string; factor: string; fix: string | null; own: boolean }

/** How the product's price reaches the ingredient's own unit, in the server's
 * order: the pack's price, then the unit price, by the catalogue and the
 * product's own `conversion`; then both by the ingredient's conversions. */
export function priceUse(
  { ratio, findUnit }: Units,
  ingredient: Food,
  product: Priced,
  conversion: Stored | null,
): PriceUse {
  const units = priceUnits(product)
  const own = productConversions(ratio, ingredient, conversion)
  const matched = conversion ? [conversion] : []
  const isMeasured = (unit: string) => findUnit(unit)?.category != null
  const isCounted = (unit: string) => findUnit(unit)?.category === null
  for (const conversions of [matched, own]) {
    for (const unit of units) {
      if (!lineFactor(ratio, { unit: ingredient.unit, conversions }, unit)) continue
      const byProduct = conversion !== null && same(ratio(unit, conversion.unit), ONE)
      // A price by weight or volume that converts too is what the server
      // checks a price per piece against. (A price per litre counts there
      // only for a product in ml, which isn't known here: then say nothing.)
      const checked = units.some((u) => isMeasured(u) && lineFactor(ratio, { unit: ingredient.unit, conversions: own }, u))
      if (!isCounted(unit) || byProduct || checked) return { kind: 'fine' }
      const isOwn = same(ratio(unit, ingredient.unit), ONE)
      // A pack of ten says that its pieces are single ones.
      if (isOwn && packCount(ratio, product, unit)) return { kind: 'fine' }
      const factor = isOwn ? '1' : conversions.find((c) => same(ratio(unit, c.unit), ONE))!.factor
      return { kind: 'piece', unit, factor, fix: isOwn ? (units.find(isMeasured) ?? null) : unit, own: isOwn }
    }
  }
  return { kind: 'unusable', unit: units[0] ?? '' }
}

/** What the product costs per one of the ingredient's own unit by its own
 * `conversion`: the first of its prices that converts without the
 * ingredient's conversions, as the server takes it. Null when none does. */
export function conversionPrice({ ratio }: Pick<Units, 'ratio'>, own: string, product: Priced & Pick<ProductHit, 'price'>, conversion: Stored): Fraction | null {
  for (const unit of priceUnits(product)) {
    const factor = lineFactor(ratio, { unit: own, conversions: [conversion] }, unit)
    if (!factor || factor.num === 0n) continue
    const isPack = unit === product.pack_unit && product.pack_amount
    const price = isPack ? over(fraction(product.price), fraction(product.pack_amount!)) : fraction(product.unit_price!)
    return over(price, factor)
  }
  return null
}

/** A price that can be far below 0.01, such as per gram: two decimals, or as
 * many as it takes to be less than a tenth wrong ("0.07", "0.0153" is "0.015"). */
export function smallMoney(amount: Fraction): string {
  if (amount.num === 0n) return money('0')
  for (let decimals = 2; ; decimals++) {
    const text = rounded(amount, decimals)
    const { num, den } = over(fraction(text), amount)
    const off = num > den ? num - den : den - num
    if (off * 10n < den || decimals === 9) return decimals === 2 ? money(text) : text
  }
}

/** How many `unit`s the pack says it holds ("10 st" is 10), or null when it
 * holds one or doesn't say. One piece is then a single one; without a count
 * it is whatever the store sells as one, such as a whole bag. */
export function packCount(ratio: Ratio, product: Pick<Priced, 'pack_amount' | 'pack_unit'>, unit: string): string | null {
  const { pack_amount, pack_unit } = product
  if (!pack_amount || !pack_unit || !same(ratio(pack_unit, unit), ONE)) return null
  return Number(pack_amount) > 1 ? pack_amount : null
}

/** The product's own conversion before the ingredient's, in place of those it
 * converts with. */
function productConversions(ratio: Ratio, ingredient: Food, conversion: Stored | null): readonly Stored[] {
  if (!conversion) return ingredient.conversions
  return [conversion, ...ingredient.conversions.filter((c) => ratio(c.unit, conversion.unit) === null)]
}

/** The unit to ask a conversion in, for a product's `unit` that doesn't
 * convert: one a person can answer for ("1 dl = … g", "1 kg = … st") and
 * that the product's unit converts to; any other unit as it is. */
export function unitToAsk({ findUnit }: Pick<Units, 'findUnit'>, unit: string, own: string): string {
  const category = findUnit(unit)?.category
  if (category === 'mass') return 'kg'
  if (category === 'volume') return findUnit(own)?.symbol === 'g' ? 'dl' : 'l'
  return unit
}

/** The ingredient's product whose values count, if any. */
export function defaultProduct(ingredient: Pick<Ingredient, 'products'>): IngredientProduct | undefined {
  return ingredient.products.find((product) => product.is_default)
}

/** Whether the ingredient has the product as an accepted one. */
export function isAccepted(productId: number) {
  return ({ products }: Pick<Ingredient, 'products'>): boolean =>
    products.some((p) => p.product_id === productId && p.status === 'accepted')
}

/** Whether two conversions are the same, however the number is written. */
export function sameConversion(a: Stored | null, b: Stored | null): boolean {
  if (!a || !b) return a === b
  return a.unit === b.unit && same(fraction(a.factor), fraction(b.factor))
}
