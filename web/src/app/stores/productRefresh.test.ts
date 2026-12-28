import { afterEach, beforeEach, expect, onTestFinished, test, vi } from 'vitest'
import { setUnauthorizedHandler } from '../../api/client'
import { fakeServer, type FakeReply } from '../../test-server'
import * as refresh from './productRefresh'
import * as runs from './productRun'
import { ingredientsList, resetSharedLists } from './sharedLists'

// The refresh of the products' prices: the quiet one when the app is opened,
// and the one the user asks for.

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-28T12:00:00Z') })
})
afterEach(() => {
  runs.reset()
  refresh.reset()
  resetSharedLists()
  localStorage.clear()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const FIND = 'POST /api/products/find'
const REFRESH = 'POST /api/products/refresh'
const HEALTH = 'GET /api/health'
const DUE = '2026-12-21T12:00:00Z' // 7 days before the server's now
const NOW = '2026-12-28T12:00:00Z'
const read = (fields: object): FakeReply => ({
  body: { done: 0, removed: 0, failed: [], remaining: 0, stopped: null, cutoff: DUE, rematch: [], ...fields },
})
const refusal = (status: number, type: string): FakeReply => ({ status, body: { detail: [{ loc: ['store'], type, msg: 'x' }] } })
type Reply = FakeReply | Promise<FakeReply> | (() => Promise<FakeReply>)

/** A server that gives these answers to the refresh, one after another. */
function answering(replies: Reply[], health = {}) {
  const sent: { force: boolean; cutoff: string | null; skip: number[] }[] = []
  const searched: unknown[] = []
  const calls = fakeServer({
    [HEALTH]: { body: { database: true, ai_configured: true, store_configured: true, ...health } },
    'GET /api/ingredients': { body: [] },
    [REFRESH]: (body) => {
      sent.push(body as (typeof sent)[number])
      const reply = replies.shift() ?? read({})
      return typeof reply === 'function' ? reply() : reply
    },
    [FIND]: (body) => {
      searched.push((body as { ingredient_ids: unknown }).ingredient_ids)
      return { body: { done: 1, with_suggestions: 1, failed: [], remaining: 0, stopped: null } }
    },
  })
  return { sent, searched, calls }
}
function later() {
  let release!: (reply: FakeReply) => void
  const reply = new Promise<FakeReply>((resolve) => (release = resolve))
  return { reply, release }
}
const pass = (ms = 0) => vi.advanceTimersByTimeAsync(ms)
const open = async () => {
  const leave = refresh.opened()
  await pass(refresh.OPEN_WAIT)
  return leave
}
const state = () => refresh.refreshRun.getSnapshot()

test('opening the app refreshes what is due, once, after the page has had its turn', async () => {
  const { sent, calls } = answering([read({ done: 10, remaining: 3 }), read({ done: 2, failed: [7] })])
  const leave = refresh.opened()
  await pass(refresh.OPEN_WAIT - 1)
  expect(calls).toEqual([])
  await pass(1)
  expect(sent).toEqual([{ force: false, cutoff: null, skip: [] }, { force: false, cutoff: DUE, skip: [] }])
  leave()
  await open() // the user logged out and in again
  await pass(24 * 3600_000)
  expect(sent).toHaveLength(2)
  expect(state()).toMatchObject({ phase: 'idle', end: null })
})

test('a shell that leaves at once, as in strict mode or for the login page, starts nothing', async () => {
  const { sent, calls } = answering([])
  refresh.opened()()
  await pass(refresh.OPEN_WAIT)
  expect(calls).toEqual([])
  await open()
  expect(sent).toHaveLength(1)
})

test('nothing is sent when Mathem is off, or when the server can’t say', async () => {
  const { calls } = answering([], { store_configured: false })
  await open()
  expect(calls).toEqual([HEALTH])
  refresh.reset()
  const down = fakeServer({ [HEALTH]: () => Promise.reject(new TypeError('no connection')) })
  await open()
  expect(down).toEqual([HEALTH])
})

test('another tab’s run is given way to', async () => {
  const { sent } = answering([refusal(409, 'already_running')])
  await open()
  await pass(10 * runs.BUSY_WAIT)
  expect(sent).toHaveLength(1)
  // and that is no trouble with the store: the next tab may try
  refresh.reset()
  await open()
  expect(sent).toHaveLength(2)
})

test.each<[string, Reply, number]>([
  ['refused', read({ done: 3, remaining: 5, stopped: 'blocked' }), 1],
  ['out of reach', read({ stopped: 'unreachable', remaining: 5 }), 1],
  ['a changed site', read({ failed: [1, 2], stopped: 'unreadable', remaining: 5 }), 1],
  ['one bad page', read({ done: 9, failed: [1] }), 1],
  ['too slow (504)', 504, 1],
  ['all fine', read({ done: 9 }), 2],
  ['the connection was lost', () => Promise.reject(new TypeError('no connection')), 2],
])('after trouble at the store a page load within the hour leaves it alone: %s', async (_, reply, times) => {
  const { sent } = answering([reply])
  await open()
  refresh.forget() // as a page load does
  await pass(50 * 60_000)
  await open()
  expect(sent).toHaveLength(times)
  refresh.forget()
  await pass(refresh.LEAVE_ALONE)
  await open()
  expect(sent).toHaveLength(times + 1)
})

test('the held ingredients are asked for again only if something may have changed', async () => {
  const isAsked = async (reply: Reply) => {
    answering([])
    await ingredientsList.loadCall()
    const { calls } = answering([reply])
    refresh.reset()
    await open()
    // a list that is held is given at once, before the server has answered
    const slow = later()
    fakeServer({ 'GET /api/ingredients': () => slow.reply })
    let given = false
    void ingredientsList.loadCall().then(() => (given = true))
    await pass()
    expect(calls).toContain(REFRESH)
    slow.release({ body: [] })
    const wasAsked = !given
    await pass()
    return wasAsked
  }
  expect(await isAsked(read({}))).toBe(false)
  expect(await isAsked(refusal(409, 'already_running'))).toBe(false)
  expect(await isAsked(read({ done: 1 }))).toBe(true)
  expect(await isAsked(504)).toBe(true)
})

test('a session that ended during the quiet refresh doesn’t throw the user out of what they are doing', async () => {
  const out = vi.fn()
  setUnauthorizedHandler(out)
  onTestFinished(() => setUnauthorizedHandler(() => {}))
  answering([401, 401])
  await open()
  expect(out).not.toHaveBeenCalled()
  expect(await refresh.refreshPrices()).toBe('signed_out')
  expect(out).toHaveBeenCalledOnce()
})

test('replacements for what the quiet refresh found removed are searched for, out of sight', async () => {
  const { searched } = answering([read({ done: 10, removed: 2, remaining: 1, rematch: [4, 9] }), read({ done: 1, removed: 1, rematch: [2] })])
  await open()
  await pass(runs.NEW_WAIT)
  expect(searched).toEqual([[4, 9, 2]])
  expect(runs.findRun.getSnapshot().answers).toEqual([])
})

test('Refresh prices reads all of them, each once', async () => {
  const { sent } = answering([read({ done: 10, remaining: 3, cutoff: NOW }), read({ done: 2, failed: [7], cutoff: NOW })])
  expect(await refresh.refreshPrices()).toBe('finished')
  expect(sent).toEqual([{ force: true, cutoff: null, skip: [] }, { force: true, cutoff: NOW, skip: [] }])
  expect(state()).toMatchObject({ done: 12, failed: [7], end: 'finished' })
})

test('Refresh prices takes over from the quiet one, without what that has just read', async () => {
  const first = later()
  const { sent, searched } = answering([first.reply, read({ done: 15, cutoff: NOW })])
  await open()
  const ended = refresh.refreshPrices()
  expect(state().phase).toBe('waiting')
  first.release(read({ done: 10, remaining: 40, removed: 1, rematch: [4] }))
  expect(await ended).toBe('finished')
  expect(sent.map((s) => [s.force, s.cutoff])).toEqual([[false, null], [true, '2026-12-28T12:00:00.000Z']])
  // and it looks for the replacements that the quiet one owed
  await pass()
  expect(searched).toEqual([[4]])
})

test('after a stop the next one goes on, unless that was long ago', async () => {
  const stopped = () => read({ done: 10, remaining: 40, stopped: 'unreachable', cutoff: NOW })
  const { sent } = answering([stopped(), stopped(), read({ done: 40, cutoff: NOW })])
  await refresh.refreshPrices()
  await refresh.refreshPrices()
  await pass(refresh.LEAVE_ALONE)
  await refresh.refreshPrices()
  await refresh.refreshPrices() // the last one finished
  expect(sent.map((s) => s.cutoff)).toEqual([null, NOW, null, null])
})

test('a removed default starts Find products with exactly those ingredients', async () => {
  const { searched } = answering([read({ done: 10, removed: 1, remaining: 1, rematch: [4] }), read({ done: 1, removed: 1, rematch: [9, 4] })])
  await refresh.refreshPrices()
  await pass()
  expect(searched).toEqual([[4, 9]])
  expect(runs.findRun.getSnapshot()).toMatchObject({ end: 'finished', done: 1 })
})

test.each<[string, Reply, object]>([
  ['without AI', read({ done: 1, removed: 1, rematch: [4] }), { ai_configured: false }],
  ['when the store refuses', read({ done: 1, removed: 1, rematch: [4], remaining: 2, stopped: 'blocked' }), {}],
  ['when none was removed', read({ done: 1 }), {}],
])('no search, and no AI call, %s', async (_, reply, health) => {
  const { searched } = answering([reply], health)
  await refresh.refreshPrices()
  await pass()
  expect(searched).toEqual([])
  expect(runs.findRun.getSnapshot().end).toBeNull()
})

test('Find products and a refresh take turns, and a search for all takes the removed ones along', async () => {
  const first = later()
  const { searched } = answering([first.reply])
  const ended = refresh.refreshPrices()
  await pass()
  const found = runs.findProducts()
  expect(runs.findRun.getSnapshot().phase).toBe('waiting')
  expect(searched).toEqual([])
  first.release(read({ done: 1, removed: 1, rematch: [4] }))
  await ended
  expect(await found).toBe('finished')
  expect(searched).toEqual([null])
})
