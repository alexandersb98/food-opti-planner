import { api, quietApi } from '../../api/client'
import { errorType } from '../../api/errors'
import type { FoundProducts } from '../../api/types'
import { ingredientsList } from './sharedLists'
import { createState, type Readable } from './state'

// Runs that ask the store about many products: small calls after each other,
// each of which the server stores before it answers. They live outside any
// page, so that they go on while the user moves about the app; closing the
// tab ends one after the call on its way. What a call sends is a parameter,
// as Find products and Refresh prices differ only in that.
//
// The server lets one call at a time ask the store, so the runs of this tab
// take turns, and one that meets another tab's gives way. A run that nobody
// waits for takes its turns call by call, so that others go before the rest
// of it.

/** What every call of a run answers. */
export interface RunAnswer {
  done: number
  /** What couldn't be read, to be skipped from now on. */
  failed: number[]
  /** Without what failed or was skipped: at 0 the run is over. */
  remaining: number
  /** Why the run must end, or null. */
  stopped: string | null
}

/** One call: without what failed so far, and after the `last` answer. */
export type RunCall<A extends RunAnswer> = (skip: number[], last: A | null) => Promise<{ data?: A; error?: unknown; response: Response }>

/** How a run ended. `stopped`: by the user. */
export type RunEnd =
  | 'finished'
  | 'stopped'
  | 'ai_limit'
  | 'ai_failed'
  | 'unreachable'
  | 'blocked'
  | 'unreadable'
  | 'already_running'
  | 'store_not_configured'
  | 'ai_not_configured'
  | 'signed_out'
  | 'lost'
  | 'error'

const STOPS: readonly string[] = ['ai_limit', 'ai_failed', 'unreachable', 'blocked', 'unreadable']
const REFUSALS: readonly string[] = ['already_running', 'store_not_configured', 'ai_not_configured']
/** Ends that leave open what became of the last call, or of another's. */
const UNSURE: readonly RunEnd[] = ['already_running', 'lost', 'error']

export interface RunState<A extends RunAnswer> {
  /** `waiting`: for another search to end, with no call on its way.
   * `stopping`: the call on its way is the last. */
  phase: 'idle' | 'waiting' | 'running' | 'stopping'
  answers: readonly A[]
  /** The answers of a run it took over from. What they did is in `done`. */
  before: readonly A[]
  done: number
  failed: readonly number[]
  /** Null until the first answer. */
  remaining: number | null
  /** Milliseconds the answered calls took. */
  worked: number
  /** How the last run ended, kept until the next one. */
  end: RunEnd | null
  /** Whether the server may still have been storing something at the end:
   * then `remaining` can be out of date, and the products are read again. */
  unsure: boolean
}

export interface Run<A extends RunAnswer> extends Readable<RunState<A>> {
  /** Gives how it ended, or null when it was running already. `before`, asked
   * when its turn comes: the answers of a run it takes over from. */
  start: (call: RunCall<A>, before?: () => readonly A[]) => Promise<RunEnd | null>
  /** Ends it after the call on its way, which can't be taken back. */
  stop: () => void
  /** For tests. */
  reset: () => void
}

/** ms between tries while another tab, or a Search again, holds the server.
 * Such a try costs nothing. */
export const BUSY_WAIT = 3000
/** ms after which it is another run, not one short search. By the clock, as
 * the server itself holds a search for a while before it says that it is busy. */
const BUSY_FOR = 60_000
/** Calls in a row that may come to nothing, as when what they took was
 * answered by hand meanwhile. */
const EMPTY_CALLS = 1

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** ms after an unsure end until the products are read once more. */
export const LATER = 30_000

/** Goes up whenever the products are to be read again: after each answer and
 * each end of any run, and a while after an unsure end. */
const answers = createState(0)
export const answered: Readable<number> = answers
const heard = () => answers.set(answers.getSnapshot() + 1)

/** The runs of this tab that are going on or waiting, and the last one's end. */
let line = { length: 0, last: Promise.resolve() as Promise<unknown> }

/** Does `work` when the runs before it in this tab are over. */
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const joined = line
  joined.length += 1
  const mine = (joined.length > 1 ? joined.last.then(work) : work()).finally(() => {
    joined.length -= 1
  })
  joined.last = mine.catch(() => {})
  return mine
}

/** The ends that say that the store itself is in trouble. */
const STORE_TROUBLE: readonly RunEnd[] = ['unreachable', 'blocked', 'unreadable']
/** The last such end of any run in this tab. */
let trouble: { end: RunEnd } | null = null

/** `callByCall`: it lets other runs in between its calls, and ends as they did
 * when one of them met trouble at the store. */
export function createRun<A extends RunAnswer>({ callByCall = false } = {}): Run<A> {
  const empty: RunState<A> = { phase: 'idle', answers: [], before: [], done: 0, failed: [], remaining: null, worked: 0, end: null, unsure: false }
  const state = createState(empty)
  // Names the run, so that one that was ended or forgotten changes nothing.
  let current = 0
  let later: ReturnType<typeof setTimeout> | undefined
  const now = state.getSnapshot

  function finish(end: RunEnd, unsure = false): RunEnd {
    current += 1
    if (STORE_TROUBLE.includes(end) && !isDone({ ...now(), end })) trouble = { end }
    state.update({ phase: 'idle', end, unsure })
    if (end !== 'signed_out') heard()
    if (unsure) later = setTimeout(heard, LATER)
    return end
  }

  async function go(call: RunCall<A>, mine: number): Promise<RunEnd | null> {
    const isMine = () => mine === current
    const known = trouble
    let last: A | null = null
    let busySince: number | null = null
    let empties = 0
    async function next(): Promise<Sent<A> | null> {
      // It may have been ended while others had their turn.
      if (!isMine()) return null
      if (callByCall && trouble && trouble !== known) return { answer: null, took: 0, end: trouble.end }
      state.update({ phase: 'running' })
      return send(call, [...now().failed], last)
    }
    while (isMine()) {
      if (callByCall && line.length > 0) state.update({ phase: 'waiting' })
      const sent = await (callByCall ? inTurn(next) : next())
      if (!sent || !isMine()) return null
      const { answer, took, end } = sent
      if (end !== null) {
        if (end === 'already_running') busySince ??= Date.now()
        if (end !== 'already_running' || !last || Date.now() - busySince! > BUSY_FOR) return finish(end, UNSURE.includes(end))
        if (now().phase === 'stopping') return finish('stopped', true)
        state.update({ phase: 'waiting' })
        await sleep(BUSY_WAIT)
        continue
      }
      busySince = null
      empties = answer.done + answer.failed.length > 0 ? 0 : empties + 1
      last = answer
      state.update({
        answers: [...now().answers, answer],
        done: now().done + answer.done,
        failed: [...now().failed, ...answer.failed],
        remaining: answer.remaining,
        worked: now().worked + took,
      })
      const over = endOf(answer) ?? (now().phase === 'stopping' ? 'stopped' : empties > EMPTY_CALLS ? 'error' : null)
      if (over) return finish(over)
      heard()
    }
    return null
  }

  return {
    subscribe: state.subscribe,
    getSnapshot: now,
    async start(call, before) {
      if (now().phase !== 'idle') return null
      const mine = ++current
      clearTimeout(later)
      state.set({ ...empty, phase: line.length > 0 ? 'waiting' : 'running' })
      const end = await (callByCall
        ? go(call, mine)
        : inTurn(() => {
            const taken = before?.() ?? []
            if (mine === current && taken.length > 0) state.update({ before: taken, done: sum(taken.map((answer) => answer.done)) })
            return go(call, mine)
          }))
      // Null: `stop` ended it while it waited.
      return end ?? (mine + 1 === current ? now().end : null)
    },
    stop() {
      if (now().phase === 'waiting') finish('stopped', true)
      else if (now().phase === 'running') state.update({ phase: 'stopping' })
    },
    reset() {
      current += 1
      clearTimeout(later)
      state.set(empty)
    },
  }
}

const sum = (numbers: readonly number[]) => numbers.reduce((total, n) => total + n, 0)

/** Whether a run left nothing to do: then a last answer that couldn't be read
 * stopped nothing. */
export const isDone = ({ end, done, remaining }: RunState<RunAnswer>) => end === 'finished' || (end === 'unreadable' && done > 0 && !remaining)

function endOf({ stopped, remaining }: RunAnswer): RunEnd | null {
  if (stopped) return STOPS.includes(stopped) ? (stopped as RunEnd) : 'error'
  return remaining === 0 ? 'finished' : null
}

type Sent<A> = { answer: A; took: number; end: null } | { answer: null; took: 0; end: RunEnd }

/** How many calls of this tab's runs are on their way: while there are any,
 * the server lets a Search again wait. */
const asking = createState(0)
export const underWay: Readable<number> = asking

async function send<A extends RunAnswer>(call: RunCall<A>, skip: number[], last: A | null): Promise<Sent<A>> {
  const sentAt = Date.now()
  asking.set(asking.getSnapshot() + 1)
  try {
    const { data, error, response } = await call(skip, last)
    if (data) return { answer: data, took: Date.now() - sentAt, end: null }
    const type = errorType(error)
    const refusal = type && REFUSALS.includes(type) ? (type as RunEnd) : null
    return { answer: null, took: 0, end: response.status === 401 ? 'signed_out' : (refusal ?? 'error') }
  } catch {
    // The server may have got it all the same, and then finishes and stores it.
    return { answer: null, took: 0, end: 'lost' }
  } finally {
    asking.set(Math.max(0, asking.getSnapshot() - 1)) // after `reset` it may be 0
  }
}

/** How long the rest takes at the pace so far, or null when that isn't known. */
export function secondsLeft({ worked, answers, failed, remaining }: RunState<RunAnswer>): number | null {
  const taken = sum(answers.map((answer) => answer.done)) + failed.length
  return remaining === null || taken === 0 ? null : (worked / 1000 / taken) * remaining
}

/** What to tell those who listen instead of look: the progress at the first
 * answer and at each quarter after it, so a long run doesn't talk all the time.
 * `before`: what was done by a run it took over from. */
export function milestone(answers: readonly RunAnswer[], before = 0): { done: number; total: number } | null {
  let said: { done: number; total: number } | null = null
  let quarter = -1
  let done = before
  let taken = before
  for (const answer of answers) {
    done += answer.done
    taken += answer.done + answer.failed.length
    const total = taken + answer.remaining
    const at = total === 0 ? 4 : Math.floor((4 * taken) / total)
    if (at > quarter) {
      quarter = at
      said = { done, total }
    }
  }
  return said
}

// --- Find products --------------------------------------------------------------

const find = (ingredient_ids: number[] | null): RunCall<FoundProducts> => (skip) => api.POST('/api/products/find', { body: { ingredient_ids, skip } })
const findQuietly = (ingredient_ids: number[]): RunCall<FoundProducts> => (skip) =>
  quietly(() => quietApi.POST('/api/products/find', { body: { ingredient_ids, skip } }))

/** Makes a call of a run that the user doesn't know of, through `quietApi`.
 * The ingredients that are held are asked for again if any may have changed. */
export async function quietly<T extends { data?: RunAnswer; response: Response }>(call: () => Promise<T>): Promise<T> {
  let mayHaveChanged = true
  try {
    const answer = await call()
    mayHaveChanged = answer.data ? answer.data.done > 0 : answer.response.status >= 500
    return answer
  } finally {
    if (mayHaveChanged) ingredientsList.invalidate()
  }
}

/** The run the user starts and sees on the Products page. */
export const findRun = createRun<FoundProducts>()

/** Searches for every ingredient that was never searched for, or for some. */
export const findProducts = (ids: number[] | null = null) => findRun.start(find(ids))

/** ms a new ingredient waits for others to share its call with. */
export const NEW_WAIT = 2000
const newRun = createRun<FoundProducts>()
let news: number[] = []
let newTimer: ReturnType<typeof setTimeout> | undefined
let sending = false

/** Searches for an ingredient in the background: one that was just made, or
 * whose product is no longer sold. Nothing is said if that fails: the next run
 * takes the ingredient. */
export function findNew(id: number) {
  news.push(id)
  clearTimeout(newTimer)
  newTimer = setTimeout(() => void sendNew(), NEW_WAIT)
}

async function sendNew() {
  if (sending) return // those that came meanwhile are taken below
  sending = true
  while (news.length > 0) {
    const ids = news
    news = []
    if (await canFind()) await newRun.start(findQuietly(ids))
  }
  sending = false
}

/** What the server says it has: nothing, when it doesn't answer. */
export async function serverHas(): Promise<{ ai: boolean; store: boolean }> {
  try {
    const { data } = await api.GET('/api/health')
    return { ai: data?.ai_configured === true, store: data?.store_configured === true }
  } catch {
    return { ai: false, store: false }
  }
}

/** Whether the server can find products: that takes both AI and the store. */
export async function canFind(): Promise<boolean> {
  const has = await serverHas()
  return has.ai && has.store
}

/** For tests: nothing running, nothing waiting. */
export function reset() {
  clearTimeout(newTimer)
  news = []
  sending = false
  line = { length: 0, last: Promise.resolve() }
  trouble = null
  asking.set(0)
  findRun.reset()
  newRun.reset()
}
