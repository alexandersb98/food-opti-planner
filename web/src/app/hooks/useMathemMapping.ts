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
 * that never had Mathem on. */
export function useMathemMapping(): MathemMapping | null {
  const { data } = useLoad((signal) =>
    loadAll({
      source: api.GET('/api/data-sources/{key}', { params: { path: { key: 'mathem' } }, signal }),
      attributes: attributesList.loadCall(),
    }),
  )
  if (!data) return null
  const mapped = data.source.columns.filter((column) => column.attribute_id !== null && !column.withdrawn)
  const price = mapped.find((column) => column.key === 'price')
  return {
    price: price ? data.attributes.find((attribute) => attribute.id === price.attribute_id)?.name : null,
    nutrition: mapped.some((column) => column.key !== 'price'),
  }
}
