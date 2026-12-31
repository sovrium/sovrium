/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The records of no organisation, in an app serving several: those written
 * before it declared `auth.organizations`. They are counted at start and by
 * the operator, and given to one organisation with what the engine filed under
 * them. A record that has one is never touched.
 */

import { and, inArray, isNull, sql } from 'drizzle-orm'
import { organizationErasurePlan } from '@/domain/models/app/auth/organization-erasure-service'
import { ORGANIZATION_COLUMN } from '@/domain/models/app/auth/organizations-service'
import { announceErasedTableNames } from '../account-purge-generations'
import { fileStorageMetadataTable } from '../drizzle/dialect-schema'
import { executeRawOn } from '../sql/dialect-execute'
import { getExistingColumnNames, systemTableExists } from '../sql/dialect-introspection'
import { chunksOf, inList, inTurn } from '../sql/statement-slices'
import { collectFileReferenceColumns } from '../storage-bucket-backfill'
import {
  ORGANIZATION_ERASURE_BATCH,
  OWNED_ENGINE_TABLES,
  RECORD_ENGINE_TABLES,
} from './organization-erasure-coverage'
import { fileKeysOfCell } from './organization-erasure-files'
import { physicalRelationOf } from './organization-erasure-records'
import { asErasure } from './organization-erasure-rows'
import { holdOrganizationNamed } from './organization-hold'
import { assignGrants, grantKeyOf } from './organization-unassigned-grants'
import type { DatabaseService, TransactionOn } from '../drizzle/layer'
import type { TableRecordCount } from '@/application/ports/repositories/auth/organization-records-repository'
import type { App } from '@/domain/models/app'
import type { ErasedTable } from '@/domain/models/app/auth/organization-erasure-service'

const COLUMN = sql.identifier(ORGANIZATION_COLUMN)

/** The tables whose records each belong to one organisation, and that carry the column naming it. */
const tablesHolding = async (
  { client, dialect }: DatabaseService,
  app: App
): Promise<readonly { readonly table: ErasedTable; readonly relation: string }[]> => {
  const read = await inTurn(organizationErasurePlan(app), async (table) => {
    const relation = physicalRelationOf(app, table.name)
    const columns = await getExistingColumnNames(dialect.kind, client, relation, [
      ORGANIZATION_COLUMN,
    ])
    return columns.has(ORGANIZATION_COLUMN) ? [{ table, relation }] : []
  })
  return read.flat()
}

/** The tables holding records of no organisation, and how many each holds. */
export const countUnassignedRecords = async (
  database: DatabaseService,
  app: App
): Promise<readonly TableRecordCount[]> => {
  const { client, dialect } = database
  const counted = await inTurn(await tablesHolding(database, app), async ({ table, relation }) => {
    const [row] = await executeRawOn(
      dialect.kind,
      client,
      sql`SELECT COUNT(*) AS held FROM ${sql.identifier(relation)} WHERE ${COLUMN} IS NULL`
    )
    return { table: table.name, count: Number(row?.['held'] ?? 0) }
  })
  return counted.filter(({ count }) => count > 0)
}

/**
 * A write giving something to the organisation, which it holds first: refused
 * once its erasure has begun, wherever the assignment had got to.
 */
const asGiving = <A>(
  database: DatabaseService,
  organizationId: string,
  give: (on: TransactionOn) => Promise<A>
): Promise<A> =>
  asErasure(database, async (on) => {
    await holdOrganizationNamed(on.tx, on.dialect, organizationId)
    return give(on)
  })

/** Give the records of `relation` that have none to the organisation, a batch at a time. */
const assignRecords = async (
  database: DatabaseService,
  relation: string,
  organizationId: string,
  before = 0
): Promise<number> => {
  const address = sql.identifier(database.dialect.kind === 'sqlite' ? 'rowid' : 'ctid')
  const given = await asGiving(database, organizationId, ({ tx, dialect }) =>
    executeRawOn(
      dialect.kind,
      tx,
      sql`UPDATE ${sql.identifier(relation)} SET ${COLUMN} = ${organizationId}
          WHERE ${address} IN (
            SELECT ${address} FROM ${sql.identifier(relation)} WHERE ${COLUMN} IS NULL
            LIMIT ${ORGANIZATION_ERASURE_BATCH}
          ) RETURNING 1 AS given`
    )
  )
  const total = before + given.length
  return given.length === ORGANIZATION_ERASURE_BATCH
    ? assignRecords(database, relation, organizationId, total)
    : total
}

/** The engine tables whose rows are about one record and name an organisation beside it. */
const FILED_UNDER_A_RECORD = RECORD_ENGINE_TABLES.filter(({ table }) =>
  OWNED_ENGINE_TABLES.some(
    (owned) =>
      owned.namespace === 'system' && owned.table === table && owned.column === ORGANIZATION_COLUMN
  )
)

/** Give what the engine filed under the organisation's records of `table`, and named none, to it. */
const assignFiled = (
  database: DatabaseService,
  { table, relation }: { readonly table: ErasedTable; readonly relation: string },
  organizationId: string
): Promise<unknown> =>
  inTurn(FILED_UNDER_A_RECORD, async (filed) => {
    const { client, dialect } = database
    if (filed.optional === true && !(await systemTableExists(dialect.kind, client, filed.table))) {
      return
    }
    await asGiving(database, organizationId, ({ tx }) =>
      executeRawOn(
        dialect.kind,
        tx,
        sql`UPDATE ${dialect.sql.systemTableRef(filed.table)} SET ${COLUMN} = ${organizationId}
            WHERE ${COLUMN} IS NULL
              AND ${sql.identifier(filed.tableColumn)} IN (${inList(table.knownAs)})
              AND ${sql.identifier(filed.recordColumn)} IN (
                SELECT CAST(id AS TEXT) FROM ${sql.identifier(relation)}
                WHERE ${COLUMN} = ${organizationId}
              )`
      )
    )
  })

/** The files among `keys` that name no organisation, given to it. */
const assignFileKeys = (
  database: DatabaseService,
  organizationId: string,
  keys: readonly string[]
): Promise<unknown> =>
  inTurn(chunksOf(keys), (chunk) =>
    asGiving(database, organizationId, async ({ tx }) => {
      const files = fileStorageMetadataTable()
      await tx
        .update(files)
        .set({ organizationId })
        .where(and(inArray(files.key, [...chunk]), isNull(files.organizationId)))
    })
  )

/** Whether any stored file names no organisation: without one, no cell is read. */
const hasUnassignedFiles = async ({ client }: DatabaseService): Promise<boolean> => {
  const files = fileStorageMetadataTable()
  const rows = await client
    .select({ key: files.key })
    .from(files)
    .where(isNull(files.organizationId))
    .limit(1)
  return rows.length > 0
}

/** Give the files the organisation's records name, and that name none, to it. */
const assignFiles = async (
  database: DatabaseService,
  app: App,
  held: ReadonlySet<string>,
  organizationId: string
): Promise<void> => {
  if (!(await hasUnassignedFiles(database))) return
  const { client, dialect } = database
  const columns = collectFileReferenceColumns(app).filter(({ table }) => held.has(table))
  await inTurn(columns, async ({ relation, column, bucket }) => {
    const id = sql.identifier('id')
    const next = async (after: unknown): Promise<void> => {
      const rows = await executeRawOn(
        dialect.kind,
        client,
        sql`SELECT ${id} AS id, ${sql.identifier(column)} AS value FROM ${sql.identifier(relation)}
            WHERE ${COLUMN} = ${organizationId} AND ${sql.identifier(column)} IS NOT NULL
              ${after === undefined ? sql`` : sql`AND ${id} > ${after}`}
            ORDER BY ${id} LIMIT ${ORGANIZATION_ERASURE_BATCH}`
      )
      await assignFileKeys(
        database,
        organizationId,
        rows.flatMap((row) => fileKeysOfCell(row['value'], bucket))
      )
      if (rows.length === ORGANIZATION_ERASURE_BATCH) await next(rows[rows.length - 1]?.['id'])
    }
    await next(undefined)
  })
}

/**
 * Give what was filed under the organisation's records, and names none, to it:
 * comments, history and the files they name. It reads what the organisation
 * holds, so running it again finishes a run cut short.
 */
const assignFiledUnder = async (
  database: DatabaseService,
  app: App,
  organizationId: string
): Promise<void> => {
  const { client, dialect } = database
  const numbered = await inTurn(await tablesHolding(database, app), async (one) => {
    const columns = await getExistingColumnNames(dialect.kind, client, one.relation, ['id'])
    return columns.has('id') ? [one] : []
  })
  const tables = numbered.flat()
  await inTurn(tables, (one) => assignFiled(database, one, organizationId))
  const held = new Set(tables.map(({ table }) => table.name))
  await assignFiles(database, app, held, organizationId)
}

/**
 * Give every record of no organisation to `organizationId`, which the caller
 * has checked is open, then what was filed under its records, and the access
 * grants that name no organisation.
 */
export const assignRecordsTo = async (
  database: DatabaseService,
  app: App,
  organizationId: string
): Promise<readonly TableRecordCount[]> => {
  const tables = await tablesHolding(database, app)
  const given = await inTurn(tables, async ({ table, relation }) => ({
    table: table.name,
    count: await assignRecords(database, relation, organizationId),
  }))
  await assignFiledUnder(database, app, organizationId)
  const granted = tables.map(({ table: { name, knownAs }, relation }) => ({
    ...{ knownAs, relation, key: grantKeyOf(app, name) },
  }))
  await assignGrants(database, granted, organizationId)
  const changed = given.filter(({ count }) => count > 0)
  announceErasedTableNames(
    app.name,
    changed.map(({ table }) => table)
  )
  return changed
}
