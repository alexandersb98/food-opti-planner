import { useId, useRef } from 'react'
import { flushSync } from 'react-dom'
import { useT } from '../../i18n/i18n'
import { Button } from '../../ui/button/Button'
import { Field } from '../../ui/field/Field'
import { emptyOption, LIMITS, moved, type DraftErrors, type DraftOption, type LabelDraft } from './labelDraft'

/** What a row's fields change. */
export type OptionPatch = Partial<Pick<DraftOption, 'name' | 'description' | 'tagId'>>

export interface OptionRowsProps {
  draft: LabelDraft
  errors: DraftErrors
  onOption: (key: number, patch: OptionPatch) => void
  onOptions: (options: readonly DraftOption[]) => void
}

/** What Yes and No mean; the two are always there. */
export function YesNoMeanings({ draft, errors, onOption }: OptionRowsProps) {
  const t = useT()
  const [no, yes] = draft.options
  return [
    { option: yes!, label: t('labels.options.yes') },
    { option: no!, label: t('labels.options.no') },
  ].map(({ option, label }) => {
    const problem = errors.rows?.[option.key]?.description
    return (
      <Field key={option.key} label={label} error={problem && t(problem.key, problem.named)}>
        {(control) => (
          <textarea
            {...control}
            className="labels-text"
            rows={1}
            value={option.description}
            onChange={(event) => onOption(option.key, { description: event.target.value })}
          />
        )}
      </Field>
    )
  })
}

/** The options of a pick-one label, each with what it means, or the levels of
 * a score, numbered from 0: written, moved, removed and added. */
export function OptionRows({ draft, errors, onOption, onOptions }: OptionRowsProps) {
  const t = useT()
  const id = useId()
  const addRef = useRef<HTMLButtonElement>(null)
  const { options, kind } = draft
  const isScore = kind === 'score'
  const most = LIMITS.maxOptions[kind]

  const control = (key: number, what: 'name' | 'up' | 'down') => `${id}-${what}-${key}`
  const focus = (elementId: string) => document.getElementById(elementId)?.focus()
  /** The number the reader sees: a score's levels count from 0. */
  const number = (index: number) => (isScore ? index : index + 1)
  /** The option's name for what belongs to it, or "option 2" while it has none. */
  const title = (index: number) =>
    options[index]!.name.trim() || t(isScore ? 'labels.options.levelN' : 'labels.options.optionN', { n: String(number(index)) })

  function add() {
    const option = emptyOption()
    flushSync(() => onOptions([...options, option]))
    focus(control(option.key, 'name'))
  }

  function move(key: number, index: number, by: -1 | 1) {
    flushSync(() => onOptions(moved(options, index, by)))
    // Focus stays on the arrow pressed, or goes to the other one at an end.
    const atEnd = by < 0 ? index + by === 0 : index + by === options.length - 1
    focus(control(key, by < 0 === atEnd ? 'down' : 'up'))
  }

  function remove(key: number) {
    // An add button that was full can only take the focus once it is on again.
    flushSync(() => onOptions(options.filter((option) => option.key !== key)))
    addRef.current?.focus()
  }

  return (
    <>
      <ol className={isScore ? 'labels-options labels-levels' : 'labels-options'}>
        {options.map((option, index) => {
          const row = errors.rows?.[option.key]
          const n = String(number(index))
          return (
            <li key={option.key} className="labels-option">
              {isScore ? (
                <span className="labels-option-no num" aria-hidden="true">
                  {n}
                </span>
              ) : null}
              <Field
                id={control(option.key, 'name')}
                className="labels-option-name"
                label={t(isScore ? 'labels.options.level' : 'labels.options.name', { n })}
                hideLabel
                error={row?.name && t(row.name.key, row.name.named)}
              >
                {(wiring) =>
                  isScore ? (
                    <textarea
                      {...wiring}
                      className="labels-text"
                      rows={1}
                      placeholder={t('labels.options.levelPlaceholder')}
                      value={option.name}
                      onChange={(event) => onOption(option.key, { name: event.target.value })}
                    />
                  ) : (
                    <input
                      {...wiring}
                      autoComplete="off"
                      placeholder={t('labels.options.namePlaceholder', { n })}
                      value={option.name}
                      onChange={(event) => onOption(option.key, { name: event.target.value })}
                    />
                  )
                }
              </Field>
              <span className="labels-option-actions">
                <Button
                  id={control(option.key, 'up')}
                  variant="icon"
                  aria-label={t('labels.options.moveUp', { name: title(index) })}
                  disabled={index === 0}
                  onClick={() => move(option.key, index, -1)}
                >
                  <span aria-hidden="true">↑</span>
                </Button>
                <Button
                  id={control(option.key, 'down')}
                  variant="icon"
                  aria-label={t('labels.options.moveDown', { name: title(index) })}
                  disabled={index === options.length - 1}
                  onClick={() => move(option.key, index, 1)}
                >
                  <span aria-hidden="true">↓</span>
                </Button>
                <Button
                  variant="icon"
                  aria-label={t('labels.options.remove', { name: title(index) })}
                  disabled={options.length <= LIMITS.minOptions}
                  onClick={() => remove(option.key)}
                >
                  <span aria-hidden="true">×</span>
                </Button>
              </span>
              {isScore ? null : (
                <Field
                  className="labels-option-meaning"
                  label={t('labels.options.description', { name: title(index) })}
                  hideLabel
                  error={row?.description && t(row.description.key, row.description.named)}
                >
                  {(wiring) => (
                    <textarea
                      {...wiring}
                      className="labels-text"
                      rows={1}
                      placeholder={t('labels.options.descriptionPlaceholder')}
                      value={option.description}
                      onChange={(event) => onOption(option.key, { description: event.target.value })}
                    />
                  )}
                </Field>
              )}
            </li>
          )
        })}
      </ol>
      {errors.options ? (
        <p className="field-error" role="alert">
          {t(errors.options.key, errors.options.named)}
        </p>
      ) : null}
      <div className="labels-add">
        <Button ref={addRef} variant="text" disabled={options.length >= most} onClick={add}>
          {t(isScore ? 'labels.options.addLevel' : 'labels.options.add')}
        </Button>
        {options.length >= most ? (
          <span className="labels-note">{t(isScore ? 'labels.options.mostLevels' : 'labels.options.most', { max: most })}</span>
        ) : null}
      </div>
    </>
  )
}
