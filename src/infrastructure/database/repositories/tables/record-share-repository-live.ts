/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { and, desc, eq, inArray, notInArray, or, sql, type SQL } from 'drizzle-orm'
import { Effect, Layer } from 'effect'
import {
  RecordShareDatabaseError,
  RecordShareRepository,
  type ShareHolder,
  type ShareRecipientKey,
  type ShareStoreOutcome,
  type StoredRecordShare,
} from '@/application/ports/repositories/tables/record-share-repository'
import { isShareLevel } from '@/domain/models/app/tables/record-share-service'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
import { Database } from '@/infrastructure/database/drizzle/layer'
import { recordShares as recordSharesPg } from '@/infrastructure/database/drizzle/schema/record-shares'
import { recordShares as recordSharesSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/record-shares'
import { inReadWriteTransaction } from '@/infrastructure/database/read-write-sweep'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import type { DatabaseService, Dialect } from '@/infrastructure/database/drizzle/layer'

/**
 * Drizzle implementation of the record-share port, resolved once per dialect
 * (`system.record_shares` on PostgreSQL, the flat `system_record_shares` on SQLite).
 */
const recordShares = resolveDialectSchema(recordSharesPg, recordSharesSqlite)

const wrap = makeDbWrap((cause) => new RecordShareDatabaseError({ cause }))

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

type Db = Database['Service']['client']

/** The reads of the port. */
const readsOn = (db: Db) => {
  const select = (where: SQL | undefined) =>
    wrap(() =>
      db
        .select()
        .from(recordShares)
        .where(where)
        .orderBy(desc(recordShares.createdAt), desc(recordShares.id))
    ).pipe(Effect.map(toShares))
  return {
    listForRecord: (tableName: string, recordId: string) =>
      select(and(eq(recordShares.tableName, tableName), eq(recordShares.recordId, recordId))),

    listNaming: (holder: ShareHolder, tableName?: string) => {
      const naming =
        holder.groups.length === 0
          ? eq(recordShares.recipientUserId, holder.userId)
          : or(
              eq(recordShares.recipientUserId, holder.userId),
              inArray(recordShares.recipientGroup, [...holder.groups])
            )
      return select(
        tableName === undefined ? naming : and(eq(recordShares.tableName, tableName), naming)
      )
    },

    listForAccount: (userId: string) =>
      Effect.all({
        made: select(eq(recordShares.sharedBy, userId)),
        received: select(eq(recordShares.recipientUserId, userId)),
      }),

    findForRecipient: (tableName: string, recordId: string, recipient: ShareRecipientKey) =>
      select(
        and(
          eq(recordShares.tableName, tableName),
          eq(recordShares.recordId, recordId),
          recipient.kind === 'user'
            ? eq(recordShares.recipientUserId, recipient.userId)
            : eq(recordShares.recipientGroup, recipient.group)
        )
      ).pipe(Effect.map((shares) => shares[0])),
  }
}

/** The writes of the port. */
const writesOn = (db: Db) => ({
  insert: (share: StoredRecordShare) =>
    wrap(() => db.insert(recordShares).values({ ...share })).pipe(Effect.asVoid),

  change: (
    id: string,
    change: Readonly<{ level: string; expiresAt: Date | null; sharedBy: string; updatedAt: Date }>
  ) =>
    wrap(() =>
      db
        .update(recordShares)
        .set({ ...change })
        .where(eq(recordShares.id, id))
    ).pipe(Effect.asVoid),

  remove: (id: string) =>
    wrap(() => db.delete(recordShares).where(eq(recordShares.id, id))).pipe(Effect.asVoid),

  // No table is named `''`, so an empty list deletes every share.
  removeOutside: (sharingTables: readonly string[]) =>
    wrap(() =>
      db
        .delete(recordShares)
        .where(
          notInArray(recordShares.tableName, sharingTables.length === 0 ? [''] : [...sharingTables])
        )
    ).pipe(Effect.asVoid),
})

type StoreInput = Parameters<RecordShareRepository['Service']['storeWithinBound']>[0]

const sameRecipient = (share: StoredRecordShare, row: StoredRecordShare): boolean =>
  row.recipientUserId === null
    ? share.recipientGroup === row.recipientGroup
    : share.recipientUserId === row.recipientUserId

/** One attempt at storing a share, the record's shares locked for the transaction. */
const storeOnce = (database: DatabaseService, input: StoreInput): Promise<ShareStoreOutcome> =>
  inReadWriteTransaction(database, async (tx) => {
    const { row, bound, now, mayChange } = input
    if (database.dialect.kind === 'postgres') {
      // Two shares of one record never count and insert at once: a transaction
      // lock keyed by the record (its table may be a view, which no row lock reaches).
      await executeRawOn(
        'postgres',
        tx,
        sql`SELECT pg_advisory_xact_lock(hashtext(${`record_shares:${row.tableName}:${row.recordId}`}))`
      )
    }
    const shares = toShares(
      await tx
        .select()
        .from(recordShares)
        .where(
          and(eq(recordShares.tableName, row.tableName), eq(recordShares.recordId, row.recordId))
        )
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
    await tx.insert(recordShares).values({ ...row })
    return { kind: 'stored', row, created: true }
  })

/**
 * Store a share. A concurrent insert of the same recipient that wins the
 * unique index makes this attempt fail: the one retry then finds the winner
 * and changes it, so two mints of one recipient answer one 201 and one 200.
 */
const storeWithinBoundOn = (database: DatabaseService) => (input: StoreInput) =>
  wrap(() => storeOnce(database, input).catch(() => storeOnce(database, input)))

/**
 * The record's activity entry of a share action, written by hand rather than
 * through the record-change helpers: it records no change of the record, and
 * the entry's `action` is none of theirs.
 */
const activityOn =
  (db: Db, dialect: Dialect) =>
  (entry: {
    readonly action: 'share' | 'unshare'
    readonly tableName: string
    readonly recordId: string
    readonly userId: string
    readonly changes: Readonly<Record<string, unknown>>
  }) => {
    const table = dialect.sql.systemTableRef('activity_logs')
    const changes = JSON.stringify(entry.changes)
    const id = crypto.randomUUID()
    const statement =
      dialect.kind === 'postgres'
        ? sql`INSERT INTO ${table} (id, user_id, action, table_name, record_id, changes)
            VALUES (${id}, ${entry.userId}, ${entry.action}, ${entry.tableName}, ${entry.recordId}, ${changes}::text::jsonb)`
        : sql`INSERT INTO ${table} (id, created_at, user_id, action, table_name, record_id, changes)
            VALUES (${id}, ${Date.now()}, ${entry.userId}, ${entry.action}, ${entry.tableName}, ${entry.recordId}, ${changes})`
    return wrap(() => executeRawOn(dialect.kind, db, statement)).pipe(Effect.asVoid)
  }

export const RecordShareRepositoryLive = Layer.effect(
  RecordShareRepository,
  Effect.map(Database, (database) =>
    RecordShareRepository.of({
      ...readsOn(database.client),
      ...writesOn(database.client),
      storeWithinBound: storeWithinBoundOn(database),
      recordActivity: activityOn(database.client, database.dialect),
    })
  )
)
