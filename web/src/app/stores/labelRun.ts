import { api } from '../../api/client'
import { errorType } from '../../api/errors'
import type { LabelRan } from '../../api/types'
import { createState, type Readable } from './state'

// The run that asks Jev a label's question about the foods that are due:
// small calls after each other, each of which the server stores before it
// answers. It lives outside any page, so that it goes on while the user moves
// about the app; closing the tab ends it after the call on its way.
//
// Not one of productRun's: those wait for each other, as they all ask the
// store, and have the products read again. One label is run at a time.

/** How a run ended. `stopped`: by the user. `bad_answers`: no answer of a
 * whole call fitted the question, which can be down to the foods left. */
export type LabelRunEnd =
  | 'finished'
  | 'stopped'
  | 'daily_limit'
  | 'key_refused'
  | 'unreachable'
  | 'question_refused'
  | 'bad_answers'
  | 'already_running'
  | 'label_gone'
  | 'signed_out'
  | 'lost'
  | 'error'

export interface LabelRunState {
  /** The label of the run, or of the last one; null before any. */
  labelId: number | null
  /** `stopping`: the call on its way is the last. */
  phase: 'idle' | 'running' | 'stopping'
  /** Whether it asks about all foods, not only those that are due. */
  again: boolean
  /** Foods answered. */
  done: number
  /** Foods skipped, as their answer didn't fit the question. */
  failed: number
  /** Without the skipped ones; null until the first answer. */
  remaining: number | null
  /** How the last run ended, kept until the next one. */
  end: LabelRunEnd | null
}

/** Calls in a row that may come to nothing: when the label is edited during
 * a call its answers can be lost, and the next call asks those foods again. */
const EMPTY_CALLS = 1

const none: LabelRunState = { labelId: null, phase: 'idle', again: false, done: 0, failed: 0, remaining: null, end: null }
const state = createState(none)
/** Names the run, so that one that was forgotten changes nothing. */
let current = 0

export const labelRun: Readable<LabelRunState> = state

/** Runs the label until nothing remains; with `again` on all foods anew. Does
 * nothing while a label is being run. */
export async function startLabelRun(labelId: number, { again }: { again: boolean }): Promise<void> {
  if (state.getSnapshot().phase !== 'idle') return
  const mine = ++current
  state.set({ ...none, labelId, again, phase: 'running' })
  const skip: number[] = []
  let before: string | null = null
  let empties = 0
  for (;;) {
    const answer = await ask(labelId, { again, before, skip: [...skip] })
    if (mine !== current) return
    if (typeof answer === 'string') return state.update({ phase: 'idle', end: answer })
    before = answer.before
    skip.push(...answer.failed)
    const so = state.getSnapshot()
    const done = so.done + answer.done
    empties = answer.done + answer.failed.length > 0 ? 0 : empties + 1
    const end = endOf(answer, done) ?? (so.phase === 'stopping' ? 'stopped' : empties > EMPTY_CALLS ? 'error' : null)
    state.update({ done, failed: skip.length, remaining: answer.remaining, ...(end ? { phase: 'idle', end } : {}) })
    if (end) return
  }
}

/** Ends the run after the call on its way, which can't be taken back. */
export function stopLabelRun() {
  if (state.getSnapshot().phase === 'running') state.update({ phase: 'stopping' })
}

/** For tests. */
export function resetLabelRun() {
  current += 1
  state.set(none)
}

function endOf({ stopped, remaining }: LabelRan, done: number): LabelRunEnd | null {
  // At the end there is nothing more to stop for: the last foods were skipped.
  if (stopped === 'bad_answers' && remaining === 0 && done > 0) return 'finished'
  return stopped ?? (remaining === 0 ? 'finished' : null)
}

/** One call: its answer, or why there is none. */
async function ask(labelId: number, body: { again: boolean; before: string | null; skip: number[] }): Promise<LabelRan | LabelRunEnd> {
  try {
    const { data, error, response } = await api.POST('/api/labels/{label_id}/run', { params: { path: { label_id: labelId } }, body })
    if (data) return data
    if (response.status === 401) return 'signed_out'
    if (response.status === 404) return 'label_gone'
    return errorType(error) === 'already_running' ? 'already_running' : 'error'
  } catch {
    // The server may have got it all the same, and then finishes and stores it.
    return 'lost'
  }
}
