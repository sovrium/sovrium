/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { storedRowBlocks } from './disabled-controls-block'
import type { GetRecordResponse } from '@/domain/models/api/tables/tables'
import type { TransformedRecord } from '@/domain/models/app/tables/record-transformer-service'

/**
 * A record's fields as the root of an answer repeats them (an older shape kept
 * for its callers), less its sheet fields: a sheet's document, up to 10 MB, is
 * served once, under `fields`.
 */
export const rootAliasesOf = <F extends Readonly<Record<string, unknown>>>(
  fields: F,
  sheets: ReadonlySet<string> | ReadonlyMap<string, string> | undefined
): F =>
  sheets === undefined || sheets.size === 0
    ? fields
    : (Object.fromEntries(Object.entries(fields).filter(([name]) => !sheets.has(name))) as F)

/** Assemble one records-API single-record answer from its already-read parts. */
export const toGetRecordResponse = (parts: {
  readonly id: string | number
  readonly transformed: TransformedRecord
  readonly fields: Readonly<TransformedRecord['fields']>
  readonly aiCompute: unknown
  readonly display: unknown
  readonly writeOnly: ReturnType<typeof storedRowBlocks>
  /** The sheet fields: served once, under `fields`, never copied to the root. */
  readonly sheets?: ReadonlySet<string> | ReadonlyMap<string, string>
}): GetRecordResponse => {
  const { id, transformed, fields, aiCompute, display } = parts
  // Fields at the root as flat aliases too (the same pattern as
  // `createRecordProgram`), so `record.fieldName` reads as `record.fields.fieldName`.
  return {
    ...rootAliasesOf(fields, parts.sheets),
    // A record id reads as a string on every records-API response.
    id: String(id),
    fields,
    createdAt: transformed.createdAt,
    updatedAt: transformed.updatedAt,
    ...(transformed.createdBy ? { createdBy: transformed.createdBy } : {}),
    ...(transformed.updatedBy ? { updatedBy: transformed.updatedBy } : {}),
    ...(transformed.deletedBy ? { deletedBy: transformed.deletedBy } : {}),
    ...(aiCompute ? { _aiCompute: aiCompute } : {}),
    ...(display === undefined ? {} : { _display: display }),
    ...parts.writeOnly,
  }
}

/**
 * A create or update echo: system fields at the root, user fields nested and
 * flat (sheets nested only), and the labels of the related records and
 * accounts the write named (`_display`), when it named any.
 */
export const toWriteEchoResponse = (
  transformed: TransformedRecord,
  fields: Readonly<TransformedRecord['fields']>,
  sheets: ReadonlySet<string> | ReadonlyMap<string, string>,
  display?: Readonly<Record<string, string | readonly string[]>> | undefined
) => ({
  ...rootAliasesOf(fields, sheets),
  id: transformed.id,
  fields,
  createdAt: transformed.createdAt,
  updatedAt: transformed.updatedAt,
  ...(transformed.createdBy ? { createdBy: transformed.createdBy } : {}),
  ...(transformed.updatedBy ? { updatedBy: transformed.updatedBy } : {}),
  ...(transformed.deletedBy ? { deletedBy: transformed.deletedBy } : {}),
  ...(display === undefined ? {} : { _display: display }),
})
