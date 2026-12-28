import { afterEach, beforeEach, expect, onTestFinished, test, vi } from 'vitest'
import { fakeServer, type FakeReply } from '../../test-server'
import { setUnauthorizedHandler } from '../../api/client'
import * as runs from './productRun'
import { ingredientsList } from './sharedLists'

// A run of small calls: until nothing remains, or until something ends it.

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  runs.reset()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const FIND = 'POST /api/products/find'
const HEALTH = 'GET /api/health'
const on = { body: { database: true, ai_configured: true, store_configured: true } }
const found = (fields: object): FakeReply => ({ body: { done: 0, with_suggestions: 0, failed: [], remaining: 0, stopped: null, ...fields } })
const refusal = (status: number, type: string): FakeReply => ({ status, body: { detail: [{ loc: ['store'], type, msg: 'x' }] } })
const BUSY = refusal(409, 'already_running')

/** A server that gives these answers to Find products, one after another. */
function answering(...replies: (FakeReply | Promise<FakeReply> | (() => Promise<FakeReply>))[]) {
  const bodies: { ingredient_ids: number[] | null; skip: number[] }[] = []
  fakeServer({
    [HEALTH]: on,
    [FIND]: (body) => {
      bodies.push(body as (typeof bodies)[number])
      const reply = replies.shift() ?? found({})
      return typeof reply === 'function' ? reply() : reply
    },
  })
  return bodies
}
function later() {
  let release!: (reply: FakeReply) => void
  const reply = new Promise<FakeReply>((resolve) => (release = resolve))
  return { reply, release }
}
const state = () => runs.findRun.getSnapshot()
const pass = (ms = 0) => vi.advanceTimersByTimeAsync(ms)

test('three calls to the end, with what they came to and how long they took', async () => {
  const slow = (reply: FakeReply) => () => new Promise<FakeReply>((resolve) => setTimeout(() => resolve(reply), 10_000))
  const bodies = answering(
    slow(found({ done: 10, with_suggestions: 8, remaining: 15 })), slow(found({ done: 10, with_suggestions: 9, remaining: 5 })), slow(found({ done: 5, with_suggestions: 1 })),
  )
  const ended = runs.findProducts()
  expect(state()).toMatchObject({ phase: 'running', done: 0, remaining: null, end: null })
  await pass(10_000)
  expect(state()).toMatchObject({ phase: 'running', done: 10, remaining: 15 })
  expect(runs.secondsLeft(state())).toBeCloseTo(15, 0)
  await pass(20_000)
  expect(await ended).toBe('finished')
  expect(state()).toMatchObject({ phase: 'idle', done: 25, remaining: 0, end: 'finished' })
  expect(state().answers.map((a) => a.with_suggestions)).toEqual([8, 9, 1])
  expect(bodies).toEqual(Array(3).fill({ ingredient_ids: null, skip: [] }))
})

test('what failed is skipped from then on, so the run ends', async () => {
  const bodies = answering(found({ done: 9, failed: [4], remaining: 8 }), found({ done: 7, failed: [6], remaining: 0 }))
  expect(await runs.findProducts()).toBe('finished')
  expect(bodies.map((b) => b.skip)).toEqual([[], [4]])
  expect(state().failed).toEqual([4, 6])
})

test.each(['ai_limit', 'ai_failed', 'unreachable', 'blocked', 'unreadable'])('the server ends the run: %s', async (stopped) => {
  const bodies = answering(found({ done: 10, remaining: 20 }), found({ done: 3, remaining: 17, stopped }))
  expect(await runs.findProducts()).toBe(stopped)
  expect(state()).toMatchObject({ phase: 'idle', done: 13, remaining: 17, end: stopped })
  expect(bodies).toHaveLength(2)
})

test.each([
  ['store_not_configured', refusal(503, 'store_not_configured')],
  ['ai_not_configured', refusal(503, 'ai_not_configured')],
  ['signed_out', 401],
  ['error', 500],
  ['lost', () => Promise.reject(new TypeError('no connection'))],
] as const)('a call that is not answered ends the run, is not repeated, and keeps the counts: %s', async (end, reply) => {
  const bodies = answering(found({ done: 10, remaining: 20 }), reply)
  expect(await runs.findProducts()).toBe(end)
  expect(state()).toMatchObject({ done: 10, remaining: 20, end })
  expect(bodies).toHaveLength(2)
})

test('another run at the server: said at once when starting', async () => {
  const bodies = answering(BUSY)
  expect(await runs.findProducts()).toBe('already_running')
  expect(bodies).toHaveLength(1)
})

test('in the middle a busy server may be one short search: the run waits for it, and gives way to a long one', async () => {
  const bodies = answering(found({ done: 10, remaining: 20 }), BUSY, BUSY, found({ done: 10, remaining: 10 }), ...Array<FakeReply>(60).fill(BUSY))
  const ended = runs.findProducts()
  await pass()
  expect(state()).toMatchObject({ phase: 'waiting', done: 10 })
  await pass(2 * runs.BUSY_WAIT)
  expect(state().done).toBe(20)
  await pass(60 * runs.BUSY_WAIT)
  expect(await ended).toBe('already_running')
  expect(bodies.length).toBeLessThan(40)
})

test('how long the server was busy counts anew after each answer', async () => {
  const busy = () => Array<FakeReply>(15).fill(BUSY) // 45 s of tries
  answering(found({ done: 5, remaining: 10 }), ...busy(), found({ done: 5, remaining: 5 }), ...busy(), found({ done: 5 }))
  const ended = runs.findProducts()
  await pass(40 * runs.BUSY_WAIT)
  expect(await ended).toBe('finished')
  expect(state().done).toBe(15)
})

test('a second start while running does nothing', async () => {
  const first = later()
  const bodies = answering(first.reply)
  const ended = runs.findProducts()
  expect(await runs.findProducts()).toBeNull()
  first.release(found({ done: 3 }))
  expect(await ended).toBe('finished')
  expect(bodies).toHaveLength(1)
})

test('Stop lets the call on its way finish and counts it', async () => {
  const first = later()
  const bodies = answering(first.reply)
  const ended = runs.findProducts()
  await pass()
  runs.findRun.stop()
  expect(state().phase).toBe('stopping')
  first.release(found({ done: 10, remaining: 20 }))
  expect(await ended).toBe('stopped')
  expect(state()).toMatchObject({ done: 10, remaining: 20 })
  expect(bodies).toHaveLength(1)
})

test('Stop on the last call: it is finished all the same', async () => {
  const first = later()
  answering(first.reply)
  const ended = runs.findProducts()
  await pass()
  runs.findRun.stop()
  first.release(found({ done: 10 }))
  expect(await ended).toBe('finished')
})

test('Stop while waiting ends at once, and nothing more is sent', async () => {
  const bodies = answering(found({ done: 10, remaining: 20 }), BUSY)
  const ended = runs.findProducts()
  await pass()
  runs.findRun.stop()
  expect(state()).toMatchObject({ phase: 'idle', end: 'stopped' })
  await pass(10 * runs.BUSY_WAIT)
  expect(await ended).toBe('stopped')
  expect(bodies).toHaveLength(2)
})

test('a server that gets nowhere does not go on for ever', async () => {
  const bodies = answering(...Array<FakeReply>(50).fill(found({ remaining: 7 })))
  expect(await runs.findProducts()).toBe('error')
  expect(bodies.length).toBeLessThan(4)
})

test('a new run starts from nothing', async () => {
  answering(found({ done: 2, failed: [9], remaining: 5, stopped: 'ai_limit' }), found({ done: 5 }))
  await runs.findProducts()
  await runs.findProducts()
  expect(state()).toMatchObject({ done: 5, failed: [], end: 'finished' })
})

test('two runs in one tab take turns, whatever they call', async () => {
  const first = later()
  const bodies = answering(first.reply, found({ done: 1 }))
  const other = runs.createRun<runs.RunAnswer>()
  const called = vi.fn(async () => ({ data: { done: 4, failed: [], remaining: 0, stopped: null }, response: new Response() }))
  const one = runs.findProducts()
  const two = other.start(called)
  await pass()
  expect([called.mock.calls.length, other.getSnapshot().phase]).toEqual([0, 'waiting'])
  first.release(found({ done: 3 }))
  await one
  expect(await two).toBe('finished')
  expect(other.getSnapshot().done).toBe(4)
  expect(bodies).toHaveLength(1)
})

test('a run asked for and stopped while it waits for its turn sends nothing', async () => {
  const first = later()
  const bodies = answering(first.reply)
  runs.findNew(1)
  await pass(runs.NEW_WAIT)
  const ended = runs.findProducts()
  expect(state().phase).toBe('waiting')
  runs.findRun.stop()
  first.release(found({ done: 1 }))
  expect(await ended).toBe('stopped')
  await pass()
  expect(bodies).toHaveLength(1)
})

test('new ingredients close together share one call; one that comes during it gets the next', async () => {
  const first = later()
  const bodies = answering(first.reply)
  runs.findNew(1)
  await pass(500)
  runs.findNew(2)
  await pass(runs.NEW_WAIT)
  expect(bodies.map((b) => b.ingredient_ids)).toEqual([[1, 2]])
  runs.findNew(3)
  await pass(runs.NEW_WAIT)
  first.release(found({ done: 2 }))
  await pass()
  expect(bodies.map((b) => b.ingredient_ids)).toEqual([[1, 2], [3]])
  expect(state().end).toBeNull() // it is not the run the user started
})

test.each([
  ['AI is off', { body: { ...on.body, ai_configured: false } }],
  ['Mathem is off', { body: { ...on.body, store_configured: false } }],
  ['the check fails', 500],
])('a new ingredient is not searched for when %s', async (_, health) => {
  const calls = fakeServer({ [HEALTH]: health, [FIND]: found({}) })
  runs.findNew(1)
  await pass(runs.NEW_WAIT)
  expect(calls).toEqual([HEALTH])
})

test('a new ingredient’s search fails silently and is not repeated', async () => {
  const bodies = answering(BUSY)
  runs.findNew(1)
  await pass(runs.NEW_WAIT + 100 * runs.BUSY_WAIT)
  expect(bodies).toHaveLength(1)
})

test('whoever shows products hears of every answer of any run', async () => {
  answering(found({ done: 10, remaining: 5 }), found({ done: 5 }))
  const heard = vi.fn()
  const stop = runs.answered.subscribe(heard)
  await runs.findProducts()
  runs.findNew(1)
  await pass(runs.NEW_WAIT)
  stop()
  expect(heard).toHaveBeenCalledTimes(3)
})

/** Counts how often the products are to be read again. */
function hearing() {
  const heard = vi.fn()
  onTestFinished(runs.answered.subscribe(heard))
  return () => heard.mock.calls.length
}

test.each([
  ['error', 500],
  ['lost', () => Promise.reject(new TypeError('no connection'))],
  ['already_running', BUSY],
] as const)('an end without an answer is heard too, and once more a little later, as the last call may still be stored: %s', async (end, reply) => {
  answering(reply)
  const heard = hearing()
  expect(await runs.findProducts()).toBe(end)
  expect([heard(), state().unsure]).toEqual([1, true])
  await pass(runs.LATER)
  expect(heard()).toBe(2)
  await pass(100 * runs.LATER)
  expect(heard()).toBe(2)
})

test('an end that is certain is heard once', async () => {
  answering(found({ done: 10, remaining: 20, stopped: 'unreachable' }), refusal(503, 'store_not_configured'))
  const heard = hearing()
  await runs.findProducts()
  expect([heard(), state().unsure]).toEqual([1, false])
  await runs.findProducts()
  await pass(2 * runs.LATER)
  expect([heard(), state().unsure]).toEqual([2, false])
})

test('Stop while another search has the server is heard, and once more later', async () => {
  answering(found({ done: 10, remaining: 20 }), BUSY)
  const heard = hearing()
  void runs.findProducts()
  await pass()
  runs.findRun.stop()
  expect([heard(), state().unsure]).toEqual([2, true])
  await pass(runs.LATER)
  expect(heard()).toBe(3)
})

test('Stop during a call that then finds the server busy: stopped, and nothing more is sent', async () => {
  const second = later()
  const bodies = answering(found({ done: 10, remaining: 20 }), second.reply)
  const ended = runs.findProducts()
  await pass()
  runs.findRun.stop()
  second.release(BUSY)
  expect(await ended).toBe('stopped')
  await pass(10 * runs.BUSY_WAIT)
  expect(state()).toMatchObject({ phase: 'idle', end: 'stopped', unsure: true, done: 10 })
  expect(bodies).toHaveLength(2)
})

test('a new run takes the place of the later look', async () => {
  const next = later()
  answering(500, next.reply)
  const heard = hearing()
  await runs.findProducts()
  void runs.findProducts()
  await pass(2 * runs.LATER)
  expect([heard(), state().unsure]).toEqual([1, false])
})

test('after a logout nothing is read again', async () => {
  answering(401)
  const heard = hearing()
  await runs.findProducts()
  await pass(2 * runs.LATER)
  expect(heard()).toBe(0)
})

test('a long run is told at its first answer and at each quarter', () => {
  const all = Array.from({ length: 30 }, (_, i) => ({ done: 10, failed: [], remaining: 290 - i * 10, stopped: null }))
  const said = all.map((_, i) => runs.milestone(all.slice(0, i + 1))!.done)
  expect([...new Set(said)]).toEqual([10, 80, 150, 230, 300])
  expect(runs.milestone([])).toBeNull()
})

test('a run that took over counts what the other did from the start', () => {
  const answer = (done: number, remaining: number) => ({ done, failed: [], remaining, stopped: null })
  expect(runs.milestone([], 10)).toBeNull()
  expect(runs.milestone([answer(10, 30)], 10)).toEqual({ done: 20, total: 50 })
})

test.each([
  ['finished', 0, 0, true],
  ['unreadable', 9, 0, true], // only the last one couldn't be read
  ['unreadable', 9, 5, false],
  ['unreadable', 0, 0, false],
  ['stopped', 9, 0, false],
  ['blocked', 9, 0, false],
] as const)('whether nothing was left to do: %s, %i done, %i remaining', (end, done, remaining, is) => {
  expect(runs.isDone({ ...state(), end, done, remaining })).toBe(is)
})

test('a new ingredient’s search doesn’t throw a user out whose session has ended, and the held list is asked for again', async () => {
  const out = vi.fn()
  setUnauthorizedHandler(out)
  onTestFinished(() => setUnauthorizedHandler(() => {}))
  const invalidate = vi.spyOn(ingredientsList, 'invalidate')
  onTestFinished(() => invalidate.mockRestore())
  answering(401, found({ done: 1 }))
  runs.findNew(1)
  await pass(runs.NEW_WAIT)
  expect([out.mock.calls.length, invalidate.mock.calls.length]).toEqual([0, 0])
  runs.findNew(2)
  await pass(runs.NEW_WAIT)
  expect(invalidate).toHaveBeenCalledOnce()
})
