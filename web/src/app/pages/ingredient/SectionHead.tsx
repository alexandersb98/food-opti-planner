import type { ReactNode } from 'react'

/** A numbered section's heading on the ingredient page. */
export function SectionHead({ number, id, children }: { number: string; id: string; children: ReactNode }) {
  return (
    <div className="ingredient-section-head">
      <span className="ingredient-section-no" aria-hidden="true">
        {number}
      </span>
      <h2 className="ingredient-section-title" id={id}>
        {children}
      </h2>
    </div>
  )
}
