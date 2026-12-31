/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import {
  insertMomentDefaults,
  withMomentDefaults,
} from '@/domain/models/app/tables/fields/field-types/date-time/moment-default-service'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import { languageMergesIn } from '@/domain/models/app/tables/translatable-write-service'
import { storedValuesIn } from '@/domain/models/app/tables/user-list-field-service'
import { writeMoment } from './write-moment'
import type { UpsertRowDrafter } from '@/application/ports/repositories/tables/batch-repository'
import type { App } from '@/domain/models/app'

/** A written row in its stored form (`storedValuesIn`), as a single write stores it. */
export const storedFieldsOf = (
  fields: Readonly<Record<string, unknown>>,
  app: App | undefined,
  tableName: string
): Readonly<Record<string, unknown>> =>
  languageMergesIn(app, tableName, storedValuesIn(app?.tables, tableName, fields))

/** A batch update entry whose fields are in their stored form ({@link storedFieldsOf}). */
export const withStoredFields = <R extends { readonly fields?: Record<string, unknown> }>(
  record: R,
  app: App | undefined,
  tableName: string
): R =>
  record.fields === undefined
    ? record
    : { ...record, fields: { ...storedFieldsOf(record.fields, app, tableName) } }

/**
 * New rows with every `date` or `datetime` each leaves out whose default names
 * a moment filled by the engine (`withMomentDefaults`), at one moment for the
 * whole write: one rule for a single create and a batch.
 */
export const withEngineDefaults = (
  app: App | undefined,
  tableName: string,
  rows: readonly Readonly<Record<string, unknown>>[]
): Effect.Effect<readonly Readonly<Record<string, unknown>>[]> => {
  const fields = findTableByName(app?.tables, tableName)?.fields
  return Effect.map(writeMoment, (moment) =>
    rows.map((row) => withMomentDefaults(fields, row, moment))
  ).pipe(Effect.withSpan('tables.with-engine-defaults', { attributes: { tableName } }))
}

/**
 * An upsert's per-row draft with the same defaults ({@link withEngineDefaults})
 * on the rows it inserts and none on the rows it updates. The upsert decides
 * which a row is inside its transaction, so the defaults ride the draft it
 * applies there (`insertMomentDefaults`), at one moment for the whole write.
 */
export const withUpsertEngineDefaults = (
  app: App | undefined,
  tableName: string,
  drafted: UpsertRowDrafter | undefined
): Effect.Effect<UpsertRowDrafter> => {
  const fields = findTableByName(app?.tables, tableName)?.fields
  return Effect.map(writeMoment, (moment) => insertMomentDefaults(fields, moment, drafted)).pipe(
    Effect.withSpan('tables.with-upsert-engine-defaults', { attributes: { tableName } })
  )
}
