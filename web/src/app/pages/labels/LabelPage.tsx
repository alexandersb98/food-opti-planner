import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { api } from '../../../api/client'
import type { Label, LabelQuestion, Tag } from '../../../api/types'
import { figureText } from '../../../goals'
import { sortByName } from '../../../lists'
import { loadAll } from '../../../load'
import type { Translate } from '../../../translator'
import { useLoad } from '../../hooks/useLoad'
import { useT } from '../../i18n/i18n'
import { useRunningHead } from '../../shell/runningHead'
import { toast } from '../../shell/toast'
import { tagsList } from '../../stores/sharedLists'
import { Button, buttonClass } from '../../ui/button/Button'
import { useConfirm } from '../../ui/confirm/Confirm'
import { LoadState } from '../../ui/loadState/LoadState'
import { draftErrors, draftOf, emptyDraft, hasErrors, isChanged, isReworded, serverErrors, toFields, withKind, withSavedIds, type DraftErrors } from './labelDraft'
import { LabelForm, Part } from './LabelForm'
import { answeredText } from './Labels'
import { NewTag } from './NewTag'
import './labels.css'

/** A label's page (`/settings/labels/:id`) or a new one
 * (`/settings/labels/new`), lazy routes. */
export function LabelPage() {
  const { id: param } = useParams()
  const id = param === undefined ? null : Number(param)
  return <LoadedLabel key={id ?? 'new'} id={id} />
}

function LoadedLabel({ id }: { id: number | null }) {
  const t = useT()
  const page = useLoad((signal) =>
    loadAll({
      tags: tagsList.loadCall(),
      label:
        id === null
          ? Promise.resolve({ data: null })
          : api.GET('/api/labels/{label_id}', { params: { path: { label_id: id } }, signal }),
    }),
  )
  if (!page.data) return <LoadState of={page} message={t('labels.loadOneFailed')} />
  return (
    <LabelEditor
      label={page.data.label}
      allTags={page.data.tags}
      onTagCreated={(tag) => page.setData((data) => ({ ...data, tags: [...data.tags, tag] }))}
    />
  )
}

/**
 * The label as a form, saved with Save. The server is asked first what a
 * save would lose; the reader then agrees to all of it or nothing is
 * changed. The page stays open after a save, so that the label can be run;
 * a new label's own page opens.
 */
function LabelEditor({ label, allTags, onTagCreated }: { label: Label | null; allTags: readonly Tag[]; onTagCreated: (tag: Tag) => void }) {
  const t = useT()
  const navigate = useNavigate()
  const [confirm, confirmSheet] = useConfirm()
  const formRef = useRef<HTMLFormElement>(null)
  // The label as the server last sent it (null for a new one).
  const [stored, setStored] = useState(label)
  const [draft, setDraft] = useState(() => (label ? draftOf(label) : emptyDraft('yes_no')))
  const [errors, setErrors] = useState<DraftErrors>({})
  const [saving, setSaving] = useState(false)
  const [deleteFailed, setDeleteFailed] = useState(false)
  // How many corrections the last save left in place under a new wording.
  const [stayed, setStayed] = useState(0)
  // Counts the refused saves; each moves the focus to the first marked field.
  const [refusals, setRefusals] = useState(0)
  // The option "New tag…" was chosen for; kept while the sheet slides away,
  // and a new key for each opening (a fresh form).
  const [tagging, setTagging] = useState<{ option: number; open: boolean; key: number } | null>(null)
  useRunningHead(stored ? stored.name : t('labels.new'))

  useEffect(() => {
    if (refusals > 0) formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
  }, [refusals])

  // Leaving a saved label with unsaved edits throws them away and says so,
  // as a recipe does. In a ref, so that it is said only on leaving.
  const unsaved = stored !== null && isChanged(draft, stored)
  const leftMessage = useRef('')
  useEffect(() => {
    leftMessage.current = unsaved ? t('labels.leftUnsaved') : ''
  }, [unsaved, t])
  useEffect(
    () => () => {
      if (leftMessage.current) toast(leftMessage.current)
    },
    [],
  )

  // A data source's own tags can't be given by a label.
  const tags = useMemo(() => sortByName(allTags.filter((tag) => tag.source === null)), [allTags])

  function refuse(problems: DraftErrors) {
    setErrors(problems)
    setRefusals((n) => n + 1)
  }

  async function save(event: FormEvent) {
    event.preventDefault()
    if (saving) return
    setStayed(0)
    const problems = draftErrors(draft)
    if (hasErrors(problems)) return refuse(problems)
    setErrors({})
    setSaving(true)
    try {
      await (stored ? update(stored) : create())
    } catch {
      refuse({ save: { key: 'common.saveFailed' } })
    } finally {
      setSaving(false)
    }
  }

  async function create() {
    const { data, error } = await api.POST('/api/labels', { body: toFields(draft) })
    if (!data) return refuse(serverErrors(error, draft))
    toast(t('labels.saved', { name: data.name }))
    void navigate(`/settings/labels/${data.id}`, { replace: true })
  }

  async function update(before: Label) {
    const put = (confirmed: boolean) =>
      api.PUT('/api/labels/{label_id}', { params: { path: { label_id: before.id } }, body: { ...toFields(draft), confirm: confirmed } })
    let answer = await put(false)
    if (answer.error && 'questions' in answer.error) {
      if (!(await confirm(lossRequest(t, before, answer.error.questions)))) return
      answer = await put(true)
    }
    const { data, error, response } = answer
    if (!data) return refuse(response.status === 404 ? { save: { key: 'labels.gone' } } : serverErrors(error, draft))
    setStored(data)
    setDraft((typed) => withSavedIds(typed, draft, data))
    setStayed(isReworded(before, data) ? data.corrected : 0)
    toast(t('labels.saved', { name: data.name }))
  }

  async function remove(label: Label) {
    const ok = await confirm({
      title: t('common.deleteTitle', { name: label.name }),
      message: <p>{t('labels.deleteMessage', { n: figureText(String(label.corrected)) }, label.corrected)}</p>,
      confirmLabel: t('common.delete'),
      destructive: true,
    })
    if (!ok) return
    setDeleteFailed(false)
    try {
      const { response } = await api.DELETE('/api/labels/{label_id}', { params: { path: { label_id: label.id } } })
      if (response.ok) {
        leftMessage.current = ''
        toast(t('labels.deleted', { name: label.name }))
        void navigate('/settings/labels')
        return
      }
    } catch {
      // said below
    }
    setDeleteFailed(true)
  }

  const correctionsPath = stored ? `/settings/labels/${stored.id}/corrections` : ''

  return (
    <article className="labels">
      <form ref={formRef} noValidate onSubmit={(event) => void save(event)}>
        <div className="labels-bar">
          <Link className={buttonClass({ variant: 'text-plain' })} to="/settings/labels">
            {t('labels.backToLabels')}
          </Link>
          <Button type="submit" variant="accent" small disabled={saving}>
            {t(saving ? 'labels.saving' : 'common.save')}
          </Button>
          {errors.save ? (
            <p className="field-error labels-bar-line" role="alert">
              {t(errors.save.key, errors.save.named)}
            </p>
          ) : null}
          <div role="status" className="labels-bar-line">
            {stayed > 0 ? (
              <p className="labels-stay">
                {t('labels.stay', { n: figureText(String(stayed)) }, stayed)} <Link to={correctionsPath}>{t('labels.stayLink')}</Link>
              </p>
            ) : null}
          </div>
        </div>
        <LabelForm
          draft={draft}
          errors={errors}
          isSaved={stored !== null}
          tags={tags}
          onChange={(patch) => {
            setDraft((d) => ({ ...d, ...patch }))
            setErrors((all) => without(all, Object.keys(patch)))
          }}
          onKind={(kind) => {
            setDraft((d) => withKind(d, kind))
            setErrors((all) => without(all, ['kind', 'options', 'rows', 'cutoff']))
          }}
          onOption={(key, patch) => {
            setDraft((d) => ({ ...d, options: d.options.map((option) => (option.key === key ? { ...option, ...patch } : option)) }))
            setErrors((all) => (all.rows?.[key] ? { ...all, rows: { ...all.rows, [key]: without(all.rows[key], Object.keys(patch)) } } : all))
          }}
          onOptions={(options) => {
            setDraft((d) => ({ ...d, options }))
            setErrors((all) => without(all, ['options']))
          }}
          onNewTag={(option) => setTagging((last) => ({ option, open: true, key: (last?.key ?? 0) + 1 }))}
        />
      </form>

      {stored ? (
        <Part title={t('labels.answers.title')}>
          <p className="labels-counts">
            {answeredText(t, stored)}
            {stored.corrected > 0 ? (
              <>
                {' · '}
                <Link to={correctionsPath}>{t('labels.corrected', { n: figureText(String(stored.corrected)) }, stored.corrected)}</Link>
              </>
            ) : null}
          </p>
          {stored.outdated > 0 ? (
            <p className="labels-note">{t('labels.answers.outdated', { n: figureText(String(stored.outdated)) }, stored.outdated)}</p>
          ) : null}
          {/* Task 11: running the label, which needs `stored` and no `unsaved` edits. */}
        </Part>
      ) : null}
      {/* Task 11: trying the draft as it stands, for a new label too (`toUnnamed(draft)`). */}

      {stored ? (
        <div className="labels-delete">
          <Button variant="text" onClick={() => void remove(stored)}>
            {t('labels.delete')}
          </Button>
          {deleteFailed ? (
            <p className="field-error" role="alert">
              {t('common.deleteFailed')}
            </p>
          ) : null}
        </div>
      ) : null}

      {tagging ? (
        <NewTag
          key={tagging.key}
          open={tagging.open}
          onClose={() => setTagging({ ...tagging, open: false })}
          onCreated={(tag) => {
            onTagCreated(tag)
            setDraft((d) => ({ ...d, options: d.options.map((option) => (option.key === tagging.option ? { ...option, tagId: tag.id } : option)) }))
            setErrors((all) => {
              const row = all.rows?.[tagging.option]
              return row ? { ...all, rows: { ...all.rows, [tagging.option]: without(row, ['tagId']) } } : all
            })
            setTagging({ ...tagging, open: false })
          }}
        />
      ) : null}
      {confirmSheet}
    </article>
  )
}

/** `problems` without those of the fields just changed. */
function without<T extends object>(problems: T, fields: readonly string[]): T {
  return Object.fromEntries(Object.entries(problems).filter(([field]) => !fields.includes(field))) as T
}

/** The question before a save that loses answers or corrections, with what
 * goes for each reason. */
function lossRequest(t: Translate, label: Label, questions: readonly LabelQuestion[]) {
  const answers = (n: number) => t('labels.ask.answers', { n: figureText(String(n)) }, n)
  const corrections = (n: number) => t('labels.ask.corrections', { n: figureText(String(n)) }, n)
  const sum = (of: (question: LabelQuestion) => number) => questions.reduce((n, question) => n + of(question), 0)
  // The label's own counts leave out foods that the source no longer has.
  const isMore =
    sum((question) => question.corrections) > label.corrected ||
    sum((question) => (question.type === 'clears_answers' ? question.answers : 0)) > label.answered + label.outdated
  const message: ReactNode = (
    <>
      {questions.map((question) => (
        <p key={question.type === 'drops_corrections' ? question.option_id : question.type}>
          {question.type === 'drops_corrections'
            ? t('labels.ask.drops', { name: question.name, n: figureText(String(question.corrections)) }, question.corrections)
            : t('labels.ask.clears', { answers: answers(question.answers), corrections: corrections(question.corrections) })}
        </p>
      ))}
      {isMore ? <p>{t('labels.ask.withdrawn')}</p> : null}
    </>
  )
  return { title: t('labels.ask.title'), message, confirmLabel: t('labels.ask.yes'), cancelLabel: t('labels.ask.no'), destructive: true }
}
