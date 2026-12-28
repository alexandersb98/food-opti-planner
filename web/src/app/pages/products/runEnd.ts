import type { Food } from '../../stores/reviewAnswers'
import type { RunAnswer, RunEnd, RunState } from '../../stores/productRun'

// What the end of a run means for the page.

/** So few ingredients all go in one call, so one of them can hold up the others. */
const FEW = 10

/** Whether a run ended for something that went wrong. */
export const isBlocker = (end: RunEnd | null) => end !== null && end !== 'finished' && end !== 'stopped' && end !== 'already_running'

/** Whether the page lists what the run couldn't get, to be searched for one
 * at a time: another run would only meet the same trouble. */
export function listsRemaining({ end, done, failed, remaining }: RunState<RunAnswer>): boolean {
  if (end === 'ai_failed' && (remaining ?? Infinity) <= FEW) return true
  // Nothing read at all is the store's trouble, not theirs.
  return end !== null && failed.length > 0 && (done > 0 || remaining === 0)
}

/** Which ingredients those are, of those never searched for. */
export function isLeft(run: RunState<RunAnswer>, food: Pick<Food, 'id'>): boolean {
  if (!listsRemaining(run)) return false
  return run.failed.includes(food.id) || (run.end === 'ai_failed' && (run.remaining ?? Infinity) <= FEW)
}
