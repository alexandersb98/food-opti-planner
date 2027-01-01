import { afterEach, expect, test, vi } from 'vitest'
import { fakeServer, type FakeReply } from '../../test-server'
import { api, setUnauthorizedHandler } from '../../api/client'
import { labelRun, resetLabelRun, startLabelRun, stopLabelRun } from './labelRun'
import { ingredientsList } from './sharedLists'

// A label's run: small calls until nothing remains, or until something ends it.

afterEach(() => {
  resetLabelRun()
  vi.unstubAllGlobals()
})

const RUN = 'POST /api/labels/1/run'
const ran = (fields: object): FakeReply => ({ body: { done: 0, failed: [], remaining: 0, stopped: null, before: null, ...fields } })

/** A server that gives these answers, one after another. */
function answering(...replies: (FakeReply | Promise<FakeReply>)[]) {
  const bodies: unknown[] = []
  fakeServer({
    [RUN]: (body) => {
      bodies.push(body)
      return replies.shift() ?? 500
    },
  })
  return bodies
}
function later() {
  let release!: (reply: FakeReply) => void
  const reply = new Promise<FakeReply>((resolve) => (release = resolve))
  return { reply, release }
}
const state = () => labelRun.getSnapshot()

test('calls repeat until nothing remains, each without what failed so far', async () => {
  const bodies = answering(ran({ done: 39, failed: [4], remaining: 50 }), ran({ done: 38, failed: [6, 7], remaining: 10 }), ran({ done: 10 }))
  const ended = startLabelRun(1, { again: false })
  expect(state()).toEqual({ labelId: 1, phase: 'running', again: false, done: 0, failed: 0, remaining: null, end: null })
  await ended
  expect(bodies).toEqual([[], [4], [4, 6, 7]].map((skip) => ({ again: false, before: null, skip })))
  expect(state()).toEqual({ labelId: 1, phase: 'idle', again: false, done: 87, failed: 3, remaining: 0, end: 'finished' })
})

test('a run on all foods sends the time of its first answer back as it came', async () => {
  const before = '2026-12-30T10:00:00.123456Z'
  const bodies = answering(ran({ done: 40, remaining: 5, before }), ran({ done: 5, before }))
  await startLabelRun(1, { again: true })
  expect(bodies).toEqual([{ again: true, before: null, skip: [] }, { again: true, before, skip: [] }])
  expect(state()).toMatchObject({ again: true, done: 45, end: 'finished' })
})

test('one answer may come to nothing, as when the label was edited; two in a row end the run', async () => {
  const nothing = ran({ remaining: 20 })
  let bodies = answering(nothing, ran({ failed: [3], remaining: 19 }), nothing, ran({ done: 19 }))
  await startLabelRun(1, { again: false })
  expect([bodies.length, state().end]).toEqual([4, 'finished'])
  bodies = answering(ran({ done: 5, remaining: 20 }), nothing, nothing, ran({ done: 20 }))
  await startLabelRun(1, { again: false })
  expect(bodies).toHaveLength(3)
  expect(state()).toMatchObject({ phase: 'idle', done: 5, remaining: 20, end: 'error' })
})

test('Stop ends it after the call on its way, whose answers count', async () => {
  const call = later()
  const bodies = answering(call.reply)
  const ended = startLabelRun(1, { again: false })
  stopLabelRun()
  expect(state()).toMatchObject({ phase: 'stopping', end: null })
  call.release(ran({ done: 40, remaining: 60 }))
  await ended
  expect(state()).toMatchObject({ phase: 'idle', done: 40, remaining: 60, end: 'stopped' })
  expect(bodies).toHaveLength(1)
  stopLabelRun() // nothing to stop
  expect(state().phase).toBe('idle')
})

test.each(['daily_limit', 'key_refused', 'unreachable', 'question_refused', 'bad_answers'])('the server ends the run: %s', async (stopped) => {
  const bodies = answering(ran({ done: 40, remaining: 20 }), ran({ done: 3, remaining: 17, stopped }))
  await startLabelRun(1, { again: false })
  expect(state()).toMatchObject({ phase: 'idle', done: 43, remaining: 17, end: stopped })
  expect(bodies).toHaveLength(2)
})

test('the last foods skipped are no reason to call the run stopped, unless none was answered', async () => {
  const last = ran({ failed: [1, 2, 3, 4, 5], stopped: 'bad_answers' })
  answering(ran({ done: 40, remaining: 5 }), last)
  await startLabelRun(1, { again: false })
  expect(state()).toMatchObject({ done: 40, failed: 5, end: 'finished' })
  answering(last)
  await startLabelRun(1, { again: false })
  expect(state()).toMatchObject({ done: 0, failed: 5, end: 'bad_answers' })
})

test.each<[string, FakeReply]>([
  ['already_running', { status: 409, body: { detail: [{ loc: ['label'], type: 'already_running', msg: 'x' }] } }],
  ['label_gone', 404],
  ['signed_out', 401],
  ['error', 500],
])('a call without an answer ends it, and what was done counts: %s', async (end, reply) => {
  answering(ran({ done: 40, remaining: 20 }), reply)
  setUnauthorizedHandler(() => {})
  await startLabelRun(1, { again: false })
  expect(state()).toMatchObject({ phase: 'idle', done: 40, remaining: 20, end })
})

test('a lost connection ends it', async () => {
  vi.stubGlobal('fetch', () => Promise.reject(new TypeError('offline')))
  await startLabelRun(1, { again: false })
  expect(state()).toMatchObject({ phase: 'idle', remaining: null, end: 'lost' })
})

test('one run at a time: another label’s start changes nothing', async () => {
  const call = later()
  const bodies = answering(call.reply)
  const ended = startLabelRun(1, { again: false })
  await startLabelRun(2, { again: true })
  expect(state()).toMatchObject({ labelId: 1, again: false, phase: 'running' })
  call.release(ran({ done: 1 }))
  await ended
  expect(bodies).toHaveLength(1)
})

test('neither a run nor a trial makes the shared lists load again', async () => {
  const invalidate = vi.spyOn(ingredientsList, 'invalidate')
  answering(ran({ done: 1 }))
  await startLabelRun(1, { again: false })
  await api.POST('/api/labels/try', { body: { label: { kind: 'score', question: 'x', add_tag: false, tag_cutoff: 80, options: [] }, word: '' } })
  expect(invalidate).not.toHaveBeenCalled()
  invalidate.mockRestore()
})
