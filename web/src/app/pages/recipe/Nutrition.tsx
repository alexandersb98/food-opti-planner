import type { Attribute, Ingredient, Total } from '../../../api/types'
import { useT } from '../../i18n/i18n'
import { TotalMark, type MarkedIngredient } from '../../ui/totalMark/TotalMark'

/** One portion's totals in the notes, each with its mark for what is generic
 * or missing. The same table for reading and for editing. */
export function Nutrition({
  attributes,
  totals,
  counted,
  ingredients,
  linked = false,
}: {
  attributes: readonly Attribute[]
  totals: ReadonlyMap<number, Total>
  /** The ingredients that count in the totals; null when that isn't known. */
  counted: ReadonlySet<number> | null
  ingredients: ReadonlyMap<number, Ingredient>
  /** Whether a mark's list links to the ingredients. Not while editing: the
   * link would leave the page and throw the edits away. */
  linked?: boolean
}) {
  const t = useT()
  if (attributes.length === 0) return <p className="spread-none">{t('ingredients.noAttributes')}</p>

  const named = (ids: readonly number[]): MarkedIngredient[] =>
    ids.map((id) => {
      const name = ingredients.get(id)?.name
      if (name === undefined) return { name: t('recipe.missingName') }
      return linked ? { name, to: `/ingredients/${id}` } : { name }
    })

  return (
    <table className="spread-nutri">
      <caption>{t('recipe.perPortion')}</caption>
      <tbody>
        {attributes.map((attribute) => {
          const total = totals.get(attribute.id)
          return (
            <tr key={attribute.id}>
              <th scope="row">{attribute.name}</th>
              <td>
                <TotalMark
                  attribute={attribute}
                  value={total?.value ?? '0'}
                  generic={total?.generic ?? '0'}
                  genericIngredients={named(total?.generic_ingredient_ids ?? [])}
                  missingIngredients={named(total?.missing_ingredient_ids ?? [])}
                  fromProduct={!total || hasProduct(total, counted)}
                />
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

/** Whether a product's value counts in the total: that of an ingredient with
 * no mark or, when it isn't known which ones count, whatever isn't generic. */
function hasProduct(total: Total, counted: ReadonlySet<number> | null): boolean {
  if (!counted) return total.value !== total.generic
  const marked = new Set([...total.generic_ingredient_ids, ...total.missing_ingredient_ids])
  return [...counted].some((id) => !marked.has(id))
}
