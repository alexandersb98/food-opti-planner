import type { FoodSummary, Label } from '../../../api/types'
import type { Translate } from '../../../translator'
import { percentText, scoreText } from '../labels/figures'

// Filtering and sorting the foods on the labels' numbers: the filters as they
// are typed, their checks, and how the server reads them. No React here.

/** Which of a label's numbers: an option's id, or one of a score's two. */
export type LabelNumber = number | 'score' | 'confidence'

export interface NumberRef {
  labelId: number
  number: LabelNumber
}

/** A filter the server takes: it has a bound, and they don't cross. */
export interface LabelFilter extends NumberRef {
  min: number | null
  max: number | null
}

export interface LabelSort extends NumberRef {
  desc: boolean
}

/** A filter as it is typed. */
export interface DraftFilter extends NumberRef {
  /** Its own for as long as the sheet is open. */
  key: number
  /** What it is called, kept to name it once its label is gone. */
  name: string
  min: string
  max: string
}

export type DraftSort = LabelSort & Pick<DraftFilter, 'name'>

export const numberKey = ({ labelId, number }: NumberRef) => `${labelId}:${number}`

export function parseNumberKey(key: string): NumberRef {
  const [labelId, number] = key.split(':')
  return { labelId: Number(labelId), number: number === 'score' || number === 'confidence' ? number : Number(number) }
}

/** As `parse_filter` and `parse_sort` in `server/label_filters.py` read them. */
export const filterParam = (filter: LabelFilter) => `${numberKey(filter)}:${filter.min ?? ''}:${filter.max ?? ''}`
export const sortParam = (sort: LabelSort) => `${numberKey(sort)}:${sort.desc ? 'desc' : 'asc'}`

/** The numbers a label can be filtered and sorted on. */
export function numbersOf(label: Label): LabelNumber[] {
  if (label.kind === 'score') return ['score', 'confidence']
  const options = label.kind === 'yes_no' ? label.options.slice(1) : label.options // of yes/no only Yes
  return options.map((option) => option.id)
}

/** The label of a number, if both still exist. */
export function labelOf(labels: readonly Label[], { labelId, number }: NumberRef): Label | undefined {
  const label = labels.find((l) => l.id === labelId)
  return label && numbersOf(label).includes(number) ? label : undefined
}

const START = { percent: { min: '80', max: '' }, score: { min: '', max: '' } }
const startOf = (number: LabelNumber) => (number === 'score' ? START.score : START.percent)

let lastKey = 0

export function newFilter(label: Label, number: LabelNumber, name: string): DraftFilter {
  return { key: ++lastKey, labelId: label.id, number, name, ...startOf(number) }
}

/** The filter on another number. Its bounds stay, unless they are percents
 * and the other is a score, or the reverse. */
export function withNumber(filter: DraftFilter, to: NumberRef, name: string): DraftFilter {
  const isOtherScale = (filter.number === 'score') !== (to.number === 'score')
  return { ...filter, ...to, name, ...(isOtherScale ? startOf(to.number) : {}) }
}

/** The highest a number can be. */
export const topOf = (label: Label, number: LabelNumber) => (number === 'score' ? label.options.length - 1 : 100)

/** A bound as typed: null when there is none, undefined when it is no such
 * number. A score may have one decimal, after a point or a comma. */
export function parseBound(typed: string, label: Label, number: LabelNumber): number | null | undefined {
  const text = typed.trim()
  if (!text) return null
  if (!(number === 'score' ? /^\d{1,2}([.,]\d)?$/ : /^\d{1,3}$/).test(text)) return undefined
  const bound = Number(text.replace(',', '.'))
  return bound <= topOf(label, number) ? bound : undefined
}

/** empty: no bound yet; bound: one that is no such number; crossed: the
 * lowest is above the highest. */
export type FilterProblem = 'empty' | 'bound' | 'crossed'

/** The filter as the server takes it, or why it can't be sent. */
export function check(draft: DraftFilter, label: Label): { filter: LabelFilter; problem?: never } | { filter?: never; problem: FilterProblem } {
  const { labelId, number } = draft
  const min = parseBound(draft.min, label, number)
  const max = parseBound(draft.max, label, number)
  if (min === undefined || max === undefined) return { problem: 'bound' }
  if (min === null && max === null) return { problem: 'empty' }
  if (min !== null && max !== null && min > max) return { problem: 'crossed' }
  return { filter: { labelId, number, min, max } }
}

// ---------- in words ----------

/** A number under its label's heading: "Base ingredient". */
export function numberName(t: Translate, label: Label, number: LabelNumber): string {
  if (number === 'score') return t('labels.kind.score')
  if (number === 'confidence') return t('labels.filter.confidence')
  return label.options.find((option) => option.id === number)?.name ?? ''
}

/** A number by itself: "Kind of food: Base ingredient". */
export function fullName(t: Translate, label: Label, number: LabelNumber): string {
  return label.kind === 'yes_no' ? label.name : t('labels.filter.of', { label: label.name, number: numberName(t, label, number) })
}

/** A bound or a food's number as shown: "80 %", or "1.5" for a score. */
export const valueText = (number: LabelNumber, value: number) => (number === 'score' ? scoreText(value) : percentText(value / 100))

/** A filter in words: "Kind of food: Base ingredient at least 80 %". */
export function filterText(t: Translate, name: string, { number, min, max }: LabelFilter): string {
  const [least, most] = [min, max].map((bound) => (bound === null ? '' : valueText(number, bound)))
  if (max === null) return t('labels.filter.least', { name, min: least! })
  if (min === null) return t('labels.filter.most', { name, max: most! })
  return t('labels.filter.range', { name, min: least!, max: most! })
}

/** A number in a food's row; null when the food has none. */
type RowNumber = Omit<FoodSummary['numbers'][number], 'value'> & { value: number | null }

/** The numbers of a food's row: the server's, and the one it is sorted by
 * also when the food has none. */
export function rowNumbers({ numbers }: FoodSummary, sortedBy: NumberRef | null): RowNumber[] {
  if (!sortedBy || numbers.some((one) => one.label_id === sortedBy.labelId && one.number === sortedBy.number)) return numbers
  return [...numbers, { label_id: sortedBy.labelId, number: sortedBy.number, value: null, corrected: false }]
}

/** What a row says of one of its numbers: "Base ingredient 91 %", or "Base
 * ingredient · yours" for the answer the user chose. The label is named too
 * where the row has another number of the same name. */
export function rowText(t: Translate, labels: readonly Label[], all: readonly RowNumber[], index: number): string | null {
  const names = all.map(({ label_id, number }) => {
    const label = labelOf(labels, { labelId: label_id, number })
    if (!label) return null
    return { full: fullName(t, label, number), short: label.kind === 'choice' ? numberName(t, label, number) : number === 'score' ? label.name : null }
  })
  const [name, { number, value, corrected }] = [names[index], all[index]!]
  if (!name) return null
  const isShared = names.some((other, i) => i !== index && other?.short === name.short)
  const shown = name.short === null || isShared ? name.full : name.short
  if (corrected && typeof number === 'number' && value === 100) return t('labels.filter.yours', { answer: shown })
  const text = `${shown} ${value === null ? t('labels.food.noNumber') : valueText(number, value)}`
  return corrected ? t('labels.filter.yours', { answer: text }) : text
}
