import type { Attribute, ResultItem } from './api/types'
import { over, fraction, type Fraction } from './fractions'
import { rounded } from './totals'

// What in a made plan's totals did not come from a real product, added up from
// its items' marks for a meal, a day or the whole plan. The marks don't add up
// exactly to the totals beside them: the planner rounds a portion before it
// multiplies. So nothing here compares the two.

/** The marks of one attribute's total. */
export interface PlanMarks {
  /** The generic part, exact: `genericPart` prints it. */
  generic: Fraction
  /** Each ingredient once, however many meals it is in. A plan keeps only
   * their names. */
  genericIngredients: { name: string }[]
  missingIngredients: { name: string }[]
  /** Whether a product's value counts in the total too, a 0 included: some
   * item has no mark. */
  fromProduct: boolean
}

/** Each attribute's marks over `items`, by the attribute's index. */
export function planMarks(items: readonly ResultItem[], attributes: readonly unknown[]): PlanMarks[] {
  const sums = attributes.map(() => ({
    generic: fraction('0'),
    genericNames: new Set<string>(),
    missingNames: new Set<string>(),
    marked: 0,
  }))
  for (const { ingredient, marks } of items) {
    for (const { attribute, origin, contribution } of marks) {
      const sum = sums[attribute]
      if (!sum) continue
      sum.marked += 1
      if (origin === 'missing') sum.missingNames.add(ingredient)
      else {
        sum.genericNames.add(ingredient)
        sum.generic = plus(sum.generic, fraction(contribution ?? '0'))
      }
    }
  }
  return sums.map(({ generic, genericNames, missingNames, marked }) => ({
    generic,
    genericIngredients: Array.from(genericNames, (name) => ({ name })),
    missingIngredients: Array.from(missingNames, (name) => ({ name })),
    fromProduct: marked < items.length,
  }))
}

/** The generic part as its total is printed: with the attribute's decimals,
 * and divided by `days` for a daily average. Rounded once, here. */
export function genericPart({ generic }: PlanMarks, { decimals }: Pick<Attribute, 'decimals'>, days = 1): string {
  return rounded(over(generic, fraction(String(days))), decimals)
}

/** The sum of two decimal numbers, over the larger of their denominators (both
 * are powers of ten), so that adding thousands doesn't make huge numbers. */
function plus(a: Fraction, b: Fraction): Fraction {
  if (a.den < b.den) return plus(b, a)
  return { num: a.num + b.num * (a.den / b.den), den: a.den }
}
