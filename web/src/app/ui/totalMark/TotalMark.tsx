import { useId, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router'
import type { Attribute } from '../../../api/types'
import { fraction, type Fraction } from '../../../fractions'
import { useT } from '../../i18n/i18n'
import { Sheet } from '../sheet/Sheet'
import './total-mark.css'

/** An ingredient behind a mark; `to` is its page, when it can be opened. */
export interface MarkedIngredient {
  name: string
  to?: string
}

export interface TotalMarkProps {
  attribute: Pick<Attribute, 'name' | 'unit' | 'is_price'>
  /** The total and its generic part: plain decimal numbers, rounded to show. */
  value: string
  generic: string
  genericIngredients: readonly MarkedIngredient[]
  missingIngredients: readonly MarkedIngredient[]
  /** Whether a product's value counts in the total too, a 0 included. Without
   * one, all of the total is generic. Said by the caller, as the numbers can't
   * tell: a plan's total is rounded otherwise than the sum of its marks. */
  fromProduct: boolean
}

/**
 * A total with a mark for what in it is not from a real product: "92 g · 15 g
 * generic", "38 kr + 2 unpriced", or the count alone when nothing has a value.
 * The mark opens the list of ingredients behind it, in a sheet, so that
 * nothing on the page moves. A total without marks is just its text.
 */
export function TotalMark(props: TotalMarkProps) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const { attribute, value, genericIngredients, missingIngredients, fromProduct } = props
  const total = withUnit(value, attribute.unit)
  const missing = missingIngredients.length > 0
  const generic = genericIngredients.length > 0
  if (!missing && !generic) return total

  const nothingKnown = !generic && !fromProduct
  const missingText = t(attribute.is_price ? 'totalMark.unpriced' : 'totalMark.missing', missingIngredients.length)
  const genericText = genericWords()

  /** The generic part's amount only when it says something beside the total:
   * not when it rounds to 0, nor when rounding puts it above the total. */
  function genericWords() {
    if (!fromProduct) return t('totalMark.allGeneric')
    const part = size(props.generic)
    if (part.num === 0n || isAbove(part, size(value))) return t('totalMark.partlyGeneric')
    return t('totalMark.generic', { amount: withUnit(props.generic, attribute.unit) })
  }

  return (
    <span className="total-mark">
      {nothingKnown ? null : <span className="total-mark-value">{total}</span>}
      {nothingKnown ? null : ' '}
      <button type="button" className="total-mark-button" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        {missing ? (
          <span className="total-mark-part">
            {nothingKnown ? null : '+ '}
            <span className="total-mark-words total-mark-missing">{missingText}</span>
          </span>
        ) : null}
        {missing && generic ? ' ' : null}
        {generic ? (
          <span className="total-mark-part">
            {'· '}
            <span className="total-mark-words">{genericText}</span>
          </span>
        ) : null}
        <span className="visually-hidden">{t('totalMark.show', { name: attribute.name })}</span>
      </button>
      {/* at the end of the body: the total may be in a table or a form */}
      {createPortal(
        <Sheet
          open={open}
          onClose={() => setOpen(false)}
          title={nothingKnown ? attribute.name : t('totalMark.title', { name: attribute.name, total })}
        >
          {missing ? (
            <Group
              title={missingText}
              note={t(attribute.is_price ? 'totalMark.unpricedNote' : 'totalMark.missingNote', missingIngredients.length)}
              ingredients={missingIngredients}
            />
          ) : null}
          {generic ? (
            <Group
              title={genericText}
              note={t('totalMark.genericNote', genericIngredients.length)}
              ingredients={genericIngredients}
            />
          ) : null}
        </Sheet>,
        document.body,
      )}
    </span>
  )
}

function Group({ title, note, ingredients }: { title: string; note: string; ingredients: readonly MarkedIngredient[] }) {
  const id = useId()
  return (
    <section className="total-mark-group" aria-labelledby={id}>
      <h3 id={id} className="total-mark-head">
        {title}
      </h3>
      <p className="total-mark-note">{note}</p>
      <ul className="total-mark-names">
        {ingredients.map(({ name, to }, i) => (
          <li key={i}>{to ? <Link to={to}>{name}</Link> : <span>{name}</span>}</li>
        ))}
      </ul>
    </section>
  )
}

function withUnit(value: string, unit: string) {
  return `${value} ${unit}`.trim()
}

/** The number without its sign. */
function size(text: string): Fraction {
  return fraction(text.replace('-', ''))
}

function isAbove(a: Fraction, b: Fraction) {
  return a.num * b.den > b.num * a.den
}
