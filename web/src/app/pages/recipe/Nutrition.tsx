import type { Attribute, Ingredient, Total } from '../../../api/types'
import { useT } from '../../i18n/i18n'
import { TotalMark, type MarkedIngredient } from '../../ui/totalMark/TotalMark'
import { hasProduct, type Counted } from './spread'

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
  counted: Counted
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
                  stacked
                />
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}
