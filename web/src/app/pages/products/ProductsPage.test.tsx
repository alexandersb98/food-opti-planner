import { act, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import type { Ingredient, IngredientProduct, ProductReview, ReviewIngredient } from '../../../api/types'
import { attribute, ingredient, product, productHit } from '../../../test-data'
import { fakeServer, mountApp, unitRoutes, type FakeReply, type FakeServer } from '../../test-app'

// The Products page: the suggestions reviewed one ingredient at a time.

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const suggestion = (id: number, name: string, fields: Partial<IngredientProduct> = {}) =>
  product({ product_id: id, name, status: 'suggested', fetched_at: null, ...fields })
const yellow = suggestion(1, 'Fabel Gul Lök')
const bag = suggestion(2, 'Fabel Gul Lök Påse', { pack_text: '1 kg', pack_amount: '1', pack_unit: 'kg', price: '15.5', unit_price: '15.5' })
const eggs = suggestion(3, 'Fabel Ägg', {
  pack_text: '10 st', pack_amount: '10', pack_unit: 'st', price: '40', unit_price: '4', unit_price_unit: 'st', conversion: { unit: 'st', factor: '58' },
})
const milk = suggestion(4, 'Fabel Mjölk')

const food = (id: number, name: string, products: IngredientProduct[] = [], fields: Partial<ReviewIngredient> = {}): ReviewIngredient => ({
  id, name, unit: 'g', conversions: [], rejected_product_ids: [], no_product_needed: false, ...grouped(products), ...fields,
})
/** The group as the server gives it, for an ingredient that was searched for. */
function grouped(products: IngredientProduct[]) {
  const accepted = products.filter((p) => p.status === 'accepted')
  const current = accepted.find((p) => p.is_default)
  const isDone = current ? !current.removed_at : accepted.length > 0
  return { products, products_searched: true, review_group: isDone ? 'done' : current || products.length > accepted.length ? 'to_review' : 'without_match' } as const
}
const onion = food(1, 'Onion', [yellow, bag])
const egg = food(2, 'Egg', [eggs])
const oats = food(3, 'Oats', [milk])
const saffron = food(4, 'Saffron')
const water = food(5, 'Tap water', [], { no_product_needed: true, review_group: 'done' })

/** What the page answers with, `done` being the ingredients that aren't listed. */
function review(lists: Partial<Omit<ProductReview, 'counts'>>, never_searched = 0, done = 0): ProductReview {
  const { to_review = [], without_match = [], no_product = [], to_replace = [], sold_out = [] } = lists
  return {
    to_review, without_match, no_product, to_replace, sold_out, accepted: { products: 0, never_read: 0, oldest: null },
    counts: { to_review: to_review.length + to_replace.length, without_match: without_match.length, never_searched, done: done + no_product.length },
  }
}

const whole = ({ id, name, unit, products }: ReviewIngredient, now = products): Ingredient => ingredient({ id, name, unit, ...grouped(now) })
const accept = (p: IngredientProduct, fields: Partial<IngredientProduct> = {}): IngredientProduct => ({ ...p, status: 'accepted', is_default: true, ...fields })
const refusal = (status: number, type: string, loc = ['store']): FakeReply => ({ status, body: { detail: [{ loc, type, msg: 'x' }] } })

async function openPage(answer: ProductReview, server: FakeServer = {}, health = {}) {
  const sent: { call: string; body: unknown }[] = []
  const routes = Object.fromEntries(
    Object.entries(server).map(([call, handler]) => [
      call,
      (body: unknown) => {
        if (!call.startsWith('GET')) sent.push({ call, body })
        return typeof handler === 'function' ? handler(body) : handler
      },
    ]),
  )
  const calls = fakeServer({
    'GET /api/session': 204,
    'GET /api/health': { body: { database: true, ai_configured: true, store_configured: true, ...health } },
    ...unitRoutes(),
    'GET /api/products/review': { body: answer },
    ...routes,
  })
  const app = await mountApp('/products')
  await screen.findByText(/^(nothing|\d+) to review$/, {}, { timeout: 5000 })
  await waitFor(() => expect(calls).toContain('GET /api/health'))
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0)) // the units and the health check have answered
  })
  return { ...app, sent, calls }
}
type Page = Awaited<ReturnType<typeof openPage>>

const row = (name: string) => screen.getByRole('form', { name })
const button = (name: string | RegExp) => screen.getByRole('button', { name })
const radio = (name: string) => screen.getByRole<HTMLInputElement>('radio', { name })
const counts = () => [...document.querySelectorAll('.rev-counts > li')].map((li) => li.textContent)
const names = (region: string) => within(screen.getByRole('region', { name: region })).getAllByRole('form').map((form) => form.querySelector('h3')!.textContent)
const answerOf = (name: string) => row(name).querySelector('.rev-answer')?.textContent ?? null
const sheetGone = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
const ACCEPT = (id: number) => `POST /api/ingredients/${id}/products`

/** A promise the test settles. */
function later() {
  let release: (reply: FakeReply) => void = () => {}
  const reply = new Promise<FakeReply>((resolve) => (release = resolve))
  return { reply, release: (value: FakeReply) => act(async () => release(value)) }
}

test('the sections by name, the counts, and the facts of each suggestion', async () => {
  await openPage(review({ to_review: [oats, egg, onion], without_match: [saffron], no_product: [water] }, 7, 60))
  expect(counts()).toEqual(['3 to review', '1 without a match', '7 not searched', '61 done'])
  expect(names('To review')).toEqual(['Egg', 'Oats', 'Onion'])
  expect(names('Without a match')).toEqual(['Saffron'])
  expect(names('No product needed')).toEqual(['Tap water'])
  expect([radio('Fabel Gul Lök').checked, radio('Fabel Gul Lök Påse').checked]).toEqual([true, false])
  expect(row('Onion').textContent).toContain('1 kg · 15.50 kr · 15.50 kr/kg')
  const link = within(row('Onion')).getByRole('link', { name: 'Fabel Gul Lök at Mathem (opens in a new tab)' })
  expect([link.getAttribute('href'), link.getAttribute('target'), link.getAttribute('rel')]).toEqual([yellow.url, '_blank', 'noreferrer'])
})

test('a product’s name is text, and an address that is no web page is no link', async () => {
  await openPage(review({ to_review: [food(1, 'Onion', [{ ...yellow, name: '<img src=x>', url: 'javascript:alert(1)' }])] }))
  expect(radio('<img src=x>')).toBeDefined()
  expect(row('Onion').querySelector('img')).toBeNull()
  expect(within(row('Onion')).queryByRole('link', { name: /Mathem/ })).toBeNull()
})

test('one tap accepts the best; the row keeps its place, the focus goes on and the counts follow', async () => {
  const answer = later()
  const page = await openPage(review({ to_review: [onion, oats] }, 0, 5), { [ACCEPT(3)]: () => answer.reply })
  expect(names('To review')).toEqual(['Oats', 'Onion'])
  await page.user.click(button('Accept for Oats'))
  expect(answerOf('Oats')).toBe('Accepting…')
  expect(document.activeElement).toBe(radio('Fabel Gul Lök')) // before the server has answered
  expect(counts()).toEqual(['2 to review', '5 done'])
  await answer.release({ body: whole(oats, [accept(milk)]) })
  expect(page.sent).toEqual([{ call: ACCEPT(3), body: { product_id: 4, make_default: null } }])
  expect(answerOf('Oats')).toBe('Accepted')
  expect(counts()).toEqual(['1 to review', '6 done'])
  expect(names('To review')).toEqual(['Oats', 'Onion'])
  expect(row('Oats').querySelector('.rev-actions')!.hasAttribute('inert')).toBe(true)
  expect(screen.getByText('Oats: Accepted. 1 to review.')).toBeDefined()
  // the ingredient is not read again: the answer was all of it
  expect(page.calls).not.toContain('GET /api/ingredients/3')
})

test('another suggestion can be chosen, also of more than three', async () => {
  const many = food(1, 'Onion', [yellow, bag, milk, suggestion(6, 'Fabel Silverlök'), suggestion(7, 'Fabel Schalottenlök')])
  const page = await openPage(review({ to_review: [many] }), { [ACCEPT(1)]: { body: whole(many, [accept(many.products[4]!)]) } })
  expect(screen.getAllByRole('radio')).toHaveLength(5)
  await page.user.click(radio('Fabel Schalottenlök'))
  await page.user.click(button('Accept for Onion'))
  expect(page.sent.map((s) => s.body)).toEqual([{ product_id: 7, make_default: null }])
  // the last one: the focus rests on the closing line
  expect((document.activeElement as HTMLElement).textContent).toBe('That was the last one.')
})

test('the suggested conversion says what it means and costs, and is sent when ticked', async () => {
  const page = await openPage(review({ to_review: [egg] }), { [ACCEPT(2)]: { body: whole(egg, [accept(eggs)]) } })
  expect(screen.getByRole<HTMLInputElement>('checkbox', { name: '1 st = 58 g (suggested)' }).checked).toBe(true)
  expect(row('Egg').textContent).toContain('1 st weighs 58 g, so 0.07 kr per g. That is one of the 10 in the pack.')
  await page.user.click(button('Accept for Egg'))
  expect(page.sent.map((s) => s.body)).toEqual([
    { product_id: 3, conversion: { unit: 'st', factor: '58' }, ingredient_unit: 'g', make_default: null },
  ])
})

test('a piece the pack does not count may be a whole bag', async () => {
  await openPage(review({ to_review: [food(2, 'Egg', [{ ...eggs, pack_text: '1 st', pack_amount: '1' }])] }))
  expect(row('Egg').textContent).toContain('1 st weighs 58 g, so 0.69 kr per g. That is the piece as Mathem sells it, which can be a whole bag.')
})

test('an unticked conversion is not sent', async () => {
  const page = await openPage(review({ to_review: [egg] }), { [ACCEPT(2)]: { body: whole(egg, [accept(eggs, { conversion: null })]) } })
  await page.user.click(screen.getByRole('checkbox'))
  expect(row('Egg').textContent).toContain('Without this, the product’s price isn’t used.')
  await page.user.click(button('Accept for Egg'))
  expect(page.sent.map((s) => s.body)).toEqual([{ product_id: 3, make_default: null }])
})

test('the suggested number can be corrected, and what is missing is asked for', async () => {
  const eco = { ...eggs, product_id: 9, store_id: '9', name: 'Fabel Ägg Eko', conversion: null }
  const page = await openPage(review({ to_review: [egg, food(6, 'Eggs', [eco])] }), {
    [ACCEPT(2)]: { body: whole(egg, [accept(eggs, { conversion: { unit: 'st', factor: '60' } })]) },
  })
  await page.user.click(button('Change the number for Egg'))
  let box = await screen.findByRole<HTMLInputElement>('textbox', { name: '1 st in g' })
  expect(box.value).toBe('58')
  await page.user.clear(box)
  await page.user.type(box, '60{Enter}')
  await waitFor(() => expect(answerOf('Egg')).toBe('Accepted'))
  expect(page.sent[0]!.body).toMatchObject({ conversion: { unit: 'st', factor: '60' } })
  await sheetGone()
  expect(document.activeElement).toBe(radio('Fabel Ägg Eko'))

  expect(row('Eggs').textContent).toContain('Its price can’t be used yet: st doesn’t convert to g.')
  await page.user.click(button('Accept for Eggs'))
  box = await screen.findByRole<HTMLInputElement>('textbox', { name: '1 st in g' })
  expect(box.value).toBe('')
})

test.each([
  ['Keep the default', false, 'Accepted; Old onion is still the default'],
  ['Make this the default', true, 'Accepted'],
])('with a default already, accepting asks, and an undo puts the default back: %s', async (choice, make_default, said) => {
  const old = product({ product_id: 8, name: 'Old onion', is_default: true, removed_at: '2026-12-20T12:00:00Z' })
  const had = food(1, 'Onion', [old, yellow])
  const page = await openPage(review({ to_replace: [had] }), {
    [ACCEPT(1)]: { body: whole(had, make_default ? [accept(yellow), { ...old, is_default: false }] : [old, accept(yellow, { is_default: false })]) },
    'POST /api/ingredients/1/products/reopen': { body: whole(had) },
  })
  await page.user.click(button('Accept for Onion'))
  const sheet = await screen.findByRole('dialog', { name: 'Accept a product' })
  expect(page.sent).toEqual([])
  await page.user.click(within(sheet).getByRole('button', { name: choice }))
  await waitFor(() => expect(answerOf('Onion')).toBe(said))
  expect(page.sent.map((s) => s.body)).toEqual([{ product_id: 1, make_default }])
  await sheetGone()
  await page.user.click(button('Undo for Onion'))
  expect(page.sent.at(-1)!.body).toEqual({
    answer: 'accept', product_id: 1, was: 'suggested', conversion: null, ingredient_unit: 'g', default_product_id: 8, searched: true,
  })
})

test('replacing a product that is no longer sold: the row says so, and yes is the answer that is ready', async () => {
  const old = product({ product_id: 8, name: 'Old onion', is_default: true, removed_at: '2026-12-20T12:00:00Z' })
  const had = food(1, 'Onion', [old, yellow])
  const page = await openPage(review({ to_review: [egg], to_replace: [had] }), {
    [ACCEPT(1)]: { body: whole(had, [accept(yellow), { ...old, is_default: false }]) },
  })
  expect(row('Onion').querySelector('.prod-warning')!.textContent).toBe('Old onion is no longer sold at Mathem. Its last known values stay in use until another product takes over.')
  expect(row('Egg').querySelector('.prod-warning')).toBeNull()
  await page.user.click(button('Accept for Onion'))
  const sheet = await screen.findByRole('dialog', { name: 'Accept a product' })
  expect(sheet.textContent).toContain('Old onion is the default now, but Mathem no longer sells it. Should this product take over?')
  const yes = within(sheet).getByRole('button', { name: 'Make this the default' })
  await waitFor(() => expect(document.activeElement).toBe(yes))
  expect(yes.className).toContain('btn-primary')
  await page.user.keyboard('{Enter}')
  await waitFor(() => expect(answerOf('Onion')).toBe('Accepted'))
  expect(within(row('Onion')).queryByRole('link', { name: 'Open Onion' })).toBeNull()
  expect(page.sent.map((s) => s.body)).toEqual([{ product_id: 1, make_default: true }])
  // The old values are no longer in use; the space of that sentence stays, so that nothing moves.
  expect(row('Onion').querySelector('.prod-warning')!.textContent).toMatch(/^Old onion is no longer sold at Mathem\. Its last/)
  expect(row('Onion').querySelector('.prod-warning [data-hidden]')!.textContent).toBe('Its last known values stay in use until another product takes over.')
})

test('a product no longer sold that is kept as the default stays in use, and the row says so', async () => {
  const old = product({ product_id: 8, name: 'Old onion', is_default: true, removed_at: '2026-12-20T12:00:00Z' })
  const had = food(1, 'Onion', [old, yellow])
  const page = await openPage(review({ to_replace: [had] }), { [ACCEPT(1)]: { body: whole(had, [old, accept(yellow, { is_default: false })]) } })
  await page.user.click(button('Accept for Onion'))
  await page.user.click(await screen.findByRole('button', { name: 'Keep the default' }))
  await waitFor(() => expect(answerOf('Onion')).toBe('Accepted; Old onion is still the default'))
  expect(row('Onion').querySelector('.prod-warning [data-hidden]')).toBeNull()
  // It still counts, and only the ingredient's page can change the default now.
  expect(counts()).toEqual(['1 to review', 'none done'])
  expect(within(row('Onion')).getByRole('link', { name: 'Open Onion' }).getAttribute('href')).toBe('/ingredients/1')
})

test('with a number to type, Enter in it takes the replacement over too', async () => {
  const old = product({ product_id: 8, name: 'Old eggs', is_default: true, removed_at: '2026-12-20T12:00:00Z' })
  const had = food(2, 'Egg', [old, { ...eggs, conversion: null }])
  const page = await openPage(review({ to_replace: [had] }), { [ACCEPT(2)]: { body: whole(had, [accept(eggs), { ...old, is_default: false }]) } })
  await page.user.click(button('Accept for Egg'))
  const box = await screen.findByRole('textbox', { name: '1 st in g' })
  // The question comes first, so the focus is at its start and not on the answer.
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('heading', { name: /^Fabel Ägg/ })))
  await page.user.type(box, '58{Enter}')
  await waitFor(() => expect(page.sent).toHaveLength(1))
  expect(page.sent[0]!.body).toMatchObject({ make_default: true, conversion: { unit: 'st', factor: '58' } })
})

test('one whose product is no longer sold, not searched for yet, and one whose product is sold out', async () => {
  const old = product({ product_id: 8, name: 'Old saffron', is_default: true, removed_at: '2026-12-20T12:00:00Z' })
  const out = product({ product_id: 9, name: 'Fabel Kyckling', is_default: true, availability: 'sold_out', fetched_at: '2026-12-14T12:00:00Z' })
  const gone = food(4, 'Saffron', [old], { products_searched: false })
  await openPage(review({ to_review: [onion], to_replace: [gone], sold_out: [food(6, 'Chicken', [out])] }, 0, 1))
  expect(counts()).toEqual(['2 to review', '1 done'])
  const replace = screen.getByRole('region', { name: 'No longer sold' })
  expect(replace.textContent).toContain('Old saffron is no longer sold at Mathem.')
  expect(replace.querySelector('.rev-lead')!.textContent).toBe('Search again looks for a replacement. Find products, above, does so for those not searched for yet.')
  expect(within(replace).getByRole('button', { name: 'Search again for Saffron' })).toBeDefined()
  expect(replace.textContent).not.toContain('No match found')
  const soldOut = screen.getByRole('region', { name: 'Sold out' })
  expect(within(soldOut).getByRole('link', { name: 'Chicken' }).getAttribute('href')).toBe('/ingredients/6')
  expect(soldOut.textContent).toContain('Fabel Kyckling')
  expect(soldOut.textContent).toContain('Checked 14 Dec')
})

test('one whose product is no longer sold stays in view when nothing was found for it', async () => {
  const old = product({ product_id: 8, name: 'Old saffron', is_default: true, removed_at: '2026-12-20T12:00:00Z' })
  await openPage(review({ to_replace: [food(4, 'Saffron', [old])], without_match: [food(5, 'Thyme')] }))
  const section = screen.getByRole('region', { name: 'No longer sold' })
  expect(row('Saffron').textContent).toContain('Its last known values stay in use until another product takes over.No match found.')
  // a search for all doesn't take it any more
  expect(section.querySelector('.rev-lead')).toBeNull()
  expect(screen.getByText(/^AI looks at|^Every ingredient has been searched for/).textContent).toMatch(/^Every ingredient/)
  expect(names('Without a match')).toEqual(['Thyme'])
  expect(counts()).toEqual(['1 to review', '1 without a match', 'none done'])
  expect(screen.getByText('1 to review, further down.')).toBeDefined()
})

const column = (key: string, attribute_id: number | null) => ({ id: key.length, key, name: key, unit: '', withdrawn: false, attribute_id })
const fills = () => document.querySelector('.rev-fills')

test.each([
  ['price only', 2, null, 'Prices fill What it costs. Nutrition fills no attribute yet, so it isn’t used. Choose what Mathem fills'],
  ['both', 2, 1, 'Prices fill What it costs. Nutrition fills the attributes chosen for it. Choose what Mathem fills'],
  ['nothing', null, null, 'Prices fill no attribute, so they aren’t used. Nutrition fills no attribute yet, so it isn’t used. Choose what Mathem fills'],
])('what the products fill is said, with where to choose it: %s', async (_, price, protein, said) => {
  await openPage(review({ to_review: [onion] }), {
    'GET /api/attributes': { body: [attribute({ id: 1, name: 'Protein' }), attribute({ id: 2, name: 'What it costs', unit: 'kr' })] },
    'GET /api/data-sources/mathem': { body: { key: 'mathem', columns: [column('price', price), column('protein', protein)] } },
  })
  await waitFor(() => expect(fills()?.textContent).toBe(said))
  expect(within(fills() as HTMLElement).getByRole('link').getAttribute('href')).toBe('/settings/data-sources/mathem')
  expect(document.querySelector('.standfirst')!.textContent).not.toMatch(/nutrition/i)
})

test('nothing is said of what the products fill before it is known', async () => {
  await openPage(review({ to_review: [onion] }))
  expect(fills()).toBeNull()
})

test('after accepting, Refresh prices names the number of products there are then, and the list stays', async () => {
  let accepted = 0
  const page = await openPage(review({ to_review: [egg, onion] }), {
    'GET /api/products/review': () => ({ body: { ...review({ to_review: [egg, onion] }), accepted: { products: accepted, never_read: 0, oldest: accepted ? '2026-12-28T12:00:00Z' : null } } }),
    [ACCEPT(2)]: () => {
      accepted += 1
      return { body: whole(egg, [accept(eggs)]) }
    },
    'POST /api/ingredients/2/products/reopen': () => {
      accepted -= 1
      return { body: whole(egg) }
    },
  })
  expect(screen.queryByRole('group', { name: 'Refresh prices' })).toBeNull()
  await page.user.click(button('Accept for Egg'))
  const place = await screen.findByRole('group', { name: 'Refresh prices' })
  expect(place.textContent).toContain('this reads the 1 there is now')
  expect(answerOf('Egg')).toBe('Accepted')
  await page.user.click(button('Undo for Egg'))
  await waitFor(() => expect(screen.queryByRole('group', { name: 'Refresh prices' })).toBeNull())
})

test('an accept is undone: the ingredient is to review again, with the focus on it', async () => {
  const page = await openPage(review({ to_review: [egg, onion] }), {
    [ACCEPT(2)]: { body: whole(egg, [accept(eggs)]) },
    'POST /api/ingredients/2/products/reopen': { body: whole(egg) },
  })
  await page.user.click(button('Accept for Egg'))
  await page.user.click(await screen.findByRole('button', { name: 'Undo for Egg' }))
  expect(page.sent.at(-1)!.body).toEqual({
    answer: 'accept', product_id: 3, was: 'suggested', conversion: { unit: 'st', factor: '58' }, ingredient_unit: 'g', default_product_id: null, searched: true,
  })
  await waitFor(() => expect(answerOf('Egg')).toBeNull())
  expect(counts()).toEqual(['2 to review', 'none done'])
  expect(document.activeElement).toBe(radio('Fabel Ägg'))
})

test('a failed undo keeps the answer and says why', async () => {
  const page = await openPage(review({ to_review: [onion] }), {
    [ACCEPT(1)]: { body: whole(onion, [accept(yellow), bag]) },
    'POST /api/ingredients/1/products/reopen': 500,
    'GET /api/ingredients/1': { body: whole(onion, [accept(yellow), bag]) },
  })
  await page.user.click(button('Accept for Onion'))
  await page.user.click(await screen.findByRole('button', { name: 'Undo for Onion' }))
  expect((await within(row('Onion')).findByRole('alert')).textContent).toBe('Could not save. Try again.')
  expect(answerOf('Onion')).toBe('Accepted')
})

test('None of these, and its undo with the conversions', async () => {
  const page = await openPage(review({ to_review: [egg, onion] }), {
    'POST /api/ingredients/2/products/reject': { body: whole(egg, []) },
    'POST /api/ingredients/2/products/reopen': { body: whole(egg) },
  })
  await page.user.click(button('None of these for Egg'))
  await waitFor(() => expect(answerOf('Egg')).toBe('None of these'))
  expect(page.sent.at(-1)!.body).toEqual({ product_ids: [3] })
  expect(counts()).toEqual(['1 to review', '1 without a match', 'none done'])
  await page.user.click(button('Undo for Egg'))
  expect(page.sent.at(-1)!.body).toEqual({
    answer: 'none', suggestions: [{ product_id: 3, conversion: { unit: 'st', factor: '58' } }], ingredient_unit: 'g',
  })
  await waitFor(() => expect(counts()).toEqual(['2 to review', 'none done']))
})

test('No product needed, set and cleared, also a mark from before', async () => {
  const page = await openPage(review({ to_review: [onion], no_product: [water] }), {
    'PUT /api/ingredients/1/no-product': (body) => ({ body: { ...whole(onion), ...((body as { no_product_needed: boolean }).no_product_needed ? { no_product_needed: true, review_group: 'done' } : {}) } }),
    'PUT /api/ingredients/5/no-product': { body: whole(water, []) },
  })
  await page.user.click(button('No product needed for Onion'))
  await waitFor(() => expect(answerOf('Onion')).toBe('No product needed'))
  expect(counts()).toEqual(['nothing to review', '2 done'])
  await page.user.click(button('Undo for Onion'))
  await waitFor(() => expect(counts()).toEqual(['1 to review', '1 done']))
  await page.user.click(button('Undo for Tap water'))
  await waitFor(() => expect(row('Tap water').textContent).toContain('No match found.'))
  expect(counts()).toEqual(['1 to review', '1 without a match', 'none done'])
  expect(document.activeElement).toBe(button('Search again for Tap water'))
  expect(page.sent.map((s) => s.body)).toEqual([true, false, false].map((no_product_needed) => ({ no_product_needed })))
})

test('a failed accept opens the ingredient again with why, and leaves the focus where the user is by then', async () => {
  const answer = later()
  const page = await openPage(review({ to_review: [onion, oats] }), {
    [ACCEPT(3)]: () => answer.reply,
    'GET /api/ingredients/3': { body: whole(oats) },
  })
  await page.user.click(button('Accept for Oats'))
  await page.user.click(radio('Fabel Gul Lök Påse'))
  await answer.release(500)
  await waitFor(() => expect(within(row('Oats')).getByRole('alert').textContent).toBe('Could not save. Try again.'))
  expect(row('Oats').querySelector('.rev-actions')!.hasAttribute('inert')).toBe(false)
  expect(counts()).toEqual(['2 to review', 'none done'])
  expect(document.activeElement).toBe(radio('Fabel Gul Lök Påse'))
})

test('an accept whose answer was lost counts when it is there after all', async () => {
  const page = await openPage(review({ to_review: [oats] }), { [ACCEPT(3)]: 500, 'GET /api/ingredients/3': { body: whole(oats, [accept(milk)]) } })
  await page.user.click(button('Accept for Oats'))
  await waitFor(() => expect(answerOf('Oats')).toBe('Accepted'))
})

test('changed in another tab: the row shows the ingredient as it is now, or that it is gone', async () => {
  const page = await openPage(review({ to_review: [egg, oats, onion] }), {
    [ACCEPT(2)]: refusal(409, 'unit_changed', ['body', 'ingredient_unit']),
    'GET /api/ingredients/2': { body: ingredient({ id: 2, name: 'Egg', unit: 'kg', ...grouped([{ ...eggs, conversion: { unit: 'st', factor: '0.058' } }]) }) },
    [ACCEPT(3)]: 404,
    'GET /api/ingredients/3': 404,
    [ACCEPT(1)]: refusal(422, 'unknown_product', ['body', 'product_id']),
    'GET /api/ingredients/1': { body: whole(onion, [bag]) },
  })
  await page.user.click(button('Accept for Egg'))
  expect((await within(row('Egg')).findByRole('alert')).textContent).toContain('The ingredient’s unit was changed somewhere else')
  expect(row('Egg').textContent).toContain('1 st weighs 0.058 kg, so 68.97 kr per kg.')
  await page.user.click(button('Accept for Oats'))
  await waitFor(() => expect(answerOf('Oats')).toBe('Deleted somewhere else'))
  expect(counts()).toEqual(['2 to review', 'none done'])
  await page.user.click(button('Accept for Onion'))
  expect((await within(row('Onion')).findByRole('alert')).textContent).toContain('no longer suggested')
  expect(within(row('Onion')).getAllByRole('radio')).toHaveLength(1)
})

/** Lost on the way back: the server has it, the page isn't told. */
const LOST = () => Promise.reject(new TypeError('no connection'))
const UNSURE = 'It couldn’t be told whether this was saved.'

test('None of these with suggestions the page had not shown: those are shown, not rejected', async () => {
  const late = suggestion(9, 'Fabel Silverlök')
  const page = await openPage(review({ to_review: [onion] }), { 'POST /api/ingredients/1/products/reject': { body: whole(onion, [late]) } })
  await page.user.click(button('None of these for Onion'))
  expect(await screen.findByText('None of those is suggested any more. These were added meanwhile.')).toBeDefined()
  expect(page.sent[0]!.body).toEqual({ product_ids: [1, 2] })
  expect([answerOf('Onion'), radio('Fabel Silverlök').checked, counts()[0]]).toEqual([null, true, '1 to review'])
})

test('a search again whose answer was lost shows the suggestions it stored', async () => {
  const page = await openPage(review({ without_match: [saffron] }), {
    'POST /api/ingredients/4/products/suggest': LOST, 'GET /api/ingredients/4': { body: whole(saffron, [suggestion(30, 'Fabel Saffran')]) },
  })
  const sheet = await searchAgain(page, 'Saffron', 'saffran')
  await within(sheet).findByRole('alert')
  await page.user.keyboard('{Escape}')
  await sheetGone()
  expect(radio('Fabel Saffran').checked).toBe(true)
})

test.each([
  ['Accept for Onion', ACCEPT(1), 'Accepted', { products: [accept(yellow)], review_group: 'done' }],
  ['No product needed for Onion', 'PUT /api/ingredients/1/no-product', 'No product needed', { no_product_needed: true, review_group: 'done' }],
  ['None of these for Onion', 'POST /api/ingredients/1/products/reject', 'None of these', { products: [], review_group: 'without_match' }],
] as const)('an answer lost on its way back: %s', async (name, call, said, after) => {
  const now = { ...whole(onion), ...after } as Ingredient
  const server: FakeServer = { [call]: LOST, 'GET /api/ingredients/1': { body: now } }
  const page = await openPage(review({ to_review: [onion] }), server)
  await page.user.click(button(name))
  await waitFor(() => expect(answerOf('Onion')).toBe(said))
  expect(within(row('Onion')).queryByRole('alert')).toBeNull()
})

test('when the ingredient can’t be read either, the row says so, and nothing else can be done until it is known', async () => {
  let up = false
  const page = await openPage(review({ to_review: [onion] }), {
    [ACCEPT(1)]: LOST, 'GET /api/ingredients/1': () => (up ? { body: whole(onion, [accept(yellow)]) } : 500),
  })
  await page.user.click(button('Accept for Onion'))
  expect((await within(row('Onion')).findByRole('alert')).textContent).toBe(UNSURE)
  const usable = () => within(row('Onion')).getAllByRole('button').filter((b) => !b.closest('[inert]')).map((b) => b.textContent)
  expect(usable()).toEqual(['Check again'])
  await page.user.click(button('Check again for Onion'))
  await waitFor(() => expect(button('Check again for Onion').getAttribute('aria-busy')).not.toBe('true'))
  expect(answerOf('Onion')).toBe(UNSURE)
  up = true
  await page.user.click(button('Check again for Onion'))
  await waitFor(() => expect(answerOf('Onion')).toBe('Accepted'))
  expect(counts()).toEqual(['nothing to review', '1 done'])
})

test('checked, an answer that was not stored opens the ingredient again and says so', async () => {
  let up = false
  const page = await openPage(review({ to_review: [onion] }), { [ACCEPT(1)]: LOST, 'GET /api/ingredients/1': () => (up ? { body: whole(onion) } : 500) })
  await page.user.click(button('Accept for Onion'))
  up = true
  await page.user.click(await screen.findByRole('button', { name: 'Check again for Onion' }))
  await waitFor(() => expect(answerOf('Onion')).toBeNull())
  expect(within(row('Onion')).getByRole('alert').textContent).toBe('Could not save. Try again.')
})

test('an undo lost on its way back is seen to be stored', async () => {
  const page = await openPage(review({ to_review: [onion] }), {
    'POST /api/ingredients/1/products/reject': { body: { ...whole(onion, []), rejected_product_ids: [1, 2] } },
    'POST /api/ingredients/1/products/reopen': LOST, 'GET /api/ingredients/1': { body: whole(onion) },
  })
  await page.user.click(button('None of these for Onion'))
  await page.user.click(await screen.findByRole('button', { name: 'Undo for Onion' }))
  await waitFor(() => expect(answerOf('Onion')).toBeNull())
  expect([within(row('Onion')).queryByRole('alert'), counts()]).toEqual([null, ['1 to review', 'none done']])
})

const taken = { ...accept(bag), name: 'Fabel Gul Lök Påse' }

test.each([
  ['removed in another tab', whole(onion), null],
  ['another one is the default', whole(onion, [taken, yellow]), 'Fabel Gul Lök Påse is the default now'],
  ['the others have no default', whole(onion, [{ ...taken, is_default: false }, yellow]), 'Fabel Gul Lök Påse is accepted but isn’t the default, so its price isn’t used'],
])('after an undo the row says how the ingredient is: %s', async (_, after, said) => {
  const page = await openPage(review({ to_review: [onion] }), {
    [ACCEPT(1)]: { body: whole(onion, [accept(yellow), bag]) }, 'POST /api/ingredients/1/products/reopen': { body: after },
  })
  await page.user.click(button('Accept for Onion'))
  await page.user.click(await screen.findByRole('button', { name: 'Undo for Onion' }))
  await waitFor(() => expect(answerOf('Onion')).toBe(said))
  expect(screen.queryByRole('button', { name: 'Undo for Onion' })).toBeNull()
  expect(counts()).toEqual(said ? ['nothing to review', '1 done'] : ['1 to review', 'none done'])
  expect(!!screen.queryByRole('link', { name: 'Open Onion' })).toBe(said?.includes('isn’t the default') ?? false)
})

test('answered in another tab: a refusal shows what the ingredient has, and the counts follow it', async () => {
  const page = await openPage(review({ to_review: [onion, oats] }), {
    'POST /api/ingredients/1/products/reject': { body: whole(onion, [taken]) },
  })
  await page.user.click(button('None of these for Onion'))
  await waitFor(() => expect(answerOf('Onion')).toBe('Fabel Gul Lök Påse is the default now'))
  expect(counts()).toEqual(['1 to review', '1 done'])
})

test('a hit that had been rejected is rejected again by the undo', async () => {
  const picked = accept(product({ product_id: 30, name: 'Fabel Saffran' }))
  const page = await openPage(review({ without_match: [saffron] }), {
    'POST /api/ingredients/4/products/suggest': { body: { ingredient: { ...whole(saffron), rejected_product_ids: [30] }, hits, ranked: false, reason: 'ai_limit' } },
    [ACCEPT(4)]: { body: whole(saffron, [picked]) }, 'POST /api/ingredients/4/products/reopen': { body: whole(saffron) },
  })
  const sheet = await searchAgain(page, 'Saffron', 'saffran')
  await page.user.click(await within(sheet).findByRole('button', { name: 'Accept Fabel Saffran' }))
  await waitFor(() => expect(answerOf('Saffron')).toBe('Accepted Fabel Saffran'))
  await sheetGone()
  await page.user.click(button('Undo for Saffron'))
  expect(page.sent.at(-1)!.body).toMatchObject({ product_id: 30, was: 'rejected', searched: true })
})

test('an accept from a sheet that was closed shows on the row while it is under way', async () => {
  const answer = later()
  const page = await openPage(review({ to_review: [egg] }), { [ACCEPT(2)]: () => answer.reply })
  await page.user.click(button('Change the number for Egg'))
  const sheet = await screen.findByRole('dialog')
  await page.user.click(within(sheet).getByRole('button', { name: 'Accept' }))
  await page.user.click(within(sheet).getByRole('button', { name: 'Cancel' }))
  await sheetGone()
  expect(answerOf('Egg')).toBe('Accepting…')
  expect(row('Egg').querySelector('.rev-actions')!.hasAttribute('inert')).toBe(true)
  await answer.release({ body: whole(egg, [accept(eggs)]) })
  expect(answerOf('Egg')).toBe('Accepted')
})

test('an undone accept whose answer was lost is seen to be stored', async () => {
  const page = await openPage(review({ to_review: [onion] }), {
    [ACCEPT(1)]: { body: whole(onion, [accept(yellow), bag]) },
    'POST /api/ingredients/1/products/reopen': LOST, 'GET /api/ingredients/1': { body: whole(onion) },
  })
  await page.user.click(button('Accept for Onion'))
  await page.user.click(await screen.findByRole('button', { name: 'Undo for Onion' }))
  await waitFor(() => expect(answerOf('Onion')).toBeNull())
  expect([within(row('Onion')).queryByRole('alert'), counts()]).toEqual([null, ['1 to review', 'none done']])
})

test('an answer that comes while the list is being read is not lost', async () => {
  const [answer, list] = [later(), later()]
  let opened = 0
  const page = await openPage(review({ to_review: [onion, oats] }), {
    [ACCEPT(3)]: () => answer.reply,
    'GET /api/products/review': () => (opened++ ? list.reply : { body: review({ to_review: [onion, oats] }) }),
  })
  await page.user.click(button('Accept for Oats'))
  await act(() => page.router.navigate('/tags'))
  await act(() => page.router.navigate('/products'))
  await waitFor(() => expect(opened).toBe(2))
  await answer.release({ body: whole(oats, [accept(milk)]) })
  await list.release({ body: review({ to_review: [onion, oats] }) }) // from before the accept
  await waitFor(() => expect(answerOf('Oats')).toBe('Accepted'))
  expect(counts()).toEqual(['1 to review', '1 done'])
})

/** jsdom lays nothing out, so the test says which rows are above the screen. */
function above(...names: string[]) {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const name = this.closest('.rev-row')?.querySelector('h3')?.textContent
    return new DOMRect(0, name && names.includes(name) ? -3000 : 100, 300, 40)
  })
}
const toasted = () => document.querySelector('.toast span')?.textContent ?? null

test('a failure on a row that is out of sight is told in a toast that leads to it, two in one', async () => {
  const [first, second] = [later(), later()]
  const page = await openPage(review({ to_review: [egg, oats, onion] }), {
    [ACCEPT(2)]: () => first.reply, [ACCEPT(3)]: () => second.reply,
    'GET /api/ingredients/2': { body: whole(egg) }, 'GET /api/ingredients/3': { body: whole(oats) },
  })
  await page.user.click(button('Accept for Egg'))
  await page.user.click(button('Accept for Oats'))
  above('Egg', 'Oats')
  await first.release(500)
  await waitFor(() => expect(toasted()).toBe('Egg: the answer could not be saved.'))
  await second.release(500)
  await waitFor(() => expect(toasted()).toBe('2 products could not be saved.'))
  await page.user.click(button('Show'))
  expect(document.activeElement).toBe(radio('Fabel Ägg'))
})

test.each([
  ['can’t be told', { [ACCEPT(1)]: LOST, 'GET /api/ingredients/1': 500 }, 'Accept for Onion', 'Onion: the answer may not have been saved.'],
  ['were added meanwhile', { 'POST /api/ingredients/1/products/reject': { body: whole(onion, [milk]) } }, 'None of these for Onion', 'Onion: other suggestions were added meanwhile.'],
] as [string, FakeServer, string, string][])('what else is told of a row out of sight: that it %s', async (_, server, name, said) => {
  const page = await openPage(review({ to_review: [onion] }), server)
  above('Onion')
  await page.user.click(button(name))
  await waitFor(() => expect(toasted()).toBe(said))
})

test('a failure on a row in sight is told there only', async () => {
  const page = await openPage(review({ to_review: [onion] }), { [ACCEPT(1)]: 500, 'GET /api/ingredients/1': { body: whole(onion) } })
  above('Oats')
  await page.user.click(button('Accept for Onion'))
  await within(row('Onion')).findByRole('alert')
  expect(toasted()).toBeNull()
})

test('a search again answered after the accept leaves the ingredient accepted', async () => {
  const answer = later()
  const stored = whole(oats, [accept(milk)])
  const page = await openPage(review({ to_review: [oats] }), {
    'POST /api/ingredients/3/products/suggest': () => answer.reply, [ACCEPT(3)]: { body: stored }, 'GET /api/ingredients/3': { body: stored },
  })
  await searchAgain(page, 'Oats', 'havre')
  await page.user.keyboard('{Escape}')
  await sheetGone()
  await page.user.click(button('Accept for Oats'))
  await waitFor(() => expect(answerOf('Oats')).toBe('Accepted'))
  // As the ingredient was before the accept.
  await answer.release({ body: { ingredient: whole(oats, [yellow]), hits, ranked: true, reason: null } })
  await waitFor(() => expect(page.calls).toContain('GET /api/ingredients/3'))
  expect([answerOf('Oats'), counts()]).toEqual(['Accepted', ['nothing to review', '1 done']])
})

test('rows drawn stay when many answers fail', async () => {
  const foods = Array.from({ length: 30 }, (_, i) => food(i + 1, `Food ${String(i + 1).padStart(2, '0')}`, [suggestion(i + 100, `P${i + 1}`)]))
  const page = await openPage(review({ to_review: foods }), { [ACCEPT(1)]: 500, 'GET /api/ingredients/1': { body: whole(foods[0]!) } })
  await page.user.click(button('Accept for Food 01'))
  await within(row('Food 01')).findByRole('alert')
  expect(document.querySelectorAll('.rev-row')).toHaveLength(21)
  await page.user.click(button('Show 9 more'))
  expect(document.querySelectorAll('.rev-row')).toHaveLength(30)
})

/** Six ingredients whose accepts are answered by the test. */
function six() {
  const foods = [1, 2, 3, 4, 5, 6].map((id) => food(id, `Food ${id}`, [suggestion(id * 10, `P${id}`)]))
  const waits = foods.map(() => later())
  const server = Object.fromEntries(foods.map((f, i) => [ACCEPT(f.id), () => waits[i]!.reply]))
  const release = (id: number, reply?: FakeReply) => waits[id - 1]!.release(reply ?? { body: whole(foods[id - 1]!, [accept(foods[id - 1]!.products[0]!)]) })
  return { foods, server, release }
}

test('many quick accepts: four are sent, the rest wait and can be taken back', async () => {
  const { foods, server, release } = six()
  const page = await openPage(review({ to_review: foods }), server)
  for (const { name } of foods) await page.user.click(button(`Accept for ${name}`))
  expect(page.sent).toHaveLength(4)
  expect(foods.map((f) => answerOf(f.name))).toEqual(foods.map(() => 'Accepting…'))
  await page.user.click(button('Undo for Food 5'))
  expect([answerOf('Food 5'), document.activeElement]).toEqual([null, radio('P5')])
  await release(1)
  expect(page.sent.map((s) => s.call)).toEqual([1, 2, 3, 4, 6].map(ACCEPT))
})

test('accepts go on while the user is elsewhere; failures are told in one message', async () => {
  const { foods, server, release } = six()
  const left = foods.filter((f) => f.id > 2)
  let lists = 0
  const page = await openPage(review({ to_review: foods }), {
    ...server, 'GET /api/ingredients/1': { body: whole(foods[0]!) }, 'GET /api/ingredients/2': { body: whole(foods[1]!) },
    'GET /api/products/review': () => ({ body: review({ to_review: lists++ ? left : foods }, 0, lists > 1 ? 2 : 0) }),
  })
  for (const { name } of foods) await page.user.click(button(`Accept for ${name}`))
  await act(() => page.router.navigate('/tags'))
  await release(1, 500)
  await screen.findByText('Food 1: the answer could not be saved. See Products.')
  await release(2, 500)
  await screen.findByText('2 products could not be saved. See Products.')
  expect(page.sent).toHaveLength(6)
  await act(() => page.router.navigate('/products'))
  await waitFor(() => expect(answerOf('Food 6')).toBe('Accepting…'))
  await release(6)
  await waitFor(() => expect(answerOf('Food 6')).toBe('Accepted'))
  expect(button('Undo for Food 6')).toBeDefined()
})

test('a conversion the ingredient has already can be left out without losing the price', async () => {
  await openPage(review({ to_review: [{ ...egg, conversions: [{ unit: 'st', factor: '60' }] }] })).then((page) => page.user.click(screen.getByRole('checkbox')))
  expect(row('Egg').textContent).toContain('The product’s price can be used without this too.')
  expect(row('Egg').textContent).not.toContain('isn’t used')
})

test('five ingredients by keyboard only: Enter accepts and goes on, the arrows choose', async () => {
  vi.stubGlobal('CSS', { escape: (text: string) => text }) // jsdom has none, and the arrows ask for it
  const foods = ['A', 'B', 'C', 'D', 'E'].map((name, i) => food(i + 1, name, [suggestion(10 + i, `Best ${name}`), suggestion(20 + i, `Other ${name}`)]))
  const page = await openPage(
    review({ to_review: foods }),
    Object.fromEntries(foods.map((f) => [ACCEPT(f.id), { body: whole(f, [accept(f.products[f.id === 2 ? 1 : 0]!)]) }])),
  )
  for (let i = 0; i < 40 && document.activeElement !== radio('Best A'); i++) await page.user.tab()
  await page.user.keyboard('{Enter}')
  await page.user.keyboard('{ArrowDown}{Enter}')
  await page.user.keyboard('{Enter}{Enter}{Enter}')
  expect(page.sent.map((s) => (s.body as { product_id: number }).product_id)).toEqual([10, 21, 12, 13, 14])
  await waitFor(() => expect(counts()).toEqual(['nothing to review', '5 done']))
})

test('a key held down answers one ingredient only', async () => {
  const page = await openPage(review({ to_review: [oats, onion] }), { [ACCEPT(3)]: { body: whole(oats, [accept(milk)]) } })
  act(() => radio('Fabel Mjölk').focus())
  await page.user.keyboard('{Enter>5/}')
  expect(page.sent).toHaveLength(1)
})

const SUGGEST = 'POST /api/ingredients/4/products/suggest'
const hits = [productHit({ store_id: '1', name: 'Fabel Gul Lök' }), productHit({ store_id: '30', name: 'Fabel Saffran' })]

async function searchAgain(page: Page, name: string, phrase: string) {
  await page.user.click(button(`Search again for ${name}`))
  const sheet = await screen.findByRole('dialog', { name: 'Find a product' })
  const box = within(sheet).getByRole<HTMLInputElement>('searchbox')
  expect(box.value).toBe(name)
  await page.user.clear(box)
  await page.user.type(box, `${phrase}{Enter}`)
  return sheet
}

test('Search again, ranked: the picks first, then the rest; the row has the new suggestions', async () => {
  const page = await openPage(review({ without_match: [saffron] }), {
    [SUGGEST]: { body: { ingredient: whole(saffron, [suggestion(30, 'Fabel Saffran')]), hits, ranked: true, reason: null } },
  })
  const sheet = await searchAgain(page, 'Saffron', 'saffran')
  expect((await within(sheet).findByRole('list', { name: 'Suggested' })).textContent).toContain('Fabel Saffran')
  const others = within(sheet).getByRole('list', { name: 'Other products' })
  expect(within(others).getAllByRole('link').map((link) => link.textContent)).toEqual(['Fabel Gul Lök (opens in a new tab)'])
  expect(page.sent).toEqual([{ call: SUGGEST, body: { phrase: 'saffran' } }])
  await page.user.keyboard('{Escape}')
  await sheetGone()
  expect(radio('Fabel Saffran').checked).toBe(true)
  expect(counts()).toEqual(['1 to review', 'none done'])
  expect(document.activeElement).toBe(radio('Fabel Saffran'))
})

test('a hit accepted from the sheet answers the ingredient, and its undo removes it', async () => {
  const picked = accept(product({ product_id: 30, name: 'Fabel Saffran' }))
  const page = await openPage(review({ without_match: [saffron] }), {
    [SUGGEST]: { body: { ingredient: whole(saffron), hits, ranked: false, reason: 'ai_limit' } },
    [ACCEPT(4)]: { body: whole(saffron, [picked]) },
    'POST /api/ingredients/4/products/reopen': { body: whole(saffron) },
  })
  const sheet = await searchAgain(page, 'Saffron', 'saffran')
  expect((await within(sheet).findByText(/^Today’s AI calls are used up/)).textContent).toContain('not ranked')
  await page.user.click(within(sheet).getByRole('button', { name: 'Accept Fabel Saffran' }))
  await waitFor(() => expect(answerOf('Saffron')).toBe('Accepted Fabel Saffran'))
  expect(page.sent.at(-1)!.body).toEqual({ hit: hits[1], make_default: null })
  await sheetGone()
  await page.user.click(button('Undo for Saffron'))
  expect(page.sent.at(-1)!.body).toMatchObject({ answer: 'accept', product_id: 30, was: null })
  await waitFor(() => expect(counts()).toEqual(['nothing to review', '1 without a match', 'none done']))
})

test.each([
  ['ai_not_configured', 'No AI key is set'],
  ['ai_failed', 'The AI’s answer couldn’t be used'],
  [null, 'None of these looks right to the AI'],
])('Search again without picks says why: %s', async (reason, said) => {
  const page = await openPage(review({ without_match: [saffron] }), {
    [SUGGEST]: { body: { ingredient: whole(saffron), hits, ranked: reason === null, reason } },
  })
  const sheet = await searchAgain(page, 'Saffron', 'saffran')
  expect(await within(sheet).findByText(new RegExp(said))).toBeDefined()
  expect(within(sheet).getAllByRole('listitem')).toHaveLength(2)
})

test('Search again while a run is going says so, keeps the phrase, and can be tried again', async () => {
  const page = await openPage(review({ without_match: [saffron] }), { [SUGGEST]: refusal(409, 'already_running') })
  const sheet = await searchAgain(page, 'Saffron', 'saffran')
  expect((await within(sheet).findByRole('alert')).textContent).toBe('Products are being searched for or refreshed. Try again when that is done.')
  expect(within(sheet).getByRole<HTMLInputElement>('searchbox').value).toBe('saffran')
  await page.user.click(within(sheet).getByRole('button', { name: 'Try again' }))
  expect(page.sent).toHaveLength(2)
})

test('Search again while a run of this tab has the store says that it waits, then that it searches', async () => {
  const [run, answer] = [later(), later()]
  const page = await openPage(review({ to_review: [onion], without_match: [saffron] }, 5), {
    'POST /api/products/find': () => run.reply, [SUGGEST]: () => answer.reply,
  })
  await page.user.click(button('Find products'))
  const sheet = await searchAgain(page, 'Saffron', 'saffran')
  expect(page.sent.filter((s) => s.call === SUGGEST)).toHaveLength(1) // the server lets it wait
  const said = () => within(sheet).getByRole('status').textContent
  expect(said()).toBe('Waiting for another search or refresh…')
  await run.release({ body: { done: 5, with_suggestions: 0, failed: [], remaining: 0, stopped: null } })
  await waitFor(() => expect(said()).toBe('Searching Mathem…'))
  await answer.release({ body: { ingredient: whole(saffron), hits, ranked: true, reason: null } })
})

test('a search under way is sent once, and its suggestions come though the sheet was left', async () => {
  const answer = later()
  const page = await openPage(review({ without_match: [saffron] }), { [SUGGEST]: () => answer.reply })
  const sheet = await searchAgain(page, 'Saffron', 'saffran')
  await page.user.type(within(sheet).getByRole('searchbox'), ' x{Enter}')
  expect(page.sent).toHaveLength(1)
  expect(within(sheet).queryByRole('button', { name: 'Stop' })).toBeNull()
  await page.user.keyboard('{Escape}')
  await sheetGone()
  await answer.release({ body: { ingredient: whole(saffron, [suggestion(30, 'Fabel Saffran')]), hits, ranked: true, reason: null } })
  expect(radio('Fabel Saffran').checked).toBe(true)
})

test('suggestions that come after the ingredient was accepted leave the answer', async () => {
  const answer = later()
  const page = await openPage(review({ to_review: [oats] }), {
    'POST /api/ingredients/3/products/suggest': () => answer.reply,
    [ACCEPT(3)]: { body: whole(oats, [accept(milk)]) },
    'GET /api/ingredients/3': { body: whole(oats, [accept(milk), yellow]) },
  })
  await searchAgain(page, 'Oats', 'havre')
  await page.user.keyboard('{Escape}')
  await sheetGone()
  await page.user.click(button('Accept for Oats'))
  await answer.release({ body: { ingredient: whole(oats, [accept(milk), yellow]), hits, ranked: true, reason: null } })
  expect(answerOf('Oats')).toBe('Accepted')
})

test('Search again for an ingredient deleted meanwhile', async () => {
  const page = await openPage(review({ without_match: [saffron] }), { [SUGGEST]: 404, 'GET /api/ingredients/4': 404 })
  const sheet = await searchAgain(page, 'Saffron', 'saffran')
  expect((await within(sheet).findByRole('alert')).textContent).toBe('The ingredient was deleted somewhere else.')
  await waitFor(() => expect(answerOf('Saffron')).toBe('Deleted somewhere else'))
})

test('with Mathem off nothing can be accepted or searched for, but the rest works', async () => {
  const page = await openPage(
    review({ to_review: [onion] }),
    { 'POST /api/ingredients/1/products/reject': { body: whole(onion, []) } },
    { store_configured: false },
  )
  expect(await screen.findByText(/^Mathem is turned off/)).toBeDefined()
  expect(screen.queryByRole('button', { name: /^(Accept|Search again)/ })).toBeNull()
  act(() => radio('Fabel Gul Lök').focus())
  await page.user.keyboard('{Enter}')
  expect(page.sent).toEqual([])
  await page.user.click(button('None of these for Onion'))
  await waitFor(() => expect(answerOf('Onion')).toBe('None of these'))
})

test('a long list is drawn a part at a time, and grows as it is answered', async () => {
  const foods = Array.from({ length: 300 }, (_, i) => food(i + 1, `Food ${String(i + 1).padStart(3, '0')}`, [suggestion(i + 1000, `P${i + 1}`)]))
  const page = await openPage(review({ to_review: foods }), { [ACCEPT(1)]: { body: whole(foods[0]!, [accept(foods[0]!.products[0]!)]) } })
  const forms = () => document.querySelectorAll('.rev-row').length
  expect([counts()[0], forms()]).toEqual(['300 to review', 20])
  await page.user.click(row('Food 001').querySelector('button')!)
  await waitFor(() => expect(forms()).toBe(21))
  await page.user.click(screen.getByText('Show 20 more'))
  expect(forms()).toBe(41)
  await waitFor(() => expect(document.activeElement?.closest('.rev-row')?.querySelector('h3')?.textContent).toBe('Food 022'))
})

test.each([
  ['never searched', review({}, 12), /^No products have been searched for yet/],
  ['some never searched', review({}, 3, 12), 'Some ingredients haven’t been searched for yet. Find products, above, does that.'],
  ['all done', review({}, 0, 12), 'Every ingredient has a product, or needs none.'],
  ['some without a match', review({ without_match: [saffron] }, 0, 12), 'No suggestions are waiting for an answer.'],
])('nothing to review: %s', async (_, answer, said) => {
  await openPage(answer)
  expect(screen.getByText('Nothing to review.')).toBeDefined()
  expect(screen.getByText(said)).toBeDefined()
})

test('a page that does not load says so and tries again', async () => {
  let up = false
  fakeServer({ 'GET /api/session': 204, ...unitRoutes(), 'GET /api/products/review': () => (up ? { body: review({}, 0, 1) } : 500) })
  const { user } = await mountApp('/products')
  expect((await screen.findByRole('alert', {}, { timeout: 5000 })).textContent).toContain('Could not load the products to review.')
  up = true
  await user.click(button('Try again'))
  expect(await screen.findByText('Nothing to review.')).toBeDefined()
})
