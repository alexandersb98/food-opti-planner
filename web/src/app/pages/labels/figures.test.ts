import { expect, test } from 'vitest'
import { percentText, scoreText } from './figures'

test('a probability is a whole percent, rounded half up on the number as written', () => {
  // 0.145 * 100 is 14.499999999999998
  expect([0, 1e-7, 0.004, 0.005, 0.145, 0.575, 0.796, 0.9949, 1].map(percentText)).toEqual(
    ['0', '0', '0', '1', '15', '58', '80', '99', '100'].map((n) => `${n}\u00a0%`),
  )
})

test('a score has one decimal', () => {
  expect([0, 0.05, 1.25, 1.999, 2].map(scoreText)).toEqual(['0.0', '0.1', '1.3', '2.0', '2.0'])
})
