import type { Ingredient, IngredientProduct, ProductHit, ReviewIngredient } from '../../api/types'
import { carryOut, readIngredient, type Aftermath, type Call, type Outcome } from './productWrite'
import { createState } from './state'

// The answers given on the Products page, on their way to the server. They
// live outside the page, so that they go on while the user is elsewhere in
// the app. An accept makes the server wait for the store, which it asks at
// most once a second, so only a few are sent at a time and the rest wait
// here; one that waits can still be cancelled.

/** What the server says of an ingredient that the page needs. */
export type Food = ReviewIngredient

/** How an ingredient stands on the page when it isn't open for an answer. */
export type Answer =
  | { kind: 'accepted'; product: ProductHit | IngredientProduct }
  | { kind: 'none' }
  /** `earlier`: marked before the page was opened. */
  | { kind: 'noProduct'; earlier?: boolean }
  /** Someone else answered it, so there is nothing to undo here. */
  | { kind: 'settled' }
  /** What `check` was about may or may not be stored; or, `moved`, the
   * ingredient left the server's lists for a reason not known. */
  | { kind: 'unsure'; check: Check; moved?: boolean }
  | { kind: 'deleted' }

/** A change of how an ingredient is answered, and how to tell from the
 * ingredient whether it was stored. */
export interface Check {
  id: number
  /** The ingredient as it was before the answer: what an undo goes back to. */
  food: Food
  was: Answer | null
  /** Null: an undo. */
  meant: Answer | null
  stored: NonNullable<Aftermath['stored']>
}
export interface Write extends Check {
  exists?: Aftermath['exists']
  call: Call
  /** An accept, which waits for the store. */
  slow?: boolean
}

export interface Writing {
  write: Check
  state: 'queued' | 'sending' | 'checking'
}

/** What is known of an ingredient after a change, or a mere reading (no `write`). */
export interface Result {
  id: number
  write: Check | null
  outcome: Outcome
  unsure: boolean
  now: Ingredient | null
  deleted: boolean
}

export interface ReviewAnswers {
  /** The change on its way for an ingredient, by the ingredient's id. */
  writing: ReadonlyMap<number, Writing>
  /** The changes that failed while the page was not open to say so. */
  missed: readonly { name: string; unsure: boolean }[]
}

/** How many accepts are sent at a time. */
export const AT_ONCE = 4

const state = createState<ReviewAnswers>({ writing: new Map(), missed: [] })

interface Queued {
  write: Write
  done: (result: Result | null) => void
}
let queue: Queued[] = []
let slowNow = 0
let page: ((result: Result | null) => void) | null = null
let results = new Map<number, { at: number; result: Result }>()
let clock = 0
// Counts the resets, so that an answer from before one changes nothing.
let life = 0

export const subscribe = state.subscribe
export const getSnapshot = state.getSnapshot

function setWriting(id: number, writing: Writing | null) {
  const next = new Map(state.getSnapshot().writing)
  if (writing) next.set(id, writing)
  else next.delete(id)
  state.update({ writing: next })
}

/** Sends a change; one per ingredient at a time. `first`: before the others
 * that wait. Gives what came of it, or null when it was not sent (another is
 * on its way) or was cancelled. */
export function send(write: Write, { first = false } = {}): Promise<Result | null> {
  if (state.getSnapshot().writing.has(write.id)) return Promise.resolve(null)
  return new Promise((done) => {
    if (first) queue.unshift({ write, done })
    else queue.push({ write, done })
    setWriting(write.id, { write, state: 'queued' })
    pump()
    page?.(null)
  })
}

/** Takes back a change that still waits. False when it was sent already. */
export function cancel(id: number): boolean {
  const waiting = queue.find(({ write }) => write.id === id)
  if (!waiting) return false
  queue = queue.filter((other) => other !== waiting)
  setWriting(id, null)
  warnOfWaiting()
  waiting.done(null)
  page?.(null)
  return true
}

function pump() {
  for (const next of [...queue]) {
    if (next.write.slow && slowNow >= AT_ONCE) continue
    queue = queue.filter((other) => other !== next)
    void carry(next)
  }
  warnOfWaiting()
}

async function carry({ write, done }: Queued) {
  const mine = life
  if (write.slow) slowNow += 1
  setWriting(write.id, { write, state: 'sending' })
  let deleted = false
  const carried = await carryOut(write.call, write, async () => {
    const read = await readIngredient(write.id)
    deleted = read.deleted
    return read.now
  })
  if (mine !== life) return
  if (write.slow) slowNow -= 1
  const result = { id: write.id, write, ...carried, deleted }
  if (!page && !deleted && (carried.unsure || carried.outcome !== null)) {
    state.update({ missed: [...state.getSnapshot().missed, { name: write.food.name, unsure: carried.unsure }] })
  }
  finish(result)
  done(result)
}

function finish(result: Result) {
  setWriting(result.id, null)
  pump()
  publish(result)
}

function publish(result: Result) {
  const last = results.get(result.id)?.result
  // A mere reading doesn't take away what is known of the answer before it.
  const known = result.write || !last ? result : { ...last, now: result.now ?? last.now, deleted: result.deleted }
  results.set(result.id, { at: ++clock, result: known })
  page?.(result)
}

/** Reads an ingredient whose change couldn't be told, to know now. */
export async function check(write: Check) {
  if (state.getSnapshot().writing.has(write.id)) return
  const mine = life
  setWriting(write.id, { write, state: 'checking' })
  page?.(null)
  const read = await readIngredient(write.id)
  if (mine !== life) return
  const stored = read.now !== null && write.stored(read.now) === true
  finish({ id: write.id, write, outcome: stored ? null : 'save', unsure: !read.now, ...read })
}

const isKnownSince = (id: number, at: number) => (results.get(id)?.at ?? 0) > at

/** Reads an ingredient that may have changed, for the page. */
export async function reread(id: number): Promise<Ingredient | null> {
  const mine = life
  let at: number
  let read: Awaited<ReturnType<typeof readIngredient>>
  do {
    at = clock
    read = await readIngredient(id)
    // What came meanwhile may be newer than this: then read it once more.
  } while (mine === life && isKnownSince(id, at))
  if (mine === life && (read.now || read.deleted)) publish({ id, write: null, outcome: null, unsure: false, ...read })
  return read.now
}

/** The ingredient as another call answered it, sent at the mark `asked`. If
 * something else came of the ingredient since, or is on its way, which of the
 * two is newer can't be told: then it is read. */
export function heard(now: Ingredient, asked = clock) {
  if (isKnownSince(now.id, asked) || state.getSnapshot().writing.has(now.id)) {
    void reread(now.id)
    return
  }
  publish({ id: now.id, write: null, outcome: null, unsure: false, now, deleted: false })
}

/** The open page hears of every change here: with what came of one, or null
 * when one was sent or cancelled. It says itself what failed. */
export function attend(listener: (result: Result | null) => void) {
  page = listener
  if (state.getSnapshot().missed.length > 0) state.update({ missed: [] })
  return () => {
    if (page === listener) page = null
  }
}

/** For `since` and `heard`: now. Taken before the server is asked. */
export const mark = () => clock

/** What came after a mark, which a list asked for then may not have. */
export const since = (at: number) => [...results.values()].filter((r) => r.at > at).map((r) => r.result)

// Closing the tab would lose what still waits.
let warning = false
function warn(event: BeforeUnloadEvent) {
  event.preventDefault()
}
function warnOfWaiting() {
  if (warning === queue.length > 0) return
  warning = !warning
  if (warning) window.addEventListener('beforeunload', warn)
  else window.removeEventListener('beforeunload', warn)
}

/** For tests: nothing sent, nothing waiting. */
export function reset() {
  life += 1
  queue = []
  slowNow = 0
  results = new Map()
  page = null
  warnOfWaiting()
  state.set({ writing: new Map(), missed: [] })
}
