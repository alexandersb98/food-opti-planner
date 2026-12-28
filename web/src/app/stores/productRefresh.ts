import { api, quietApi } from '../../api/client'
import type { ProductsRefreshed } from '../../api/types'
import { canFind, createRun, findNew, findProducts, serverHas, type RunEnd } from './productRun'
import { ingredientsList } from './sharedLists'

// Reading the accepted products' pages again, for today's prices: those over
// 7 days old, quietly, when the app is opened; all of them with Refresh
// prices. Both are runs of small calls (`productRun`), and take turns with
// Find products.

/** The run the user starts and sees on the Products page. */
export const refreshRun = createRun<ProductsRefreshed>()
/** The one of opening the app, which is shown nowhere. */
const quietRun = createRun<ProductsRefreshed>()

/** The server's age at which a price is due, for the quiet run's start: its
 * cutoff is this long before that. */
const MAX_AGE = 7 * 24 * 3600_000

// --- on opening the app ---------------------------------------------------------

/** ms the page that was opened has the server to itself. */
export const OPEN_WAIT = 2000
/** ms the store is left alone by itself after trouble with it; and ms after
 * which Refresh prices starts over instead of going on. */
export const LEAVE_ALONE = 3600_000
const TROUBLE_KEY = 'planner.refreshTrouble.v1'
/** What trying again on every page load would only repeat. A lost connection
 * is the phone's trouble, and another tab's run is none. */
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
  if (hadTroubleLately() || !(await serverHas()).store) return
  const end = await quietRun.start(async (skip, last) => {
    let mayHaveChanged = true
    try {
      const answer = await quietApi.POST('/api/products/refresh', { body: { force: false, cutoff: last?.cutoff ?? null, skip } })
      mayHaveChanged = answer.data ? answer.data.done > 0 : answer.response.status >= 500
      return answer
    } finally {
      if (mayHaveChanged) ingredientsList.invalidate()
    }
  })
  const { answers, failed } = quietRun.getSnapshot()
  if (TROUBLE.includes(end) || failed.length > 0) rememberTrouble()
  owe(answers)
  if (isReadyToFind(end)) for (const id of takeOwed()) findNew(id)
}

/** Shared by the tabs, and still there after the page is loaded again. */
function hadTroubleLately(): boolean {
  try {
    const since = Date.now() - Number(localStorage.getItem(TROUBLE_KEY) ?? NaN)
    return since >= 0 && since < LEAVE_ALONE
  } catch {
    return false // storage blocked
  }
}
function rememberTrouble() {
  try {
    localStorage.setItem(TROUBLE_KEY, String(Date.now()))
  } catch {
    // storage blocked: the next page load tries again
  }
}

// --- Refresh prices -------------------------------------------------------------

let startedAt = 0

/** Reads all accepted products again. What was read since `goOnFrom` is left
 * out. Gives how it ended, or null when it was running already. */
export async function refreshPrices(): Promise<RunEnd | null> {
  if (refreshRun.getSnapshot().phase !== 'idle') return null
  const from = goOnFrom()
  startedAt = Date.now()
  const end = await refreshRun.start((skip, last) =>
    api.POST('/api/products/refresh', { body: { force: true, cutoff: last?.cutoff ?? from(), skip } }),
  )
  owe(refreshRun.getSnapshot().answers)
  if (isReadyToFind(end) && owed.size > 0 && (await canFind())) void findProducts(takeOwed())
  return end
}

/** The time after which products count as read, asked when it is this run's
 * turn; null: now. The quiet run gives way, and what it read isn't read again.
 * Nor is what the last Refresh prices read before it was stopped. */
function goOnFrom(): () => string | null {
  if (quietRun.getSnapshot().phase !== 'idle') {
    quietRun.stop()
    return () => {
      const cutoff = quietRun.getSnapshot().answers[0]?.cutoff
      return cutoff ? new Date(Date.parse(cutoff) + MAX_AGE).toISOString() : null
    }
  }
  const { end, answers, remaining } = refreshRun.getSnapshot()
  const isCutShort = end !== 'finished' && !!remaining && Date.now() - startedAt < LEAVE_ALONE
  const cutoff = isCutShort ? (answers[0]?.cutoff ?? null) : null
  return () => cutoff
}

// --- replacements ---------------------------------------------------------------

/** The ingredients whose default was found to be no longer sold, until they
 * are searched for. The server names them once. */
let owed = new Set<number>()

function owe(answers: readonly ProductsRefreshed[]) {
  for (const id of answers.flatMap((answer) => answer.rematch)) owed.add(id)
}
function takeOwed(): number[] {
  const ids = [...owed]
  owed = new Set()
  return ids
}
/** Not after Stop, and not when the store just failed: a search asks the AI
 * first, which would be for nothing. They then wait as never searched for. */
const isReadyToFind = (end: RunEnd | null) => end === 'finished' || end === 'unreadable'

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
  try {
    localStorage.removeItem(TROUBLE_KEY)
  } catch {
    // storage blocked: nothing was remembered
  }
}
