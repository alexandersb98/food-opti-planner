import { Component, createRef, type ReactNode } from 'react'

interface Anchor {
  row: Element
  top: number
}

/**
 * Keeps the list still under the finger when a drawing adds something to it
 * by itself, such as new ingredients above the one being answered: the page
 * is scrolled by as much. (`getSnapshotBeforeUpdate` has no hook.) The
 * browser's own scroll anchoring, which Safari long lacked and which doesn't
 * know the row in use, is off here.
 */
export class Steady extends Component<{ children: ReactNode }> {
  private readonly place = createRef<HTMLElement>()

  getSnapshotBeforeUpdate(): Anchor | null {
    const row = this.place.current && rowInUse(this.place.current)
    return row ? { row, top: row.getBoundingClientRect().top } : null
  }

  componentDidUpdate(_props: unknown, _state: unknown, anchor: Anchor | null) {
    if (!anchor?.row.isConnected) return
    const moved = anchor.row.getBoundingClientRect().top - anchor.top
    if (Math.abs(moved) >= 1) window.scrollBy({ top: moved, behavior: 'instant' })
  }

  render() {
    return (
      <article ref={this.place} className="rev">
        {this.props.children}
      </article>
    )
  }
}

/** The ingredient with the focus, if it is in sight. Else the first in sight,
 * once the head of the page isn't. */
function rowInUse(page: HTMLElement): Element | null {
  const inSight = (element: Element) => {
    const { top, bottom } = element.getBoundingClientRect()
    return bottom > 0 && top < window.innerHeight
  }
  const focused = document.activeElement?.closest('.rev-row')
  if (focused && page.contains(focused) && inSight(focused)) return focused
  const head = page.querySelector('.cover')
  if (head && inSight(head)) return null
  return [...page.querySelectorAll('.rev-row')].find(inSight) ?? null
}
