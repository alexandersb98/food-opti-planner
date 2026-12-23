// The planning steps in order: one page each for the schedule, the goals,
// the recipe filters and the time allowed, then the review. The registry
// (they all belong to "Plan the week"), page turning and the flow itself
// (pages/brief/PlanSteps.tsx) read them from here.

export type PlanStepKey = 'schedule' | 'goals' | 'filters' | 'time' | 'review'

export interface PlanStep {
  key: PlanStepKey
  path: string
  /** Message keys: the name in the step row, and the page's title. */
  name: string
  title: string
}

const keys: readonly PlanStepKey[] = ['schedule', 'goals', 'filters', 'time', 'review']

export const planSteps: readonly PlanStep[] = keys.map((key) => ({
  key,
  path: `/plan/${key}`,
  name: `brief.steps.${key}.name`,
  title: `brief.steps.${key}.title`,
}))

/** The step's place in the flow, from 0; -1 for a path that is no step. */
export function planStepIndex(pathname: string): number {
  return planSteps.findIndex(({ path }) => path === pathname.replace(/\/$/, ''))
}
