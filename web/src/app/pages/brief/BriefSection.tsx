import type { ReactNode } from 'react'
import { useT } from '../../i18n/i18n'

/** The setup's four sections: their ids and names. */
export const briefSections = [
  { key: 'schedule', id: 'brief-schedule', title: 'brief.sections.schedule' },
  { key: 'goals', id: 'brief-goals', title: 'brief.sections.goals' },
  { key: 'filters', id: 'brief-filters', title: 'brief.sections.filters' },
  { key: 'time', id: 'brief-time', title: 'brief.sections.time' },
] as const

export type BriefSectionKey = (typeof briefSections)[number]['key']

/** The id of a section's name, to label a control in it. */
export function headingId(sectionId: string): string {
  return `${sectionId}-title`
}

/**
 * One section of the setup, the content of its planning step: an optional
 * action at the right ("Change", "Add goal"), then the content. Its name is
 * for assistive technology only; the step's title is the page's heading.
 *
 * ```tsx
 * <BriefSection section="goals" action={<Button variant="text" onClick={add}>{t('…')}</Button>}>
 *   …
 *   <p className="brief-section-intro">…</p>
 * </BriefSection>
 * ```
 */
export function BriefSection({
  section,
  action,
  children,
}: {
  section: BriefSectionKey
  action?: ReactNode
  children: ReactNode
}) {
  const t = useT()
  const { id, title } = briefSections.find(({ key }) => key === section)!
  return (
    <section className="brief-section" id={id} aria-labelledby={headingId(id)}>
      <span hidden id={headingId(id)}>
        {t(title)}
      </span>
      {action ? <div className="brief-section-action">{action}</div> : null}
      {children}
    </section>
  )
}
