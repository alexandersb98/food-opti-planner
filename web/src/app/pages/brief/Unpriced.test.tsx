import { act, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { Plan, Unpriced } from '../../../api/types'
import { goal, ingredient, plan, planResult } from '../../../test-data'
import { fakeServer, mountApp, unitRoutes, type FakeReply, type FakeServer } from '../../test-app'

// The day the setup starts, so the review leaves its start date alone.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 8, 21, 12) })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const named = (...names: string[]): Unpriced => ({
  attribute: 'Cost',
  ingredients: names.map((name, i) => ({ id: i + 1, name })),
})
const numbered = (count: number) => named(...Array.from({ length: count }, (_, i) => `Food ${100 + i}`))

/** The review step, loaded, with this answer about the unpriced. */
async function mountReview(unpriced: FakeServer[string], server: FakeServer = {}, path = '/plan/review') {
  const calls = fakeServer({
    'GET /api/session': 204,
    'GET /api/plan': { body: plan({ goals: [goal({ id: 1, attribute_id: 1 })] }) },
    'GET /api/attributes': { body: [] },
    'GET /api/tags': { body: [] },
    'GET /api/plan-results': { body: { unsaved: null, saved: [] } },
    'GET /api/plan-results/today': { body: null },
    'POST /api/plan/recipe-count': { body: { usable: 6, total: 8 } },
    'POST /api/plan/solve': { body: { plan: planResult({ id: 5 }), failure: null } },
    'GET /api/plan/unpriced': unpriced,
    ...server,
  })
  const app = await mountApp(path)
  await waitFor(() => expect(composeButton()).toHaveProperty('disabled', false))
  return { ...app, calls }
}

const composeButton = () => screen.getByRole('button', { name: /^Compose (now|the week)$/ })
/** The note, once its sentence has come. */
async function note() {
  const sentence = await screen.findByText(/^\d+ ingredients? the plan could use/)
  return sentence.parentElement!
}
const noNote = () => expect(screen.queryByText(/the plan could use/)).toBeNull()
const links = (within_: HTMLElement) =>
  within(within_).getAllByRole('link').map((link) => [link.textContent, link.getAttribute('href')])

test('the review names the ingredients without a price, by name, each with a link to its page', async () => {
  await mountReview({ body: named('Saffron', 'apple') })
  expect((await note()).textContent).toContain('2 ingredients the plan could use have no price, so Cost counts them as free.')
  expect(links(await note())).toEqual([['apple', '/ingredients/2'], ['Saffron', '/ingredients/1']])
  expect(screen.queryByText(/^and \d+ more$/)).toBeNull()
  expect(screen.queryByRole('alert')).toBeNull()
})

test('the sentence alone is announced, by a live region that is there before it', async () => {
  let answer!: (reply: FakeReply) => void
  await mountReview(() => new Promise<FakeReply>((resolve) => (answer = resolve)))
  const status = () => within(screen.getByRole('main')).getByRole('status') // not the toast's
  const region = status()
  expect(region.textContent).toBe('')
  await act(async () => answer({ body: named('Saffron') }))
  await note()
  expect(status()).toBe(region)
  expect(region.textContent).toBe('1 ingredient the plan could use has no price, so Cost counts it as free.')
})

test('the note comes after Compose and Back, so it moves neither when it arrives', async () => {
  await mountReview({ body: named('Saffron') })
  const shown = await note()
  for (const before of [composeButton(), screen.getByRole('link', { name: 'Back' })]) {
    expect(before.compareDocumentPosition(shown) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  }
})

test('one ingredient is told in the singular', async () => {
  await mountReview({ body: named('Saffron') })
  expect((await note()).textContent).toContain('1 ingredient the plan could use has no price, so Cost counts it as free.')
})

test('a long list shows the first five, and "and 12 more" opens the rest', async () => {
  const { user } = await mountReview({ body: numbered(17) })
  const more = within(await note()).getByText('and 12 more')
  const rest = more.closest('details')!
  expect(rest.open).toBe(false)
  expect(within(rest).getAllByRole('link', { hidden: true })).toHaveLength(12)
  expect(links(await note()).slice(0, 5).map(([name]) => name)).toEqual(['Food 100', 'Food 101', 'Food 102', 'Food 103', 'Food 104'])
  await user.click(more)
  expect(rest.open).toBe(true)
  expect(within(rest).getByRole('link', { name: 'Food 116' }).getAttribute('href')).toBe('/ingredients/17')
})

test.each<[string, FakeReply]>([
  ['no goal is on the price', { body: null }],
  ['every ingredient has a price', { body: named() }],
  ['the request fails', 500],
])('there is no note when %s', async (_, answer) => {
  const { calls } = await mountReview(answer)
  await waitFor(() => expect(calls).toContain('GET /api/plan/unpriced'))
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
  noNote()
  expect(screen.queryByRole('alert')).toBeNull()
  expect(composeButton()).toHaveProperty('disabled', false)
})

test('the week can be composed with the note showing', async () => {
  const { user, router } = await mountReview({ body: named('Saffron') })
  await note()
  await user.click(composeButton())
  await waitFor(() => expect(router.state.location.pathname).toBe('/plans/new'))
})

test('the week can be composed while the note is still asked for', async () => {
  const { user, router } = await mountReview(() => new Promise<FakeReply>(() => {}))
  await user.click(composeButton())
  await waitFor(() => expect(router.state.location.pathname).toBe('/plans/new'))
})

test('back from an ingredient given a price, the note no longer names it', async () => {
  let answer = named('Apple', 'Saffron')
  const { user, router } = await mountReview(() => ({ body: answer }), {
    ...unitRoutes(),
    'GET /api/ingredients': { body: [ingredient({ id: 1, name: 'Apple' })] },
    'GET /api/ingredients/1': { body: ingredient({ id: 1, name: 'Apple' }) },
  })
  await user.click(within(await note()).getByRole('link', { name: 'Apple' }))
  await waitFor(() => expect(router.state.location.pathname).toBe('/ingredients/1'))
  noNote()
  answer = { attribute: 'Cost', ingredients: [{ id: 2, name: 'Saffron' }] }
  await act(() => router.navigate(-1))
  expect(links(await note())).toEqual([['Saffron', '/ingredients/2']])
})

test('a change still being saved is saved before the note is asked for', async () => {
  let save!: (reply: FakeReply) => void
  const { user, calls } = await mountReview({ body: named('Saffron') }, {
    'PUT /api/plan': (body) =>
      new Promise<FakeReply>((resolve) => (save = () => resolve({ body: { ...plan(), ...(body as Partial<Plan>) } }))),
  }, '/plan/time')
  await user.click(screen.getByRole('button', { name: 'More time' }))
  await user.click(screen.getByRole('link', { name: 'Next: Review' }))
  await waitFor(() => expect(calls).toContain('PUT /api/plan'))
  expect(calls).not.toContain('GET /api/plan/unpriced')
  await act(async () => save(200))
  expect(await note()).toBeDefined()
})
