/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { and, asc, eq, gte, inArray, lt, notInArray, or, sql } from 'drizzle-orm'
import {
  InboundEmailDatabaseError,
  InboundEmailRepository,
  type InboundEmailCeilings,
  type InboundEmailClaim,
  type InboundEmailRow,
  type InboundEmailRowInput,
  type InboundEmailStoredFile,
} from '@/application/ports/repositories/automations/inbound-email-repository'
import {
  fileStorageMetadataTable,
  resolveDialectSchema,
} from '@/infrastructure/database/drizzle/dialect-schema'
import {
  layerOverDatabase,
  type MembersOverDatabase,
} from '@/infrastructure/database/drizzle/layer'
import { inboundEmails as inboundPg } from '@/infrastructure/database/drizzle/schema/inbound-emails'
import { inboundEmails as inboundSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/inbound-emails'
import {
  deleteRunsLedBy,
  runsReceivedAs,
  runsReceivedFrom,
} from '@/infrastructure/database/mail-led-runs'
import { runsWhoseMessageLeft } from '@/infrastructure/database/mail-led-runs-left'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { withPromiseTransaction } from '@/infrastructure/database/transaction'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'
import type { PortableQueries } from '@/infrastructure/database/drizzle/portable-db'

const inbound = resolveDialectSchema(inboundPg, inboundSqlite)

const wrap = makeDbWrap((cause) => new InboundEmailDatabaseError({ cause }))

type LedgerRecord = typeof inbound.$inferSelect

/** The stored files of `keys`, by key, read from the storage catalog. */
const filesByKey = async (
  db: PortableDb,
  keys: readonly string[]
): Promise<ReadonlyMap<string, InboundEmailStoredFile>> => {
  if (keys.length === 0) return new Map()
  const catalog = fileStorageMetadataTable()
  const rows = await db
    .select({
      key: catalog.key,
      bucket: catalog.bucket,
      contentType: catalog.mimeType,
      size: catalog.size,
    })
    .from(catalog)
    .where(inArray(catalog.key, [...keys]))
  return new Map(
    rows.map((row) => [
      row.key,
      {
        key: row.key,
        bucket: row.bucket ?? undefined,
        contentType: row.contentType,
        size: row.size,
      },
    ])
  )
}

/** The file ids of a row, whatever the driver handed back for the JSON column. */
const fileIdsOf = (value: unknown): readonly string[] => {
  const parsed: unknown = typeof value === 'string' ? JSON.parse(value) : value
  return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : []
}

/** Ledger records as rows, each with the files the catalog still holds. */
const withFiles = async (
  db: PortableDb,
  records: readonly LedgerRecord[]
): Promise<readonly InboundEmailRow[]> => {
  const files = await filesByKey(
    db,
    records.flatMap((record) => fileIdsOf(record.fileIds))
  )
  return records.map((record) => {
    const fileIds = fileIdsOf(record.fileIds)
    return {
      id: record.id,
      automationName: record.automationName,
      source: 'relay',
      messageId: record.messageId,
      threadId: record.threadId,
      fromAddress: record.fromAddress,
      subject: record.subject,
      sizeBytes: record.sizeBytes,
      receivedAt: new Date(record.receivedAt),
      status: record.status === 'started' ? 'started' : 'skipped',
      reason: record.reason ?? undefined,
      runId: record.runId ?? undefined,
      fileIds,
      senderVerified: record.senderVerified,
      files: fileIds.flatMap((key) => {
        const file = files.get(key)
        return file === undefined ? [] : [file]
      }),
    }
  })
}

/** How many runs `automation` started from mail at or after `since`, from one sender when named. */
const countStarted = async (
  db: PortableQueries,
  input: { readonly automationName: string; readonly since: Date; readonly fromAddress?: string }
): Promise<number> => {
  const [row] = await db
    .select({ n: sql<number>`cast(count(${inbound.id}) as integer)` })
    .from(inbound)
    .where(
      and(
        eq(inbound.automationName, input.automationName),
        eq(inbound.status, 'started'),
        gte(inbound.receivedAt, input.since),
        ...(input.fromAddress === undefined
          ? []
          : [eq(inbound.fromAddress, input.fromAddress.toLowerCase())])
      )
    )
  return Number(row?.n ?? 0)
}

/**
 * The rows of `automation` counted against its daily ceiling since `since`:
 * the runs it started, and the messages too complex to read, which start none
 * but would otherwise cost a row each without bound.
 */
const countToday = async (
  db: PortableQueries,
  input: { readonly automationName: string; readonly since: Date }
): Promise<number> => {
  const [row] = await db
    .select({ n: sql<number>`cast(count(${inbound.id}) as integer)` })
    .from(inbound)
    .where(
      and(
        eq(inbound.automationName, input.automationName),
        or(eq(inbound.status, 'started'), eq(inbound.reason, TOO_COMPLEX)),
        gte(inbound.receivedAt, input.since)
      )
    )
  return Number(row?.n ?? 0)
}

/** The skip of a message past the parser's bounds: its row counts against the day. */
const TOO_COMPLEX = 'too-complex'

/** The reason a started message is skipped for its ceilings, counted now; none within them. */
const ceilingReason = async (
  db: PortableQueries,
  row: InboundEmailRowInput,
  ceilings: InboundEmailCeilings | undefined
): Promise<string | undefined> => {
  if (row.status !== 'started' || ceilings === undefined) return undefined
  const { automationName, fromAddress } = row
  const bySender = await countStarted(db, {
    automationName,
    fromAddress,
    since: ceilings.hourSince,
  })
  if (bySender >= ceilings.perSenderPerHour) return 'sender-limit'
  const today = await countToday(db, { automationName, since: ceilings.daySince })
  return today >= ceilings.perDay ? 'daily-limit' : undefined
}

/** Whether a message too complex to read comes after the day's rows are spent: it writes none. */
const pastTheDay = async (
  db: PortableQueries,
  input: { readonly row: InboundEmailRowInput; readonly ceilings?: InboundEmailCeilings }
): Promise<boolean> => {
  const { row, ceilings } = input
  if (row.reason !== TOO_COMPLEX || ceilings === undefined) return false
  const today = await countToday(db, {
    automationName: row.automationName,
    since: ceilings.daySince,
  })
  return today >= ceilings.perDay
}

/** Claim one message: its row inserted once, judged against its ceilings first. */
const claimIn = async (
  db: PortableQueries,
  input: { readonly row: InboundEmailRowInput; readonly ceilings?: InboundEmailCeilings }
): Promise<InboundEmailClaim> => {
  const { row } = input
  const held = await db
    .select({ id: inbound.id })
    .from(inbound)
    .where(
      and(eq(inbound.automationName, row.automationName), eq(inbound.messageId, row.messageId))
    )
    .limit(1)
  if (held.length > 0) return { kind: 'duplicate' }
  if (await pastTheDay(db, input)) return { kind: 'unrecorded' }
  const ceiling = await ceilingReason(db, row, input.ceilings)
  const status = ceiling === undefined ? row.status : 'skipped'
  const reason = ceiling ?? row.reason
  const inserted = await db
    .insert(inbound)
    .values({
      id: crypto.randomUUID(),
      automationName: row.automationName,
      source: row.source,
      messageId: row.messageId,
      threadId: row.threadId,
      fromAddress: row.fromAddress.toLowerCase(),
      subject: row.subject,
      sizeBytes: row.sizeBytes,
      receivedAt: new Date(),
      status,
      reason: reason ?? null,
      runId: row.runId ?? null,
      fileIds: [...row.fileIds],
      senderVerified: row.senderVerified,
    })
    .onConflictDoNothing()
    .returning({ id: inbound.id })
  const id = inserted[0]?.id
  return id === undefined ? { kind: 'duplicate' } : { kind: 'recorded', id, status, reason }
}

/**
 * The claims of one automation, one at a time, in this process. SQLite takes
 * one writer at a time and Sovrium runs one process on it, so this queue is
 * the per-automation lock there; PostgreSQL takes an advisory lock instead.
 */
const sqliteClaimQueues = new Map<string, Promise<unknown>>()

const inSqliteQueue = <A>(key: string, body: () => Promise<A>): Promise<A> => {
  const previous = sqliteClaimQueues.get(key) ?? Promise.resolve()
  const next = previous.then(body, body)
  sqliteClaimQueues.set(
    key,
    next.then(
      () => undefined,
      () => undefined
    )
  )
  return next
}

const members: MembersOverDatabase<typeof InboundEmailRepository> = {
  claim: (db, dialect) => (input) =>
    dialect.sql.singleWriter
      ? wrap(() => inSqliteQueue(input.row.automationName, () => claimIn(db, input)))
      : withPromiseTransaction(
          db,
          async (tx) => {
            await executeRawOn(
              dialect.kind,
              tx,
              sql`SELECT pg_advisory_xact_lock(hashtextextended(${`inbound-email:${input.row.automationName}`}, 0))`
            )
            return claimIn(tx, input)
          },
          (cause) => new InboundEmailDatabaseError({ cause })
        ),

  attachRun:
    (db) =>
    ({ id, runId, fileIds }) =>
      wrap(async () => {
        await db
          .update(inbound)
          .set({ runId, fileIds: [...fileIds] })
          .where(eq(inbound.id, id))
      }),

  forget: (db) => (id) =>
    wrap(async () => {
      await db.delete(inbound).where(eq(inbound.id, id))
    }),

  listFrom: (db) => (address) =>
    wrap(async () => {
      const records = await db
        .select()
        .from(inbound)
        .where(eq(inbound.fromAddress, address.toLowerCase()))
        .orderBy(asc(inbound.receivedAt), asc(inbound.id))
      return withFiles(db, records)
    }),

  listReceivedBefore:
    (db) =>
    ({ of, cutoff, limit }) =>
      wrap(async () => {
        const scope =
          'automationName' in of
            ? eq(inbound.automationName, of.automationName)
            : of.notAmong.length === 0
              ? undefined
              : notInArray(inbound.automationName, [...of.notAmong])
        const records = await db
          .select()
          .from(inbound)
          .where(and(scope, lt(inbound.receivedAt, cutoff)))
          .orderBy(asc(inbound.receivedAt))
          .limit(limit)
        return withFiles(db, records)
      }),

  deleteRunsOf: (client, dialect) => (rows) =>
    wrap(async () => {
      const database = { client, dialect }
      return deleteRunsLedBy(database, await runsReceivedAs(database, rows))
    }),

  deleteRunsFrom: (client, dialect) => (address) =>
    wrap(async () => {
      const database = { client, dialect }
      return deleteRunsLedBy(database, await runsReceivedFrom(database, address.toLowerCase()))
    }),

  deleteRunsLeft: (client, dialect) => (past) =>
    wrap(async () => {
      const database = { client, dialect }
      return deleteRunsLedBy(database, await runsWhoseMessageLeft(database, past))
    }),

  deleteRows: (db) => (rows) =>
    wrap(async () => {
      if (rows.length === 0) return 0
      const deleted = await db
        .delete(inbound)
        .where(
          inArray(
            inbound.id,
            rows.map((row) => row.id)
          )
        )
        .returning({ id: inbound.id })
      return deleted.length
    }),
}

/**
 * Drizzle implementation of {@link InboundEmailRepository}, both dialects.
 * The sender is stored and compared lower-cased; a row's files are read back
 * from the storage catalog, so a file deleted elsewhere is simply absent.
 */
export const InboundEmailRepositoryLive = layerOverDatabase(InboundEmailRepository, members)
