/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { and, eq, isNull, notInArray, or, sql, type SQL, type SQLWrapper } from 'drizzle-orm'
import { ORGANIZATION_COLUMN } from '@/domain/models/app/auth/organizations-service'
import { belongsToTenantTable, type TenantDialect } from './tenant-relation'
import type { PgColumn } from 'drizzle-orm/pg-core'

/**
 * The limit on the engine's own tables: the rows it keeps for an organisation
 * (a file, a comment, a share, a notification) carry its id, and are read and
 * written within the reach of the caller, as the records are
 * (`tenant-relation.ts`).
 *
 * Every condition is `undefined` in an app serving no organisations, so Drizzle
 * leaves it out and the statement is the one it always was.
 */

/** The organisation of a row about to be written: hers, or none. */
export const organizationOfOwnedRow = ({
  reach,
}: TenantDialect): { readonly organizationId?: string } =>
  reach.kind === 'one' ? { organizationId: reach.organizationId } : {}

/**
 * The column and the value a hand-written insert adds for an organisation, each
 * behind its comma; nothing at all for none, so the statement is unchanged.
 */
export const organizationColumnSql = (
  organizationId: string | undefined
): { readonly column: SQL; readonly value: SQL } =>
  organizationId === undefined
    ? { column: sql.empty(), value: sql.empty() }
    : { column: sql`, organization_id`, value: sql`, ${organizationId}` }

/**
 * The rows the caller reads: those of her organisation; every one for staff and
 * for a job serving them all; none for anybody else.
 */
export const ownedWithinReach = ({ reach }: TenantDialect, column: SQLWrapper): SQL | undefined => {
  if (reach.kind === 'one') return eq(column, reach.organizationId)
  return reach.kind === 'none' ? sql`1 = 0` : undefined
}

/** The rows the caller changes: {@link ownedWithinReach}, and none for staff. */
export const ownedWritableWithinReach = (
  dialect: TenantDialect,
  column: PgColumn
): SQL | undefined =>
  dialect.reach.kind === 'staff' || dialect.reach.kind === 'job'
    ? sql`1 = 0`
    : ownedWithinReach(dialect, column)

/**
 * The rows filed exactly as {@link organizationOfOwnedRow} files the caller's:
 * what one person keeps once per organisation (a calendar address, a draft, a
 * conversation). Hers in another organisation is another row.
 */
export const ownedWhereFiled = ({ reach }: TenantDialect, column: SQLWrapper): SQL | undefined => {
  if (reach.kind === 'neutral') return undefined
  return reach.kind === 'one' ? eq(column, reach.organizationId) : isNull(column)
}

/**
 * The rows a summary of them all is made of: those {@link ownedWhereFiled} for
 * a member and for a visitor, and every one for staff.
 */
export const ownedAsFiled = (dialect: TenantDialect, column: SQLWrapper): SQL | undefined =>
  dialect.reach.kind === 'staff' || dialect.reach.kind === 'job'
    ? undefined
    : ownedWhereFiled(dialect, column)

/**
 * The rows a limit counts (the places of a form, the units of an option): the
 * caller's organisation has the whole of it to itself, as it has its own unique
 * values. What fills a shared table is one stock for them all.
 */
export const ownedTowardsLimit = (
  dialect: TenantDialect,
  tableName: string | undefined,
  column: SQLWrapper
): SQL | undefined =>
  tableName === undefined || belongsToTenantTable(dialect, tableName)
    ? ownedWhereFiled(dialect, column)
    : undefined

/**
 * The rows a private link names: it opens for whoever holds it, but not for
 * somebody working in another organisation, and for nobody but staff once the
 * row's own has closed. She who works in one works in an open one.
 */
export const ownedByLink = (dialect: TenantDialect, column: SQLWrapper): SQL | undefined => {
  const { reach } = dialect
  if (reach.kind === 'one') return or(eq(column, reach.organizationId), isNull(column))
  if (reach.kind !== 'none') return undefined
  const closures = dialect.sql.systemTableRef('organization_closures')
  return sql`NOT EXISTS (SELECT 1 FROM ${closures} AS closing WHERE closing.organization_id = ${column})`
}

/**
 * {@link ownedByLink} for a change made through the link: staff open every
 * organisation's to read, and write in none.
 */
export const ownedByLinkToWrite = (dialect: TenantDialect, column: SQLWrapper): SQL | undefined =>
  dialect.reach.kind === 'staff' || dialect.reach.kind === 'job'
    ? isNull(column)
    : ownedByLink(dialect, column)

/** ` AND …` for a hand-written statement, or nothing at all. */
export const andOwned = (condition: SQL | undefined): SQL =>
  condition === undefined ? sql.empty() : sql` AND ${condition}`

/**
 * {@link ownedWithinReach} for a row kept about a record of `tableName`: a
 * shared table's records are nobody's, so neither is what is kept about them.
 */
export const ownedBesideRecord = (
  dialect: TenantDialect,
  tableName: string,
  column: SQLWrapper
): SQL | undefined =>
  belongsToTenantTable(dialect, tableName) ? ownedWithinReach(dialect, column) : undefined

/** {@link organizationOfOwnedRow} for a row kept about a record of `tableName`. */
export const organizationBesideRecord = (
  dialect: TenantDialect,
  tableName: string
): { readonly organizationId?: string } =>
  belongsToTenantTable(dialect, tableName) ? organizationOfOwnedRow(dialect) : {}

/**
 * {@link ownedBesideRecord} for a list of rows about records of several tables,
 * each naming its own: those of the caller's organisation, and those of the
 * records every organisation shares.
 */
export const ownedAcrossTables = (
  { reach }: TenantDialect,
  columns: { readonly organization: PgColumn; readonly table: PgColumn }
): SQL | undefined => {
  if (reach.kind !== 'one' && reach.kind !== 'none') return undefined
  const shared = and(isNull(columns.organization), notInArray(columns.table, [...reach.tables]))
  return reach.kind === 'one' ? or(eq(columns.organization, reach.organizationId), shared) : shared
}

/**
 * The rows named by something else than their organisation (one person's list,
 * one comment by its id): those of the caller's organisation, and those of none,
 * which are about a person or a shared record and no customer.
 */
export const ownedOrNobodys = ({ reach }: TenantDialect, column: SQLWrapper): SQL | undefined => {
  if (reach.kind === 'one') return or(eq(column, reach.organizationId), isNull(column))
  return reach.kind === 'none' ? isNull(column) : undefined
}

/** {@link ownedOrNobodys} for a change: staff, who read every organisation, write in none. */
export const ownedOrNobodysToWrite = (dialect: TenantDialect, column: PgColumn): SQL | undefined =>
  dialect.reach.kind === 'staff' || dialect.reach.kind === 'job'
    ? isNull(column)
    : ownedOrNobodys(dialect, column)

/**
 * The organisation of each row a hand-written read answers, behind its comma,
 * in an app that serves several; nothing at all otherwise.
 */
export const organizationColumnOf = ({ reach }: TenantDialect, alias?: string): SQL => {
  if (reach.kind === 'neutral') return sql.empty()
  const column = sql.identifier(ORGANIZATION_COLUMN)
  return alias === undefined ? sql`, ${column}` : sql`, ${sql.identifier(alias)}.${column}`
}

/** What a row read with {@link organizationColumnOf} says it belongs to. */
export const organizationReadIn = (
  row: Readonly<Record<string, unknown>>
): { readonly organizationId?: string } => {
  const id = row[ORGANIZATION_COLUMN]
  return typeof id === 'string' ? { organizationId: id } : {}
}
