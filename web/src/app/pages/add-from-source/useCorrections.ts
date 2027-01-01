import { useState } from 'react'
import { api } from '../../../api/client'
import { fieldErrors } from '../../../api/errors'
import type { PreviewLabel } from '../../../api/types'
import { useT } from '../../i18n/i18n'

/** Correcting the labels' answers for one food. Each choice is saved at once,
 * and `onSaved` is called after each, whatever the server answered, to load
 * what has changed; `isReloading` says that this is under way. */
export function useCorrections(foodId: number, isReloading: boolean, onSaved: () => void) {
  const t = useT()
  // By label: the latest choice, saved or on its way; null is no correction.
  const [choices, setChoices] = useState<Readonly<Record<number, number | null>>>({})
  const [saving, setSaving] = useState<ReadonlySet<number>>(() => new Set())
  const [errors, setErrors] = useState<Readonly<Record<number, string>>>({})
  // What to say of a label that is no longer there.
  const [gone, setGone] = useState('')

  /** Why it couldn't be saved; empty when it was. */
  async function write(label: PreviewLabel, optionId: number | null): Promise<string> {
    const failed = t(optionId === null ? 'labels.corrections.undoFailed' : 'common.saveFailed')
    const params = { path: { label_id: label.label_id, food_id: foodId } }
    const path = '/api/labels/{label_id}/corrections/{food_id}'
    try {
      const { response, error } =
        optionId === null ? await api.DELETE(path, { params }) : await api.PUT(path, { params, body: { option_id: optionId } })
      if (response.ok) return ''
      if (response.status === 404) setGone(t('labels.food.gone', { label: label.name }))
      return fieldErrors(error).option_id === 'unknown_option' ? t('labels.corrections.optionGone') : failed
    } catch {
      return failed
    }
  }

  async function correct(label: PreviewLabel, optionId: number | null) {
    const id = label.label_id
    if (saving.has(id)) return
    setChoices((all) => ({ ...all, [id]: optionId }))
    setSaving((ids) => new Set(ids).add(id))
    setErrors((all) => ({ ...all, [id]: '' }))
    setGone('')
    const problem = await write(label, optionId)
    if (problem) setChoices((all) => Object.fromEntries(Object.entries(all).filter(([key]) => key !== String(id))))
    setErrors((all) => ({ ...all, [id]: problem }))
    setSaving((ids) => new Set([...ids].filter((one) => one !== id)))
    onSaved()
  }

  return {
    correct,
    gone,
    errorOf: (label: PreviewLabel) => errors[label.label_id] ?? '',
    isSaving: (label: PreviewLabel) => saving.has(label.label_id),
    /** A correction, or what it changes, is on its way. */
    isBusy: saving.size > 0 || isReloading,
    /** The user's own answer: the one just chosen until the food is loaded again. */
    answerOf(label: PreviewLabel): number | null {
      const choice = choices[label.label_id]
      return choice !== undefined && (saving.has(label.label_id) || isReloading) ? choice : label.corrected_option_id
    },
  }
}

export type Corrections = ReturnType<typeof useCorrections>
