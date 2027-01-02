import { act, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import type { FoodSummary } from '../../../api/types'
import { foodPreview, foodSummary, label } from '../../../test-data'
import { figureText } from '../../../goals'
import type { FakeReply } from '../../test-app'
import { askedOf, foodPage, foodsPath, kind, listed, openSheet, pause, rows, spice, sweet } from './sheet-test'

// Filtering and sorting the foods on labels' numbers.

afterEach(() => {
  vi.unstubAllGlobals()
})

type Sheet = Awaited<ReturnType<typeof openSheet>>['sheet']
const base = (value: number, corrected = false): FoodSummary['numbers'][number] => ({ label_id: 1, number: 11, value, corrected })
const oats = foodSummary({ id: 1, name: 'Oats', numbers: [base(91)] })
const pie = foodSummary({ id: 2, name: 'Pie', numbers: [base(100, true)] })

const addFilter = (sheet: Sheet) => sheet.findByRole('button', { name: 'Filter on a label' })
const filterGroups = (sheet: Sheet) => sheet.queryAllByRole('group', { name: /^(Kind of food|Spice|Sweetness)/ }).filter((group) => group.tagName === 'DIV') // not a select's
const numberOf = (group: HTMLElement) => within(group).getByRole('combobox', { name: /: Number to filter on$/ }) as HTMLSelectElement
const least = (group: HTMLElement) => within(group).getByRole('textbox', { name: /^at least/ }) as HTMLInputElement
const most = (group: HTMLElement) => within(group).getByRole('textbox', { name: /^at most/ }) as HTMLInputElement
const text = (element: Element | null | undefined) => element?.textContent?.replaceAll('\u00a0', ' ')

test('without labels there is nothing to filter or sort on', async () => {
  const { sheet } = await openSheet({ labels: [], foods: () => foodPage([foodSummary({ id: 1, name: 'Oats' })]) })
  await listed(['Oats'])
  expect(sheet.queryByRole('button', { name: 'Filter on a label' })).toBeNull()
  expect(sheet.queryByRole('combobox', { name: 'Sort by' })).toBeNull()
})

test('a new filter starts at least 80 %, and the rows show its number', async () => {
  const { sheet, user, asked } = await openSheet({ foods: () => foodPage([oats, pie]) })
  await user.click(await addFilter(sheet))
  const [group] = filterGroups(sheet)
  expect(document.activeElement).toBe(numberOf(group!))
  expect([least(group!).value, most(group!).value]).toEqual(['80', ''])
  await waitFor(() => expect(askedOf(asked().at(-1))).toEqual(['1:11:80:']))
  await listed(['Oats | Base ingredient 91 %', 'Pie | Base ingredient · yours'])
})

test('a correction to another answer is not shown as the user’s answer', async () => {
  const { sheet, user } = await openSheet({
    foods: () =>
      foodPage([foodSummary({ id: 1, name: 'Oats', numbers: [base(0, true), { label_id: 3, number: 'score', value: 2, corrected: true }] })]),
  })
  await user.click(await addFilter(sheet))
  await listed(['Oats | Base ingredient 0 % · yoursSweetness 2.0 · yours'])
})

test('a score’s filter isn’t sent until it has a bound', async () => {
  const { sheet, user, asked } = await openSheet({ labels: [sweet], foods: () => foodPage([oats]) })
  await user.click(await addFilter(sheet))
  const [group] = filterGroups(sheet)
  expect(least(group!).value).toBe('')
  expect(within(group!).getByText('Not used until it has a bound, from 0 to 2.')).toBeDefined()
  await pause()
  expect(asked().map(askedOf)).toEqual([[]])
  await user.type(least(group!), '1.5')
  await pause()
  expect(asked().map(askedOf)).toEqual([[], ['3:score:1.5:']])
  expect(within(group!).queryByText(/^Not used/)).toBeNull()
})

test('two bounds, two filters and removing one', async () => {
  const { sheet, user, asked } = await openSheet({ foods: () => foodPage([oats]) })
  await user.click(await addFilter(sheet))
  await user.clear(least(filterGroups(sheet)[0]!))
  await user.type(least(filterGroups(sheet)[0]!), '40')
  await user.type(most(filterGroups(sheet)[0]!), '60')
  await pause()
  expect(askedOf(asked().at(-1))).toEqual(['1:11:40:60'])
  await user.click(await addFilter(sheet)) // on the next label
  await waitFor(() => expect(askedOf(asked().at(-1))).toEqual(['1:11:40:60', '2:22:80:']))
  await user.click(sheet.getByRole('button', { name: 'Remove the filter on Kind of food: Base ingredient' }))
  await waitFor(() => expect(askedOf(asked().at(-1))).toEqual(['2:22:80:']))
  expect(filterGroups(sheet)).toHaveLength(1)
  expect(document.activeElement).toBe(await addFilter(sheet))
})

test('the filter goes to another number of any label', async () => {
  const { sheet, user, asked } = await openSheet({ foods: () => foodPage([oats]) })
  await user.click(await addFilter(sheet))
  await user.selectOptions(numberOf(filterGroups(sheet)[0]!), '1:12')
  await waitFor(() => expect(askedOf(asked().at(-1))).toEqual(['1:12:80:']))
  await user.selectOptions(numberOf(filterGroups(sheet)[0]!), '3:confidence')
  await waitFor(() => expect(askedOf(asked().at(-1))).toEqual(['3:confidence:80:']))
})

test('bounds that can’t be are told about and not sent', async () => {
  const { sheet, user, asked } = await openSheet({ foods: () => foodPage([oats]) })
  await user.click(await addFilter(sheet))
  const [group] = filterGroups(sheet)
  await user.type(most(group!), '60')
  expect(within(group!).queryByRole('alert')).toBeNull() // not while typing
  await pause()
  expect(text(within(group!).getByRole('alert'))).toBe('Not used: “at least” is above “at most”.')
  expect(askedOf(asked().at(-1))).toEqual([])
  await user.clear(least(group!))
  await user.type(least(group!), '1000')
  await pause()
  expect(text(within(group!).getByRole('alert'))).toBe('Not used: a bound is a whole number from 0 to 100.')
  expect(least(group!).getAttribute('aria-invalid')).toBe('true')
  expect(asked().map(askedOf).flat().every((one) => one === '1:11:80:')).toBe(true)
})

test('typing a bound sends one search after the pause', async () => {
  const { sheet, user, asked } = await openSheet({ foods: () => foodPage([oats]) })
  await user.click(await addFilter(sheet))
  await pause()
  const before = asked().length
  await user.type(most(filterGroups(sheet)[0]!), '95')
  expect(asked()).toHaveLength(before)
  await pause()
  expect(asked().slice(before).map(askedOf)).toEqual([['1:11:80:95']])
})

test('sorting starts from the first 20, Show more keeps it, and it can be undone', async () => {
  const twenty = Array.from({ length: 20 }, (_, i) => foodSummary({ id: 100 + i, name: `Food ${i}` }))
  const { sheet, user, asked } = await openSheet({
    foods: (query) => foodPage(query.get('offset') === '20' ? [oats] : twenty, { total: 21 }),
  })
  await user.click(await sheet.findByRole('button', { name: 'Show more' }))
  await waitFor(() => expect(rows()).toHaveLength(21))
  const sort = sheet.getByRole('combobox', { name: 'Sort by' })
  await user.selectOptions(sort, 'Base ingredient, highest first')
  await waitFor(() => expect(rows()).toHaveLength(20))
  expect([asked().at(-1)!.get('offset'), askedOf(asked().at(-1))]).toEqual(['0', ['1:11:desc']])
  await user.click(sheet.getByRole('button', { name: 'Show more' }))
  await waitFor(() => expect(rows()).toHaveLength(21))
  expect([asked().at(-1)!.get('offset'), askedOf(asked().at(-1))]).toEqual(['20', ['1:11:desc']])
  await user.selectOptions(sort, 'Best match')
  await waitFor(() => expect([asked().at(-1)!.get('offset'), askedOf(asked().at(-1))]).toEqual(['0', []]))
})

test('a food moved to the next page by answers stored meanwhile is listed once', async () => {
  // 45 foods pass. Before each Show more a run has put one more food first,
  // so that each page begins with the last food of the one before.
  const all = Array.from({ length: 45 }, (_, i) => foodSummary({ id: 100 + i, name: `Food ${i}` }))
  const added: FoodSummary[] = []
  const { sheet, user, asked } = await openSheet({
    foods: (query) => {
      const offset = Number(query.get('offset'))
      const now = [...added, ...all]
      return foodPage(now.slice(offset, offset + 20), { total: now.length })
    },
  })
  const names = (n: number) => all.slice(0, n).map((food) => food.name)
  const showMore = () => user.click(sheet.getByRole('button', { name: 'Show more' }))
  await listed(names(20))
  added.unshift(foodSummary({ id: 1, name: 'New 1' }))
  await showMore()
  await listed(names(39))
  added.unshift(foodSummary({ id: 2, name: 'New 2' }))
  await showMore()
  await listed(names(45))
  expect(asked().map((query) => query.get('offset'))).toEqual(['0', '20', '40'])
  // The two new ones are left: the list is then loaded from the start.
  expect(text(sheet.getByRole('status'))).toBe('45 of 47 foods')
  await showMore()
  await listed(['New 2', 'New 1', ...names(45)])
  expect(asked().slice(3).map((query) => query.get('offset'))).toEqual(['0', '20', '40'])
  expect(sheet.queryByRole('button', { name: 'Show more' })).toBeNull()
})

test('a late answer for an older filter is ignored', async () => {
  let release: (reply: FakeReply) => void = () => {}
  const slow = new Promise<FakeReply>((resolve) => (release = resolve))
  const { sheet, user } = await openSheet({
    foods: (query) => (askedOf(query)[0] === '1:11:80:' ? slow : askedOf(query)[0] === '1:12:80:' ? foodPage([pie]) : foodPage([oats, pie])),
  })
  await user.click(await addFilter(sheet))
  await user.selectOptions(numberOf(filterGroups(sheet)[0]!), '1:12')
  await listed(['Pie | Base ingredient · yours'])
  await act(async () => release(foodPage([oats])))
  await pause()
  expect(rows()).toEqual(['Pie | Base ingredient · yours'])
})

test('the foods without an answer are counted, and outdated answers told about', async () => {
  const { sheet, user } = await openSheet({
    labels: [{ ...kind, outdated: 1204 }, spice],
    foods: (query) => foodPage([oats], { total: 1402, unanswered: askedOf(query).length ? [{ label_id: 1, count: 2606 }] : [] }),
  })
  const notice = /^Outdated answers count too: 1.204 for Kind of food\.$/
  await user.click(await addFilter(sheet))
  await waitFor(() => expect(text(sheet.getByRole('status'))).toBe(`1 of ${figureText('1402')} foods · ${figureText('2606')} not shown: no answer for Kind of food`))
  expect(sheet.getByText(notice)).toBeDefined()
  await user.selectOptions(numberOf(filterGroups(sheet)[0]!), '2:22')
  await waitFor(() => expect(sheet.queryByText(notice)).toBeNull())
})

test('with no food left the filters are named, and a button removes them', async () => {
  const { sheet, user, asked } = await openSheet({
    foods: (query) => (askedOf(query).length ? foodPage([], { unanswered: [{ label_id: 1, count: 7 }] }) : foodPage([oats])),
  })
  await user.click(await addFilter(sheet))
  await user.click(await addFilter(sheet))
  await user.type(most(filterGroups(sheet)[1]!), '90')
  await sheet.findByText('No foods pass these filters:')
  await waitFor(() =>
    expect(sheet.getAllByRole('listitem').map(text)).toEqual(['Kind of food: Base ingredient at least 80 %', 'Spice from 80 % to 90 %']),
  )
  expect(text(sheet.getByRole('status'))).toBe('no foods · 7 not shown: no answer for Kind of food')
  await user.click(sheet.getByRole('button', { name: 'Remove the filters' }))
  await listed(['Oats | Base ingredient 91 %'])
  expect(filterGroups(sheet)).toHaveLength(0)
  expect(askedOf(asked().at(-1))).toEqual([])
  expect(document.activeElement).toBe(await addFilter(sheet))
})

test('filters last through Back to results, and are gone when the sheet is opened again', async () => {
  const { sheet, user, open, asked } = await openSheet({
    foods: () => foodPage([oats]),
    routes: { [`${foodsPath}/1`]: { body: foodPreview({ name: 'Oats' }) } },
  })
  await user.click(await addFilter(sheet))
  await user.selectOptions(sheet.getByRole('combobox', { name: 'Sort by' }), 'Sweetness, lowest first')
  await waitFor(() => expect(askedOf(asked().at(-1))).toEqual(['1:11:80:', '3:score:asc']))
  const before = asked().length
  await user.click(sheet.getByRole('button', { name: /^Oats/ }))
  await user.click(await sheet.findByRole('button', { name: 'Back to results' }))
  expect(filterGroups(sheet)).toHaveLength(1)
  expect(asked()).toHaveLength(before)
  await user.click(sheet.getByRole('button', { name: 'Close' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  const again = await open()
  await addFilter(again)
  expect(filterGroups(again)).toHaveLength(0)
  await waitFor(() => expect(asked().length).toBeGreaterThan(before))
  expect(askedOf(asked().at(-1))).toEqual([])
})

const refusal: FakeReply = { status: 422, body: { detail: [{ loc: ['query', 'filter', 0], type: 'invalid_filter', msg: 'No such label.' }] } }

test('a filter and sort on a label deleted elsewhere are dropped with a word about it', async () => {
  let isDeleted = false
  const { sheet, user, asked } = await openSheet({
    foods: (query) => (isDeleted && askedOf(query).some((one) => one.startsWith('1:')) ? refusal : foodPage([oats])),
    routes: { 'GET /api/labels': () => ({ body: isDeleted ? [spice] : [kind, spice] }) },
  })
  await user.click(await addFilter(sheet))
  await user.click(await addFilter(sheet))
  await waitFor(() => expect(askedOf(asked().at(-1))).toEqual(['1:11:80:', '2:22:80:']))
  isDeleted = true
  await user.selectOptions(sheet.getByRole('combobox', { name: 'Sort by' }), 'Base ingredient, highest first')
  expect(await sheet.findByText('“Kind of food: Base ingredient” no longer exists, so the foods aren’t filtered or sorted on it.')).toBeDefined()
  await waitFor(() => expect(askedOf(asked().at(-1))).toEqual(['2:22:80:']))
  await waitFor(() => expect(rows()).toHaveLength(1))
  expect(filterGroups(sheet)).toHaveLength(1)
  expect(sheet.queryByText('Could not load the foods.')).toBeNull()
})

test('a bound above a scale made shorter elsewhere is told about', async () => {
  let levels = 3
  const { sheet, user } = await openSheet({
    foods: (query) => (levels === 2 && askedOf(query).length ? refusal : foodPage([oats])),
    routes: { 'GET /api/labels': () => ({ body: [{ ...sweet, options: sweet.options.slice(0, levels) }] }) },
  })
  await user.click(await addFilter(sheet))
  levels = 2
  await user.type(least(filterGroups(sheet)[0]!), '2')
  expect(await sheet.findByText('Not used: a bound is a number from 0 to 1, with at most one decimal.')).toBeDefined()
  await waitFor(() => expect(rows()).toHaveLength(1))
})

test('a refusal the labels don’t explain can be tried again', async () => {
  let isRefusing = true
  const { sheet, user } = await openSheet({ foods: (query) => (isRefusing && askedOf(query).length ? refusal : foodPage([oats])) })
  await user.click(await addFilter(sheet))
  expect(await sheet.findByText('Could not load the foods.')).toBeDefined()
  isRefusing = false
  await user.click(sheet.getByRole('button', { name: 'Try again' }))
  await listed(['Oats | Base ingredient 91 %'])
})

test('labels that could not be loaded don’t stop the search', async () => {
  let reply: FakeReply = 500
  const { sheet, user } = await openSheet({ foods: () => foodPage([foodSummary({ id: 1, name: 'Oats' })]), routes: { 'GET /api/labels': () => reply } })
  await listed(['Oats'])
  expect(await sheet.findByText('Could not load the labels.')).toBeDefined()
  reply = { body: [label({ id: 1, name: 'Kind of food' })] }
  await user.click(sheet.getByRole('button', { name: 'Try again' }))
  expect(await addFilter(sheet)).toBeDefined()
})

test('sorted only, a food without the number says so, once the sorted list is here', async () => {
  let release: (reply: FakeReply) => void = () => {}
  const slow = new Promise<FakeReply>((resolve) => (release = resolve))
  const plain = foodSummary({ id: 3, name: 'Milk' })
  const { sheet, user, asked } = await openSheet({ foods: (query) => (askedOf(query).length ? slow : foodPage([plain])) })
  await listed(['Milk'])
  await user.selectOptions(await sheet.findByRole('combobox', { name: 'Sort by' }), 'Base ingredient, highest first')
  await waitFor(() => expect(asked()).toHaveLength(2))
  expect(rows()).toEqual(['Milk'])
  await act(async () => release(foodPage([oats, plain])))
  await listed(['Oats | Base ingredient 91 %', 'Milk | Base ingredient no answer'])
})

test('the word about a deleted label goes at the next search, also when no label is left', async () => {
  let isDeleted = false
  const { sheet, user } = await openSheet({
    foods: (query) => (isDeleted && askedOf(query).length ? refusal : foodPage([oats])),
    routes: { 'GET /api/labels': () => ({ body: isDeleted ? [] : [kind] }) },
  })
  await user.click(await addFilter(sheet))
  isDeleted = true
  await user.type(most(filterGroups(sheet)[0]!), '95')
  await sheet.findByText(/no longer exists/)
  expect(sheet.queryByRole('button', { name: 'Filter on a label' })).toBeNull()
  await user.type(sheet.getByRole('searchbox'), 'o')
  expect(sheet.queryByText(/no longer exists/)).toBeNull()
})
