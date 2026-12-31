/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The AI-field statuses of a page of records read in ONE statement with the
 * current value of each AI field, so a status and the value it describes come
 * from one snapshot on both engines. A refinement commits its value and its
 * `refined` status in one transaction: a statement that reads both sees both or
 * neither, so a list read that takes its AI-field values from here never pairs
 * `refined` with an older value, and needs no second pass over its filter to
 * learn the page's ids before its rows.
 */

import { sql } from 'drizzle-orm'
import { fieldStatusOf } from '@/infrastructure/database/ai-compute-status-repository'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { tableIdentifier } from '@/infrastructure/database/table-queries/statement/validation'
import type { AiComputeFieldStatus } from '@/application/ports/repositories/ai/ai-compute-status-repository'
import type { Dialect } from '@/infrastructure/database/drizzle/layer'
import type { RawSqlRunner } from '@/infrastructure/database/sql/dialect-execute'

/** What the joined read answers: the statuses by record and field, and each record's AI-field values. */
export interface StatusesWithValues {
  readonly statuses: ReadonlyMap<string, Readonly<Record<string, AiComputeFieldStatus>>>
  readonly values: ReadonlyMap<string, Readonly<Record<string, unknown>>>
}

const RECORD = '__ai_record_id'
const FIELD = '__ai_field'
const STATUS = '__ai_status'
const ATTEMPT = '__ai_attempt'
const ERROR = '__ai_error'
const PROPOSAL = '__ai_proposal'
const PROPOSED_AT = '__ai_updated_at'

/** A text column, `null` for anything else. */
const text = (value: unknown): string | null => (typeof value === 'string' ? value : null)

/** One joined row's status entry, or none for a record with no status row. */
const statusEntry = (
  row: Readonly<Record<string, unknown>>,
  nowMs: number
): readonly [string, AiComputeFieldStatus] | undefined => {
  if (typeof row[FIELD] !== 'string') return undefined
  return [
    row[FIELD],
    fieldStatusOf(
      {
        status: String(row[STATUS]),
        attempt: Number(row[ATTEMPT] ?? 0),
        error: text(row[ERROR]),
        proposal: text(row[PROPOSAL]),
        updatedAt: row[PROPOSED_AT],
      },
      nowMs
    ),
  ]
}

/** The joined rows' status entries, by record id then field. */
const statusesByRecord = (
  rows: readonly Readonly<Record<string, unknown>>[],
  nowMs: number
): ReadonlyMap<string, Readonly<Record<string, AiComputeFieldStatus>>> => {
  const byRecord = rows.reduce<
    Readonly<Record<string, Readonly<Record<string, AiComputeFieldStatus>>>>
  >((acc, row) => {
    const recordId = String(row[RECORD])
    const entry = statusEntry(row, nowMs)
    return entry === undefined
      ? acc
      : { ...acc, [recordId]: { ...(acc[recordId] ?? {}), [entry[0]]: entry[1] } }
  }, {})
  return new Map(Object.entries(byRecord))
}

/**
 * Read the statuses of `recordIds` and the current value of each of
 * `fieldNames` (the table's AI fields), in one statement on `runner`.
 */
export const readAiComputeStatusesWithValues = async (
  runner: Readonly<RawSqlRunner>,
  dialect: Dialect,
  page: {
    readonly appId: string
    readonly tableName: string
    readonly recordIds: readonly (string | number)[]
    readonly fieldNames: readonly string[]
  }
): Promise<StatusesWithValues> => {
  const { recordIds, fieldNames } = page
  const key = page
  if (recordIds.length === 0) return { statuses: new Map(), values: new Map() }
  const values = fieldNames.map((field) => sql`t.${sql.identifier(field)}`)
  const rows = await executeRawOn(
    dialect.kind,
    runner,
    sql`SELECT CAST(t.id AS TEXT) AS ${sql.identifier(RECORD)}, ${sql.join(values, sql`, `)},
               s.field_name AS ${sql.identifier(FIELD)}, s.status AS ${sql.identifier(STATUS)},
               s.attempt AS ${sql.identifier(ATTEMPT)}, s.error AS ${sql.identifier(ERROR)},
               s.proposal AS ${sql.identifier(PROPOSAL)},
               s.updated_at AS ${sql.identifier(PROPOSED_AT)}
          FROM ${tableIdentifier(key.tableName)} t
          LEFT JOIN ${dialect.sql.systemTableRef('ai_compute_status')} s
            ON s.app_id = ${key.appId} AND s.table_name = ${key.tableName}
           AND s.record_id = CAST(t.id AS TEXT)
         WHERE t.id IN (${sql.join(
           recordIds.map((id) => sql`${id}`),
           sql`, `
         )})`
  )
  return {
    statuses: statusesByRecord(rows, Date.now()),
    values: new Map(
      rows.map((row) => [
        String(row[RECORD]),
        Object.fromEntries(fieldNames.map((field) => [field, row[field]])),
      ])
    ),
  }
}
