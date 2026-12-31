/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { and, eq, lt, sql, type SQL } from 'drizzle-orm'
import { Effect } from 'effect'
import {
  BookingDatabaseError,
  BookingRepository,
  type BookingColumns,
  type BookingLink,
} from '@/application/ports/repositories/forms/booking-repository'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
import { bookingLinks as bookingLinksPg } from '@/infrastructure/database/drizzle/schema/booking-links'
import { bookingLinks as bookingLinksSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/booking-links'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'
import { executeRawTypedOn } from '@/infrastructure/database/sql/dialect-execute'
import { dialectSqlStrategyFor } from '@/infrastructure/database/sql/dialect-sql-strategy'
import {
  andWithinReach,
  layerWithinOrganization,
  tenantRelation,
  type TenantDialect,
} from '@/infrastructure/database/table-queries/statement/tenant-relation'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'

/**
 * Drizzle implementation of the bookings port: the app table's rows read with
 * bound values and validated identifiers, the links through the dialect's
 * `system.booking_links` (`system_booking_links` on SQLite).
 */
const bookingLinks = resolveDialectSchema(bookingLinksPg, bookingLinksSqlite)

const wrap = makeDbWrap((cause) => new BookingDatabaseError({ cause }))

/** A stored instant in epoch milliseconds (a driver hands back a `Date`, a string or a number). */
const millisOf = (value: unknown): number =>
  value instanceof Date
    ? value.getTime()
    : new Date(typeof value === 'number' ? value : String(value)).getTime()

/** An instant bound as a value: a `timestamptz` on PostgreSQL, the stored ISO text on SQLite. */
const instant = (dialect: DatabaseDialect, ms: number): SQL => {
  const iso = new Date(ms).toISOString()
  return dialectSqlStrategyFor(dialect).byEngine({
    postgres: sql`${iso}::timestamptz`,
    sqlite: sql`${iso}`,
  })
}

/** The text of a stored value, or none. */
const textOf = (value: unknown): string | undefined =>
  value === null || value === undefined ? undefined : String(value)

/** A stored integer, or none. */
const integerOf = (value: unknown): number | undefined =>
  value === null || value === undefined || value === '' ? undefined : Number(value)

/**
 * The live rows holding a place over `[from, to)`, as SQL: every row whose
 * seat is set, whatever its status, which is the set the unique index over
 * the start and the seat constrains. A slot is offered only when a booking of
 * it can succeed.
 */
export const occupiedSql = (
  dialect: TenantDialect,
  columns: BookingColumns,
  window: { readonly from: number; readonly to: number }
): SQL => {
  const start = sql.identifier(columns.start)
  const end = sql.identifier(columns.end)
  return sql`SELECT id, ${start} AS starts, ${end} AS ends FROM ${tenantRelation(dialect, columns.table)}
    WHERE deleted_at IS NULL AND ${sql.identifier(columns.seat)} IS NOT NULL
      AND ${start} < ${instant(dialect.kind, window.to)} AND ${end} > ${instant(dialect.kind, window.from)}`
}

/** A record id in its column's own type: a whole number for a numeric id, else the text. */
export const recordIdValue = (recordId: string): number | string =>
  /^\d{1,15}$/.test(recordId) ? Number(recordId) : recordId

/**
 * One live booking row with the answer its mails go to, as SQL. The id is
 * bound in its column's own type, so the lookup uses the primary key's index.
 */
export const bookingSql = (
  dialect: TenantDialect,
  columns: BookingColumns & { readonly email: string },
  recordId: string,
  lock: SQL
): SQL => {
  const zone = columns.timezone === undefined ? sql`NULL` : sql.identifier(columns.timezone)
  return sql`SELECT id, ${sql.identifier(columns.start)} AS starts, ${sql.identifier(columns.end)} AS ends,
      ${sql.identifier(columns.status)} AS status, ${sql.identifier(columns.seat)} AS seat,
      ${zone} AS zone, ${sql.identifier(columns.email)} AS email
    FROM ${sql.identifier(columns.table)}
    WHERE deleted_at IS NULL AND id = ${recordIdValue(recordId)}${andWithinReach(dialect, columns.table)}${lock}`
}

interface LinkRow {
  readonly digest: string
  readonly formName: string
  readonly question: string
  readonly tableName: string
  readonly recordId: string
  readonly language: string | null
  readonly moves: number
  readonly startsAt: unknown
}

const linkOf = (row: LinkRow): BookingLink => ({
  digest: row.digest,
  formName: row.formName,
  question: row.question,
  tableName: row.tableName,
  recordId: row.recordId,
  language: row.language ?? undefined,
  moves: Number(row.moves),
  startsAt: new Date(millisOf(row.startsAt)),
})

export const BookingRepositoryLive = layerWithinOrganization(BookingRepository, {
  occupiedBetween: (db, dialect) => (columns, window) =>
    wrap(() =>
      executeRawTypedOn<{ id: unknown; starts: unknown; ends: unknown }>(
        dialect.kind,
        db,
        occupiedSql(dialect, columns, window)
      )
    ).pipe(
      Effect.map((rows) =>
        rows.map((row) => ({
          id: String(row.id),
          start: millisOf(row.starts),
          end: millisOf(row.ends),
        }))
      )
    ),
  readBooking: (db, dialect) => (columns, recordId, options) =>
    wrap(() =>
      executeRawTypedOn<Record<string, unknown>>(
        dialect.kind,
        db,
        // SQLite has one writer at a time: a transaction's read already holds the row.
        bookingSql(
          dialect,
          columns,
          recordId,
          options?.lock === true && !dialect.sql.singleWriter ? sql` FOR UPDATE` : sql``
        )
      )
    ).pipe(
      Effect.map(([row]) =>
        row === undefined
          ? undefined
          : {
              id: String(row['id']),
              start: millisOf(row['starts']),
              end: millisOf(row['ends']),
              status: textOf(row['status']),
              seat: integerOf(row['seat']),
              timezone: textOf(row['zone']),
              email: textOf(row['email']),
            }
      )
    ),
  saveLink: (db) => (link) =>
    wrap(() =>
      db.insert(bookingLinks).values({
        digest: link.digest,
        formName: link.formName,
        question: link.question,
        tableName: link.tableName,
        recordId: link.recordId,
        language: link.language ?? null,
        moves: link.moves,
        startsAt: link.startsAt,
      })
    ).pipe(Effect.asVoid),
  findLink: (db) => (digest) =>
    wrap(() => db.select().from(bookingLinks).where(eq(bookingLinks.digest, digest)).limit(1)).pipe(
      Effect.map((rows) => {
        const [row] = rows as readonly LinkRow[]
        return row === undefined ? undefined : linkOf(row)
      })
    ),
  spendLink: (db) => (digest) =>
    wrap(() => db.delete(bookingLinks).where(eq(bookingLinks.digest, digest)).returning()).pipe(
      Effect.map((rows) => {
        const [row] = rows as readonly LinkRow[]
        return row === undefined ? undefined : linkOf(row)
      })
    ),
  deleteLinksOfRecord: (db) => (tableName, recordId) =>
    wrap(() =>
      db
        .delete(bookingLinks)
        .where(and(eq(bookingLinks.tableName, tableName), eq(bookingLinks.recordId, recordId)))
    ).pipe(Effect.asVoid),
  sweepStartedLinks: (db) => (before) =>
    wrap(() =>
      db
        .delete(bookingLinks)
        .where(lt(bookingLinks.startsAt, before))
        .returning({ digest: bookingLinks.digest })
    ).pipe(Effect.map((rows) => (rows as readonly unknown[]).length)),
})
