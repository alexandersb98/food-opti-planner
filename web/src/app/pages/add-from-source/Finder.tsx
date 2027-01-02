import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { api } from '../../../api/client'
import type { DataSourceSummary, FoodSummary, Label } from '../../../api/types'
import { figureText } from '../../../goals'
import { useLoad } from '../../hooks/useLoad'
import { useT } from '../../i18n/i18n'
import { Button } from '../../ui/button/Button'
import { LoadState } from '../../ui/loadState/LoadState'
import { FoodToAdd } from './FoodToAdd'
import { LabelFilters } from './LabelFilters'
import { check, filterText, labelOf, rowNumbers, rowText, type DraftFilter, type DraftSort, type LabelFilter, type NumberRef } from './labelQuery'
import { useCorrections } from './useCorrections'
import { useFoodSearch } from './useFoodSearch'

/** ms after the last key before a search or a filter's bound is sent */
const SEARCH_DELAY = 300

const NO_LABELS: Label[] = []

/** The source, the search, the filters and sorting by labels, the results, and
 * the chosen food in their place. The results stay on the page (hidden) while
 * a food is shown, so Back to results finds them, the search, the filters and
 * the scroll as they were. */
export function Finder({ source, picker }: { source: DataSourceSummary; picker: ReactNode }) {
  const t = useT()
  const [typed, setTyped] = useState('')
  const [query, setQuery] = useState('')
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const labelsLoad = useLoad((signal) => api.GET('/api/labels', { signal }))
  const labels = labelsLoad.data ?? NO_LABELS
  // the filters as typed, and as they were when the typing last paused
  const [filters, setFilters] = useState<readonly DraftFilter[]>([])
  const [settled, setSettled] = useState<readonly DraftFilter[]>([])
  const [sort, setSort] = useState<DraftSort | null>(null)
  const filterTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  // A label or option can be deleted somewhere else: what is on it is left
  // out, and named until the filters or the sort are changed.
  const isThere = (ref: NumberRef) => labelOf(labels, ref) !== undefined
  const shownFilters = filters.filter(isThere)
  const shownSort = sort && isThere(sort) ? sort : null
  const gone = new Set([...filters, ...(sort ? [sort] : [])].filter((one) => !isThere(one)).map((one) => one.name))
  const used = settled.flatMap((draft): { name: string; filter: LabelFilter }[] => {
    const label = labelOf(labels, draft)
    const filter = label && check(draft, label).filter
    return filter ? [{ name: draft.name, filter }] : []
  })
  const search = useFoodSearch(
    source.key,
    query,
    used.map((one) => one.filter),
    shownSort,
    labelsLoad.reload, // what was refused is then known to be gone or wrong
  )
  // the chosen food, of the source it was chosen from
  const [choice, setChoice] = useState<{ key: string; food: FoodSummary } | null>(null)
  const chosen = choice?.key === source.key ? choice.food : null
  const listRef = useRef<HTMLUListElement>(null)
  const countRef = useRef<HTMLParagraphElement>(null)
  const addFilterRef = useRef<HTMLButtonElement>(null)
  // the row to give focus back to after Back to results
  const backTo = useRef<number | null>(null)
  const searchId = useId()

  useEffect(
    () => () => {
      clearTimeout(timer.current)
      clearTimeout(filterTimer.current)
    },
    [],
  )

  const { foods, total, searching } = search
  // After Back the focus goes to the food's row. A correction may have taken
  // the food out of the list, at once or when the list has been loaded again.
  const isBack = useRef(false)
  useEffect(() => {
    if (chosen !== null || backTo.current === null) return
    if (!isBack.current || document.activeElement === document.body) {
      const row = listRef.current?.querySelector<HTMLElement>(`[data-food="${backTo.current}"]`)
      ;(row ?? countRef.current)?.focus()
    }
    isBack.current = searching
    if (!searching) backTo.current = null
  }, [chosen, foods, searching])

  const type = (text: string) => {
    // what was said of a deleted label has been read
    if (gone.size > 0) changeFilters(shownFilters)
    setTyped(text)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setQuery(text), SEARCH_DELAY)
  }

  const back = () => {
    backTo.current = chosen?.id ?? null
    if (chosen) corrections.forgetErrors(chosen.id)
    setChoice(null)
  }

  // A correction may be stored after Back, when the search is another one.
  const refreshList = useRef(() => {})
  useEffect(() => {
    refreshList.current = () => {
      labelsLoad.reload()
      search.refresh()
    }
  })
  const corrections = useCorrections(() => refreshList.current())

  const changeFilters = (next: readonly DraftFilter[], isTyping = false) => {
    setFilters(next)
    setSort(shownSort)
    clearTimeout(filterTimer.current)
    if (isTyping) filterTimer.current = setTimeout(() => setSettled(next), SEARCH_DELAY)
    else setSettled(next)
  }

  const changeSort = (next: DraftSort | null) => {
    setFilters(shownFilters)
    setSort(next)
  }

  // A refused filter is no failure while the labels are loaded again: it is
  // then left out, or what is wrong with it is told beside it.
  const isSearching = searching || (search.isRefused && labelsLoad.loading)
  const hasFailed = search.failed || (search.isRefused && !isSearching)
  const retry = () => {
    if (search.isRefused) labelsLoad.reload()
    search.retry()
  }
  const hasMore = foods.length < total && !hasFailed
  const nameOf = (labelId: number) => labels.find((label) => label.id === labelId)?.name
  const numberedLabels = new Set([...used.map((one) => one.filter.labelId), ...(shownSort ? [shownSort.labelId] : [])])
  const outdated = labels.filter((label) => label.outdated > 0 && numberedLabels.has(label.id))

  const count = [
    foods.length < total
      ? t('addFromSource.showing', { shown: figureText(String(foods.length)), total: figureText(String(total)) })
      : t('addFromSource.foods', { n: figureText(String(total)) }, total),
    ...search.unanswered.flatMap(({ label_id, count: n }) => {
      const label = nameOf(label_id)
      return label === undefined ? [] : [t('labels.filter.unanswered', { n: figureText(String(n)), label })]
    }),
  ].join(' · ')

  return (
    <>
      <div className="afs-results" hidden={chosen !== null}>
        {picker}
        <div className="afs-search">
          <SearchIcon />
          <label className="visually-hidden" htmlFor={searchId}>
            {t('addFromSource.search')}
          </label>
          <input
            id={searchId}
            type="search"
            className="afs-search-input"
            placeholder={t('addFromSource.search')}
            name="food-search"
            autoComplete="off"
            spellCheck={false}
            enterKeyHint="search"
            value={typed}
            onChange={(event) => type(event.target.value)}
          />
        </div>
        {labelsLoad.failed && !labelsLoad.data ? <LoadState of={labelsLoad} message={t('labels.loadFailed')} /> : null}
        {labels.length > 0 ? (
          <LabelFilters
            labels={labels}
            filters={shownFilters}
            settled={settled}
            sort={shownSort}
            addRef={addFilterRef}
            onFilters={changeFilters}
            onSort={changeSort}
          />
        ) : null}
        {[...gone].map((name) => (
          <p key={name} className="afs-alert" role="alert">
            {t('labels.filter.gone', { name })}
          </p>
        ))}
        <p ref={countRef} className="afs-count" role="status" tabIndex={-1}>
          {hasFailed || (isSearching && foods.length === 0) ? '' : count}
        </p>
        {outdated.length > 0 ? (
          <p className="afs-outdated">
            {t('labels.filter.outdated', {
              answers: outdated.map((label) => t('labels.filter.outdatedFor', { n: figureText(String(label.outdated)), label: label.name })).join(', '),
            })}
          </p>
        ) : null}
        {hasFailed ? (
          <LoadState of={{ failed: true, loading: false, reload: retry }} message={t('addFromSource.loadFailed')} />
        ) : foods.length === 0 ? (
          isSearching ? null : used.length === 0 ? (
            <p className="afs-quiet">{t('addFromSource.noResults')}</p>
          ) : (
            <div className="afs-none-pass">
              <p>{query.trim() ? t('labels.filter.noneMatching', { search: query.trim() }) : t('labels.filter.none')}</p>
              <ul>
                {used.map(({ name, filter }, i) => (
                  <li key={i}>{filterText(t, name, filter)}</li>
                ))}
              </ul>
              <Button
                small
                onClick={() => {
                  addFilterRef.current?.focus()
                  changeFilters([])
                }}
              >
                {t('labels.filter.clear')}
              </Button>
            </div>
          )
        ) : (
          <ul ref={listRef} className="afs-foods" aria-busy={isSearching}>
            {foods.map((food) => (
              <li key={food.id}>
                <button type="button" className="afs-food" data-food={food.id} onClick={() => setChoice({ key: source.key, food })}>
                  <span className="afs-food-name">{food.name}</span>
                  {food.groups.length > 0 ? <span className="afs-food-groups">{food.groups.join(', ')}</span> : null}
                  <RowNumbers numbers={rowNumbers(food, search.sortedBy)} labels={labels} />
                </button>
              </li>
            ))}
          </ul>
        )}
        {hasMore ? (
          <Button
            variant="ghost"
            block
            className="afs-more"
            aria-disabled={isSearching}
            onClick={() => {
              if (!isSearching) search.more()
            }}
          >
            {t('addFromSource.showMore')}
          </Button>
        ) : null}
      </div>
      {chosen ? (
        <FoodToAdd
          key={chosen.id}
          source={source}
          food={chosen}
          onBack={back}
          corrections={corrections}
        />
      ) : null}
    </>
  )
}

/** The numbers a food was filtered and sorted on. */
function RowNumbers({ numbers, labels }: { numbers: ReturnType<typeof rowNumbers>; labels: readonly Label[] }) {
  const t = useT()
  if (numbers.length === 0) return null
  return (
    <span className="afs-food-numbers">
      {numbers.map(({ label_id, number }, i) => {
        const text = rowText(t, labels, numbers, i)
        return text === null ? null : <span key={`${label_id}:${number}`}>{text}</span>
      })}
    </span>
  )
}

/** D2's magnifier. */
function SearchIcon() {
  return (
    <svg className="afs-search-icon" width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="10.5" cy="10.5" r="6.5" stroke="currentColor" strokeWidth="1.6" fill="none" />
      <path d="M15.5 15.5L21 21" stroke="currentColor" strokeWidth="1.6" />
    </svg>
  )
}
