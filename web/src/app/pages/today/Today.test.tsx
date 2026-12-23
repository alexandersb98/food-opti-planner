import { act, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { localDate } from '../../../dates'
import { plan, planSummary, resultMeal } from '../../../test-data'
import { fakeServer, mountApp, type FakeReply, type FakeServer } from '../../test-app'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const today = {
  id: 3,
  day: 1,
  date: '2026-09-22',
  meals: [
    resultMeal({ name: 'Breakfast', planned: true, recipe: 'Oat porridge', portion: '1' }),
    resultMeal({ name: 'Lunch', planned: true, recipe: 'Chili', portion: '1.5' }),
    resultMeal({ name: 'Dinner' }),
  ],
}

async function mountToday(server: FakeServer = {}) {
  const calls = fakeServer({
    'GET /api/session': 204,
    'GET /api/plan-results': { body: { unsaved: null, saved: [] } },
    'GET /api/plan-results/today': { body: null },
    ...server,
  })
  const app = await mountApp('/')
  await screen.findByRole('link', { name: 'Plan a new week' })
  return { ...app, calls }
}

/** Where the router is: path and query. */
function where(router: Awaited<ReturnType<typeof mountApp>>['router']) {
  const { pathname, search } = router.state.location
  return pathname + search
}

test('today’s meals come from the plan used for today, asked for by the browser’s date, and open it', async () => {
  const { user, router, calls } = await mountToday({
    'GET /api/plan-results/today': { body: today },
    'GET /api/plan-results/3': { body: {} },
  })
  expect(calls).toContain(`GET /api/plan-results/today?date=${localDate()}`)
  expect(screen.getByRole('heading', { level: 1, name: 'Today' })).toBeDefined()
  expect(screen.getByText('Tuesday 22 September')).toBeDefined()
  const meals = within(screen.getByRole('list', { name: 'Today’s meals' })).getAllByRole('link')
  expect(meals.map((meal) => meal.getAttribute('href'))).toEqual([
    `/plans/3?day=1&meal=0`,
    `/plans/3?day=1&meal=1`,
    `/plans/3?day=1`,
  ])
  // jsdom joins the name's parts without the space a browser puts between grid items
  expect(screen.getByRole('link', { name: /^Lunch: ?Chili, 1\.5 portions$/ })).toBe(meals[1])
  expect(meals[2]!.textContent).toBe('Dinner: Skipped')
  expect(screen.getByRole('link', { name: /See the whole week/ }).getAttribute('href')).toBe('/plans/3?day=1')
  expect(screen.getByRole('link', { name: 'Plan a new week' }).getAttribute('href')).toBe('/plan/schedule')
  expect(screen.queryByText('Nothing is planned for today.')).toBeNull()

  await user.click(meals[1]!)
  await waitFor(() => expect(where(router)).toBe('/plans/3?day=1&meal=1'))
})

test('it loads neither the setup nor the lists', async () => {
  const { calls } = await mountToday()
  for (const path of ['/api/plan', '/api/attributes', '/api/tags']) expect(calls).not.toContain(`GET ${path}`)
})

test('without a plan for today it only invites to plan', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 8, 22, 12) })
  await mountToday()
  expect(screen.getByText('Tuesday 22 September')).toBeDefined()
  expect(screen.getByText('Nothing is planned for today.')).toBeDefined()
  expect(screen.queryByRole('link', { name: /See the whole week/ })).toBeNull()
  expect(screen.queryByRole('link', { name: 'Open The Menu' })).toBeNull()
  expect(screen.queryByText(/Your next plan/)).toBeNull()
})

const saved = [
  planSummary({ id: 6, start_date: '2026-09-14' }),
  planSummary({ id: 8, start_date: '2026-10-05' }),
  planSummary({ id: 7, start_date: '2026-09-28' }),
]

test('without a plan for today, the next saved plan that starts later is named', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 8, 22, 12) })
  await mountToday({ 'GET /api/plan-results': { body: { unsaved: null, saved } } })
  expect(screen.getByText('Your next plan starts Monday 28 September.')).toBeDefined()
  expect(screen.getByRole('link', { name: 'Open it' }).getAttribute('href')).toBe('/plans/7')
})

test('with a plan for today, a later plan is not mentioned', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 8, 22, 12) })
  await mountToday({
    'GET /api/plan-results': { body: { unsaved: null, saved } },
    'GET /api/plan-results/today': { body: today },
  })
  expect(screen.queryByText(/Your next plan/)).toBeNull()
})

test('an unsaved plan gets one line with its dates, linking to The Menu', async () => {
  const { user, router } = await mountToday({
    'GET /api/plan-results': {
      body: { unsaved: planSummary({ id: 5, saved: false, saved_at: null, status: 'time_ran_out' }), saved: [] },
    },
    'GET /api/plan-results/5': { body: {} },
  })
  expect(document.querySelector('.today-note')!.textContent).toContain('New plan, not saved: Mon 21 – Sun 27 Sep.')
  expect(screen.queryByText(/time ran out/)).toBeNull()
  await user.click(screen.getByRole('link', { name: 'Open The Menu' }))
  await waitFor(() => expect(where(router)).toBe('/plans/new'))
})

test('a solve left running shows as a line, and its plan when it ends', async () => {
  let release!: (reply: FakeReply) => void
  const answer = new Promise<FakeReply>((resolve) => (release = resolve))
  const unsaved = planSummary({ id: 5, saved: false, saved_at: null })
  let made = false
  fakeServer({
    'GET /api/session': 204,
    'GET /api/plan': { body: plan({ start_date: '2099-09-21' }) },
    'GET /api/attributes': { body: [] },
    'GET /api/tags': { body: [] },
    'POST /api/plan/recipe-count': { body: { usable: 6, total: 8 } },
    'GET /api/plan-results': () => ({ body: { unsaved: made ? unsaved : null, saved: [] } }),
    'GET /api/plan-results/today': { body: null },
    'POST /api/plan/solve': () => answer,
  })
  const { user, router } = await mountApp('/plan/review')
  const compose = await screen.findByRole('button', { name: /^Compose/ })
  await waitFor(() => expect(compose).toHaveProperty('disabled', false))
  await user.click(compose)
  await screen.findByRole('dialog', { name: 'Composing the week' })

  await act(() => router.navigate('/'))
  expect(await screen.findByText('The week is being composed.')).toBeDefined()
  expect(screen.getByRole('link', { name: 'See how it goes' }).getAttribute('href')).toBe('/plan/review')
  expect(screen.queryByRole('link', { name: 'Open The Menu' })).toBeNull()

  made = true
  await act(async () => {
    release({ body: { plan: { id: 5 }, failure: null } })
    await answer
  })
  expect(await screen.findByRole('link', { name: 'Open The Menu' })).toBeDefined()
  expect(screen.queryByText('The week is being composed.')).toBeNull()
  expect(where(router)).toBe('/')
})

test('a load failure says so, and Try again loads the page', async () => {
  let broken = true
  fakeServer({
    'GET /api/session': 204,
    'GET /api/plan-results': { body: { unsaved: null, saved: [] } },
    'GET /api/plan-results/today': () => (broken ? 500 : { body: today }),
  })
  const { user } = await mountApp('/')
  expect((await screen.findByRole('alert')).textContent).toContain('Could not load today’s meals.')
  broken = false
  await user.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByRole('link', { name: /Oat porridge/ })).toBeDefined()
  expect(screen.queryByRole('alert')).toBeNull()
})
