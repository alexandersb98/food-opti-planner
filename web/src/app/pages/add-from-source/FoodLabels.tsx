import { useId, useRef } from 'react'
import type { PreviewLabel } from '../../../api/types'
import { useT } from '../../i18n/i18n'
import { Button } from '../../ui/button/Button'
import { Field, Fieldset } from '../../ui/field/Field'
import { Select } from '../../ui/select/Select'
import { valueText } from './labelQuery'
import type { FoodCorrections } from './useCorrections'

/** The chosen food's labels: every number of each, and the user's own answer
 * in place of Jev's. */
export function FoodLabels({ labels, corrections }: { labels: readonly PreviewLabel[]; corrections: FoodCorrections }) {
  const t = useT()
  const isGoneShown = corrections.gone !== ''
  if (labels.length === 0 && !isGoneShown) return null
  return (
    <Fieldset legend={t('labels.title')} error={corrections.gone || undefined}>
      <div className="afs-labels">
        {labels.map((label) => (
          <FoodLabel key={label.label_id} label={label} corrections={corrections} />
        ))}
      </div>
    </Fieldset>
  )
}

const NOT_CORRECTED = ''

function FoodLabel({ label, corrections }: { label: PreviewLabel; corrections: FoodCorrections }) {
  const t = useT()
  const headingId = useId()
  const ref = useRef<HTMLDivElement>(null)
  const answer = corrections.answerOf(label)
  const isSaving = corrections.isSavingOf(label)
  const optionName = (optionId: number) => {
    const index = label.options.findIndex((option) => option.option_id === optionId)
    const name = label.options[index]?.name ?? ''
    return label.kind === 'score' ? t('labels.food.level', { n: index, name }) : name
  }

  return (
    <div ref={ref} className="afs-label" role="group" aria-labelledby={headingId}>
      <p id={headingId} className="afs-label-name">
        {label.name}
      </p>
      {answer !== null ? (
        <p className="afs-label-top">{t('labels.filter.yours', { answer: optionName(answer) })}</p>
      ) : label.corrected_option_id !== null ? (
        // undone, but the numbers here are still the correction's, not Jev's
        <p className="afs-quiet afs-label-none">{t('labels.food.notLoaded')}</p>
      ) : (
        <JevsNumbers label={label} optionName={optionName} />
      )}
      <div className="afs-label-answer">
        <Field label={t('labels.food.yourAnswerFor', { label: label.name })} hideLabel error={corrections.errorOf(label) || undefined}>
          {(control) => (
            <span className="afs-label-choice">
              <span aria-hidden="true">{t('labels.food.yourAnswer')}</span>
              <Select
                {...control}
                annotation
                value={answer === null ? NOT_CORRECTED : String(answer)}
                options={[
                  ...(answer === null ? [{ value: NOT_CORRECTED, label: t('labels.food.choose') }] : []),
                  ...label.options.map((option) => ({ value: String(option.option_id), label: optionName(option.option_id) })),
                ]}
                onValueChange={(choice) => {
                  if (choice !== NOT_CORRECTED) void corrections.correct(label, Number(choice))
                }}
                aria-disabled={isSaving || undefined} // not `disabled`, which would drop the focus
                aria-busy={isSaving || undefined}
              />
            </span>
          )}
        </Field>
        {answer === null ? null : (
          <Button
            variant="text"
            aria-label={t('labels.food.undoFor', { label: label.name })}
            onClick={() => {
              if (isSaving) return
              ref.current?.querySelector('select')?.focus() // the button goes
              void corrections.correct(label, null)
            }}
          >
            {t('labels.food.undo')}
          </Button>
        )}
      </div>
    </div>
  )
}

/** Jev's own answer, for a label that is not corrected: the number that says most, then the others. */
function JevsNumbers({ label, optionName }: { label: PreviewLabel; optionName: (optionId: number) => string }) {
  const t = useT()
  const { kind, options, score, confidence } = label
  const percentOf = (percent: number | null) => (percent === null ? t('labels.food.noNumber') : valueText('confidence', percent))
  const given = options.map((option) => option.percent ?? -1)
  // Yes/no has the one number, of yes; No is the rest of it.
  const top = kind === 'yes_no' ? options[1] : options[given.indexOf(Math.max(...given))]
  if (!top || top.percent === null) return <p className="afs-quiet afs-label-none">{t('labels.food.noAnswer')}</p>
  const sure = confidence === null ? null : t('labels.try.confidence', { percent: percentOf(confidence) })
  return (
    <>
      <p className="afs-label-top">
        {score === null ? (
          <>
            {top.name} <b className="num">{percentOf(top.percent)}</b>
          </>
        ) : (
          <>
            <b className="num">{valueText('score', score)}</b> {t('labels.try.score', { max: options.length - 1 })}
          </>
        )}
      </p>
      {kind === 'score' ? (
        <dl className="afs-levels">
          {options.map((option) => (
            <div key={option.option_id}>
              <dt>{optionName(option.option_id)}</dt>
              <dd className="num">{percentOf(option.percent)}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {kind === 'yes_no' ? null : (
        <ul className="afs-label-rest">
          {kind === 'choice'
            ? options.map((option) =>
                option === top ? null : (
                  <li key={option.option_id}>
                    {option.name} <span className="num">{percentOf(option.percent)}</span>
                  </li>
                ),
              )
            : null}
          {sure ? <li>{sure}</li> : null}
        </ul>
      )}
      {label.outdated ? <p className="afs-label-old">{t('labels.food.outdated')}</p> : null}
    </>
  )
}
