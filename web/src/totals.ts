import type { Attribute, Ingredient, Total } from './api/types'
import { add, fraction, ONE, times, type Fraction } from './fractions'

// A recipe's per-portion totals, worked out in the editor as the user types
// (C2): the whole recipe's lines, each in its ingredient's own unit, summed,
// divided by the servings. Exact, with the server's rounding, so the editor
// and the recipe list always show the same numbers. Which value counts for an
// ingredient is the server's to decide (`values_in_use`).

const ZERO: Fraction = { num: 0n, den: 1n }

/** Rounded to `decimals` places, half away from zero, without trailing
 * zeros: "233", "10.1", "-0.01". */
export function rounded({ num, den }: Fraction, decimals: number): string {
  const scale = 10n ** BigInt(decimals)
  const magnitude = num < 0n ? -num : num
  const units = (2n * magnitude * scale + den) / (2n * den)
  if (units === 0n) return '0'
  const digits = units.toString().padStart(decimals + 1, '0')
  const whole = digits.slice(0, digits.length - decimals)
  const after = digits.slice(digits.length - decimals).replace(/0+$/, '')
  return `${num < 0n ? '-' : ''}${whole}${after ? `.${after}` : ''}`
}

/** An amount of an ingredient, as typed: a plain decimal number, in `unit`
 * (empty or missing: the ingredient's own). */
export type Amount = { ingredient: Ingredient; amount: string; unit?: string }

/** What one of `unit` makes of the ingredient's own unit, or null when it
 * doesn't convert (`lineFactor`). */
export type FactorOf = (ingredient: Ingredient, unit: string) => Fraction | null

/** Each attribute's total for one portion, by attribute id, as the server
 * answers it (`_total` in `server/api/recipes.py`): amount (in the
 * ingredient's own unit, by `factorOf`) times the value in use, summed over
 * all lines (amounts are for the whole recipe) and divided by `servings`
 * once; the part of it that is generic, and the ingredients that are generic
 * or missing. A missing value counts as 0; a line that doesn't convert counts
 * 0 and marks nothing. */
export function portionTotals(
  items: readonly Amount[],
  attributes: readonly Attribute[],
  servings = 1,
  factorOf: FactorOf = () => ONE,
) {
  const lines = items.flatMap(({ ingredient, amount, unit = '' }) => {
    const factor = factorOf(ingredient, unit)
    return factor ? [{ ingredient, amount: times(fraction(amount), factor) }] : []
  })
  const totals = new Map<number, Total>()
  for (const attribute of attributes) {
    let sum = ZERO
    let genericSum = ZERO
    const generic = new Set<number>()
    const missing = new Set<number>()
    for (const { ingredient, amount } of lines) {
      const value = ingredient.values_in_use.find((v) => v.attribute_id === attribute.id)
      // The server leaves a missing value out, unless it says why.
      if (!value || value.num === null || value.den === null) {
        missing.add(ingredient.id)
        continue
      }
      const part = times(amount, { num: BigInt(value.num), den: BigInt(value.den) })
      sum = add(sum, part)
      if (value.origin === 'generic') {
        generic.add(ingredient.id)
        genericSum = add(genericSum, part)
      }
    }
    const perPortion = ({ num, den }: Fraction) => rounded({ num, den: den * BigInt(servings) }, attribute.decimals)
    totals.set(attribute.id, {
      attribute_id: attribute.id,
      value: perPortion(sum),
      generic: perPortion(genericSum),
      generic_ingredient_ids: [...generic],
      missing_ingredient_ids: [...missing],
    })
  }
  return totals
}

/** The ingredients whose lines count in the totals: those that convert. One of
 * them that a total marks neither generic nor missing has a product's value. */
export function countedIngredients(items: readonly Amount[], factorOf: FactorOf): ReadonlySet<number> {
  return new Set(items.flatMap(({ ingredient, unit = '' }) => (factorOf(ingredient, unit) ? [ingredient.id] : [])))
}

/** Whether nothing is known of a total: ingredients miss the value, no product
 * counts and the total is 0. Printed as a number it would look like a real 0,
 * such as a free dish. */
export function nothingKnown(
  value: string,
  marks: { missingIngredients: readonly unknown[]; fromProduct: boolean },
): boolean {
  return marks.missingIngredients.length > 0 && !marks.fromProduct && fraction(value).num === 0n
}

/** A plain decimal number rounded to at most `decimals` places, half away
 * from zero, without trailing zeros: "270.004" to 2 places is "270". */
export function roundedText(text: string, decimals: number): string {
  return rounded(fraction(text), decimals)
}
