// The toast: a short confirmation ("Goal changed.") shown for a moment at
// the foot of the screen and announced politely to screen readers. Pages call
// `toast(message)`; the shell's toast region shows it. Errors are not toasts:
// they go next to what failed. One that is out of sight there is told in a
// toast too, with an `action` that leads to it.

export interface ToastState {
  message: string
  /** Counts up with every toast, so the same message twice is announced
   * and shown afresh. */
  id: number
  shown: boolean
  action?: ToastAction
}

export interface ToastAction {
  label: string
  run: () => void
}

/** How long a toast stays, in milliseconds (D2). */
export const TOAST_MS = 2800
/** And one with something to press. */
export const TOAST_ACTION_MS = 8000

const initial: ToastState = { message: '', id: 0, shown: false }

let state = initial
let timer: ReturnType<typeof setTimeout> | undefined
const listeners = new Set<() => void>()

function set(next: ToastState) {
  state = next
  for (const listener of listeners) listener()
}

/** Shows `message`, replacing any toast still showing. */
export function toast(message: string, action?: ToastAction) {
  clearTimeout(timer)
  set({ message, id: state.id + 1, shown: true, action })
  timer = setTimeout(hideToast, action ? TOAST_ACTION_MS : TOAST_MS)
}

export function hideToast() {
  clearTimeout(timer)
  set({ ...state, shown: false })
}

export const toastStore = {
  subscribe(listener: () => void) {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
  getSnapshot: () => state,
  /** Back to no toast (tests). */
  reset() {
    clearTimeout(timer)
    state = initial
  },
}
