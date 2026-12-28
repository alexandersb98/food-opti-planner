import { api, quietApi } from '../../api/client'
import type { ProductsRefreshed } from '../../api/types'
import { canFind, createRun, findNew, findProducts, isDone, quietly, serverHas, type RunEnd } from './productRun'

// Reading the accepted products' pages again, for today's prices: those over
// 7 days old, quietly, when the app is opened; all of them with Refresh
// prices. Both are runs of small calls (`productRun`), and take turns with
// Find products.

/** The run the user starts and sees on the Products page. */
export const refreshRun = createRun<ProductsRefreshed>()
/** The one of opening the app, which is shown nowhere. Find products goes
 * before the rest of it. */
const quietRun = createRun<ProductsRefreshed>({ callByCall: true })

/** The server's age at which a price is due, for the quiet run's start: its
 * cutoff is this long before that. */
const MAX_AGE = 7 * 24 * 3600_000

// --- on opening the app ---------------------------------------------------------

/** ms the page that was opened has the server to itself. */
export const OPEN_WAIT = 2000
/** ms the store is left alone by itself after trouble with it; and ms after
 * which Refresh prices starts over instead of going on. */
export const LEAVE_ALONE = 3600_000
export const TROUBLE_KEY = 'planner.refreshTrouble.v1'
/** ms it is left alone after a call whose end nobody saw, as when the page is
 * loaded again and again: the server makes each of them all the same. */
export const UNENDED = 600_000
export const STARTED_KEY = 'planner.refreshStarted.v1'
/** What trying again on every page load would only repeat. A lost connection
 * is the phone's trouble, or the page being closed, and leaves it at the
 * shorter time; another tab's run is none. */
const TROUBLE: readonly (RunEnd | null)[] = ['unreachable', 'blocked', 'unreadable', 'error']

// Once per visit, however often the shell comes and goes.
let wasOpened = false

/** The app was opened, by someone logged in: refreshes what is due, in the
 * background and without a word. Gives the call that takes it back. */
export function opened(): () => void {
  if (wasOpened) return () => {}
  const timer = setTimeout(() => {
    wasOpened = true
    void refreshQuietly()
  }, OPEN_WAIT)
  return () => clearTimeout(timer)
}

async function refreshQuietly() {
  if (isWithin(TROUBLE_KEY, LEAVE_ALONE) || isWithin(STARTED_KEY, UNENDED) || !(await serverHas()).store) return
  let mark: string | null = null
  const end = await quietRun.start((skip, last) => {
    mark = remember(STARTED_KEY)
    return owing(quietly(() => quietApi.POST('/api/products/refresh', { body: { force: false, cutoff: last?.cutoff ?? null, skip } })))
  })
  const { failed } = quietRun.getSnapshot()
  if (TROUBLE.includes(end) || failed.length > 0) remember(TROUBLE_KEY)
  if (end !== 'lost') forgetMark(STARTED_KEY, mark)
  if (isDone(quietRun.getSnapshot())) for (const id of takeOwed().slice(0, MAX_UNASKED)) findNew(id)
}

// The marks are shared by the tabs, and still there after the page is loaded again.

function isWithin(key: string, ms: number): boolean {
  try {
    const since = Date.now() - Number(localStorage.getItem(key) ?? NaN)
    return since >= 0 && since < ms
  } catch {
    return false // storage blocked
  }
}
/** Stores that it is now, and gives what was stored. */
function remember(key: string): string {
  const now = String(Date.now())
  try {
    localStorage.setItem(key, now)
  } catch {
    // storage blocked: the next page load tries again
  }
  return now
}
/** Unless another tab has stored its own since. */
function forgetMark(key: string, mark: string | null) {
  try {
    if (localStorage.getItem(key) === mark) localStorage.removeItem(key)
  } catch {
    // storage blocked: nothing was remembered
  }
}

// --- Refresh prices -------------------------------------------------------------

let startedAt = 0

/** Reads all accepted products again. What was read since `goOnFrom` is left
 * out. Gives how it ended, or null when it was running already. */
export async function refreshPrices(): Promise<RunEnd | null> {
  if (refreshRun.getSnapshot().phase !== 'idle') return null
  const { from, before } = goOnFrom()
  startedAt = Date.now()
  const end = await refreshRun.start(
    (skip, last) => owing(api.POST('/api/products/refresh', { body: { force: true, cutoff: last?.cutoff ?? from(), skip } })),
    before,
  )
  if (isDone(refreshRun.getSnapshot()) && owed.size > 0 && (await canFind())) void findProducts(takeOwed())
  return end
}

/** `from`: the time after which products count as read; null: now. The quiet
 * run gives way, and what it read (`before`) isn't read again, but counts.
 * Nor is what the last Refresh prices read before it was stopped. Both are
 * asked when it is this run's turn. */
function goOnFrom(): { from: () => string | null; before?: () => readonly ProductsRefreshed[] } {
  if (quietRun.getSnapshot().phase !== 'idle') {
    quietRun.stop()
    const before = () => quietRun.getSnapshot().answers
    return {
      before,
      from: () => {
        const cutoff = before()[0]?.cutoff
        return cutoff ? new Date(Date.parse(cutoff) + MAX_AGE).toISOString() : null
      },
    }
  }
  const { end, answers, remaining } = refreshRun.getSnapshot()
  const isCutShort = end !== 'finished' && !!remaining && Date.now() - startedAt < LEAVE_ALONE
  const cutoff = isCutShort ? (answers[0]?.cutoff ?? null) : null
  return { from: () => cutoff }
}

// --- replacements ---------------------------------------------------------------

/** How many are searched for that nobody asked for: each ten take two of the
 * day's AI calls. The others wait as never searched for. */
const MAX_UNASKED = 20

/** The ingredients whose default was found to be no longer sold, until they
 * are searched for. The server names them once. They are when a run is done:
 * not after Stop, and not when the store just failed, as a search asks the AI
 * first, which would be for nothing. */
let owed = new Set<number>()

/** Takes them from each answer as it comes, so that a run that takes over has
 * those of the other, whenever that one ends. */
async function owing<T extends { data?: ProductsRefreshed }>(call: Promise<T>): Promise<T> {
  const answer = await call
  for (const id of answer.data?.rematch ?? []) owed.add(id)
  return answer
}
function takeOwed(): number[] {
  const ids = [...owed]
  owed = new Set()
  return ids
}

/** For tests: as after a page load, which keeps what is stored. */
export function forget() {
  wasOpened = false
  owed = new Set()
  startedAt = 0
  refreshRun.reset()
  quietRun.reset()
}

/** For tests: nothing running, nothing remembered. */
export function reset() {
  forget()
  for (const key of [TROUBLE_KEY, STARTED_KEY]) {
    try {
      localStorage.removeItem(key)
    } catch {
      // storage blocked: nothing was remembered
    }
  }
}
