import { useOutletContext } from 'react-router'
import { issueLine } from '../../../dates'
import { useLocale, useT } from '../../i18n/i18n'
import type { PlanStepContext } from './PlanSteps'
import { Standfirst } from './Standfirst'
import { Unpriced } from './Unpriced'

/** The last planning step: the week and the whole setup in words, to read
 * once before "Compose the week". */
export function ReviewStep() {
  const t = useT()
  const { locale } = useLocale()
  const { plan, recipes } = useOutletContext<PlanStepContext>()
  return (
    <div className="plan-review">
      <p className="kicker plan-review-week">{issueLine(t, plan, locale.code)}</p>
      <Standfirst plan={plan} usable={recipes.count?.usable ?? null} />
      <p className="standfirst plan-review-time">
        {t('brief.time.sentence', { seconds: plan.solve_time_limit }, plan.solve_time_limit)}
      </p>
      <Unpriced />
    </div>
  )
}
