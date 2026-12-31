/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the erasure sweep records when an account's rows in an outside database
 * could not all be erased: her account is kept, and the deferral is told.
 *
 *   - one log line per sweep and account, naming the connection and the kind of
 *     failure, never a value;
 *   - one `account.erasure_deferred` audit entry per account and kind of
 *     failure since her erasure was scheduled;
 *   - once her erasure is thirty days past due: an error line once a day, and
 *     one `account.erasure_overdue` audit entry.
 *
 * The sweep tries again at every run, with no limit: her request does not lapse.
 *
 * An account that never verified its address has no outside row erased, and
 * its own erasure is not held for them: once it is erased, one
 * `account.erasure_elsewhere_skipped` entry names the tables left and why.
 */

import { and, desc, eq, gte, sql } from 'drizzle-orm'
import { parseJsonObjectCell } from '@/domain/kernel/sql/sqlite-json-cell'
import { AUDIT_ACTIONS } from '@/domain/models/api/admin/audit-log/action-catalog'
import { auditLog } from '@/infrastructure/audit-log/audit-log-table'
import { appendAuditEntryToDb } from '@/infrastructure/audit-log/drizzle-store'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { logError, logWarning } from '@/infrastructure/logging/logger'
import { erasureFailureAttributes } from './account-purge-transaction'
import type { ElsewhereErasureOutcome } from '@/application/ports/services/retention-sweeps'
import type { AuditLogEntry } from '@/domain/models/api/admin/audit-log/entry'
import type { DatabaseService } from '@/infrastructure/database/drizzle/layer'
import type { LogAttributes } from '@/infrastructure/telemetry/telemetry-sink'

/** A deferral: the connection that failed and the kind of failure. */
export type ElsewhereDeferral = Extract<ElsewhereErasureOutcome, { readonly status: 'deferred' }>

/** The outside rows left because her account never verified the address that finds them. */
export type ElsewhereSkip = Extract<ElsewhereErasureOutcome, { readonly status: 'skipped' }>

/** How long an erasure may wait past its due date before it is overdue. */
export const OVERDUE_AFTER_MS = 30 * 24 * 60 * 60 * 1000

const DAY_MS = 24 * 60 * 60 * 1000

/** What the deferral reads and writes, injectable for a unit test. */
export interface ElsewhereDeferralDeps {
  readonly now?: () => number
  readonly warn?: (message: string, attributes?: LogAttributes) => void
  readonly error?: (message: string) => void
  /** When her erasure was due, in epoch milliseconds, or `undefined`. */
  readonly dueAt?: (userId: string) => Promise<number | undefined>
  /** The metadata of the entries of `action` on her account since her erasure was scheduled. */
  readonly entriesSinceScheduled?: (
    userId: string,
    action: string
  ) => Promise<readonly Readonly<Record<string, unknown>>[]>
  readonly record?: (entry: Readonly<AuditLogEntry>) => Promise<unknown>
}

/** The day an overdue error line was last written, per account: one a day, kept by this process. */
const overdueLoggedOn = new Map<string, number>()

const epochMsOf = (value: unknown): number | undefined => {
  if (value instanceof Date) return value.getTime()
  if (typeof value === 'number') return value
  if (typeof value === 'string' && value !== '') {
    const parsed = /^\d+$/.test(value) ? Number(value) : Date.parse(value)
    return Number.isNaN(parsed) ? undefined : parsed
  }
  return undefined
}

const liveDueAt =
  ({ client, dialect }: DatabaseService) =>
  async (userId: string): Promise<number | undefined> => {
    const rows = (await executeRawOn(
      dialect.kind,
      client,
      sql`SELECT "scheduledErasureAt" AS due FROM ${dialect.sql.authTableRef('user')} WHERE id = ${userId}`
    )) as readonly { due: unknown }[]
    return epochMsOf(rows[0]?.due)
  }

const liveEntriesSinceScheduled =
  ({ client }: DatabaseService) =>
  async (userId: string, action: string): Promise<readonly Readonly<Record<string, unknown>>[]> => {
    const anchor = await client
      .select({ at: auditLog.createdAt })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.action, AUDIT_ACTIONS.ACCOUNT_DELETION_SCHEDULED),
          eq(auditLog.resourceId, userId)
        )
      )
      .orderBy(desc(auditLog.createdAt))
      .limit(1)
    const since = anchor[0]?.at
    const found = await client
      .select({ metadata: auditLog.metadata })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.action, action),
          eq(auditLog.resourceId, userId),
          since === undefined ? undefined : gte(auditLog.createdAt, since)
        )
      )
    return found.flatMap(({ metadata }) => {
      const read =
        typeof metadata === 'string'
          ? parseJsonObjectCell(metadata)
          : (metadata as Readonly<Record<string, unknown>> | null)
      return read === undefined || read === null ? [] : [read]
    })
  }

/** One audit entry about the account's erasure waiting on an outside database. */
export const buildElsewhereEntry = (
  action: string,
  userId: string,
  deferral: ElsewhereDeferral
): Readonly<AuditLogEntry> => ({
  id: crypto.randomUUID(),
  timestamp: new Date().toISOString(),
  action,
  actor: { id: null, type: 'system', role: 'system' },
  resource: { type: 'user', id: userId },
  severity: action === AUDIT_ACTIONS.ACCOUNT_ERASURE_OVERDUE ? 'error' : 'warning',
  result: 'failure',
  transport: 'api',
  metadata: { connection: deferral.connection, kind: deferral.kind },
})

const sameDeferral = (
  metadata: Readonly<Record<string, unknown>>,
  deferral: ElsewhereDeferral
): boolean => metadata['connection'] === deferral.connection && metadata['kind'] === deferral.kind

/** Thirty days past due: the error line once a day, and the overdue entry once. */
async function recordOverdue(
  userId: string,
  deferral: ElsewhereDeferral,
  now: number,
  io: {
    readonly error: (message: string) => void
    readonly entriesOf: NonNullable<ElsewhereDeferralDeps['entriesSinceScheduled']>
    readonly record: NonNullable<ElsewhereDeferralDeps['record']>
  }
): Promise<void> {
  const today = Math.floor(now / DAY_MS)
  if (overdueLoggedOn.get(userId) !== today) {
    overdueLoggedOn.set(userId, today)
    io.error(
      `[account-purge] erasure of ${userId} is more than thirty days overdue: it waits on connection '${deferral.connection}' (${deferral.kind})`
    )
  }
  const overdue = await io.entriesOf(userId, AUDIT_ACTIONS.ACCOUNT_ERASURE_OVERDUE)
  if (overdue.length === 0) {
    await io.record(buildElsewhereEntry(AUDIT_ACTIONS.ACCOUNT_ERASURE_OVERDUE, userId, deferral))
  }
}

/** The deferral's readers and writers: the injected ones, else the live database and log. */
const ioOf = (database: DatabaseService, deps: ElsewhereDeferralDeps) => ({
  error: deps.error ?? ((message: string) => logError(message)),
  entriesOf: deps.entriesSinceScheduled ?? liveEntriesSinceScheduled(database),
  record:
    deps.record ?? ((entry: Readonly<AuditLogEntry>) => appendAuditEntryToDb(database, entry)),
})

/**
 * Record that `userId`'s erasure waits on an outside database: the log line of
 * this sweep, the deferral entry once per kind of failure, and, thirty days
 * past due, the overdue error once a day and its entry once.
 */
export async function recordElsewhereDeferral(
  database: DatabaseService,
  userId: string,
  deferral: ElsewhereDeferral,
  deps: ElsewhereDeferralDeps = {}
): Promise<void> {
  const io = ioOf(database, deps)
  ;(deps.warn ?? logWarning)(
    `[account-purge] erasure of ${userId} waits on connection '${deferral.connection}' (${deferral.kind}): her rows there could not all be erased; the next sweep tries again`
  )
  const deferred = await io.entriesOf(userId, AUDIT_ACTIONS.ACCOUNT_ERASURE_DEFERRED)
  if (!deferred.some((metadata) => sameDeferral(metadata, deferral))) {
    await io.record(buildElsewhereEntry(AUDIT_ACTIONS.ACCOUNT_ERASURE_DEFERRED, userId, deferral))
  }
  const now = (deps.now ?? Date.now)()
  const dueAt = await (deps.dueAt ?? liveDueAt(database))(userId)
  if (dueAt !== undefined && now - dueAt >= OVERDUE_AFTER_MS) {
    await recordOverdue(userId, deferral, now, io)
  }
}

/** The one entry saying an erased account's outside rows were left, and why. */
export const buildElsewhereSkippedEntry = (
  userId: string,
  skip: ElsewhereSkip
): Readonly<AuditLogEntry> => ({
  id: crypto.randomUUID(),
  timestamp: new Date().toISOString(),
  action: AUDIT_ACTIONS.ACCOUNT_ERASURE_ELSEWHERE_SKIPPED,
  actor: { id: null, type: 'system', role: 'system' },
  resource: { type: 'user', id: userId },
  severity: 'info',
  result: 'success',
  transport: 'api',
  metadata: { reason: skip.reason, tables: [...skip.tables] },
})

/**
 * Record, once her account is erased, that her outside rows were left and why.
 * Never rejects: her erasure is committed and counts as done, and failing it
 * here would report as failed an account now gone, so a refused write is logged.
 */
export async function recordElsewhereSkipped(
  database: DatabaseService,
  userId: string,
  skip: ElsewhereSkip,
  deps: ElsewhereDeferralDeps = {}
): Promise<void> {
  // Swallowed on purpose, after logging: see above.
  await ioOf(database, deps)
    .record(buildElsewhereSkippedEntry(userId, skip))
    .catch((cause: unknown) =>
      (deps.warn ?? logWarning)(
        '[account-purge] an account was erased, but the record of the outside rows left with it could not be written',
        erasureFailureAttributes(userId, cause)
      )
    )
}
