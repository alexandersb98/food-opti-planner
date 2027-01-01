import { useRef, useState } from 'react'
import { api } from '../../../api/client'
import { fieldErrors } from '../../../api/errors'
import type { PreviewLabel } from '../../../api/types'
import { useT } from '../../i18n/i18n'

/** A label's latest answer by the user for a food; null is no correction. */
interface Choice {
  optionId: number | null
  /** The food's version that has it; null while it is being saved. */
  storedIn: number | null
}

const keyOf = (foodId: number, label: PreviewLabel) => `${foodId}:${label.label_id}`

function without<T>(all: Readonly<Record<string, T>>, key: string): Record<string, T> {
  const rest = { ...all }
  delete rest[key]
  return rest
}

/** Correcting the labels' answers for foods. Each choice is saved at once.
 * Held by the sheet, not by the chosen food, as a choice may still be on its
 * way when the food is left and opened again. `onSaved` is called after each,
 * whatever the server answered: even then it may have stored it. */
export function useCorrections(onSaved: () => void) {
  const t = useT()
  const [choices, setChoices] = useState<Readonly<Record<string, Choice>>>({})
  // By food: raised by each save, so that what was loaded before it is known
  // to be old.
  const [versions, setVersions] = useState<Readonly<Record<number, number>>>({})
  const lastVersion = useRef(0)
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({})
  // By food: what to say when it or a label of it is no longer there.
  const [gone, setGone] = useState<Readonly<Record<number, string>>>({})

  /** Why it couldn't be saved; empty when it was. */
  async function write(foodId: number, label: PreviewLabel, optionId: number | null): Promise<string> {
    const failed = t(optionId === null ? 'labels.corrections.undoFailed' : 'common.saveFailed')
    const params = { path: { label_id: label.label_id, food_id: foodId } }
    const path = '/api/labels/{label_id}/corrections/{food_id}'
    try {
      const { response, error } =
        optionId === null ? await api.DELETE(path, { params }) : await api.PUT(path, { params, body: { option_id: optionId } })
      if (response.ok) return ''
      if (response.status === 404) {
        // The same status for both; only the text tells which.
        const what = (error as { detail?: unknown } | undefined)?.detail
        const text =
          what === 'No such label' ? t('labels.food.gone', { label: label.name }) : what === 'No such food' ? t('labels.food.foodGone') : ''
        if (text) setGone((all) => ({ ...all, [foodId]: text }))
      }
      return fieldErrors(error).option_id === 'unknown_option' ? t('labels.corrections.optionGone') : failed
    } catch {
      return failed
    }
  }

  async function correct(foodId: number, label: PreviewLabel, optionId: number | null) {
    const key = keyOf(foodId, label)
    const before = choices[key]
    if (before?.storedIn === null) return
    setChoices((all) => ({ ...all, [key]: { optionId, storedIn: null } }))
    setErrors((all) => without(all, key))
    setGone((all) => without(all, String(foodId)))
    const problem = await write(foodId, label, optionId)
    const version = ++lastVersion.current
    setVersions((all) => ({ ...all, [foodId]: version }))
    setChoices((all) => (!problem ? { ...all, [key]: { optionId, storedIn: version } } : before ? { ...all, [key]: before } : without(all, key)))
    if (problem) setErrors((all) => ({ ...all, [key]: problem }))
    onSaved()
  }

  return {
    /** The food's version now: one loaded at another is older than a save. */
    versionOf: (foodId: number) => versions[foodId] ?? 0,
    /** The food is left, and what went wrong with it has been read. */
    forgetErrors(foodId: number) {
      setErrors((all) => Object.fromEntries(Object.entries(all).filter(([key]) => !key.startsWith(`${foodId}:`))))
      setGone((all) => without(all, String(foodId)))
    },
    /** The corrections of one food, as loaded at the version `loaded`. */
    of: (foodId: number, loaded: number) => ({
      correct: (label: PreviewLabel, optionId: number | null) => correct(foodId, label, optionId),
      gone: gone[foodId] ?? '',
      isSaving: Object.entries(choices).some(([key, choice]) => key.startsWith(`${foodId}:`) && choice.storedIn === null),
      errorOf: (label: PreviewLabel) => errors[keyOf(foodId, label)] ?? '',
      isSavingOf: (label: PreviewLabel) => choices[keyOf(foodId, label)]?.storedIn === null,
      /** The user's own answer: the one chosen, until the food has been loaded with it. */
      answerOf(label: PreviewLabel): number | null {
        const choice = choices[keyOf(foodId, label)]
        return choice && (choice.storedIn === null || choice.storedIn > loaded) ? choice.optionId : label.corrected_option_id
      },
    }),
  }
}

export type Corrections = ReturnType<typeof useCorrections>
export type FoodCorrections = ReturnType<Corrections['of']>
