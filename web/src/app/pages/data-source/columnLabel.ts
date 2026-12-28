import type { SourceColumn } from '../../../api/types'
import type { Translate } from '../../../translator'

/** A column's name where its unit is not beside it: with the unit when another
 * column of the source has the same name (a store has Energy in kJ and in kcal). */
export function columnLabel(t: Translate, column: SourceColumn, columns: readonly SourceColumn[]): string {
  const shared = columns.some((other) => other.id !== column.id && other.name === column.name)
  return shared && column.unit ? t('dataSource.columnWithUnit', { column: column.name, unit: column.unit }) : column.name
}
