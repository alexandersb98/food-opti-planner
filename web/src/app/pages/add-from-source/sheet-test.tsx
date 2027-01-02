import { act, screen, waitFor, within } from '@testing-library/react'
import { expect } from 'vitest'
import type { FoodPage, Label } from '../../../api/types'
import { dataSourceSummary, label, preferences } from '../../../test-data'
import { fakeServer, mountApp, type FakeReply, type FakeServer } from '../../test-app'

// What the tests of labels in Add from data source share: three labels, the
// sheet open on one source, and reading what it shows.

export const foodsPath = 'GET /api/data-sources/a/foods'

export const kind = label({ id: 1, name: 'Kind of food' })
export const spice = label({
  id: 2,
  name: 'Spice',
  kind: 'yes_no',
  options: [
    { id: 21, name: 'No', description: null, tag_id: null },
    { id: 22, name: 'Yes', description: null, tag_id: null },
  ],
})
export const sweet = label({
  id: 3,
  name: 'Sweetness',
  kind: 'score',
  options: ['not sweet', 'a little', 'very sweet'].map((name, i) => ({ id: 31 + i, name, description: null, tag_id: null })),
})

export function foodPage(foods: FoodPage['foods'], fields: Partial<FoodPage> = {}): FakeReply {
  return { body: { foods, total: foods.length, offset: 0, limit: 20, unanswered: [], ...fields } satisfies FoodPage }
}

/** The sheet over the Ingredients page. `foods` answers a search for foods,
 * given its query. */
export async function openSheet({
  labels = [kind, spice, sweet],
  foods,
  routes = {},
}: {
  labels?: Label[]
  foods: (query: URLSearchParams) => FakeReply | Promise<FakeReply>
  routes?: FakeServer
}) {
  const asked = () => calls.filter((call) => call.startsWith(`${foodsPath}?`)).map((call) => new URLSearchParams(call.split('?')[1]))
  const calls: string[] = fakeServer({
    'GET /api/session': 204,
    'GET /api/ingredients': { body: [] },
    'GET /api/attributes': { body: [] },
    'GET /api/labels': { body: labels },
    'GET /api/data-sources': { body: [dataSourceSummary({ key: 'a', name: 'Source A' })] },
    'GET /api/preferences': { body: preferences() },
    [foodsPath]: () => foods(asked().at(-1)!),
    ...routes,
  })
  const app = await mountApp('/ingredients')
  const open = async () => {
    await app.user.click(await screen.findByRole('button', { name: 'Add an ingredient' }))
    await app.user.click(screen.getByRole('button', { name: 'Add from data source' }))
    return within(await screen.findByRole('dialog', { name: 'Add from data source' }, { timeout: 3000 }))
  }
  return { ...app, calls, asked, open, sheet: await open() }
}

/** What the latest search asked of labels: its filters, then its sort. */
export const askedOf = (query: URLSearchParams | undefined) => [...(query?.getAll('filter') ?? []), ...(query?.getAll('sort') ?? [])]

/** The foods listed, each as its texts joined by " | ". */
export const rows = () =>
  [...document.querySelectorAll('.afs-results:not([hidden]) .afs-food')].map((row) =>
    [...row.children].map((part) => part.textContent?.replaceAll('\u00a0', ' ')).join(' | '),
  )

export const listed = (expected: string[]) => waitFor(() => expect(rows()).toEqual(expected))

/** Longer than the wait after the last key. */
export const pause = () => act(() => new Promise((resolve) => setTimeout(resolve, 400)))
