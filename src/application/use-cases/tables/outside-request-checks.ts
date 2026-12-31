/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The outside permission compiler's checks of a caller's request itself,
 * before any statement: her list and the id she names.
 */

import { Effect } from 'effect'
import { TableSource } from '@/application/ports/repositories/tables/table-source'
import { ValidationError } from '@/domain/errors/validation-error'
import { findLeftOutNumbersViolation } from '@/domain/models/app/tables/left-out-numbers-write-validation'
import {
  keyCanHold,
  MAX_OUTSIDE_OFFSET,
  outsideFilterRefusal,
} from '@/domain/models/app/tables/outside-query-validation'
import { tableRef } from './outside-query-brand'
import type { OutsideListRequest, OutsideTable } from './outside-query-authorisation'

/**
 * A caller's own mistake in her list, before any statement: a filter naming an
 * operator the engine does not compile or a value its field cannot hold, and a
 * page past the bound. Answered `400`, never as the source's failure.
 */
export const requestRefusal = (
  table: OutsideTable,
  request: OutsideListRequest
): Readonly<ValidationError> | undefined => {
  if (!Number.isSafeInteger(request.offset) || request.offset > MAX_OUTSIDE_OFFSET) {
    return new ValidationError('Invalid pagination parameter')
  }
  if (request.filter === undefined) return undefined
  const keyType = table.fields.find((field) => field.name === table.source.primaryKey)?.type
  const refusal = outsideFilterRefusal(table.fields, keyType ?? 'single-line-text', request.filter)
  return refusal === undefined ? undefined : new ValidationError(refusal)
}

/**
 * The refusal (`400`) of a write whose JSON passes the bound every record write
 * is held to, wherever the row lives, naming its field.
 */
export const valuesRefusal = (
  table: OutsideTable,
  values: Readonly<Record<string, unknown>>
): Readonly<ValidationError> | undefined => {
  const over = findLeftOutNumbersViolation(table.fields, [values])
  return over === undefined
    ? undefined
    : new ValidationError(over.message, [{ record: 0, field: over.field, error: over.message }])
}

/**
 * Whether the id can be a value of the table's key, judged on the key's field
 * type and its column's type as the start read it: an id no row can hold is
 * the records API's `404`, before any statement.
 */
export const idCanExist = (table: OutsideTable, recordId: string) =>
  Effect.gen(function* () {
    const source = yield* TableSource
    const columnType = yield* source.keyColumnType(tableRef(table))
    const keyType = table.fields.find((field) => field.name === table.source.primaryKey)?.type
    return keyCanHold(keyType, columnType, recordId)
  }).pipe(Effect.withSpan('tables.outside.id-can-exist', { attributes: { table: table.name } }))
