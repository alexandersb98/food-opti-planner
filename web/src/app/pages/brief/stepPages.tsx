import { useOutletContext } from 'react-router'
import { FiltersSection } from './FiltersSection'
import { GoalsSection } from './GoalsSection'
import type { PlanStepContext } from './PlanSteps'
import { ScheduleSection } from './ScheduleSection'
import { TimeSection } from './TimeSection'

// The first four planning steps as routes: each shows its section with what
// the flow (PlanSteps) loaded.

export function ScheduleStep() {
  const { plan, onLost } = useOutletContext<PlanStepContext>()
  return <ScheduleSection plan={plan} onLost={() => onLost('schedule')} />
}

export function GoalsStep() {
  const { plan, attributes } = useOutletContext<PlanStepContext>()
  return <GoalsSection plan={plan} attributes={attributes} />
}

export function FiltersStep() {
  const { plan, tags, recipes } = useOutletContext<PlanStepContext>()
  return <FiltersSection plan={plan} tags={tags} count={recipes} />
}

export function TimeStep() {
  const { plan, onLost } = useOutletContext<PlanStepContext>()
  return <TimeSection seconds={plan.solve_time_limit} onLost={() => onLost('time')} />
}
