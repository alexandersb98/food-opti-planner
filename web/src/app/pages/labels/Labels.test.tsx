import { screen, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { label } from '../../../test-data'
import { fakeServer, mountApp, type FakeServer } from '../../test-app'

afterEach(() => {
  vi.unstubAllGlobals()
})

async function mountList(server: FakeServer) {
  const calls = fakeServer({ 'GET /api/session': 204, ...server })
  const app = await mountApp('/settings/labels')
  await screen.findByRole('heading', { level: 1, name: 'Labels' }, { timeout: 5000 })
  return { ...app, calls }
}

const row = async (name: string) => screen.findByRole('link', { name: new RegExp(`^${name}`) })

test('each label shows its name, its kind and how many foods are answered, and opens its page', async () => {
  await mountList({
    'GET /api/labels': {
      body: [
        label({ id: 1, name: 'Kind of food', food_count: 2606, answered: 2592, corrected: 3, due: 14 }),
        label({ id: 2, name: 'Spice', kind: 'yes_no', food_count: 2606, answered: 0, outdated: 2606, due: 2606 }),
        label({ id: 3, name: 'Sweetness', kind: 'score', food_count: 0, answered: 0 }),
      ],
    },
  })
  const kind = await row('Kind of food')
  expect(kind.getAttribute('href')).toBe('/settings/labels/1')
  expect(kind.textContent).toMatch(/Pick one · 2\s592 of 2\s606 answered/)
  expect(kind.textContent).not.toContain('outdated')
  expect((await row('Spice')).textContent).toMatch(/Yes or no · 0 of 2\s606 answered · 2\s606 outdated/)
  expect((await row('Sweetness')).textContent).toContain('Score · No foods to answer for')
  expect(screen.getByRole('link', { name: 'New label' }).getAttribute('href')).toBe('/settings/labels/new')
})

test('without labels the page explains what one is', async () => {
  await mountList({ 'GET /api/labels': { body: [] } })
  expect(await screen.findByText('No labels yet.')).toBeDefined()
  expect(screen.getByText(/A label is a question of yours, such as “Is this a spice\?”/)).toBeDefined()
  expect(screen.getByRole('link', { name: 'New label' })).toBeDefined()
})

test('a failed load says so and can be tried again', async () => {
  let status = 500
  const { user } = await mountList({ 'GET /api/labels': () => ({ status, body: [label({ id: 1, name: 'Spice' })] }) })
  const alert = await screen.findByRole('alert')
  expect(alert.textContent).toContain('Could not load the labels.')
  status = 200
  await user.click(within(alert).getByRole('button', { name: 'Try again' }))
  expect(await row('Spice')).toBeDefined()
})

test('Settings leads to the labels', async () => {
  fakeServer({ 'GET /api/session': 204, 'GET /api/labels': { body: [] } })
  const { user, router } = await mountApp('/settings')
  const part = await screen.findByRole('region', { name: 'Labels' }, { timeout: 5000 })
  await user.click(within(part).getByRole('link', { name: 'Your labels' }))
  await screen.findByText('No labels yet.', {}, { timeout: 5000 })
  expect(router.state.location.pathname).toBe('/settings/labels')
})
