import { useEffect, useSyncExternalStore } from 'react'
import { useT } from '../i18n/i18n'
import { getSnapshot, subscribe } from '../stores/reviewAnswers'
import { toast } from './toast'

/** Says which answers of the Products page failed after it was left, all in
 * one toast. On the page itself each row says so. */
export function useMissedAnswers() {
  const t = useT()
  const { missed } = useSyncExternalStore(subscribe, getSnapshot)
  useEffect(() => {
    if (missed.length === 0) return
    const key = missed.some((answer) => answer.unsure) ? 'elsewhereUnsure' : 'elsewhere'
    toast(t(`review.failure.${key}`, { name: missed[0]!.name, n: missed.length }, missed.length))
  }, [missed, t])
}
