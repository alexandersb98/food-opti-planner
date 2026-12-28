import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { Steady } from './Steady'

// What is above a row on the Products page changes; jsdom has no layout, so
// the test says where each row is.

const HEIGHT = 100
let tops: Record<string, number>
let resized: () => void
const scrollBy = vi.fn()

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: () => void) {
      resized = callback
    }
    observe() {}
    disconnect() {}
  })
  vi.stubGlobal('scrollBy', scrollBy.mockReset())
  vi.stubGlobal('innerHeight', 800)
  vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) {
    return tops[this.id] ?? 0
  })
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(HEIGHT)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** Three rows after a head of 1000, seen from `scrollY` on. */
function open(scrollY: number) {
  tops = { a: 1000, b: 1100, c: 1200 }
  vi.stubGlobal('scrollY', scrollY)
  const view = render(
    <Steady>
      <div className="cover">
        <button>Find</button>
      </div>
      {['a', 'b', 'c'].map((id) => (
        <div key={id} id={id} className="rev-row">
          <button>{id}</button>
        </div>
      ))}
    </Steady>,
  )
  resized()
  return view
}
const scrolled = () => scrollBy.mock.calls.map(([to]) => (to as ScrollToOptions).top)

test('what changes above the first row in sight is scrolled away, once', () => {
  open(1150) // b is partly in sight
  tops = { a: 1000, b: 1132, c: 1232 }
  resized()
  resized()
  expect(scrolled()).toEqual([32])
})

test('what changes below it is left alone', () => {
  open(1050)
  tops = { a: 1000, b: 1100, c: 1300 }
  resized()
  expect(scrolled()).toEqual([])
})

test('the row in use is kept in place rather than the first in sight', () => {
  open(1050)
  act(() => screen.getByRole('button', { name: 'c' }).focus())
  tops = { a: 1000, b: 1100, c: 1300 }
  resized()
  expect(scrolled()).toEqual([100])
})

test('a row in use that is out of sight doesn’t count', () => {
  open(1150)
  act(() => screen.getByRole('button', { name: 'a' }).focus())
  tops = { a: 1000, b: 1132, c: 1232 }
  resized()
  expect(scrolled()).toEqual([32])
})

test('with the head of the page in sight the rows still stay, but not at the very top', () => {
  open(300)
  tops = { a: 3900, b: 4000, c: 4100 }
  resized()
  expect(scrolled()).toEqual([2900])
  vi.stubGlobal('scrollY', 0)
  tops = { a: 100, b: 200, c: 300 }
  resized()
  tops = { a: 500, b: 600, c: 700 }
  resized()
  expect(scrolled()).toEqual([2900])
})

test('after an answer the focus goes to the next row, which moves up to it', () => {
  open(950)
  act(() => screen.getByRole('button', { name: 'a' }).focus())
  tops = { a: 1000, b: 1040, c: 1140 }
  act(() => screen.getByRole('button', { name: 'b' }).focus())
  resized()
  expect(scrolled()).toEqual([])
})

test('the browser’s own anchoring is off only while the page is open', () => {
  const anchoring = () => document.documentElement.style.getPropertyValue('overflow-anchor')
  const { unmount } = open(0)
  const during = anchoring()
  unmount()
  expect([during, anchoring()]).toEqual(['none', ''])
})
