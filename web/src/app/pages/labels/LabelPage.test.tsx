import { act, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import type { Label, LabelFields } from '../../../api/types'
import { label, tag } from '../../../test-data'
import { fakeServer, mountApp, type FakeReply, type FakeServer } from '../../test-app'

afterEach(() => {
  vi.unstubAllGlobals()
})

const kindOfFood = label({ id: 1, name: 'Kind of food', food_count: 2606, answered: 2592, corrected: 3, due: 14 })
const spice = label({
  id: 2,
  name: 'Spice',
  kind: 'yes_no',
  question: 'Is this a spice?',
  options: [
    { id: 21, name: 'No', description: null, tag_id: null },
    { id: 22, name: 'Yes', description: 'dried', tag_id: null },
  ],
})
const sweetness = label({
  id: 3,
  name: 'Sweetness',
  kind: 'score',
  options: ['not sweet', 'a little', 'very sweet'].map((name, i) => ({ id: 31 + i, name, description: null, tag_id: null })),
})
const source = { key: 'lv', name: 'Livsmedelsverket', colour: '#123456' }
const tags = [tag({ id: 5, name: 'Dish' }), tag({ id: 6, name: 'Spices' }), tag({ id: 7, name: 'Bröd', source })]

/** What the server stores for the fields sent: new options get new ids. */
const stored = (from: Label, fields: LabelFields): Label => ({
  ...from,
  ...fields,
  options: fields.options.map((o, i) => ({ id: o.id ?? 90 + i, name: o.name, description: o.description ?? null, tag_id: o.tag_id ?? null })),
})

async function mountLabel(from: Label | null, server: FakeServer = {}) {
  const sent: (LabelFields & { confirm?: boolean })[] = []
  const save = (body: unknown) => {
    sent.push(body as LabelFields)
    return { status: from ? 200 : 201, body: stored(from ?? label({ id: 8, name: '', answered: 0 }), body as LabelFields) }
  }
  const path = from ? `/api/labels/${from.id}` : '/api/labels'
  const calls = fakeServer({
    'GET /api/session': 204,
    'GET /api/tags': { body: tags },
    'GET /api/labels': { body: [] },
    ...(from ? { [`GET ${path}`]: { body: from }, [`PUT ${path}`]: save } : { [`POST ${path}`]: save }),
    ...server,
  })
  const app = await mountApp(from ? `/settings/labels/${from.id}` : '/settings/labels/new')
  await screen.findByRole('textbox', { name: 'Name' }, { timeout: 5000 })
  return { ...app, calls, sent }
}

const box = (name: string) => screen.getByRole<HTMLInputElement>('textbox', { name })
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name })
const save = () => button('Save')
type User = Awaited<ReturnType<typeof mountLabel>>['user']
async function retype(user: User, name: string, text: string) {
  await user.clear(box(name))
  await user.type(box(name), text)
}
const optionNames = () => screen.getAllByRole<HTMLInputElement>('textbox', { name: /^(Name of option|Text of level) \d+$/ }).map((input) => input.value)
/** The message a field is described by. */
const problem = (field: HTMLElement) => {
  expect(field.getAttribute('aria-invalid')).toBe('true')
  const ids = field.getAttribute('aria-describedby')!.split(' ')
  return document.getElementById(ids[ids.length - 1]!)!.textContent
}
const refusal = (loc: (string | number)[], type: string) => ({ detail: [{ loc: ['body', ...loc], type, msg: '' }] })

/** A reply that waits until it is released. */
function held() {
  let release!: (reply: FakeReply) => void
  const reply = new Promise<FakeReply>((resolve) => (release = resolve))
  return { reply: () => reply, release: (now: FakeReply) => act(async () => release(now)) }
}

// --- the three kinds ---------------------------------------------------------------

test('a new pick-one label is made with its options, and its page opens', async () => {
  const { user, sent, router } = await mountLabel(null, { 'GET /api/labels/8': { body: label({ id: 8, name: 'Kind' }) } })
  expect(screen.getByRole('heading', { level: 1, name: 'New label' })).toBeDefined()
  await user.type(box('Name'), 'Kind')
  await user.type(box('Question'), 'What is it?')
  await user.click(button('Pick one'))
  await user.type(box('Name of option 1'), 'Base')
  await user.type(box('What Base means'), 'raw')
  await user.type(box('Name of option 2'), 'Dish')
  await user.click(save())
  await waitFor(() => expect(router.state.location.pathname).toBe('/settings/labels/8'))
  expect(sent).toEqual([
    {
      name: 'Kind', kind: 'choice', question: 'What is it?', add_tag: false, tag_cutoff: 80,
      options: [
        { id: null, name: 'Base', description: 'raw', tag_id: null },
        { id: null, name: 'Dish', description: null, tag_id: null },
      ],
    },
  ])
  expect(await screen.findByText('Kind saved.')).toBeDefined()
  expect(screen.queryByText(/Left without saving/)).toBeNull()
})

test('yes or no asks only what each answer means', async () => {
  const { user, sent } = await mountLabel(spice)
  expect([box('Yes means').value, box('No means').value]).toEqual(['dried', ''])
  expect(screen.queryByRole('textbox', { name: /option/ })).toBeNull()
  expect(screen.queryByRole('button', { name: /Add an option|Remove|Move/ })).toBeNull()
  await user.type(box('No means'), 'anything else')
  await user.click(save())
  await waitFor(() => expect(sent).toHaveLength(1))
  expect(sent[0]!.options).toEqual([
    { id: 21, name: 'No', description: 'anything else', tag_id: null },
    { id: 22, name: 'Yes', description: 'dried', tag_id: null },
  ])
})

test('a score has levels from 0, each a text only, and gives no tags', async () => {
  await mountLabel(sweetness)
  expect(optionNames()).toEqual(['not sweet', 'a little', 'very sweet'])
  expect(screen.getByText(/a number from 0 to 2/)).toBeDefined()
  expect(screen.queryByRole('textbox', { name: /means/ })).toBeNull()
  expect(screen.queryByRole('checkbox', { name: 'Also add as a tag' })).toBeNull()
})

test('the kind can be chosen for a new label, and not changed on a saved one', async () => {
  const { user } = await mountLabel(null)
  const kinds = within(screen.getByRole('group', { name: 'Type of answer' }))
  expect(kinds.getAllByRole('button').map((b) => b.textContent)).toEqual(['Yes or no', 'Pick one', 'Score'])
  await user.click(button('Pick one'))
  await user.type(box('Name of option 1'), 'Base')
  await user.click(button('Score'))
  expect(optionNames()).toEqual(['', ''])
  await user.click(button('Pick one'))
  expect(optionNames()).toEqual(['Base', ''])
})

test('a saved label says its kind and that it is fixed', async () => {
  await mountLabel(kindOfFood)
  expect(screen.queryByRole('button', { name: 'Score' })).toBeNull()
  expect(screen.getByText('Pick one')).toBeDefined()
  expect(screen.getByText(/can’t be changed/)).toBeDefined()
})

// --- the options ---------------------------------------------------------------------

test('options are added, moved and removed from the keyboard, and the focus stays near', async () => {
  const { user, sent } = await mountLabel(kindOfFood)
  button('Add an option').focus()
  await user.keyboard('{Enter}')
  expect(document.activeElement).toBe(box('Name of option 4'))
  await user.keyboard('Drink')
  button('Move Drink up').focus()
  await user.keyboard('{Enter}')
  expect(document.activeElement).toBe(button('Move Drink up'))
  await user.keyboard('{Enter}{Enter}')
  expect(optionNames()).toEqual(['Drink', 'Base ingredient', 'Complete dish', 'Neither'])
  // at the top there is no further up
  expect(button('Move Drink up').disabled).toBe(true)
  expect(document.activeElement).toBe(button('Move Drink down'))
  button('Remove Complete dish').focus()
  await user.keyboard('{Enter}')
  expect(optionNames()).toEqual(['Drink', 'Base ingredient', 'Neither'])
  expect(document.activeElement).toBe(button('Add an option'))
  await user.click(save())
  await waitFor(() => expect(sent).toHaveLength(1))
  expect(sent[0]!.options.map((o) => [o.id, o.name])).toEqual([[null, 'Drink'], [11, 'Base ingredient'], [13, 'Neither']])
  // the new option is now a stored one
  await user.type(box('What Drink means'), 'to drink')
  await user.click(save())
  await waitFor(() => expect(sent).toHaveLength(2))
  expect(sent[1]!.options[0]).toEqual({ id: 90, name: 'Drink', description: 'to drink', tag_id: null })
})

test('two options always stay, and a score takes at most 10 levels', async () => {
  const { user } = await mountLabel(sweetness)
  await user.click(button('Remove a little'))
  expect(screen.getAllByRole<HTMLButtonElement>('button', { name: /^Remove/ }).every((b) => b.disabled)).toBe(true)
  for (let n = 3; n <= 10; n++) await user.click(button('Add a level'))
  expect(button('Add a level').disabled).toBe(true)
  expect(screen.getByText('At most 10 levels.')).toBeDefined()
})

// --- tags ----------------------------------------------------------------------------

test('a tag for each option, from the ordinary tags, at a cutoff', async () => {
  const { user, sent } = await mountLabel(kindOfFood)
  expect(screen.queryByRole('combobox')).toBeNull()
  await user.click(screen.getByRole('checkbox', { name: 'Also add as a tag' }))
  expect(box('When Jev is at least this sure').value).toBe('80')
  const choices = screen.getAllByRole<HTMLSelectElement>('combobox', { name: /^Tag for/ })
  expect(choices).toHaveLength(3)
  expect([...choices[1]!.options].map((o) => o.textContent)).toEqual(['No tag', 'Dish', 'Spices', 'New tag…'])
  await user.selectOptions(screen.getByRole('combobox', { name: 'Tag for Complete dish' }), 'Dish')
  await retype(user, 'When Jev is at least this sure', '101')
  await user.click(save())
  expect(problem(box('When Jev is at least this sure'))).toBe('A whole number from 1 to 100.')
  expect(sent).toEqual([])
  await retype(user, 'When Jev is at least this sure', '75')
  await user.click(save())
  await waitFor(() => expect(sent).toHaveLength(1))
  expect([sent[0]!.add_tag, sent[0]!.tag_cutoff, ...sent[0]!.options.map((o) => o.tag_id)]).toEqual([true, 75, null, 5, null])
})

test('yes or no offers a tag for Yes only, and a new one can be made there', async () => {
  const posted: unknown[] = []
  let taken = true
  const { user, sent } = await mountLabel(spice, {
    'POST /api/tags': (body) => {
      posted.push(body)
      return taken ? { status: 409, body: refusal(['name'], 'name_in_use') } : { status: 201, body: tag({ id: 9, name: 'Herb', derive: 'any' }) }
    },
  })
  await user.click(screen.getByRole('checkbox', { name: 'Also add as a tag' }))
  expect(screen.getAllByRole('combobox')).toHaveLength(1)
  await user.selectOptions(screen.getByRole('combobox', { name: 'Tag for Yes' }), 'New tag…')
  const sheet = within(await screen.findByRole('dialog', { name: 'New tag' }))
  await user.click(sheet.getByRole('button', { name: 'Add' }))
  expect(problem(sheet.getByRole('textbox', { name: 'Name' }))).toBe('Enter a name.')
  await user.type(sheet.getByRole('textbox', { name: 'Name' }), 'Herb')
  await user.selectOptions(sheet.getByRole('combobox', { name: 'A recipe gets this tag when' }), 'any ingredient has it')
  await user.click(sheet.getByRole('button', { name: 'Add' }))
  expect(await sheet.findByText('A tag with this name already exists.')).toBeDefined()
  taken = false
  await user.click(sheet.getByRole('button', { name: 'Add' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(posted[1]).toEqual({ name: 'Herb', derive: 'any' })
  const choice = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Tag for Yes' })
  expect(choice.selectedOptions[0]!.textContent).toBe('Herb')
  // making a tag saves nothing of the label
  expect(sent).toEqual([])
  await user.click(save())
  await waitFor(() => expect(sent[0]?.options.map((o) => o.tag_id)).toEqual([null, 9]))
})

// --- refusals ------------------------------------------------------------------------

test('what is missing is said on its field, and the first gets the focus; nothing is sent', async () => {
  const { user, sent } = await mountLabel(null)
  await user.click(button('Pick one'))
  await user.click(save())
  expect(problem(box('Name'))).toBe('Enter a name.')
  expect(problem(box('Question'))).toBe('Write the question.')
  expect(problem(box('Name of option 2'))).toBe('Write the option’s name.')
  expect(document.activeElement).toBe(box('Name'))
  await user.type(box('Name'), 'K')
  expect(box('Name').getAttribute('aria-invalid')).toBeNull()
  expect(sent).toEqual([])
})

test('a problem stays with its option when that is moved, and goes with it', async () => {
  const { user } = await mountLabel(kindOfFood)
  await retype(user, 'Name of option 3', 'Base ingredient')
  await user.click(save())
  expect(problem(box('Name of option 3'))).toBe('Another option has this name.')
  await user.click(screen.getAllByRole('button', { name: 'Move Base ingredient up' })[1]!)
  expect(problem(box('Name of option 2'))).toBe('Another option has this name.')
  expect(box('Name of option 3').getAttribute('aria-invalid')).toBeNull()
  await user.click(screen.getAllByRole('button', { name: 'Remove Base ingredient' })[1]!)
  expect(screen.queryByText('Another option has this name.')).toBeNull()
})

test.each([
  [['name'], 409, 'name_in_use', 'Name', 'A label with this name already exists.'],
  [['options', 1, 'id'], 422, 'unknown_option', 'Name of option 2', /^This one was removed somewhere else/],
  [['options', 1, 'name'], 422, 'duplicate', 'Name of option 2', 'Another option has this name.'],
])('the server’s refusal of %j lands on its field', async (loc, status, type, field, message) => {
  const { user } = await mountLabel(kindOfFood, { 'PUT /api/labels/1': { status, body: refusal(loc, type) } })
  await retype(user, 'Question', 'Else?')
  await user.click(save())
  await waitFor(() => expect(problem(box(field))).toMatch(message))
  await waitFor(() => expect(document.activeElement).toBe(box(field)))
  expect(box('Question').value).toBe('Else?')
})

test('a tag that is gone is said on its choice; a kind that differs on the kind', async () => {
  const tagged = { ...kindOfFood, add_tag: true }
  const { user } = await mountLabel(tagged, {
    'PUT /api/labels/1': { status: 422, body: { detail: [...refusal(['options', 0, 'tag_id'], 'unknown_tag').detail, ...refusal(['kind'], 'kind_fixed').detail] } },
  })
  await user.click(save())
  expect(problem(await screen.findByRole('combobox', { name: 'Tag for Base ingredient' }))).toBe('This tag no longer exists. Choose another.')
  expect(screen.getAllByRole('alert').map((a) => a.textContent)).toContain('The type of a saved label can’t be changed. For another type, make a new label.')
})

test('a label deleted elsewhere, or no connection, is said by Save, and the edits stay', async () => {
  let status = 404
  const { user } = await mountLabel(kindOfFood, { 'PUT /api/labels/1': () => ({ status, body: { detail: 'No such label' } }) })
  await retype(user, 'Name', 'Kind')
  await user.click(save())
  expect((await screen.findByRole('alert')).textContent).toBe('This label no longer exists. It was deleted somewhere else.')
  status = 500
  await user.click(save())
  await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Could not save. Try again.'))
  expect(box('Name').value).toBe('Kind')
})

// --- while a save is on its way ------------------------------------------------------

test('a new label can’t be edited while it is saved, and can again after a refusal', async () => {
  const post = held()
  const { user } = await mountLabel(null, { 'POST /api/labels': post.reply })
  await user.type(box('Name'), 'Spice')
  await user.type(box('Question'), 'Is it?')
  await user.click(save())
  await user.type(box('Name'), 's')
  await user.click(button('Score'))
  expect(box('Name').value).toBe('Spice')
  expect(button('Yes or no').getAttribute('aria-pressed')).toBe('true')
  await post.release({ status: 409, body: refusal(['name'], 'name_in_use') })
  expect(problem(box('Name'))).toBe('A label with this name already exists.')
  await user.type(box('Name'), 's')
  expect(box('Name').value).toBe('Spices')
})

test('a new label that is saved after its page was left opens nothing', async () => {
  const post = held()
  const { user, router } = await mountLabel(null, { 'POST /api/labels': post.reply })
  await user.type(box('Name'), 'Spice')
  await user.type(box('Question'), 'Is it?')
  await user.click(save())
  await act(() => router.navigate('/settings/labels'))
  await screen.findByText('No labels yet.', {}, { timeout: 5000 })
  await post.release({ status: 201, body: spice })
  expect(await screen.findByText('Spice saved.')).toBeDefined()
  expect(router.state.location.pathname).toBe('/settings/labels')
})

test('what is typed while a label is saved stays, as unsaved', async () => {
  const put = held()
  const { user, router } = await mountLabel(kindOfFood, { 'PUT /api/labels/1': put.reply })
  await retype(user, 'Name', 'Kind')
  await user.click(save())
  await user.type(box('Name'), ' of it')
  await put.release({ body: { ...kindOfFood, name: 'Kind' } })
  await screen.findByText('Kind saved.')
  expect(box('Name').value).toBe('Kind of it')
  await act(() => router.navigate('/settings/labels'))
  expect(await screen.findByText('Left without saving; the label is as it was.')).toBeDefined()
})

test('a refusal of an option that was removed meanwhile is said by Save', async () => {
  const put = held()
  const { user } = await mountLabel(kindOfFood, { 'PUT /api/labels/1': put.reply })
  await user.click(save())
  await user.click(button('Remove Complete dish'))
  await put.release({ status: 422, body: refusal(['options', 1, 'id'], 'unknown_option') })
  expect((await screen.findByRole('alert')).textContent).toBe('Could not save. Try again.')
})

// --- what a save would lose -----------------------------------------------------------

test('each question of a 409 is shown with its counts; No changes nothing, Yes sends confirm', async () => {
  const sent: unknown[] = []
  const { user } = await mountLabel(kindOfFood, {
    'PUT /api/labels/1': (body) => {
      sent.push(body)
      if ((body as { confirm?: boolean }).confirm) return { body: stored(kindOfFood, body as LabelFields) }
      return {
        status: 409,
        body: {
          questions: [
            { type: 'drops_corrections', option_id: 12, name: 'Complete dish', corrections: 2 },
            { type: 'drops_corrections', option_id: 13, name: 'Neither', corrections: 1 },
          ],
        },
      }
    },
  })
  await user.click(button('Add an option'))
  await user.keyboard('Other')
  await user.click(button('Remove Complete dish'))
  await user.click(button('Remove Neither'))
  await user.click(save())
  let question = await screen.findByRole('alertdialog')
  expect(question.textContent).toContain('You corrected 2 foods to “Complete dish”. Removing it deletes those corrections.')
  expect(question.textContent).toContain('You corrected 1 food to “Neither”. Removing it deletes that correction.')
  // 3 in all, as many as the label shows
  expect(question.textContent).not.toContain('no longer in the data source')
  await user.click(within(question).getByRole('button', { name: 'Don’t save' }))
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
  expect(sent).toHaveLength(1)
  expect(optionNames()).toEqual(['Base ingredient', 'Other'])
  await user.click(save())
  question = await screen.findByRole('alertdialog')
  await user.click(within(question).getByRole('button', { name: 'Save and delete' }))
  await screen.findByText('Kind of food saved.')
  expect(sent).toHaveLength(3)
  expect(sent[2]).toEqual({ ...(sent[1] as object), confirm: true })
})

test('another scale asks about all the answers, and says when foods no longer listed are counted', async () => {
  const { user } = await mountLabel(sweetness, {
    'PUT /api/labels/3': { status: 409, body: { questions: [{ type: 'clears_answers', answers: 2600, corrections: 0 }] } },
  })
  await user.click(button('Move a little up'))
  await user.click(save())
  const question = await screen.findByRole('alertdialog')
  expect(question.textContent).toMatch(/Saving deletes 2\s600 answers from Jev and no corrections of yours\./)
  // also true when it is the page's counts that are old
  expect(question.textContent).toContain('Foods that are no longer in the data source are counted too, and so is what has changed since you opened this page.')
})

// --- corrections -----------------------------------------------------------------------

test.each([
  ['the question', 'Question', 'Is it food?'],
  ['an option’s name', 'Name of option 2', 'Dish'],
  ['an option’s meaning', 'What Complete dish means', 'a meal'],
])('saving a change of %s says that the corrections stay, with a link to them', async (_, field, text) => {
  const { user } = await mountLabel(kindOfFood)
  await retype(user, field, text)
  await user.click(save())
  const notice = await screen.findByText(/3 corrections stay as they are/)
  expect(within(notice).getByRole('link', { name: 'See your corrections' }).getAttribute('href')).toBe('/settings/labels/1/corrections')
  expect(notice.closest('[role="status"]')).not.toBeNull()
  await user.click(button('Hide this'))
  expect(screen.queryByText(/stay as they are/)).toBeNull()
  expect(document.activeElement).toBe(save())
})

test('a change of the name only, or without corrections, says nothing of them', async () => {
  const { user } = await mountLabel(kindOfFood)
  await retype(user, 'Name', 'Kind')
  await user.click(save())
  await screen.findByText('Kind saved.')
  expect(screen.queryByText(/stay as they are/)).toBeNull()
})

test('the label says how many foods are answered, outdated and corrected', async () => {
  await mountLabel({ ...kindOfFood, outdated: 10 })
  const answers = screen.getByRole('region', { name: 'Answers' })
  expect(answers.textContent).toMatch(/2\s592 of 2\s606 answered/)
  expect(answers.textContent).toContain('10 answers are outdated')
  expect(within(answers).getByRole('link', { name: '3 corrected by you' }).getAttribute('href')).toBe('/settings/labels/1/corrections')
})

// --- leaving and deleting ---------------------------------------------------------------

test('deleting asks, says that tags on ingredients stay, and goes back to the list', async () => {
  let status = 500
  const { user, router, calls } = await mountLabel(kindOfFood, { 'DELETE /api/labels/1': () => status })
  await user.click(button('Delete this label'))
  let question = await screen.findByRole('alertdialog', { name: 'Delete Kind of food?' })
  expect(question.textContent).toContain('3 corrections of yours are deleted too. Tags already on your ingredients stay.')
  await user.click(within(question).getByRole('button', { name: 'Cancel' }))
  expect(calls.some((call) => call.startsWith('DELETE'))).toBe(false)
  await user.click(button('Delete this label'))
  question = await screen.findByRole('alertdialog')
  await user.click(within(question).getByRole('button', { name: 'Delete' }))
  expect((await screen.findByRole('alert')).textContent).toBe('Could not delete. Try again.')
  status = 204
  await retype(user, 'Name', 'Edited')
  await user.click(button('Delete this label'))
  question = await screen.findByRole('alertdialog')
  await user.click(within(question).getByRole('button', { name: 'Delete' }))
  await waitFor(() => expect(router.state.location.pathname).toBe('/settings/labels'))
  expect(await screen.findByText('Kind of food deleted.')).toBeDefined()
})

test('leaving with unsaved edits throws them away and says so, as a recipe does', async () => {
  const { user, router, sent } = await mountLabel(kindOfFood)
  await retype(user, 'Name', 'Half done')
  await act(() => router.navigate('/settings/labels'))
  expect(await screen.findByText('Left without saving; the label is as it was.')).toBeDefined()
  expect(sent).toEqual([])
})

test('leaving without edits, or after a save, says nothing', async () => {
  const { user, router } = await mountLabel(kindOfFood)
  await retype(user, 'Name', 'Kind')
  await user.click(save())
  await screen.findByText('Kind saved.')
  await act(() => router.navigate('/settings/labels'))
  await screen.findByRole('heading', { level: 1, name: 'Labels' }, { timeout: 5000 })
  expect(screen.queryByText(/Left without saving/)).toBeNull()
})

// --- the corrections page -----------------------------------------------------------------

async function mountCorrections(server: FakeServer = {}) {
  const sent: unknown[] = []
  const calls = fakeServer({
    'GET /api/session': 204,
    'GET /api/labels/1': { body: kindOfFood },
    'GET /api/labels/1/corrections': {
      body: [
        { food_id: 101, food_name: 'Köttfärslimpa', option_id: 11, option_name: 'Base ingredient' },
        { food_id: 102, food_name: 'Våffelmix', option_id: 13, option_name: 'Neither' },
      ],
    },
    'PUT /api/labels/1/corrections/101': (body) => {
      sent.push(body)
      return 204
    },
    'DELETE /api/labels/1/corrections/101': 204,
    ...server,
  })
  const app = await mountApp('/settings/labels/1/corrections')
  await screen.findByRole('heading', { level: 1, name: 'Your corrections' }, { timeout: 5000 })
  return { ...app, calls, sent }
}
const answer = (food: string) => screen.getByRole<HTMLSelectElement>('combobox', { name: `Your answer for ${food}` })

test('a correction can be changed to another answer', async () => {
  const { user, sent } = await mountCorrections()
  expect(screen.getByRole('link', { name: 'Back to Kind of food' }).getAttribute('href')).toBe('/settings/labels/1')
  expect(answer('Köttfärslimpa').selectedOptions[0]!.textContent).toBe('Base ingredient')
  expect([...answer('Köttfärslimpa').options].map((o) => o.textContent)).toEqual(['Base ingredient', 'Complete dish', 'Neither'])
  await user.selectOptions(answer('Köttfärslimpa'), 'Complete dish')
  await waitFor(() => expect(sent).toEqual([{ option_id: 12 }]))
  await waitFor(() => expect(answer('Köttfärslimpa').selectedOptions[0]!.textContent).toBe('Complete dish'))
})

test('while a correction is saved its choice keeps the focus and takes no other', async () => {
  const put = held()
  const { user, calls } = await mountCorrections({ 'PUT /api/labels/1/corrections/101': put.reply })
  const choice = answer('Köttfärslimpa')
  choice.focus()
  await user.selectOptions(choice, 'Complete dish')
  expect([choice.disabled, choice.getAttribute('aria-disabled')]).toEqual([false, 'true'])
  expect(document.activeElement).toBe(choice)
  await user.selectOptions(choice, 'Neither')
  await put.release(204)
  await waitFor(() => expect(choice.getAttribute('aria-disabled')).toBeNull())
  expect(choice.selectedOptions[0]!.textContent).toBe('Complete dish')
  expect(calls.filter((call) => call.startsWith('PUT'))).toHaveLength(1)
})

test('a label deleted somewhere else is said on the row', async () => {
  const { user } = await mountCorrections({ 'PUT /api/labels/1/corrections/101': 404, 'DELETE /api/labels/1/corrections/102': 404 })
  const gone = 'This label no longer exists. It was deleted somewhere else.'
  await user.selectOptions(answer('Köttfärslimpa'), 'Complete dish')
  await waitFor(() => expect(problem(answer('Köttfärslimpa'))).toBe(gone))
  await user.click(button('Undo the correction of Våffelmix'))
  await waitFor(() => expect(problem(answer('Våffelmix'))).toBe(gone))
})

test('a correction can be undone, and the last one leaves an empty list', async () => {
  const { user, calls } = await mountCorrections({ 'DELETE /api/labels/1/corrections/102': 204 })
  await user.click(button('Undo the correction of Köttfärslimpa'))
  expect(await screen.findByText('Köttfärslimpa: Jev’s answer counts again.')).toBeDefined()
  expect(screen.queryByRole('combobox', { name: 'Your answer for Köttfärslimpa' })).toBeNull()
  expect(document.activeElement).toBe(button('Undo the correction of Våffelmix'))
  expect(calls).toContain('DELETE /api/labels/1/corrections/101')
  await user.click(button('Undo the correction of Våffelmix'))
  expect(await screen.findByText('You have corrected no answers of this label.')).toBeDefined()
  expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }))
})

test('a refused change or undo is said on its row, which stays as it was', async () => {
  const { user } = await mountCorrections({ 'PUT /api/labels/1/corrections/101': 500, 'DELETE /api/labels/1/corrections/102': 500 })
  await user.selectOptions(answer('Köttfärslimpa'), 'Complete dish')
  await waitFor(() => expect(problem(answer('Köttfärslimpa'))).toBe('Could not save. Try again.'))
  expect(answer('Köttfärslimpa').selectedOptions[0]!.textContent).toBe('Base ingredient')
  await user.click(button('Undo the correction of Våffelmix'))
  await waitFor(() => expect(problem(answer('Våffelmix'))).toBe('Could not undo it. Try again.'))
})

test('an answer that was removed meanwhile reloads the answers there are', async () => {
  let loads = 0
  const { user } = await mountCorrections({
    'GET /api/labels/1': () => ({ body: loads++ ? { ...kindOfFood, options: kindOfFood.options.filter((o) => o.id !== 12) } : kindOfFood }),
    'PUT /api/labels/1/corrections/101': { status: 422, body: refusal(['option_id'], 'unknown_option') },
  })
  await user.selectOptions(answer('Köttfärslimpa'), 'Complete dish')
  await waitFor(() => expect(problem(answer('Köttfärslimpa'))).toMatch(/^That answer no longer exists/))
  await waitFor(() => expect([...answer('Köttfärslimpa').options].map((o) => o.textContent)).toEqual(['Base ingredient', 'Neither']))
})
