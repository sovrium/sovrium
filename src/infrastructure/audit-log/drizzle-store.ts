/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Drizzle-backed audit-log store (Phase 8 Cycle 1b — canonical event store).
 *
 * Replaces the Phase-0 in-memory buffer with the DB-backed `audit_log` table
 * restored by Cycle 1a (migrations 0006). Every admin-tier mutation that is
 * audited funnels through `appendAuditEntryToDb`; the read side
 * (`listAuditEntriesFromDb`) backs `GET /api/admin/audit-log`.
 *
 * Why a row-shape bridge:
 *   - The application-layer `AuditLogEntry` shape nests an `actor` and a
 *     `resource` block; the database promotes those to flat columns so they
 *     can be indexed (action / actor_id / severity / result / resource_type).
 *     `rowFromEntry` flattens; `rowToEntry` re-nests (`entry-rows.ts`).
 *   - `timestamp` is an ISO string in the API shape and a `Date` column in
 *     the DB. Drizzle hands us a `Date` on read (both Postgres `timestamp with
 *     time zone` and SQLite `integer(timestamp_ms)`), so we `.toISOString()`
 *     on read and `new Date(...)` on write.
 *
 * Why try/catch around inserts:
 *   - Some boot paths (CLI `schema` / `validate` subcommands, the schema
 *     drift checker) run before migrations are applied — touching the
 *     `audit_log` table there throws a "relation does not exist" error.
 *     We log + skip rather than propagate so a tooling path that emits a
 *     stray audit entry never crashes the host process.
 */

import { eq, and, asc, desc, gte, inArray, lt, notLike, sql, type Column } from 'drizzle-orm'
import { auditLog, auditLogTable } from '@/infrastructure/audit-log/audit-log-table'
import { searchAnyColumn } from '@/infrastructure/database/sql/dialect-sql-helpers'
import { logError } from '@/infrastructure/logging/logger'
import { rowFromEntry, rowToEntry, type AuditLogRow } from './entry-rows'
import type {
  AuditActionCount,
  AuditListFilter,
} from '@/application/ports/repositories/admin/audit-log-repository'
import type { AuditLogEntry } from '@/domain/models/api/admin/audit-log/entry'
import type { PortableDb, PortableTx } from '@/infrastructure/database'
import type { DatabaseService, TransactionOn } from '@/infrastructure/database/drizzle/layer'

/**
 * Append one entry to the DB-backed `audit_log` table, resolving whether it was stored.
 * Best-effort: catches the "table does not exist" failure mode (boot paths that emit
 * before migrations apply) and logs+skips, so the host request never fails on it.
 */
export async function appendAuditEntryToDb(
  { client: db, dialect }: DatabaseService,
  entry: Readonly<AuditLogEntry>
): Promise<boolean> {
  try {
    await db.insert(auditLog).values(rowFromEntry(dialect, entry))
    return true
  } catch (error) {
    // Best-effort emit; do not crash the host request.
    logError('[audit-log] failed to persist entry', error, {
      id: entry.id,
      action: entry.action,
    })
    return false
  }
}

/**
 * Append one entry in a transaction (or on the client), REJECTING when not stored.
 *
 * Used by `purgeAccount` to interleave the `account.deletion.purged` audit
 * write with the parent-row DELETE inside the same transaction — the audit
 * row is inserted BEFORE the user row is deleted, so the `actor_id` FK
 * is still valid at insert time; the `ON DELETE SET NULL` FK behavior
 * null-ifies it when the user row is deleted on commit.
 */
export async function appendAuditEntryOrFail(
  { tx, dialect }: Omit<TransactionOn, 'tx'> & { readonly tx: PortableTx | PortableDb },
  entry: Readonly<AuditLogEntry>
): Promise<void> {
  await tx.insert(auditLogTable()).values(rowFromEntry(dialect, entry))
}

/**
 * Clear the actor address on every entry an erased person made, inside the
 * erasure transaction.
 *
 * `actor_id` sheds itself (`ON DELETE SET NULL`) when the user row goes, but
 * `actor_email` is a plain column nothing else clears, so without this the
 * trail would go on naming the erased person by address. The entries stay, as
 * acts with their actor's tier. The match is on `actor_id`, and must run BEFORE
 * the user row is deleted: afterwards the id is null and nothing links the row
 * to the person. An address is never matched — it is not unique over time.
 *
 * Drizzle binds `userId` as a parameter on both dialects.
 */
export async function shedActorEmailInDbTx(
  tx: Readonly<PortableTx>,
  userId: string
): Promise<void> {
  await tx.update(auditLog).set({ actorEmail: null }).where(eq(auditLog.actorId, userId))
}

/**
 * An equality predicate for one optional filter field, or `undefined` when the
 * caller did not supply it.
 *
 * Extracted so `buildAuditWhere` stays a flat list of column/field pairings:
 * inlining one ternary per filter field grows the function's branch count with
 * every new filter, which is what pushed it past the complexity cap when
 * `resourceType` was added.
 */
function eqWhenSet(column: Readonly<Column>, value: string | undefined) {
  return value === undefined ? undefined : eq(column, value)
}

/** The inclusive start of a period, or `undefined` when the caller set none. */
function sinceWhenSet(since: Readonly<Date> | undefined) {
  return since === undefined ? undefined : gte(auditLog.createdAt, since as Date)
}

/** The exclusive end of a period, or `undefined` when the caller set none. */
function untilWhenSet(until: Readonly<Date> | undefined) {
  return until === undefined ? undefined : lt(auditLog.createdAt, until as Date)
}

/**
 * A membership predicate for one optional list filter, or `undefined` when the
 * caller did not supply it. An EMPTY list is a predicate that matches nothing
 * (`1 = 0`) rather than an absent filter: a caller asking for "entries whose
 * severity is one of none" means none, and `IN ()` is not valid SQL.
 */
function inWhenSet(column: Readonly<Column>, values: readonly string[] | undefined) {
  if (values === undefined) return undefined
  return values.length === 0 ? sql`1 = 0` : inArray(column, [...values])
}

/**
 * The action endings that mark a read: someone looked, nothing changed. Each is
 * a constant pattern bound as a parameter; `.` is literal under `LIKE`.
 */
const READ_ACTION_PATTERNS = ['%.queried', '%.read'] as const

/** The predicates leaving the reads out, or none when the caller keeps them. */
function readsLeftOut(withoutReads: boolean | undefined) {
  return withoutReads === true
    ? READ_ACTION_PATTERNS.map((pattern) => notLike(auditLog.action, pattern))
    : []
}

/**
 * Build the conjunctive WHERE predicate for an audit-log filter, or `undefined`
 * when no filter field is set (the caller then selects without a `.where`). Each
 * supplied field (`actorId` / `action` / `transport` / `resourceType`) must match
 * (AND semantics).
 *
 * `resourceType` is an equality match on the indexed `resource_type` column, not
 * a prefix match: `form` must exclude the dotted compound `form.submission`.
 */
export function buildAuditWhere(filter: AuditListFilter = {}) {
  const conditions = [
    eqWhenSet(auditLog.actorId, filter.actorId),
    eqWhenSet(auditLog.action, filter.action),
    eqWhenSet(auditLog.transport, filter.transport),
    eqWhenSet(auditLog.resourceType, filter.resourceType),
    eqWhenSet(auditLog.resourceId, filter.resourceId),
    inWhenSet(auditLog.severity, filter.severities),
    inWhenSet(auditLog.action, filter.actions),
    sinceWhenSet(filter.since),
    untilWhenSet(filter.until),
    ...readsLeftOut(filter.withoutReads),
    // The search reads what an operator names from memory, never the metadata.
    ...searchAnyColumn(filter.q, auditLog.actorEmail, auditLog.action, auditLog.resourceId),
  ].filter((c): c is NonNullable<typeof c> => c !== undefined)
  if (conditions.length === 0) return undefined
  return conditions.length === 1 ? conditions[0] : and(...conditions)
}

/**
 * Return entries matching the optional filter, newest first.
 *
 * Conjunctive filter semantics (every supplied field must match) match the
 * in-memory implementation that the audit-log route already consumes, so the
 * swap is transparent.
 */
export async function listAuditEntriesFromDb(
  db: PortableDb,
  filter?: AuditListFilter
): Promise<readonly AuditLogEntry[]> {
  const where = buildAuditWhere(filter)

  try {
    const rows =
      where === undefined
        ? await db.select().from(auditLog).orderBy(desc(auditLog.createdAt))
        : await db.select().from(auditLog).where(where).orderBy(desc(auditLog.createdAt))

    return rows.map((row) => rowToEntry(row as AuditLogRow))
  } catch (error) {
    // Same boot-path tolerance as the writer — return an empty list rather
    // than crash the read endpoint when the table is missing.
    logError('[audit-log] failed to read entries', error)
    return []
  }
}

/**
 * `true` when an entry of `action` about `resourceId` has been written since the
 * latest entry of `sinceAction` about the same resource — or at any time, when
 * there is no `sinceAction` entry to measure from.
 *
 * Two reads on the indexed `action` column, each stopping at one row. It is how
 * a recurring job records a condition once per episode rather than once per
 * run: the episode starts at `sinceAction` (a new one starts over), and any
 * `action` entry after it means this episode is already on the trail.
 *
 * A failed read answers `false`, so the caller records again: a duplicate entry
 * is the lesser fault next to a missing one.
 */
export async function hasAuditEntrySinceLatest(
  db: PortableDb,
  input: Readonly<{ action: string; sinceAction: string; resourceId: string }>
): Promise<boolean> {
  try {
    const anchor = await db
      .select({ at: auditLog.createdAt })
      .from(auditLog)
      .where(and(eq(auditLog.action, input.sinceAction), eq(auditLog.resourceId, input.resourceId)))
      .orderBy(desc(auditLog.createdAt))
      .limit(1)
    const since = anchor[0]?.at
    const found = await db
      .select({ id: auditLog.id })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.action, input.action),
          eq(auditLog.resourceId, input.resourceId),
          since === undefined ? undefined : gte(auditLog.createdAt, since)
        )
      )
      .limit(1)
    return found.length > 0
  } catch (error) {
    logError('[audit-log] failed to look up an earlier entry', error, { action: input.action })
    return false
  }
}

/**
 * Count the audit entries of `severities` created in `[since, until)`, grouped
 * by action, most first (ties by action name), at most `limit` — grouped in
 * the database, so a noisy week costs one row per action rather than one per
 * entry. Backs the weekly summary's error line.
 *
 * Same boot-path tolerance as the reader: a missing table answers `[]`.
 */
export async function countAuditEntriesByAction(
  db: PortableDb,
  input: {
    readonly since: Readonly<Date>
    readonly until: Readonly<Date>
    readonly severities: readonly string[]
    readonly limit: number
  }
): Promise<readonly AuditActionCount[]> {
  if (input.severities.length === 0) return []
  try {
    const total = sql<unknown>`count(*)`
    const rows = await db
      .select({ action: auditLog.action, count: total })
      .from(auditLog)
      .where(
        and(
          inArray(auditLog.severity, [...input.severities]),
          gte(auditLog.createdAt, input.since as Date),
          lt(auditLog.createdAt, input.until as Date)
        )
      )
      .groupBy(auditLog.action)
      .orderBy(desc(total), asc(auditLog.action))
      .limit(input.limit)
    return rows.map((row) => ({ action: row.action, count: Number(row.count) || 0 }))
  } catch (error) {
    logError('[audit-log] failed to count entries by action', error)
    return []
  }
}
