import { useEffect, useRef } from 'react'
import { api } from '../../api/client'
import { loadAll } from '../../load'
import { attributesList } from '../stores/sharedLists'
import { useLoad } from './useLoad'

/** Where the user chooses what Mathem's columns fill. */
export const MATHEM_PAGE = '/settings/data-sources/mathem'

export interface MathemMapping {
  /** The attribute that the price fills, or null when it fills none;
   * undefined when its name isn't known. */
  price: string | null | undefined
  /** Whether any nutrient fills an attribute. */
  nutrition: boolean
}

/** What Mathem's columns fill, or null until that is known: also on a server
 * that never had Mathem on. It is read again whenever `list`, what the page
 * shows, is replaced by a newer one: another tab may have changed it. */
export function useMathemMapping(list?: unknown): MathemMapping | null {
  const { data, reload } = useLoad((signal) =>
    loadAll({
      source: api.GET('/api/data-sources/{key}', { params: { path: { key: 'mathem' } }, signal }),
      attributes: attributesList.loadCall(),
    }),
  )
  const seen = useRef(list)
  useEffect(() => {
    const isNewer = seen.current !== undefined && seen.current !== list
    seen.current = list
    if (isNewer) reload()
  }, [list, reload])
  if (!data) return null
  const mapped = data.source.columns.filter((column) => column.attribute_id !== null && !column.withdrawn)
  const price = mapped.find((column) => column.key === 'price')
  return {
    price: price ? data.attributes.find((attribute) => attribute.id === price.attribute_id)?.name : null,
    nutrition: mapped.some((column) => column.key !== 'price'),
  }
}
