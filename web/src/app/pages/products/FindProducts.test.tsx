import { act, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import type { Ingredient, IngredientProduct, ProductReview, ReviewIngredient } from '../../../api/types'
import { ingredient, product } from '../../../test-data'
import { toastStore } from '../../shell/toast'
import { fakeServer, mountApp, unitRoutes, type FakeReply, type FakeServer } from '../../test-app'

// Find products on the Products page: the run, seen by who started it.

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const FIND = 'POST /api/products/find'
const REVIEW = 'GET /api/products/review'
const suggestion = (id: number, name: string): IngredientProduct => product({ product_id: id, name, status: 'suggested', fetched_at: null })
const food = (id: number, name: string, fields: Partial<ReviewIngredient> = {}): ReviewIngredient => ({
  id, name, unit: 'g', conversions: [], rejected_product_ids: [], no_product_needed: false,
  products: [suggestion(id * 10, `Fabel ${name}`)], products_searched: true, review_group: 'to_review', ...fields,
})
const unmatched = (id: number, name: string) => food(id, name, { products: [], review_group: 'without_match' })
const never = (id: number, name: string): Ingredient => ingredient({ id, name, products: [], products_searched: false, review_group: 'never_searched' })
const onion = food(1, 'Onion')
const egg = food(2, 'Egg')
const salt = unmatched(3, 'Salt')

function review(foods: ReviewIngredient[], never_searched: number, done = 0): ProductReview {
  const of = (group: string) => foods.filter((f) => f.review_group === group)
  const [to_review, without_match] = [of('to_review'), of('without_match')]
  return { to_review, without_match, no_product: [], to_replace: [], sold_out: [], accepted: { products: 0, never_read: 0, oldest: null }, counts: { to_review: to_review.length, without_match: without_match.length, never_searched, done } }
}
const found = (fields: object): FakeReply => ({ body: { done: 0, with_suggestions: 0, failed: [], remaining: 0, stopped: null, ...fields } })
const refusal = (status: number, type: string): FakeReply => ({ status, body: { detail: [{ loc: ['store'], type, msg: 'x' }] } })
const LEFT = 'Left over from the search'
const settle = () => act(async () => {
  await new Promise((resolve) => setTimeout(resolve, 0))
})

/** The page on a server whose list the test replaces, and whose calls of the
 * run it answers one by one. */
async function openPage(first: ProductReview, server: FakeServer = {}, health = {}) {
  let list = first
  let answered = 0
  const asked: { body: unknown; release: (reply: FakeReply) => void }[] = []
  const calls = fakeServer({
    'GET /api/session': 204,
    'GET /api/health': { body: { database: true, ai_configured: true, store_configured: true, ...health } },
    ...unitRoutes(),
    [REVIEW]: () => ({ body: list }),
    [FIND]: (body) => new Promise<FakeReply>((release) => asked.push({ body, release })),
    ...server,
  })
  const app = await mountApp('/products')
  await screen.findByText(/^(nothing|\d+) to review$/, {}, { timeout: 5000 })
  await waitFor(() => expect(calls).toContain('GET /api/health'))
  await settle()
  /** Answers the call on its way, the list being `next` from then on. */
  async function answer(reply: FakeReply, next?: ProductReview) {
    await waitFor(() => expect(asked.length).toBeGreaterThan(answered))
    if (next) list = next
    asked[answered++]!.release(reply)
    await settle()
    await settle()
  }
  return { ...app, calls, asked, answer }
}

const place = () => screen.getByRole('group', { name: 'Find products' })
const find = () => within(place()).getByRole<HTMLButtonElement>('button', { name: 'Find products' })
const names = (region: string) => within(screen.getByRole('region', { name: region })).getAllByRole('form').map((form) => form.querySelector('h3')!.textContent)
const counts = () => [...document.querySelectorAll('.rev-counts > li')].map((li) => li.textContent)
const outcome = () => place().querySelector('.run-outcome')?.textContent
const count = () => place().querySelector('.run-count')?.textContent
const told = () => within(place()).getByRole('status').textContent
const empty = () => document.querySelector('.empty-state')?.textContent
const leftOver = () => screen.getByRole('region', { name: LEFT }).querySelector('.rev-lead')?.textContent
const radio = (name: string) => screen.getByRole<HTMLInputElement>('radio', { name })

test('first use: what the button does and takes, then the run with its progress, and the list that grows', async () => {
  const page = await openPage(review([], 25), { 'GET /api/ingredients': { body: [never(8, 'Saffron')] } })
  expect(place().textContent).toContain('AI looks at Mathem for the 25 ingredients not searched for yet')
  expect(place().textContent).toContain('about 6 of the day’s AI calls')
  await page.user.click(find())
  // at once, before anything is known
  expect(within(place()).getByRole('progressbar').getAttribute('aria-valuenow')).toBeNull()
  expect(count()).toBe('Searching Mathem…')
  expect(place().textContent).toContain('If you close this tab the search stops, and what it has found is kept.')
  expect(screen.getByText('Suggestions turn up here as they are found.')).toBeDefined()

  await page.answer(found({ done: 10, with_suggestions: 1, remaining: 14 }), review([onion, salt], 14))
  // of what the server says is left, not of what the page thought
  expect(count()).toBe('10 of 24 searched')
  expect(place().textContent).toContain('Less than a minute left.')
  expect(within(place()).getByRole('progressbar').getAttribute('aria-valuenow')).toBe('10')
  await waitFor(() => expect(names('To review')).toEqual(['Onion']))
  expect(counts()).toEqual(['1 to review', '1 without a match', '14 not searched', 'none done'])

  await page.answer(found({ done: 10, with_suggestions: 1, failed: [8], remaining: 3 }), review([onion, egg, salt], 4))
  await page.answer(found({ done: 3 }), review([onion, egg, salt], 1))
  expect(page.asked.map((a) => a.body)).toEqual([[], [], [8]].map((skip) => ({ ingredient_ids: null, skip })))
  expect(outcome()).toBe('23 ingredients were searched for. 2 got suggestions. Mathem’s answer couldn’t be read for 1 more. 1 is still to be searched for: use Search again, under Left over from the search.')
  expect(find().disabled).toBe(false)
})

test('new ingredients come last, and the one being answered keeps its choice and the focus', async () => {
  const two = { ...onion, products: [...onion.products, suggestion(11, 'Fabel Silverlök')] }
  const page = await openPage(review([two], 5))
  await page.user.click(find())
  await page.user.click(radio('Fabel Silverlök'))
  await page.answer(found({ done: 5, with_suggestions: 1 }), review([egg, two], 0))
  await waitFor(() => expect(names('To review')).toEqual(['Onion', 'Egg']))
  expect([radio('Fabel Silverlök').checked, document.activeElement]).toEqual([true, radio('Fabel Silverlök')])
})

test.each([
  ['ai_limit', 'Today’s AI calls are used up, so go on another day.'],
  ['ai_failed', 'The search stopped, as the AI’s answer couldn’t be used. Try again.'],
  ['unreachable', 'The search stopped, as Mathem can’t be reached. Try again later.'],
  ['blocked', 'The search stopped, as Mathem refuses the app for now. Wait a while before you try again.'],
  ['unreadable', 'The search stopped, as Mathem’s last answers couldn’t be read. Try again.'],
])('why it stopped, and how many remain: %s', async (stopped, said) => {
  const page = await openPage(review([], 40))
  await page.user.click(find())
  await page.answer(found({ done: 10, with_suggestions: 7, remaining: 30, stopped }), review([], 30))
  expect(outcome()).toBe(`${said} 10 ingredients were searched for. 7 got suggestions. 30 remain: Find products goes on with them.`)
  expect(place().querySelector('[data-problem]')).not.toBeNull()
  expect(page.asked).toHaveLength(1)
})

test('when nothing at all could be read the site may have changed, and nothing is listed', async () => {
  const page = await openPage(review([], 40))
  await page.user.click(find())
  await page.answer(found({ failed: [1, 2, 3], remaining: 37, stopped: 'unreadable' }))
  expect(outcome()).toBe('The search stopped, as Mathem’s answers couldn’t be read. Mathem’s site may have changed. 37 remain: Find products goes on with them.')
  expect(screen.queryByRole('region', { name: LEFT })).toBeNull()
})

test.each([
  ['no key', refusal(503, 'ai_not_configured'), 'The search stopped, as the server has no AI key any more.'],
  ['a failure', 500, 'The search stopped, as something went wrong on the server. What was being searched for may still turn up in a while. Try again after that.'],
  ['another tab', refusal(409, 'already_running'), 'Products are already being searched for or refreshed, in another tab or by a search that was cut off. What it finds is kept. Try again in a few minutes.'],
])('a call that is refused: %s', async (what, reply, said) => {
  const page = await openPage(review([], 40))
  await page.user.click(find())
  await page.answer(reply)
  expect(outcome()).toBe(said)
  expect(empty()).toBe('Nothing to review.Suggestions turn up here as they are found.') // no other advice
  expect(place().querySelector('[data-problem]') === null).toBe(what === 'another tab')
})

test('ten or fewer left when the AI’s answer can’t be used: they are listed, to be searched for one at a time', async () => {
  const page = await openPage(review([onion], 12), {
    'GET /api/ingredients': { body: [never(9, 'Tofu'), never(8, 'Saffron'), ingredient({ id: 1, name: 'Onion', review_group: 'to_review' })] },
    'POST /api/ingredients/8/products/suggest': { body: { ingredient: ingredient({ ...food(8, 'Saffron'), conversions: [] }), hits: [], ranked: true, reason: null } },
  })
  await page.user.click(find())
  await page.answer(found({ done: 10, remaining: 2, stopped: 'ai_failed' }), review([onion], 2))
  expect(outcome()).toContain('One of the 2 that remain may be the cause: use Search again on them one at a time, under Left over from the search.')
  await screen.findByRole('region', { name: LEFT })
  expect(names(LEFT)).toEqual(['Saffron', 'Tofu'])
  expect(counts()).toEqual(['1 to review', '2 not searched', 'none done'])
  await page.user.click(screen.getByRole('button', { name: 'Search again for Saffron' }))
  await page.user.type(await screen.findByRole('searchbox'), '{Enter}')
  await waitFor(() => expect(counts()).toEqual(['2 to review', '1 not searched', 'none done']))
  // what is said of them follows
  expect(outcome()).toContain('Use Search again on the 1 that remains')
  expect(names(LEFT)).toEqual(['Saffron', 'Tofu'])
  expect(leftOver()).toContain('An earlier search couldn’t get these. 1 is still to be searched for.')
})

/** A run that leaves Saffron and Tofu, after `list`. */
async function openLeftOver(list: ReviewIngredient[], server: FakeServer = {}) {
  const page = await openPage(review(list, 12), { 'GET /api/ingredients': { body: [never(8, 'Saffron'), never(9, 'Tofu')] }, ...server })
  await page.user.click(find())
  await page.answer(found({ done: 10, remaining: 2, stopped: 'ai_failed' }), review(list, 2))
  await screen.findByRole('region', { name: LEFT })
  return page
}

test('with nothing to review the page gives one piece of advice about what is left over', async () => {
  await openLeftOver([])
  expect(empty()).toBe('Nothing to review.What the search couldn’t get is below, to be searched for one at a time.')
  expect(leftOver()).toContain('An earlier search couldn’t get these. Search for them one at a time.')
  expect(find().className).not.toContain('btn-primary')
})

test('what is left over keeps its place when a later run finds it, and nothing says it is not searched', async () => {
  const page = await openLeftOver([])
  await page.user.click(find())
  expect(leftOver()).toContain('An earlier search couldn’t get these. This search tries again.')
  await page.answer(found({ done: 2, with_suggestions: 2 }), review([food(8, 'Saffron'), food(9, 'Tofu')], 0))
  await waitFor(() => expect(counts()).toEqual(['2 to review', 'none done']))
  expect(names(LEFT)).toEqual(['Saffron', 'Tofu'])
  expect(leftOver()).toContain('An earlier search couldn’t get these. None of them is left to search for.')
  expect(outcome()).toBe('2 ingredients were searched for. 2 got suggestions.')
  expect(empty()).toBe('2 to review, further down.')
})

test('the last one to review isn’t called the last when there are more further down', async () => {
  const refused = ingredient({ ...onion, conversions: [], products: [], rejected_product_ids: [10], review_group: 'without_match' })
  const page = await openLeftOver([onion], { 'POST /api/ingredients/1/products/reject': { body: refused } })
  await page.user.click(find())
  await page.answer(found({ done: 2, with_suggestions: 2 }), review([onion, food(8, 'Saffron'), food(9, 'Tofu')], 0))
  await waitFor(() => expect(counts()).toContain('3 to review'))
  await page.user.click(screen.getByRole('button', { name: 'None of these for Onion' }))
  await waitFor(() => expect(document.querySelector('.rev-end')?.textContent).toBe('2 to review, further down.'))
})

test('once all that a run left has been searched for, its end says that', async () => {
  const page = await openLeftOver([])
  await page.user.click(find())
  await page.answer(500, review([food(8, 'Saffron'), food(9, 'Tofu')], 0))
  await waitFor(() => expect(outcome()).toBe('Every ingredient has been searched for by now.'))
  expect(place().querySelector('[data-problem]')).toBeNull()
})

test('after a later run that failed for all, what was left over gives no advice beside its end', async () => {
  const page = await openLeftOver([])
  await page.user.click(find())
  await page.answer(500)
  expect(leftOver()).toBe('An earlier search couldn’t get these.')
  expect(empty()).toBe('Nothing to review.Suggestions turn up here as they are found.')
})

test('one that is to be replaced is listed once, also when a run couldn’t get it', async () => {
  const removed = product({ product_id: 80, name: 'Old saffron', is_default: true, removed_at: '2026-12-28T12:00:00Z' })
  const gone = food(8, 'Saffron', { products: [removed], products_searched: false })
  const all = { ...ingredient({ id: 8, name: 'Saffron' }), products: [removed], products_searched: false, review_group: 'to_review' as const }
  const list = { ...review([], 1), to_replace: [gone], counts: { to_review: 1, without_match: 0, never_searched: 1, done: 0 } }
  const page = await openPage(list, { 'GET /api/ingredients': { body: [all, never(9, 'Pepper')] } })
  // it is searched for too, though it counts as to review
  expect(place().textContent).toContain('the 2 ingredients not searched for yet')
  expect(counts()).toEqual(['1 to review', '1 not searched', 'none done'])
  await page.user.click(find())
  await page.answer(found({ failed: [8, 9] }))
  await waitFor(() => expect(names(LEFT)).toEqual(['Pepper']))
  expect(names('No longer sold')).toEqual(['Saffron'])
})

test('what is left over and then deleted elsewhere is gone, not searched for', async () => {
  let foods = [never(8, 'Saffron')]
  const page = await openPage(review([], 12), { 'GET /api/ingredients': () => ({ body: foods }) })
  await page.user.click(find())
  await page.answer(found({ done: 11, failed: [8] }), review([], 1))
  await screen.findByRole('region', { name: LEFT })
  expect(leftOver()).toBe('An earlier search couldn’t get this one. Use Search again on it.')
  foods = []
  await page.user.click(find())
  await page.answer(found({}), review([], 0, 11))
  await waitFor(() => expect(leftOver()).toBe('An earlier search couldn’t get this one. It was deleted somewhere else.'))
  expect(counts()).toEqual(['nothing to review', '11 done'])
  expect(empty()).toBe('Nothing to review.Every ingredient has a product, or needs none.')
})

test('the end says so when what couldn’t be read has been searched for since', async () => {
  const page = await openPage(review([onion], 2), {
    'GET /api/ingredients': { body: [never(8, 'Saffron')] },
    'POST /api/ingredients/8/products/suggest': { body: { ingredient: ingredient({ ...food(8, 'Saffron'), conversions: [] }), hits: [], ranked: true, reason: null } },
  })
  await page.user.click(find())
  await page.answer(found({ done: 1, failed: [8] }), review([onion], 1))
  await screen.findByRole('region', { name: LEFT })
  await page.user.click(screen.getByRole('button', { name: 'Search again for Saffron' }))
  await page.user.type(await screen.findByRole('searchbox'), '{Enter}')
  await waitFor(() => expect(outcome()).toBe('1 ingredient was searched for. No product was suggested. Mathem’s answer couldn’t be read for 1 more. Nothing is left to search for now.'))
})

test('until the list is read after the end, it is said what will be there, and only once', async () => {
  let release = () => {}
  let held = false
  const page = await openPage(review([], 12), {
    'GET /api/ingredients': { body: [never(8, 'Saffron')] },
    [REVIEW]: () => (held ? new Promise<FakeReply>((go) => (release = () => go({ body: review([], 1) }))) : { body: review([], 12) }),
  })
  await page.user.click(find())
  held = true
  await page.answer(found({ done: 11, failed: [8] }))
  const said = outcome()
  expect(said).toContain('1 is still to be searched for')
  release()
  await screen.findByRole('region', { name: LEFT })
  expect(outcome()).toBe(said)
})

test('what remains follows what was searched for elsewhere since', async () => {
  let list = review([], 40)
  const page = await openPage(list, { [REVIEW]: () => ({ body: list }) })
  await page.user.click(find())
  list = review([], 30)
  await page.answer(found({ done: 10, remaining: 30, stopped: 'ai_limit' }))
  expect(outcome()).toContain('30 remain')
  const back = async (never_searched: number) => {
    await act(() => page.router.navigate('/tags'))
    list = review([], never_searched, 1)
    await act(() => page.router.navigate('/products'))
    await waitFor(() => expect(counts()).toContain('1 done'))
  }
  await back(28)
  expect(outcome()).toContain('28 remain')
  await back(0)
  expect(outcome()).toContain('Every ingredient has been searched for by now.')
})

test('a run refused when there was nothing to search for still says why', async () => {
  const page = await openPage(review([onion], 0))
  await page.user.click(find())
  await page.answer(refusal(503, 'store_not_configured'))
  expect(outcome()).toBe('The search stopped, as Mathem was turned off on the server.')
})

test('a list of what is left over that can’t be read is not pointed to', async () => {
  const page = await openPage(review([], 12), { 'GET /api/ingredients': 500 })
  await page.user.click(find())
  await page.answer(found({ done: 11, failed: [8], remaining: 0 }), review([], 1))
  await screen.findByRole('alert')
  expect(outcome()).toBe('11 ingredients were searched for. No product was suggested. Mathem’s answer couldn’t be read for 1 more.')
})

test('a lost connection: what came is read again, no number is given for the rest, and coming back to the page looks again', async () => {
  const page = await openPage(review([], 40))
  await page.user.click(find())
  await page.answer(found({ done: 10, with_suggestions: 1, remaining: 30 }), review([onion], 30))
  await page.answer(504, review([onion, egg], 20))
  expect(outcome()).toBe('The search stopped, as something went wrong on the server. What was being searched for may still turn up in a while. Try again after that. 10 ingredients were searched for. 1 got suggestions.')
  await waitFor(() => expect(counts()).toEqual(['2 to review', '20 not searched', 'none done']))
  const reads = () => page.calls.filter((call) => call === REVIEW).length
  const before = reads()
  act(() => void document.dispatchEvent(new Event('visibilitychange')))
  await waitFor(() => expect(reads()).toBe(before + 1))
})

test('another tab did it all: the counts catch up when this one is looked at again', async () => {
  let list = review([], 60)
  const page = await openPage(list, { [REVIEW]: () => ({ body: list }) })
  await page.user.click(find())
  await page.answer(refusal(409, 'already_running'))
  expect(counts()).toContain('60 not searched')
  list = review([onion, egg], 0, 58)
  act(() => void document.dispatchEvent(new Event('visibilitychange')))
  await waitFor(() => expect(counts()).toEqual(['2 to review', '58 done']))
  expect(outcome()).toBe('Every ingredient has been searched for by now.')
})

test('looking again is not done all the time, nor while the page is hidden, nor when nothing is left', async () => {
  let list = review([], 60)
  const page = await openPage(list, { [REVIEW]: () => ({ body: list }) })
  await page.user.click(find())
  await page.answer(refusal(409, 'already_running'))
  const reads = () => page.calls.filter((call) => call === REVIEW).length
  const before = reads()
  const clock = vi.spyOn(Date, 'now')
  const at = Date.now()
  const look = async (ms: number, type = 'focus') => {
    clock.mockReturnValue(at + ms)
    act(() => void window.dispatchEvent(new Event(type)))
    await settle()
  }
  const hidden = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
  await look(0)
  expect(reads()).toBe(before)
  hidden.mockRestore()
  await look(1)
  await look(2000)
  expect(reads()).toBe(before + 1)
  list = review([onion], 0, 59)
  await look(20_000)
  expect(reads()).toBe(before + 2)
  await look(60_000)
  expect(reads()).toBe(before + 2)
})

test('after a certain end nothing is read when the page is looked at again', async () => {
  const page = await openPage(review([], 5))
  await page.user.click(find())
  await page.answer(found({ done: 5 }), review([onion], 0))
  const before = page.calls.length
  act(() => void document.dispatchEvent(new Event('visibilitychange')))
  await settle()
  expect(page.calls).toHaveLength(before)
})

test.each([
  [10, true],
  [11, false],
])('the AI’s answer can’t be used with %i left: listed %s', async (remaining, listed) => {
  const all = Array.from({ length: remaining }, (_, i) => never(i + 1, `Food ${i + 1}`))
  const page = await openPage(review([], remaining + 10), { 'GET /api/ingredients': { body: all } })
  await page.user.click(find())
  await page.answer(found({ done: 10, remaining, stopped: 'ai_failed' }), review([], remaining))
  await settle()
  expect(screen.queryByRole('region', { name: LEFT }) !== null).toBe(listed)
  expect(outcome()!.includes('one at a time')).toBe(listed)
})

test.each([
  [1, 'takes some seconds, and 2 of the day’s AI calls', false],
  [60, 'takes about a minute, or more if Mathem is slow, and about 12 of', false],
  [250, 'takes about 5 minutes, or more if Mathem is slow, and about 50 of', false],
  [300, 'takes about 5 minutes, or more if Mathem is slow, and about 60 of', true],
])('what %i ingredients take', async (n, said, days) => {
  await openPage(review([], n))
  expect(place().textContent).toContain(said)
  expect(place().textContent!.includes('may take more than one day')).toBe(days)
})

test('Stop finishes the call on its way, says so, and Find products goes on later', async () => {
  const page = await openPage(review([], 25))
  await page.user.click(find())
  await page.user.click(within(place()).getByRole('button', { name: 'Stop' }))
  expect(place().textContent).toContain('Those being searched for now are finished first, and kept.')
  await page.answer(found({ done: 10, with_suggestions: 1, remaining: 15 }), review([onion], 15))
  expect(outcome()).toBe('Stopped. 10 ingredients were searched for. 1 got suggestions. 15 remain: Find products goes on with them.')
  await waitFor(() => expect(names('To review')).toEqual(['Onion']))
  await page.user.click(find())
  expect(outcome()).toBeUndefined()
  await waitFor(() => expect(page.asked).toHaveLength(2))
})

test('by keyboard: the focus stays in place when its button goes', async () => {
  const page = await openPage(review([], 5))
  act(() => find().focus())
  await page.user.keyboard('{Enter}')
  expect(document.activeElement).toBe(place())
  await page.user.tab()
  expect(document.activeElement).toBe(within(place()).getByRole('button', { name: 'Stop' }))
  await page.answer(found({ done: 5 }))
  expect(document.activeElement).toBe(place())
  await page.user.tab()
  expect(document.activeElement).toBe(find())
})

test('screen readers hear of a long run at its quarters only', async () => {
  const page = await openPage(review([], 100))
  await page.user.click(find())
  expect(told()).toBe('Searching Mathem…')
  const heard: (string | null)[] = []
  for (let i = 1; i <= 5; i++) {
    await page.answer(found({ done: 10, remaining: 100 - i * 10 }))
    heard.push(told())
  }
  expect(heard).toEqual([10, 10, 30, 30, 50].map((n) => `${n} of 100 searched`))
})

test('it goes on while the user is elsewhere, who is told when it ends', async () => {
  const page = await openPage(review([], 15))
  await page.user.click(find())
  await act(() => page.router.navigate('/tags'))
  await page.answer(found({ done: 10, remaining: 5 }))
  await act(() => page.router.navigate('/products'))
  await waitFor(() => expect(count()).toBe('10 of 15 searched'))
  await act(() => page.router.navigate('/tags'))
  await page.answer(found({ done: 5, with_suggestions: 1 }), review([onion], 0))
  expect(await screen.findByText('The search for products is done. See Products.')).toBeDefined()
  await act(() => page.router.navigate('/products'))
  await waitFor(() => expect(outcome()).toContain('15 ingredients were searched for.'))
})

test.each([
  ['trouble', false, 500, 'The search for products stopped. See Products.'],
  ['Stop', true, found({ done: 10, remaining: 5 }), null],
])('elsewhere the end is told, unless the user stopped it: %s', async (_, stops, reply, said) => {
  const page = await openPage(review([], 15))
  await page.user.click(find())
  if (stops) await page.user.click(within(place()).getByRole('button', { name: 'Stop' }))
  await act(() => page.router.navigate('/tags'))
  await page.answer(reply)
  expect(screen.queryByText(/^The search for products/)?.textContent ?? null).toBe(said)
})

test('on the Products page the end is told in its place only', async () => {
  const page = await openPage(review([], 5))
  await page.user.click(find())
  await page.answer(found({ done: 5 }))
  expect(outcome()).toBeDefined()
  expect(screen.queryByText(/^The search for products/)).toBeNull()
})

test.each([
  ['AI', { ai_configured: false }, 'Finding products for all ingredients in one go needs an AI key'],
  ['Mathem', { store_configured: false }, 'Mathem is turned off on the server'],
])('the button is off without %s and says why, once', async (_, health, said) => {
  await openPage(review([], 5), {}, health)
  await waitFor(() => expect(find().disabled).toBe(true))
  expect(document.getElementById(find().getAttribute('aria-describedby')!)!.textContent).toContain(said)
  expect(screen.getAllByText(new RegExp(said))).toHaveLength(1)
})

test('when all is searched the button says so and is quiet', async () => {
  const page = await openPage(review([onion], 0, 4))
  expect(place().textContent).toContain('Every ingredient has been searched for.')
  expect(find().className).not.toContain('btn-primary')
  await page.user.click(find())
  await page.answer(found({}))
  expect(outcome()).toBe('There was nothing left to search for.')
})

test('without ingredients there is nothing to press', async () => {
  await openPage(review([], 0))
  expect(place().textContent).toBe('There are no ingredients yet. Once you have added some, their products are found here.')
})

test('a list that can’t be read again keeps what is there and says so', async () => {
  let up = true
  const page = await openPage(review([onion], 5), { [REVIEW]: () => (up ? { body: review([onion], 5) } : 500) })
  await page.user.click(find())
  up = false
  await page.answer(found({ done: 5 }))
  expect((await screen.findByRole('alert')).textContent).toContain('Could not load the newest suggestions.')
  expect(names('To review')).toEqual(['Onion'])
  up = true
  await page.user.click(screen.getByRole('button', { name: 'Try again' }))
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
})

test('trouble told once in a toast is not told again as the list grows', async () => {
  const page = await openPage(review([onion], 25), { 'POST /api/ingredients/1/products/reject': 500, 'GET /api/ingredients/1': { body: ingredient({ ...onion, conversions: [] }) } })
  const heard = vi.fn()
  const stop = toastStore.subscribe(heard)
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ top: 5000, bottom: 5050, height: 0 } as DOMRect) // out of sight
  await page.user.click(screen.getByRole('button', { name: 'None of these for Onion' }))
  await waitFor(() => expect(heard).toHaveBeenCalledTimes(1))
  await page.user.click(find())
  await page.answer(found({ done: 10, remaining: 15 }), review([onion, egg], 15))
  await page.answer(found({ done: 15 }), review([onion, egg, salt], 0))
  await waitFor(() => expect(names('To review')).toEqual(['Onion', 'Egg']))
  expect(within(screen.getByRole('form', { name: 'Onion' })).getByRole('alert')).toBeDefined()
  expect(heard).toHaveBeenCalledTimes(1)
  stop()
})

test('logged out in the middle: the login page, and nothing more is sent', async () => {
  const page = await openPage(review([], 25))
  await page.user.click(find())
  await page.answer(401)
  await waitFor(() => expect(page.router.state.location.pathname).toBe('/login'))
  expect(page.asked).toHaveLength(1)
})

test('when a run has the list read again, what Mathem’s columns fill is too', async () => {
  let attribute_id: number | null = null
  const column = () => ({ id: 1, key: 'protein', name: 'Protein', unit: 'g', withdrawn: false, attribute_id })
  const page = await openPage(review([], 1), {
    'GET /api/attributes': { body: [] },
    'GET /api/data-sources/mathem': () => ({ body: { key: 'mathem', columns: [column()] } }),
  })
  const reads = () => page.calls.filter((call) => call === 'GET /api/data-sources/mathem').length
  await screen.findByText(/Nutrition fills no attribute yet/)
  expect(reads()).toBe(1)
  attribute_id = 5 // in another tab
  await page.user.click(find())
  await page.answer(found({ done: 1 }), review([], 0, 1))
  expect(await screen.findByText(/Nutrition fills the attributes chosen for it/)).toBeDefined()
})
