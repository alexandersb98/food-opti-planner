import { expect, test } from 'vitest'
import { detailRoutes, pageFor, registry, registryPage } from './registry'

test('the Contents pages in order, numbered from 1', () => {
  expect(registry.map(({ id, folio }) => [folio, id])).toEqual([
    [1, 'today'],
    [2, 'plan'],
    [3, 'menu'],
    [4, 'recipes'],
    [5, 'archive'],
    [6, 'ingredients'],
    [7, 'products'],
    [8, 'attributes'],
    [9, 'tags'],
    [10, 'settings'],
  ])
})

test('each page has its route and its message keys', () => {
  expect(registry.map(({ path }) => path)).toEqual(['/', '/plan/schedule', '/plans/new', '/recipes', '/plans', '/ingredients', '/products', '/attributes', '/tags', '/settings'])
  expect(registryPage('menu')).toMatchObject({
    title: 'shell.pages.menu.title',
    description: 'shell.pages.menu.description',
    run: 'shell.pages.menu.run',
  })
})

test('a Contents page belongs to itself', () => {
  for (const page of registry) expect(pageFor(page.path)).toBe(page)
})

test('a detail route belongs to the page that lists it', () => {
  const parents = Object.fromEntries(
    ['/plans/3', '/recipes/new', '/recipes/import', '/recipes/12', '/ingredients/new', '/ingredients/7', '/settings/data-sources/livsmedelsverket', '/settings/labels', '/settings/labels/new', '/settings/labels/3', '/settings/labels/3/corrections', '/plan', '/plan/schedule', '/plan/goals', '/plan/filters', '/plan/time', '/plan/review', '/plan/recipes'].map(
      (path) => [path, pageFor(path)?.id],
    ),
  )
  expect(parents).toEqual({
    '/plans/3': 'archive',
    '/recipes/new': 'recipes',
    '/recipes/import': 'recipes',
    '/recipes/12': 'recipes',
    '/ingredients/new': 'ingredients',
    '/ingredients/7': 'ingredients',
    '/settings/data-sources/livsmedelsverket': 'settings',
    '/settings/labels': 'settings',
    '/settings/labels/new': 'settings',
    '/settings/labels/3': 'settings',
    '/settings/labels/3/corrections': 'settings',
    '/plan': 'plan',
    '/plan/schedule': 'plan',
    '/plan/goals': 'plan',
    '/plan/filters': 'plan',
    '/plan/time': 'plan',
    '/plan/review': 'plan',
    '/plan/recipes': 'plan',
  })
  // the unsaved plan is The Menu itself, not a saved one
  expect(pageFor('/plans/new')?.id).toBe('menu')
  expect(detailRoutes.every(({ page }) => registryPage(page))).toBe(true)
})

test('a path the app does not have belongs to no page', () => {
  expect(pageFor('/nowhere')).toBeUndefined()
  expect(pageFor('/recipes/3/extra')).toBeUndefined()
  expect(pageFor('/plan/nowhere')).toBeUndefined()
})
