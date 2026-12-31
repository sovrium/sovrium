/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql, type SQL } from 'drizzle-orm'
import { Context, Effect } from 'effect'
import { AccountGoneError } from '@/domain/errors/account-gone-error'
import { DatabaseError } from '@/domain/errors/database-error'
import { ForeignKeyViolationError } from '@/domain/errors/foreign-key-violation-error'
import { OrganizationErasingError } from '@/domain/errors/organization-erasing-error'
import { resolveActorUserId } from '@/domain/models/app/auth/guest-session'
import {
  REFINEMENT_REQUESTER_SETTING,
  stampRefinementRequester,
} from './ai-compute-trigger-payload'
import { organizationStillOpen, organizationWrittenIn } from './organizations/organization-hold'
import { executeRawOn, type RawSqlRunner } from './sql/dialect-execute'
import { withPromiseTransaction } from './transaction'
import type { PortableDb } from './drizzle/db'
import type { Dialect, TransactionOn } from './drizzle/layer'
import type { PortableQueries } from './drizzle/portable-db'
import type { TenantDatabase } from './table-queries/statement/tenant-relation'

/**
 * The account a write is made for, held for as long as the write lasts.
 *
 * An erasure takes the account's row before anything else and removes it last.
 * A write that names the account takes the same row as the FIRST statement of
 * its own transaction ({@link holdAuthor}), so the two never overlap: the
 * erasure waits for the write and removes what it stored, or the write waits
 * for the erasure, finds no account, and is undone whole.
 *
 * On PostgreSQL the row is taken `FOR KEY SHARE`, the lock a foreign key takes
 * on the row it references: two writes of one person never wait for each other,
 * and neither does an edit of her profile. SQLite has one writer, so a read
 * inside the write's transaction is already ordered with an erasure.
 *
 * In an app serving customer organisations, a write also holds the one it files
 * in, in the same statement (`organizations/organization-hold.ts`): it is refused
 * once the erasure of that organisation has begun.
 *
 * One order everywhere, so that no two transactions wait for each other: the
 * account, its grants, the organisation, the records, then their files. An erasure of an
 * account takes them in that order too; an erasure of an organisation holds its
 * row alone, and lets it go before it takes a record.
 */

/** The author every record write names; `undefined` when nobody wrote it. */
export type WriteAuthor = string | undefined

/** Who a write is made for, and the customer organisation it files in, when there is one. */
export interface WriteFor {
  readonly author: WriteAuthor
  readonly organization: string | undefined
}

/**
 * The accounts and organisations the unit in progress already holds. A unit of
 * several writes is one transaction, each write a savepoint of it: what one of
 * them held stays held until the unit ends, so no other asks for it again.
 */
export interface HeldAccounts {
  readonly has: (account: string) => boolean
  readonly hasOrganization: (organization: string) => boolean
  /** Remember what a write whose savepoint was kept held: its hold now lasts as long as the unit. */
  readonly keep: (who: WriteFor) => void
}

/** What {@link HeldAccounts} is outside a unit: every write holds its author itself. */
const NO_UNIT: HeldAccounts = {
  has: () => false,
  hasOrganization: () => false,
  keep: () => undefined,
}

export const HeldAccountsOfUnit = Context.Reference<HeldAccounts>(
  'sovrium/database/HeldAccountsOfUnit',
  { defaultValue: () => NO_UNIT }
)

/** {@link HeldAccounts} for one unit, empty until its first write. */
export const heldAccountsOfOneUnit = (): HeldAccounts => {
  const accounts = new Set<string>()
  const organizations = new Set<string>()
  return {
    has: (account) => accounts.has(account),
    hasOrganization: (organization) => organizations.has(organization),
    keep: ({ author, organization }) => {
      const account = resolveActorUserId(author)
      if (account !== undefined) accounts.add(account)
      if (organization !== undefined) organizations.add(organization)
    },
  }
}

/** The key-share lock on PostgreSQL; nothing on SQLite, whose one writer is the hold. */
const keyShare = (dialect: Dialect) => (dialect.sql.singleWriter ? sql`` : sql` FOR KEY SHARE`)

/** Ids or addresses, bound one by one. */
const boundNames = (names: readonly string[]) =>
  sql.join(
    names.map((name) => sql`${name}`),
    sql`, `
  )

/** The row of `account`, held until the transaction ends; no row once it is gone. */
const accountStillThere = (dialect: Dialect, account: string): SQL =>
  sql`SELECT id FROM ${dialect.sql.authTableRef('user')} WHERE id = ${account}${keyShare(dialect)}`

/** What is left to hold of what a write is for: no person, or one the unit holds, is not. */
const leftToHold = ({ author, organization }: WriteFor, held: HeldAccounts) => {
  const account = resolveActorUserId(author)
  return {
    account: account === undefined || held.has(account) ? undefined : account,
    organization:
      organization === undefined || held.hasOrganization(organization) ? undefined : organization,
  }
}

type LeftToHold = ReturnType<typeof leftToHold>

/** Each of them as a column of one statement: the account first, then the organisation. */
const heldColumns = (dialect: Dialect, { account, organization }: LeftToHold): SQL =>
  sql.join(
    [
      ...(account === undefined ? [] : [sql`(${accountStillThere(dialect, account)}) AS account`]),
      ...(organization === undefined
        ? []
        : [sql`(${organizationStillOpen(dialect, organization)}) AS organization`]),
    ],
    sql`, `
  )

/** Refuse the write when what it asked to hold was not there. */
const confirmHeld = (
  { account, organization }: LeftToHold,
  row: Readonly<Record<string, unknown>> | undefined
): void => {
  if (account !== undefined && (row?.['account'] ?? null) === null) throw new AccountGoneError()
  if (organization !== undefined && (row?.['organization'] ?? null) === null) {
    throw new OrganizationErasingError()
  }
}

/**
 * Confirm that the write's author still has an account, and that no erasure of
 * the organisation it files in has begun; hold both until the transaction ends.
 * One statement, and none when nobody is left to hold: an author that is no
 * person (a visitor, the engine), or what the unit around the write holds.
 *
 * @throws {AccountGoneError} when the account no longer exists
 * @throws {OrganizationErasingError} when the organisation is being erased, or is erased
 */
export const holdAuthor = async (
  { tx, dialect }: { readonly tx: PortableQueries; readonly dialect: Dialect },
  who: WriteFor,
  held: HeldAccounts = NO_UNIT
): Promise<void> => {
  const left = leftToHold(who, held)
  if (left.organization !== undefined) {
    const [row] = await executeRawOn(dialect.kind, tx, sql`SELECT ${heldColumns(dialect, left)}`)
    confirmHeld(left, row)
    return
  }
  if (left.account === undefined) return
  const rows = await executeRawOn(dialect.kind, tx, accountStillThere(dialect, left.account))
  if (rows.length === 0) throw new AccountGoneError()
}

/**
 * What a record write sends first: {@link holdAuthor}, and the name of who asked
 * for it, for the AI-field triggers (`stampRefinementRequester`). On PostgreSQL a
 * write that needs both sends one statement; one that needs either sends that
 * one alone. The setting lasts as long as the transaction, so a write refused
 * for its author leaves none.
 *
 * @throws {AccountGoneError} when the author's account no longer exists
 * @throws {OrganizationErasingError} when the organisation is being erased, or is erased
 */
export const openWrite = async (
  { tx, dialect }: TransactionOn,
  who: WriteFor & { readonly requester: string | undefined },
  held: HeldAccounts = NO_UNIT
): Promise<void> => {
  const left = leftToHold(who, held)
  const holds = left.account !== undefined || left.organization !== undefined
  if (dialect.sql.singleWriter || !holds || (who.requester ?? '') === '') {
    await holdAuthor({ tx, dialect }, who, held)
    await stampRefinementRequester(tx, dialect.kind, who.requester)
    return
  }
  const [opened] = await executeRawOn(
    dialect.kind,
    tx,
    sql`SELECT set_config(${REFINEMENT_REQUESTER_SETTING}, ${who.requester}, true),
               ${heldColumns(dialect, left)}`
  )
  confirmHeld(left, opened)
}

/**
 * {@link holdAuthor} with nothing to hold her for: says whether the account a
 * failed write names was gone, once that write is over.
 */
export const confirmAuthor = (
  { client, dialect }: { readonly client: PortableQueries; readonly dialect: Dialect },
  author: WriteAuthor
): Promise<void> => holdAuthor({ tx: client, dialect }, { author, organization: undefined })

/** {@link holdAuthor} for a transaction whose body is an Effect. */
export const holdingAuthor = (on: TransactionOn, who: WriteFor, held?: HeldAccounts) =>
  Effect.tryPromise({
    try: () => holdAuthor(on, who, held),
    catch: (cause) => new DatabaseError('Failed to hold the author of a write', cause),
  })

/** Where a write goes, and the customer organisation it files in when there is one. */
interface WritingOn {
  readonly client: PortableDb
  readonly dialect: Dialect
  readonly organization?: string | undefined
}

/** `database`, for a write filing a row under its caller's organisation: none, for a caller in none. */
export const filingIn = ({ client, dialect }: TenantDatabase): WritingOn => ({
  client,
  dialect,
  organization: organizationWrittenIn(dialect),
})

/**
 * A write outside the record roads that keeps who made it with no foreign key,
 * or files a row under an organisation ({@link filingIn}): `write` runs in a
 * transaction that holds the author's account and that organisation first, or on
 * `client` as it is with nothing to hold.
 */
export const writeWhileAccountExists = <A, E>(
  { client, dialect, organization }: WritingOn,
  author: WriteAuthor,
  write: (db: PortableQueries) => Promise<A>,
  onFailure: (cause: unknown) => E
): Effect.Effect<A, E> =>
  Effect.flatMap(HeldAccountsOfUnit, (held) => {
    const who = { author, organization }
    const left = leftToHold(who, held)
    return left.account === undefined && left.organization === undefined
      ? Effect.tryPromise({ try: () => write(client), catch: onFailure })
      : withPromiseTransaction(
          client,
          async (tx) => {
            await holdAuthor({ tx, dialect }, who, held)
            return write(tx)
          },
          onFailure
        )
  })

/** {@link writeWhileAccountExists} for a row of the caller's organisation that names nobody. */
export const writeWhileOrganizationOpen = <A, E>(
  database: TenantDatabase,
  write: (db: PortableQueries) => Promise<A>,
  onFailure: (cause: unknown) => E
): Effect.Effect<A, E> => writeWhileAccountExists(filingIn(database), undefined, write, onFailure)

/**
 * Hold the author of a write AND the other person it names (the account a grant
 * is given to), in one statement, by id order so two such writes never wait for
 * each other in a circle.
 *
 * @throws {AccountGoneError} when the author's account no longer exists
 * @throws {ForeignKeyViolationError} on `field`, when the other one does not
 */
export const holdAuthorAnd = async (
  { tx, dialect }: TransactionOn,
  author: WriteAuthor,
  named: { readonly account: string; readonly field: string }
): Promise<void> => {
  const account = resolveActorUserId(author)
  const people = [...(account === undefined ? [] : [account]), named.account]
  const rows = await executeRawOn(
    dialect.kind,
    tx,
    sql`SELECT id FROM ${dialect.sql.authTableRef('user')} WHERE id IN (${boundNames(people)})
         ORDER BY id${keyShare(dialect)}`
  )
  const found = new Set(rows.map((row) => String(row['id'])))
  if (account !== undefined && !found.has(account)) throw new AccountGoneError()
  if (!found.has(named.account)) {
    throw new ForeignKeyViolationError(`${named.field} names no account`, named.field)
  }
}

/**
 * Whether every one of `names`, an account's id or its address, still answers to
 * an account, each held until the transaction ends. For a journal that names a
 * person either way and keeps nothing about one who is gone.
 */
export const holdNamedPeople = async (
  { tx, dialect }: TransactionOn,
  names: readonly string[]
): Promise<boolean> => {
  if (names.length === 0) return true
  const lowered = names.map((name) => name.toLowerCase())
  const rows = await executeRawOn(
    dialect.kind,
    tx,
    sql`SELECT id, email FROM ${dialect.sql.authTableRef('user')}
         WHERE id IN (${boundNames(names)}) OR lower(email) IN (${boundNames(lowered)})
         ORDER BY id${keyShare(dialect)}`
  )
  const found = new Set(
    rows.flatMap((row) => [String(row['id']), String(row['email'] ?? '').toLowerCase()])
  )
  return names.every((name) => found.has(name) || found.has(name.toLowerCase()))
}

/**
 * The address `account` has now, held until the transaction ends; `undefined`
 * when the account is gone. A change of address under way is waited for, and the
 * new one is answered.
 */
export const holdAddressOf = async (
  { tx, dialect }: TransactionOn,
  account: string
): Promise<string | undefined> => {
  const [row] = await executeRawOn(
    dialect.kind,
    tx,
    sql`SELECT email FROM ${dialect.sql.authTableRef('user')} WHERE id = ${account}${keyShare(dialect)}`
  )
  return row === undefined ? undefined : String(row['email'] ?? account)
}

/** The advisory key under which the writes naming an account announce it, on PostgreSQL. */
const namedAccountKey = (account: string) => `sovrium:account-named:${account}`

/**
 * Announce, until this transaction ends, that it names `accounts`, whose rows
 * another transaction has taken: an erasure of one of them waits for this one
 * after its own commit ({@link afterWritesNaming}). It never waits itself, so it
 * may be called with anything held. Answers the accounts announced; one left out
 * belongs to an erasure that has already committed. Read who still has an account
 * in a LATER statement: only then is an erasure either seen or sure to wait.
 *
 * PostgreSQL only: SQLite has one writer, and nobody's row is ever taken.
 */
export const announceNaming = async (
  { tx, dialect }: { readonly tx: Readonly<RawSqlRunner>; readonly dialect: Dialect },
  accounts: readonly string[]
): Promise<readonly string[]> => {
  const rows = await executeRawOn(
    dialect.kind,
    tx,
    sql`SELECT n, pg_try_advisory_xact_lock_shared(hashtextextended(k, 0)) AS announced
          FROM unnest(ARRAY[${boundNames(accounts.map(namedAccountKey))}]::text[]) WITH ORDINALITY AS t(k, n)`
  )
  return accounts.filter((_account, index) =>
    rows.some((row) => Number(row['n']) === index + 1 && row['announced'] === true)
  )
}

/**
 * Once the erasure of `account` has committed: wait for every write that
 * announced it, then run `clean` in the same transaction, which sees what they
 * stored. The wait is its first statement and it holds nothing else, so no write
 * can be waiting for it in turn.
 */
export const afterWritesNaming = <A>(
  { client, dialect }: { readonly client: PortableDb; readonly dialect: Dialect },
  account: string,
  clean: (on: TransactionOn) => Promise<A>
): Effect.Effect<A, DatabaseError> =>
  withPromiseTransaction(
    client,
    async (tx) => {
      await executeRawOn(
        dialect.kind,
        tx,
        sql`SELECT pg_advisory_xact_lock(hashtextextended(${namedAccountKey(account)}, 0))`
      )
      return clean({ tx, dialect })
    },
    (cause) => new DatabaseError('Failed to clear what a late write named', cause)
  )
