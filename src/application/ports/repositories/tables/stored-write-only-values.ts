/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { FieldDecryptionError } from '@/domain/errors/field-decryption-error'
import type { EncryptedColumns } from '@/domain/models/app/tables/write-only-field-service'
import type { Effect } from 'effect'

/**
 * The question `TableRepository` answers about how it STORES a write-only
 * value: the repository writes an encrypted field's envelope (ADR-060), so it
 * is the one that reads it back.
 */
export interface StoredWriteOnlyValues {
  /**
   * `rows` of `tableName` with every stored write-only value of `columns` read
   * as its plaintext: an envelope decrypted, legacy plain text kept where the
   * field allows it. Only a reader entitled to write-only values asks — a run
   * acting as the system — so no other reader ever holds the plaintext.
   *
   * Fails with {@link FieldDecryptionError}, naming the table and the field and
   * never a value, when one cannot be read: the read fails rather than answer
   * an empty value in its place.
   */
  readonly readWriteOnlyPlaintext: (
    tableName: string,
    rows: readonly Readonly<Record<string, unknown>>[],
    columns: EncryptedColumns
  ) => Effect.Effect<readonly Readonly<Record<string, unknown>>[], FieldDecryptionError>
}
