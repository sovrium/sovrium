/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Origin-marked AI-compute refinement write-back.
 *
 * The refinement worker writes the refined value back to the dynamic table via
 * this INTERNAL repository UPDATE. By construction it:
 *   (a) broadcasts over realtime with `origin: 'ai-refine'` (so a UI sharpens
 *       the value live), and
 *   (b) STRUCTURALLY omits the automation / webhook taps — it is not the HTTP
 *       update handler, so automations/webhooks never re-fire. The no-double-
 *       fire guarantee is by construction, not a flag check.
 *
 * Dialect-aware via `executeRaw` (PG `.execute()` / SQLite `.all()`), reusing
 * the same parameter-binding helpers as the CRUD update path so JSONB / array
 * values serialize correctly on both engines.
 */

import { sql, type SQL } from 'drizzle-orm'
import { Effect } from 'effect'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { recordRefinedStatus } from '@/infrastructure/database/ai-compute-status-sql'
import { asEngineWrite } from '@/infrastructure/database/engine-write'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { columnExists } from '@/infrastructure/database/sql/dialect-introspection'
import { lockRecords } from '@/infrastructure/database/table-queries/mutation-helpers/rule-judgement'
import {
  beyondOrganizations,
  tenantRelation,
  type TenantDialect,
} from '@/infrastructure/database/table-queries/statement/tenant-relation'
import { withPromiseTransaction } from '@/infrastructure/database/transaction'
import { publishRecordChange } from '@/infrastructure/realtime/record-change-publisher'
import { bumpWriteGenerations } from '@/infrastructure/server/cache/write-generations'
import type { RefinementSnapshot } from '@/application/ports/repositories/ai/ai-compute-status-repository'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'
import type { Dialect, DatabaseService } from '@/infrastructure/database/drizzle/layer'

/** Read the current raw stored value of one column for one record. */
export const readCurrentFieldValue = async (
  { client: db, dialect }: DatabaseService,
  tableName: string,
  recordId: string,
  fieldName: string
): Promise<unknown> => {
  const sanitized = sanitizeTableName(tableName)
  const rows = await executeRawOn(
    dialect.kind,
    db,
    sql`SELECT ${sql.identifier(fieldName)} AS value FROM ${sql.identifier(sanitized)} WHERE id = ${recordId} LIMIT 1`
  )
  return rows[0]?.['value']
}

const textOrNull = (value: unknown): string | null =>
  value === null || value === undefined ? null : String(value)

/** What a PostgreSQL refinement reads from its row when it starts. */
export interface RefinementRow {
  /** Each source field in its text form, as the trigger read it (NULL stays NULL). */
  readonly sources: Readonly<Record<string, string | null>>
  /** Each source as stored. */
  readonly sourceValues: Readonly<Record<string, unknown>>
  /** The field's stored value: the baseline, unless someone edited it since. */
  readonly value: unknown
  /** `md5` of the stored value's text form, computed by the database as the trigger did. */
  readonly fingerprint: string | null
  /** The stored value's text form. */
  readonly valueText: string | null
}

/**
 * Read one record's source fields and the AI field's stored value with its
 * fingerprint, for the refinement the record's notification started:
 * `undefined` when the record is gone. Run by the server for the refinement
 * alone, never on behalf of a person, and nothing it reads is logged. Every
 * value is bound and every identifier quoted. PostgreSQL only.
 */
export const readRefinementRow = async (
  { client: db, dialect }: DatabaseService,
  target: {
    readonly tableName: string
    readonly recordId: string
    readonly fieldName: string
    readonly sourceFields: readonly string[]
  }
): Promise<RefinementRow | undefined> => {
  const field = sql.identifier(target.fieldName)
  const columns = [
    ...target.sourceFields.map(
      (source) => sql`${sql.identifier(source)}::text AS ${sql.identifier(`source:${source}`)}`
    ),
    ...target.sourceFields.map(
      (source) => sql`${sql.identifier(source)} AS ${sql.identifier(`stored:${source}`)}`
    ),
    sql`${field} AS "refinement:value"`,
    sql`md5(${field}::text) AS "refinement:fingerprint"`,
    sql`${field}::text AS "refinement:text"`,
  ]
  const rows = await executeRawOn(
    dialect.kind,
    db,
    sql`SELECT ${sql.join(columns, sql`, `)} FROM ${sql.identifier(sanitizeTableName(target.tableName))}
         WHERE id = ${target.recordId} LIMIT 1`
  )
  const row = rows[0]
  if (row === undefined) return undefined
  const fingerprint = row['refinement:fingerprint']
  return {
    sources: Object.fromEntries(
      target.sourceFields.map((source) => [source, textOrNull(row[`source:${source}`])])
    ),
    sourceValues: Object.fromEntries(
      target.sourceFields.map((source) => [source, row[`stored:${source}`]])
    ),
    value: row['refinement:value'],
    fingerprint: typeof fingerprint === 'string' ? fingerprint : null,
    valueText: textOrNull(row['refinement:text']),
  }
}

/** A column in its text form, as each engine casts it. */
const asText = (dialect: Dialect, column: string): SQL =>
  dialect.kind === 'postgres'
    ? sql`${sql.identifier(column)}::text`
    : sql`CAST(${sql.identifier(column)} AS TEXT)`

/** `<column as text>` equals `value`, a NULL matching a NULL. */
const textIs = (dialect: Dialect, column: string, value: string | null): SQL =>
  dialect.kind === 'postgres'
    ? sql`${asText(dialect, column)} IS NOT DISTINCT FROM ${value}::text`
    : sql`${asText(dialect, column)} IS ${value}`

/**
 * What a refinement starting now is computed from: each source field and the
 * field's own value in their text form, the value as stored, and whether the
 * record is in the trash. `undefined` when the record is gone. Read by the server for the refinement alone; every
 * value is bound and every identifier quoted.
 */
export const readRefinementSnapshot = async (
  { client: db, dialect }: DatabaseService,
  target: {
    readonly tableName: string
    readonly recordId: string
    readonly fieldName: string
    readonly sourceFields: readonly string[]
  }
): Promise<RefinementSnapshot | undefined> => {
  const relation = sanitizeTableName(target.tableName)
  // A relation that keeps no trash (or a view not projecting it) holds no trashed record.
  const keepsTrash = await columnExists(dialect.kind, db, relation, 'deleted_at')
  const columns = [
    ...(keepsTrash ? [sql`deleted_at AS "record:deleted_at"`] : []),
    ...target.sourceFields.map(
      (source) => sql`${asText(dialect, source)} AS ${sql.identifier(`source:${source}`)}`
    ),
    ...target.sourceFields.map(
      (source) => sql`${sql.identifier(source)} AS ${sql.identifier(`stored:${source}`)}`
    ),
    sql`${sql.identifier(target.fieldName)} AS "refinement:value"`,
    sql`${asText(dialect, target.fieldName)} AS "refinement:text"`,
  ]
  const rows = await executeRawOn(
    dialect.kind,
    db,
    sql`SELECT ${sql.join(columns, sql`, `)} FROM ${sql.identifier(relation)}
         WHERE id = ${target.recordId} LIMIT 1`
  )
  const row = rows[0]
  if (row === undefined) return undefined
  const deletedAt = row['record:deleted_at']
  return {
    deleted: deletedAt !== null && deletedAt !== undefined,
    sources: Object.fromEntries(
      target.sourceFields.map((source) => [source, textOrNull(row[`source:${source}`])])
    ),
    sourceValues: Object.fromEntries(
      target.sourceFields.map((source) => [source, row[`stored:${source}`]])
    ),
    value: row['refinement:value'],
    valueText: textOrNull(row['refinement:text']),
  }
}

/**
 * Whether a record is live, in the trash (its `deleted_at` set), or gone: what
 * a refinement resumed at start checks before it sends anything. It reads the
 * `deleted_at` column alone, and only `id` from a relation without one (a table
 * that keeps no trash, or a view that does not project it): such a record is
 * live while it exists. Which columns the relation has comes from the
 * per-process column cache.
 */
export const readRecordPresence = async (
  { client: db, dialect }: DatabaseService,
  tableName: string,
  recordId: string
): Promise<'live' | 'deleted' | 'gone'> => {
  const relation = sanitizeTableName(tableName)
  const keepsTrash = await columnExists(dialect.kind, db, relation, 'deleted_at')
  const column = keepsTrash ? sql`deleted_at` : sql`id`
  const rows = await executeRawOn(
    dialect.kind,
    db,
    sql`SELECT ${column} FROM ${sql.identifier(relation)} WHERE id = ${recordId} LIMIT 1`
  )
  const row = rows[0]
  if (row === undefined) return 'gone'
  const deletedAt = row['deleted_at']
  return deletedAt === null || deletedAt === undefined ? 'live' : 'deleted'
}

/**
 * The live rows (not in the trash) among `recordIds`, as their own ids in
 * text, in ONE bound query. An id the key reads as the same row (`07` for
 * `7`) resolves to that row's own id; the caller keeps only ids a key of the
 * table could hold.
 */
export const readLiveRecordIds = async (
  db: Readonly<PortableDb>,
  dialect: TenantDialect,
  tableName: string,
  recordIds: readonly string[]
): Promise<readonly string[]> => {
  if (recordIds.length === 0) return []
  const relation = sanitizeTableName(tableName)
  const keepsTrash = await columnExists(dialect.kind, db, relation, 'deleted_at')
  const rows = await executeRawOn(
    dialect.kind,
    db,
    sql`SELECT CAST(id AS TEXT) AS id FROM ${tenantRelation(dialect, relation)}
         WHERE id IN (${sql.join(
           recordIds.map((id) => sql`${id}`),
           sql`, `
         )})${keepsTrash ? sql` AND deleted_at IS NULL` : sql``}`
  )
  return [...new Set(rows.map((row) => String(row['id'])))]
}

/** The refinement's write-back: its value, and the record it was computed from. */
interface RefinedWrite {
  readonly appId: string
  readonly tableName: string
  readonly recordId: string
  readonly fieldName: string
  readonly value: unknown
  /** The record as the refinement read it: it writes only while it still holds. */
  readonly expected: RefinementSnapshot
  /** The refinement's attempt, recorded with `refined` in the value's own transaction. */
  readonly attempt: number
}

/**
 * The write-back's ONE conditional statement: it sets the value only while
 * the record's sources and the field's value are what the refinement read.
 * Object / array values bind as JSONB through the dialect's `bindJsonb`; scalars bind directly.
 */
const conditionalWriteBack = (dialect: Dialect, params: RefinedWrite): SQL => {
  const { tableName, recordId, fieldName, value, expected } = params
  const isJsonShape = Array.isArray(value) || (value !== null && typeof value === 'object')
  const setExpr = isJsonShape
    ? sql`${sql.identifier(fieldName)} = ${dialect.sql.bindJsonb(value)}`
    : sql`${sql.identifier(fieldName)} = ${value}`
  const holds = [
    sql`id = ${recordId}`,
    ...Object.entries(expected.sources).map(([source, text]) => textIs(dialect, source, text)),
    textIs(dialect, fieldName, expected.valueText),
  ]
  return sql`UPDATE ${sql.identifier(sanitizeTableName(tableName))} SET ${setExpr}
       WHERE ${sql.join(holds, sql` AND `)}
       RETURNING *`
}

/**
 * Write the refined value back to the dynamic table, origin-marked, and
 * record `refined` in the SAME transaction: the status commits with the value
 * it reports, never before and never apart, so no read sees `refined` beside
 * the earlier value. Resolves to whether it wrote: nothing is written once
 * the record changed since the refinement read it.
 *
 * Publishes a realtime `update` event with `origin: 'ai-refine'`; does NOT
 * fire automations or webhooks (structural — no taps here).
 */
export const writeBackRefinedValue = (
  db: PortableDb,
  dialect: Dialect,
  params: RefinedWrite
): Effect.Effect<boolean, unknown> => {
  const { appId, tableName, recordId, fieldName } = params
  return withPromiseTransaction(
    db,
    async (tx) => {
      // The record's write lock, as a single-record update takes it: that update never
      // reads the row before this write and changes it after (`rule-judgement.ts`).
      await lockRecords({ tx, dialect: beyondOrganizations(dialect) }, tableName, [recordId])
      // An engine write: a record frozen by an approval still gets its AI value.
      const rows = await asEngineWrite(dialect.kind, tx, sanitizeTableName(tableName), () =>
        executeRawOn(dialect.kind, tx, conditionalWriteBack(dialect, params))
      )
      const row = rows[0]
      if (row === undefined) return undefined
      await recordRefinedStatus(
        tx,
        dialect,
        { appId, tableName, recordId, fieldName },
        params.attempt
      )
      return row
    },
    (cause) => cause
  ).pipe(
    Effect.map((updated) => {
      if (updated === undefined) return false
      // Origin-marked realtime broadcast, after the commit. Automations and
      // webhooks are NOT fired: this is an internal write-back.
      const { id: _id, ...fields } = updated
      // Committed: the table's write generation moves before its change is published.
      bumpWriteGenerations(appId, [tableName])
      publishRecordChange({
        appId,
        tableName,
        event: 'update',
        recordId,
        record: { id: recordId, ...fields },
        origin: 'ai-refine',
      })
      return true
    })
  )
}
