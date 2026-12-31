/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { RETENTION_FIELD_TYPES } from './retention-validation'

/** Shape of a table relevant to its legal keep. */
interface TableForLegalKeep {
  readonly fields: ReadonlyArray<{ readonly name: string; readonly type: string }>
  readonly legalKeep?: { readonly field?: string }
  readonly retention?: unknown
}

type ValidationError = { readonly message: string; readonly path: ReadonlyArray<string> }

/** The intrinsic timestamp columns every table carries. */
const INTRINSIC_KEEP_COLUMNS: ReadonlySet<string> = new Set(['created_at', 'updated_at'])

/**
 * A legal keep counts from a date the table has, and never stands beside a
 * `retention` window, whose daily sweep would delete the very records the keep
 * promises to hold.
 *
 * @returns the problem, or `undefined` when the table states no legal keep or
 *   an acceptable one.
 */
export const validateLegalKeep = (table: TableForLegalKeep): ValidationError | undefined => {
  if (table.legalKeep === undefined) return undefined
  if (table.retention !== undefined) {
    return {
      message:
        'legalKeep and retention on one table contradict each other: the retention sweep deletes records the legal keep must hold. Keep one of them.',
      path: ['legalKeep'],
    }
  }
  const name = table.legalKeep.field
  if (name === undefined) return undefined
  const declared = table.fields.find((field) => field.name === name)
  if (declared === undefined && INTRINSIC_KEEP_COLUMNS.has(name)) return undefined
  if (declared !== undefined && RETENTION_FIELD_TYPES.has(declared.type)) return undefined
  return {
    message:
      declared === undefined
        ? `legalKeep.field '${name}' names no field of the table`
        : `legalKeep.field '${name}' is a ${declared.type} field; a legal keep counts from a date, datetime, created-at or updated-at field`,
    path: ['legalKeep', 'field'],
  }
}
