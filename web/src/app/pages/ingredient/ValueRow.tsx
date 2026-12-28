import { useId } from 'react'
import type { Attribute } from '../../../api/types'

/** One attribute's value: its name, the number and the attribute's unit, and
 * below them what is in use instead of it (`inUse`), if anything. */
export function ValueRow({
  attribute,
  value,
  error,
  inUse,
  onChange,
}: {
  attribute: Attribute
  value: string
  error: string | undefined
  inUse: string | null
  onChange: (attributeId: number, text: string) => void
}) {
  const id = useId()
  const errorId = `${id}-error`
  const inUseId = `${id}-in-use`
  const describedBy = [error ? errorId : '', inUse ? inUseId : ''].filter(Boolean).join(' ')
  return (
    <div className="ingredient-value">
      <label htmlFor={id} className="ingredient-value-name">
        {attribute.name}
      </label>
      <input
        id={id}
        name={`value-${attribute.id}`}
        className="ingredient-number"
        inputMode="decimal"
        autoComplete="off"
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy || undefined}
        value={value}
        onChange={(event) => onChange(attribute.id, event.target.value)}
      />
      <span className="ingredient-unit" translate="no">
        {attribute.unit}
      </span>
      {error ? (
        <p id={errorId} className="field-error ingredient-value-error" role="alert">
          {error}
        </p>
      ) : null}
      {inUse ? (
        <p id={inUseId} className="ingredient-value-in-use">
          {inUse}
        </p>
      ) : null}
    </div>
  )
}
