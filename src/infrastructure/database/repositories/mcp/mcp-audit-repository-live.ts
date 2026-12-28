/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql } from 'drizzle-orm'
import { Effect } from 'effect'
import {
  McpAuditDatabaseError,
  McpAuditRepository,
  TOOL_CALL_LEDGER_COLUMNS,
  type McpToolCallAuditEntry,
  type McpToolCallAuditRow,
  type McpToolCallRecord,
} from '@/application/ports/repositories/mcp/mcp-audit-repository'
import { collectCauseChain, readSqlState } from '@/domain/errors/driver-failure'
import { holdNamedPeople, writeWhileOrganizationOpen } from '@/infrastructure/database/account-hold'
import { getPhysicalTableName } from '@/infrastructure/database/lookup/lookup-field-kinds'
import { holdOrganization } from '@/infrastructure/database/organizations/organization-hold'
import { answeredRows } from '@/infrastructure/database/repositories/mcp/mcp-internals-repository-live'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'
import { executeRawOn, executeRawTypedOn } from '@/infrastructure/database/sql/dialect-execute'
import { sqliteSystemTableName } from '@/infrastructure/database/sql/dialect-sql'
import {
  organizationColumnSql,
  organizationOfOwnedRow,
  ownedWithinReach,
} from '@/infrastructure/database/table-queries/statement/owned-rows'
import { rawListStatement } from '@/infrastructure/database/table-queries/statement/raw-list-statement'
import {
  layerWithinOrganization,
  type MembersWithinBoundary,
  type TenantDialect,
} from '@/infrastructure/database/table-queries/statement/tenant-relation'
import { withPromiseTransaction } from '@/infrastructure/database/transaction'
import type { McpInternalListQuery } from '@/application/ports/repositories/mcp/mcp-internals-repository'
import type { Table } from '@/domain/models/app/tables'
import type { Dialect } from '@/infrastructure/database/drizzle/layer'

/** Wrap a DB promise, adapting failures to `McpAuditDatabaseError`. */
const failed = (cause: unknown) => new McpAuditDatabaseError({ cause })

const wrap = makeDbWrap(failed)

/**
 * The `created_at` value the hand-written audit INSERT must supply.
 *
 * `id` and `created_at` are `NOT NULL` on both dialects, but only Postgres
 * backs them with a SQL-level `DEFAULT` (`gen_random_uuid()` / `now()`). The
 * SQLite mirror declares them as Drizzle `$defaultFn`s — application-level
 * generators the ORM runs while *building* an insert — and a raw `INSERT` like
 * this one never goes through that path. Left out, SQLite rejects the row with
 * `NOT NULL constraint failed`. Supplying both keeps ONE column list correct on
 * both engines.
 *
 * `created_at` is the half that cannot be shared, because the two dialects do
 * not merely format it differently — they store different types:
 * `timestamptz` on Postgres, an INTEGER of epoch **milliseconds** on SQLite
 * (`integer('created_at', { mode: 'timestamp_ms' })` in `schema-sqlite/ai.ts`).
 *
 * So it is the strategy's `nowTimestamp()` (`now()` / this process's epoch
 * milliseconds), and deliberately NOT its `nowExpr()`, which is the
 * obvious-looking helper and the wrong one here: its SQLite arm emits an
 * ISO-8601 **TEXT** value, the right choice for the dynamic-table `TEXT`
 * timestamp family and the wrong one for this INTEGER column. SQLite's loose
 * typing would store that string without complaint, after which it sorts after
 * every genuine integer under the `ORDER BY created_at DESC` this table is read
 * with, and decodes to garbage through `timestamp_ms`. That failure is silent,
 * which is why it is called out rather than left to be rediscovered.
 */
const auditCreatedAt = (dialect: Dialect) => dialect.sql.nowTimestamp()

/** The most records one call lists against itself: far under either engine's parameter limit. */
const MAX_CALL_RECORDS = 1000

/**
 * Each record once, at most {@link MAX_CALL_RECORDS}; `cut` when the call named
 * more, so its row keeps no value a record left off the list would hold.
 */
const uniqueRecords = (
  records: ReadonlyArray<McpToolCallRecord>
): { readonly kept: ReadonlyArray<McpToolCallRecord>; readonly cut: boolean } => {
  const unique = [
    ...new Map(
      records.map((record) => [`${record.tableName}\u0000${record.recordId}`, record])
    ).values(),
  ]
  return { kept: unique.slice(0, MAX_CALL_RECORDS), cut: unique.length > MAX_CALL_RECORDS }
}

/** The statement listing `records` against the call `callId`. */
const insertCallRecords = (
  dialect: Dialect,
  callId: string,
  records: ReadonlyArray<McpToolCallRecord>
) =>
  sql`INSERT INTO ${dialect.sql.systemTableRef('ai_tool_call_records')} (call_id, table_name, record_id)
      VALUES ${sql.join(
        records.map((record) => sql`(${callId}, ${record.tableName}, ${record.recordId})`),
        sql`, `
      )}`

/** Ids in the order the database sorts them: numerically when both are integers, else as text. */
const compareIds = (left: string, right: string): number => {
  const integer = /^-?\d+$/
  if (integer.test(left) && integer.test(right)) return Number(left) - Number(right)
  return left < right ? -1 : left > right ? 1 : 0
}

/** One table's part of a hold: the ids of its listed records, sorted. */
export interface HoldGroup {
  readonly table: Table
  readonly ids: readonly string[]
}

/**
 * The listed records a row holds, in the one order every row takes its locks:
 * table by table (by name), then id by id. Two rows holding overlapping
 * records never wait on each other in a cycle.
 */
export const holdPlan = (
  records: ReadonlyArray<McpToolCallRecord>,
  heldTables: readonly Table[]
): readonly HoldGroup[] =>
  heldTables
    .toSorted((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0))
    .map((table) => ({
      table,
      ids: records
        .filter((record) => record.tableName === table.name)
        .map((record) => record.recordId)
        .toSorted(compareIds),
    }))
    .filter((group) => group.ids.length > 0)

/**
 * The statement holding one group's records still present until the
 * transaction ends, in id order (`FOR SHARE` on PostgreSQL; on SQLite the one
 * writer is the hold): a delete for good waits for the row, then its clearing
 * reaches it.
 */
export const holdStatement = (dialect: Dialect, group: HoldGroup) =>
  sql`SELECT ${sql.identifier('id')} FROM ${sql.identifier(getPhysicalTableName(group.table))}
      WHERE ${sql.identifier('id')} IN (${sql.join(
        group.ids.map((id) => sql`${id}`),
        sql`, `
      )}) ORDER BY ${sql.identifier('id')}${dialect.sql.byEngine({ postgres: sql` FOR SHARE`, sqlite: sql`` })}`

/** The statements bounding how long a row waits for its hold: three seconds on PostgreSQL. */
const holdBound = (dialect: Dialect) =>
  dialect.sql.byEngine({ postgres: [sql`SET LOCAL lock_timeout = '3s'`], sqlite: [] })

/** Whether `cause` is a hold given up: its bound ran out, or it lost a deadlock. */
const isHoldGivenUp = (cause: unknown): boolean =>
  collectCauseChain(cause).some((node) => {
    const state = readSqlState(node)
    return state === '55P03' || state === '40P01'
  })

/**
 * Hold every group in plan order, under {@link holdBound}, and answer whether
 * all `expected` records are still present.
 */
const holdAll = async (
  tx: Parameters<typeof executeRawOn>[1],
  dialect: Dialect,
  plan: readonly HoldGroup[],
  expected: number
): Promise<boolean> => {
  const statements = [...holdBound(dialect), ...plan.map((group) => holdStatement(dialect, group))]
  // One statement at a time, in order: the order IS the lock order.
  const held = await statements.reduce<Promise<number>>(
    async (count, statement) =>
      (await count) + (await executeRawOn(dialect.kind, tx, statement)).length,
    Promise.resolve(0)
  )
  return held === expected
}

/**
 * The statement appending one call to the ledger, under the id `callId`, its
 * values kept or not. It is filed with the organisation the caller works in,
 * which erases it with the rest of what it holds.
 */
const insertToolCall = (
  dialect: TenantDialect,
  entry: McpToolCallAuditEntry,
  callId: string,
  keepValues = true
) => {
  // Latency is wall-clock; round to the nearest integer ms because the
  // database column is INTEGER and `Date.now()` returns integer ms but a
  // future caller switching to `performance.now()` might pass a sub-ms
  // float. The min(1) clamp guarantees a positive integer,
  // which says `latency_ms` must be a positive integer (sub-ms calls
  // round to 0 on cold paths in CI).
  const roundedLatency = Math.max(1, Math.round(entry.latencyMs))

  // A plain bound string would not land in a JSONB column as structure.
  // `bindJsonb` binds the value with the cast that makes PostgreSQL parse
  // it as JSON — see `sql-utils.ts` for the full rationale.
  const inputJson = keepValues ? dialect.sql.bindJsonb(entry.inputArgs) : sql.raw('NULL')
  const outputJson =
    entry.result === undefined || !keepValues
      ? sql.raw('NULL')
      : dialect.sql.bindJsonb(entry.result)
  const errorMessageFragment =
    entry.errorMessage === undefined ? sql.raw('NULL') : sql`${entry.errorMessage}`
  const errorCodeFragment =
    entry.errorCode === undefined ? sql.raw('NULL') : sql`${entry.errorCode}`

  const filed = organizationColumnSql(organizationOfOwnedRow(dialect).organizationId)

  // `executeRaw` picks the dialect's execution method: `.execute()` on the
  // Postgres client, `.all()` on SQLite. `db.execute` does not exist on
  // `bun-sqlite` at all, so a direct call throws
  // `TypeError: db.execute is not a function` — and because the DISPATCHER
  // swallows an audit failure to keep the live request alive, that threw
  // silently and left the trail empty on the zero-config default engine.
  return sql`INSERT INTO ${dialect.sql.systemTableRef('ai_tool_calls')}
          (id, created_at, tool_name, caller_type, caller_id, caller_role, oauth_client_id, input, output, error_message, error_code, latency_ms, transport${filed.column})
          VALUES (
            ${callId},
            ${auditCreatedAt(dialect)},
            ${entry.toolName},
            ${entry.callerType},
            ${entry.callerId},
            ${entry.callerRole},
            ${entry.oauthClientId ?? null},
            ${inputJson},
            ${outputJson},
            ${errorMessageFragment},
            ${errorCodeFragment},
            ${roundedLatency},
            'streamable-http'${filed.value}
          )`
}

const members: MembersWithinBoundary<typeof McpAuditRepository> = {
  recordToolCall: (db, dialect) => (entry: McpToolCallAuditEntry) => {
    const callId = crypto.randomUUID()
    const { kept: records, cut } = uniqueRecords(entry.records)
    // A call made as a person is kept only while she has an account; a token names nobody.
    const people = entry.callerType === 'oauth' ? [entry.callerId] : []
    if (records.length === 0 && people.length === 0) {
      return writeWhileOrganizationOpen(
        { client: db, dialect },
        (held) => executeRawOn(dialect.kind, held, insertToolCall(dialect, entry, callId)),
        failed
      )
    }
    const plan = holdPlan(records, entry.heldTables ?? [])
    const expected = plan.reduce((count, group) => count + group.ids.length, 0)
    // The call and the records it touched commit together: a call kept without
    // them could never be cleared when one of them is deleted for good.
    const write = (hold: boolean) =>
      withPromiseTransaction(
        db,
        async (tx) => {
          if (!(await holdNamedPeople({ tx, dialect }, people))) return
          await holdOrganization(tx, dialect)
          const present =
            plan.length === 0 || (hold && (await holdAll(tx, dialect, plan, expected)))
          const keepValues = !cut && present
          await executeRawOn(dialect.kind, tx, insertToolCall(dialect, entry, callId, keepValues))
          if (records.length === 0) return
          await executeRawOn(dialect.kind, tx, insertCallRecords(dialect, callId, records))
        },
        failed
      )
    // A hold not taken in time never holds the answer longer, nor fails a
    // delete for good: the row is written again, without its values.
    return write(true).pipe(
      Effect.catchIf(
        (error) => isHoldGivenUp(error.cause),
        () => write(false)
      )
    )
  },

  listToolCalls: (db, dialect) => (query: McpInternalListQuery) =>
    wrap(async () =>
      // The 13-column projection is load-bearing and must stay explicit: it is
      // the only thing that distinguishes this tier-1 read from the generic
      // internals dispatcher, which answers `SELECT *` and — because
      // `ai_tool_calls` declares `denylistFields: []` — would put `session_id`
      // and `request_id` on the wire. An AI MCP audit spec pins that difference.
      // The order, `since`, `where` and `after` are the raw-list rules, built by
      // the same statement builder every internal list uses.
      //
      // `executeRawTyped` selects the dialect's execution method AND normalizes
      // both driver result shapes, which is why no `.rows` unwrap follows.
      // On SQLite the creation time is answered as an ISO instant, as on PostgreSQL.
      answeredRows(
        dialect,
        sqliteSystemTableName('ai_tool_calls'),
        await executeRawTypedOn<McpToolCallAuditRow>(
          dialect.kind,
          db,
          rawListStatement(
            dialect,
            {
              ref: dialect.sql.systemTableRef('ai_tool_calls'),
              // A key naming one organisation reads the calls made in it.
              reached: ownedWithinReach(dialect, sql`organization_id`),
            },
            sql.join(
              TOOL_CALL_LEDGER_COLUMNS.map((column) => sql.identifier(column)),
              sql`, `
            ),
            query
          )
        )
      )
    ),
}

export const McpAuditRepositoryLive = layerWithinOrganization(McpAuditRepository, members)
