import { act, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import type { Label, LabelTried } from '../../../api/types'
import { label } from '../../../test-data'
import { fakeServer, mountApp, type FakeReply, type FakeServer } from '../../test-app'

// Running a label and trying it, as the user meets them.

afterEach(() => {
  vi.unstubAllGlobals()
})

const RUN = 'POST /api/labels/1/run'
const TRY = 'POST /api/labels/try'
const kind = label({ id: 1, name: 'Kind of food', food_count: 2606, answered: 2506, due: 100, corrected: 3 })
const spice = label({ id: 2, name: 'Spice', kind: 'yes_no', food_count: 2606, answered: 0, due: 2606, options: [
  { id: 21, name: 'No', description: null, tag_id: null },
  { id: 22, name: 'Yes', description: null, tag_id: null },
] })
const sweetness = label({ id: 3, name: 'Sweetness', kind: 'score', options: ['not sweet', 'a little', 'very sweet'].map((name, i) => ({ id: 31 + i, name, description: null, tag_id: null })) })
const labels = [kind, spice, sweetness]
const health = (jev: boolean) => ({ body: { database: true, ai_configured: true, store_configured: true, jev_configured: jev, jev_fake: false } })
const ran = (fields: object): FakeReply => ({ body: { done: 0, failed: [], remaining: 0, stopped: null, before: null, ...fields } })

const settle = () => act(async () => {
  await new Promise((resolve) => setTimeout(resolve, 0))
})

/** The app at a label's page; runs and trials wait until `answer` is called.
 * `now` are the labels as the server has them. */
async function open(path: string, server: FakeServer = {}, jev = true) {
  const now = new Map(labels.map((one) => [one.id, one]))
  const asked: { body: unknown; release: (reply: FakeReply) => void; lose: (error: Error) => void }[] = []
  let answered = 0
  const held = (body: unknown) => new Promise<FakeReply>((release, lose) => asked.push({ body, release, lose }))
  const calls = fakeServer({
    'GET /api/session': 204,
    'GET /api/health': health(jev),
    'GET /api/tags': { body: [] },
    'GET /api/labels': () => ({ body: [...now.values()] }),
    ...Object.fromEntries(labels.map(({ id }) => [`GET /api/labels/${id}`, () => ({ body: now.get(id) })])),
    [RUN]: held,
    'POST /api/labels/2/run': held,
    [TRY]: held,
    ...server,
  })
  const app = await mountApp(path)
  await screen.findByRole('button', { name: 'Save' }, { timeout: 5000 })
  await waitFor(() => expect(calls).toContain('GET /api/health'))
  await settle()
  async function answer(reply: FakeReply | 'lost', then?: Partial<Label>) {
    await waitFor(() => expect(asked.length).toBeGreaterThan(answered))
    if (then) now.set(1, { ...now.get(1)!, ...then })
    const call = asked[answered++]!
    if (reply === 'lost') call.lose(new TypeError('offline'))
    else call.release(reply)
    await settle()
    await settle()
  }
  const go = async (to: string) => {
    await act(() => app.router.navigate(to))
    await settle()
  }
  return { ...app, calls, asked, answer, go, now }
}

const place = () => screen.getByRole('group', { name: 'Run the label' })
const runButton = (name: RegExp | string = /^Run on/) => within(place()).getByRole<HTMLButtonElement>('button', { name })
const count = () => place().querySelector('.run-count')?.textContent
const said = () => within(place()).getByRole('status').textContent
const described = (element: HTMLElement) => document.getElementById(element.getAttribute('aria-describedby')!)!.textContent
const tryButton = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Try on 20 foods' })
const text = (element: Element) => element.textContent!.replace(/\s+/g, ' ')

// --- the run -----------------------------------------------------------------------

test('a run shows its progress, and at the end what it came to and the new counts', async () => {
  const page = await open('/settings/labels/1')
  expect(described(runButton())).toBe('100 foods are not answered yet.')
  await page.user.click(runButton('Run on 100 foods'))
  expect(count()).toBe('Asking Jev…')
  expect(document.activeElement).toBe(place())
  await page.user.type(screen.getByRole('textbox', { name: 'Name' }), '!')
  await page.answer(ran({ done: 38, failed: [7, 8], remaining: 60 }), { answered: 2544, due: 62 })
  expect(count()).toBe('40 of 100 foods')
  expect(within(place()).getByRole('progressbar').getAttribute('aria-valuenow')).toBe('40')
  expect(screen.getByText(/2\s544 of 2\s606 answered/)).toBeDefined()
  await page.answer(ran({ done: 60 }), { answered: 2604, due: 2 })
  expect(said()).toBe('98 foods answered. 2 foods were skipped, as Jev’s answers about them didn’t fit the question.')
  expect(place().querySelector('[data-problem]')).toBeNull()
  expect(page.asked.map((a) => a.body)).toEqual([{ again: false, before: null, skip: [] }, { again: false, before: null, skip: [7, 8] }])
  expect(screen.getByText(/2\s604 of 2\s606 answered/)).toBeDefined()
  // what was typed meanwhile is left alone
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Name' }).value).toBe('Kind of food!')
})

test('the progress is announced at most every quarter', async () => {
  const page = await open('/settings/labels/1')
  await page.user.click(runButton())
  expect(said()).toBe('Asking Jev…')
  const heard: (string | null)[] = []
  for (const done of [10, 10, 10, 10, 40]) {
    const so = heard.length ? 100 - 10 * (heard.length + 1) : 90
    await page.answer(ran({ done, remaining: done === 40 ? 20 : so }))
    heard.push(said())
  }
  expect(heard).toEqual(['10 of 100 foods', '10 of 100 foods', '30 of 100 foods', '30 of 100 foods', '80 of 100 foods'])
})

test('Stop ends it after the call on its way', async () => {
  const page = await open('/settings/labels/1')
  await page.user.click(runButton())
  await page.user.click(runButton('Stop'))
  expect(runButton('Stopping…').getAttribute('aria-disabled')).toBe('true')
  await page.answer(ran({ done: 40, remaining: 60 }), { answered: 2546, due: 60 })
  expect(said()).toBe('Stopped. 40 foods answered. 60 foods remain.')
  expect(runButton('Run on 60 foods').disabled).toBe(false)
  expect(page.asked).toHaveLength(1)
})

test('it goes on when the page is left, and is there on return; the list has the new numbers', async () => {
  const page = await open('/settings/labels/1')
  await page.user.click(runButton())
  await page.go('/settings/labels')
  await screen.findByRole('link', { name: /^Kind of food/ }, { timeout: 5000 })
  await page.answer(ran({ done: 40, remaining: 60 }), { answered: 2546, due: 60 })
  await waitFor(() => expect(text(screen.getByRole('link', { name: /^Kind of food/ }))).toContain('2 546 of 2 606 answered'))
  await page.go('/settings/labels/1')
  expect(await screen.findByText('40 of 100 foods', { selector: '.run-count' })).toBeDefined()
  await page.answer(ran({ done: 60 }), { answered: 2606, due: 0 })
  expect(said()).toBe('100 foods answered.')
  expect(described(runButton('Run all again'))).toBe('Every food is answered.')
  expect(within(place()).queryByRole('button', { name: /^Run on/ })).toBeNull()
})

test('another label’s page says which one is running, and can’t run meanwhile', async () => {
  const page = await open('/settings/labels/1')
  await page.user.click(runButton())
  await page.go('/settings/labels/2')
  expect((await screen.findByRole('link', { name: 'Kind of food' })).getAttribute('href')).toBe('/settings/labels/1')
  expect(runButton().disabled).toBe(true)
  expect(described(runButton())).toBe('One label is run at a time. Now running: Kind of food')
  expect(count()).toBeUndefined()
  await page.answer(ran({ done: 100 }))
  expect(runButton().disabled).toBe(false)
  expect(said()).toBe('')
})

test.each<[string, FakeReply, RegExp, boolean]>([
  ['the daily limit', ran({ stopped: 'daily_limit', remaining: 60 }), /today’s Jev calls are used up\. .*60 foods remain\.$/, true],
  ['the key refused', ran({ stopped: 'key_refused', remaining: 60 }), /Jev refused the server’s key\. .*60 foods remain\.$/, true],
  ['unreachable', ran({ stopped: 'unreachable', remaining: 60 }), /Jev can’t be reached or asks the app to wait\. .*60 foods remain\.$/, true],
  ['the question refused', ran({ stopped: 'question_refused', remaining: 60 }), /Jev refused the label’s wording\. .*60 foods remain\.$/, true],
  ['answers that don’t fit', ran({ stopped: 'bad_answers', failed: [1, 2, 3, 4, 5], remaining: 55 }), /It may be that only foods Jev can’t answer for are left.* 5 foods were skipped.*55 foods remain\.$/, true],
  ['another tab', { status: 409, body: { detail: [{ loc: ['label'], type: 'already_running', msg: 'x' }] } }, /already being run, maybe in another tab\. .*60 foods remain\.$/, false],
  ['deleted', 404, /^This label no longer exists\. It was deleted somewhere else\.$/, true],
  ['the server failed', 500, /something went wrong on the server\. .*60 foods remain\.$/, true],
])('each end says why, and how many foods remain: %s', async (_, reply, words, problem) => {
  const page = await open('/settings/labels/1')
  await page.user.click(runButton())
  await page.answer(ran({ done: 40, remaining: 60 }), { answered: 2546, due: 60 })
  await page.answer(reply)
  expect(said()).toMatch(words)
  if (reply !== 404) expect(said()).toContain('40 foods answered.')
  expect(place().querySelector('[data-problem]') !== null).toBe(problem)
})

test('a run stopped before any answer says how many are due', async () => {
  const page = await open('/settings/labels/1')
  await page.user.click(runButton())
  await page.answer(500)
  expect(said()).toBe('The run stopped, as something went wrong on the server. Try again. 100 foods remain.')
})

test('each end says why: the connection lost', async () => {
  const page = await open('/settings/labels/1')
  await page.user.click(runButton())
  await page.answer(ran({ done: 40, remaining: 60 }), { answered: 2546, due: 60 })
  await page.answer('lost')
  expect(said()).toBe('The run stopped, as the connection was lost. The last answers may still turn up in a while. 40 foods answered. 60 foods remain.')
  expect(place().querySelector('[data-problem]')).not.toBeNull()
})

test('each end says why: logged out, seen after logging in again', async () => {
  const page = await open('/settings/labels/1')
  await page.user.click(runButton())
  await page.answer(ran({ done: 40, remaining: 60 }), { answered: 2546, due: 60 })
  await page.answer(401)
  await waitFor(() => expect(page.router.state.location.pathname).toBe('/login'))
  await page.go('/settings/labels/1')
  await screen.findByRole('button', { name: 'Save' }, { timeout: 5000 })
  expect(said()).toBe('The run stopped, as you were logged out. 40 foods answered. 60 foods remain.')
})

test('what remains follows an edit after the run', async () => {
  const reworded = { ...kind, question: 'What is it?', answered: 0, outdated: 2606, due: 2606 }
  const page = await open('/settings/labels/1', { 'PUT /api/labels/1': { body: reworded } })
  await page.user.click(runButton())
  await page.answer(ran({ done: 39, failed: [7], remaining: 60, stopped: 'question_refused' }), { answered: 2545, due: 61 })
  expect(said()).toMatch(/39 foods answered\. 1 food was skipped.* 60 foods remain\.$/)
  page.now.set(1, reworded)
  const question = screen.getByRole('textbox', { name: 'Question' })
  await page.user.clear(question)
  await page.user.type(question, 'What is it?')
  await page.user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(text(runButton())).toBe('Run on 2 606 foods'))
  await settle()
  expect(text(within(place()).getByRole('status'))).toMatch(/ 2 605 foods remain\.$/)
})

test('a label reworded during its run never counts more foods than there are', async () => {
  const page = await open('/settings/labels/2')
  await page.user.click(runButton())
  const counted = () => text(place().querySelector('.run-count')!)
  await page.answer(ran({ done: 40, remaining: 2566 }))
  expect(counted()).toBe('40 of 2 606 foods')
  // reworded during this call: every food is due again
  await page.answer(ran({ done: 40, remaining: 2606 }))
  expect(counted()).toBe('0 of 2 606 foods')
  await page.answer(ran({ done: 40, remaining: 2566 }))
  expect(counted()).toBe('40 of 2 606 foods')
  await page.answer(ran({ done: 2566 }))
  expect(text(within(place()).getByRole('status'))).toBe('2 606 foods answered.')
})

test.each<[string, FakeReply | 'lost', string]>([
  ['the server failed', 500, 'The run stopped, as something went wrong on the server. Try again. No food was asked about again.'],
  ['lost, when that isn’t known', 'lost', 'The run stopped, as the connection was lost. The last answers may still turn up in a while.'],
])('Run all again that ends at its first call: %s', async (_, reply, words) => {
  const page = await open('/settings/labels/1')
  await page.user.click(runButton('Run all again'))
  await page.user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Run all again' }))
  await page.answer(reply)
  expect(said()).toBe(words)
})

test('with unsaved edits Run is off and says to save first', async () => {
  const page = await open('/settings/labels/1')
  await page.user.type(screen.getByRole('textbox', { name: 'Name' }), '!')
  for (const button of [runButton(), runButton('Run all again')]) {
    expect(button.disabled).toBe(true)
    expect(described(button)).toMatch(/^Save your changes first/)
  }
  expect(tryButton().disabled).toBe(false)
})

test('without a key Run and Try are off, with the reason', async () => {
  await open('/settings/labels/1', {}, false)
  for (const button of [runButton(), runButton('Run all again'), tryButton()]) {
    expect(button.disabled).toBe(true)
    expect(described(button)).toMatch(/^Jev is turned off, as the server has no key for it\./)
  }
})

test('Run all again asks first, naming the number of foods', async () => {
  const page = await open('/settings/labels/1')
  await page.user.click(runButton('Run all again'))
  let question = await screen.findByRole('alertdialog', { name: 'Run all again' })
  expect(question.textContent).toMatch(/all 2\s606 foods anew.*Your corrections stay\./)
  await page.user.click(within(question).getByRole('button', { name: 'Cancel' }))
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
  expect(page.asked).toHaveLength(0)
  await page.user.click(runButton('Run all again'))
  question = await screen.findByRole('alertdialog')
  await page.user.click(within(question).getByRole('button', { name: 'Run all again' }))
  const before = '2026-12-30T10:00:00.123456Z'
  await page.answer(ran({ done: 40, remaining: 2566, before }))
  expect(document.activeElement).toBe(place())
  await page.answer(ran({ done: 3, remaining: 2563, before, stopped: 'unreachable' }))
  expect(page.asked.map((a) => a.body)).toEqual([{ again: true, before: null, skip: [] }, { again: true, before, skip: [] }])
  expect(text(within(place()).getByRole('status'))).toContain('43 foods answered. 2 563 foods were not asked about again, and keep what they had.')
})

test('a label never run offers no Run all again', async () => {
  await open('/settings/labels/2')
  expect(text(runButton())).toBe('Run on 2 606 foods')
  expect(within(place()).queryByRole('button', { name: 'Run all again' })).toBeNull()
})

// --- the trial ------------------------------------------------------------------------

const tried = (fields: Partial<LabelTried>): FakeReply => ({ body: { foods: [], failed: 0, stopped: null, ...fields } })
const foods = () => within(screen.getByRole('list', { name: 'Try it' })).getAllByRole('listitem').filter((li) => li.matches('.labels-tried-food')).map(text)

test('Try sends the form as it stands, unsaved and without a name, and shows every number', async () => {
  const page = await open('/settings/labels/new')
  await page.user.type(screen.getByRole('textbox', { name: 'Question' }), 'What is it?')
  await page.user.click(screen.getByRole('button', { name: 'Pick one' }))
  await page.user.type(screen.getByRole('textbox', { name: 'Name of option 1' }), 'Base')
  await page.user.type(screen.getByRole('textbox', { name: 'Name of option 2' }), 'Dish')
  await page.user.type(screen.getByRole('textbox', { name: /^Only foods whose name contains/ }), ' paj {Enter}')
  expect(screen.getByRole('button', { name: 'Asking Jev…' }).getAttribute('aria-disabled')).toBe('true')
  await page.answer(tried({
    foods: [
      { name: 'Pajdeg', groups: ['Bröd', 'Deg'], probabilities: [0.796, 0.204], score: null, confidence: 0.745 },
      { name: 'Köttfärspaj', groups: [], probabilities: [0.145, 0.855], score: null, confidence: 0.8 },
    ],
    failed: 1,
  }))
  expect(page.asked[0]!.body).toEqual({
    word: 'paj',
    label: { kind: 'choice', question: 'What is it?', add_tag: false, tag_cutoff: 80, options: [
      { id: null, name: 'Base', description: null, tag_id: null }, { id: null, name: 'Dish', description: null, tag_id: null },
    ] },
  })
  expect(foods()).toEqual(['PajdegBröd, Deg80 % BaseDish 20 %Confidence 75 %', 'Köttfärspaj86 % DishBase 15 %Confidence 80 %'])
  expect(screen.getByText('Jev’s answers for 2 foods: 1 food was skipped, as Jev’s answer about it didn’t fit the question.')).toBeDefined()
  expect(page.calls.filter((call) => call.startsWith('POST'))).toEqual([TRY])
})

test('a yes or no shows how likely yes is, also when it is unlikely', async () => {
  const page = await open('/settings/labels/2')
  await page.user.click(tryButton())
  await page.answer(tried({ foods: [{ name: 'Ris', groups: [], probabilities: [0.9, 0.1], score: null, confidence: null }] }))
  expect(foods()).toEqual(['Ris10 % Yes'])
})

test('a score shows its number, each level’s probability and the confidence', async () => {
  const page = await open('/settings/labels/3')
  await page.user.click(tryButton())
  await page.answer(tried({ foods: [{ name: 'Honung', groups: [], probabilities: [0.05, 0.05, 0.9], score: 1.85, confidence: 0.9 }] }))
  expect(foods()).toEqual(['Honung1.9 from 0 to 2level 005 %level 115 %level 2290 %Confidence 90 %'])
})

test('Try marks what is missing in the form, but not its name, and sends nothing', async () => {
  const page = await open('/settings/labels/new')
  await page.user.click(tryButton())
  const question = screen.getByRole('textbox', { name: 'Question' })
  expect(question.getAttribute('aria-invalid')).toBe('true')
  expect(document.activeElement).toBe(question)
  expect(screen.getByRole('textbox', { name: 'Name' }).getAttribute('aria-invalid')).toBeNull()
  expect(page.asked).toHaveLength(0)
})

test('answers to another wording than the form’s are marked, but not for its name, tags or cutoff', async () => {
  const page = await open('/settings/labels/1')
  const note = () => screen.queryByText(/^The label has been changed since these answers/)
  const answers = tried({ foods: [{ name: 'Ris', groups: [], probabilities: [0.8, 0.1, 0.1], score: null, confidence: 0.8 }] })
  const meaning = () => screen.getByRole('textbox', { name: 'What Neither means' })
  await page.user.click(tryButton())
  await page.answer(answers)
  await page.user.type(screen.getByRole('textbox', { name: 'Name' }), '!')
  await page.user.click(screen.getByRole('checkbox', { name: 'Also add as a tag' }))
  await page.user.type(screen.getByRole('textbox', { name: 'When Jev is at least this sure' }), '{Backspace}')
  expect(note()).toBeNull()
  await page.user.type(meaning(), 'x')
  expect(note()).not.toBeNull()
  await page.user.type(meaning(), '{Backspace}')
  expect(note()).toBeNull()
  // edited while Jev is asked
  await page.user.click(tryButton())
  await page.user.type(meaning(), 'x')
  expect(note()).toBeNull()
  await page.answer(answers)
  expect(note()).not.toBeNull()
})

test('when no food matches the word it says so', async () => {
  const page = await open('/settings/labels/1')
  await page.user.type(screen.getByRole('textbox', { name: /^Only foods/ }), 'xyz')
  await page.user.click(tryButton())
  await page.answer(tried({}))
  expect(screen.getByText('No food’s name contains “xyz”.')).toBeDefined()
})

test.each([
  ['daily_limit', /^Today’s Jev calls are used up/],
  ['unreachable', /^Jev can’t be reached or is too slow now/],
] as const)('foods that were answered are shown with the reason the others weren’t: %s', async (stopped, reason) => {
  const page = await open('/settings/labels/2')
  await page.user.click(tryButton())
  await page.answer(tried({ stopped, foods: [{ name: 'Ris', groups: [], probabilities: [0.9, 0.1], score: null, confidence: null }] }))
  expect(screen.getByText(reason).textContent).toMatch(/Jev’s answer for 1 food:$/)
  expect(foods()).toHaveLength(1)
})

test('a trial that fails can be tried again', async () => {
  const page = await open('/settings/labels/2')
  await page.user.click(tryButton())
  await page.answer(500)
  expect(screen.getByRole('alert').textContent).toBe('Could not try the label. Try again.')
  await page.user.click(tryButton())
  expect(screen.queryByRole('alert')).toBeNull()
  await page.answer(tried({ stopped: 'key_refused' }))
  expect(screen.getByText('Jev refused the server’s key.')).toBeDefined()
})
