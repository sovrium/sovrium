/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { colourColumnsOf } from './form-colour-answer-service'
import { placeColumnsOf } from './form-place-answer-service'

/** One warning about a standalone question whose answer its same-named column never gets. */
export interface StandaloneColumnWarning {
  readonly path: string
  readonly message: string
}

/** A column of a table as the raw config writes it. */
interface RawColumn {
  readonly name: string
  readonly type?: string
}

/** A form field as the raw config writes it, as far as this reading goes. */
interface RawField {
  readonly kind: string
  readonly name?: string
  readonly inputType?: string
}

const columnsOf = (
  config: Readonly<Record<string, unknown>>,
  table: string
): readonly RawColumn[] => {
  const tables = Array.isArray(config['tables']) ? config['tables'] : []
  const found: unknown = tables.find(
    (candidate: unknown) => isRecord(candidate) && candidate['name'] === table
  )
  const fields = isRecord(found) && Array.isArray(found['fields']) ? found['fields'] : []
  return fields.flatMap((field: unknown) =>
    isRecord(field) && typeof field['name'] === 'string'
      ? [
          {
            name: field['name'],
            ...(typeof field['type'] === 'string' ? { type: field['type'] } : {}),
          },
        ]
      : []
  )
}

const fieldsOf = (form: Readonly<Record<string, unknown>>): readonly RawField[] =>
  (Array.isArray(form['fields']) ? form['fields'] : []).map((field: unknown) =>
    isRecord(field)
      ? {
          kind: typeof field['kind'] === 'string' ? field['kind'] : '',
          ...(typeof field['name'] === 'string' ? { name: field['name'] } : {}),
          ...(typeof field['inputType'] === 'string' ? { inputType: field['inputType'] } : {}),
        }
      : { kind: '' }
  )

/** The warnings of one form over the table it writes. */
const warningsOfForm = (
  config: Readonly<Record<string, unknown>>,
  form: Readonly<Record<string, unknown>>,
  index: number
): readonly StandaloneColumnWarning[] => {
  const submitTo = isRecord(form['submitTo']) ? form['submitTo'] : {}
  const { table } = submitTo
  if (typeof table !== 'string') return []
  const columns = columnsOf(config, table)
  const mapping = isRecord(submitTo['mapping']) ? submitTo['mapping'] : {}
  const fields = fieldsOf(form)
  const writtenAsNamed = new Set([
    ...placeColumnsOf({ fields }, columns),
    ...colourColumnsOf({ fields }, columns),
  ])
  const formName = typeof form['name'] === 'string' ? form['name'] : `forms[${index}]`
  return fields.flatMap((field, j) => {
    const { name } = field
    if (field.kind !== 'standalone' || name === undefined) return []
    if (Object.hasOwn(mapping, name) || writtenAsNamed.has(name)) return []
    if (!columns.some((column) => column.name === name)) return []
    const path = `forms[${index}].fields[${j}]`
    return [
      {
        path,
        message: `Form "${formName}" (${path}) has a standalone question "${name}" named like a column of its table "${table}": its answer is not written there, only kept with the submission. Name it in submitTo.mapping (${name}: ${name}) to write it into that column.`,
      },
    ]
  })
}

/**
 * One warning per standalone form question named like a column of the form's
 * `submitTo.table` that `submitTo.mapping` does not name. Such a question
 * writes no column: its answer is kept on the submission ledger and handed to
 * the form's automation, and only the mapping writes it into a column. A
 * question the mapping names, a `table-field` question, and an address, a
 * location or a colour question written into the column it is named after
 * (the same rules the submission applies) draw none.
 */
export const collectStandaloneColumnWarnings = (
  config: unknown
): readonly StandaloneColumnWarning[] => {
  if (!isRecord(config) || !Array.isArray(config['forms'])) return []
  return config['forms'].flatMap((form: unknown, i) =>
    isRecord(form) ? warningsOfForm(config, form, i) : []
  )
}
