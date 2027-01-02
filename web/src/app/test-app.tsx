import { cleanup, render } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter } from 'react-router'
import { afterEach } from 'vitest'
import { App } from './App'
import { routes } from './routes'
import * as planSetup from './stores/planSetup'
import * as solve from './stores/solve'
import { importDraftStore } from './stores/importDraft'
import * as reviewAnswers from './stores/reviewAnswers'
import { resetLabelRun } from './stores/labelRun'
import * as productRefresh from './stores/productRefresh'
import * as productRun from './stores/productRun'
import { preferencesStore } from './stores/preferences'
import { unitChangeQuestion } from './stores/unitChangeQuestion'
import { resetSharedLists } from './stores/sharedLists'
import { unitsStore } from './stores/units'
import { editionStore } from './stores/edition'
import { toastStore } from './shell/toast'

// The React app test harness: the app at a URL with a fake server. Tests
// drive it by roles and labels through the returned user-event instance.
export { fakeServer, unitRoutes, type FakeReply, type FakeServer } from '../test-server'

/** Puts each store back to its starting state, before every mount. Each
 * store adds one line here. */
const resetStores: Array<() => void> = [
  solve.reset,
  planSetup.reset,
  unitsStore.reset,
  preferencesStore.reset,
  resetSharedLists,
  unitChangeQuestion.reset,
  importDraftStore.reset,
  reviewAnswers.reset,
  productRun.reset,
  productRefresh.reset,
  resetLabelRun,
  editionStore.reset,
  toastStore.reset,
]

/** Keys the app asked for that have no message; a test that leaves any
 * fails. */
const missingMessages = new Set<string>()
const reportMissing = (key: string) => {
  missingMessages.add(key)
}

afterEach(cleanup)
afterEach(() => {
  const keys = [...missingMessages]
  missingMessages.clear()
  if (keys.length) throw new Error(`No message for: ${keys.join(', ')}`)
})

/** Render the whole React app at `path`, one of the app's own paths such
 * as "/recipes/3". */
export async function mountApp(path: string) {
  for (const reset of resetStores) reset()
  const router = createMemoryRouter(routes, { initialEntries: [path] })
  const user = userEvent.setup()
  const view = render(<App router={router} onMissingMessage={reportMissing} />)
  return { user, router, ...view }
}

/** A total as printed, its mark included: "38 kr + 2 unpriced". */
export function printedTotal(element: HTMLElement) {
  const copy = element.cloneNode(true) as HTMLElement
  copy.querySelectorAll('.visually-hidden').forEach((hidden) => hidden.remove())
  return copy.textContent
}

/** A total's amount alone, for tests that are not about its mark. */
export function totalAmount(element: HTMLElement) {
  return (element.querySelector('.total-mark-value') ?? element).textContent
}
