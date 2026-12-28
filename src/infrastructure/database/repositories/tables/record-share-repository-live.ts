/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { and, desc, eq, inArray, notInArray, or, sql, type SQL } from 'drizzle-orm'
import { Effect } from 'effect'
import {
  RecordShareDatabaseError,
  RecordShareRepository,
  type ShareHolder,
  type ShareRecipientKey,
  type ShareStoreOutcome,
  type StoredRecordShare,
} from '@/application/ports/repositories/tables/record-share-repository'
import { isShareLevel } from '@/domain/models/app/tables/record-share-service'
import { writeWhileOrganizationOpen } from '@/infrastructure/database/account-hold'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
import { recordShares as recordSharesPg } from '@/infrastructure/database/drizzle/schema/record-shares'
import { recordShares as recordSharesSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/record-shares'
import { holdOrganization } from '@/infrastructure/database/organizations/organization-hold'
import { inReadWriteTransaction } from '@/infrastructure/database/read-write-sweep'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import {
  organizationBesideRecord,
  organizationColumnSql,
  ownedOrNobodys,
  ownedOrNobodysToWrite,
} from '@/infrastructure/database/table-queries/statement/owned-rows'
import {
  layerWithinOrganization,
  type MembersWithinBoundary,
  type TenantDatabase,
  type TenantDialect,
} from '@/infrastructure/database/table-queries/statement/tenant-relation'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/**
 * Drizzle implementation of the record-share port, resolved once per dialect
 * (`system.record_shares` on PostgreSQL, the flat `system_record_shares` on SQLite).
 */
const recordShares = resolveDialectSchema(recordSharesPg, recordSharesSqlite)

const failed = (cause: unknown) => new RecordShareDatabaseError({ cause })

const wrap = makeDbWrap(failed)

const asDate = (value: unknown): Date =>
  value instanceof Date ? value : new Date(typeof value === 'number' ? value : String(value))

/** One stored row as the port answers it; a row with an unknown level is no share. */
const toShare = (row: Readonly<Record<string, unknown>>): readonly StoredRecordShare[] => {
  const { level } = row
  if (!isShareLevel(level)) return []
  return [
    {
      id: String(row['id']),
      tableName: String(row['tableName']),
      recordId: String(row['recordId']),
      recipientUserId: row['recipientUserId'] == null ? null : String(row['recipientUserId']),
      recipientGroup: row['recipientGroup'] == null ? null : String(row['recipientGroup']),
      level,
      sharedBy: String(row['sharedBy']),
      createdAt: asDate(row['createdAt']),
      updatedAt: asDate(row['updatedAt']),
      expiresAt: row['expiresAt'] == null ? null : asDate(row['expiresAt']),
    },
  ]
}

const toShares = (rows: unknown): readonly StoredRecordShare[] =>
  (rows as readonly Readonly<Record<string, unknown>>[]).flatMap(toShare)

/** Every share matching `where`, newest first, whatever its organisation. */
const select = (db: PortableDb, where: SQL | undefined) =>
  wrap(() =>
    db
      .select()
      .from(recordShares)
      .where(where)
      .orderBy(desc(recordShares.createdAt), desc(recordShares.id))
  ).pipe(Effect.map(toShares))

/** The shares of one record. */
const ofRecord = (tableName: string, recordId: string) =>
  and(eq(recordShares.tableName, tableName), eq(recordShares.recordId, recordId))

/** The shares the caller reaches: her organisation's, and those of records all share. */
const reached = (dialect: TenantDialect) => ownedOrNobodys(dialect, recordShares.organizationId)

/** The shares naming the holder, as a person or through one of her groups. */
const naming = (holder: ShareHolder) =>
  holder.groups.length === 0
    ? eq(recordShares.recipientUserId, holder.userId)
    : or(
        eq(recordShares.recipientUserId, holder.userId),
        inArray(recordShares.recipientGroup, [...holder.groups])
      )

const toRecipient = (recipient: ShareRecipientKey) =>
  recipient.kind === 'user'
    ? eq(recordShares.recipientUserId, recipient.userId)
    : eq(recordShares.recipientGroup, recipient.group)

type StoreInput = Parameters<RecordShareRepository['Service']['storeWithinBound']>[0]

const sameRecipient = (share: StoredRecordShare, row: StoredRecordShare): boolean =>
  row.recipientUserId === null
    ? share.recipientGroup === row.recipientGroup
    : share.recipientUserId === row.recipientUserId

/** One attempt at storing a share, the record's shares locked for the transaction. */
const storeOnce = (database: TenantDatabase, input: StoreInput): Promise<ShareStoreOutcome> =>
  inReadWriteTransaction(database, async (tx) => {
    const { row, bound, now, mayChange } = input
    await holdOrganization(tx, database.dialect)
    if (!database.dialect.sql.singleWriter) {
      // Two shares of one record never count and insert at once: a transaction
      // lock keyed by the record (its table may be a view, which no row lock reaches).
      await executeRawOn(
        database.dialect.kind,
        tx,
        sql`SELECT pg_advisory_xact_lock(hashtext(${`record_shares:${row.tableName}:${row.recordId}`}))`
      )
    }
    const shares = toShares(
      await tx
        .select()
        .from(recordShares)
        .where(and(ofRecord(row.tableName, row.recordId), reached(database.dialect)))
    )
    const existing = shares.find((share) => sameRecipient(share, row))
    if (existing !== undefined) {
      if (!mayChange(existing)) return { kind: 'exists' }
      const { level, expiresAt, sharedBy, updatedAt } = row
      await tx
        .update(recordShares)
        .set({ level, expiresAt, sharedBy, updatedAt })
        .where(eq(recordShares.id, existing.id))
      return {
        kind: 'stored',
        row: { ...existing, level, expiresAt, sharedBy, updatedAt },
        created: false,
      }
    }
    const live = shares.filter((share) => share.expiresAt === null || share.expiresAt > now)
    if (live.length >= bound) return { kind: 'full' }
    await tx
      .insert(recordShares)
      .values({ ...row, ...organizationBesideRecord(database.dialect, row.tableName) })
    return { kind: 'stored', row, created: true }
  })

/**
 * Store a share. A concurrent insert of the same recipient that wins the
 * unique index makes this attempt fail: the one retry then finds the winner
 * and changes it, so two mints of one recipient answer one 201 and one 200.
 */
const storeWithinBound = (database: TenantDatabase, input: StoreInput) =>
  wrap(() => storeOnce(database, input).catch(() => storeOnce(database, input)))

type ActivityEntry = Parameters<RecordShareRepository['Service']['recordActivity']>[0]

/**
 * The record's activity entry of a share action, written by hand rather than
 * through the record-change helpers: it records no change of the record, and
 * the entry's `action` is none of theirs.
 */
const writeActivity = (db: PortableDb, dialect: TenantDialect, entry: ActivityEntry) => {
  const table = dialect.sql.systemTableRef('activity_logs')
  const { organizationId } = organizationBesideRecord(dialect, entry.tableName)
  const { column, value } = organizationColumnSql(organizationId)
  const statement = sql`INSERT INTO ${table} (id, created_at, user_id, action, table_name, record_id, changes${column})
            VALUES (${crypto.randomUUID()}, ${dialect.sql.nowTimestamp()}, ${entry.userId}, ${entry.action}, ${entry.tableName}, ${entry.recordId}, ${dialect.sql.bindJsonb(entry.changes)}${value})`
  return writeWhileOrganizationOpen(
    { client: db, dialect },
    (held) => executeRawOn(dialect.kind, held, statement),
    failed
  ).pipe(Effect.asVoid)
}

const members: MembersWithinBoundary<typeof RecordShareRepository> = {
  listForRecord: (db, dialect) => (tableName, recordId) =>
    select(db, and(ofRecord(tableName, recordId), reached(dialect))),

  listNaming: (db, dialect) => (holder, tableName) =>
    select(
      db,
      and(
        ...(tableName === undefined ? [] : [eq(recordShares.tableName, tableName)]),
        naming(holder),
        reached(dialect)
      )
    ),

  // An account's own export: what is hers in every organisation.
  listForAccount: (db) => (userId) =>
    Effect.all({
      made: select(db, eq(recordShares.sharedBy, userId)),
      received: select(db, eq(recordShares.recipientUserId, userId)),
    }),

  findForRecipient: (db, dialect) => (tableName, recordId, recipient) =>
    select(
      db,
      and(
        eq(recordShares.tableName, tableName),
        eq(recordShares.recordId, recordId),
        toRecipient(recipient),
        reached(dialect)
      )
    ).pipe(Effect.map((shares) => shares[0])),

  insert: (db, dialect) => (share) =>
    writeWhileOrganizationOpen(
      { client: db, dialect },
      (held) =>
        held
          .insert(recordShares)
          .values({ ...share, ...organizationBesideRecord(dialect, share.tableName) }),
      failed
    ).pipe(Effect.asVoid),

  change: (db, dialect) => (id, change) =>
    wrap(() =>
      db
        .update(recordShares)
        .set({ ...change })
        .where(
          and(eq(recordShares.id, id), ownedOrNobodysToWrite(dialect, recordShares.organizationId))
        )
    ).pipe(Effect.asVoid),

  remove: (db, dialect) => (id) =>
    wrap(() =>
      db
        .delete(recordShares)
        .where(
          and(eq(recordShares.id, id), ownedOrNobodysToWrite(dialect, recordShares.organizationId))
        )
    ).pipe(Effect.asVoid),

  // Housekeeping of the configuration, in every organisation. No table is named
  // `''`, so an empty list deletes every share.
  removeOutside: (db) => (sharingTables) =>
    wrap(() =>
      db
        .delete(recordShares)
        .where(
          notInArray(recordShares.tableName, sharingTables.length === 0 ? [''] : [...sharingTables])
        )
    ).pipe(Effect.asVoid),

  storeWithinBound: (client, dialect) => (input) => storeWithinBound({ client, dialect }, input),

  recordActivity: (db, dialect) => (entry) => writeActivity(db, dialect, entry),
}

export const RecordShareRepositoryLive = layerWithinOrganization(RecordShareRepository, members)
