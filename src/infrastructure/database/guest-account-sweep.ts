/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The guest-account retention sweep (`auth.strategies[].type: anonymous`,
 * `deleteAfter`): every guest account nobody has used for `deleteAfter` is
 * erased, with everything it owns, by the SAME erasure an account deletion
 * runs (`purgeAccount`): hard, never a soft delete.
 *
 *  - The due guests are SELECTED IN SQL: a guest made before the cutoff with
 *    no session used since (`session.updated_at`), not yet claimed, by id
 *    after the last one handled, {@link GUEST_SWEEP_PAGE} at a time, until
 *    none are left. The read walks `user_anonymous_id_idx` (the guests, by id)
 *    and asks each one's sessions through `session_userId_idx`, so every due
 *    guest is reached whatever the size of the account table.
 *  - A due account is CLAIMED before it is erased: one `UPDATE` sets its
 *    erasure schedule where it is still a guest and none is set, a
 *    compare-and-set two processes cannot both win, so no account is erased
 *    twice. The schedule is an hour ahead: should this pass stop between the
 *    claim and the erasure, the account erasure sweep finishes it.
 *  - A claimed guest is never upgraded: the upgrade's own write requires the
 *    account unclaimed (`guest-accounts.ts`). The erasure reads the account
 *    again just before it runs, and one that is no longer a guest is released
 *    (its schedule cleared) and kept.
 *  - One audit entry per pass that deleted anything, `user.anonymous.expired`,
 *    carries the number deleted and never an id.
 */

import { sql } from 'drizzle-orm'
import { AUDIT_ACTIONS } from '@/domain/models/api/admin/audit-log/action-catalog'
import {
  guestRetentionCutoff,
  type AnonymousStrategyConfig,
} from '@/domain/models/app/auth/anonymous-sign-in-service'
import { appendAuditEntryToDb } from '@/infrastructure/audit-log/drizzle-store'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { purgeAccount } from './account-purge'
import { liveErasureSeams } from './account-purge-objects'
import { indexRunsBeforeErasure } from './account-purge-run-people'
import type { PurgeTableAuthorship } from './account-purge-authorship'
import type { ErasedApp, PurgeOutcome } from './account-purge-rail'
import type { AuditLogEntry } from '@/domain/models/api/admin/audit-log/entry'
import type { DatabaseService } from '@/infrastructure/database/drizzle/layer'

/** Guest accounts read, claimed and erased per page. */
export const GUEST_SWEEP_PAGE = 500

/** How far ahead a claimed account's erasure is scheduled, should the pass stop. */
const CLAIM_GRACE_MS = 60 * 60 * 1000

/** An instant as the dialect binds it: a `Date` on PostgreSQL, epoch milliseconds on SQLite. */
const instantOn = (dialect: DatabaseService['dialect'], at: number): Date | number =>
  dialect.kind === 'postgres' ? new Date(at) : at

/**
 * One page of the guests due at `cutoff`, after `cursor`, ordered by id: made
 * before the cutoff, no session used since it, and not yet claimed.
 */
const readDuePage = async (
  { client, dialect }: DatabaseService,
  cursor: string,
  cutoff: number
): Promise<readonly string[]> => {
  const users = dialect.sql.authTableRef('user')
  const sessions = dialect.sql.authTableRef('session')
  const at = instantOn(dialect, cutoff)
  const rows = (await executeRawOn(
    dialect.kind,
    client,
    sql`SELECT u.id AS id
        FROM ${users} u
        WHERE u.is_anonymous = ${true} AND u.id > ${cursor}
          AND u."scheduledErasureAt" IS NULL
          AND u.created_at < ${at}
          AND NOT EXISTS (SELECT 1 FROM ${sessions} s WHERE s.user_id = u.id AND s.updated_at >= ${at})
        ORDER BY u.id
        LIMIT ${GUEST_SWEEP_PAGE}`
  )) as readonly { id: string }[]
  return rows.map((row) => row.id)
}

/**
 * Claim `ids` for erasure: those still guests with no erasure scheduled get one
 * an hour ahead. Answers the ids this pass won.
 */
const claimGuests = async (
  { client, dialect }: DatabaseService,
  ids: readonly string[],
  now: number
): Promise<readonly string[]> => {
  if (ids.length === 0) return []
  const users = dialect.sql.authTableRef('user')
  const list = sql.join(
    ids.map((id) => sql`${id}`),
    sql`, `
  )
  const rows = (await executeRawOn(
    dialect.kind,
    client,
    sql`UPDATE ${users} SET "scheduledErasureAt" = ${instantOn(dialect, now + CLAIM_GRACE_MS)}
        WHERE id IN (${list}) AND is_anonymous = ${true} AND "scheduledErasureAt" IS NULL
        RETURNING id`
  )) as readonly { id: string }[]
  return rows.map((row) => row.id)
}

/**
 * Whether the claimed account `userId` is still a guest, read just before its
 * erasure. One that is not (upgraded since it was selected) has its claim
 * released and is kept.
 */
const stillGuest = async ({ client, dialect }: DatabaseService, userId: string) => {
  const users = dialect.sql.authTableRef('user')
  const released = (await executeRawOn(
    dialect.kind,
    client,
    sql`UPDATE ${users} SET "scheduledErasureAt" = NULL
        WHERE id = ${userId} AND is_anonymous = ${false}
        RETURNING id`
  )) as readonly { id: string }[]
  return released.length === 0
}

/** The `user.anonymous.expired` entry of a pass that deleted `deleted` accounts. */
const expiredEntry = (deleted: number): Readonly<AuditLogEntry> => ({
  id: crypto.randomUUID(),
  timestamp: new Date().toISOString(),
  action: AUDIT_ACTIONS.USER_ANONYMOUS_EXPIRED,
  actor: { id: null, type: 'system', role: 'system' },
  // No one account: the guest accounts this pass deleted, by number only.
  resource: { type: 'user', id: 'guest-accounts' },
  severity: 'info',
  result: 'success',
  transport: 'api',
  metadata: { deleted },
})

/** Injectable for unit tests (no `mock.module()`). */
export interface GuestSweepDeps {
  readonly readDuePage?: (cursor: string, cutoff: number) => Promise<readonly string[]>
  readonly claim?: (ids: readonly string[]) => Promise<readonly string[]>
  readonly stillGuest?: (userId: string) => Promise<boolean>
  readonly purge?: (userId: string) => Promise<PurgeOutcome>
  readonly record?: (entry: Readonly<AuditLogEntry>) => Promise<unknown>
  readonly now?: () => number
}

/** What one pass erases with: the app's tables and roles, as the account erasure reads them. */
export interface GuestSweepScope {
  readonly appTables: readonly PurgeTableAuthorship[]
  readonly app: ErasedApp
}

/** The pass's seams: the injected ones, else the live store, erasure and audit trail. */
const seamsOf = (
  database: DatabaseService,
  { appTables, app }: GuestSweepScope,
  deps: GuestSweepDeps,
  now: number
): Required<Omit<GuestSweepDeps, 'now'>> => ({
  readDuePage: deps.readDuePage ?? ((cursor, cutoff) => readDuePage(database, cursor, cutoff)),
  claim: deps.claim ?? ((ids) => claimGuests(database, ids, now)),
  stillGuest: deps.stillGuest ?? ((userId) => stillGuest(database, userId)),
  purge:
    deps.purge ?? ((userId) => purgeAccount(userId, appTables, app, liveErasureSeams(database))),
  record: deps.record ?? ((entry) => appendAuditEntryToDb(database, entry)),
})

/** Claim and erase one page of due guests; answers how many were erased. */
const erasePage = async (
  due: readonly string[],
  {
    claim,
    stillGuest: guest,
    purge,
  }: Pick<Required<GuestSweepDeps>, 'claim' | 'stillGuest' | 'purge'>
): Promise<number> => {
  // Sequential on purpose, like the account erasure: one erasure at a time,
  // each in its own transaction.
  let erased = 0
  for (const userId of await claim(due)) {
    if (!(await guest(userId))) continue
    if ((await purge(userId))._tag === 'Erased') erased += 1
  }
  return erased
}

/**
 * Run one pass: erase every guest account unused for `deleteAfter`, through the
 * account erasure, page after page until no due guest is left. Answers the
 * number erased.
 */
export async function sweepIdleGuestAccounts(
  database: DatabaseService,
  strategy: AnonymousStrategyConfig,
  scope: GuestSweepScope,
  deps: GuestSweepDeps = {}
): Promise<number> {
  const now = (deps.now ?? Date.now)()
  const app = { ...scope.app, runsIndexed: true as const }
  const seams = seamsOf(database, { ...scope, app }, deps, now)
  const cutoff = guestRetentionCutoff(strategy, now)
  let erased = 0
  let cursor = ''
  for (;;) {
    const page = await seams.readDuePage(cursor, cutoff)
    // Once for the whole pass: the runs an earlier release recorded, indexed before the first erasure.
    if (cursor === '' && page.length > 0 && deps.purge === undefined)
      await indexRunsBeforeErasure(database, scope.app.runs)
    erased += await erasePage(page, seams)
    const last = page.at(-1)
    if (page.length < GUEST_SWEEP_PAGE || last === undefined) break
    cursor = last
  }
  if (erased > 0) await seams.record(expiredEntry(erased))
  return erased
}
