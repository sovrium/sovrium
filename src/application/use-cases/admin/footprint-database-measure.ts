/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The database half of the footprint dashboard's storage panel: every
 * configured table and the whole database, measured through
 * `StorageFootprintRepository`.
 */

import { Effect } from 'effect'
import { StorageFootprintRepository } from '@/application/ports/repositories/admin/storage-footprint-repository'
import type { StorageConsumerInput } from './get-footprint-overview'

/** Storage-panel inputs: consumer rows plus the scoped whole-database total. */
export interface StoragePanel {
  readonly consumers: readonly StorageConsumerInput[]
  readonly databaseTotalBytes: number
}

/** A consumer row whose size could not be established. */
export const unmeasuredConsumer = (
  type: 'table' | 'bucket',
  name: string
): StorageConsumerInput => ({
  type,
  name,
  bytes: null,
  measurement: 'unavailable',
})

/**
 * Measure every configured table plus the whole database.
 *
 * A repository failure degrades to `unavailable` rows and a `0` total rather
 * than failing the panel — the dashboard's job is to report what it knows,
 * and "we could not measure this" is a report.
 */
export const measureDatabaseFootprint = (
  tableNames: readonly string[]
): Effect.Effect<StoragePanel, never, StorageFootprintRepository> =>
  Effect.gen(function* () {
    const repository = yield* StorageFootprintRepository
    const footprint = yield* repository.measureDatabaseFootprint(tableNames)
    return {
      consumers: footprint.tables.map((row) => ({
        type: 'table' as const,
        name: row.tableName,
        bytes: row.bytes,
        measurement: row.measurement,
      })),
      databaseTotalBytes: footprint.totalBytes,
    }
  }).pipe(
    Effect.withSpan('admin.measure-database-footprint'),
    // effect-swallow: the fallback marks every consumer UNMEASURED rather than reporting zero bytes, so the console shows "not measured" instead of a false all-clear — which is the distinction that makes degrading here safe.
    Effect.orElseSucceed(() => ({
      consumers: tableNames.map((name) => unmeasuredConsumer('table', name)),
      databaseTotalBytes: 0,
    }))
  )
