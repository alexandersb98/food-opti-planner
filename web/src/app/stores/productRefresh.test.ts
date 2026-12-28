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
const found = (fields: object): FakeReply => ({ body: { done: 0, with_suggestions: 0, failed: [], remaining: 0, stopped: null, ...fields } })
const refusal = (status: number, type: string): FakeReply => ({ status, body: { detail: [{ loc: ['store'], type, msg: 'x' }] } })
type Reply = FakeReply | Promise<FakeReply> | (() => Promise<FakeReply>)

/** A server that gives these answers to the refresh, one after another, and
 * `finds` to the search. */
function answering(replies: Reply[], health = {}, finds: Reply[] = []) {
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
      const reply = finds.shift() ?? found({ done: 1, with_suggestions: 1 })
      return typeof reply === 'function' ? reply() : reply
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
  const { sent, calls } = answering([read({ done: 10, remaining: 3 }), read({ done: 3 })])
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

test('a page closed before the store answered leaves it alone too, but not for as long', async () => {
  const { sent } = answering([later().reply, later().reply])
  for (let i = 0; i < 8; i++) {
    await open()
    refresh.forget()
    runs.reset()
  }
  expect(sent).toHaveLength(1)
  await pass(refresh.UNENDED)
  await open()
  expect(sent).toHaveLength(2)
})

test('nor does a connection that was lost, which closing the page may look like, start it again at once', async () => {
  const { sent } = answering([() => Promise.reject(new TypeError('no connection'))])
  await open()
  refresh.forget()
  await pass(refresh.UNENDED - 2 * refresh.OPEN_WAIT)
  await open()
  expect(sent).toHaveLength(1)
})

test('the time to leave it alone counts from the last call', async () => {
  const slow = () => new Promise<FakeReply>((resolve) => setTimeout(() => resolve(read({ done: 10, remaining: 5 })), refresh.UNENDED - 1000))
  const { sent } = answering([slow, later().reply])
  await open()
  await pass(refresh.UNENDED - 1000)
  expect(sent).toHaveLength(2)
  refresh.forget()
  runs.reset()
  await pass(5000)
  await open()
  expect(sent).toHaveLength(2)
})

test('a refresh that gave way takes no other tab’s mark with it', async () => {
  const { sent } = answering([async () => {
    localStorage.setItem(refresh.STARTED_KEY, String(Date.now() + 1)) // the other tab goes on
    return refusal(409, 'already_running')
  }])
  await open()
  refresh.forget()
  await pass(1000)
  await open()
  expect(sent).toHaveLength(1)
})

test('a stored time in the future, from a clock that was set back, holds nothing up', async () => {
  const { sent } = answering([])
  for (const key of [refresh.TROUBLE_KEY, refresh.STARTED_KEY]) localStorage.setItem(key, String(Date.now() + 24 * 3600_000))
  await open()
  expect(sent).toHaveLength(1)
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

test('a session that ends before the replacements are searched for throws nobody out either', async () => {
  const out = vi.fn()
  setUnauthorizedHandler(out)
  onTestFinished(() => setUnauthorizedHandler(() => {}))
  const { searched } = answering([read({ done: 1, removed: 1, rematch: [4] })], {}, [401])
  await open()
  await pass(runs.NEW_WAIT)
  expect(searched).toEqual([[4]])
  expect(out).not.toHaveBeenCalled()
})

test('by itself it searches for at most 20 replacements, as each ten take two of the day’s AI calls', async () => {
  const rematch = Array.from({ length: 250 }, (_, i) => i + 1)
  const { searched } = answering([read({ done: 250, removed: 250, rematch }), read({ done: 250, removed: 250, rematch, cutoff: NOW })])
  await open()
  await pass(runs.NEW_WAIT)
  expect(searched).toEqual([rematch.slice(0, 20)])
  // the button has no such limit
  await refresh.refreshPrices()
  await pass()
  expect(searched[1]).toEqual(rematch)
})

test.each<[string, Reply, unknown[]]>([
  ['only the last page', read({ done: 10, removed: 1, rematch: [4], failed: [7], stopped: 'unreadable' }), [[4]]],
  ['more to come', read({ done: 10, removed: 1, rematch: [4], failed: [7], stopped: 'unreadable', remaining: 5 }), []],
])('pages that couldn’t be read hold up the search for replacements only when they stopped something: %s', async (_, reply, expected) => {
  const { searched } = answering([reply])
  await refresh.refreshPrices()
  await pass()
  expect(searched).toEqual(expected)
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
  // it counts what the quiet one read, as the page promised all of them
  expect(state()).toMatchObject({ done: 25, remaining: 0 })
  expect(state().before.map((answer) => answer.removed)).toEqual([1])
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

// --- Find products during the quiet refresh ----------------------------------------

test('Find products waits only for the call under way, and the quiet refresh goes on behind it as it was', async () => {
  const [first, second, third] = [later(), later(), later()]
  const search = later()
  const { sent, searched } = answering(
    [first.reply, second.reply, third.reply], {}, [search.reply],
  )
  await open()
  first.release(read({ done: 9, failed: [7], removed: 1, remaining: 15, rematch: [4] }))
  await pass()
  expect(sent).toHaveLength(2)
  const ended = runs.findProducts()
  expect(runs.findRun.getSnapshot().phase).toBe('waiting')
  second.release(read({ done: 10, remaining: 5 }))
  await pass()
  expect(runs.findRun.getSnapshot().phase).toBe('running')
  expect([sent.length, searched]).toEqual([2, [null]])
  search.release(found({ done: 3 }))
  expect(await ended).toBe('finished')
  await pass()
  expect(sent[2]).toEqual({ force: false, cutoff: DUE, skip: [7] })
  third.release(read({ done: 5 }))
  await pass(runs.NEW_WAIT)
  expect(searched).toEqual([null, [4]])
})

test.each(['blocked', 'unreachable', 'unreadable'])('after a search that ended %s the quiet refresh doesn’t go on, nor start again within the hour', async (stopped) => {
  const first = later()
  const { sent, searched } = answering([first.reply], {}, [found({ stopped, remaining: 9 })])
  await open()
  const ended = runs.findProducts()
  first.release(read({ done: 9, removed: 1, remaining: 15, rematch: [4] }))
  expect(await ended).toBe(stopped)
  await pass(runs.NEW_WAIT)
  expect([sent.length, searched]).toEqual([1, [null]])
  refresh.forget()
  await pass(50 * 60_000)
  await open()
  expect(sent).toHaveLength(1)
})

test('after a search of which only the last page couldn’t be read the quiet refresh goes on', async () => {
  const first = later()
  const { sent } = answering([first.reply, read({ done: 5 })], {}, [found({ done: 9, failed: [3], stopped: 'unreadable' })])
  await open()
  const ended = runs.findProducts()
  first.release(read({ done: 9, remaining: 5 }))
  await ended
  await pass()
  expect(sent).toHaveLength(2)
  refresh.forget()
  await pass(60_000)
  await open()
  expect(sent).toHaveLength(3) // and there is no pause
})

test('what the quiet refresh owed is searched for, once, when Refresh prices comes while it waits for a busy server', async () => {
  const { sent, searched } = answering([
    read({ done: 9, removed: 1, remaining: 15, rematch: [4] }), refusal(409, 'already_running'), read({ done: 15, cutoff: NOW }),
  ])
  await open()
  expect(sent).toHaveLength(2)
  await refresh.refreshPrices()
  await pass()
  expect(searched).toEqual([[4]])
  await pass(10 * runs.BUSY_WAIT)
  await refresh.refreshPrices()
  await pass()
  expect(searched).toEqual([[4]])
})

test('Refresh prices takes over from a quiet one that waits for its next turn', async () => {
  const first = later()
  const search = later()
  const { sent } = answering([first.reply, read({ done: 41, cutoff: NOW })], {}, [search.reply])
  await open()
  void runs.findProducts()
  first.release(read({ done: 9, remaining: 15 }))
  await pass()
  const ended = refresh.refreshPrices()
  expect(state().phase).toBe('waiting')
  search.release(found({ done: 3 }))
  expect(await ended).toBe('finished')
  await pass(10 * runs.BUSY_WAIT)
  expect(sent.map((s) => [s.force, s.cutoff])).toEqual([[false, null], [true, '2026-12-28T12:00:00.000Z']])
  expect(state().done).toBe(50)
})
