import { useId, type ReactNode } from 'react'
import type { Tag } from '../../../api/types'
import { useT } from '../../i18n/i18n'
import { Field } from '../../ui/field/Field'
import { Segmented } from '../../ui/segmented/Segmented'
import { Select } from '../../ui/select/Select'
import { canHaveTag, KINDS, type LabelDraft, type LabelKind } from './labelDraft'
import { OptionRows, YesNoMeanings, type OptionRowsProps } from './OptionRows'

/** What the form's own fields change. */
export type LabelPatch = Partial<Pick<LabelDraft, 'name' | 'question' | 'addTag' | 'cutoff'>>

export interface LabelFormProps extends OptionRowsProps {
  /** A saved label's kind can't be changed. */
  isSaved: boolean
  /** The ordinary tags, by name. */
  tags: readonly Tag[]
  onChange: (patch: LabelPatch) => void
  onKind: (kind: LabelKind) => void
  /** "New tag…" was chosen for the option with this key. */
  onNewTag: (key: number) => void
}

/** A label's fields: its name, its question, the kind of answer, the
 * possible answers and the tags they give. The page holds the draft. */
export function LabelForm(props: LabelFormProps) {
  const t = useT()
  const { draft, errors, isSaved, onChange, onKind } = props
  const kindId = useId()
  const { kind } = draft
  const isYesNo = kind === 'yes_no'
  const isScore = kind === 'score'

  return (
    <>
      <div className="labels-head">
        <h1 className="kicker labels-kicker">{t(isSaved ? 'labels.edit' : 'labels.new')}</h1>
        <Field label={t('common.name')} hideLabel error={errors.name && t(errors.name.key, errors.name.named)} className="labels-name">
          {(control) => (
            <input
              {...control}
              name="name"
              autoComplete="off"
              placeholder={t('common.name')}
              value={draft.name}
              // a new label starts on its name; not on a touch screen, where the keyboard would cover the page
              autoFocus={!isSaved && !window.matchMedia?.('(pointer: coarse)').matches}
              onChange={(event) => onChange({ name: event.target.value })}
            />
          )}
        </Field>
        <Field label={t('labels.question')} hint={t('labels.questionHint')} error={errors.question && t(errors.question.key, errors.question.named)}>
          {(control) => (
            <textarea
              {...control}
              className="labels-text labels-question"
              name="question"
              rows={1}
              placeholder={t('labels.questionPlaceholder')}
              value={draft.question}
              onChange={(event) => onChange({ question: event.target.value })}
            />
          )}
        </Field>
      </div>

      <Part title={t('labels.kind.title')} id={kindId}>
        {isSaved ? (
          <p className="labels-kind">{t(`labels.kind.${kind}`)}</p>
        ) : (
          <Segmented labelledBy={kindId} value={kind} options={KINDS.map((value) => ({ value, label: t(`labels.kind.${value}`) }))} onChange={onKind} />
        )}
        <p className="labels-note">{t(`labels.kind.${kind}Hint`)}</p>
        {errors.kind ? (
          <p className="field-error" role="alert">
            {t(errors.kind.key)}
          </p>
        ) : isSaved ? (
          <p className="labels-note">{t('labels.kind.fixed')}</p>
        ) : null}
      </Part>

      <Part title={t(isYesNo ? 'labels.options.meanings' : isScore ? 'labels.options.levels' : 'labels.options.title')}>
        <p className="labels-note labels-part-lead">
          {isYesNo
            ? t('labels.options.meaningsHint')
            : isScore
              ? t('labels.options.levelsHint', { max: draft.options.length - 1 })
              : t('labels.options.hint')}
        </p>
        {isYesNo ? (
          <div className="labels-meanings">
            <YesNoMeanings {...props} />
          </div>
        ) : (
          <OptionRows {...props} />
        )}
      </Part>

      {isScore ? null : <TagChoices {...props} />}
    </>
  )
}

const NO_TAG = ''
const NEW_TAG = 'new'

/** "Also add as a tag": the cutoff, and the tag of each answer that can give
 * one. */
function TagChoices({ draft, errors, tags, onChange, onOption, onNewTag }: LabelFormProps) {
  const t = useT()
  const choices = [
    { value: NO_TAG, label: t('labels.tags.none') },
    ...tags.map((tag) => ({ value: String(tag.id), label: tag.name })),
    { value: NEW_TAG, label: t('labels.tags.create') },
  ]

  function choose(key: number, choice: string) {
    if (choice === NEW_TAG) onNewTag(key)
    else onOption(key, { tagId: choice === NO_TAG ? null : Number(choice) })
  }

  return (
    <Part title={t('labels.tags.title')}>
      <label className="labels-switch">
        <input type="checkbox" checked={draft.addTag} onChange={(event) => onChange({ addTag: event.target.checked })} />
        <span>{t('labels.tags.add')}</span>
      </label>
      <p className="labels-note">{t('labels.tags.hint')}</p>
      {draft.addTag ? (
        <div className="labels-tags">
          <Field label={t('labels.tags.cutoff')} error={errors.cutoff && t(errors.cutoff.key, errors.cutoff.named)}>
            {(control) => (
              <span className="labels-cutoff">
                <input
                  {...control}
                  className="num"
                  name="cutoff"
                  inputMode="numeric"
                  autoComplete="off"
                  value={draft.cutoff}
                  onChange={(event) => onChange({ cutoff: event.target.value })}
                />
                <span aria-hidden="true">%</span>
              </span>
            )}
          </Field>
          {draft.options.map((option, index) => {
            if (!canHaveTag(draft.kind, index)) return null
            const problem = errors.rows?.[option.key]?.tagId
            const name = option.name.trim() || t('labels.options.optionN', { n: index + 1 })
            return (
              <Field key={option.key} label={t('labels.tags.for', { name })} error={problem && t(problem.key, problem.named)}>
                {(control) => (
                  <Select
                    {...control}
                    value={option.tagId === null ? NO_TAG : String(option.tagId)}
                    options={choices}
                    onValueChange={(choice) => choose(option.key, choice)}
                  />
                )}
              </Field>
            )
          })}
        </div>
      ) : null}
    </Part>
  )
}

/** A part of the page between rules, under its heading. */
export function Part({ title, id, children }: { title: string; id?: string; children: ReactNode }) {
  const generated = useId()
  const headingId = id ?? generated
  return (
    <section className="labels-part" aria-labelledby={headingId}>
      <h2 id={headingId} className="labels-heading">
        {title}
      </h2>
      {children}
    </section>
  )
}
