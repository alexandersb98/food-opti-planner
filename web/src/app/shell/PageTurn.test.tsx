import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeAll, expect, test } from 'vitest'
import { fakeServer, mountApp, type FakeServer } from '../test-app'

const session: FakeServer = { 'GET /api/session': 204 }

// The pages turned to here are lazy routes. The first import of each is a
// cold transform of its whole module graph, which on a busy machine (the
// full run) can take seconds: longer than a test's own 5 s. They are
// imported once here, with time of their own, so each test only waits for
// the router to take a bundle that is already in.
beforeAll(async () => {
  await Promise.all([
    import('../pages/menu/Menu'),
    import('../pages/archive/Archive'),
    import('../pages/recipe/RecipeSpread'),
    import('../pages/settings/Settings'),
  ])
}, 30_000)

/** Where the router is (its path). */
function where(router: Awaited<ReturnType<typeof mountApp>>['router']) {
  return router.state.location.pathname
}

/** A one-finger stroke from (x, y) by (dx, dy), starting on `element`. */
function swipe(element: Element, dx: number, dy = 0, x = 200, y = 400) {
  fireEvent.touchStart(element, { touches: [{ clientX: x, clientY: y }] })
  fireEvent.touchEnd(element, { touches: [], changedTouches: [{ clientX: x + dx, clientY: y + dy }] })
}

/** The page's title once it shows, with the shell's effects run: the title
 * can be found just before the swipe listeners are attached. */
async function heading(name: string) {
  const found = await screen.findByRole('heading', { level: 1, name })
  await act(async () => {})
  return found
}

function turnLinks() {
  return within(screen.getByRole('navigation', { name: 'Turn the page' })).queryAllByRole('link')
}

test('a left swipe on Today turns to Plan the week, and a right swipe on The Menu turns back to it', async () => {
  fakeServer(session)
  const { router } = await mountApp('/')
  swipe(await heading('Today'), -120)
  await waitFor(() => expect(where(router)).toBe('/plan/schedule'))

  await act(() => router.navigate('/plans/new'))
  swipe(await heading('The Menu'), 120)
  await waitFor(() => expect(where(router)).toBe('/plan/schedule'))
})

test('a swipe on a planning step does nothing', async () => {
  fakeServer(session)
  const { router } = await mountApp('/plan/goals')
  const title = await heading('What should the week achieve?')
  swipe(title, -120)
  swipe(title, 120)
  expect(where(router)).toBe('/plan/goals')
})

test('a planning step has its folio, but no links to the pages either side', async () => {
  fakeServer(session)
  await mountApp('/plan/schedule')
  await heading('When are you eating?')
  expect(screen.queryByRole('navigation', { name: 'Turn the page' })).toBeNull()
  expect(screen.queryByRole('link', { name: /^(Previous|Next) page/ })).toBeNull()
  expect(within(screen.getByRole('main')).getByText('Page 2')).toBeDefined()
})

test('planning steps slide in from the side they lie on', async () => {
  fakeServer(session)
  const { router } = await mountApp('/plan/goals')
  const main = await screen.findByRole('main')
  await act(() => router.navigate('/plan/time'))
  expect(main.getAttribute('data-enter')).toBe('next')
  await act(() => router.navigate('/plan/filters'))
  expect(main.getAttribute('data-enter')).toBe('previous')
  await act(() => router.navigate('/plans/new'))
  await waitFor(() => expect(main.getAttribute('data-enter')).toBe('next'))
})

test('a detail page turns from the page it belongs to', async () => {
  fakeServer(session)
  const { router } = await mountApp('/recipes/3')
  swipe(await screen.findByRole('main'), -120)
  await waitFor(() => expect(where(router)).toBe('/plans'))
})

test('a short, slow or mostly upright stroke is not a swipe', async () => {
  fakeServer(session)
  const { router } = await mountApp('/plans/new')
  const page = await heading('The Menu')
  swipe(page, -40)
  swipe(page, -120, 80)
  expect(where(router)).toBe('/plans/new')
})

test('no turn past the first or the last page', async () => {
  fakeServer(session)
  const { router } = await mountApp('/')
  swipe(await heading('Today'), 120)
  expect(where(router)).toBe('/')
})

test('a swipe that starts in an input or a data-no-swipe element does nothing', async () => {
  fakeServer(session)
  const { router } = await mountApp('/')
  const page = await screen.findByRole('main')
  // stand-ins for a page's field and its schedule grid
  const input = document.createElement('input')
  const grid = document.createElement('div')
  grid.dataset.noSwipe = ''
  const cell = grid.appendChild(document.createElement('span'))
  page.prepend(input, grid)

  swipe(input, -120)
  swipe(cell, -120)
  expect(where(router)).toBe('/')
  input.remove()
  grid.remove()
})

test('the foot of a page turns to the pages either side, named, and gives the folio', async () => {
  fakeServer(session)
  const { user, router } = await mountApp('/recipes')
  await heading('The recipe index')
  expect(turnLinks().map((link) => link.textContent)).toEqual(['Previous pageThe Menu', 'Next pageThe archive'])
  expect(turnLinks().map((link) => link.getAttribute('href'))).toEqual(['/plans/new', '/plans'])
  expect(within(screen.getByRole('main')).getByText('Page 4')).toBeDefined()

  await user.click(screen.getByRole('link', { name: /^Next page/ }))
  expect(where(router)).toBe('/plans')
  expect(await heading('The archive')).toBeDefined()
})

test('the first and last pages have one turn link each', async () => {
  fakeServer(session)
  await mountApp('/')
  await heading('Today')
  expect(turnLinks().map((link) => link.textContent)).toEqual(['Next pagePlan the week'])
})

test('the last page has only a previous page', async () => {
  fakeServer(session)
  await mountApp('/settings')
  await heading('Settings')
  expect(turnLinks().map((link) => link.textContent)).toEqual(['Previous pageTags'])
  expect(within(screen.getByRole('main')).getByText('Page 10')).toBeDefined()
})

test('the skip link moves focus to the page’s main region', async () => {
  fakeServer(session)
  const { user } = await mountApp('/recipes')
  await heading('The recipe index')
  await user.tab()
  const skip = screen.getByRole('link', { name: 'Skip to the page' })
  expect(document.activeElement).toBe(skip)

  await user.keyboard('{Enter}')
  expect(document.activeElement).toBe(screen.getByRole('main'))
})

test('Back returns to the page before', async () => {
  fakeServer(session)
  const { user, router } = await mountApp('/')
  await heading('Today')
  await user.click(screen.getByRole('link', { name: /^Next page/ }))
  await heading('When are you eating?')
  await router.navigate(-1)
  expect(where(router)).toBe('/')
  expect(await heading('Today')).toBeDefined()
})
