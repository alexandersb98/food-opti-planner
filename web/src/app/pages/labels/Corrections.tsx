import { useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Link, useParams } from 'react-router'
import { api } from '../../../api/client'
import { fieldErrors } from '../../../api/errors'
import type { Correction } from '../../../api/types'
import { loadAll } from '../../../load'
import { useLoad } from '../../hooks/useLoad'
import { useT } from '../../i18n/i18n'
import { useRunningHead } from '../../shell/runningHead'
import { toast } from '../../shell/toast'
import { Button, buttonClass } from '../../ui/button/Button'
import { Field } from '../../ui/field/Field'
import { LoadState } from '../../ui/loadState/LoadState'
import { Select } from '../../ui/select/Select'
import './labels.css'

/** The user's corrections of a label (`/settings/labels/:id/corrections`, a
 * lazy route), by food: each can be changed to another answer, saved as it
 * is chosen, or undone. */
export function Corrections() {
  const { id } = useParams()
  return <CorrectionList key={id} labelId={Number(id)} />
}

function CorrectionList({ labelId }: { labelId: number }) {
  const t = useT()
  const params = { path: { label_id: labelId } }
  const page = useLoad((signal) =>
    loadAll({
      label: api.GET('/api/labels/{label_id}', { params, signal }),
      corrections: api.GET('/api/labels/{label_id}/corrections', { params, signal }),
    }),
  )
  const headingRef = useRef<HTMLHeadingElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  // The foods being saved, and each one's last refusal.
  const [saving, setSaving] = useState<ReadonlySet<number>>(() => new Set())
  const [errors, setErrors] = useState<Readonly<Record<number, string>>>({})
  useRunningHead(page.data?.label.name)

  if (!page.data) return <LoadState of={page} message={t('labels.corrections.loadFailed')} />
  const { label, corrections } = page.data
  const setCorrections = (update: (all: Correction[]) => Correction[]) =>
    page.setData((data) => ({ ...data, corrections: update(data.corrections) }))

  /** Runs one food's write, which answers with what to say on its row. */
  async function write(foodId: number, call: () => Promise<string>, failed: string) {
    setSaving((ids) => new Set(ids).add(foodId))
    setErrors((all) => ({ ...all, [foodId]: '' }))
    const message = await call().catch(() => failed)
    setErrors((all) => ({ ...all, [foodId]: message }))
    setSaving((ids) => new Set([...ids].filter((id) => id !== foodId)))
  }

  const change = (foodId: number, optionId: number) =>
    write(
      foodId,
      async () => {
        const { response, error } = await api.PUT('/api/labels/{label_id}/corrections/{food_id}', {
          params: { path: { label_id: labelId, food_id: foodId } },
          body: { option_id: optionId },
        })
        if (response.ok) {
          const option_name = label.options.find((option) => option.id === optionId)?.name ?? ''
          setCorrections((all) => all.map((c) => (c.food_id === foodId ? { ...c, option_id: optionId, option_name } : c)))
          return ''
        }
        if (response.status === 404) return t('labels.gone')
        if (fieldErrors(error).option_id !== 'unknown_option') return t('common.saveFailed')
        // The label was edited somewhere else: show its answers as they are.
        page.reload()
        return t('labels.corrections.optionGone')
      },
      t('common.saveFailed'),
    )

  const undo = (correction: Correction, index: number) =>
    write(
      correction.food_id,
      async () => {
        const { response } = await api.DELETE('/api/labels/{label_id}/corrections/{food_id}', {
          params: { path: { label_id: labelId, food_id: correction.food_id } },
        })
        if (!response.ok) return t(response.status === 404 ? 'labels.gone' : 'labels.corrections.undoFailed')
        flushSync(() => setCorrections((all) => all.filter((c) => c.food_id !== correction.food_id)))
        // The focus goes to the row that took its place, if it was here.
        if (document.activeElement === document.body) {
          const undos = listRef.current?.querySelectorAll<HTMLButtonElement>('.labels-undo')
          ;(undos?.[Math.min(index, undos.length - 1)] ?? headingRef.current)?.focus()
        }
        toast(t('labels.corrections.undone', { food: correction.food_name }))
        return ''
      },
      t('labels.corrections.undoFailed'),
    )

  return (
    <article className="labels">
      <Link className={buttonClass({ variant: 'text-plain' }, 'labels-back')} to={`/settings/labels/${labelId}`}>
        {t('labels.corrections.back', { name: label.name })}
      </Link>
      <div className="cover labels-cover">
        <p className="kicker">{label.question}</p>
        <h1 ref={headingRef} tabIndex={-1} className="cover-title display labels-title">
          {t('labels.corrections.title')}
        </h1>
        <p className="standfirst">{t('labels.corrections.lead')}</p>
      </div>
      {corrections.length === 0 ? (
        <p className="labels-none">{t('labels.corrections.empty')}</p>
      ) : (
        <ul ref={listRef} className="labels-list">
          {corrections.map((correction, index) => {
            const { food_id, food_name } = correction
            const isSaving = saving.has(food_id)
            return (
              <li key={food_id} className="labels-correction">
                <span className="labels-correction-food">{food_name}</span>
                <Field
                  className="labels-correction-answer"
                  label={t('labels.corrections.answerFor', { food: food_name })}
                  hideLabel
                  error={errors[food_id] || undefined}
                >
                  {(control) => (
                    <Select
                      {...control}
                      value={String(correction.option_id)}
                      options={label.options.map((option) => ({ value: String(option.id), label: option.name }))}
                      onValueChange={(choice) => {
                        if (!isSaving) void change(food_id, Number(choice))
                      }}
                      aria-disabled={isSaving || undefined} // not `disabled`, which would drop the focus
                      aria-busy={isSaving || undefined}
                    />
                  )}
                </Field>
                <Button
                  variant="text"
                  className="labels-undo"
                  aria-label={t('labels.corrections.undoFor', { food: food_name })}
                  onClick={() => {
                    if (!isSaving) void undo(correction, index)
                  }}
                >
                  {t('labels.corrections.undo')}
                </Button>
              </li>
            )
          })}
        </ul>
      )}
    </article>
  )
}
