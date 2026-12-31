/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The names the fields of one source table take: the source's own words in
 * `snake_case`, made to avoid what a config refuses and the columns the engine
 * writes itself, unique in the table, and cut to fit.
 */

import { SOURCE_ID_FIELD } from './field-type-mappings'
import { avoidReservedName, fitName, toSnakeName, uniqueNames } from './import-names-service'
import { isSystemColumnClash, SOURCE_PREFIX } from './system-column-names-service'
import { RENAMED_SOURCE_ID_FIELD } from './table-report-service'
import type { CanonicalField } from './canonical-base'
import type { TableSourceTool } from './field-type-mappings'

/** What a field's name depends on besides its source name. */
export interface FieldNaming {
  readonly tool: TableSourceTool
  /** Whether the app declares sign-in accounts (an `auth` block); true by default. */
  readonly accounts?: boolean
}

const nameOf = (field: CanonicalField, naming: FieldNaming): string => {
  const snake = toSnakeName(field.name)
  if (snake === SOURCE_ID_FIELD) return RENAMED_SOURCE_ID_FIELD
  if (isSystemColumnClash(snake, field, naming)) return `${SOURCE_PREFIX}${snake}`
  return avoidReservedName(snake, 'field')
}

/**
 * The names in full, before any is cut to fit.
 *
 * @param taken - the names other fields of the table already have.
 */
export const fullFieldNamesOf = (
  fields: readonly CanonicalField[],
  naming: FieldNaming,
  taken: ReadonlySet<string> = new Set()
): readonly string[] =>
  uniqueNames(
    fields.map((field) => nameOf(field, naming)),
    'snake',
    new Set([SOURCE_ID_FIELD, ...taken])
  )

/** The names, each cut to fit (`fitName`). */
export const fieldNamesOf = (
  fields: readonly CanonicalField[],
  naming: FieldNaming,
  taken?: ReadonlySet<string>
): readonly string[] =>
  fullFieldNamesOf(fields, naming, taken).map((name) => fitName(name, 'snake'))
