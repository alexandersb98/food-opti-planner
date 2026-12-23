import type { ReactNode } from 'react'
import { Link } from 'react-router'
import type { PlanResults } from '../../../api/types'
import { dateRange } from '../../../dates'
import { useT } from '../../i18n/i18n'
import { registryPage } from '../../shell/registry'
import { buttonClass } from '../../ui/button/Button'

/** The one line Today has for a plan in the making: a solve still running
 * (the owner left the planning page meanwhile), else a new plan not saved
 * yet. How the solve ended is The Menu's to tell. */
export function StatusLine({ solving, unsaved }: { solving: boolean; unsaved: PlanResults['unsaved'] }) {
  const t = useT()
  if (solving) {
    return (
      <Note to={registryPage('plan').path} link={t('today.solving.open')}>
        {t('today.solving.text')}
      </Note>
    )
  }
  if (!unsaved) return null
  return (
    <Note to="/plans/new" link={t('today.newPlan.open')}>
      <span className="today-note-kicker">{t('today.newPlan.kicker')}</span> {dateRange(unsaved.start_date, unsaved.days)}.
    </Note>
  )
}

function Note({ to, link, children }: { to: string; link: string; children: ReactNode }) {
  return (
    <div className="today-note">
      <p className="today-note-text">{children}</p>
      <Link className={buttonClass({ variant: 'text' }, 'today-note-link')} to={to}>
        {link}
      </Link>
    </div>
  )
}
