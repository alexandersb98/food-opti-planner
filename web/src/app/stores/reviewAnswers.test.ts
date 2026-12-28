import { afterEach, expect, test, vi } from 'vitest'
import type { Ingredient } from '../../api/types'
import { ingredient, product } from '../../test-data'
import { fakeServer } from '../../test-server'
import * as answers from './reviewAnswers'

// The answers on their way: how many at a time, waiting, and cancelling.

afterEach(() => {
  answers.reset()
  vi.unstubAllGlobals()
})

const p = product({ product_id: 1, name: 'Lök' })

/** Accepts for ingredients 1 to n, each answered when the test says. */
function accepts(n: number) {
  const sent: number[] = []
  const release = new Map<number, (data?: Ingredient) => void>()
  const done = Array.from({ length: n }, (_, i) => i + 1).map((id) => {
    const food = ingredient({ id, name: `Food ${id}` })
    return answers.send({
      id, food, was: null, meant: { kind: 'accepted', product: p }, slow: true, stored: () => false,
      call: () => {
        sent.push(id)
        return new Promise((resolve) => release.set(id, (data) => resolve({ data, response: new Response(null, { status: data ? 200 : 400 }) })))
      },
    })
  })
  const settle = async (id: number, ok = true) => {
    release.get(id)!(ok ? ingredient({ id, name: `Food ${id}` }) : undefined)
    await done[id - 1]
  }
  const states = () => [...answers.getSnapshot().writing].map(([id, { state }]) => `${id} ${state}`)
  return { sent, done, settle, states }
}
/** Sends an accept that is answered with a status, for ingredient 9 unless told. */
function sendOne(status: number, sent: number[] = [], id = 9, first = false) {
  const food = ingredient({ id, name: `Food ${id}` })
  return answers.send(
    {
      id, food, was: null, meant: { kind: 'accepted', product: p }, slow: true, stored: () => false,
      call: async () => {
        sent.push(id)
        return { response: new Response(null, { status }) }
      },
    },
    { first },
  )
}
const leaving = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }))

test('a few accepts are sent at a time, in order, and the rest wait', async () => {
  const { sent, settle, states } = accepts(6)
  expect(sent).toEqual([1, 2, 3, 4])
  expect(states().slice(3)).toEqual(['4 sending', '5 queued', '6 queued'])
  await settle(2)
  expect(sent).toEqual([1, 2, 3, 4, 5])
  await settle(5)
  expect(sent).toEqual([1, 2, 3, 4, 5, 6])
})

test('one that waits can be cancelled and is never sent; one that was sent cannot', async () => {
  const { sent, done, settle } = accepts(6)
  expect([answers.cancel(5), answers.cancel(1)]).toEqual([true, false])
  expect(await done[4]).toBeNull()
  await settle(1)
  await settle(2)
  expect(sent).toEqual([1, 2, 3, 4, 6])
})

test('closing the tab warns while any waits', async () => {
  const { settle } = accepts(5)
  expect(leaving()).toBe(true)
  await settle(1)
  expect(leaving()).toBe(false)
})

test('failures are kept for whoever is not on the page, and not once it is open', async () => {
  fakeServer({ 'GET /api/ingredients/1': 500, 'GET /api/ingredients/2': 500, 'GET /api/ingredients/3': 500 })
  const { settle } = accepts(3)
  await settle(1, false)
  await settle(2, false)
  expect(answers.getSnapshot().missed.map(({ name }) => name)).toEqual(['Food 1', 'Food 2'])
  const leave = answers.attend(() => {})
  await settle(3, false)
  expect(answers.getSnapshot().missed).toEqual([])
  leave()
})

test('one accepted from a sheet goes before those that wait', async () => {
  const { sent, settle } = accepts(6)
  void sendOne(400, sent, 9, true)
  await settle(1)
  expect(sent.slice(0, 5)).toEqual([1, 2, 3, 4, 9])
})

test.each([
  [500, true],
  [504, true],
  [422, false],
])('answered %i with the ingredient unreadable: that it can’t be told is %s', async (status, unsure) => {
  fakeServer({ 'GET /api/ingredients/9': 500 })
  expect(await sendOne(status)).toMatchObject({ outcome: 'save', unsure, now: null })
})

test('an answer asked for before another came is dropped, and the ingredient is read again', async () => {
  const food = (name: string) => ingredient({ id: 1, name })
  const calls = fakeServer({ 'GET /api/ingredients/1': { body: food('Now') } })
  const heard: (string | undefined)[] = []
  answers.attend((result) => result && heard.push(result.now?.name))
  const { settle } = accepts(1)
  const asked = answers.mark()
  await settle(1)
  answers.heard(food('Old'), asked)
  await vi.waitFor(() => expect(heard).toEqual(['Food 1', 'Now']))
  answers.heard(food('Newer'), answers.mark())
  expect([heard.at(-1), calls.length]).toEqual(['Newer', 1])
})
