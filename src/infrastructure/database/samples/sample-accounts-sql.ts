/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The accounts a seed created, as `sovrium seed --remove` judges and removes
 * them. Unlike the erasure of a person's account, which takes the records she
 * wrote, the removal of a sample account leaves every record, comment, file
 * and submission that stays: each is detached from the account first, so the
 * erasure's own statements ({@link eraseAccountRows}) find nothing of it.
 */

import { sql, type SQL } from 'drizzle-orm'
import { servesOrganizations } from '@/domain/models/app/auth/organizations-service'
import { adminRoleNamesFor } from '@/domain/models/app/auth/roles/role-write-validation'
import { SOVRIUM_ORGANIZATION_ID } from '@/infrastructure/auth/better-auth/org-team-seeder'
import { eraseAccountRows } from '../account-purge'
import { resolvePurgeTableAuthorship } from '../account-purge-authorship'
import { lockAdminCandidates, lockErasedAccount } from '../account-purge-rail'
import { listNamesUser, removeFromUserLists } from '../account-purge-user-lists'
import { holdSoleOwnerships } from '../organization-sole-owner'
import { physicalRelationOf } from '../organizations/organization-erasure-records'
import { executeRawOn } from '../sql/dialect-execute'
import { getExistingColumnNames } from '../sql/dialect-introspection'
import { chunksOf, inList, inTurn } from '../sql/statement-slices'
import { sampleNotesRef } from './sample-notes-sql'
import { heldTablesOf, notesOf } from './sample-records-sql'
import type { PurgeTableAuthorship } from '../account-purge-authorship'
import type { TransactionOn } from '../drizzle/layer'
import type { App } from '@/domain/models/app'
import type { NotedAccount } from '@/domain/models/app/tables/sample-removal-service'

/** The columns of one table that may name an account, of those it holds. */
interface NamingTable {
  readonly name: string
  readonly relation: string
  /** `id` is a column of its own: a table keyed by several fields has none, and no sample. */
  readonly keyed: boolean
  /** The columns naming who wrote, changed or removed the record, and one-person `user` fields. */
  readonly people: readonly string[]
  /** Those of {@link people} saying who wrote it. */
  readonly authors: readonly string[]
  /** Those of {@link people} a record may not hold empty. */
  readonly required: readonly string[]
  /** The `user` fields holding several people. */
  readonly lists: readonly string[]
}

/** Every table of the app, with the columns of it that may name an account. */
export const namingTablesOf = (
  { tx, dialect }: TransactionOn,
  app: App
): Promise<readonly NamingTable[]> =>
  inTurn(heldTablesOf(app), async ({ name }) => {
    const { createdByColumns, shedColumns, ...table } = resolvePurgeTableAuthorship(
      app.tables,
      name
    )
    const people = [...new Set([...createdByColumns, ...shedColumns, ...(table.userColumns ?? [])])]
    const lists = table.userListColumns ?? []
    const relation = physicalRelationOf(app, name)
    const held = await getExistingColumnNames(dialect.kind, tx, relation, [
      'id',
      ...people,
      ...lists,
    ])
    const among = (columns: readonly string[]) => columns.filter((column) => held.has(column))
    return {
      ...{ name, relation, keyed: held.has('id') },
      ...{ people: among(people), authors: among(createdByColumns) },
      ...{ required: among(table.requiredUserColumns ?? []), lists: among(lists) },
    }
  })

/** Which samples stay, and so which records a removed account may still be named on. */
export interface StayingSamples {
  readonly organizationId: string | undefined
  /** The ids of the sample records that stay, per table. */
  readonly held: ReadonlyMap<string, readonly string[]>
}

const anyOf = (conditions: readonly Readonly<SQL>[]): Readonly<SQL> =>
  sql`(${sql.join([...conditions], sql` OR `)})`

/** The columns looked in, and the accounts looked for. */
interface Naming {
  readonly people: readonly string[]
  readonly lists: readonly string[]
  readonly accounts: readonly string[]
}

/** How many records that stay name one of `accounts` in one of the columns given. */
export const countStayingNaming = async (
  { tx, dialect }: TransactionOn,
  table: Pick<NamingTable, 'name' | 'relation' | 'keyed'>,
  { people, lists, accounts }: Naming,
  { organizationId, held }: StayingSamples
): Promise<number> => {
  if (accounts.length === 0 || people.length + lists.length === 0) return 0
  const relation = sql.identifier(table.relation)
  const named = anyOf([
    ...people.map((column) => sql`${sql.identifier(column)} IN (${inList(accounts)})`),
    ...lists.flatMap((column) =>
      accounts.map((account) => listNamesUser(dialect, column, account))
    ),
  ])
  const count = async (which: Readonly<SQL>): Promise<number> => {
    const [row] = await executeRawOn(
      dialect.kind,
      tx,
      sql`SELECT COUNT(*) AS records FROM ${relation} WHERE ${named}${which}`
    )
    return Number(row?.['records'] ?? 0)
  }
  if (!table.keyed) return count(sql``)
  const id = sql`CAST(${relation}.id AS TEXT)`
  const own = await count(sql` AND NOT EXISTS (
    SELECT 1 FROM ${sampleNotesRef(dialect)} AS note
    WHERE note.record_id = ${id} AND ${notesOf('note', table.name, organizationId)})`)
  const kept = await inTurn(chunksOf(held.get(table.name) ?? []), (chunk) =>
    count(sql` AND ${id} IN (${inList(chunk)})`)
  )
  return kept.reduce((sum, records) => sum + records, own)
}

/** How many records that stay name one of `accounts`, whatever the column. */
export const countNamed = async (
  on: TransactionOn,
  tables: readonly NamingTable[],
  accounts: readonly string[],
  staying: StayingSamples
): Promise<number> => {
  const counted = await inTurn(tables, (table) =>
    countStayingNaming(on, table, { people: table.people, lists: table.lists, accounts }, staying)
  )
  return counted.reduce((sum, records) => sum + records, 0)
}

/** The accounts belonging to an organisation other than the one the run is about. */
const belongingElsewhere = async (
  { tx, dialect }: TransactionOn,
  app: App,
  organizationId: string | undefined
): Promise<ReadonlySet<string>> => {
  if (organizationId === undefined || !servesOrganizations(app)) return new Set()
  const rows = await executeRawOn(
    dialect.kind,
    tx,
    sql`SELECT DISTINCT user_id FROM ${dialect.sql.authTableRef('member')}
        WHERE organization_id NOT IN (${organizationId}, ${SOVRIUM_ORGANIZATION_ID})`
  )
  return new Set(rows.map((row) => String(row['user_id'])))
}

/** The noted accounts that still exist, whatever organisation they were noted for. */
const readNoted = async ({
  tx,
  dialect,
}: TransactionOn): Promise<
  readonly {
    readonly id: string
    readonly email: string
    readonly notedEmail: string
    readonly organizationId: string | undefined
  }[]
> => {
  // A note holds the address alone until its account's id is known.
  const rows = await executeRawOn(
    dialect.kind,
    tx,
    sql`SELECT person.id AS id, lower(person.email) AS email, note.email AS noted, note.organization_id AS organization
        FROM ${sampleNotesRef(dialect)} AS note
        JOIN ${dialect.sql.authTableRef('user')} AS person
          ON person.id = note.record_id OR lower(person.email) = note.record_id
        WHERE note.kind = 'account'
        ORDER BY lower(person.email)`
  )
  return rows.map((row) => ({
    id: String(row['id']),
    email: String(row['email'] ?? ''),
    notedEmail: String(row['noted'] ?? ''),
    organizationId: typeof row['organization'] === 'string' ? row['organization'] : undefined,
  }))
}

/** The sample accounts of the run, and how many administrators are no sample at all. */
export interface NotedAccounts {
  readonly accounts: readonly NotedAccount[]
  readonly ownAdministrators: number
  /** False in an app without sign-in, where nothing decides whether an account goes. */
  readonly judged: boolean
}

/**
 * Every account a seed created and what decides whether it goes, the
 * administrators and the organisations' people held until the transaction ends.
 */
export const readNotedAccounts = async (
  on: TransactionOn,
  app: App,
  tables: readonly NamingTable[],
  staying: StayingSamples
): Promise<NotedAccounts> => {
  const noted = await readNoted(on)
  if (app.auth === undefined) {
    const accounts = noted.map(({ id, email, notedEmail }) => ({
      ...{ id, email, notedEmail },
      ...{ administers: false, elsewhere: false, soleOwnerOf: [], requiredBy: 0 },
    }))
    return { accounts, ownAdministrators: 0, judged: false }
  }
  if (noted.length === 0) return { accounts: [], ownAdministrators: 0, judged: true }
  const administrators = await lockAdminCandidates(on, adminRoleNamesFor(app))
  const samples = new Set(
    noted.filter(({ email, notedEmail }) => email === notedEmail).map(({ id }) => id)
  )
  const { organizationId } = staying
  const elsewhere = await belongingElsewhere(on, app, organizationId)
  const accounts = await inTurn(
    noted.filter((one) => organizationId === undefined || one.organizationId === organizationId),
    async ({ id, email, notedEmail }) => {
      const required = await inTurn(tables, (table) =>
        countStayingNaming(
          on,
          table,
          { people: table.required, lists: [], accounts: [id] },
          staying
        )
      )
      return {
        ...{ id, email, notedEmail },
        administers: administrators.some((candidate) => candidate.id === id),
        elsewhere: elsewhere.has(id),
        soleOwnerOf: (await holdSoleOwnerships(on, id, app)).map(({ name }) => name),
        requiredBy: required.reduce((sum, records) => sum + records, 0),
      }
    }
  )
  return {
    accounts,
    judged: true,
    ownAdministrators: administrators.filter(({ id }) => !samples.has(id)).length,
  }
}

/** Empty `column` of a system table wherever it names the account. */
const emptyNaming = (
  { tx, dialect }: TransactionOn,
  { table, column }: { readonly table: string; readonly column: string },
  userId: string,
  besides: Readonly<SQL> = sql``
) =>
  executeRawOn(
    dialect.kind,
    tx,
    sql`UPDATE ${dialect.sql.systemTableRef(table)} SET ${sql.identifier(column)} = NULL
        WHERE ${sql.identifier(column)} = ${userId}${besides}`
  )

/** What an erasure deletes with the account that a removal leaves, naming nobody. */
const LEFT_NAMELESS = [
  { table: 'record_comments', column: 'user_id' },
  { table: 'record_comment_attachments', column: 'user_id' },
  { table: 'form_submissions', column: 'submitter_user_id' },
  { table: 'activity_logs', column: 'user_id' },
] as const

/** Take the account's name off every record, comment, file and submission that stays. */
const detachAccount = async (
  on: TransactionOn,
  tables: readonly NamingTable[],
  { id, email }: NotedAccount
): Promise<void> => {
  const { tx, dialect } = on
  await inTurn(tables, async ({ relation, people, lists }) => {
    await inTurn(people, (column) =>
      executeRawOn(
        dialect.kind,
        tx,
        sql`UPDATE ${sql.identifier(relation)} SET ${sql.identifier(column)} = NULL
            WHERE ${sql.identifier(column)} = ${id}`
      )
    )
    await removeFromUserLists(on, relation, lists, id)
  })
  await inTurn(LEFT_NAMELESS, (left) => emptyNaming(on, left, id))
  await executeRawOn(
    dialect.kind,
    tx,
    sql`UPDATE ${dialect.sql.systemTableRef('record_comments')} SET guest_name = NULL, guest_email = NULL
        WHERE lower(guest_email) = ${email}`
  )
  // The files of a conversation with an assistant go with it; every other one stays.
  await emptyNaming(
    on,
    { table: 'file_storage_metadata', column: 'uploaded_by_id' },
    id,
    sql` AND key NOT IN (SELECT storage_key FROM ${dialect.sql.systemTableRef('ai_chat_attachments')} WHERE user_id = ${id})`
  )
}

/** The tables as an account's erasure reads them once nothing in them names it. */
const detachedAuthorship = (app: App): readonly PurgeTableAuthorship[] =>
  heldTablesOf(app).map(({ name }) => ({
    ...resolvePurgeTableAuthorship(app.tables, name),
    createdByColumns: [],
    shedColumns: [],
    userColumns: [],
    requiredUserColumns: [],
    userListColumns: [],
    staysWithOrganization: true,
    kept: undefined,
  }))

/**
 * Remove one sample account for good, on one transaction: its sessions, its
 * sign-in methods and the access given to it go, and nothing it wrote or is
 * named on. Answers the storage keys of the files that went with it.
 */
export const removeSampleAccount = async (
  on: TransactionOn,
  app: App,
  tables: readonly NamingTable[],
  account: NotedAccount
): Promise<readonly string[]> => {
  await lockErasedAccount(on, account.id)
  await detachAccount(on, tables, account)
  const erased = { email: account.email, appId: app.name }
  return eraseAccountRows(on, account.id, erased, detachedAuthorship(app))
}
