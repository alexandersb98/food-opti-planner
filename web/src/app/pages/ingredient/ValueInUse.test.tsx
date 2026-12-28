import { screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import type { Ingredient, ValueInUse } from '../../../api/types'
import { attribute, conversion, ingredient } from '../../../test-data'
import { fakeServer, mountApp, unitRoutes, type FakeServer } from '../../test-app'

// What the values' fields say when the ingredient has a product: the
// product's value beside the ingredient's own, or why it can't be used.

afterEach(() => {
  vi.unstubAllGlobals()
})

const cost = attribute({ id: 1, name: 'Cost', unit: 'kr', decimals: 2, is_price: true })
const protein = attribute({ id: 2, name: 'Protein', unit: 'g', decimals: 1 })
const fibre = attribute({ id: 3, name: 'Fibre', unit: 'g', decimals: 1 })
const energy = attribute({ id: 4, name: 'Energy', unit: 'kcal' })

const eggs: Ingredient['products'][number] = {
  product_id: 1, store_id: '1', name: 'Free-range eggs', brand: '', pack_text: '10 st', pack_amount: '10', pack_unit: 'st',
  price: '41', unit_price: '4.1', unit_price_unit: 'st', availability: 'available', url: 'https://store.invalid/products/1/',
  status: 'accepted', is_default: true, conversion: null, fetched_at: null, removed_at: null,
}
const fromProduct = (attribute_id: number, value: string): ValueInUse => ({
  attribute_id, origin: 'product', num: '1', den: '1', value, problem: null,
})
const unusable = (attribute_id: number, from_unit: string, to_unit: string): ValueInUse => ({
  attribute_id, origin: 'missing', num: null, den: null, value: null, problem: { from_unit, to_unit },
})

/** An egg in g: its protein is the product's, its fibre its own, its energy
 * missing, and its price per piece can't be used. */
const egg = ingredient({
  id: 7,
  name: 'Egg',
  values: [
    { attribute_id: 2, value: '13' },
    { attribute_id: 3, value: '0' },
  ],
  products: [eggs],
  values_in_use: [
    unusable(1, 'st', 'g'),
    fromProduct(2, '12.345678'),
    { attribute_id: 3, origin: 'generic', num: '0', den: '1', value: '0', problem: null },
  ],
})

async function openPage(shown: Ingredient, server: FakeServer = {}) {
  fakeServer({
    'GET /api/session': 204,
    'GET /api/counts': { body: { recipes: 0, ingredients: 1, attributes: 4, tags: 0 } },
    ...unitRoutes(),
    'GET /api/attributes': { body: [cost, protein, fibre, energy] },
    'GET /api/tags': { body: [] },
    'GET /api/ingredients/7': { body: shown },
    ...server,
  })
  const app = await mountApp('/ingredients/7')
  await screen.findByRole('textbox', { name: 'Name' }, { timeout: 3000 })
  return app
}

const field = (name: string) => screen.getByRole<HTMLInputElement>('textbox', { name })

/** What a field says is in use, or why not. */
function note(name: string) {
  const ids = field(name).getAttribute('aria-describedby')?.split(' ') ?? []
  return ids.map((id) => document.getElementById(id)?.textContent).join(' ')
}

const PRICE_UNUSABLE = 'Its product’s price isn’t used: st doesn’t convert to g. “1 st = … g” would fix that. See Products below.'

test('each value says what is in use: the product’s, its own, none, or why the product’s can’t be', async () => {
  await openPage(egg)
  expect([field('Protein').value, note('Protein')]).toEqual(['13', 'In use: 12.3 g, from Free-range eggs'])
  expect([field('Fibre').value, note('Fibre')]).toEqual(['0', ''])
  expect([field('Energy').value, note('Energy')]).toEqual(['', ''])
  expect([field('Cost').value, note('Cost')]).toEqual(['', PRICE_UNUSABLE])
})

test('the value in use names its own basis once the fields say another', async () => {
  const { user } = await openPage(egg)
  await user.clear(field('Value basis'))
  await user.type(field('Value basis'), '1')
  expect(note('Protein')).toBe('In use: 12.3 g per 100 g, from Free-range eggs')
  await user.type(field('Value basis'), '00.0')
  expect(note('Protein')).toBe('In use: 12.3 g, from Free-range eggs')
})

test('a field with an error is described by both', async () => {
  const { user } = await openPage(egg)
  await user.type(field('Protein'), 'x')
  await user.click(screen.getByRole('button', { name: 'Save' }))
  expect(note('Protein')).toBe('Enter a number, or leave it empty. In use: 12.3 g, from Free-range eggs')
})

test('a small value keeps two figures', async () => {
  await openPage({ ...egg, basis: '1', values_in_use: [fromProduct(1, '0.004137'), fromProduct(4, '1.4')] })
  expect(note('Cost')).toBe('In use: 0.0041 kr, from Free-range eggs')
  expect(note('Energy')).toBe('In use: 1 kcal, from Free-range eggs')
})

test.each([
  ['nutrition per 100 g of a food in pieces', { ...egg, unit: 'st', values_in_use: [unusable(2, 'g', 'st')] }, 'Protein',
    'Its product’s value isn’t used: g doesn’t convert to st. “1 kg = … st” would fix that. See Products below.'],
  ['nutrition per 100 ml of a food in g', { ...egg, values_in_use: [unusable(2, 'ml', 'g')] }, 'Protein',
    'Its product’s value isn’t used: ml doesn’t convert to g. “1 dl = … g” would fix that. See Products below.'],
  ['a pack without a size', { ...egg, values_in_use: [unusable(1, '', 'g')] }, 'Cost',
    'Its product’s price isn’t used: the pack’s size couldn’t be read.'],
  ['a unit of the attribute that no conversion of food reaches', { ...egg, values_in_use: [unusable(4, 'kJ', 'portion')] }, 'Energy',
    'Its product’s value isn’t used: kJ doesn’t convert to portion.'],
])('%s', async (_, shown, name, text) => {
  await openPage(shown)
  // the unit to ask in needs the unit catalogue
  await waitFor(() => expect(note(name)).toBe(text))
})

test('a new conversion brings the product’s price into use; if that can’t be read, the values say so', async () => {
  const piece = conversion({ id: 1, unit: 'st', factor: '58' })
  let answer: () => { body: Ingredient } | number = () => ({ body: egg })
  const { user } = await openPage(egg, {
    'GET /api/ingredients/7': () => answer(),
    'POST /api/ingredients/7/conversions': { status: 201, body: piece },
  })
  answer = () => 500
  await user.click(screen.getByRole('button', { name: '+ Add conversion' }))
  const sheet = within(await screen.findByRole('dialog', { name: 'New unit' }))
  await user.type(sheet.getByRole('combobox', { name: 'Unit' }), 'st')
  await user.type(sheet.getByRole('textbox', { name: 'How many g one makes' }), '58')
  await user.click(sheet.getByRole('button', { name: 'Save' }))
  const old = 'What is in use may be old: it could not be updated. Try again under Conversions.'
  expect(await screen.findByText(old)).toBeDefined()
  expect(note('Cost')).toBe(PRICE_UNUSABLE)
  answer = () => ({ body: { ...egg, conversions: [piece], values_in_use: [fromProduct(1, '7.068966')] } })
  await user.click(screen.getByRole('button', { name: 'Try again' }))
  await waitFor(() => expect(note('Cost')).toBe('In use: 7.07 kr, from Free-range eggs'))
  expect(screen.queryByText(old)).toBeNull()
})
