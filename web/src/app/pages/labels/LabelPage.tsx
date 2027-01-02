import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { api } from '../../../api/client'
import type { Label, LabelQuestion, Tag } from '../../../api/types'
import { figureText } from '../../../goals'
import { sortByName } from '../../../lists'
import { loadAll } from '../../../load'
import type { Translate } from '../../../translator'
import { useJevConfigured } from '../../hooks/useJevConfigured'
import { useLoad } from '../../hooks/useLoad'
import { useT } from '../../i18n/i18n'
import { useRunningHead } from '../../shell/runningHead'
import { toast } from '../../shell/toast'
import { labelRun } from '../../stores/labelRun'
import { tagsList } from '../../stores/sharedLists'
import { Button, buttonClass } from '../../ui/button/Button'
import { useConfirm } from '../../ui/confirm/Confirm'
import { LoadState } from '../../ui/loadState/LoadState'
import { draftErrors, draftOf, emptyDraft, hasErrors, isChanged, isReworded, serverErrors, toFields, withKind, withSavedIds, type DraftErrors, type LabelDraft } from './labelDraft'
import { LabelForm, Part } from './LabelForm'
import { answeredText } from './Labels'
import { NewTag } from './NewTag'
import type { OptionPatch } from './OptionRows'
import { RunLabel } from './RunLabel'
import { TryLabel } from './TryLabel'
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
  // Saving a new label: its own page opens next, without what would be typed
  // meanwhile, so nothing can be.
  const creating = saving && stored === null
  const latestDraft = useRef(draft)
  const off = useJevConfigured() === false
  const isHere = useRef(false)
  const saveRef = useRef<HTMLButtonElement>(null)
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

  useEffect(() => {
    latestDraft.current = draft
  }, [draft])
  useEffect(() => {
    isHere.current = true
    return () => {
      isHere.current = false
    }
  }, [])

  useFreshCounts(stored?.id ?? null, saving, setStored)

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

  function edit(change: (draft: LabelDraft) => LabelDraft, problems: (all: DraftErrors) => DraftErrors) {
    if (creating) return
    setDraft(change)
    setErrors(problems)
  }

  function refuse(problems: DraftErrors) {
    setErrors(problems)
    setRefusals((n) => n + 1)
  }

  /** What a trial needs is all but the name. */
  function checkToTry() {
    const problems = without(draftErrors(draft), ['name'])
    if (hasErrors(problems)) refuse(problems)
    return !hasErrors(problems)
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
    if (!data) return refuse(serverErrors(error, draft, latestDraft.current))
    toast(t('labels.saved', { name: data.name }))
    if (isHere.current) void navigate(`/settings/labels/${data.id}`, { replace: true })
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
    if (!data) return refuse(response.status === 404 ? { save: { key: 'labels.gone' } } : serverErrors(error, draft, latestDraft.current))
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
        if (isHere.current) void navigate('/settings/labels')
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
      <form ref={formRef} noValidate aria-busy={creating || undefined} onSubmit={(event) => void save(event)}>
        <div className="labels-bar">
          <Link className={buttonClass({ variant: 'text-plain' })} to="/settings/labels">
            {t('labels.backToLabels')}
          </Link>
          <Button ref={saveRef} type="submit" variant="accent" small disabled={saving}>
            {t(saving ? 'labels.saving' : 'common.save')}
          </Button>
          {errors.save ? (
            <p className="field-error labels-bar-line" role="alert">
              {t(errors.save.key, errors.save.named)}
            </p>
          ) : null}
          <div role="status" className="labels-bar-line">
            {stayed > 0 ? (
              <>
                <p className="labels-stay">
                  {t('labels.stay', { n: figureText(String(stayed)) }, stayed)} <Link to={correctionsPath}>{t('labels.stayLink')}</Link>
                </p>
                <Button
                  variant="icon"
                  aria-label={t('labels.stayClose')}
                  onClick={() => {
                    setStayed(0)
                    saveRef.current?.focus()
                  }}
                >
                  <span aria-hidden="true">×</span>
                </Button>
              </>
            ) : null}
          </div>
        </div>
        <LabelForm
          draft={draft}
          errors={errors}
          isSaved={stored !== null}
          tags={tags}
          onChange={(patch) => edit((d) => ({ ...d, ...patch }), (all) => without(all, Object.keys(patch)))}
          onKind={(kind) => edit((d) => withKind(d, kind), (all) => without(all, ['kind', 'options', 'rows', 'cutoff']))}
          onOption={(key, patch) => edit((d) => withOption(d, key, patch), (all) => withoutRow(all, key, Object.keys(patch)))}
          onOptions={(options) => edit((d) => ({ ...d, options }), (all) => without(all, ['options']))}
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
          <RunLabel label={stored} unsaved={unsaved} off={off} />
        </Part>
      ) : null}
      <TryLabel draft={draft} check={checkToTry} off={off} />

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
            edit((d) => withOption(d, tagging.option, { tagId: tag.id }), (all) => withoutRow(all, tagging.option, ['tagId']))
            setTagging({ ...tagging, open: false })
          }}
        />
      ) : null}
      {confirmSheet}
    </article>
  )
}

/** Reads the label's counts again after each call of its run. Its other
 * fields are left alone, as is the draft: those are the form's. */
function useFreshCounts(id: number | null, saving: boolean, setStored: (update: (label: Label | null) => Label | null) => void) {
  const run = useSyncExternalStore(labelRun.subscribe, labelRun.getSnapshot)
  // Changes with every answer and at the end.
  const answer = run.labelId === id && (run.remaining !== null || run.end) ? `${run.done} ${run.failed} ${run.remaining} ${run.end}` : null
  useEffect(() => {
    // Not during a save, whose own counts are newer.
    if (id === null || answer === null || saving) return
    const controller = new AbortController()
    api.GET('/api/labels/{label_id}', { params: { path: { label_id: id } }, signal: controller.signal }).then(
      ({ data }) => {
        if (!data || controller.signal.aborted) return
        const { food_count, answered, outdated, corrected, due } = data
        setStored((label) => label && { ...label, food_count, answered, outdated, corrected, due })
      },
      () => {}, // the counts stay as they were
    )
    return () => controller.abort()
  }, [id, answer, saving, setStored])
}

/** `problems` without those of the fields just changed. */
function without<T extends object>(problems: T, fields: readonly string[]): T {
  return Object.fromEntries(Object.entries(problems).filter(([field]) => !fields.includes(field))) as T
}

/** The same for the fields of the option with this key. */
function withoutRow(problems: DraftErrors, key: number, fields: readonly string[]): DraftErrors {
  const row = problems.rows?.[key]
  return row ? { ...problems, rows: { ...problems.rows, [key]: without(row, fields) } } : problems
}

/** The draft with some fields of the option with this key changed. */
function withOption(draft: LabelDraft, key: number, patch: OptionPatch): LabelDraft {
  return { ...draft, options: draft.options.map((option) => (option.key === key ? { ...option, ...patch } : option)) }
}

/** The question before a save that loses answers or corrections, with what
 * goes for each reason. */
function lossRequest(t: Translate, label: Label, questions: readonly LabelQuestion[]) {
  const answers = (n: number) => t('labels.ask.answers', { n: figureText(String(n)) }, n)
  const corrections = (n: number) => t('labels.ask.corrections', { n: figureText(String(n)) }, n)
  const sum = (of: (question: LabelQuestion) => number) => questions.reduce((n, question) => n + of(question), 0)
  // The label's own counts leave out foods that the source no longer has, and
  // may be from before a run or a correction somewhere else.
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
