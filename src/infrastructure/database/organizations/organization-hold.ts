/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql, type SQL, type SQLWrapper } from 'drizzle-orm'
import { OrganizationErasingError } from '@/domain/errors/organization-erasing-error'
import { inReadWriteTransaction } from '../read-write-sweep'
import { executeRawOn, type RawSqlRunner } from '../sql/dialect-execute'
import type { DatabaseService, Dialect } from '../drizzle/layer'
import type { TenantDialect } from '../table-queries/statement/tenant-relation'

/**
 * The customer organisation a write files in, held for as long as the write
 * lasts, and the mark its erasure leaves before it deletes anything.
 *
 * The mark (`erasing_since`) is on the organisation's own row, the one row that
 * is there from the day it opens to the last step of its erasure. A write takes
 * that row as it opens ({@link organizationStillOpen}, sent by `openWrite`), and
 * the erasure marks it in a transaction of its own ({@link markErasing}). So a
 * write either holds the row first, and the erasure waits for it to end and then
 * deletes what it stored; or it finds the mark, and is undone whole. Once marked,
 * the row is free again: nobody waits for the erasure itself.
 *
 * On PostgreSQL both halves rest on the same row and on two strengths of lock:
 *
 * - A write takes the row `FOR KEY SHARE`, as a foreign key does: two writes,
 *   and a change of the organisation's name, never wait for each other.
 * - A statement that has waited for a row reads that row again, and nothing else:
 *   the rest of it keeps the picture it had when it began. A mark kept anywhere
 *   else would be missed by a write whose statement began just before it.
 * - A plain `UPDATE` of the mark would be missed too: it does not change the
 *   key, so `FOR KEY SHARE` neither waits for it nor reads the row again. The
 *   erasure therefore takes the row `FOR UPDATE` first, and its `UPDATE` keeps
 *   that strength.
 *
 * The marking transaction holds this one row and asks for nothing else, so it
 * can be part of no circle. SQLite has one writer: a read inside the write's
 * transaction is already ordered with the mark.
 *
 * `organization_closures` cannot carry the mark: an open organisation has no row
 * there, and a write admitted while it was open may end after its erasure began.
 */

/** The organisation a caller of this reach files what she writes in, or none. */
export const organizationWrittenIn = ({ reach }: TenantDialect): string | undefined =>
  reach.kind === 'one' ? reach.organizationId : undefined

/** The lock a foreign key takes on PostgreSQL; nothing on SQLite, whose one writer is the hold. */
const keyShare = (dialect: Dialect): SQL =>
  dialect.sql.byEngine({ postgres: sql` FOR KEY SHARE`, sqlite: sql`` })

/**
 * The row of an organisation still taking writes, held until the transaction
 * ends; no row once its erasure has begun, or once it is erased.
 */
export const organizationStillOpen = (
  dialect: Dialect,
  organizationId: string | Readonly<SQL>
): SQL =>
  sql`SELECT id FROM ${dialect.sql.authTableRef('organization')}
       WHERE id = ${organizationId} AND erasing_since IS NULL${keyShare(dialect)}`

/**
 * Whether the erasure of the organisation a row names has begun, for work that
 * stores nothing and only has to stop: nothing is held, and nothing waits.
 */
export const organizationBeingErased = (dialect: Dialect, organizationId: SQLWrapper): SQL =>
  sql`EXISTS (SELECT 1 FROM ${dialect.sql.authTableRef('organization')} AS erasing
       WHERE erasing.id = ${organizationId} AND erasing.erasing_since IS NOT NULL)`

/**
 * Hold the organisation a write files in, for a transaction that holds its
 * people another way; nothing for a write that files in none.
 *
 * @throws {OrganizationErasingError} when the organisation is being erased, or is erased
 */
export const holdOrganization = (
  tx: Readonly<RawSqlRunner>,
  dialect: TenantDialect
): Promise<void> => holdOrganizationNamed(tx, dialect, organizationWrittenIn(dialect))

/** {@link holdOrganization} for a write that files in `organization`, whoever makes it. */
export const holdOrganizationNamed = async (
  tx: Readonly<RawSqlRunner>,
  dialect: Dialect,
  organization: string | undefined
): Promise<void> => {
  if (organization === undefined) return
  const open = await executeRawOn(dialect.kind, tx, organizationStillOpen(dialect, organization))
  if (open.length === 0) throw new OrganizationErasingError()
}

/**
 * Those of `organizations` still taking writes, each held until the transaction
 * ends, for one write serving several of them: it leaves out the rows of the
 * others rather than fail. Taken by id order, so two such writes, and the marks
 * between them, never wait for each other in a circle.
 */
export const openOrganizationsAmong = async (
  tx: Readonly<RawSqlRunner>,
  dialect: Dialect,
  organizations: readonly string[]
): Promise<ReadonlySet<string>> => {
  if (organizations.length === 0) return new Set()
  const ids = sql.join(
    organizations.map((id) => sql`${id}`),
    sql`, `
  )
  const open = await executeRawOn(
    dialect.kind,
    tx,
    sql`SELECT id FROM ${dialect.sql.authTableRef('organization')}
         WHERE id IN (${ids}) AND erasing_since IS NULL
         ORDER BY id${keyShare(dialect)}`
  )
  return new Set(open.map((row) => String(row['id'])))
}

/**
 * Say that the erasure of `organizationId` has begun, once every write already
 * under way in it has ended. It keeps the date of the first time: an erasure
 * that stopped before its end is taken up by the next one, still marked.
 */
export const markErasing = (
  database: DatabaseService,
  organizationId: string,
  at: Date
): Promise<void> =>
  inReadWriteTransaction(database, async (tx) => {
    const { dialect } = database
    if (!dialect.sql.singleWriter) {
      await executeRawOn(
        dialect.kind,
        tx,
        sql`SELECT id FROM ${dialect.sql.authTableRef('organization')}
             WHERE id = ${organizationId} FOR UPDATE`
      )
    }
    await executeRawOn(
      dialect.kind,
      tx,
      sql`UPDATE ${dialect.sql.authTableRef('organization')} SET erasing_since = ${dialect.sql.bindInstantIso(at)}
           WHERE id = ${organizationId} AND erasing_since IS NULL`
    )
  })
