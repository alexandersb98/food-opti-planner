import { useRef } from 'react'
import { api } from '../../../api/client'
import type { FoodPage, FoodSummary } from '../../../api/types'
import { useLoad } from '../../hooks/useLoad'
import { filterParam, sortParam, type LabelFilter, type LabelSort } from './labelQuery'

interface Found {
  foods: FoodSummary[]
  total: number
  unanswered: FoodPage['unanswered']
  /** What they are sorted by, which a newer choice may not be yet. */
  sort: LabelSort | null
  /** The server refused a filter or the sort. */
  isRefused?: boolean
}

const NONE: Found = { foods: [], total: 0, unanswered: [], sort: null }

/** The foods matching the search and passing the filters, a page at a time,
 * loaded by `useLoad`: a newer search, filter or sort (or leaving) aborts and
 * ignores the one before, Show more included. The foods shown stay until a
 * new search answers, except that another source starts with none.
 * `onRefused` is called when the server refuses a filter or the sort, as it
 * does when the label was changed or deleted somewhere else. */
export function useFoodSearch(
  sourceKey: string,
  query: string,
  filters: readonly LabelFilter[],
  sort: LabelSort | null,
  onRefused: () => void,
) {
  // the foods Show more appends the next page to; none for a new search
  const shownBefore = useRef<FoodSummary[]>([])
  // how many foods to ask for, when more than a page
  const wanted = useRef(0)
  const asked = { filter: filters.map(filterParam), sort: sort ? sortParam(sort) : undefined }
  const load = useLoad<Found>(
    async (signal) => {
      let foods = shownBefore.current
      const least = wanted.current
      shownBefore.current = []
      wanted.current = 0
      for (;;) {
        const { data, response } = await api.GET('/api/data-sources/{key}/foods', {
          params: {
            path: { key: sourceKey },
            query: { search: query, offset: foods.length, ...(asked.filter.length > 0 ? { filter: asked.filter } : {}), sort: asked.sort },
          },
          signal,
        })
        if (response.status === 422 && !signal.aborted) {
          onRefused()
          return { data: { ...NONE, isRefused: true } }
        }
        if (!data) return {}
        foods = [...foods, ...data.foods]
        if (foods.length >= Math.min(least, data.total) || data.foods.length === 0) {
          return { data: { foods, total: data.total, unanswered: data.unanswered, sort } }
        }
      }
    },
    JSON.stringify([sourceKey, query, asked]),
    { group: sourceKey },
  )
  const { foods, total, unanswered, sort: sortedBy, isRefused = false } = load.data ?? NONE
  return {
    foods,
    total,
    unanswered,
    sortedBy,
    isRefused,
    searching: load.loading,
    failed: load.failed,
    // the next page, kept apart from a Try again, which starts over
    more: () => {
      shownBefore.current = foods
      load.reload()
    },
    /** Asks again for as many foods as are shown. */
    refresh: () => {
      wanted.current = foods.length
      load.reload()
    },
    retry: load.reload,
  }
}
