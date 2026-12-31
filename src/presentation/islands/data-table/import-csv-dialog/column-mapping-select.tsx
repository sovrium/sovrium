/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { computeTablePanelControlClasses } from '@/presentation/design/table-panel-default-classes'
import { fieldLabel } from './field-reading'
import { useImportWords } from './import-words'
import type { FieldMetaMap } from '../../hooks/use-inline-editing'

interface ColumnMappingSelectProps {
  readonly column: string
  readonly value: string | undefined
  readonly tableFields?: readonly string[]
  readonly fieldMeta?: FieldMetaMap
  readonly onChange: (value: string | undefined) => void
}

/**
 * The field a CSV column goes into, by its label, or Skip to leave the column
 * out. A native select, like the dialog's others: its list opens over the
 * dialog, which scrolls, and the keyboard reaches every field.
 */
export function ColumnMappingSelect({
  column,
  value,
  tableFields,
  fieldMeta,
  onChange,
}: ColumnMappingSelectProps) {
  const t = useImportWords()
  return (
    <select
      aria-label={t('csvImport.fieldFor', 'Field for column {column}', { column })}
      value={value ?? ''}
      onChange={(e) => onChange(e.target.value || undefined)}
      className={computeTablePanelControlClasses()}
    >
      <option value="">{t('csvImport.skip', 'Skip')}</option>
      {tableFields?.map((field) => (
        <option
          key={field}
          value={field}
        >
          {fieldLabel(field, fieldMeta)}
        </option>
      ))}
    </select>
  )
}
