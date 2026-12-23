import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { PlanFields } from '../../../api/types'
import { planFields } from '../../../planFields'
import { goal, plan, planResult } from '../../../test-data'
import { fakeServer, mountApp, type FakeReply, type FakeServer } from '../../test-app'
import { stepTime } from './TimeSection'

// The day the setup starts, so the steps leave its start date alone.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 8, 21, 12) })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function setup(server: FakeServer = {}) {
  return fakeServer({
    'GET /api/session': 204,
    'GET /api/plan': { body: plan() },
    'GET /api/attributes': { body: [] },
    'GET /api/tags': { body: [] },
    'GET /api/plan-results': { body: { unsaved: null, saved: [] } },
    'GET /api/plan-results/today': { body: null },
    'POST /api/plan/recipe-count': { body: { usable: 6, total: 8 } },
    ...server,
  })
}

/** The planning steps at `path`, their data loaded. */
async function mountStep(path: string, server: FakeServer = {}) {
  const calls = setup(server)
  const app = await mountApp(path)
  await waitFor(() => expect(composeButton()).toHaveProperty('disabled', false))
  return { ...app, calls }
}

/** "Compose now", or Review's "Compose the week". */
const composeButton = () => screen.getByRole('button', { name: /^Compose (now|the week)$/ })
const title = () => screen.getByRole('heading', { level: 1 }).textContent
const where = (router: Awaited<ReturnType<typeof mountApp>>['router']) => router.state.location.pathname

function standfirst() {
  return document.querySelector('.brief-standfirst')!.textContent
}

/** A reply that waits until the test lets it go. */
function held() {
  let release!: (reply: FakeReply) => void
  const reply = new Promise<FakeReply>((resolve) => (release = resolve))
  return { reply: () => reply, release: (answer: FakeReply) => release(answer) }
}

const steps = [
  ['/plan/schedule', 'Schedule', 'When are you eating?', 'The schedule'],
  ['/plan/goals', 'Goals', 'What should the week achieve?', 'The goals'],
  ['/plan/filters', 'Filters', 'Which recipes may be used?', 'Recipe filters'],
  ['/plan/time', 'Time', 'How long may the planner think?', 'Time allowed'],
  ['/plan/review', 'Review', 'Ready to compose?', null],
] as const

test.each(steps)('%s is the step %s, with its own title and only its own content', async (path, name, heading, region) => {
  await mountStep(path)
  const links = within(screen.getByRole('navigation', { name: 'Planning steps' })).getAllByRole('link')
  expect(links.map((link) => [link.getAttribute('href'), link.textContent])).toEqual(steps.map(([to, label]) => [to, label]))
  expect(links.filter((link) => link.getAttribute('aria-current') === 'step').map((link) => link.textContent)).toEqual([name])
  expect(title()).toBe(heading)
  expect(screen.queryAllByRole('heading', { level: 2 })).toEqual([])
  for (const other of ['The schedule', 'The goals', 'Recipe filters', 'Time allowed']) {
    expect(screen.queryAllByRole('region', { name: other })).toHaveLength(other === region ? 1 : 0)
  }
})

test('Next leads through the steps in order, and Back and the browser lead back', async () => {
  const { user, router } = await mountStep('/plan/schedule')
  expect(screen.queryByRole('link', { name: 'Back' })).toBeNull()
  for (const [path, name] of steps.slice(1)) {
    await user.click(screen.getByRole('link', { name: `Next: ${name}` }))
    expect(where(router)).toBe(path)
  }
  expect(screen.queryByRole('link', { name: /^Next: / })).toBeNull()
  await user.click(screen.getByRole('link', { name: 'Back' }))
  expect(where(router)).toBe('/plan/time')
  await act(() => router.navigate(-1))
  expect(where(router)).toBe('/plan/review')
})

test('changing step moves focus to the title and starts at the top; opening the flow does not', async () => {
  const { user } = await mountStep('/plan/schedule')
  expect(document.activeElement).not.toBe(screen.getByRole('heading', { level: 1 }))
  const scrollTo = vi.fn()
  vi.stubGlobal('scrollTo', scrollTo)
  vi.stubGlobal('scrollY', 400)
  await user.click(screen.getByRole('link', { name: 'Next: Goals' }))
  expect(title()).toBe('What should the week achieve?')
  expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }))
  expect(scrollTo).toHaveBeenLastCalledWith(0, 0)
})

test('the data loads once for the whole flow', async () => {
  const { user, calls } = await mountStep('/plan/schedule')
  for (const [, name] of steps.slice(1)) await user.click(screen.getByRole('link', { name: `Next: ${name}` }))
  await waitFor(() => expect(standfirst()).toContain('Six recipes in play.'))
  for (const call of ['GET /api/plan', 'GET /api/attributes', 'GET /api/tags', 'POST /api/plan/recipe-count']) {
    expect(calls.filter((made) => made === call)).toHaveLength(1)
  }
})

test.each(steps.slice(0, 4))('%s can compose at once, and opens The Menu', async (path) => {
  const { user, router } = await mountStep(path, {
    'POST /api/plan/solve': { body: { plan: planResult({ id: 5 }), failure: null } },
  })
  expect(screen.queryByRole('button', { name: 'Compose the week' })).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Compose now' }))
  await waitFor(() => expect(where(router)).toBe('/plans/new'))
})

test('moving to another step while a solve runs still opens The Menu', async () => {
  const solving = held()
  const { user, router } = await mountStep('/plan/goals', { 'POST /api/plan/solve': solving.reply })
  await user.click(composeButton())
  await screen.findByRole('dialog', { name: 'Composing the week' })
  await act(() => router.navigate('/plan/time'))
  expect(screen.getByRole('dialog', { name: 'Composing the week' })).toBeDefined()
  solving.release({ body: { plan: planResult({ id: 5 }), failure: null } })
  await waitFor(() => expect(where(router)).toBe('/plans/new'))
})

test('a failed solve shows its note on whichever step is open, until dismissed', async () => {
  const { user } = await mountStep('/plan/time', { 'POST /api/plan/solve': { body: { plan: null, failure: 'no_recipes' } } })
  await user.click(composeButton())
  expect((await screen.findByRole('alert')).textContent).toContain('The week could not be composed.')
  await user.click(screen.getByRole('link', { name: 'Next: Review' }))
  expect(screen.getByRole('alert').textContent).toContain('The week could not be composed.')
  await user.click(screen.getByRole('button', { name: 'Dismiss' }))
  expect(screen.queryByRole('alert')).toBeNull()
})

test('a time out of range is dropped on leaving the step', async () => {
  const { user, calls } = await mountStep('/plan/time')
  const field = screen.getByRole('textbox', { name: 'Seconds allowed' })
  await user.clear(field)
  await user.type(field, '999')
  await user.click(screen.getByRole('link', { name: 'Next: Review' }))
  await user.click(screen.getByRole('link', { name: 'Back' }))
  expect(screen.getByRole('textbox', { name: 'Seconds allowed' })).toHaveProperty('value', '30')
  expect(calls).not.toContain('PUT /api/plan')
})

test.each([
  ['/plan', '/plan/schedule'],
  ['/plan/recipes', '/plan/filters'],
])('%s leads to %s', async (from, to) => {
  const { router } = await mountStep(from)
  expect(where(router)).toBe(to)
})

test('an unknown step is no page', async () => {
  setup()
  await mountApp('/plan/nowhere')
  expect(await screen.findByRole('heading', { level: 1, name: 'No such page' })).toBeDefined()
  expect(screen.queryByRole('navigation', { name: 'Planning steps' })).toBeNull()
})

test('Review sums up the week, the setup and the time allowed in words', async () => {
  await mountStep('/plan/review', {
    'GET /api/plan': {
      body: plan({
        start_date: '2026-09-21',
        days: 5,
        skips: [{ day: 0, meal: 0 }],
        goals: [
          goal({ id: 1, attribute_id: 1, must: true }),
          goal({ id: 2, attribute_id: 1, must: true }),
          goal({ id: 3, attribute_id: 1 }),
          goal({ id: 4, attribute_id: 1 }),
        ],
      }),
    },
  })
  expect(title()).toBe('Ready to compose?')
  expect(screen.getByText('Week 39, 21–25 September')).toBeDefined()
  await waitFor(() => expect(standfirst()).toContain('recipes'))
  expect(standfirst()).toBe('Five days, three meals a day: 14 to plan. Four goals, two of them Must. Six recipes in play.')
  expect(screen.getByText('Up to 30 seconds to think it over.')).toBeDefined()
})

test('the standfirst says one, none and figures in the singular and the zero cases', async () => {
  await mountStep('/plan/review', {
    'GET /api/plan': { body: plan({ start_date: '2026-10-30', days: 1, meals: [{ id: 1, name: 'Dinner' }], goals: [goal({ id: 1, attribute_id: 1, must: true })] }) },
    'POST /api/plan/recipe-count': { body: { usable: 1, total: 8 } },
  })
  expect(screen.getByText('Week 44, 30 October')).toBeDefined()
  await waitFor(() => expect(standfirst()).toContain('recipe'))
  expect(standfirst()).toBe('One day, one meal a day: 1 to plan. One goal, a Must. One recipe in play.')
})

test('the standfirst with nothing to plan, no goals, no usable recipe, and a week across two months', async () => {
  await mountStep('/plan/review', {
    'GET /api/plan': {
      body: plan({
        start_date: '2026-09-28',
        days: 14,
        meals: [{ id: 1, name: 'Dinner' }],
        skips: Array.from({ length: 14 }, (_, day) => ({ day, meal: 0 })),
      }),
    },
    'POST /api/plan/recipe-count': { body: { usable: 0, total: 8 } },
  })
  expect(screen.getByText('Week 40, 28 Sep – 11 Oct')).toBeDefined()
  await waitFor(() => expect(standfirst()).toContain('recipe'))
  expect(standfirst()).toBe('14 days, one meal a day: nothing to plan. No goals yet. No recipe can be used.')
  expect(screen.getByText('Every meal is skipped: there is nothing to fill.')).toBeDefined()
})

test('the usable count is asked for with the setup’s filters', async () => {
  const asked: unknown[] = []
  await mountStep('/plan/review', {
    'GET /api/plan': { body: plan({ tag_filters: [{ tag_id: 2, mode: 'never' }] }) },
    'POST /api/plan/recipe-count': (body) => {
      asked.push(body)
      return { body: { usable: 3, total: 8 } }
    },
  })
  await waitFor(() => expect(standfirst()).toContain('Three recipes in play.'))
  expect(asked).toEqual([{ tag_filters: [{ tag_id: 2, mode: 'never' }] }])
})

test('steps that fail to load say so, and Try again loads them', async () => {
  let broken = true
  setup({ 'GET /api/plan': () => (broken ? 500 : { body: plan() }) })
  const { user } = await mountApp('/plan/schedule')
  expect((await screen.findByRole('alert')).textContent).toContain('Could not load the plan.')
  expect(screen.queryByRole('region', { name: 'The schedule' })).toBeNull()
  expect(composeButton()).toHaveProperty('disabled', true)

  broken = false
  await user.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByRole('region', { name: 'The schedule' })).toBeDefined()
  expect(screen.queryByRole('alert')).toBeNull()
  expect(composeButton()).toHaveProperty('disabled', false)
})

test('the time allowed steps by 5 s up to a minute and by 30 s above, saving the whole setup each time', async () => {
  const stored = plan({ solve_time_limit: 55, skips: [{ day: 2, meal: 1 }] })
  const sent: PlanFields[] = []
  const { user } = await mountStep('/plan/time', {
    'GET /api/plan': { body: stored },
    'PUT /api/plan': (body) => {
      sent.push(body as PlanFields)
      return { body: { ...stored, ...(body as object) } }
    },
  })
  const time = screen.getByRole('group', { name: 'Time allowed' })
  const more = within(time).getByRole('button', { name: 'More time' })
  expect(within(time).getByRole('status').textContent).toBe('55 s')
  await user.click(more)
  expect(within(time).getByRole('status').textContent).toBe('60 s')
  await user.click(more)
  expect(within(time).getByRole('status').textContent).toBe('90 s')
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Seconds allowed' }).value).toBe('90')
  await waitFor(() => expect(sent.map((body) => body.solve_time_limit)).toEqual([60, 90]))
  expect(sent[1]!.skips).toEqual([{ day: 2, meal: 1 }])
  expect(sent[1]!.days).toBe(7)

  await user.click(within(time).getByRole('button', { name: 'Less time' }))
  expect(within(time).getByRole('status').textContent).toBe('60 s')
})

test('the steps from any value, within 1 to 300 s', () => {
  expect([55, 60, 61, 47, 75, 1, 299].map((s) => stepTime(s, 1))).toEqual([60, 90, 90, 50, 90, 5, 300])
  expect([55, 60, 61, 47, 75, 90, 5].map((s) => stepTime(s, -1))).toEqual([50, 55, 60, 45, 60, 60, 0])
})

test('any whole number of seconds can be typed; one out of range is explained and not sent', async () => {
  const sent: PlanFields[] = []
  const { user, calls } = await mountStep('/plan/time', {
    'PUT /api/plan': (body) => {
      sent.push(body as PlanFields)
      return { body: { ...plan(), ...(body as object) } }
    },
  })
  const field = screen.getByRole<HTMLInputElement>('textbox', { name: 'Seconds allowed' })
  expect(field.value).toBe('30')

  for (const text of ['0', '301', '2.5', 'soon']) {
    await user.clear(field)
    await user.type(field, `${text}{Enter}`)
    expect(screen.getByRole('alert').textContent).toBe('A whole number of seconds from 1 to 300.')
    expect(field.getAttribute('aria-invalid')).toBe('true')
  }
  expect(calls).not.toContain('PUT /api/plan')

  await user.clear(field)
  await user.type(field, ' 137 ')
  await user.tab()
  await waitFor(() => expect(sent.map((body) => body.solve_time_limit)).toEqual([137]))
  expect(screen.queryByRole('alert')).toBeNull()
  expect(field.value).toBe('137')
  expect(within(screen.getByRole('group', { name: 'Time allowed' })).getByRole('status').textContent).toBe('137 s')
})

test('a failed save puts the time back and says so; a refused time is explained', async () => {
  const { user } = await mountStep('/plan/time', { 'PUT /api/plan': 500 })
  const time = screen.getByRole('group', { name: 'Time allowed' })
  await user.click(within(time).getByRole('button', { name: 'More time' }))
  expect((await screen.findByRole('alert')).textContent).toBe('Could not save. Try again.')
  expect(within(time).getByRole('status').textContent).toBe('30 s')

  fakeServer({
    'PUT /api/plan': { status: 422, body: { detail: [{ loc: ['body', 'solve_time_limit'], type: 'less_than_equal', msg: 'big' }] } },
  })
  const field = screen.getByRole<HTMLInputElement>('textbox', { name: 'Seconds allowed' })
  await user.clear(field)
  await user.type(field, '200{Enter}')
  await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('A whole number of seconds from 1 to 300.'))
  expect(field.value).toBe('30')
})

test('Compose the week tells how many meals it fills, and is disabled while the setup loads', async () => {
  const loading = held()
  setup({ 'GET /api/plan': loading.reply })
  await mountApp('/plan/review')
  const compose = await screen.findByRole('button', { name: 'Compose the week' })
  expect(compose).toHaveProperty('disabled', true)

  loading.release({ body: plan({ skips: [{ day: 0, meal: 1 }] }) })
  await waitFor(() => expect(compose).toHaveProperty('disabled', false))
  expect(compose.getAttribute('aria-describedby')).toBeTruthy()
  expect(document.getElementById(compose.getAttribute('aria-describedby')!)!.textContent).toBe(
    'Picks a recipe and a portion size for each of the 20 meals.',
  )
})

test('Compose the week starts the solve, and is disabled while it runs', async () => {
  const solving = held()
  const { user, calls } = await mountStep('/plan/review', { 'POST /api/plan/solve': solving.reply })
  const compose = screen.getByRole('button', { name: 'Compose the week' })
  await user.click(compose)
  await waitFor(() => expect(calls).toContain('POST /api/plan/solve'))
  expect(compose).toHaveProperty('disabled', true)
  await user.click(compose)
  expect(calls.filter((call) => call === 'POST /api/plan/solve')).toHaveLength(1)

  solving.release({ body: { plan: null, failure: 'no_recipes' } })
  await waitFor(() => expect(compose).toHaveProperty('disabled', false))
})

test('Compose now waits for a time still being saved, so the solve uses it', async () => {
  const saving = held()
  const order: string[] = []
  const { user } = await mountStep('/plan/time', {
    'PUT /api/plan': (body) => {
      order.push(`save ${(body as PlanFields).solve_time_limit}`)
      return saving.reply()
    },
    'POST /api/plan/solve': () => {
      order.push('solve')
      return { body: { plan: null, failure: 'no_recipes' } }
    },
  })
  await user.click(screen.getByRole('button', { name: 'More time' }))
  await user.click(screen.getByRole('button', { name: 'Compose now' }))
  expect(order).toEqual(['save 35'])
  saving.release({ body: plan({ solve_time_limit: 35 }) })
  await waitFor(() => expect(order).toEqual(['save 35', 'solve']))
})

type User = Awaited<ReturnType<typeof mountApp>>['user']

// The start date: passed ones move to the next date with the same weekday.

const wednesday = () => vi.setSystemTime(new Date(2026, 8, 23, 12))
const passed = plan({ skips: [{ day: 4, meal: 2 }], minimums: [{ day: 5, at_least: 2 }] })

/** Answers saves as the server does, keeping what was sent. */
function saves() {
  const sent: PlanFields[] = []
  return {
    sent,
    reply: (body: unknown) => {
      sent.push(body as PlanFields)
      return { body: { ...passed, ...(body as object) } }
    },
  }
}

test('a passed start date moves to the next same weekday when the steps open, once, keeping the rest', async () => {
  wednesday()
  const { sent, reply } = saves()
  const { user } = await mountStep('/plan/goals', { 'GET /api/plan': { body: passed }, 'PUT /api/plan': reply })
  await waitFor(() => expect(sent).toHaveLength(1))
  expect(sent[0]).toEqual({ ...planFields(passed), start_date: '2026-09-28' })
  await user.click(screen.getByRole('link', { name: 'Schedule' }))
  expect(screen.getByRole('region', { name: 'The schedule' }).textContent).toContain('Monday 28 September')
  await user.click(screen.getByRole('link', { name: 'Review' }))
  expect(screen.getByText('Week 40, 28 Sep – 4 Oct')).toBeDefined()
  expect(sent).toHaveLength(1)
})

test.each(['2026-09-23', '2026-09-24'])('a start date of today or later (%s) is left alone', async (start_date) => {
  wednesday()
  const { calls } = await mountStep('/plan/schedule', { 'GET /api/plan': { body: plan({ start_date }) } })
  expect(calls).not.toContain('PUT /api/plan')
})

test('a past date set on purpose stays while moving between the steps', async () => {
  wednesday()
  const { sent, reply } = saves()
  const { user } = await mountStep('/plan/schedule', {
    'GET /api/plan': { body: plan({ start_date: '2026-09-28' }) },
    'PUT /api/plan': reply,
  })
  await user.click(screen.getByRole('button', { name: 'Change the schedule' }))
  const sheet = screen.getByRole('dialog', { name: 'The schedule' })
  fireEvent.change(within(sheet).getByLabelText(/^Start/), { target: { value: '2026-09-14' } })
  await user.click(within(sheet).getByRole('button', { name: 'Done' }))
  await waitFor(() => expect(sent).toHaveLength(1))
  await user.click(screen.getByRole('link', { name: 'Review' }))
  await user.click(screen.getByRole('link', { name: 'Schedule' }))
  expect(screen.getByRole('region', { name: 'The schedule' }).textContent).toContain('Monday 14 September')
  expect(sent).toHaveLength(1)
})

test('a start date that could not be moved stays, says so, and does not block composing', async () => {
  wednesday()
  let broken = true
  const { reply } = saves()
  const { user } = await mountStep('/plan/schedule', {
    'GET /api/plan': { body: passed },
    'PUT /api/plan': (body) => (broken ? 500 : reply(body)),
  })
  expect((await screen.findByRole('alert')).textContent).toBe('Could not save. Try again.')
  expect(screen.getByRole('region', { name: 'The schedule' }).textContent).toContain('Monday 21 September')
  expect(composeButton()).toHaveProperty('disabled', false)

  // set by hand, even to another past date, the note has nothing left to say
  broken = false
  await user.click(screen.getByRole('button', { name: 'Change the schedule' }))
  const sheet = screen.getByRole('dialog', { name: 'The schedule' })
  fireEvent.change(within(sheet).getByLabelText(/^Start/), { target: { value: '2026-09-14' } })
  await user.click(within(sheet).getByRole('button', { name: 'Done' }))
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
})

test('Compose now waits for the moved start date to be saved', async () => {
  wednesday()
  const saving = held()
  const { user, calls } = await mountStep('/plan/schedule', {
    'GET /api/plan': { body: passed },
    'PUT /api/plan': saving.reply,
    'POST /api/plan/solve': { body: { plan: null, failure: 'no_recipes' } },
  })
  await user.click(composeButton())
  expect(calls).toContain('PUT /api/plan')
  expect(calls).not.toContain('POST /api/plan/solve')
  saving.release({ body: { ...passed, start_date: '2026-09-28' } })
  await waitFor(() => expect(calls).toContain('POST /api/plan/solve'))
})

test('the start date does not move under a running solve', async () => {
  const solving = held()
  const { user, router, calls } = await mountStep('/plan/review', { 'POST /api/plan/solve': solving.reply })
  await user.click(composeButton())
  await screen.findByRole('dialog', { name: 'Composing the week' })
  await act(() => router.navigate('/recipes'))
  wednesday()
  await act(() => router.navigate('/plan/review'))
  await waitFor(() => expect(calls.filter((call) => call === 'GET /api/plan')).toHaveLength(2))
  await waitFor(() => expect(standfirst()).toContain('Six recipes in play.'))
  expect(calls).not.toContain('PUT /api/plan')
})

// A save that ends after its step was left.

test.each([
  ['a skipped meal', '/plan/schedule', 'Schedule', 'Next: Goals', async (user: User) => {
    await user.click(screen.getAllByRole('button', { name: /^Dinner/ })[0]!)
  }],
  ['a typed time', '/plan/time', 'Time', 'Next: Review', async (user: User) => {
    await user.clear(screen.getByRole('textbox', { name: 'Seconds allowed' }))
    await user.type(screen.getByRole('textbox', { name: 'Seconds allowed' }), '45')
  }],
])('%s whose save fails after Next is told on the next step, until the owner moves on', async (_, path, name, next, change) => {
  const saving = held()
  const { user } = await mountStep(path, { 'PUT /api/plan': saving.reply })
  await change(user)
  await user.click(screen.getByRole('link', { name: next }))
  expect(screen.queryByRole('alert')).toBeNull()
  saving.release(500)
  expect((await screen.findByRole('alert')).textContent).toBe(`The change to ${name} could not be saved. Go back and make it again.`)
  await user.click(screen.getByRole('link', { name }))
  expect(screen.queryByRole('alert')).toBeNull()
})

test('a time typed is saved when the browser leads away', async () => {
  const sent: PlanFields[] = []
  const { router } = await mountStep('/plan/time', {
    'PUT /api/plan': (body) => {
      sent.push(body as PlanFields)
      return { body: { ...plan(), ...(body as object) } }
    },
  })
  const field = screen.getByRole('textbox', { name: 'Seconds allowed' })
  fireEvent.change(field, { target: { value: '45' } })
  await act(() => router.navigate('/plan/review'))
  await waitFor(() => expect(sent.map((fields) => fields.solve_time_limit)).toEqual([45]))
  expect(await screen.findByText('Up to 45 seconds to think it over.')).toBeDefined()
})

test('the error of a time out of range takes the note’s place, so Next does not move under the press', async () => {
  const { user } = await mountStep('/plan/time')
  const note = 'If time runs out, you still get the best plan found so far.'
  expect(screen.getByText(note)).toBeDefined()
  const field = screen.getByRole('textbox', { name: 'Seconds allowed' })
  await user.clear(field)
  await user.type(field, '999{Enter}')
  expect(screen.getByRole('alert')).toBeDefined()
  expect(screen.queryByText(note)).toBeNull()
})
