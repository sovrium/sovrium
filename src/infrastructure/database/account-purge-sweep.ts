/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql } from 'drizzle-orm'
import { AUDIT_ACTIONS } from '@/domain/models/api/admin/audit-log/action-catalog'
import {
  appendAuditEntryToDb,
  hasAuditEntrySinceLatest,
} from '@/infrastructure/audit-log/drizzle-store'
import { nowEpochMsSqlLiteralOn } from '@/infrastructure/database/sql/dialect-ddl'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { logWarning } from '@/infrastructure/logging/logger'
import { retryOwedObjectDeletes } from '@/infrastructure/storage/owed-deletes-retry'
import { purgeAccount } from './account-purge'
import { buildDeferredErasureEntry } from './account-purge-audit'
import {
  recordElsewhereDeferral,
  recordElsewhereSkipped,
  type ElsewhereDeferralDeps,
} from './account-purge-elsewhere'
import { liveErasureSeams } from './account-purge-objects'
import { indexRunsBeforeErasure } from './account-purge-run-people'
import { erasureFailureAttributes, ErasureNotCommitted } from './account-purge-transaction'
import type { PurgeTableAuthorship } from './account-purge-authorship'
import type { ErasedApp, PurgeOutcome } from './account-purge-rail'
import type { AccountRemovalRefusal } from '@/application/ports/contracts/account-removal-refusal'
import type { ElsewhereStepOutcome } from '@/application/ports/services/retention-sweeps'
import type { AuditLogEntry } from '@/domain/models/api/admin/audit-log/entry'
import type { PortableDb } from '@/infrastructure/database'
import type { DatabaseService } from '@/infrastructure/database/drizzle/layer'
import type { LogAttributes } from '@/infrastructure/telemetry/telemetry-sink'

/**
 * The erasure scheduler: which accounts are due, and what happens to one the
 * last-admin rail refuses. Each due account is erased by `purgeAccount`.
 */

/** Injectable for unit tests (no `mock.module()`). */
export interface PurgeSweepDeps {
  readonly findDueAccountIds?: () => Promise<readonly string[]>
  readonly purge?: (userId: string) => Promise<PurgeOutcome>
  /** `true` when this scheduled erasure's deferral is already on the audit trail. */
  readonly deferralRecorded?: (userId: string) => Promise<boolean>
  readonly recordDeferral?: (entry: Readonly<AuditLogEntry>) => Promise<void>
  /** The operator warning each deferring or failing sweep logs. */
  readonly warn?: (message: string, attributes?: LogAttributes) => void
  /** Retry the owed byte deletes; never rejects (a failed pass is logged by it). */
  readonly retryOwedDeletes?: () => Promise<unknown>
  /**
   * Erase the account's rows in the app's outside tables, before the account,
   * unless it may not go: a refusal, like a deferral, keeps it for a later
   * sweep. It rejects when the app's own database could not be read, before any
   * of those rows was touched: a failed erasure, as any other.
   */
  readonly eraseElsewhere?: (userId: string) => Promise<ElsewhereStepOutcome>
  /** What a deferral reads and writes; the live database and log when absent. */
  readonly elsewhereDeferral?: ElsewhereDeferralDeps
}

async function findDueAccountIds({
  client: db,
  dialect,
}: DatabaseService): Promise<readonly string[]> {
  // sql-literal: keyword -- the dialect's own clock expression, never a caller value
  const now = sql.raw(nowEpochMsSqlLiteralOn(dialect.kind))
  const rows = (await executeRawOn(
    dialect.kind,
    db,
    sql`SELECT id FROM ${dialect.sql.authTableRef('user')}
        WHERE "scheduledErasureAt" IS NOT NULL AND "scheduledErasureAt" <= ${now}`
  )) as readonly { id: string }[]
  return rows.map((row) => row.id)
}

/**
 * A deferral is recorded once per scheduled erasure: an earlier
 * `account.deletion.deferred` entry for the account, written since it was last
 * scheduled, means this one is already on the trail. A new schedule after a
 * cancel starts over.
 */
const deferralRecordedSinceScheduled = (db: PortableDb, userId: string): Promise<boolean> =>
  hasAuditEntrySinceLatest(db, {
    action: AUDIT_ACTIONS.ACCOUNT_DELETION_DEFERRED,
    sinceAction: AUDIT_ACTIONS.ACCOUNT_DELETION_SCHEDULED,
    resourceId: userId,
  })

/** Why a refused account stays, as the operator's warning says it: its organisations by name. */
const whyDeferred = (refusal: AccountRemovalRefusal): string =>
  refusal.reason === 'last-admin'
    ? 'it is the last account that can administer the app'
    : refusal.message

/** Leave a refused account in place: a warning each sweep, one audit entry per schedule. */
async function deferErasure(
  { client: db, dialect }: DatabaseService,
  userId: string,
  refusal: AccountRemovalRefusal,
  deps: PurgeSweepDeps | undefined
): Promise<void> {
  const warn = deps?.warn ?? logWarning
  warn(`[account-purge] erasure of ${userId} deferred: ${whyDeferred(refusal)}`)
  const recorded = await (
    deps?.deferralRecorded ?? ((id: string) => deferralRecordedSinceScheduled(db, id))
  )(userId)
  if (recorded) return
  const recordDeferral =
    deps?.recordDeferral ??
    ((entry: Readonly<AuditLogEntry>) => appendAuditEntryToDb({ client: db, dialect }, entry))
  await recordDeferral(buildDeferredErasureEntry(userId, refusal))
}

/**
 * `purge`, preceded by the erasure of the account's rows in outside tables
 * while her address still names them; `'deferred'` when that could not be done,
 * so she is tried again by a later sweep. An account that may not go is refused
 * before any of those rows, and not purged. One that never verified its address
 * is purged without them, and the rows left are recorded.
 */
const withRowsElsewhereFirst =
  (
    database: DatabaseService,
    purge: (userId: string) => Promise<PurgeOutcome>,
    deps: PurgeSweepDeps | undefined
  ) =>
  async (userId: string): Promise<PurgeOutcome | 'deferred'> => {
    const eraseElsewhere = deps?.eraseElsewhere
    if (eraseElsewhere === undefined) return purge(userId)
    const outcome = await eraseElsewhere(userId)
    if (outcome.status === 'erased') return purge(userId)
    if (outcome.status === 'refused') return { _tag: 'Refused', refusal: outcome.refusal }
    if (outcome.status === 'skipped') {
      // Her account is erased all the same; the entry is written once it is.
      const erased = await purge(userId)
      if (erased._tag === 'Erased') {
        await recordElsewhereSkipped(database, userId, outcome, {
          warn: deps?.warn,
          ...deps?.elsewhereDeferral,
        })
      }
      return erased
    }
    await recordElsewhereDeferral(database, userId, outcome, deps?.elsewhereDeferral)
    return 'deferred'
  }

/**
 * Run the erasure scheduler: retry the owed byte deletes, then hard-delete
 * every account whose `scheduledErasureAt` is in the past.
 *
 * An account the rail refuses is deferred, not cancelled: it is left in place
 * with its schedule as it is, it is not counted, and the sweep goes on with the
 * next due account. Every later sweep tries again, and the first one after
 * another account can administer the app, or owns the organisation, erases it.
 *
 * @param database - The database the accounts are found and erased in.
 * @param appTables - App tables with their CONFIG-RESOLVED authorship columns.
 * @param app - The app's roles, for who can administer it, and its name.
 * @returns The number of accounts erased.
 */
export async function purgeDueAccounts(
  database: DatabaseService,
  appTables: readonly PurgeTableAuthorship[],
  app: ErasedApp,
  deps?: PurgeSweepDeps
): Promise<number> {
  // First, before anyone is erased and whether or not anyone is due: the bytes
  // an earlier erasure or delete could not remove are tried again.
  await (deps?.retryOwedDeletes ?? (() => retryOwedObjectDeletes(database)))()
  const dueIds = await (deps?.findDueAccountIds ?? (() => findDueAccountIds(database)))()
  if (dueIds.length > 0 && deps?.purge === undefined)
    await indexRunsBeforeErasure(database, app.runs)
  const erased = { ...app, runsIndexed: true as const }
  const purgeHere =
    deps?.purge ??
    ((userId: string) => purgeAccount(userId, appTables, erased, liveErasureSeams(database)))
  return eraseInTurn(database, dueIds, withRowsElsewhereFirst(database, purgeHere, deps), deps)
}

/** Erase one due account, or defer it; `true` when it was erased. */
async function eraseOne(
  database: DatabaseService,
  userId: string,
  purge: (userId: string) => Promise<PurgeOutcome | 'deferred'>,
  deps: PurgeSweepDeps | undefined
): Promise<boolean> {
  const outcome = await purge(userId)
  if (outcome === 'deferred') return false
  if (outcome._tag === 'Erased') return true
  // Another road erased her since the sweep found her due: nothing is owed, and nothing counted.
  if (outcome._tag === 'Gone') return false
  await deferErasure(database, userId, outcome.refusal, deps)
  return false
}

/**
 * Erase each due account, one at a time, each in its own transaction. One that
 * fails, its erasure or the record of its deferral, holds back no other due
 * account: each failure is logged, and the first is raised once every account
 * was tried.
 */
async function eraseInTurn(
  database: DatabaseService,
  dueIds: readonly string[],
  purge: (userId: string) => Promise<PurgeOutcome | 'deferred'>,
  deps: PurgeSweepDeps | undefined
): Promise<number> {
  const warn = deps?.warn ?? logWarning
  let erased = 0
  let failure: { readonly cause: unknown } | undefined
  for (const userId of dueIds) {
    const done = await eraseOne(database, userId, purge, deps).catch((cause: unknown) => {
      warn(
        cause instanceof ErasureNotCommitted
          ? '[account-purge] an erasure failed: this database still holds the account as it was; it is tried again at the next sweep'
          : '[account-purge] an erasure failed before it was settled; an account still there is tried again at the next sweep',
        erasureFailureAttributes(userId, cause)
      )
      failure ??= { cause }
      return false
    })
    if (done) erased += 1
  }
  if (failure !== undefined) throw failure.cause
  return erased
}
