/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm'
import {
  lastOwnerRemovalMessage,
  type OrganizationsAppLike,
} from '@/domain/models/app/auth/organizations-service'
import {
  bansAnAdmin,
  lastAdminRemovalMessage,
  leavesNoAdmin,
  otherActiveAdmins,
  type AdminCandidate,
} from '@/domain/models/app/auth/roles/role-write-validation'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { authUsersTable } from './drizzle/dialect-schema'
import type { ErasedForms } from './account-purge-bookings'
import type { Dialect, TransactionOn } from './drizzle/layer'
import type { AccountRemovalRefusal } from '@/application/ports/contracts/account-removal-refusal'
import type { OwnedOrganization } from '@/application/ports/repositories/auth/organization-member-repository'
import type { AdminRoleResolvable } from '@/domain/models/app/auth/roles'
import type { RunPeopleApp } from '@/domain/models/app/automations/run-named-people-service'
import type { PortableDb } from '@/infrastructure/database'

/**
 * The last-admin rail as the account erasure runs it (`purgeAccount` in
 * `account-purge.ts`): inside the erasure's own transaction, before any write.
 */

/** How one erasure ended. */
export type PurgeOutcome =
  /** Every personal-data row of the account is gone. */
  | { readonly _tag: 'Erased' }
  /** Nothing was written: there is no such account any more, another erasure of it having ended. */
  | { readonly _tag: 'Gone' }
  /** Nothing was written: the last account that can administer the app, or the last owner of an open organisation. */
  | { readonly _tag: 'Refused'; readonly refusal: AccountRemovalRefusal }

const ERASED: PurgeOutcome = { _tag: 'Erased' }
const GONE: PurgeOutcome = { _tag: 'Gone' }

/** The account being erased, as the erasure reads it before writing anything. */
export interface ErasureSubject {
  readonly email: string | undefined
  readonly role: string | undefined
  readonly banned: boolean
}

/**
 * The three steps of an erasure under the last-admin rail. Production binds
 * them to one transaction; tests record them.
 */
interface GuardedErasureSteps {
  /** The account itself, or `undefined` when it no longer exists. */
  readonly readSubject: () => Promise<ErasureSubject | undefined>
  /** Every account that can administer the app, held until the erasure commits. */
  readonly lockAdminCandidates: () => Promise<readonly AdminCandidate[]>
  /**
   * The open organisations nobody else owns, by name, their people held until
   * the erasure commits; none in an app serving no organisations.
   */
  readonly holdSoleOwnerships: () => Promise<readonly OwnedOrganization[]>
  /**
   * The account itself, held for the delete before any other row is written;
   * `false` when it went while the erasure waited to hold it.
   */
  readonly holdSubject: () => Promise<boolean>
  /** Every write of the erasure. */
  readonly erase: (subject: ErasureSubject) => Promise<void>
}

/**
 * The app an erasure runs for: its roles, the `name` its AI-field statuses are
 * keyed by, its forms, whose booking submissions name the bookings to erase,
 * and what says whom the runs of its automations name.
 */
export type ErasedApp = AdminRoleResolvable &
  OrganizationsAppLike & {
    readonly name: string
    readonly forms?: ErasedForms
    /**
     * The tables, automations and signing flows an old run's people are read by.
     * Without them no old run is indexed: the run sweep of the server does it.
     */
    readonly runs: RunPeopleApp | undefined
    /** The administrator removing the account, when one is: the trail names her as the actor. */
    readonly erasedBy?: string
    /** A pass over many accounts indexed the automation runs once, before its first erasure. */
    readonly runsIndexed?: true
  }

/**
 * The last-admin rail, run by the erasure itself.
 *
 * An erasure cannot be undone, so it cannot count after it writes, the way a
 * demotion recounts and puts itself back. It counts first, holding the rows it
 * counted: every account that can administer the app is locked, and the ones
 * left once `userId` is gone are counted. None left: nothing is written and the
 * rail's refusal is returned. Otherwise the erasure runs while the lock holds,
 * so a demotion or a ban of another admin waits for it to commit — and then
 * finds, in its own recount, that the erased admin is no longer there.
 *
 * An account that is not an admin who can sign in takes no admin away, so it
 * is erased without a count.
 *
 * The last owner of an open customer organisation is refused the same way: an
 * organisation keeps somebody who can close it. Her organisations are held
 * before the count, so the other owner of one cannot leave meanwhile.
 *
 * Before its first write, the erasure holds the account row for the delete it
 * ends with ({@link lockErasedAccount}). A record write naming the account
 * holds it from the start of its own transaction, so both take the account
 * before any record: the erasure waits for such a write to commit, or the
 * write waits for the erasure and then finds no account. Taking the account
 * last, after the records the erasure edits, closes a cycle with that write.
 * The admin candidates are locked before it, so two erasures still queue on
 * the candidates in `id` order.
 *
 * One account is erased once: an erasure that finds no account, or that waited
 * for another erasure of the same one and finds it gone, writes nothing. The
 * audit trail then tells the erasure that did the work, and it alone.
 */
export async function eraseUnderLastAdminRail(
  userId: string,
  app: AdminRoleResolvable,
  steps: GuardedErasureSteps
): Promise<PurgeOutcome> {
  const subject = await steps.readSubject()
  if (subject === undefined) return GONE
  if (bansAnAdmin(subject.role, subject.banned, app)) {
    const remaining = otherActiveAdmins(await steps.lockAdminCandidates(), userId, app)
    if (leavesNoAdmin(remaining)) {
      const message = lastAdminRemovalMessage(app)
      return { _tag: 'Refused', refusal: { reason: 'last-admin', message } }
    }
  }
  const organizations = await steps.holdSoleOwnerships()
  if (organizations.length > 0) {
    const message = lastOwnerRemovalMessage(organizations.map(({ name }) => name))
    return { _tag: 'Refused', refusal: { reason: 'last-owner', message, organizations } }
  }
  if (!(await steps.holdSubject())) return GONE
  await steps.erase(subject)
  return ERASED
}

/**
 * The accounts holding one of `adminRoles` and not banned — the rows the
 * erasure locks and counts. Values are bound parameters; the ban test is
 * `IS NULL OR = false`, never `<> true`, which drops NULL rows on both dialects.
 */
export const selectAdminCandidates = (
  runner: Readonly<Pick<PortableDb, 'select'>>,
  users: ReturnType<typeof authUsersTable>,
  adminRoles: readonly string[]
) =>
  runner
    .select({ id: users.id, role: users.role, banned: users.banned })
    .from(users)
    .where(
      and(inArray(users.role, [...adminRoles]), or(isNull(users.banned), eq(users.banned, false)))
    )
    .orderBy(users.id)

/**
 * The PostgreSQL row lock the erasure takes on the admin candidates.
 *
 * `FOR NO KEY UPDATE`, not `FOR UPDATE`: it conflicts with everything the rail
 * must hold off — a demotion or a ban (an `UPDATE` of a non-key column), a
 * delete, another erasure's same lock — but not with `FOR KEY SHARE`, which a
 * foreign-key insert takes on the row it references. So an admin signing in or
 * writing an audit entry while the erasure runs is not stalled behind it, and
 * cannot close a lock cycle with it (the erasure later updates rows such a
 * writer may hold). The rows are locked in `id` order, so two erasures queue
 * rather than deadlock.
 */
export const ADMIN_CANDIDATE_LOCK = 'no key update'

/**
 * Lock and read the admin candidates inside the erasure transaction.
 *
 * PostgreSQL: `SELECT … FOR NO KEY UPDATE` ({@link ADMIN_CANDIDATE_LOCK}), held
 * until the erasure commits. SQLite has
 * no row locks and a single writer; the read runs inside the erasure's
 * transaction as far as the driver keeps one open, which `bun:sqlite` does not
 * past the transaction's first `await` — so on SQLite the count is taken but
 * not held against a concurrent demotion.
 */
export async function lockAdminCandidates(
  { tx, dialect }: TransactionOn,
  adminRoles: readonly string[]
): Promise<readonly AdminCandidate[]> {
  if (adminRoles.length === 0) return []
  const query = selectAdminCandidates(tx, authUsersTable(), adminRoles)
  return dialect.kind === 'sqlite' ? await query : await query.for(ADMIN_CANDIDATE_LOCK)
}

/**
 * Hold the erased account for the delete the erasure ends with, before any
 * other row is written (see {@link eraseUnderLastAdminRail}).
 *
 * PostgreSQL: `SELECT … FOR UPDATE`, the lock the delete itself takes, so it
 * conflicts with the key-share lock a record write takes on an account it
 * names. Another erasure of the same account holds that lock until it ends, and
 * the row is then no longer there: `false`. SQLite has no row locks, and runs one
 * transaction at a time: the account read a moment ago in this one is still there.
 */
export async function lockErasedAccount(
  { tx, dialect }: TransactionOn,
  userId: string
): Promise<boolean> {
  if (dialect.kind === 'sqlite') return true
  const held = await executeRawOn(dialect.kind, tx, erasedAccountLock(dialect, userId))
  return held.length > 0
}

/** The statement {@link lockErasedAccount} runs on PostgreSQL, with the id bound. */
export const erasedAccountLock = (dialect: Dialect, userId: string) =>
  sql`SELECT id FROM ${dialect.sql.authTableRef('user')} WHERE id = ${userId} FOR UPDATE`

/** The account's address, role and ban flag, read inside the erasure transaction. */
export async function readErasureSubject(
  { tx, dialect }: TransactionOn,
  userId: string
): Promise<ErasureSubject | undefined> {
  const rows = (await executeRawOn(
    dialect.kind,
    tx,
    sql`SELECT email, role, banned FROM ${dialect.sql.authTableRef('user')} WHERE id = ${userId}`
  )) as readonly {
    email: string | null
    role: string | null
    banned: boolean | number | null
  }[]
  const row = rows[0]
  if (row === undefined) return undefined
  // SQLite stores the flag as an INTEGER; the raw read does not map it back.
  return {
    email: row.email ?? undefined,
    role: row.role ?? undefined,
    banned: row.banned === true || row.banned === 1,
  }
}
