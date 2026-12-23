import { useCallback, useEffect, useRef } from 'react'
import * as planSetup from '../../stores/planSetup'

/**
 * Saves a step's change of the setup, as `planSetup.change`. The change is
 * taken back when its save fails; a step still open shows that itself, but
 * one left meanwhile can't, so `onLost` is told instead.
 */
export function useStepSave(onLost: () => void): (update: planSetup.PlanChange) => Promise<planSetup.SaveResult> {
  const open = useRef(true)
  const lost = useRef(onLost)
  useEffect(() => {
    lost.current = onLost
  })
  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
    }
  }, [])
  return useCallback(async (update) => {
    const result = await planSetup.change(update)
    if (!result.plan && !open.current) lost.current()
    return result
  }, [])
}
