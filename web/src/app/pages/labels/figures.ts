import { fraction } from '../../../fractions'
import { rounded } from '../../../totals'

// Jev's numbers as they are shown, and as the server compares them: rounded
// half up on the number as written (`percent` and `one_decimal` in
// `server/label_answers.py`).

/** One near 0 is written with an exponent, which `fraction` doesn't read. */
const exact = (number: number) => fraction(number < 0.001 ? '0' : String(number))

/** A probability in whole percents: "91 %". */
export function percentText(probability: number): string {
  const { num, den } = exact(probability)
  return `${rounded({ num: num * 100n, den }, 0)} %`
}

/** A score to one decimal: "2.0". */
export function scoreText(score: number): string {
  const text = rounded(exact(score), 1)
  return text.includes('.') ? text : `${text}.0`
}
