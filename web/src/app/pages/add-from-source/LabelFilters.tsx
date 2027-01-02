import { useId, type RefObject } from 'react'
import type { Label } from '../../../api/types'
import { useT } from '../../i18n/i18n'
import { Button } from '../../ui/button/Button'
import { Select } from '../../ui/select/Select'
import {
  check,
  fullName,
  labelOf,
  newFilter,
  numberKey,
  numberName,
  numbersOf,
  parseBound,
  parseNumberKey,
  sortParam,
  topOf,
  withNumber,
  type DraftFilter,
  type DraftSort,
} from './labelQuery'

const BEST_MATCH = ''

/** The filters on labels' numbers, adding one, and what to sort the foods by.
 * Finder holds them; every filter and sort given is on a number there is. */
export function LabelFilters({
  labels,
  filters,
  settled,
  sort,
  addRef,
  onFilters,
  onSort,
}: {
  /** At least one. */
  labels: readonly Label[]
  filters: readonly DraftFilter[]
  /** The filters as they were when the typing last paused: what is wrong with
   * one is not told while it is typed. */
  settled: readonly DraftFilter[]
  sort: DraftSort | null
  /** The button that adds a filter, which gets the focus of a removed one. */
  addRef: RefObject<HTMLButtonElement | null>
  /** `isTyping`: more keys may follow. */
  onFilters: (filters: DraftFilter[], isTyping?: boolean) => void
  onSort: (sort: DraftSort | null) => void
}) {
  const t = useT()
  const sortId = useId()

  function add() {
    // a label not filtered on yet, if there is one
    const label = labels.find((l) => !filters.some((filter) => filter.labelId === l.id)) ?? labels[0]!
    const number = numbersOf(label)[0]!
    onFilters([...filters, newFilter(label, number, fullName(t, label, number))])
  }

  function sortBy(value: string) {
    if (value === BEST_MATCH) return onSort(null)
    const ref = parseNumberKey(value)
    const label = labelOf(labels, ref)
    if (label) onSort({ ...ref, desc: value.endsWith(':desc'), name: fullName(t, label, ref.number) })
  }

  return (
    <div className="afs-by-label">
      {filters.map((filter) => (
        <FilterLine
          key={filter.key}
          labels={labels}
          filter={filter}
          settled={settled.find((one) => one.key === filter.key)}
          onChange={(next, isTyping) => onFilters(filters.map((one) => (one.key === filter.key ? next : one)), isTyping)}
          onRemove={() => {
            addRef.current?.focus()
            onFilters(filters.filter((one) => one.key !== filter.key))
          }}
        />
      ))}
      <div className="afs-by-label-foot">
        <Button ref={addRef} variant="text" onClick={add}>
          <span>
            <span aria-hidden="true">+ </span>
            {t('labels.filter.add')} <span className="afs-add-on">{t('labels.filter.addOn')}</span>
          </span>
        </Button>
        <div className="afs-sort">
          <label htmlFor={sortId}>{t('labels.filter.sort')}</label>
          <Select
            id={sortId}
            annotation
            value={sort ? sortParam(sort) : BEST_MATCH}
            onValueChange={sortBy}
            options={[
              { value: BEST_MATCH, label: t('labels.filter.bestMatch') },
              ...labels.map((label) => ({
                group: label.name,
                options: numbersOf(label).flatMap((number) => {
                  // the select shows an option without its group
                  const name = label.kind === 'choice' ? numberName(t, label, number) : number === 'confidence' ? fullName(t, label, number) : label.name
                  return [true, false].map((desc) => ({
                    value: sortParam({ labelId: label.id, number, desc }),
                    label: t(desc ? 'labels.filter.highest' : 'labels.filter.lowest', { number: name }),
                  }))
                }),
              })),
            ]}
          />
        </div>
      </div>
    </div>
  )
}

function FilterLine({
  labels,
  filter,
  settled,
  onChange,
  onRemove,
}: {
  labels: readonly Label[]
  filter: DraftFilter
  settled: DraftFilter | undefined
  onChange: (filter: DraftFilter, isTyping?: boolean) => void
  onRemove: () => void
}) {
  const t = useT()
  const id = useId()
  const label = labelOf(labels, filter)
  if (!label) return null
  const { number } = filter
  const isScore = number === 'score'
  const name = fullName(t, label, number)
  const { problem: current } = check(filter, label)
  const problem = current && settled && check(settled, label).problem === current ? current : null
  const noteId = problem ? `${id}-note` : undefined

  function choose(key: string) {
    const ref = parseNumberKey(key)
    const chosen = labelOf(labels, ref)
    if (chosen) onChange(withNumber(filter, ref, fullName(t, chosen, ref.number)))
  }

  return (
    <div className="afs-filter" role="group" aria-label={name}>
      <div className="afs-filter-number">
        <label htmlFor={id}>
          {label.name}
          <span className="visually-hidden">: {t('labels.filter.number')}</span>
        </label>
        <Select
          id={id}
          annotation
          autoFocus
          value={numberKey(filter)}
          onValueChange={choose}
          options={labels.map((one) => ({
            group: one.name,
            options: numbersOf(one).map((n) => ({ value: numberKey({ labelId: one.id, number: n }), label: numberName(t, one, n) })),
          }))}
        />
      </div>
      <div className="afs-filter-bounds">
        {(['min', 'max'] as const).map((end) => (
          <span key={end} className="afs-bound">
            <label htmlFor={`${id}-${end}`}>{t(`labels.filter.${end}`)}</label>
            <input
              id={`${id}-${end}`}
              className="num"
              inputMode={isScore ? 'decimal' : 'numeric'}
              autoComplete="off"
              maxLength={4}
              value={filter[end]}
              onChange={(event) => onChange({ ...filter, [end]: event.target.value }, true)}
              aria-invalid={problem === 'crossed' || (problem === 'bound' && parseBound(filter[end], label, number) === undefined) || undefined}
              aria-describedby={noteId}
            />
            {isScore ? null : <span aria-hidden="true">%</span>}
          </span>
        ))}
      </div>
      <Button variant="icon" className="afs-filter-remove" aria-label={t('labels.filter.remove', { name })} onClick={onRemove}>
        ×
      </Button>
      {problem === 'empty' ? (
        <p id={noteId} className="field-hint">
          {t('labels.filter.empty', { max: topOf(label, number) })}
        </p>
      ) : problem ? (
        <p id={noteId} className="field-error" role="alert">
          {problem === 'crossed' ? t('labels.filter.crossed') : t(isScore ? 'labels.filter.scoreWrong' : 'labels.filter.percentWrong', { max: topOf(label, number) })}
        </p>
      ) : null}
    </div>
  )
}
