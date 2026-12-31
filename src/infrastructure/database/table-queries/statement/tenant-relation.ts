/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql, type SQL } from 'drizzle-orm'
import { Effect, type Context, type Layer } from 'effect'
import { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { ORGANIZATION_COLUMN } from '@/domain/models/app/auth/organizations-service'
import { layerOverDatabase, type Database, type Dialect } from '../../drizzle/layer'
import { databaseTableName, tableIdentifier } from './validation'
import type { PortableDb, PortableTx } from '../../drizzle/db'
import type { OrganizationReach } from '@/domain/models/app/auth/organization-reach-service'

/**
 * The one module that turns the name of an app's table into something a
 * statement reads or writes, limited to the organisation the caller reaches.
 *
 * It needs a {@link TenantDialect}, which only {@link layerWithinOrganization}
 * makes, from the `OrganizationBoundary` the request or the run was given. So a
 * query module either takes one, and every table it names is limited, or it
 * cannot name an app's table at all.
 *
 * An app declaring no organisation gets the text it always had, to the byte.
 */

declare const REACHED: unique symbol

/** A dialect that knows whose records the statement may touch. */
export interface TenantDialect extends Dialect {
  readonly reach: OrganizationReach
  /** Made here only: a dialect given by hand is not one. */
  readonly [REACHED]: true
}

/** The client, and a dialect limited to what the caller reaches. */
export interface TenantDatabase {
  readonly client: PortableDb
  readonly dialect: TenantDialect
}

/** An open transaction, limited to what its caller reaches. */
export interface TenantTransactionOn {
  readonly tx: Readonly<PortableTx>
  readonly dialect: TenantDialect
}

/** `dialect`, limited to `reach`. */
export const withinReachOf = (dialect: Dialect, reach: OrganizationReach): TenantDialect =>
  ({ ...dialect, reach }) as TenantDialect

/**
 * A dialect limited to no organisation, for the statements that do not know
 * their caller's yet. Every use of it is one the census of the boundary lists.
 */
export const beyondOrganizations = (dialect: Dialect): TenantDialect =>
  withinReachOf(dialect, NEUTRAL_REACH)

type ReachOnTables = Exclude<OrganizationReach, { readonly kind: 'neutral' }>

/** The reach that limits `tableName`, or `undefined` when nothing does: no key, or a shared table. */
const limitOn = (dialect: TenantDialect, tableName: string): ReachOnTables | undefined =>
  dialect.reach.kind !== 'neutral' && dialect.reach.tables.has(databaseTableName(tableName))
    ? dialect.reach
    : undefined

/** Whether the records of `tableName` each belong to one organisation. */
export const belongsToTenantTable = (dialect: TenantDialect, tableName: string): boolean =>
  limitOn(dialect, tableName) !== undefined

const COLUMN = sql.identifier(ORGANIZATION_COLUMN)

const columnOf = (qualifier: Readonly<SQL> | undefined): Readonly<SQL> =>
  qualifier === undefined ? sql`${COLUMN}` : sql`${qualifier}.${COLUMN}`

/** The rows a read reaches, or `undefined` when it reaches them all. */
const readCondition = (
  reach: ReachOnTables | undefined,
  qualifier?: Readonly<SQL>
): Readonly<SQL> | undefined => {
  if (reach === undefined || reach.kind === 'staff' || reach.kind === 'job') return undefined
  return reach.kind === 'one' ? sql`${columnOf(qualifier)} = ${reach.organizationId}` : sql`1 = 0`
}

/**
 * A table to read from, limited to the caller's organisation: what follows
 * `FROM` or `JOIN`. Named by `alias` when given, by its own name otherwise, so
 * a column qualified by either still resolves.
 */
export const tenantRelation = (
  dialect: TenantDialect,
  tableName: string,
  alias?: Readonly<SQL> | Readonly<ReturnType<typeof sql.identifier>>
): Readonly<SQL> => {
  const table = tableIdentifier(tableName)
  const condition = readCondition(limitOn(dialect, tableName))
  if (condition === undefined)
    return alias === undefined ? sql`${table}` : sql`${table} AS ${alias}`
  return sql`(SELECT * FROM ${table} WHERE ${condition}) AS ${alias ?? table}`
}

/**
 * The same limit as a condition, for a read whose relation is already written
 * (the stored rows behind a view, a window over a joined source): ` AND …`, or
 * nothing.
 */
export const andWithinReach = (
  dialect: TenantDialect,
  tableName: string,
  qualifier?: Readonly<SQL>
): Readonly<SQL> => {
  const condition = readCondition(limitOn(dialect, tableName), qualifier)
  return condition === undefined ? sql`` : sql` AND ${condition}`
}

/**
 * The limit on the ids a link table holds of `tableName`, which names no
 * organisation itself: only those of records the caller reaches. `undefined`
 * when nothing limits them.
 */
export const linkedWithinReach = (
  dialect: TenantDialect,
  tableName: string,
  linkedId: Readonly<SQL>
): Readonly<SQL> | undefined =>
  readCondition(limitOn(dialect, tableName)) === undefined
    ? undefined
    : sql`${linkedId} IN (SELECT id FROM ${tenantRelation(dialect, tableName)})`

/**
 * The limit on an `UPDATE` or a `DELETE`: ` AND …` after its own conditions, or
 * nothing. Staff write nothing, and neither does a job that named no
 * organisation, so both match no row.
 */
export const andWritableWithinReach = (
  dialect: TenantDialect,
  tableName: string
): Readonly<SQL> => {
  const reach = limitOn(dialect, tableName)
  if (reach === undefined) return sql``
  return reach.kind === 'one' ? sql` AND ${COLUMN} = ${reach.organizationId}` : sql` AND 1 = 0`
}

/**
 * {@link tenantRelation} over rows already read from the table by another
 * relation (its stored rows and some of its computed columns), which carries
 * every stored column.
 */
export const tenantRows = (
  dialect: TenantDialect,
  tableName: string,
  rows: Readonly<SQL>
): Readonly<SQL> => {
  const table = tableIdentifier(tableName)
  const condition = readCondition(limitOn(dialect, tableName))
  return condition === undefined
    ? sql`${rows} AS ${table}`
    : sql`(SELECT * FROM ${rows} AS ${table} WHERE ${condition}) AS ${table}`
}

/** The table an `INSERT`, `UPDATE` or `DELETE` names. Its conditions carry {@link andWritableWithinReach}. */
export const tenantTarget = (
  _dialect: TenantDialect,
  tableName: string
): Readonly<ReturnType<typeof sql.identifier>> => tableIdentifier(tableName)

/** A record was about to be created for no organisation: the caller should have been refused before. */
export class UnownedRecordError extends Error {
  override readonly name = 'UnownedRecordError'
}

/**
 * What the engine adds to the columns of a new row: its organisation, or
 * nothing. A caller who writes in no organisation creates nothing, and the
 * attempt fails here rather than filing a record nobody reaches.
 */
export const organizationOfNewRow = (
  dialect: TenantDialect,
  tableName: string
): Readonly<Record<string, string>> => {
  const reach = limitOn(dialect, tableName)
  if (reach === undefined) return {}
  if (reach.kind === 'one') return { [ORGANIZATION_COLUMN]: reach.organizationId }
  // Unreachable by design, a programming error: the write road refuses such a caller first.
  throw new UnownedRecordError(`No organisation to create a record of "${tableName}" in`)
}

/**
 * What an `UPDATE` may write: anything but the organisation of the record,
 * which never changes once it is filed. The write road refuses a caller naming
 * it first; this is the last line.
 */
export const keepingOrganization = (
  dialect: TenantDialect,
  tableName: string,
  columns: readonly string[]
): void => {
  if (limitOn(dialect, tableName) === undefined || !columns.includes(ORGANIZATION_COLUMN)) return
  // Unreachable by design, a programming error: the write road refuses such a write first.
  throw new UnownedRecordError(`A record of "${tableName}" never changes organisation`)
}

/**
 * One read or write of an app's table by a port that keeps other things too:
 * `run` over a dialect limited to what the current caller reaches.
 */
export const withinBoundary = <A, E, R>(
  dialect: Dialect,
  run: (limited: TenantDialect) => Effect.Effect<A, E, R>
): Effect.Effect<A, E, R | OrganizationBoundary> =>
  Effect.flatMap(OrganizationBoundary, (reach) => run(withinReachOf(dialect, reach)))

/** `M` without the boundary in what its answer requires: what a live member is written as. */
export type UnboundedMember<M> = M extends (
  ...args: infer Args
) => Effect.Effect<infer A, infer E, infer R>
  ? (...args: Args) => Effect.Effect<A, E, Exclude<R, OrganizationBoundary>>
  : M

/** One function per member, each handed the client and a dialect limited to its caller. */
type MembersWithinOrganization<S> = {
  readonly [K in keyof S]: (db: PortableDb, dialect: TenantDialect) => UnboundedMember<S[K]>
}

/** {@link MembersWithinOrganization} of a port named by its service. */
export type MembersWithinBoundary<Service> = MembersWithinOrganization<
  Context.Service.Shape<Service>
>

type AnyMember = (...args: readonly unknown[]) => Effect.Effect<unknown, unknown, unknown>

/**
 * The live layer of a port that reads or writes an app's tables: each call
 * reads the boundary its caller was given, and runs over a dialect limited to
 * it. There is no other way to a {@link TenantDialect}.
 */
export const layerWithinOrganization = <I, S extends object>(
  service: Context.Key<I, S>,
  members: MembersWithinOrganization<S>
): Layer.Layer<I, never, Database> =>
  layerOverDatabase(
    service,
    // eslint-disable-next-line sovrium/no-double-assertion -- rebuilding a record of members by key loses which member each key holds; `MembersWithinOrganization<S>` checked each one above
    Object.fromEntries(
      Object.entries(members).map(([key, member]) => [
        key,
        (db: PortableDb, dialect: Dialect) =>
          (...args: readonly unknown[]) =>
            Effect.flatMap(OrganizationBoundary, (reach) =>
              (member as (db: PortableDb, dialect: TenantDialect) => AnyMember)(
                db,
                withinReachOf(dialect, reach)
              )(...args)
            ),
      ])
    ) as unknown as Parameters<typeof layerOverDatabase<I, S>>[1]
  )
