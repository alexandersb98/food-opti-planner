import { api } from '../../api/client'
import { errorType } from '../../api/errors'
import type { FoundProducts } from '../../api/types'
import { createState, type Readable } from './state'

// Runs that ask the store about many products: small calls after each other,
// each of which the server stores before it answers. They live outside any
// page, so that they go on while the user moves about the app; closing the
// tab ends one after the call on its way. What a call sends is a parameter,
// as Find products and Refresh prices differ only in that.
//
// The server lets one call at a time ask the store, so the runs of this tab
// take turns, and one that meets another tab's gives way.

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
  /** Gives how it ended, or null when it was running already. */
  start: (call: RunCall<A>) => Promise<RunEnd | null>
  /** Ends it after the call on its way, which can't be taken back. */
  stop: () => void
  /** For tests. */
  reset: () => void
}

/** ms between tries while another tab, or a Search again, holds the server.
 * Such a try costs nothing. */
export const BUSY_WAIT = 3000
/** After about a minute it is another run, not one short search. */
const BUSY_TRIES = 20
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

export function createRun<A extends RunAnswer>(): Run<A> {
  const empty: RunState<A> = { phase: 'idle', answers: [], done: 0, failed: [], remaining: null, worked: 0, end: null, unsure: false }
  const state = createState(empty)
  // Names the run, so that one that was ended or forgotten changes nothing.
  let current = 0
  let later: ReturnType<typeof setTimeout> | undefined
  const now = state.getSnapshot

  function finish(end: RunEnd, unsure = false): RunEnd {
    current += 1
    state.update({ phase: 'idle', end, unsure })
    if (end !== 'signed_out') heard()
    if (unsure) later = setTimeout(heard, LATER)
    return end
  }

  async function go(call: RunCall<A>, mine: number): Promise<RunEnd | null> {
    const isMine = () => mine === current
    let last: A | null = null
    let busy = 0
    let empties = 0
    while (isMine()) {
      state.update({ phase: 'running' })
      const { answer, took, end }: Sent<A> = await send(call, [...now().failed], last)
      if (!isMine()) return null
      if (end !== null) {
        if (end !== 'already_running' || !last || ++busy > BUSY_TRIES) return finish(end, UNSURE.includes(end))
        if (now().phase === 'stopping') return finish('stopped', true)
        state.update({ phase: 'waiting' })
        await sleep(BUSY_WAIT)
        continue
      }
      busy = 0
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
    async start(call) {
      if (now().phase !== 'idle') return null
      const mine = ++current
      clearTimeout(later)
      state.set({ ...empty, phase: line.length > 0 ? 'waiting' : 'running' })
      const end = await inTurn(() => go(call, mine))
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

function endOf({ stopped, remaining }: RunAnswer): RunEnd | null {
  if (stopped) return STOPS.includes(stopped) ? (stopped as RunEnd) : 'error'
  return remaining === 0 ? 'finished' : null
}

type Sent<A> = { answer: A; took: number; end: null } | { answer: null; took: 0; end: RunEnd }

async function send<A extends RunAnswer>(call: RunCall<A>, skip: number[], last: A | null): Promise<Sent<A>> {
  const sentAt = Date.now()
  try {
    const { data, error, response } = await call(skip, last)
    if (data) return { answer: data, took: Date.now() - sentAt, end: null }
    const type = errorType(error)
    const refusal = type && REFUSALS.includes(type) ? (type as RunEnd) : null
    return { answer: null, took: 0, end: response.status === 401 ? 'signed_out' : (refusal ?? 'error') }
  } catch {
    // The server may have got it all the same, and then finishes and stores it.
    return { answer: null, took: 0, end: 'lost' }
  }
}

/** How long the rest takes at the pace so far, or null when that isn't known. */
export function secondsLeft({ worked, done, failed, remaining }: RunState<RunAnswer>): number | null {
  const taken = done + failed.length
  return remaining === null || taken === 0 ? null : (worked / 1000 / taken) * remaining
}

/** What to tell those who listen instead of look: the progress at the first
 * answer and at each quarter after it, so a long run doesn't talk all the time. */
export function milestone(answers: readonly RunAnswer[]): { done: number; total: number } | null {
  let said: { done: number; total: number } | null = null
  let quarter = -1
  let done = 0
  let taken = 0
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
    if (await canFind()) await newRun.start(find(ids))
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
  findRun.reset()
  newRun.reset()
}
