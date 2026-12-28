/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The access grants of no organisation, in an app serving several: those given
 * before it declared `auth.organizations`. Once the older records are assigned,
 * each is filed under the organisation of the records it names, so the role it
 * gives counts there alone and goes with it. A grant that has one is never
 * touched, nor is one on a table every organisation shares.
 */

import { sql } from 'drizzle-orm'
import { ORGANIZATION_COLUMN } from '@/domain/models/app/auth/organizations-service'
import { holdNamedPeople } from '../account-hold'
import { executeRawOn } from '../sql/dialect-execute'
import { systemTableExists } from '../sql/dialect-introspection'
import { inList, inTurn } from '../sql/statement-slices'
import { toRecordIdList, userAccessTableSql } from '../sql/user-access-rows'
import { lockGrantsOfOn } from '../user-access-grant-lock'
import { ORGANIZATION_ERASURE_BATCH } from './organization-erasure-coverage'
import { asErasure } from './organization-erasure-rows'
import { holdOrganizationNamed, openOrganizationsAmong } from './organization-hold'
import type { DatabaseService, Dialect, TransactionOn } from '../drizzle/layer'
import type { App } from '@/domain/models/app'

const COLUMN = sql.identifier(ORGANIZATION_COLUMN)

/** A table whose records each belong to one organisation, and where its rows are. */
export interface GrantedRelation {
  /** Every name a grant may hold for it. */
  readonly knownAs: readonly string[]
  readonly relation: string
  /** The column a grant names its records by. */
  readonly key: string
}

/** The column the grants over the table `tableName` name its records by. */
export const grantKeyOf = (app: App, tableName: string): string =>
  app.tables?.find(({ name }) => name === tableName)?.primaryKey?.field || 'id'

/** `ids` as the `record_ids` column of `dialect` holds them. */
const asRecordIds = (dialect: Dialect, ids: readonly string[]) =>
  dialect.sql.byEngine({
    sqlite: () => sql`${JSON.stringify(ids)}`,
    postgres: () => (ids.length === 0 ? sql`'{}'::text[]` : sql`ARRAY[${inList(ids)}]::text[]`),
  })()

/** The records a grant names, by the organisation each belongs to; one that is gone has none. */
const organizationsOfRecords = async (
  { tx, dialect }: TransactionOn,
  { relation, key }: GrantedRelation,
  ids: readonly string[]
): Promise<ReadonlyMap<string, string>> => {
  if (ids.length === 0) return new Map()
  const id = sql.identifier(key)
  const found = await executeRawOn(
    dialect.kind,
    tx,
    sql`SELECT CAST(${id} AS TEXT) AS record_id, ${COLUMN} AS owner FROM ${sql.identifier(relation)}
        WHERE CAST(${id} AS TEXT) IN (${inList(ids)}) AND ${COLUMN} IS NOT NULL`
  )
  return new Map(found.map((row) => [String(row['record_id']), String(row['owner'])]))
}

/** Those of `owners` still taking writes, held: a record of one being erased is as good as gone. */
const stillOpen = async (
  { tx, dialect }: TransactionOn,
  owners: ReadonlyMap<string, string>
): Promise<ReadonlyMap<string, string>> => {
  const open = await openOrganizationsAmong(tx, dialect, [...new Set(owners.values())])
  return new Map([...owners].filter(([, owner]) => open.has(owner)))
}

/** The grant `id`, while it names no organisation. A grant's id is a uuid on PostgreSQL alone. */
const unfiled = (id: string) => sql`CAST(id AS TEXT) = ${id} AND ${COLUMN} IS NULL`

const readUnfiled = async ({ tx, dialect }: TransactionOn, id: string) => {
  const [row] = await executeRawOn(
    dialect.kind,
    tx,
    sql`SELECT user_id, created_by, table_slug, role, record_ids FROM ${userAccessTableSql(dialect)}
        WHERE ${unfiled(id)}`
  )
  return row
}

/** The grant `id` made again in `organizationId`, over `recordIds` of it. */
const copyInto = (
  { tx, dialect }: TransactionOn,
  id: string,
  organizationId: string,
  recordIds: readonly string[]
): Promise<unknown> => {
  const fresh = crypto.randomUUID()
  return executeRawOn(
    dialect.kind,
    tx,
    sql`INSERT INTO ${userAccessTableSql(dialect)}
          (id, user_id, table_slug, record_ids, role, created_at, created_by, ${COLUMN})
        SELECT ${dialect.sql.byEngine({ sqlite: sql`${fresh}`, postgres: sql`CAST(${fresh} AS uuid)` })},
               user_id, table_slug, ${asRecordIds(dialect, recordIds)}, role, created_at, created_by,
               ${organizationId}
        FROM ${userAccessTableSql(dialect)} WHERE ${unfiled(id)}`
  )
}

/**
 * Add `recordIds` to the grant the same person already holds in
 * `organizationId` over the same table under the same role; whether she holds one.
 */
const addToHeld = async (
  { tx, dialect }: TransactionOn,
  grant: Readonly<Record<string, unknown>>,
  organizationId: string,
  recordIds: readonly string[]
): Promise<boolean> => {
  const [held] = await executeRawOn(
    dialect.kind,
    tx,
    sql`SELECT CAST(id AS TEXT) AS id, record_ids FROM ${userAccessTableSql(dialect)}
        WHERE user_id = ${grant['user_id']} AND table_slug = ${grant['table_slug']}
          AND role = ${grant['role']} AND ${COLUMN} = ${organizationId}
        ORDER BY created_at LIMIT 1`
  )
  if (held === undefined) return false
  const together = [...new Set([...toRecordIdList(held['record_ids']), ...recordIds])]
  await executeRawOn(
    dialect.kind,
    tx,
    sql`UPDATE ${userAccessTableSql(dialect)} SET record_ids = ${asRecordIds(dialect, together)}
        WHERE CAST(id AS TEXT) = ${held['id']}`
  )
  return true
}

/**
 * Hold the account that has the grant and the one that gave it, which a copy
 * would name; whether the first still exists. An erasure of either waits for
 * the filing, or has ended and left the grant without her.
 */
const holdPeopleOf = async (
  on: TransactionOn,
  grant: Readonly<Record<string, unknown>>
): Promise<boolean> => {
  if (typeof grant['created_by'] === 'string') await holdNamedPeople(on, [grant['created_by']])
  return holdNamedPeople(on, [String(grant['user_id'])])
}

/**
 * File one grant. Records of several organisations make one grant in each, so
 * its holder keeps what it opened; a record that is gone stays with the first.
 * One she already holds there gains the records instead of having a double, and
 * a grant whose account is gone is copied nowhere.
 */
const fileGrant = async (
  on: TransactionOn,
  table: GrantedRelation,
  id: string,
  organizationId: string
): Promise<void> => {
  const { tx, dialect } = on
  const seen = await readUnfiled(on, id)
  if (seen === undefined) return
  const exists = await holdPeopleOf(on, seen)
  await lockGrantsOfOn(dialect.kind, tx, {
    userId: String(seen['user_id']),
    tableSlug: String(seen['table_slug']),
  })
  // Read again under the lock every change of a grant takes.
  const grant = await readUnfiled(on, id)
  if (grant === undefined) return
  const ids = toRecordIdList(grant['record_ids'])
  const owners = await stillOpen(on, await organizationsOfRecords(on, table, ids))
  const first = ids.map((one) => owners.get(one)).find((owner) => owner !== undefined)
  const home = first ?? organizationId
  if (first === undefined) await holdOrganizationNamed(tx, dialect, home)
  const byOwner = Map.groupBy(ids, (one) => owners.get(one) ?? home)
  const elsewhere = [...byOwner].filter(([owner]) => owner !== home)
  await inTurn(elsewhere, async ([owner, theirs]) => {
    if (await addToHeld(on, grant, owner, theirs)) return
    if (exists) await copyInto(on, id, owner, theirs)
  })
  const hers = byOwner.get(home) ?? []
  const filing = (await addToHeld(on, grant, home, hers))
    ? sql`DELETE FROM ${userAccessTableSql(dialect)} WHERE ${unfiled(id)}`
    : sql`UPDATE ${userAccessTableSql(dialect)} SET ${COLUMN} = ${home}, record_ids = ${asRecordIds(dialect, hers)}
          WHERE ${unfiled(id)}`
  await executeRawOn(dialect.kind, tx, filing)
}

/**
 * File every grant over `tables` that names no organisation: under the one its
 * records belong to, or under `organizationId` when none of them is left.
 */
export const assignGrants = async (
  database: DatabaseService,
  tables: readonly GrantedRelation[],
  organizationId: string
): Promise<void> => {
  const { client, dialect } = database
  if (!(await systemTableExists(dialect.kind, client, 'user_access'))) return
  await inTurn(tables, async (table) => {
    const next = async (): Promise<void> => {
      const batch = await executeRawOn(
        dialect.kind,
        client,
        sql`SELECT id FROM ${userAccessTableSql(dialect)}
            WHERE ${COLUMN} IS NULL AND table_slug IN (${inList(table.knownAs)})
            LIMIT ${ORGANIZATION_ERASURE_BATCH}`
      )
      await inTurn(batch, (row) =>
        asErasure(database, (on) => fileGrant(on, table, String(row['id']), organizationId))
      )
      if (batch.length === ORGANIZATION_ERASURE_BATCH) await next()
    }
    await next()
  })
}
