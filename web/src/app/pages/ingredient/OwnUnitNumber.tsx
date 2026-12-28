import { useState, type RefObject } from 'react'
import { typedNumber } from '../../../numbers'
import { useT } from '../../i18n/i18n'
import { Field } from '../../ui/field/Field'
import type { WriteFailure } from './useProductWrite'

/** The number of a product's conversion as typed: how many of the
 * ingredient's own unit one of another unit makes. It is typed for the own
 * unit shown then, so it is emptied if that unit changes. */
export function useOwnUnitNumber(own: string, initial = '') {
  const [state, setState] = useState({ own, text: initial, unitChanged: false, startedIn: own })
  if (state.own !== own) setState({ ...state, own, text: '', unitChanged: state.unitChanged || state.text.trim() !== '' })
  const typed = typedNumber(state.text)
  const factor = typed !== null && Number(typed) > 0 ? typed : null
  return {
    text: state.text,
    /** The own unit changed under a typed number. */
    unitChanged: state.unitChanged,
    /** What to say about a failed change: that the unit was another one is
     * old news once the new unit is shown. */
    failureNow: (failure: WriteFailure | null) => (failure === 'unit' && state.startedIn !== own ? null : failure),
    empty: state.text.trim() === '',
    /** The number to send, or null when it isn't one above 0. */
    factor,
    /** What is wrong with it: the message `products.question.<wrong>`. */
    wrong: factor !== null ? null : typed === null && state.text.trim() !== '' ? ('notNumber' as const) : ('notAboveZero' as const),
    setText: (text: string) => setState((s) => ({ ...s, text, unitChanged: false })),
  }
}

/** "1 st = [58] g". */
export function OwnUnitNumber({
  unit,
  own,
  number,
  error,
  hint,
  inputRef,
}: {
  unit: string
  own: string
  number: ReturnType<typeof useOwnUnitNumber>
  error: string | undefined
  hint: string
  inputRef: RefObject<HTMLInputElement | null>
}) {
  const t = useT()
  return (
    <Field label={t('products.question.conversion', { unit, own })} hideLabel hint={hint} error={error}>
      {(control) => (
        <span className="prod-number-line">
          <span aria-hidden="true" translate="no">
            1 {unit} =
          </span>
          <input
            {...control}
            ref={inputRef}
            name="factor"
            className="prod-number"
            inputMode="decimal"
            autoComplete="off"
            value={number.text}
            onChange={(event) => number.setText(event.target.value)}
          />
          <span aria-hidden="true" translate="no">
            {own}
          </span>
        </span>
      )}
    </Field>
  )
}
