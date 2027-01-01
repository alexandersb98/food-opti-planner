import { act, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { ProductReview, ReviewIngredient } from '../../../api/types'
import { attribute, ingredient, product } from '../../../test-data'
import { OPEN_WAIT } from '../../stores/productRefresh'
import { toastStore } from '../../shell/toast'
import { fakeServer, mountApp, unitRoutes, type FakeReply, type FakeServer } from '../../test-app'

// Refresh prices on the Products page, and the quiet refresh when the app is
// opened, as the user meets them.

const REFRESH = 'POST /api/products/refresh'
const FIND = 'POST /api/products/find'
const REVIEW = 'GET /api/products/review'
const NOW = '2026-12-28T12:00:00Z'

// A day of another year is written with its year.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(NOW) })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const old = product({ product_id: 8, name: 'Old onion', is_default: true, removed_at: NOW })
const next = product({ product_id: 9, name: 'Fabel Gul Lök', status: 'suggested', fetched_at: null })
const onion: ReviewIngredient = {
  id: 1, name: 'Onion', unit: 'g', conversions: [], rejected_product_ids: [], no_product_needed: false,
  products: [old], products_searched: false, review_group: 'to_review',
}
const found: ReviewIngredient = { ...onion, products: [old, next], products_searched: true }

function review(fields: Partial<ProductReview> = {}, products = 64): ProductReview {
  const { to_review = [], to_replace = [] } = fields
  return {
    to_review, without_match: [], no_product: [], to_replace, sold_out: [], accepted: { products, never_read: 0, oldest: products ? '2026-12-14T12:00:00Z' : null },
    counts: { to_review: to_review.length + to_replace.length, without_match: 0, never_searched: 0, done: products - to_review.length - to_replace.length }, ...fields,
  }
}
const read = (fields: object): FakeReply => ({
  body: { done: 0, removed: 0, failed: [], remaining: 0, stopped: null, cutoff: NOW, rematch: [], ...fields },
})
const refusal = (status: number, type: string): FakeReply => ({ status, body: { detail: [{ loc: ['store'], type, msg: 'x' }] } })
const settle = () => act(async () => {
  await new Promise((resolve) => setTimeout(resolve, 0))
})

async function openPage(first: ProductReview, server: FakeServer = {}, health = {}) {
  let list = first
  let answered = 0
  const asked: { call: string; body: unknown; release: (reply: FakeReply) => void }[] = []
  const held = (call: string) => (body: unknown) => new Promise<FakeReply>((release) => asked.push({ call, body, release }))
  const calls = fakeServer({
    'GET /api/session': 204,
    'GET /api/health': { body: { database: true, ai_configured: true, store_configured: true, ...health } },
    ...unitRoutes(),
    [REVIEW]: () => ({ body: list }),
    [REFRESH]: held(REFRESH),
    [FIND]: held(FIND),
    ...server,
  })
  const app = await mountApp('/products')
  await screen.findByText(/^(nothing|\d+) to review$/, {}, { timeout: 5000 })
  await waitFor(() => expect(calls).toContain('GET /api/health'))
  await settle()
  async function answer(reply: FakeReply, then?: ProductReview) {
    await waitFor(() => expect(asked.length).toBeGreaterThan(answered))
    if (then) list = then
    asked[answered++]!.release(reply)
    await settle()
    await settle()
  }
  return { ...app, calls, asked, answer }
}

const place = () => screen.getByRole('group', { name: 'Refresh prices' })
const refresh = () => within(place()).getByRole<HTMLButtonElement>('button', { name: 'Refresh prices' })
const outcome = () => place().querySelector('.run-outcome')?.textContent
const count = () => place().querySelector('.run-count')?.textContent
const isProblem = () => place().querySelector('[data-problem]') !== null

test('how old the prices are, the progress, and the closing line', async () => {
  const page = await openPage(review())
  expect(place().textContent).toContain('The oldest price was checked on 14 Dec. Those over 7 days old are refreshed when you open the app; this reads all 64 now, in about 2 minutes, or more if Mathem is slow.')
  await page.user.click(refresh())
  expect(count()).toBe('Reading prices at Mathem…')
  await page.answer(read({ done: 10, remaining: 33 }))
  expect(count()).toBe('10 of 43 checked')
  expect(place().textContent).toContain('You can review meanwhile, or use the rest of the app. If you close this tab the refresh stops, and what it has read is kept.')
  await page.answer(read({ done: 33, removed: 1 }), review({ accepted: { products: 64, never_read: 0, oldest: NOW } }))
  expect(outcome()).toBe('43 products checked. 1 is no longer sold.')
  expect(isProblem()).toBe(false)
  expect(page.asked.map((a) => a.body)).toEqual([
    { force: true, cutoff: null, skip: [] }, { force: true, cutoff: NOW, skip: [] },
  ])
  expect(page.asked.every((a) => a.call === REFRESH)).toBe(true)
  await waitFor(() => expect(place().textContent).toContain('The oldest price was checked on 28 Dec.'))
})

test.each<[string, FakeReply, string, boolean]>([
  ['unreachable', read({ stopped: 'unreachable', remaining: 22 }), 'The refresh stopped, as Mathem can’t be reached. Try again later. 42 products checked. 1 is no longer sold. 22 remain: Refresh prices goes on with them.', true],
  ['blocked', read({ stopped: 'blocked', remaining: 22 }), 'The refresh stopped, as Mathem refuses the app for now. Wait a while before you try again. 42 products checked. 1 is no longer sold. 22 remain: Refresh prices goes on with them.', true],
  ['the last pages unreadable', read({ stopped: 'unreadable', failed: [5, 6], remaining: 20 }), 'The refresh stopped, as Mathem’s last pages couldn’t be read. Try again later. 42 products checked. 1 is no longer sold. 2 pages couldn’t be read, so those products keep the values they had. 20 remain: Refresh prices goes on with them.', true],
  ['only the last page unreadable', read({ stopped: 'unreadable', failed: [5] }), '42 products checked. 1 is no longer sold. 1 page couldn’t be read, so that product keeps the values it had.', false],
  ['turned off', refusal(503, 'store_not_configured'), 'The refresh stopped, as Mathem was turned off on the server. 42 products checked. 1 is no longer sold. 22 remain: Refresh prices goes on with them.', true],
  ['too slow', 504, 'The refresh stopped, as something went wrong on the server. The prices it was reading may still turn up in a while. 42 products checked. 1 is no longer sold.', true],
])('why it stopped, and how many remain: %s', async (_, reply, said, problem) => {
  const page = await openPage(review())
  await page.user.click(refresh())
  await page.answer(read({ done: 42, removed: 1, remaining: 22 }))
  await page.answer(reply)
  expect(outcome()).toBe(said)
  expect(isProblem()).toBe(problem)
})

test.each([
  ['no page read', read({ failed: [1, 2], stopped: 'unreadable', remaining: 62 })],
  ['every page gone', read({ stopped: 'unreadable', remaining: 64 })],
])('the site may have changed only when nothing was updated: %s', async (_, reply) => {
  const page = await openPage(review())
  await page.user.click(refresh())
  await page.answer(reply)
  expect(outcome()).toBe('The refresh stopped, as Mathem’s pages couldn’t be read. Mathem’s site may have changed. Every product keeps the values it had.')
  expect(isProblem()).toBe(true)
})

test('another tab is at it: that is no error', async () => {
  const page = await openPage(review())
  await page.user.click(refresh())
  await page.answer(refusal(409, 'already_running'))
  expect(outcome()).toBe('Products are already being searched for or refreshed, in another tab or when the app was opened there. What that reads is kept. Try again in a few minutes.')
  expect(isProblem()).toBe(false)
})

test('Stop finishes the pages on their way', async () => {
  const page = await openPage(review())
  await page.user.click(refresh())
  await page.user.click(within(place()).getByRole('button', { name: 'Stop' }))
  expect(place().textContent).toContain('Those being read now are finished first, and kept.')
  await page.answer(read({ done: 10, remaining: 54 }))
  expect(outcome()).toBe('Stopped. 10 products checked. 54 remain: Refresh prices goes on with them.')
})

test('a product no longer sold: its ingredient is listed with the warning, and replacements are searched for', async () => {
  const page = await openPage(review())
  await page.user.click(refresh())
  await page.answer(read({ done: 64, removed: 1, rematch: [1] }), review({ to_replace: [onion] }))
  expect(outcome()).toBe('64 products checked. 1 is no longer sold. See No longer sold, below.')
  await waitFor(() => expect(page.asked).toHaveLength(2))
  expect(page.asked[1]).toMatchObject({ call: FIND, body: { ingredient_ids: [1], skip: [] } })
  const section = await screen.findByRole('region', { name: 'No longer sold' })
  expect(section.textContent).toContain('Old onion is no longer sold at Mathem.')
  expect(section.querySelector('.rev-lead')!.textContent).toBe('Replacements turn up here as they are found.')
  await page.answer({ body: { done: 1, with_suggestions: 1, failed: [], remaining: 0, stopped: null } }, review({ to_replace: [found] }))
  expect(within(section).getByRole('radio', { name: 'Fabel Gul Lök' })).toBeDefined()
  expect(screen.getByRole('button', { name: 'Accept for Onion' })).toBeDefined()
})

test('a product the search finds to be sold after all: its row warns no more', async () => {
  const back = ingredient({ ...onion, conversions: [], products: [{ ...old, removed_at: null }], review_group: 'done' })
  const page = await openPage(review({ to_replace: [onion] }), { 'GET /api/ingredients': { body: [back] } })
  expect(document.querySelector('.rev-row .prod-warning')).not.toBeNull()
  await page.user.click(refresh())
  await page.answer(read({ done: 64 }), review())
  expect(await screen.findByText('Old onion is the default now')).toBeDefined()
  expect(document.querySelector('.rev-row .prod-warning')).toBeNull()
})

test('the closing line points to the lists only for what this run found', async () => {
  const other = { ...onion, id: 2, name: 'Leek' }
  const page = await openPage(review({ to_replace: [other] }))
  await page.user.click(refresh())
  // found and searched for before the page read the list again
  await page.answer(read({ done: 64, removed: 1, rematch: [1] }), review({ to_replace: [other], to_review: [found] }))
  expect(outcome()).toBe('64 products checked. 1 is no longer sold. See To review, below.')
})

test('it points to both lists, or to none', async () => {
  const leek = { ...onion, id: 2, name: 'Leek' }
  const page = await openPage(review({ to_review: [found] }))
  await page.user.click(refresh())
  await page.answer(read({ done: 64, removed: 2, rematch: [1, 2] }), review({ to_replace: [leek], to_review: [found] }))
  expect(outcome()).toBe('64 products checked. 2 are no longer sold. See No longer sold and To review, below.')
  await page.answer({ body: { done: 0, with_suggestions: 0, failed: [], remaining: 0, stopped: null } })
  await page.user.click(refresh())
  await page.answer(read({ done: 64, removed: 1 })) // the default of none
  expect(outcome()).toBe('64 products checked. 1 is no longer sold.')
})

test('an ingredient is under No longer sold or under Sold out, not both', async () => {
  const out = product({ product_id: 9, name: 'Fabel Gul Lök', is_default: true, availability: 'sold_out' })
  const replaced: ReviewIngredient = { ...onion, products: [out], products_searched: true, review_group: 'done' }
  const leek: ReviewIngredient = { ...replaced, id: 2, name: 'Leek' }
  const page = await openPage(review({ to_replace: [onion] }))
  await page.user.click(refresh())
  await page.answer(read({ done: 64 }), review({ sold_out: [replaced, leek] }))
  const section = await screen.findByRole('region', { name: 'Sold out' })
  expect(within(section).getAllByRole('listitem').map((li) => li.querySelector('h3')!.textContent)).toEqual(['Leek'])
  expect(within(screen.getByRole('region', { name: 'No longer sold' })).getAllByRole('heading', { name: 'Onion' })).toHaveLength(1)
})

test('products whose page was never read are counted beside the oldest price', async () => {
  await openPage(review({ accepted: { products: 64, never_read: 2, oldest: NOW } }))
  expect(place().textContent).toContain('The oldest price was checked on 28 Dec. The pages of 2 products have not been read yet. Those over')
})

test('what may be stored after the end is looked for when the user comes back to the page', async () => {
  const page = await openPage(review())
  await page.user.click(refresh())
  await page.answer(504)
  const reads = () => page.calls.filter((call) => call === REVIEW).length
  const before = reads()
  act(() => void document.dispatchEvent(new Event('visibilitychange')))
  await waitFor(() => expect(reads()).toBe(before + 1))
})

test('a row that was changed somewhere else no longer warns, as what it knew is out of date', async () => {
  const page = await openPage(review({ to_review: [found] }))
  const warning = () => document.querySelector('.rev-row .prod-warning')
  expect(warning()).not.toBeNull()
  await page.user.click(refresh())
  await page.answer(read({ done: 64 }), review())
  expect(await screen.findByText(/^Changed somewhere else/)).toBeDefined()
  expect(warning()).toBeNull()
})

test('without AI it waits as never searched, and the page says what to do', async () => {
  const page = await openPage(review(), {}, { ai_configured: false })
  expect(refresh().disabled).toBe(false)
  await page.user.click(refresh())
  await page.answer(read({ done: 64, removed: 1, rematch: [1] }), review({ to_replace: [onion] }))
  await settle()
  expect(page.asked).toHaveLength(1)
  expect(screen.getByRole('region', { name: 'No longer sold' }).querySelector('.rev-lead')!.textContent).toBe('Use Search again to find a replacement.')
})

test('with Mathem off the button is disabled and says why', async () => {
  await openPage(review(), {}, { store_configured: false })
  await waitFor(() => expect(refresh().disabled).toBe(true))
  expect(document.getElementById(refresh().getAttribute('aria-describedby')!)!.textContent).toBe('Prices stay as they were last read, as Mathem is turned off.')
})

test('without products there is nothing to refresh, and no button', async () => {
  await openPage(review({}, 0))
  expect(screen.queryByRole('group', { name: 'Refresh prices' })).toBeNull()
})

test('it goes on while the user is elsewhere, who is told when it ends', async () => {
  const page = await openPage(review())
  await page.user.click(refresh())
  await act(() => page.router.navigate('/tags'))
  await page.answer(read({ done: 64 }))
  expect(await screen.findByText('The prices have been checked. See Products.')).toBeDefined()
})

test.each<[string, FakeReply, string]>([
  ['only the last page couldn’t be read', read({ done: 63, failed: [5], stopped: 'unreadable' }), 'The prices have been checked. See Products.'],
  ['it stopped', read({ done: 10, stopped: 'blocked', remaining: 54 }), 'The refresh of prices stopped. See Products.'],
])('elsewhere the user is told the same as on the page: %s', async (_, reply, said) => {
  const page = await openPage(review())
  await page.user.click(refresh())
  await act(() => page.router.navigate('/tags'))
  await page.answer(reply)
  expect(await screen.findByText(said)).toBeDefined()
})

// --- on opening the app ----------------------------------------------------------

const wait = (ms: number) => act(() => new Promise((resolve) => setTimeout(resolve, ms)))

test('on opening, what is due is refreshed without a word, whatever is on the page', async () => {
  const heard = vi.fn()
  const page = await openPage(review({ to_review: [found] }))
  const stop = toastStore.subscribe(heard)
  await wait(OPEN_WAIT)
  expect(page.asked.map((a) => a.body)).toEqual([{ force: false, cutoff: null, skip: [] }])
  expect(count()).toBeUndefined()
  await page.answer(read({ done: 3, removed: 1, remaining: 2 }), review({ to_review: [found], accepted: { products: 64, never_read: 0, oldest: NOW } }))
  await page.answer(read({ failed: [2], stopped: 'unreadable' }))
  expect(outcome()).toBeUndefined()
  expect(heard).not.toHaveBeenCalled()
  // the page has the new prices all the same
  await waitFor(() => expect(place().textContent).toContain('checked on 28 Dec'))
  stop()
})

test('Refresh prices during the quiet refresh counts what that has read, as the page promised all', async () => {
  const page = await openPage(review())
  await wait(OPEN_WAIT)
  await waitFor(() => expect(page.asked).toHaveLength(1))
  await page.user.click(refresh())
  expect(count()).toBe('Waiting for another search or refresh…')
  await page.answer(read({ done: 10, removed: 1, remaining: 4, rematch: [1] }), review({ to_replace: [onion] }))
  await page.answer(read({ done: 10, remaining: 44 }))
  expect(count()).toBe('20 of 64 checked')
  expect(place().querySelector('[role=status]')!.textContent).toBe('20 of 64 checked')
  await page.answer(read({ done: 44, removed: 1 }))
  expect(outcome()).toBe('64 products checked. 2 are no longer sold. See No longer sold, below.')
})

test.each([
  ['refused', refusal(409, 'already_running')],
  ['logged out', 401],
  ['the server failed', 500],
])('on opening, a refresh that fails leaves an ingredient being edited alone: %s', async (_, reply) => {
  const now = ingredient({ id: 3, name: 'Onion', values: [{ attribute_id: 1, value: '1.2' }] })
  let sent = 0
  fakeServer({
    'GET /api/session': 204,
    'GET /api/health': { body: { database: true, ai_configured: true, store_configured: true } },
    ...unitRoutes(),
    'GET /api/attributes': { body: [attribute({ id: 1, name: 'Protein', unit: 'g', decimals: 1 })] },
    'GET /api/tags': { body: [] },
    'GET /api/ingredients': { body: [now] },
    'GET /api/ingredients/3': { body: now },
    [REFRESH]: () => {
      sent += 1
      return reply
    },
  })
  const app = await mountApp('/ingredients/3')
  const box = await screen.findByRole<HTMLInputElement>('textbox', { name: 'Protein' }, { timeout: 5000 })
  await app.user.clear(box)
  await app.user.type(box, '7.5')
  await wait(OPEN_WAIT)
  await waitFor(() => expect(sent).toBe(1))
  await settle()
  expect(app.router.state.location.pathname).toBe('/ingredients/3')
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Protein' }).value).toBe('7.5')
  expect(screen.queryByRole('alert')).toBeNull()
})

test('on the login page nothing is refreshed; after logging in it is', async () => {
  let session = 401
  const sent: string[] = []
  const calls = fakeServer({
    'GET /api/session': () => session,
    'GET /api/health': { body: { database: true, ai_configured: true, store_configured: true } },
    'POST /api/login': () => {
      session = 204
      return 204
    },
    [REFRESH]: () => {
      sent.push(REFRESH)
      return read({})
    },
  })
  const app = await mountApp('/tags')
  await waitFor(() => expect(app.router.state.location.pathname).toBe('/login'))
  await wait(OPEN_WAIT + 100)
  expect(calls).not.toContain('GET /api/health')
  await app.user.type(screen.getByLabelText(/password/i), 'x{Enter}')
  await waitFor(() => expect(app.router.state.location.pathname).toBe('/tags'))
  await wait(OPEN_WAIT + 100)
  expect(sent).toHaveLength(1)
})
