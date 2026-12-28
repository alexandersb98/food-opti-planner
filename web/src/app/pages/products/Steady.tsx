import { useEffect, useRef, type ReactNode } from 'react'
import { mastheadHeight } from './rowFocus'

/** Where a row stands on the page, whatever the page is scrolled to. */
interface Place {
  top: number
  height: number
}

/**
 * Keeps the list still under the finger when something above it grows or
 * shrinks by itself, such as new ingredients, a note of the run or an answer
 * that failed: the page is scrolled by as much, before that is painted. At
 * the very top of the page nothing is scrolled, so that the head stays there.
 *
 * It does what the browser's own scroll anchoring does, which is off
 * meanwhile: older Safari lacks that, and it doesn't know the row in use.
 */
export function Steady({ children }: { children: ReactNode }) {
  const place = useRef<HTMLElement>(null)

  useEffect(() => {
    const page = place.current
    if (!page || typeof ResizeObserver === 'undefined') return
    let places = new Map<Element, Place>()
    /** The row last touched or focused. */
    let used: Element | null = null

    /** Makes up for what moved since the last time. */
    function settle() {
      const now = new Map([...page!.querySelectorAll<HTMLElement>('.rev-row')].map((row) => [row, placeOf(row)] as const))
      const row = window.scrollY > 0 ? rowInUse(places, used) : null
      const moved = row && now.has(row as HTMLElement) ? now.get(row as HTMLElement)!.top - places.get(row)!.top : 0
      places = now
      if (Math.abs(moved) >= 1) window.scrollBy({ top: moved, behavior: 'instant' })
    }
    function use({ target }: Event) {
      // The focus moves on to the next row right after an answer is drawn:
      // what that moved is made up for by the row that was in use until now.
      settle()
      used = target instanceof Element ? target.closest('.rev-row') : null
    }

    const observer = new ResizeObserver(settle)
    observer.observe(page)
    page.addEventListener('focusin', use)
    page.addEventListener('pointerdown', use)
    const root = document.documentElement
    root.style.setProperty('overflow-anchor', 'none')
    return () => {
      observer.disconnect()
      page.removeEventListener('focusin', use)
      page.removeEventListener('pointerdown', use)
      root.style.removeProperty('overflow-anchor')
    }
  }, [])

  return (
    <article ref={place} className="rev">
      {children}
    </article>
  )
}

/** From the layout alone: a row that is still fading in has its place. */
function placeOf(row: HTMLElement): Place {
  let top = 0
  for (let at: HTMLElement | null = row; at; at = at.offsetParent as HTMLElement | null) top += at.offsetTop
  return { top, height: row.offsetHeight }
}

/** The row last used, if it is in sight, or else the first one that is. */
function rowInUse(places: ReadonlyMap<Element, Place>, used: Element | null): Element | null {
  const from = window.scrollY + mastheadHeight()
  const to = window.scrollY + window.innerHeight
  const inSight = (place: Place | undefined) => place !== undefined && place.top + place.height > from && place.top < to
  if (used && inSight(places.get(used))) return used
  for (const [row, place] of places) if (inSight(place)) return row
  return null
}
