import { useId, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router'
import type { Attribute } from '../../../api/types'
import { fraction, type Fraction } from '../../../fractions'
import { nothingKnown } from '../../../totals'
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
  /** The mark on a line of its own below the amount, so that the amounts of a
   * table make one column. */
  stacked?: boolean
  /** Print the attribute's name before the amount, where no heading does. */
  named?: boolean
  /** Printed right after the amount: ", under 120". The amount is then printed
   * also when nothing adds to it. */
  after?: ReactNode
}

/**
 * A total with a mark for what in it is not from a real product: "92 g · 15 g
 * generic", "38 kr + 2 unpriced", or the count of the missing alone when
 * nothing adds to the total: "0 kr" would look free.
 * The mark opens the list of ingredients behind it, in a sheet, so that
 * nothing on the page moves. A total without marks is just its text.
 */
export function TotalMark(props: TotalMarkProps) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const { attribute, value, genericIngredients, missingIngredients, fromProduct, stacked = false, named = false, after } = props
  const total = withUnit(value, attribute.unit)
  const missing = missingIngredients.length > 0
  const generic = genericIngredients.length > 0
  const printed = named ? `${attribute.name} ${total}` : total
  if (!missing && !generic) {
    return (
      <>
        {printed}
        {after}
      </>
    )
  }

  const allGeneric = generic && !fromProduct
  // what follows the amount (", under 120") needs an amount before it
  const countAlone = nothingKnown(value, props) && !after
  const missingText = t(attribute.is_price ? 'totalMark.unpriced' : 'totalMark.missing', missingIngredients.length)
  const genericText = genericWords()

  /** The generic part's amount or, when that would say nothing beside the
   * total (it rounds to 0, or rounding puts it above), the ingredients' count. */
  function genericWords() {
    const part = size(props.generic)
    if (countAlone || (!allGeneric && (part.num === 0n || isAbove(part, size(value))))) {
      return t('totalMark.genericCount', genericIngredients.length)
    }
    if (allGeneric) return t('totalMark.allGeneric')
    return t('totalMark.generic', { amount: withUnit(props.generic, attribute.unit) })
  }

  return (
    <span className={className(stacked, countAlone)}>
      {countAlone ? (
        named && attribute.name
      ) : (
        <span className="total-mark-value">
          {printed}
          {after}
        </span>
      )}
      {countAlone && !named ? null : ' '}
      <button type="button" className="total-mark-button" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        {generic && !countAlone ? (
          <span className="total-mark-part">
            <span className="total-mark-dot">·</span>{' '}
            <span className="total-mark-words">{genericText}</span>
          </span>
        ) : null}
        {generic && !countAlone && missing ? ' ' : null}
        {missing ? (
          <span className="total-mark-part">
            {countAlone ? null : '+ '}
            <span className="total-mark-words total-mark-missing">{missingText}</span>
          </span>
        ) : null}
        <span className="visually-hidden">{t('totalMark.show', { name: attribute.name })}</span>
      </button>
      {/* at the end of the body: the total may be in a table or a form */}
      {createPortal(
        <Sheet
          open={open}
          onClose={() => setOpen(false)}
          title={countAlone ? attribute.name : t('totalMark.title', { name: attribute.name, total })}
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

function className(stacked: boolean, countAlone: boolean) {
  if (countAlone) return 'total-mark'
  return stacked ? 'total-mark total-mark-stacked' : 'total-mark'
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
