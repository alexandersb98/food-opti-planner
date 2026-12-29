import { TotalMark, type TotalMarkProps } from './TotalMark'

const cost = { name: 'Cost', unit: 'kr', is_price: true }
const protein = { name: 'Protein', unit: 'g', is_price: false }
const onion = { name: 'Yellow onion', to: '/ingredients/1' }
const eggs = { name: 'Eggs from free-range hens, medium', to: '/ingredients/2' }
const none = { generic: '0', genericIngredients: [], missingIngredients: [], fromProduct: true }

const TOTALS: TotalMarkProps[] = [
  { ...none, attribute: protein, value: '92' },
  { ...none, attribute: protein, value: '92', generic: '15', genericIngredients: [onion, eggs] },
  { ...none, attribute: protein, value: '92', generic: '92', genericIngredients: [onion], fromProduct: false },
  { ...none, attribute: protein, value: '92', genericIngredients: [onion] },
  { ...none, attribute: protein, value: '92', missingIngredients: [onion] },
  { ...none, attribute: cost, value: '38', missingIngredients: [onion, eggs] },
  { ...none, attribute: cost, value: '0', missingIngredients: [onion, eggs], fromProduct: false },
  { ...none, attribute: cost, value: '38.5', stacked: true, generic: '12.5', genericIngredients: [onion], missingIngredients: [{ name: 'Eggs, without a link' }] },
  { ...none, attribute: protein, value: '92', stacked: true, named: true, after: ', under 120', generic: '15', genericIngredients: [onion] },
]

/** Totals with each form of the mark; each opens the ingredients behind it. */
export default function TotalMarkSpecimen() {
  return (
    <table style={{ maxWidth: '28rem' }}>
      <tbody>
        {TOTALS.map((total, i) => (
          <tr key={i}>
            <th scope="row" className="specimen-serif">
              {total.attribute.name}
            </th>
            <td style={{ textAlign: 'right' }}>
              <TotalMark {...total} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
