import { fieldErrors } from '../../../api/errors'
import type { Label, LabelFields, UnnamedLabel } from '../../../api/types'
import type { Named } from '../../../translator'

// A label as it is edited: the draft and its checks, and the way to and from
// the server's fields. No React here.

export type LabelKind = Label['kind']

/** The kinds, in the order the form offers them. */
export const KINDS: readonly LabelKind[] = ['yes_no', 'choice', 'score']

/** The server's limits. */
export const LIMITS = {
  name: 100,
  question: 1000,
  optionName: { yes_no: 100, choice: 100, score: 200 },
  description: 500,
  minOptions: 2,
  maxOptions: { yes_no: 2, choice: 20, score: 10 },
  cutoff: { min: 1, max: 100, default: 80 },
} as const

/** A possible answer as typed; for a score a level, whose text is the name. */
export interface DraftOption {
  /** Its own for as long as the page is open, wherever it is moved. */
  key: number
  /** The stored option it is; null for a new one. */
  id: number | null
  name: string
  description: string
  tagId: number | null
}

export interface LabelDraft {
  name: string
  kind: LabelKind
  question: string
  addTag: boolean
  /** In percent, as text while it is typed. */
  cutoff: string
  /** For yes/no always No and then Yes. */
  options: readonly DraftOption[]
  /** The options of the other kinds, as they were when the kind was changed,
   * so that changing it back loses nothing. */
  parked: Partial<Record<LabelKind, readonly DraftOption[]>>
}

let lastKey = 0

export function emptyOption(name = ''): DraftOption {
  return { key: ++lastKey, id: null, name, description: '', tagId: null }
}

const emptyOptions = (kind: LabelKind) => (kind === 'yes_no' ? [emptyOption('No'), emptyOption('Yes')] : [emptyOption(), emptyOption()])

export function emptyDraft(kind: LabelKind): LabelDraft {
  return { name: '', kind, question: '', addTag: false, cutoff: String(LIMITS.cutoff.default), options: emptyOptions(kind), parked: {} }
}

export function draftOf(label: Label): LabelDraft {
  return {
    name: label.name,
    kind: label.kind,
    question: label.question,
    addTag: label.add_tag,
    cutoff: String(label.tag_cutoff),
    options: label.options.map((option) => ({
      key: ++lastKey,
      id: option.id,
      name: option.name,
      description: option.description ?? '',
      tagId: option.tag_id,
    })),
    parked: {},
  }
}

export function withKind(draft: LabelDraft, kind: LabelKind): LabelDraft {
  return {
    ...draft,
    kind,
    options: draft.parked[kind] ?? emptyOptions(kind),
    parked: { ...draft.parked, [draft.kind]: draft.options },
  }
}

/** The options with the one at `index` moved `by` places. */
export function moved(options: readonly DraftOption[], index: number, by: -1 | 1): readonly DraftOption[] {
  const next = [...options]
  const [option] = next.splice(index, 1)
  if (option) next.splice(index + by, 0, option)
  return next
}

/** The draft after a save: its options are now the stored ones, and what was
 * typed since it was sent stays. */
export function withSavedIds(draft: LabelDraft, sent: LabelDraft, saved: Label): LabelDraft {
  const ids = new Map(sent.options.map((option, i) => [option.key, saved.options[i]?.id ?? null]))
  return { ...draft, options: draft.options.map((option) => ({ ...option, id: ids.get(option.key) ?? option.id })) }
}

/** The cutoff as a number, or null if it is none that is allowed. */
function cutoffOf(draft: LabelDraft): number | null {
  const text = draft.cutoff.trim()
  const number = /^\d{1,3}$/.test(text) ? Number(text) : 0
  return number >= LIMITS.cutoff.min && number <= LIMITS.cutoff.max ? number : null
}

/** A name on one line, as it is stored. */
const oneLine = (text: string) => text.trim().replace(/\s+/g, ' ')

/** The draft as the server takes it from Try: all of the label but its name,
 * which may still be missing or wrong. */
export function toUnnamed(draft: LabelDraft): UnnamedLabel {
  const { kind } = draft
  return {
    kind,
    question: draft.question.trim(),
    add_tag: kind !== 'score' && draft.addTag,
    // A wrong one that is out of sight is no reason to refuse the label.
    tag_cutoff: cutoffOf(draft) ?? LIMITS.cutoff.default,
    options: draft.options.map((option, i) => ({
      id: option.id,
      name: oneLine(option.name),
      description: kind === 'score' ? null : option.description.trim() || null,
      tag_id: canHaveTag(kind, i) ? option.tagId : null,
    })),
  }
}

/** The draft as the server takes it. Only for one without `draftErrors`. */
export function toFields(draft: LabelDraft): LabelFields {
  return { name: draft.name.trim(), ...toUnnamed(draft) }
}

/** Whether the option at `index` can give a tag: No and a level can't. */
export const canHaveTag = (kind: LabelKind, index: number) => (kind === 'yes_no' ? index === 1 : kind === 'choice')

/** Whether saving the draft would change the label. */
export function isChanged(draft: LabelDraft, label: Label): boolean {
  // A cutoff that can't be read is sent as another one, but it was typed.
  if (draft.addTag && cutoffOf(draft) === null) return true
  return JSON.stringify(toFields(draft)) !== JSON.stringify(toFields(draftOf(label)))
}

/** Whether a save changed what Jev is asked, so that a correction may no
 * longer be right: the question, or an option new, gone, renamed or
 * described in another way. */
export function isReworded(before: Label, after: Label): boolean {
  const old = new Map(before.options.map((option) => [option.id, option]))
  return (
    before.question !== after.question ||
    before.options.length !== after.options.length ||
    after.options.some(({ id, name, description }) => {
      const was = old.get(id)
      return !was || was.name !== name || was.description !== description
    })
  )
}

/** What is wrong with a field: a message's key and its values. */
export interface Problem {
  key: string
  named?: Named
}

export type OptionProblems = Partial<Record<'name' | 'description' | 'tagId', Problem>>

/** What is wrong with a draft, by field; an option's by its key, so that a
 * problem stays with its option when that is moved. */
export interface DraftErrors extends Partial<Record<'name' | 'kind' | 'question' | 'cutoff' | 'options' | 'save', Problem>> {
  rows?: Readonly<Record<number, OptionProblems>>
}

const tooLong = (max: number): Problem => ({ key: 'labels.tooLong', named: { max } })
const length = (text: string) => [...text].length // as the server counts

const cutoffProblem: Problem = { key: 'labels.tags.cutoffRange', named: { min: LIMITS.cutoff.min, max: LIMITS.cutoff.max } }
const requiredName = (kind: LabelKind): Problem => ({ key: kind === 'score' ? 'labels.options.levelRequired' : 'labels.options.nameRequired' })
const duplicateName = (kind: LabelKind): Problem => ({ key: kind === 'score' ? 'labels.options.duplicateLevel' : 'labels.options.duplicate' })
const optionCount = (kind: LabelKind): Problem => ({
  key: 'labels.options.count',
  named: { min: LIMITS.minOptions, max: LIMITS.maxOptions[kind] },
})

/** What the server would refuse; empty for a draft that can be sent. Without
 * `name` it is what matters to Try. */
export function draftErrors(draft: LabelDraft): DraftErrors {
  const { kind, options } = draft
  const errors: DraftErrors = {}
  const name = draft.name.trim()
  if (!name) errors.name = { key: 'common.nameRequired' }
  else if (length(name) > LIMITS.name) errors.name = tooLong(LIMITS.name)

  const question = draft.question.trim()
  if (!question) errors.question = { key: 'labels.questionRequired' }
  else if (length(question) > LIMITS.question) errors.question = tooLong(LIMITS.question)

  if (kind !== 'score' && draft.addTag && cutoffOf(draft) === null) errors.cutoff = cutoffProblem
  if (options.length < LIMITS.minOptions || options.length > LIMITS.maxOptions[kind]) errors.options = optionCount(kind)

  const rows: Record<number, OptionProblems> = {}
  const seen = new Set<string>()
  for (const option of options) {
    const row: OptionProblems = {}
    const text = oneLine(option.name)
    const folded = text.toLowerCase()
    if (!text) row.name = requiredName(kind)
    else if (length(text) > LIMITS.optionName[kind]) row.name = tooLong(LIMITS.optionName[kind])
    else if (seen.has(folded)) row.name = duplicateName(kind)
    seen.add(folded)
    if (kind !== 'score' && length(option.description.trim()) > LIMITS.description) row.description = tooLong(LIMITS.description)
    if (Object.keys(row).length) rows[option.key] = row
  }
  if (Object.keys(rows).length) errors.rows = rows
  return errors
}

export const hasErrors = (errors: DraftErrors) => Object.keys(errors).length > 0

/** The server's refusal of the draft `sent`, on the fields of the draft as it
 * is `now`. What belongs to no field that is shown is said of the save. */
export function serverErrors(error: unknown, sent: LabelDraft, now: LabelDraft = sent): DraftErrors {
  const errors: DraftErrors = {}
  const rows: Record<number, OptionProblems> = {}
  for (const [field, type] of Object.entries(fieldErrors(error))) {
    const [, index, part] = /^options\.(\d+)\.(\w+)$/.exec(field) ?? []
    const option = index === undefined ? undefined : sent.options[Number(index)]
    if (option && part) {
      if (!now.options.some(({ key }) => key === option.key)) continue // removed since
      const problem = optionProblem(part, type, sent.kind)
      if (part === 'tag_id' && !now.addTag) errors.save = { key: 'labels.tags.hiddenProblem' }
      // No and Yes have a field for their description only.
      else if (part === 'description' || sent.kind === 'yes_no') rows[option.key] = { ...rows[option.key], [part === 'tag_id' ? 'tagId' : 'description']: problem }
      else rows[option.key] = { ...rows[option.key], [part === 'tag_id' ? 'tagId' : 'name']: problem }
    } else if (field === 'name') errors.name = nameProblem(type)
    else if (field === 'question') errors.question = textProblem(type, 'labels.questionRequired', LIMITS.question)
    else if (field === 'kind') errors.kind = { key: 'labels.kind.fixed' }
    else if (field === 'tag_cutoff') errors[now.addTag ? 'cutoff' : 'save'] = cutoffProblem
    else if (field === 'options') errors.options = optionCount(sent.kind)
  }
  if (Object.keys(rows).length) errors.rows = rows
  return hasErrors(errors) ? errors : { save: { key: 'common.saveFailed' } }
}

function textProblem(type: string | undefined, required: string, max: number): Problem {
  if (type === 'string_too_short') return { key: required }
  if (type === 'string_too_long') return tooLong(max)
  return { key: 'labels.refused' }
}

function nameProblem(type: string | undefined): Problem {
  return type === 'name_in_use' ? { key: 'labels.nameInUse' } : textProblem(type, 'common.nameRequired', LIMITS.name)
}

function optionProblem(part: string, type: string | undefined, kind: LabelKind): Problem {
  if (part === 'id') return { key: 'labels.options.gone' }
  if (part === 'tag_id') return { key: type === 'source_tag' ? 'labels.tags.source' : 'labels.tags.gone' }
  if (part === 'description') return textProblem(type, 'labels.refused', LIMITS.description)
  if (type === 'duplicate') return duplicateName(kind)
  return textProblem(type, requiredName(kind).key, LIMITS.optionName[kind])
}
