import { act, waitFor, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import type { FoodPreview, FoodSummary } from '../../../api/types'
import { foodPreview, foodSummary, ingredient } from '../../../test-data'
import type { FakeReply, FakeServer } from '../../test-app'
import { askedOf, foodPage, foodsPath, listed, openSheet, rows } from './sheet-test'

// The chosen food's labels: their numbers, correcting them and their tags.

afterEach(() => {
  vi.unstubAllGlobals()
})

type PreviewLabel = FoodPreview['labels'][number]
const kindOf = (percents: (number | null)[], fields: Partial<PreviewLabel> = {}): PreviewLabel => ({
  label_id: 1,
  name: 'Kind of food',
  kind: 'choice',
  options: ['Base ingredient', 'Complete dish', 'Neither'].map((name, i) => ({ option_id: 11 + i, name, percent: percents[i] ?? null })),
  score: null,
  confidence: 88,
  corrected_option_id: null,
  from_jev: null,
  outdated: false,
  ...fields,
})
const spiceOf = (percent: number | null, fields: Partial<PreviewLabel> = {}): PreviewLabel => ({
  label_id: 2,
  name: 'Spice',
  kind: 'yes_no',
  options: [
    { option_id: 21, name: 'No', percent: percent === null ? null : 100 - percent },
    { option_id: 22, name: 'Yes', percent },
  ],
  score: null,
  confidence: null,
  corrected_option_id: null,
  from_jev: null,
  outdated: false,
  ...fields,
})
const sweetness: PreviewLabel = {
  label_id: 3,
  name: 'Sweetness',
  kind: 'score',
  options: ['not sweet', 'a little', 'very sweet'].map((name, i) => ({ option_id: 31 + i, name, percent: [10, 80, 10][i]! })),
  score: 1,
  confidence: 80,
  corrected_option_id: null,
  from_jev: null,
  outdated: false,
}
const base = { tag_id: 51, name: 'Base' }
const dish = { tag_id: 52, name: 'Dish' }

const jev = foodPreview({
  name: 'Oats',
  suggested_name: 'Oats',
  groups: [{ tag_id: 5, name: 'Grains' }],
  labels: [kindOf([91, 6, 3]), spiceOf(4), sweetness],
  label_tags: [base],
})
/** Jev's own numbers, which a corrected label carries beside the correction's. */
const ownOf = ({ options, score, confidence }: PreviewLabel): PreviewLabel['from_jev'] => ({ options, score, confidence })
const corrected: FoodPreview = {
  ...jev,
  labels: [kindOf([0, 100, 0], { confidence: 100, corrected_option_id: 12, from_jev: ownOf(kindOf([91, 6, 3])) }), spiceOf(4), sweetness],
  label_tags: [dish],
}

const previewPath = `${foodsPath}/1`
const correctionPath = 'PUT /api/labels/1/corrections/1'
const undoPath = 'DELETE /api/labels/1/corrections/1'

const text = (element: Element | null | undefined) => element?.textContent?.replaceAll('\u00a0', ' ')

async function choose(routes: FakeServer, numbers: () => FoodSummary['numbers'] = () => []) {
  const app = await openSheet({ foods: () => foodPage([foodSummary({ id: 1, name: 'Oats', numbers: numbers() })]), routes })
  const { sheet, user } = app
  await user.click(await sheet.findByRole('button', { name: /^Oats/ }))
  await sheet.findByRole('textbox', { name: 'Name' })
  return {
    ...app,
    part: (name: string) => within(sheet.getByRole('group', { name })),
    partText: (name: string) => text(sheet.getByRole('group', { name })),
    answer: (name = 'Kind of food') => sheet.getByRole('combobox', { name: `Your answer for ${name}` }) as HTMLSelectElement,
    tags: () =>
      within(sheet.getByRole('group', { name: 'Tags' }))
        .getAllByRole('button')
        .map((tag) => `${tag.textContent} ${tag.getAttribute('aria-pressed') === 'true' ? 'on' : 'off'}`),
  }
}

/** A server that stores the correction of Kind of food to Complete dish. */
function storing() {
  const state = { isCorrected: false, bodies: [] as unknown[] }
  const routes: FakeServer = {
    [previewPath]: () => ({ body: state.isCorrected ? corrected : jev }),
    [correctionPath]: (body) => {
      state.bodies.push(body)
      state.isCorrected = true
      return 204
    },
    [undoPath]: () => {
      state.isCorrected = false
      return 204
    },
  }
  return { state, routes }
}

test('a food of a server without labels has no labels part', async () => {
  const { sheet } = await choose({ [previewPath]: { body: foodPreview() } })
  expect(sheet.queryByRole('group', { name: 'Labels' })).toBeNull()
})

test('every label’s numbers are shown', async () => {
  const { partText } = await choose({ [previewPath]: { body: jev } })
  const kind = partText('Kind of food')
  for (const number of ['Base ingredient 91 %', 'Complete dish 6 %', 'Neither 3 %', 'Confidence 88 %']) expect(kind).toContain(number)
  expect(partText('Spice')).toContain('Yes 4 %')
  const sweet = partText('Sweetness')
  for (const number of ['1.0 from 0 to 2', '0. not sweet10 %', '1. a little80 %', '2. very sweet10 %', 'Confidence 80 %']) expect(sweet).toContain(number)
})

test('no answer, an option added since and an outdated answer are told about', async () => {
  const { partText } = await choose({
    [previewPath]: { body: { ...jev, labels: [kindOf([91, 9, null], { outdated: true }), spiceOf(null)] } },
  })
  expect(partText('Kind of food')).toContain('Neither no answer')
  expect(partText('Kind of food')).toContain('Outdated, as the label or the food has changed since.')
  expect(partText('Spice')).toContain('No answer yet')
  expect(partText('Spice')).not.toContain('Outdated')
})

test('a corrected answer is the user’s, with Jev’s own numbers marked as Jev’s under it', async () => {
  const { partText, answer } = await choose({
    [previewPath]: {
      body: {
        ...corrected,
        labels: [
          ...corrected.labels.slice(0, 1),
          spiceOf(100, { corrected_option_id: 22, from_jev: ownOf(spiceOf(4)) }),
          {
            ...sweetness,
            options: sweetness.options.map((option, i) => ({ ...option, percent: i === 2 ? 100 : 0 })),
            score: 2,
            confidence: 100,
            corrected_option_id: 33,
            from_jev: ownOf(sweetness),
          },
        ],
      },
    },
  })
  const kind = partText('Kind of food')
  expect(kind).toMatch(/Complete dish · yours.*Jev’s answer.*Base ingredient 91 %.*Complete dish 6 %.*Neither 3 %.*Confidence 88 %/)
  expect(partText('Spice')).toMatch(/Yes · yours.*Jev’s answer.*Yes 4 %/)
  const sweet = partText('Sweetness')
  expect(sweet).toMatch(/2\. very sweet · yours.*Jev’s answer.*1\.0 from 0 to 2.*0\. not sweet10 %.*1\. a little80 %.*2\. very sweet10 %.*Confidence 80 %/)
  for (const part of [kind, partText('Spice'), sweet]) expect(part).not.toMatch(/100 %|Outdated/)
  expect(answer().value).toBe('12')
})

test('Jev’s numbers under a correction say when they are outdated, but not that they count', async () => {
  const { partText } = await choose({
    [previewPath]: { body: { ...corrected, labels: corrected.labels.map((label) => ({ ...label, outdated: true })) } },
  })
  expect(partText('Kind of food')).toMatch(/Base ingredient 91 %.*Outdated, as the label or the food has changed since\./)
  expect(partText('Kind of food')).not.toContain('still counts')
  expect(partText('Spice')).toContain('still counts') // not corrected
})

test('a corrected food Jev never answered says that Jev has no answer', async () => {
  const { partText } = await choose({
    [previewPath]: { body: { ...corrected, labels: [kindOf([0, 100, 0], { confidence: 100, corrected_option_id: 12 })] } },
  })
  expect(partText('Kind of food')).toMatch(/Complete dish · yours.*Jev’s answer.*No answer yet/)
  expect(partText('Kind of food')).not.toMatch(/\d+ %/)
})

test('correcting and undoing keep the typed name and the switched tags', async () => {
  const { state, routes } = storing()
  const { sheet, user, answer, tags, partText } = await choose(routes)
  expect(tags()).toEqual(['Grains on', 'Base on'])
  await user.type(sheet.getByRole('textbox', { name: 'Name' }), ' of mine')
  await user.click(sheet.getByRole('button', { name: 'Grains' }))
  await user.click(sheet.getByRole('button', { name: 'Base' }))

  await user.selectOptions(answer(), 'Complete dish')
  await waitFor(() => expect(tags()).toEqual(['Grains off', 'Dish on']))
  expect(state.bodies).toEqual([{ option_id: 12 }])
  expect(partText('Kind of food')).toContain('Complete dish · yours')
  expect((sheet.getByRole('textbox', { name: 'Name' }) as HTMLInputElement).value).toBe('Oats of mine')

  await user.click(sheet.getByRole('button', { name: 'Undo your answer for Kind of food' }))
  await waitFor(() => expect(tags()).toEqual(['Grains off', 'Base off']))
  expect(partText('Kind of food')).toContain('Base ingredient 91 %')
  expect(answer().value).toBe('')
  expect(document.activeElement).toBe(answer())
  expect((sheet.getByRole('textbox', { name: 'Name' }) as HTMLInputElement).value).toBe('Oats of mine')
})

test('the list is fresh after Back to results', async () => {
  const { state, routes } = storing()
  const { sheet, user, answer, asked } = await choose(routes, () => [{ label_id: 1, number: 12, value: state.isCorrected ? 100 : 6, corrected: state.isCorrected }])
  const before = asked().length
  await user.selectOptions(answer(), 'Complete dish')
  await waitFor(() => expect(asked()).toHaveLength(before + 1))
  await user.click(sheet.getByRole('button', { name: 'Back to results' }))
  await listed(['Oats | Complete dish · yours'])
  expect(document.activeElement).toBe(sheet.getByRole('button', { name: /^Oats/ }))
})

test('a food its correction took out of the filtered list leaves the focus in the sheet', async () => {
  const { state, routes } = storing()
  const app = await openSheet({
    foods: (query) => (state.isCorrected && askedOf(query).length ? foodPage([]) : foodPage([foodSummary({ id: 1, name: 'Oats' })])),
    routes,
  })
  const { sheet, user } = app
  await user.click(await sheet.findByRole('button', { name: 'Filter on a label' }))
  await user.click(await sheet.findByRole('button', { name: /^Oats/ }))
  await user.selectOptions(await sheet.findByRole('combobox', { name: 'Your answer for Kind of food' }), 'Complete dish')
  await user.click(await sheet.findByRole('button', { name: 'Back to results' }))
  await sheet.findByText('No foods pass these filters:')
  await waitFor(() => expect(document.activeElement).toBe(sheet.getByRole('status')))
})

test('all the foods shown are asked for again after a correction', async () => {
  const { routes } = storing()
  const foods = Array.from({ length: 21 }, (_, i) => foodSummary({ id: i + 1, name: i ? `Food ${i}` : 'Oats' }))
  const { sheet, user, asked } = await openSheet({
    foods: (query) => foodPage(query.get('offset') === '20' ? foods.slice(20) : foods.slice(0, 20), { total: 21 }),
    routes,
  })
  await user.click(await sheet.findByRole('button', { name: 'Show more' }))
  await waitFor(() => expect(rows()).toHaveLength(21))
  const before = asked().length
  await user.click(sheet.getByRole('button', { name: /^Oats/ }))
  await user.selectOptions(await sheet.findByRole('combobox', { name: 'Your answer for Kind of food' }), 'Complete dish')
  await waitFor(() => expect(asked().slice(before).map((query) => query.get('offset'))).toEqual(['0', '20']))
  await user.click(sheet.getByRole('button', { name: 'Back to results' }))
  await waitFor(() => expect(rows()).toHaveLength(21))
})

test('a label’s tags are sent with the food groups’ when on', async () => {
  const posts: unknown[] = []
  const { sheet, user } = await choose({
    [previewPath]: { body: { ...jev, label_tags: [base, dish] } },
    'POST /api/ingredients/from-source': (body) => {
      posts.push(body)
      return { status: 201, body: ingredient({ id: 9, name: 'Oats' }) }
    },
  })
  await user.click(sheet.getByRole('button', { name: 'Dish' }))
  await user.click(sheet.getByRole('button', { name: 'Add' }))
  await waitFor(() => expect(posts).toEqual([{ food_id: 1, name: 'Oats', tag_ids: [5, 51] }]))
})

/** An answer held back until it is let go. */
function held() {
  let release: (reply: FakeReply) => void = () => {}
  const reply = new Promise<FakeReply>((resolve) => (release = resolve))
  return { reply, release: (answer: FakeReply) => act(async () => release(answer)) }
}
/** Jev's own numbers of Kind of food are shown, and a correction's (100 and
 * 0 %) never are; `yours` is the user's answer above them, if any. */
function expectJevsOwn(part: string | undefined, yours: string | null) {
  for (const number of ['Base ingredient 91 %', 'Complete dish 6 %', 'Neither 3 %', 'Confidence 88 %']) expect(part).toContain(number)
  expect(part).not.toMatch(/\b(100|0) %/)
  if (yours === null) expect(part).not.toContain('yours')
  else expect(part).toContain(`${yours} · yoursJev’s answer`)
}
const posts = (calls: string[]) => calls.filter((call) => call.startsWith('POST'))

test('Add says that it waits for a correction on its way, then adds with its tags', async () => {
  const [save, reload] = [held(), held()]
  let isSaved = false
  const bodies: unknown[] = []
  const { sheet, user, answer, tags, calls, partText } = await choose({
    [previewPath]: () => (isSaved ? reload.reply : { body: jev }),
    [correctionPath]: () => {
      isSaved = true
      return save.reply
    },
    'POST /api/ingredients/from-source': (body) => {
      bodies.push(body)
      return { status: 201, body: ingredient({ id: 9, name: 'Oats' }) }
    },
  })
  await user.selectOptions(answer(), 'Complete dish')
  expect(answer().value).toBe('12')
  expectJevsOwn(partText('Kind of food'), 'Complete dish')
  await user.click(sheet.getByRole('button', { name: 'Saving your answer…' }))
  await save.release(204)
  await user.click(await sheet.findByRole('button', { name: 'Loading the food…' }))
  expectJevsOwn(partText('Kind of food'), 'Complete dish')
  expect(posts(calls)).toEqual([])
  await reload.release({ body: corrected })
  expect(tags()).toEqual(['Grains on', 'Dish on'])
  await user.click(sheet.getByRole('button', { name: 'Add' }))
  await waitFor(() => expect(bodies).toEqual([{ food_id: 1, name: 'Oats', tag_ids: [5, 52] }]))
})

test('while an undo is on its way the correction’s numbers are never shown as Jev’s', async () => {
  const [undo, reload] = [held(), held()]
  let isUndone = false
  const { sheet, user, answer, partText } = await choose({
    [previewPath]: () => (isUndone ? reload.reply : { body: corrected }),
    [undoPath]: () => {
      isUndone = true
      return undo.reply
    },
  })
  await user.click(sheet.getByRole('button', { name: 'Undo your answer for Kind of food' }))
  const expectUndone = () => {
    expectJevsOwn(partText('Kind of food'), null)
    expect(answer().value).toBe('')
  }
  expectUndone()
  await undo.release(204)
  expectUndone()
  await reload.release({ body: jev })
  expect(partText('Kind of food')).toContain('Base ingredient 91 %')
})

test('an undone answer for a food Jev never answered shows no number while it is on its way', async () => {
  const undo = held()
  const { sheet, user, partText } = await choose({
    [previewPath]: { body: { ...corrected, labels: [kindOf([0, 100, 0], { confidence: 100, corrected_option_id: 12 })] } },
    [undoPath]: () => undo.reply,
  })
  await user.click(sheet.getByRole('button', { name: 'Undo your answer for Kind of food' }))
  expect(partText('Kind of food')).toContain('No answer yet')
  expect(partText('Kind of food')).not.toMatch(/\d+ %|yours/)
  await undo.release(204)
})

test.each(['not_a_food_tag', 'unknown_tag'])('tags that have changed (%s) are loaded again and what was typed stays', async (type) => {
  let now = jev
  const { sheet, user, tags } = await choose({
    [previewPath]: () => ({ body: now }),
    'POST /api/ingredients/from-source': () => {
      now = { ...jev, label_tags: [] }
      return { status: 422, body: { detail: [{ loc: ['body', 'tag_ids', 1], type, msg: 'x' }] } }
    },
  })
  const name = sheet.getByRole('textbox', { name: 'Name' }) as HTMLInputElement
  await user.type(name, '!')
  await user.click(sheet.getByRole('button', { name: 'Add' }))
  expect(text(await sheet.findByRole('alert'))).toBe('The tags this food gives have changed. Look at them, and press Add again.')
  await waitFor(() => expect(tags()).toEqual(['Grains on']))
  expect(name.value).toBe('Oats!')
})

test('a failed correction leaves the answer as it was', async () => {
  const { user, answer, part } = await choose({ [previewPath]: { body: jev }, [correctionPath]: 500 })
  await user.selectOptions(answer(), 'Complete dish')
  expect(text(await part('Kind of food').findByRole('alert'))).toBe('Could not save. Try again.')
  expect(answer().value).toBe('')
})

test('an answer removed elsewhere reloads the ones there are', async () => {
  let now = jev
  const { user, answer, part } = await choose({
    [previewPath]: () => ({ body: now }),
    [correctionPath]: () => {
      now = { ...jev, labels: [kindOf([91, 9], { options: kindOf([91, 9]).options.slice(0, 2) })] }
      return { status: 422, body: { detail: [{ loc: ['body', 'option_id'], type: 'unknown_option', msg: 'x' }] } }
    },
  })
  await user.selectOptions(answer(), 'Neither')
  expect(text(await part('Kind of food').findByRole('alert'))).toContain('That answer no longer exists.')
  await waitFor(() => expect([...answer().options].map((option) => option.text)).toEqual(['None: Jev’s counts', 'Base ingredient', 'Complete dish']))
})

test('a label deleted elsewhere goes with a word about it', async () => {
  let now = jev
  const { user, sheet, answer } = await choose({
    [previewPath]: () => ({ body: now }),
    [correctionPath]: () => {
      now = { ...jev, labels: [spiceOf(4)], label_tags: [] }
      return { status: 404, body: { detail: 'No such label' } }
    },
  })
  await user.selectOptions(answer(), 'Neither')
  expect(text(await sheet.findByRole('alert'))).toBe('Kind of food no longer exists. It was deleted somewhere else.')
  await waitFor(() => expect(sheet.queryByRole('group', { name: 'Kind of food' })).toBeNull())
})

const STALE = 'Could not load the food again after you changed an answer. Its tags may have changed too, so it can’t be added yet.'

test('a food that can’t be loaded again after a correction keeps the answer and can’t be added', async () => {
  const { state, routes } = storing()
  let isDown = false
  const { user, sheet, answer, partText, tags, calls } = await choose({
    ...routes,
    [previewPath]: () => (isDown ? 500 : { body: state.isCorrected ? corrected : jev }),
  })
  isDown = true
  await user.selectOptions(answer(), 'Complete dish')
  expect(await sheet.findByText(STALE)).toBeDefined()
  expectJevsOwn(partText('Kind of food'), 'Complete dish')
  expect(answer().value).toBe('12')
  const add = sheet.getByRole('button', { name: 'Add' })
  expect(add.getAttribute('aria-disabled')).toBe('true')
  expect(document.getElementById(add.getAttribute('aria-describedby')!)?.textContent).toContain(STALE)
  await user.click(add)
  expect(posts(calls)).toEqual([])
  await user.click(sheet.getByRole('button', { name: 'Try again' })) // in vain
  expect(await sheet.findByText(STALE)).toBeDefined()
  expect(answer().value).toBe('12')
  isDown = false
  await user.click(sheet.getByRole('button', { name: 'Try again' }))
  await waitFor(() => expect(tags()).toEqual(['Grains on', 'Dish on']))
  expect(sheet.queryByText(STALE)).toBeNull()
  expect(sheet.getByRole('button', { name: 'Add' }).getAttribute('aria-disabled')).toBeNull()
})

test('a food that can’t be loaded again after an undo shows only Jev’s own numbers as Jev’s and can’t be added', async () => {
  const { state, routes } = storing()
  state.isCorrected = true
  let isDown = false
  const { user, sheet, answer, partText, calls } = await choose({
    ...routes,
    [previewPath]: () => (isDown ? 500 : { body: state.isCorrected ? corrected : jev }),
  })
  isDown = true
  await user.click(sheet.getByRole('button', { name: 'Undo your answer for Kind of food' }))
  expect(await sheet.findByText(STALE)).toBeDefined()
  expectJevsOwn(partText('Kind of food'), null)
  expect(answer().value).toBe('')
  await user.click(sheet.getByRole('button', { name: 'Add' }))
  expect(posts(calls)).toEqual([])
})

test('a failed change of an answer whose reload failed goes back to the stored answer', async () => {
  const { state, routes } = storing()
  let isDown = false
  const { user, sheet, answer } = await choose({
    ...routes,
    [previewPath]: () => (isDown ? 500 : { body: state.isCorrected ? corrected : jev }),
    [correctionPath]: () => {
      if (isDown) return 500
      isDown = true
      state.isCorrected = true
      return 204
    },
  })
  await user.selectOptions(answer(), 'Complete dish')
  await sheet.findByText(STALE)
  await user.selectOptions(answer(), 'Neither')
  expect(await sheet.findByText('Could not save. Try again.')).toBeDefined()
  expect(answer().value).toBe('12')
})

test('the food opened again before its correction is stored shows it, and is loaded again when it is', async () => {
  const { state, routes } = storing()
  const save = held()
  const { user, sheet, answer, tags } = await choose({
    ...routes,
    [correctionPath]: async () => {
      const reply = await save.reply
      state.isCorrected = true
      return reply
    },
  })
  await user.selectOptions(answer(), 'Complete dish')
  await user.click(sheet.getByRole('button', { name: 'Back to results' }))
  await user.click(sheet.getByRole('button', { name: /^Oats/ }))
  await sheet.findByRole('textbox', { name: 'Name' })
  expect(answer().value).toBe('12')
  expect(tags()).toEqual(['Grains on', 'Base on'])
  await save.release(204)
  await waitFor(() => expect(tags()).toEqual(['Grains on', 'Dish on']))
  expect(answer().value).toBe('12')
})

test('a correction stored after Back and another sorting reloads the list as it is now', async () => {
  let release: (reply: FakeReply) => void = () => {}
  const slow = new Promise<FakeReply>((resolve) => (release = resolve))
  const { user, sheet, answer, asked } = await choose({ [previewPath]: { body: jev }, [correctionPath]: () => slow })
  await user.selectOptions(answer(), 'Complete dish')
  await user.click(sheet.getByRole('button', { name: 'Back to results' }))
  await user.selectOptions(sheet.getByRole('combobox', { name: 'Sort by' }), 'Base ingredient, highest first')
  await waitFor(() => expect(asked()).toHaveLength(2))
  await act(async () => release(204))
  await waitFor(() => expect(asked().map(askedOf)).toEqual([[], ['1:11:desc'], ['1:11:desc']]))
  await waitFor(() => expect(sheet.getByRole('list').getAttribute('aria-busy')).toBe('false'))
})

test('a food that no longer exists is not told as a deleted label', async () => {
  const { user, sheet, answer } = await choose({ [previewPath]: { body: jev }, [correctionPath]: { status: 404, body: { detail: 'No such food' } } })
  await user.selectOptions(answer(), 'Neither')
  expect(await sheet.findByText('This food no longer exists.')).toBeDefined()
  expect(sheet.queryByText(/^Kind of food no longer exists/)).toBeNull()
})
