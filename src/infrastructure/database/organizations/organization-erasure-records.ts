/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The records of one organisation, deleted for good from the app's own tables,
 * with their links and what the engine filed under them. A table the law keeps
 * loses its links to what goes, and what the engine filed, and keeps its
 * records.
 */

import { sql, type SQL } from 'drizzle-orm'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import {
  organizationErasurePlan,
  storedLinksBetween,
} from '@/domain/models/app/auth/organization-erasure-service'
import { ORGANIZATION_COLUMN } from '@/domain/models/app/auth/organizations-service'
import { removeOwedObjects } from '../account-purge-bytes'
import { shouldUseView } from '../lookup/lookup-field-kinds'
import { getBaseTableName } from '../lookup/lookup-view-generators'
import { forgetRecordComments } from '../record-comments-memory-sql'
import { executeRawOn } from '../sql/dialect-execute'
import { getExistingColumnNames } from '../sql/dialect-introspection'
import { isManyToManyRelationship } from '../sql/sql-field-predicates'
import { generateJunctionTableName, junctionKeyColumns } from '../sql/sql-junction-tables'
import { inTurn } from '../sql/statement-slices'
import { ORGANIZATION_ERASURE_BATCH } from './organization-erasure-coverage'
import { asErasure, forgetRecordsOf } from './organization-erasure-rows'
import type { DatabaseService, TransactionOn } from '../drizzle/layer'
import type { App } from '@/domain/models/app'
import type {
  ErasedTable,
  RequiredLinkHeld,
  StoredLink,
} from '@/domain/models/app/auth/organization-erasure-service'

/** The relation holding a table's rows: its base table when the table is served through a view. */
export const physicalRelationOf = (app: App, tableName: string): string => {
  const table = (app.tables ?? []).find(({ name }) => name === tableName)
  const relation = sanitizeTableName(tableName)
  return table !== undefined && shouldUseView(table) ? getBaseTableName(relation) : relation
}

/** Every link table a record of `tableName` may stand in, and the column naming it. */
const linkTablesOf = (
  app: App,
  tableName: string
): readonly { readonly relation: string; readonly column: string }[] =>
  (app.tables ?? []).flatMap((source) =>
    source.fields.filter(isManyToManyRelationship).flatMap((field) => {
      const relation = generateJunctionTableName(source, field)
      const [from, to] = junctionKeyColumns(source.name, field.relatedTable)
      return [
        ...(source.name === tableName ? [{ relation, column: from }] : []),
        ...(field.relatedTable === tableName ? [{ relation, column: to }] : []),
      ]
    })
  )

const boundList = (values: readonly unknown[]): Readonly<SQL> =>
  sql.join(
    values.map((value) => sql`${value}`),
    sql`, `
  )

/**
 * Delete the records `ids` of `table` on one transaction, their links and what
 * the engine filed under them first.
 */
export const deleteRecordsById = async (
  { tx, dialect }: TransactionOn,
  app: App,
  table: ErasedTable,
  { ids, owners }: { readonly ids: readonly unknown[]; readonly owners: readonly string[] }
): Promise<void> => {
  if (ids.length === 0) return
  await inTurn(linkTablesOf(app, table.name), ({ relation, column }) =>
    executeRawOn(
      dialect.kind,
      tx,
      sql`DELETE FROM ${sql.identifier(relation)} WHERE ${sql.identifier(column)} IN (${boundList(ids)})`
    )
  )
  await forgetRecordsOf({ tx, dialect }, table, { ids: ids.map(String), owners }, app)
  await executeRawOn(
    dialect.kind,
    tx,
    sql`DELETE FROM ${sql.identifier(physicalRelationOf(app, table.name))}
        WHERE ${sql.identifier('id')} IN (${boundList(ids)})`
  )
}

/** What one table's erasure works on. */
interface Erasing {
  readonly database: DatabaseService
  readonly app: App
  readonly organizationId: string
  readonly table: ErasedTable
  /**
   * The files on the comments go with each batch. An erasure leaves it out: it
   * deletes every file of the organisation once its records are gone.
   */
  readonly withCommentFiles?: true
}

const ofOrganization = (organizationId: string): Readonly<SQL> =>
  sql`${sql.identifier(ORGANIZATION_COLUMN)} = ${organizationId}`

/** Empty one link of every record of the organisation, a batch at a time. */
const emptyLink = async (erasing: Erasing, column: string): Promise<void> => {
  const { database, app, organizationId, table } = erasing
  const relation = sql.identifier(physicalRelationOf(app, table.name))
  const address = sql.identifier(database.dialect.kind === 'sqlite' ? 'rowid' : 'ctid')
  const emptied = await asErasure(database, ({ tx, dialect }) =>
    executeRawOn(
      dialect.kind,
      tx,
      sql`UPDATE ${relation} SET ${sql.identifier(column)} = NULL WHERE ${address} IN (
            SELECT ${address} FROM ${relation}
            WHERE ${ofOrganization(organizationId)} AND ${sql.identifier(column)} IS NOT NULL
            LIMIT ${ORGANIZATION_ERASURE_BATCH}
          ) RETURNING 1 AS emptied`
    )
  )
  if (emptied.length === ORGANIZATION_ERASURE_BATCH) await emptyLink(erasing, column)
}

/** Whether the database holds the columns of both ends: a table the config has just gained holds no link. */
const isStored = async (
  { client, dialect }: DatabaseService,
  app: App,
  { from, to, columns }: StoredLink
): Promise<boolean> => {
  const holds = async (tableName: string, names: readonly string[]): Promise<boolean> => {
    const asked = [ORGANIZATION_COLUMN, ...names]
    const relation = physicalRelationOf(app, tableName)
    const found = await getExistingColumnNames(dialect.kind, client, relation, asked)
    return asked.every((name) => found.has(name))
  }
  return (
    (await holds(
      from,
      columns.map(({ held }) => held)
    )) &&
    (await holds(
      to,
      columns.map(({ names }) => names)
    ))
  )
}

/** The links the database holds, of those the config declares between customer tables. */
const storedLinksIn = async (
  database: DatabaseService,
  app: App
): Promise<readonly StoredLink[]> => {
  const links = storedLinksBetween(app)
  const stored = await Promise.all(links.map((link) => isStored(database, app, link)))
  return links.filter((_link, index) => stored[index])
}

/** `FROM … AS held WHERE …`: the records of other organisations `link` joins to one of this one. */
const heldByOthers = (
  app: App,
  organizationId: string,
  { from, to, columns }: StoredLink
): Readonly<SQL> => {
  const owner = sql.identifier(ORGANIZATION_COLUMN)
  const matched = sql.join(
    columns.map(
      ({ held, names }) => sql`target.${sql.identifier(names)} = held.${sql.identifier(held)}`
    ),
    sql` AND `
  )
  return sql`FROM ${sql.identifier(physicalRelationOf(app, from))} AS held
    WHERE (held.${owner} IS NULL OR held.${owner} <> ${organizationId})
      AND EXISTS (SELECT 1 FROM ${sql.identifier(physicalRelationOf(app, to))} AS target
        WHERE target.${owner} = ${organizationId} AND ${matched})`
}

/** Which links between customer tables to count, and into the records of which organisation. */
interface CountedLinks {
  readonly organizationId: string
  readonly among: (link: StoredLink) => boolean
}

/** The records of other organisations holding one of the links `among` keeps, per link that has any. */
const linksHeldByOthers = async (
  database: DatabaseService,
  app: App,
  { organizationId, among }: CountedLinks
): Promise<readonly RequiredLinkHeld[]> => {
  const { client, dialect } = database
  const counted = await Promise.all(
    (await storedLinksIn(database, app)).filter(among).map(async (link) => {
      const [row] = await executeRawOn(
        dialect.kind,
        client,
        sql`SELECT COUNT(*) AS records ${heldByOthers(app, organizationId, link)}`
      )
      return {
        table: link.from,
        fields: link.columns.map(({ held }) => held),
        records: Number(row?.['records'] ?? 0),
      }
    })
  )
  return counted.filter(({ records }) => records > 0)
}

/** The records of other organisations that must link to one of this one, per link: they stop its erasure. */
export const requiredLinksTo = (
  database: DatabaseService,
  app: App,
  organizationId: string
): Promise<readonly RequiredLinkHeld[]> =>
  linksHeldByOthers(database, app, {
    organizationId,
    among: ({ emptied }) => emptied.length === 0,
  })

/** The records of other organisations linked to one of this one in `tables`, required or not. */
export const linksIntoTables = (
  database: DatabaseService,
  app: App,
  {
    organizationId,
    tables,
  }: { readonly organizationId: string; readonly tables: readonly string[] }
): Promise<readonly RequiredLinkHeld[]> =>
  linksHeldByOthers(database, app, {
    organizationId,
    among: ({ to }) => tables.includes(to),
  })

/** Empty one link of the records of other organisations, a batch at a time. */
const letGoOf = async (
  database: DatabaseService,
  app: App,
  organizationId: string,
  link: StoredLink
): Promise<void> => {
  const address = sql.identifier(database.dialect.kind === 'sqlite' ? 'rowid' : 'ctid')
  const emptied = await asErasure(database, ({ tx, dialect }) =>
    executeRawOn(
      dialect.kind,
      tx,
      sql`UPDATE ${sql.identifier(physicalRelationOf(app, link.from))}
          SET ${sql.join(
            link.emptied.map((column) => sql`${sql.identifier(column)} = NULL`),
            sql`, `
          )}
          WHERE ${address} IN (
            SELECT held.${address} ${heldByOthers(app, organizationId, link)}
            LIMIT ${ORGANIZATION_ERASURE_BATCH}
          ) RETURNING 1 AS emptied`
    )
  )
  if (emptied.length === ORGANIZATION_ERASURE_BATCH) {
    await letGoOf(database, app, organizationId, link)
  }
}

/**
 * Empty every link the records of other organisations hold to those of this
 * one, whatever the link says should happen when its target is deleted: they
 * stay, linked to nothing.
 */
export const emptyLinksTo = async (
  database: DatabaseService,
  app: App,
  organizationId: string
): Promise<void> => {
  const links = (await storedLinksIn(database, app)).filter(({ emptied }) => emptied.length > 0)
  await inTurn(links, (link) => letGoOf(database, app, organizationId, link))
}

/** Delete the records of a table whose key is made of several fields: it has no `id` to file anything under. */
const deleteUnnumbered = async (erasing: Erasing): Promise<void> => {
  const { database, app, organizationId, table } = erasing
  const relation = sql.identifier(physicalRelationOf(app, table.name))
  const address = sql.identifier(database.dialect.kind === 'sqlite' ? 'rowid' : 'ctid')
  const gone = await asErasure(database, ({ tx, dialect }) =>
    executeRawOn(
      dialect.kind,
      tx,
      sql`DELETE FROM ${relation} WHERE ${address} IN (
            SELECT ${address} FROM ${relation} WHERE ${ofOrganization(organizationId)}
            LIMIT ${ORGANIZATION_ERASURE_BATCH}
          ) RETURNING 1 AS gone`
    )
  )
  if (gone.length === ORGANIZATION_ERASURE_BATCH) await deleteUnnumbered(erasing)
}

/**
 * Take the organisation's records after `afterId`, a batch and a transaction at
 * a time; the bytes of the comment files a batch let go of, once it committed.
 */
const eachBatch = async (
  erasing: Erasing,
  take: (on: TransactionOn, ids: readonly unknown[]) => Promise<void>,
  afterId?: unknown
): Promise<void> => {
  const { database, app, organizationId, table } = erasing
  const id = sql.identifier('id')
  const { ids, files } = await asErasure(database, async ({ tx, dialect }) => {
    const rows = await executeRawOn(
      dialect.kind,
      tx,
      sql`SELECT ${id} AS id FROM ${sql.identifier(physicalRelationOf(app, table.name))}
          WHERE ${ofOrganization(organizationId)}
            ${afterId === undefined ? sql`` : sql`AND ${id} > ${afterId}`}
          ORDER BY ${id} LIMIT ${ORGANIZATION_ERASURE_BATCH}`
    )
    const batch = rows.map((row) => row['id'])
    if (batch.length === 0) return { ids: batch, files: [] }
    // Before the comments go with their records: nothing names their files after.
    const released =
      erasing.withCommentFiles === true
        ? await forgetRecordComments(
            { tx, dialect },
            { tables: app.tables, tableName: table.name },
            batch
          )
        : []
    await take({ tx, dialect }, batch)
    return { ids: batch, files: released }
  })
  await removeOwedObjects(database, files, '[comments]', { of: organizationId })
  if (ids.length === ORGANIZATION_ERASURE_BATCH) {
    await eachBatch(erasing, take, ids[ids.length - 1])
  }
}

const eraseTable = async (erasing: Erasing): Promise<void> => {
  const { database, app, table } = erasing
  const owners = [erasing.organizationId]
  const relation = physicalRelationOf(app, table.name)
  const columns = await getExistingColumnNames(database.dialect.kind, database.client, relation, [
    'id',
    ORGANIZATION_COLUMN,
  ])
  // A table the config has just gained and no migration has made yet holds nothing.
  if (!columns.has(ORGANIZATION_COLUMN)) return
  if (table.keep !== undefined) {
    if (!columns.has('id')) return
    await eachBatch(erasing, (on, ids) =>
      forgetRecordsOf(on, table, { ids: ids.map(String), owners }, app)
    )
    return
  }
  await (columns.has('id')
    ? eachBatch(erasing, (on, ids) => deleteRecordsById(on, app, table, { ids, owners }))
    : deleteUnnumbered(erasing))
}

/**
 * Delete every record of the organisation, one table after the other, each
 * before the ones it links to; the links nothing else opens are emptied first.
 * Answers the tables reached.
 */
export const eraseRecordsOf = async (
  database: DatabaseService,
  app: App,
  organizationId: string
): Promise<readonly string[]> => {
  const plan = organizationErasurePlan(app)
  await inTurn(plan, (table) =>
    inTurn(table.emptied, (column) => emptyLink({ database, app, organizationId, table }, column))
  )
  await inTurn(plan, (table) => eraseTable({ database, app, organizationId, table }))
  return plan.map(({ name }) => name)
}

/**
 * Delete the records one organisation holds in one table, for a seed run
 * replacing them: its links are emptied first, the files on their comments go
 * with them, and what the law keeps is not asked, since the operator is
 * emptying the table herself.
 */
export const deleteTableRecordsOf = async (
  database: DatabaseService,
  app: App,
  { organizationId, tableName }: { readonly organizationId: string; readonly tableName: string }
): Promise<void> => {
  const planned = organizationErasurePlan(app).find(({ name }) => name === tableName)
  if (planned === undefined) return
  const { keep: _keep, ...table } = planned
  await inTurn(table.emptied, (column) =>
    emptyLink({ database, app, organizationId, table }, column)
  )
  await eraseTable({ database, app, organizationId, table, withCommentFiles: true })
}
