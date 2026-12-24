/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { fieldDecryptionError } from '@/domain/errors/field-decryption-error'
import { plaintextRows } from '@/infrastructure/crypto/field-encrypt'
import { layerOverDatabase } from '@/infrastructure/database/drizzle/layer'
import {
  listRecords,
  listTrash,
  getRecord,
  createRecord,
  updateRecord,
  deleteRecord,
  permanentlyDeleteRecord,
  restoreRecord,
  computeAggregations,
  computeGroupedAggregations,
  readDayWindow,
  readManyToMany,
  readRelatedLabels,
  isFileNamedByAnyRecord,
} from '@/infrastructure/database/table-queries'

/** The stored write-only values of `rows` read as their plaintext, or the field that cannot be. */
const readWriteOnlyPlaintext: TableRepository['Service']['readWriteOnlyPlaintext'] = (
  tableName,
  rows,
  columns
) =>
  Effect.suspend(() => {
    const read = plaintextRows(rows, columns)
    return read.kind === 'rows'
      ? Effect.succeed(read.rows)
      : Effect.fail(fieldDecryptionError(tableName, read.field, read.reason))
  }).pipe(Effect.withSpan('tables.read-write-only-plaintext'))

/**
 * Live implementation of TableRepository using table-queries infrastructure
 *
 * Built member by member over the `Database` service: each query reads and
 * writes through the service's client, and branches on its dialect.
 * Session types are structurally compatible (UserSession ≅ Session).
 */
export const TableRepositoryLive = layerOverDatabase(TableRepository, {
  listRecords: (db, dialect) => (config) => listRecords(db, dialect, config),
  listTrash: (db, dialect) => (config) => listTrash(db, dialect, config),
  getRecord,
  createRecord,
  updateRecord,
  deleteRecord,
  permanentlyDeleteRecord,
  restoreRecord,
  computeAggregations: (db, dialect) => (config) => computeAggregations(db, dialect, config),
  computeGroupedAggregations: (db, dialect) => (config) =>
    computeGroupedAggregations(db, dialect, config),
  readDayWindow: (db, dialect) => (query) => readDayWindow(db, dialect, query),
  readManyToMany: (db, dialect) => (input) => readManyToMany({ client: db, dialect }, input),
  readRelatedLabels: (db, dialect) => (requests) =>
    readRelatedLabels({ client: db, dialect }, requests),
  isFileNamedByAnyRecord: (db, dialect) => (app, key, except) =>
    isFileNamedByAnyRecord({ client: db, dialect }, app, key, except),
  // Decrypts, never queries: the rows were already read; the repository owns the envelope.
  readWriteOnlyPlaintext: () => readWriteOnlyPlaintext,
})
