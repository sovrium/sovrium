/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { ValidationError } from '@/domain/errors'
import {
  encryptedColumnsOf,
  maskWriteRefusal,
  maskWrittenToEncryptedField,
  structureWriteRefusal,
  structureWrittenToEncryptedField,
  type EncryptedColumns,
} from '@/domain/models/app/tables/write-only-field-service'
import type { App } from '@/domain/models/app'

/**
 * The write-only columns of `tableName` a write must encrypt (ADR-060), once
 * the write is known not to send the mask `***` to one of them (D4): a client
 * that read the mask and saved the record would replace the secret with it.
 * A structure (an object, a list) is refused the same way: it has no single
 * plaintext to encrypt. Judged before anything is written, so the stored value
 * is kept. The refusal names the field, and the first record carrying it. Every write program asks
 * here, so the builders it calls are handed the columns explicitly.
 */
export const encryptedColumnsForWrite = (
  app: App | undefined,
  tableName: string,
  rows: readonly Readonly<Record<string, unknown>>[]
): Effect.Effect<EncryptedColumns, ValidationError> =>
  Effect.suspend(() => {
    const columns = encryptedColumnsOf(app, tableName)
    const found = rows
      .map((row, record) => {
        const mask = maskWrittenToEncryptedField(columns, row)
        if (mask !== undefined) return { record, field: mask, message: maskWriteRefusal(mask) }
        const structure = structureWrittenToEncryptedField(columns, row)
        return structure === undefined
          ? undefined
          : { record, field: structure, message: structureWriteRefusal(structure) }
      })
      .find((entry) => entry !== undefined)
    if (found === undefined) return Effect.succeed(columns)
    const { message } = found
    const details = [{ record: found.record, field: found.field, error: message }]
    return Effect.fail(new ValidationError(message, details))
  }).pipe(Effect.withSpan('tables.encrypted-columns-for-write'))
