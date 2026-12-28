// Where the focus goes as ingredients are answered.

/** Where an ingredient is answered from: Enter on the chosen product accepts
 * it, and the arrows choose another. */
export function entry(row: Element): HTMLElement | null {
  return row.querySelector<HTMLElement>('input[type="radio"]:checked') ?? row.querySelector<HTMLElement>('.rev-actions:not([inert]) button, .rev-answered button')
}

/** The next ingredient of the section to answer, or else the first. */
export function nextOpen(row: HTMLElement): HTMLElement | null {
  const open = [...(row.parentElement?.children ?? [])].filter((other) => other !== row && other.hasAttribute('data-open'))
  const next = open.find((other) => row.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING) ?? open[0]
  return next ? entry(next) : null
}

export const isIn = (row: HTMLElement | null) => {
  const focused = document.activeElement
  return !focused || focused === document.body || !!row?.contains(focused)
}

export const usesKeyboard = () => document.activeElement?.matches(':focus-visible') === true

export function reveal(target: HTMLElement) {
  ;(target.closest('.rev-row') ?? target).scrollIntoView?.({ block: 'nearest' })
}

/** Moves the focus. Only a keyboard's scrolls the page: under a finger
 * nothing may move. */
export function moveFocus(target: HTMLElement, byKeyboard: boolean) {
  target.focus({ preventScroll: true })
  if (byKeyboard) reveal(target)
}
