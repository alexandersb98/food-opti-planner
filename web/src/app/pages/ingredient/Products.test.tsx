import { act, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import type { Ingredient, IngredientProduct } from '../../../api/types'
import { attribute, conversion, ingredient, product, productHit } from '../../../test-data'
import { findProducts } from '../../stores/productRun'
import { fakeServer, mountApp, unitRoutes, type FakeReply, type FakeServer } from '../../test-app'

// The products of an ingredient: the section on its page, the search and the
// questions asked when one is accepted or removed.

afterEach(() => {
  vi.unstubAllGlobals()
})

const protein = attribute({ id: 1, name: 'Protein', unit: 'g', decimals: 1 })
const cost = attribute({ id: 2, name: 'Cost', unit: 'kr', decimals: 2, is_price: true })

const yellow = productHit({ store_id: '11', name: 'Fabel Gul Lök' })
const red = productHit({ store_id: '12', name: 'Fabel Röd Lök', pack_text: '1,5 kg', pack_amount: '1.5', pack_unit: 'kg', price: '14.5', unit_price: '28' })
const eggs = productHit({
  store_id: '13', name: 'Fabel Ägg', pack_text: '10 st', pack_amount: '10', pack_unit: 'st', price: '40', unit_price: '4', unit_price_unit: 'st',
})

const yellowIn = product({ product_id: 1, ...yellow, is_default: true })
const redIn = product({ product_id: 2, ...red })
const eggsIn = product({ product_id: 3, ...eggs, is_default: true })

const SEARCH = 'GET /api/products/search'
const PRODUCTS = '/api/ingredients/3/products'
const problem = (attribute_id: number, from_unit: string) => ({
  attribute_id, origin: 'missing' as const, num: null, den: null, value: null, problem: { from_unit, to_unit: 'g' },
})

const onion = (products: IngredientProduct[] = [], fields: Partial<Ingredient> = {}) =>
  ingredient({ id: 3, name: 'Onion', values: [{ attribute_id: 1, value: '1.2' }], products, ...fields })

/** The ingredient's page on a server that keeps the ingredient: a route that
 * answers one stores it, so reading it anew gives the same. */
async function openPage(start: Ingredient, server: FakeServer = {}, storeOn = true) {
  const state = { now: start }
  const sent: { call: string; body: unknown }[] = []
  const routes = Object.fromEntries(
    Object.entries(server).map(([call, handler]) => [
      call,
      async (body: unknown) => {
        if (!call.startsWith('GET')) sent.push({ call, body })
        const reply = await (typeof handler === 'function' ? handler(body) : handler)
        if (typeof reply === 'object' && call.includes(PRODUCTS) && (reply.status ?? 200) === 200) state.now = reply.body as Ingredient
        return reply
      },
    ]),
  )
  const calls = fakeServer({
    'GET /api/session': 204,
    'GET /api/health': { body: { database: true, ai_configured: false, store_configured: storeOn } },
    'GET /api/counts': { body: { recipes: 0, ingredients: 1, attributes: 2, tags: 0 } },
    ...unitRoutes(),
    'GET /api/attributes': { body: [protein, cost] },
    'GET /api/tags': { body: [] },
    'GET /api/ingredients': { body: [] },
    'GET /api/ingredients/3': () => ({ body: state.now }),
    ...routes,
  })
  const app = await mountApp('/ingredients/3')
  await screen.findByRole('heading', { name: 'Products' }, { timeout: 5000 })
  await waitFor(() => expect(calls).toContain('GET /api/units'))
  await waitFor(() => expect(calls).toContain('GET /api/health'))
  return { ...app, calls, sent, state }
}
type Page = Awaited<ReturnType<typeof openPage>>

const section = () => screen.getByRole('region', { name: 'Products' })
const rows = () => {
  const list = within(section()).queryByRole('list', { name: 'Accepted products' })
  return list ? within(list).getAllByRole('listitem') : []
}
const names = () => rows().map((row) => row.querySelector('.prod-name > span')?.textContent + (row.querySelector('.prod-default') ? ' (default)' : ''))
const button = (name: string | RegExp, within_: HTMLElement = section()) => within(within_).getByRole('button', { name })
const proteinBox = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Protein' })
const refusal = (status: number, type: string, loc: string[] = ['store']): FakeReply => ({ status, body: { detail: [{ loc, type, msg: 'x' }] } })

async function openSearch(page: Page) {
  await page.user.click(await within(section()).findByRole('button', { name: '+ Find a product' }))
  return screen.findByRole('dialog', { name: 'Find a product' })
}

async function searchFor(page: Page, phrase: string) {
  const sheet = await openSearch(page)
  const box = within(sheet).getByRole('searchbox', { name: 'Search Mathem' })
  await page.user.clear(box)
  await page.user.type(box, `${phrase}{Enter}`)
  return sheet
}

const sheetGone = (name = 'Find a product') => waitFor(() => expect(screen.queryByRole('dialog', { name })).toBeNull())

/** A promise the test settles. */
function later() {
  let release: (reply: FakeReply) => void = () => {}
  const reply = new Promise<FakeReply>((resolve) => (release = resolve))
  return { reply, release: (value: FakeReply) => act(async () => release(value)) }
}

test('a product shows its link, pack, prices, default mark and when it was checked', async () => {
  await openPage(onion([yellowIn, { ...redIn, fetched_at: null }]))
  expect(names()).toEqual(['Fabel Gul Lök (default)', 'Fabel Röd Lök'])
  const link = within(rows()[0]!).getByRole('link', { name: /Fabel Gul Lök/ })
  expect([link.getAttribute('href'), link.getAttribute('target'), link.getAttribute('rel')]).toEqual([yellow.url, '_blank', 'noreferrer'])
  expect(rows()[0]!.textContent).toContain('200 g · 4.00 kr · 20.00 kr/kg')
  expect(rows()[0]!.textContent).toMatch(/Checked 20 Dec/)
  expect(rows()[1]!.textContent).toContain('1.5 kg · 14.50 kr · 28.00 kr/kg')
  expect(rows()[1]!.textContent).toContain('Page not read yet')
})

test('a product’s name is text, and an address that is no web page is no link', async () => {
  await openPage(onion([{ ...yellowIn, name: '<img src=x onerror=alert(1)>', url: 'javascript:alert(1)' }]))
  expect(names()).toEqual(['<img src=x onerror=alert(1)> (default)'])
  expect(section().querySelector('img')).toBeNull()
  expect(within(section()).queryByRole('link')).toBeNull()
})

test('a new ingredient has no products section', async () => {
  fakeServer({ 'GET /api/session': 204, ...unitRoutes(), 'GET /api/attributes': { body: [] }, 'GET /api/tags': { body: [] } })
  await mountApp('/ingredients/new')
  await screen.findByRole('heading', { name: 'New ingredient' }, { timeout: 5000 })
  expect(screen.queryByRole('heading', { name: 'Products' })).toBeNull()
})

test('search and accept the first product: it becomes the default, and typed edits stay', async () => {
  const page = await openPage(onion(), {
    [SEARCH]: { body: [yellow, red] },
    [`POST ${PRODUCTS}`]: { body: onion([yellowIn]) },
  })
  expect(section().textContent).toContain('No products yet.')
  await page.user.clear(proteinBox())
  await page.user.type(proteinBox(), '9.9')
  const sheet = await openSearch(page)
  const box = within(sheet).getByRole<HTMLInputElement>('searchbox', { name: 'Search Mathem' })
  expect([document.activeElement, box.value]).toEqual([box, 'Onion'])
  await page.user.clear(box)
  await page.user.type(box, 'gul lök{Enter}')
  expect(await within(sheet).findByText('2 products')).toBeDefined()
  expect(page.calls.filter((c) => c.startsWith(SEARCH))).toEqual([`${SEARCH}?q=gul%20l%C3%B6k`])
  await page.user.click(button('Accept Fabel Gul Lök', sheet))
  await sheetGone()
  expect(page.sent).toEqual([{ call: `POST ${PRODUCTS}`, body: { hit: yellow, make_default: null } }])
  expect(names()).toEqual(['Fabel Gul Lök (default)'])
  expect(await screen.findByText('Accepted Fabel Gul Lök.')).toBeDefined()
  expect(proteinBox().value).toBe('9.9')
  // the ingredient is read anew after the change
  expect(page.calls.slice(page.calls.indexOf(`POST ${PRODUCTS}`))).toContain('GET /api/ingredients/3')
  expect(document.activeElement).toBe(button('+ Find a product'))
})

test.each([
  ['Keep the default', false, ['Fabel Gul Lök (default)', 'Fabel Röd Lök']],
  ['Make this the default', true, ['Fabel Röd Lök (default)', 'Fabel Gul Lök']],
])('with a default already, accepting asks: %s', async (answer, make_default, after) => {
  const page = await openPage(onion([yellowIn]), {
    [SEARCH]: { body: [yellow, red] },
    [`POST ${PRODUCTS}`]: {
      body: onion(make_default ? [{ ...redIn, is_default: true }, { ...yellowIn, is_default: false }] : [yellowIn, redIn]),
    },
  })
  const sheet = await searchFor(page, 'lök')
  // the one accepted already can't be accepted again
  expect(await within(sheet).findByText('Accepted')).toBeDefined()
  expect(within(sheet).queryByRole('button', { name: 'Accept Fabel Gul Lök' })).toBeNull()
  await page.user.click(button('Accept Fabel Röd Lök', sheet))
  expect(page.sent).toEqual([])
  expect(sheet.textContent).toContain('Fabel Gul Lök is the default now.')
  await page.user.click(button(answer, sheet))
  await sheetGone()
  expect(page.sent.map((s) => s.body)).toEqual([{ hit: red, make_default }])
  expect(names()).toEqual(after)
})

test('a double tap on Accept sends one', async () => {
  const answer = later()
  const page = await openPage(onion(), { [SEARCH]: { body: [yellow] }, [`POST ${PRODUCTS}`]: () => answer.reply })
  const sheet = await searchFor(page, 'lök')
  await page.user.dblClick(await within(sheet).findByRole('button', { name: 'Accept Fabel Gul Lök' }))
  await page.user.click(button('Accept Fabel Gul Lök', sheet))
  expect(page.sent).toHaveLength(1)
  expect(sheet.textContent).toContain('Accepting…')
  await answer.release({ body: onion([yellowIn]) })
  await sheetGone()
  expect(page.sent).toHaveLength(1)
})

test('the sheet can be left during an accept, whose answer still arrives, and closes no later sheet', async () => {
  const answer = later()
  const page = await openPage(onion(), { [SEARCH]: { body: [yellow] }, [`POST ${PRODUCTS}`]: () => answer.reply })
  const sheet = await searchFor(page, 'lök')
  await page.user.click(await within(sheet).findByRole('button', { name: 'Accept Fabel Gul Lök' }))
  await page.user.keyboard('{Escape}')
  await sheetGone()
  await openSearch(page)
  await answer.release({ body: onion([yellowIn]) })
  expect(names()).toEqual(['Fabel Gul Lök (default)'])
  expect(screen.getByRole('dialog', { name: 'Find a product' })).toBeDefined()
})

test('back from the questions returns to the hit', async () => {
  const page = await openPage(onion([yellowIn]), { [SEARCH]: { body: [red] } })
  const sheet = await searchFor(page, 'lök')
  await page.user.click(await within(sheet).findByRole('button', { name: 'Accept Fabel Röd Lök' }))
  await page.user.click(button('Back to results', sheet))
  expect(document.activeElement).toBe(button('Accept Fabel Röd Lök', sheet))
})

test('where the units don’t meet, accepting asks for the conversion in the same step', async () => {
  const page = await openPage(onion(), {
    [SEARCH]: { body: [eggs] },
    [`POST ${PRODUCTS}`]: { body: onion([{ ...eggsIn, conversion: { unit: 'st', factor: '58.5' } }]) },
  })
  const sheet = await searchFor(page, 'ägg')
  await page.user.click(await within(sheet).findByRole('button', { name: 'Accept Fabel Ägg' }))
  const box = within(sheet).getByRole<HTMLInputElement>('textbox', { name: '1 st in g' })
  await page.user.type(box, '0')
  await page.user.click(button('Accept', sheet))
  expect(within(sheet).getByRole('alert').textContent).toContain('Enter a number above 0.')
  expect(document.activeElement).toBe(box)
  await page.user.clear(box)
  await page.user.type(box, '58,5{Enter}')
  await sheetGone()
  expect(page.sent.map((s) => s.body)).toEqual([
    { hit: eggs, conversion: { unit: 'st', factor: '58.5' }, ingredient_unit: 'g', make_default: null },
  ])
  expect(rows()[0]!.textContent).toContain('1 st = 58.5 g, for this product only')
})

test('the conversion may be left empty', async () => {
  const page = await openPage(onion(), {
    [SEARCH]: { body: [eggs] },
    [`POST ${PRODUCTS}`]: { body: onion([eggsIn], { values_in_use: [problem(2, 'st')] }) },
  })
  const sheet = await searchFor(page, 'ägg')
  await page.user.click(await within(sheet).findByRole('button', { name: 'Accept Fabel Ägg' }))
  await page.user.click(button('Accept', sheet))
  await sheetGone()
  expect(page.sent.map((s) => s.body)).toEqual([{ hit: eggs, make_default: null }])
  expect(rows()[0]!.textContent).toContain('Its price isn’t used: st doesn’t convert to g.')
})

test('a conversion typed for a unit the ingredient no longer has is refused, and the page shows the ingredient as it is', async () => {
  let page: Page | null = null
  let refused = false
  page = await openPage(onion(), {
    [SEARCH]: { body: [eggs] },
    [`POST ${PRODUCTS}`]: () => {
      if (refused) return { body: onion([{ ...eggsIn, conversion: { unit: 'st', factor: '0.058' } }], { unit: 'kg', basis: '0.1' }) }
      refused = true
      page!.state.now = onion([], { unit: 'kg', basis: '0.1' }) // changed in another tab
      return refusal(409, 'unit_changed', ['body', 'ingredient_unit'])
    },
  })
  await page.user.clear(proteinBox())
  await page.user.type(proteinBox(), '9.9')
  const sheet = await searchFor(page, 'ägg')
  await page.user.click(await within(sheet).findByRole('button', { name: 'Accept Fabel Ägg' }))
  await page.user.type(within(sheet).getByRole('textbox', { name: '1 st in g' }), '58')
  await page.user.click(button('Accept', sheet))
  expect((await within(sheet).findByRole('alert')).textContent).toContain('The ingredient is now measured in kg')
  const box = within(sheet).getByRole<HTMLInputElement>('textbox', { name: '1 st in kg' })
  expect(box.value).toBe('') // 58 was typed for g
  await page.user.type(box, '0.058')
  expect(within(sheet).queryByRole('alert')).toBeNull()
  await page.user.click(button('Accept', sheet))
  await sheetGone()
  expect(page.sent.map((s) => (s.body as { ingredient_unit: string }).ingredient_unit)).toEqual(['g', 'kg'])
  // the fields that were not edited follow, the typed one stays
  expect(screen.getByRole<HTMLInputElement>('combobox', { name: 'Measured in' }).value).toContain('kg')
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Value basis' }).value).toBe('0.1')
  expect(proteinBox().value).toBe('9.9')
})

test('Make default switches, and the focus stays on the product', async () => {
  const page = await openPage(onion([yellowIn, redIn]), {
    [`PUT ${PRODUCTS}/2`]: { body: onion([{ ...redIn, is_default: true }, { ...yellowIn, is_default: false }]) },
  })
  await page.user.click(button('Make default: Fabel Röd Lök'))
  await waitFor(() => expect(names()).toEqual(['Fabel Röd Lök (default)', 'Fabel Gul Lök']))
  expect(page.sent.map((s) => s.body)).toEqual([{ make_default: true }])
  expect(document.activeElement).toBe(within(rows()[0]!).getByRole('link'))
})

test('a failed switch says so on the product, and the typed edits stay', async () => {
  const page = await openPage(onion([yellowIn, redIn]), { [`PUT ${PRODUCTS}/2`]: 500 })
  await page.user.clear(proteinBox())
  await page.user.type(proteinBox(), '9.9')
  await page.user.click(button('Make default: Fabel Röd Lök'))
  expect((await within(rows()[1]!).findByRole('alert')).textContent).toBe('Could not save. Try again.')
  expect(names()).toEqual(['Fabel Gul Lök (default)', 'Fabel Röd Lök'])
  expect(proteinBox().value).toBe('9.9')
})

test('a product removed in another tab is gone after a try to change it', async () => {
  const page: Page = await openPage(onion([yellowIn, redIn]), {
    [`PUT ${PRODUCTS}/2`]: () => {
      page.state.now = onion([yellowIn])
      return { status: 404, body: { detail: 'No such product' } }
    },
  })
  await page.user.click(button('Make default: Fabel Röd Lök'))
  await waitFor(() => expect(names()).toEqual(['Fabel Gul Lök (default)']))
  expect(within(section()).getByRole('alert').textContent).toBe('Fabel Röd Lök was removed somewhere else, so nothing was saved.')
  expect(section().contains(document.activeElement)).toBe(true)
})

const noSuch: FakeReply = { status: 422, body: { detail: [{ loc: ['body', 'product_id'], type: 'unknown_product', msg: 'x' }] } }

test.each([
  ['asked at once', product({ product_id: 1, ...yellow, status: 'suggested' }), 'Fabel Gul Lök'],
  ['asked in a sheet', product({ product_id: 3, ...eggs, status: 'suggested' }), 'Fabel Ägg'],
])('a suggestion removed in another tab says so in the section: %s', async (_, suggestion, name) => {
  const page: Page = await openPage(onion([suggestion]), {
    [`POST ${PRODUCTS}`]: () => {
      page.state.now = onion()
      return noSuch
    },
  })
  await page.user.click(await within(section()).findByRole('button', { name: `Accept ${name}` }))
  const sheet = screen.queryByRole('dialog', { name: 'Accept a product' })
  if (sheet) await page.user.click(button('Accept', sheet))
  await sheetGone('Accept a product')
  expect((await within(section()).findByRole('alert')).textContent).toBe(`${name} was removed somewhere else, so nothing was saved.`)
  await waitFor(() => expect(section().contains(document.activeElement)).toBe(true))
})

test.each([
  ['Edit the conversion of Fabel Ägg', 'dialog', 'Save'],
  ['Remove Fabel Ägg', 'alertdialog', 'Remove'],
])('a sheet about a product removed in another tab closes and the section says so: %s', async (opener, role, submit) => {
  const gone = (): FakeReply => {
    page.state.now = onion()
    return { status: 404, body: { detail: 'No such product' } }
  }
  const page: Page = await openPage(onion([{ ...eggsIn, conversion: { unit: 'st', factor: '58' } }]), {
    [`PUT ${PRODUCTS}/3`]: gone,
    [`DELETE ${PRODUCTS}/3`]: gone,
  })
  await page.user.click(button(opener))
  await page.user.click(button(submit, await screen.findByRole(role)))
  await waitFor(() => expect(screen.queryByRole(role)).toBeNull())
  expect(within(section()).getByRole('alert').textContent).toContain('Fabel Ägg was removed somewhere else')
  await waitFor(() => expect(section().contains(document.activeElement)).toBe(true))
})

test('an accept that was stored counts, though its answer was lost', async () => {
  const page: Page = await openPage(onion(), {
    [SEARCH]: { body: [yellow] },
    [`POST ${PRODUCTS}`]: () => {
      page.state.now = onion([yellowIn])
      return 500
    },
  })
  const sheet = await searchFor(page, 'lök')
  await page.user.click(await within(sheet).findByRole('button', { name: 'Accept Fabel Gul Lök' }))
  await sheetGone()
  expect(await screen.findByText('Accepted Fabel Gul Lök.')).toBeDefined()
  expect(names()).toEqual(['Fabel Gul Lök (default)'])
})

test('a lost answer beside another tab’s accept of the same product is not called stored', async () => {
  const page: Page = await openPage(onion([yellowIn]), {
    [SEARCH]: { body: [red] },
    [`POST ${PRODUCTS}`]: () => {
      page.state.now = onion([yellowIn, redIn]) // accepted there, but not as the default
      return 500
    },
  })
  const sheet = await searchFor(page, 'lök')
  await page.user.click(await within(sheet).findByRole('button', { name: 'Accept Fabel Röd Lök' }))
  await page.user.click(button('Make this the default', sheet))
  expect((await within(sheet).findByRole('alert')).textContent).toContain('changed somewhere else')
})

test('a switch and a removal that were stored count, though the answers were lost', async () => {
  const page: Page = await openPage(onion([yellowIn, redIn]), {
    [`PUT ${PRODUCTS}/2`]: () => {
      page.state.now = onion([{ ...redIn, is_default: true }, { ...yellowIn, is_default: false }])
      return 500
    },
    [`DELETE ${PRODUCTS}/1`]: () => {
      page.state.now = onion([{ ...redIn, is_default: true }])
      return 500
    },
  })
  await page.user.click(button('Make default: Fabel Röd Lök'))
  expect(await screen.findByText('Fabel Röd Lök is now the default.')).toBeDefined()
  await page.user.click(button('Remove Fabel Gul Lök'))
  await page.user.click(button('Remove', await screen.findByRole('alertdialog')))
  await waitFor(() => expect(names()).toEqual(['Fabel Röd Lök (default)']))
  expect(within(section()).queryByRole('alert')).toBeNull()
})

test('a product is never asked to take over from itself', async () => {
  const suggestion = product({ product_id: 3, ...eggs, status: 'suggested' })
  const page: Page = await openPage(onion([suggestion]), {
    [`POST ${PRODUCTS}`]: () => {
      // accepted in another tab with a number of its own, and this answer is lost
      page.state.now = onion([{ ...eggsIn, conversion: { unit: 'st', factor: '60' } }])
      return 500
    },
  })
  await page.user.click(await within(section()).findByRole('button', { name: 'Accept Fabel Ägg' }))
  const sheet = await screen.findByRole('dialog', { name: 'Accept a product' })
  await page.user.type(within(sheet).getByRole('textbox', { name: '1 st in g' }), '58{Enter}')
  expect((await within(sheet).findByRole('alert')).textContent).toContain('changed somewhere else')
  expect(sheet.textContent).not.toContain('is the default now')
  expect(within(sheet).queryByRole('button', { name: 'Make this the default' })).toBeNull()
})

test('a value typed here never lands on a basis from another tab', async () => {
  const page: Page = await openPage(onion([yellowIn, redIn]), {
    [`PUT ${PRODUCTS}/2`]: () => ({ body: onion([{ ...redIn, is_default: true }], { basis: '50', values: [{ attribute_id: 1, value: '0.6' }] }) }),
  })
  await page.user.clear(proteinBox())
  await page.user.type(proteinBox(), '9.9')
  await page.user.click(button('Make default: Fabel Röd Lök'))
  await waitFor(() => expect(names()).toEqual(['Fabel Röd Lök (default)']))
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Value basis' }).value).toBe('100')
  expect(proteinBox().value).toBe('9.9')
})

test.each([
  ['1 st', 'One of Mathem’s pieces counts as one of yours, even if it is a whole bag.'],
  ['10 st', null],
])('an ingredient counted in st, a pack of %s', async (pack, text) => {
  const amount = pack.split(' ')[0]!
  await openPage(onion([{ ...eggsIn, pack_text: pack, pack_amount: amount }], { unit: 'st', basis: '1' }))
  if (text) await waitFor(() => expect(rows()[0]!.textContent).toContain(text))
  expect(rows()[0]!.textContent).not.toContain('taken to be')
  if (!text) expect(rows()[0]!.textContent).not.toContain('Mathem’s pieces')
})

test.each([
  ['1 000', 'That isn’t a number.'],
  ['1\u00a0000', 'That isn’t a number.'],
  ['about 60', 'That isn’t a number.'],
  ['-5', 'Enter a number above 0.'],
])('a conversion typed as "%s" says what is wrong with it', async (typed, text) => {
  const page = await openPage(onion(), { [SEARCH]: { body: [eggs] } })
  const sheet = await searchFor(page, 'ägg')
  await page.user.click(await within(sheet).findByRole('button', { name: 'Accept Fabel Ägg' }))
  const box = within(sheet).getByRole('textbox', { name: '1 st in g' })
  await page.user.type(box, `${typed}{Enter}`)
  expect(within(sheet).getByRole('alert').textContent).toContain(text)
  expect(document.activeElement).toBe(box)
  expect(page.sent).toEqual([])
})

test('a number the server refuses takes the focus to its field', async () => {
  const page = await openPage(onion(), {
    [SEARCH]: { body: [eggs] },
    [`POST ${PRODUCTS}`]: refusal(422, 'decimal_max_places', ['body', 'conversion', 'factor']),
  })
  const sheet = await searchFor(page, 'ägg')
  await page.user.click(await within(sheet).findByRole('button', { name: 'Accept Fabel Ägg' }))
  const box = within(sheet).getByRole('textbox', { name: '1 st in g' })
  expect(sheet.textContent).toContain('How many g is 1 st, one of the 10 in the pack?')
  expect(sheet.textContent).not.toContain('bag')
  await page.user.type(box, '1.23456789')
  await page.user.click(button('Accept', sheet))
  expect((await within(sheet).findByRole('alert')).textContent).toContain('at most 9 digits')
  expect(document.activeElement).toBe(box)
})

test('a suggested conversion the app could do without doesn’t claim that it can’t convert', async () => {
  const suggestion = product({ product_id: 1, ...yellow, status: 'suggested', conversion: { unit: 'st', factor: '90' } })
  const page = await openPage(onion([suggestion]))
  await page.user.click(await within(section()).findByRole('button', { name: 'Accept Fabel Gul Lök' }))
  const sheet = await screen.findByRole('dialog', { name: 'Accept a product' })
  expect(sheet.textContent).not.toContain('can’t convert')
  expect(sheet.textContent).toContain('How many g is 1 st')
})

test('the search is offered only once Mathem is known to be on', async () => {
  const health = later()
  await openPage(onion([product({ product_id: 3, ...eggs, status: 'suggested' })]), { 'GET /api/health': () => health.reply })
  expect(within(section()).queryByRole('button')).toBeNull()
  await health.release({ body: { database: true, ai_configured: false, store_configured: false } })
  expect(within(section()).queryByRole('button')).toBeNull()
  expect(section().textContent).toContain('MATHEM_CONTACT')
})

test.each([
  ['Fabel Röd Lök', '2', ['Fabel Röd Lök (default)']],
  ['None: use the ingredient’s own values', 'none', ['Fabel Röd Lök']],
])('removing the default asks who takes over: %s', async (choice, new_default, after) => {
  const page = await openPage(onion([yellowIn, redIn]), {
    [`DELETE ${PRODUCTS}/1`]: { body: onion([{ ...redIn, is_default: new_default !== 'none' }]) },
  })
  await page.user.click(button('Remove Fabel Gul Lök'))
  const question = await screen.findByRole('alertdialog', { name: 'Remove Fabel Gul Lök?' })
  await page.user.click(within(question).getByRole('radio', { name: choice }))
  await page.user.click(button('Remove', question))
  await waitFor(() => expect(names()).toEqual(after))
  expect(page.calls).toContain(`DELETE ${PRODUCTS}/1?new_default=${new_default}`)
  await waitFor(() => expect(document.activeElement).toBe(button('+ Find a product')))
})

test.each([
  ['the only product', [yellowIn], 'Fabel Gul Lök', 1, 'It is the only product.'],
  ['one that is not the default', [yellowIn, redIn], 'Fabel Röd Lök', 2, 'aren’t in use now'],
])('removing %s asks only whether to', async (_, products, name, id, text) => {
  const page = await openPage(onion(products), {
    [`DELETE ${PRODUCTS}/${id}`]: { body: onion(products.filter((p) => p.name !== name)) },
  })
  await page.user.click(button(`Remove ${name}`))
  const question = await screen.findByRole('alertdialog')
  expect(question.textContent).toContain(text)
  expect(within(question).queryByRole('radio')).toBeNull()
  await page.user.click(button('Remove', question))
  await waitFor(() => expect(names().join()).not.toContain(name))
  expect(page.calls).toContain(`DELETE ${PRODUCTS}/${id}`)
})

test('a conversion the default lacks can be added, then removed', async () => {
  const bare = onion([eggsIn], { values_in_use: [problem(1, 'ml'), problem(2, 'st')] })
  const page = await openPage(bare, {
    [`PUT ${PRODUCTS}/3`]: (body) => {
      const { conversion } = body as { conversion: IngredientProduct['conversion'] }
      return { body: conversion ? onion([{ ...eggsIn, conversion }]) : bare }
    },
  })
  expect(rows()[0]!.textContent).toContain('Its nutrition isn’t used: ml doesn’t convert to g.')
  await page.user.click(button('Add 1 st = … g for Fabel Ägg'))
  let sheet = await screen.findByRole('dialog', { name: 'Conversion for a product' })
  await page.user.type(within(sheet).getByRole('textbox', { name: '1 st in g' }), '58{Enter}')
  await sheetGone('Conversion for a product')
  expect(rows()[0]!.textContent).toContain('1 st = 58 g, for this product only')
  expect(rows()[0]!.textContent).not.toContain('isn’t used')

  await page.user.click(button('Edit the conversion of Fabel Ägg'))
  sheet = await screen.findByRole('dialog', { name: 'Conversion for a product' })
  expect(within(sheet).getByRole<HTMLInputElement>('textbox', { name: '1 st in g' }).value).toBe('58')
  await page.user.click(button('Remove the conversion', sheet))
  await sheetGone('Conversion for a product')
  expect(rows()[0]!.textContent).toContain('Its price isn’t used: st doesn’t convert to g.')
  expect(page.sent.map((s) => s.body)).toEqual([
    { conversion: { unit: 'st', factor: '58' }, ingredient_unit: 'g', make_default: false },
    { conversion: null, make_default: false },
  ])
  // saving a conversion does not save the ingredient around it
  expect(page.calls.filter((c) => c === 'PUT /api/ingredients/3')).toEqual([])
})

test('a basis that can’t be converted for want of the units is asked again before a save', async () => {
  const page = await openPage(onion([yellowIn, redIn]), {
    'GET /api/units': 500,
    [`PUT ${PRODUCTS}/2`]: { body: onion([{ ...redIn, is_default: true }], { unit: 'kg', basis: '0.05' }) },
  })
  await page.user.clear(proteinBox())
  await page.user.type(proteinBox(), '9.9')
  await page.user.click(button('Make default: Fabel Röd Lök'))
  await waitFor(() => expect(names()).toEqual(['Fabel Röd Lök (default)']))
  await page.user.click(screen.getByRole('button', { name: 'Save' }))
  const basis = screen.getByRole<HTMLInputElement>('textbox', { name: 'Value basis' })
  expect([basis.value, basis.getAttribute('aria-invalid'), proteinBox().value]).toEqual(['', 'true', '9.9'])
  expect(screen.getByRole<HTMLInputElement>('combobox', { name: 'Measured in' }).value).toBe('kg')
  expect(page.calls.filter((c) => c === 'PUT /api/ingredients/3')).toEqual([])
})

test('one conversion that the price and the nutrition both need is offered once, after both', async () => {
  await openPage(onion([yellowIn], { values_in_use: [problem(1, 'ml'), problem(2, 'l')] }))
  await waitFor(() => expect(within(section()).getAllByRole('button', { name: /^Add 1/ })).toHaveLength(1))
  const text = rows()[0]!.textContent
  expect(text.indexOf('Add 1 dl')).toBeGreaterThan(text.indexOf('Its nutrition isn’t used'))
  expect(text.indexOf('Its nutrition isn’t used')).toBeGreaterThan(text.indexOf('Its price isn’t used'))
})

test('the note under a field says where its conversion is added', async () => {
  await openPage(onion([eggsIn], { values_in_use: [problem(1, 'ml'), problem(2, 'st')] }))
  expect(screen.getAllByText(/would fix that\. See Products below\.$/)).toHaveLength(2)
})

test('a product with one conversion points to Conversions for another', async () => {
  await openPage(onion([{ ...eggsIn, conversion: { unit: 'st', factor: '58' } }], { values_in_use: [problem(1, 'ml')] }))
  expect(rows()[0]!.textContent).toContain('Add 1 dl = … g under Conversions.')
  expect(within(section()).queryByRole('button', { name: /^Add 1/ })).toBeNull()
})

test('a pack without a size offers no conversion', async () => {
  await openPage(onion([yellowIn], { values_in_use: [problem(2, '')] }))
  expect(rows()[0]!.textContent).toContain('the pack’s size couldn’t be read')
  expect(within(section()).queryByRole('button', { name: /^Add 1/ })).toBeNull()
})

test('a price per piece only shows what a piece is taken to be, to correct', async () => {
  const page = await openPage(onion([eggsIn], { conversions: [conversion({ id: 1, unit: 'st', factor: '60' })] }))
  await waitFor(() => expect(rows()[0]!.textContent).toContain('Priced per piece: 1 st is taken to be 60 g. That is one of the 10 in the pack.'))
  await page.user.click(button('Correct this for Fabel Ägg'))
  const sheet = await screen.findByRole('dialog', { name: 'Conversion for a product' })
  expect(within(sheet).getByRole('textbox', { name: '1 st in g' })).toBeDefined()
  expect(sheet.textContent).toContain('one of the 10 in the pack')
  expect(document.body.textContent).not.toContain('bag')
})

test('a pack of one piece, or without a count, can be a whole bag', async () => {
  const bag = { ...eggsIn, pack_text: '1 st', pack_amount: '1' }
  const page = await openPage(onion([bag], { conversions: [conversion({ id: 1, unit: 'st', factor: '60' })] }), {
    [SEARCH]: { body: [{ ...eggs, store_id: '14', name: 'Fabel Påse', pack_text: 'påse', pack_amount: null, pack_unit: null }] },
  })
  await waitFor(() => expect(rows()[0]!.textContent).toContain('That is the piece as Mathem sells it, which can be a whole bag.'))
  await page.user.click(button('Correct this for Fabel Ägg'))
  expect((await screen.findByRole('dialog')).textContent).toContain('which can be a whole bag')
})

test('the question for a pack without a count warns of a whole bag', async () => {
  const page = await openPage(onion(), { [SEARCH]: { body: [{ ...eggs, pack_text: 'påse', pack_amount: null, pack_unit: null }] } })
  const sheet = await searchFor(page, 'ägg')
  await page.user.click(await within(sheet).findByRole('button', { name: 'Accept Fabel Ägg' }))
  expect(sheet.textContent).toContain('How many g is 1 st, as Mathem sells it? It can be a whole bag.')
})

test('a conversion that was stored counts, though its answer was lost', async () => {
  const page: Page = await openPage(onion([eggsIn], { values_in_use: [problem(2, 'st')] }), {
    [`PUT ${PRODUCTS}/3`]: () => {
      page.state.now = onion([{ ...eggsIn, conversion: { unit: 'st', factor: '58.5' } }])
      return 500
    },
  })
  await page.user.click(button('Add 1 st = … g for Fabel Ägg'))
  const sheet = await screen.findByRole('dialog', { name: 'Conversion for a product' })
  await page.user.type(within(sheet).getByRole('textbox', { name: '1 st in g' }), '58,50{Enter}')
  await sheetGone('Conversion for a product')
  expect(await screen.findByText('Conversion saved.')).toBeDefined()
  expect(rows()[0]!.textContent).toContain('1 st = 58.5 g, for this product only')
})

test('a conversion that was not stored stays to be tried again', async () => {
  const page = await openPage(onion([{ ...eggsIn, conversion: { unit: 'st', factor: '60' } }]), { [`PUT ${PRODUCTS}/3`]: 500 })
  await page.user.click(button('Edit the conversion of Fabel Ägg'))
  const sheet = await screen.findByRole('dialog', { name: 'Conversion for a product' })
  await page.user.click(button('Remove the conversion', sheet))
  expect((await within(sheet).findByRole('alert')).textContent).toBe('Could not save. Try again.')
})

test('sold out and removed products say so and stay', async () => {
  await openPage(onion([
    { ...yellowIn, availability: 'sold_out' },
    { ...redIn, removed_at: '2026-12-20T12:00:00Z' },
  ]))
  expect(rows()[0]!.textContent).toContain('Sold out at Mathem.')
  expect(rows()[1]!.textContent).toContain('No longer sold at Mathem.')
})

test('a suggestion is accepted with the conversion suggested for it, once seen', async () => {
  const suggestion = product({ product_id: 3, ...eggs, status: 'suggested', conversion: { unit: 'st', factor: '58' }, fetched_at: null })
  const page = await openPage(onion([suggestion]), {
    [`POST ${PRODUCTS}`]: { body: onion([{ ...eggsIn, conversion: { unit: 'st', factor: '58' } }]) },
  })
  expect(rows()).toEqual([])
  await page.user.click(await within(section()).findByRole('button', { name: 'Accept Fabel Ägg' }))
  const sheet = await screen.findByRole('dialog', { name: 'Accept a product' })
  expect(within(sheet).getByRole<HTMLInputElement>('textbox', { name: '1 st in g' }).value).toBe('58')
  expect(sheet.textContent).toContain('The number is a suggestion')
  await page.user.click(button('Accept', sheet))
  await sheetGone('Accept a product')
  expect(page.sent.map((s) => s.body)).toEqual([
    { product_id: 3, conversion: { unit: 'st', factor: '58' }, ingredient_unit: 'g', make_default: null },
  ])
  expect(names()).toEqual(['Fabel Ägg (default)'])
  await waitFor(() => expect(document.activeElement).toBe(within(rows()[0]!).getByRole('link')))
})

test('a suggestion with nothing to ask is accepted at once', async () => {
  const page = await openPage(onion([product({ product_id: 1, ...yellow, status: 'suggested' })]), {
    [`POST ${PRODUCTS}`]: { body: onion([yellowIn]) },
  })
  await page.user.click(await within(section()).findByRole('button', { name: 'Accept Fabel Gul Lök' }))
  await waitFor(() => expect(names()).toEqual(['Fabel Gul Lök (default)']))
  expect(page.sent.map((s) => s.body)).toEqual([{ product_id: 1, make_default: null }])
})

test('no hits says so', async () => {
  const page = await openPage(onion(), { [SEARCH]: { body: [] } })
  const sheet = await searchFor(page, 'xyz')
  expect(await within(sheet).findByText(/Nothing at Mathem matches “xyz”/)).toBeDefined()
})

test.each([
  [refusal(502, 'store_unreachable'), 'Mathem can’t be reached.', true],
  [refusal(502, 'store_blocked'), 'Mathem refuses the app for now.', true],
  [refusal(502, 'store_unreadable'), 'Mathem’s answer couldn’t be read.', true],
  [refusal(503, 'store_not_configured'), 'Mathem is turned off on the server', false],
  [500, 'Could not search. Try again.', true],
])('a search that fails says why (%#), and typed edits stay', async (reply, text, retry) => {
  let answer: FakeReply = reply as FakeReply
  const page = await openPage(onion(), { [SEARCH]: () => answer })
  await page.user.clear(proteinBox())
  await page.user.type(proteinBox(), '9.9')
  const sheet = await searchFor(page, 'lök')
  expect((await within(sheet).findByRole('alert')).textContent).toContain(text)
  const again = within(sheet).queryByRole('button', { name: 'Try again' })
  expect(again !== null).toBe(retry)
  if (again) {
    answer = { body: [yellow] }
    await page.user.click(again)
    expect(await within(sheet).findByText('1 product')).toBeDefined()
  }
  await page.user.keyboard('{Escape}')
  await sheetGone()
  expect(proteinBox().value).toBe('9.9')
})

test('a plain search doesn’t wait for a run, and doesn’t say so', async () => {
  const run = later()
  const page = await openPage(onion(), { 'POST /api/products/find': () => run.reply, [SEARCH]: () => later().reply })
  void findProducts()
  const sheet = await searchFor(page, 'lök')
  expect(within(sheet).getByRole('status').textContent).toBe('Searching Mathem…')
  await run.release({ body: { done: 1, with_suggestions: 0, failed: [], remaining: 0, stopped: null } })
})

test('an empty search asks for words', async () => {
  const page = await openPage(onion(), { [SEARCH]: { body: [] } })
  const sheet = await searchFor(page, ' ')
  expect(within(sheet).getByRole('alert').textContent).toContain('Type what to search for.')
  expect(page.calls.filter((c) => c.startsWith(SEARCH))).toEqual([])
})

test('a slow search shows that it works, is not sent twice, and can be stopped', async () => {
  const slow = later()
  const page = await openPage(onion(), { [SEARCH]: () => slow.reply })
  const sheet = await searchFor(page, 'lök')
  expect(within(sheet).getByText('Searching Mathem…')).toBeDefined()
  await page.user.click(button('Search', sheet))
  expect(page.calls.filter((c) => c.startsWith(SEARCH))).toHaveLength(1)
  await page.user.click(button('Stop', sheet))
  expect(document.activeElement).toBe(within(sheet).getByRole('searchbox'))
  await slow.release({ body: [yellow] })
  expect(sheet.textContent).not.toContain('Fabel Gul Lök')
  expect(within(sheet).queryByText('Searching Mathem…')).toBeNull()
})

test('a late answer to an older search never replaces a newer one', async () => {
  const first = later()
  let page: Page | null = null
  page = await openPage(onion(), { [SEARCH]: () => (page!.calls.at(-1)!.endsWith('=a') ? first.reply : { body: [red] }) })
  const sheet = await searchFor(page, 'a')
  await page.user.type(within(sheet).getByRole('searchbox'), 'b{Enter}')
  expect(await within(sheet).findByRole('link', { name: /Fabel Röd Lök/ })).toBeDefined()
  await first.release({ body: [yellow] })
  expect(within(sheet).queryByRole('link', { name: /Fabel Gul Lök/ })).toBeNull()
})

test('a failed accept says so on the hit, and can be tried again', async () => {
  let answer: FakeReply = 500
  const page = await openPage(onion(), { [SEARCH]: { body: [yellow] }, [`POST ${PRODUCTS}`]: () => answer })
  const sheet = await searchFor(page, 'lök')
  await page.user.click(await within(sheet).findByRole('button', { name: 'Accept Fabel Gul Lök' }))
  expect((await within(sheet).findByRole('alert')).textContent).toBe('Could not save. Try again.')
  answer = { body: onion([yellowIn]) }
  await page.user.click(button('Accept Fabel Gul Lök', sheet))
  await sheetGone()
  expect(names()).toEqual(['Fabel Gul Lök (default)'])
})

test('with Mathem off the section says why and what to set, and accepted products can still be changed', async () => {
  const suggestion = product({ product_id: 3, ...eggs, status: 'suggested' })
  await openPage(onion([yellowIn, redIn, suggestion]), {}, false)
  expect(await within(section()).findByText(/set MATHEM_CONTACT/)).toBeDefined()
  expect(within(section()).queryByRole('button', { name: '+ Find a product' })).toBeNull()
  expect(within(section()).queryByRole('button', { name: /^Accept/ })).toBeNull()
  expect(section().textContent).toContain('Fabel Ägg')
  expect(names()).toEqual(['Fabel Gul Lök (default)', 'Fabel Röd Lök'])
  expect(button('Make default: Fabel Röd Lök')).toBeDefined()
  expect(button('Remove Fabel Gul Lök')).toBeDefined()
})

const mathem = (protein: number | null): FakeServer => ({
  'GET /api/data-sources/mathem': {
    body: { key: 'mathem', columns: [['price', 2], ['protein', protein]].map(([key, attribute_id], id) => ({ id, key, name: key, unit: '', withdrawn: false, attribute_id })) },
  },
})

test('while no nutrient of Mathem’s fills an attribute the section says so, and where to choose', async () => {
  await openPage(onion([yellowIn]), mathem(null))
  const line = await within(section()).findByText(/^Mathem’s nutrition fills no attribute yet, so none comes from a product\./)
  expect(within(line).getByRole('link', { name: 'Choose what Mathem fills' }).getAttribute('href')).toBe('/settings/data-sources/mathem')
})

test('with a nutrient mapped it says nothing of that', async () => {
  const page = await openPage(onion([yellowIn]), mathem(1))
  await waitFor(() => expect(page.calls).toContain('GET /api/data-sources/mathem'))
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
  expect(section().textContent).not.toContain('fills no attribute')
})

test.each([true, false])('Remove says that the product can’t be accepted again only while Mathem is off: on is %s', async (on) => {
  const page = await openPage(onion([yellowIn]), {}, on)
  await page.user.click(button('Remove Fabel Gul Lök'))
  const sheet = await screen.findByRole('alertdialog', { name: 'Remove Fabel Gul Lök?' })
  const said = sheet.getAttribute('aria-describedby')!.split(' ').map((id) => document.getElementById(id)!.textContent)
  expect(said).toEqual([
    'It is the only product. Recipes and plans go back to the ingredient’s own values.',
    ...(on ? [] : ['Mathem is turned off on the server, so this product can’t be accepted again until it is on.']),
  ])
})
