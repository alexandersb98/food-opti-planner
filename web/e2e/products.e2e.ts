import { expect, test, type Locator, type Page } from '@playwright/test'
import type { FoundProducts, IngredientProduct, ReviewIngredient } from '../src/api/types'

// The Products page keeps its rows still on the screen while what is above
// them changes (Steady.tsx), which only a browser's layout can show. The API
// is answered here, so nothing is stored and no login is needed.

const food = (id: number, name: string, products: ReviewIngredient['products'] = []): ReviewIngredient => ({
  id, name, unit: 'g', conversions: [], rejected_product_ids: [], no_product_needed: false, products,
  products_searched: true, review_group: products.length > 0 ? 'to_review' : 'without_match',
})
const suggestion = (id: number): IngredientProduct => ({
  product_id: id, store_id: String(id), name: 'Fabel', brand: '', pack_text: '200 g', pack_amount: '200', pack_unit: 'g',
  price: '4', unit_price: '20', unit_price_unit: 'kg', availability: 'available', url: `https://store.invalid/products/${id}/`,
  status: 'suggested', is_default: false, conversion: null, fetched_at: null, removed_at: null,
})
const suggested = (from: number, to: number) =>
  Array.from({ length: to - from }, (_, i) => food(from + i, `Found ${from + i}`, [suggestion(from + i)]))
const unmatched = Array.from({ length: 8 }, (_, i) => food(100 + i, `Plain ${i}`))

/** The page with `count` suggestions and eight ingredients without a match.
 * A run is going on; `answer` answers its call, with so many suggestions then,
 * and ends it if nothing remains. `first` is the ingredient at the top. */
async function open(page: Page, count: number, [first] = suggested(1, 2)) {
  let shown = count
  let answer!: (to: { count: number; remaining: number }) => void
  const review = () => {
    const to_review = suggested(1, shown + 1).map((found) => (found.id === 1 ? first : found))
    return {
      to_review, without_match: unmatched, no_product: [], to_replace: [], sold_out: [], accepted: { products: 0, never_read: 0, oldest: null },
      counts: { to_review: shown, without_match: 8, never_searched: 20, done: 0 },
    }
  }
  const replies: Record<string, () => unknown> = {
    'GET /api/health': () => ({ database: true, ai_configured: true, store_configured: true }),
    'GET /api/products/review': review,
    'GET /api/ingredients/1': () => first,
    'POST /api/products/find': async (): Promise<FoundProducts> => {
      const { count: next, remaining } = await new Promise<{ count: number; remaining: number }>((resolve) => (answer = resolve))
      const done = next - shown + 1
      shown = next
      return { done, with_suggestions: done, failed: [], remaining, stopped: null }
    },
  }
  await page.route('**/api/**', async (route) => {
    const call = `${route.request().method()} ${new URL(route.request().url()).pathname}`
    if (call === 'GET /api/session') return route.fulfill({ status: 204 })
    const reply = replies[call]
    return reply ? route.fulfill({ json: await reply() }) : route.fulfill({ status: 500, json: {} })
  })
  await page.goto('/products')
  await expect(row(page, 'Plain 0')).toBeVisible()
  await page.getByRole('button', { name: 'Find products' }).click()
  await expect(page.getByRole('progressbar')).toBeVisible()
  return {
    async answer(next: number, remaining = 0) {
      answer({ count: next, remaining })
      await expect(remaining > 0 ? page.locator('.run-count', { hasText: /^\d/ }) : page.locator('.run-outcome')).toBeVisible()
      await expect(page.locator('.rev-counts')).toContainText(next === 0 ? 'nothing to review' : `${next} to review`)
      await painted(page)
    },
  }
}

const row = (page: Page, name: string) => page.locator('.rev-row').filter({ has: page.getByRole('heading', { name, exact: true }) })
const top = (of: Locator) => of.evaluate((element) => element.getBoundingClientRect().top)
const bottom = (of: Locator) => of.evaluate((element) => element.getBoundingClientRect().bottom)
const painted = (page: Page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
async function scrollTo(page: Page, y: number) {
  await page.evaluate((to) => window.scrollTo({ top: to, behavior: 'instant' }), y)
  await painted(page)
}
const scrollY = (page: Page) => page.evaluate(() => window.scrollY)
/** Presses its edge, where there is nothing to press. */
const touch = (of: Locator) => of.click({ position: { x: 3, y: 3 } })
const heightOf = (of: Locator) => of.evaluate((element: HTMLElement) => element.offsetHeight)
/** Scrolls until the row's top is at `y` on the screen. */
const bringTo = async (page: Page, of: Locator, y: number) => scrollTo(page, (await scrollY(page)) + (await top(of)) - y)

async function staysPut(of: Locator, change: () => Promise<unknown>) {
  const before = await top(of)
  await change()
  expect(Math.abs((await top(of)) - before)).toBeLessThan(1.5)
}

test('rows that arrive above, in the middle of the page', async ({ page }) => {
  const run = await open(page, 3)
  await bringTo(page, row(page, 'Plain 1'), 200)
  await bringTo(page, row(page, 'Plain 0'), 60)
  await staysPut(row(page, 'Plain 1'), () => run.answer(13))
})

for (const [where, name, y] of [
  ['in the middle', 'Plain 0', 300],
  ['at the foot', 'Plain 7', null],
] as const) {
  test(`the run above ends and gets shorter, ${where} of the page`, async ({ page }) => {
    const run = await open(page, 3)
    if (y === null) await scrollTo(page, 100_000)
    else await bringTo(page, row(page, name), y)
    const height = await heightOf(page.locator('.rev'))
    await staysPut(row(page, name), () => run.answer(3))
    expect(await heightOf(page.locator('.rev'))).toBeLessThan(height)
  })
}

test('at the very top the head stays, unless a row is in use', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 1400 })
  const run = await open(page, 0)
  // the first answer makes the note above shorter, and here nothing can be scrolled for that
  await run.answer(0, 10)
  await touch(row(page, 'Plain 1'))
  expect(await scrollY(page)).toBe(0)
  await staysPut(row(page, 'Plain 1'), () => run.answer(10, 5))
})

test('at the very top with no row in use nothing is scrolled', async ({ page }) => {
  const run = await open(page, 0)
  await run.answer(10)
  expect(await scrollY(page)).toBe(0)
})

test('a row that was touched stays rather than the first in sight', async ({ page }) => {
  const run = await open(page, 3)
  await bringTo(page, row(page, 'Found 3'), 100)
  await touch(row(page, 'Plain 0'))
  await staysPut(row(page, 'Plain 0'), () => run.answer(13))
})

for (const [what, width, seen, stays] of [
  ['hidden behind the masthead', 390, -10, 'Found 2'],
  // on a wide screen the page doesn't start at the very top of the document
  ['partly in sight', 1280, 20, 'Found 1'],
] as const) {
  test(`an answer fails on a row ${what}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    await open(page, 3)
    let fail!: () => void
    const failing = new Promise<void>((resolve) => (fail = resolve))
    await page.route('**/api/ingredients/1/**', async (route) => {
      await failing
      await route.fulfill({ status: 500, json: {} })
    })
    const answered = row(page, 'Found 1')
    await answered.getByRole('button', { name: /^Accept/ }).click()
    await page.locator('.standfirst').click() // so that no row is in use
    await painted(page)
    const masthead = await heightOf(page.locator('.masthead')) // it sticks to the top of the screen
    await scrollTo(page, (await scrollY(page)) + (await bottom(answered)) - masthead - seen)
    const height = await heightOf(answered)
    await staysPut(row(page, stays), async () => {
      fail()
      await expect.poll(() => heightOf(answered)).toBeGreaterThan(height)
      await painted(page)
    })
  })
}

test('a row keeps its height when its product is replaced, though it warns of less', async ({ page }) => {
  const old: IngredientProduct = { ...suggestion(50), name: 'Old', status: 'accepted', is_default: true, removed_at: '2026-12-20T12:00:00Z' }
  await open(page, 3, [{ ...food(1, 'Found 1', [old, suggestion(1)]), review_group: 'to_review' }])
  await page.route('**/api/ingredients/1/products', (route) => {
    const products = [{ ...suggestion(1), status: 'accepted', is_default: true }, { ...old, is_default: false }]
    return route.fulfill({ json: { ...food(1, 'Found 1'), products, review_group: 'done' } })
  })
  const replaced = row(page, 'Found 1')
  const inUse = replaced.getByText('Its last known values stay in use')
  await expect(inUse).toBeVisible()
  const height = await heightOf(replaced)
  await replaced.getByRole('button', { name: /^Accept/ }).click()
  await page.getByRole('button', { name: 'Make this the default' }).click()
  await expect(replaced.locator('.rev-answer')).toHaveText('Accepted')
  await expect(inUse).toBeHidden()
  await expect(replaced.getByText('is no longer sold at Mathem')).toBeVisible()
  expect(await heightOf(replaced)).toBe(height)
})
