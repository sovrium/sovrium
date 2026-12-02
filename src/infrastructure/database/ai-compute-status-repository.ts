/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `system.ai_compute_status` access (the real-AI-provider rule for AI-compute fields, design §3 Option A).
 *
 * The observable refinement signal: one row per `(appId, tableName, recordId,
 * fieldName)` carrying the `pending | refined | failed | skipped` lifecycle.
 * The shared worker (`refineAiComputeField`) UPSERTs the lifecycle; the
 * record-API `_aiCompute` projection reads it. Cross-dialect via the
 * `resolveDialectSchema` selector + Drizzle query builder (no raw SQL).
 *
 * Plain async functions; the use-cases reach them through the
 * `AiComputeStatusRepository` port, whose Live implementation wraps each one.
 */

import { and, asc, count, eq, gt, inArray, lte, ne, or, sql } from 'drizzle-orm'
import { isProposalLive, PROPOSAL_LIFETIME_MS } from '@/domain/models/app/tables/ai-review-service'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
import { aiComputeStatus as aiComputeStatusPg } from '@/infrastructure/database/drizzle/schema/ai'
import { aiComputeStatus as aiComputeStatusSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/ai'
import type {
  AiComputeFieldStatus,
  AiComputeStatusKey,
  AiComputeStatusValue,
} from '@/application/ports/repositories/ai/ai-compute-status-repository'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

const aiComputeStatus = resolveDialectSchema(aiComputeStatusPg, aiComputeStatusSqlite)

/** The status table's key, the target of every upsert. */
const KEY_COLUMNS = [
  aiComputeStatus.appId,
  aiComputeStatus.tableName,
  aiComputeStatus.recordId,
  aiComputeStatus.fieldName,
]

const keyMatch = (key: AiComputeStatusKey) =>
  and(
    eq(aiComputeStatus.appId, key.appId),
    eq(aiComputeStatus.tableName, key.tableName),
    eq(aiComputeStatus.recordId, key.recordId),
    eq(aiComputeStatus.fieldName, key.fieldName)
  )

/** A stored `updated_at` in epoch milliseconds, whichever form the driver hands back. */
const epochMsOf = (value: unknown): number => {
  if (value instanceof Date) return value.getTime()
  if (typeof value === 'number') return value
  return typeof value === 'string' ? Date.parse(value) : Number.NaN
}

/** The columns of one status row, as both reads see them. */
export interface StoredStatusRow {
  readonly status: string
  readonly attempt: number | string | null
  readonly error: string | null
  readonly proposal: string | null
  readonly updatedAt: unknown
}

/**
 * One stored status row as a field status. A proposal is carried only while
 * it waits: one older than its lifetime reads `skipped`, without it, as the
 * daily sweep leaves it, so no reader shows it and no write accepts it.
 */
export const fieldStatusOf = (row: StoredStatusRow, nowMs: number): AiComputeFieldStatus => {
  const attempt = Number(row.attempt ?? 0)
  if (row.status === 'proposed') {
    if (typeof row.proposal !== 'string' || !isProposalLive(epochMsOf(row.updatedAt), nowMs)) {
      return { status: 'skipped', attempt }
    }
    return { status: 'proposed', attempt, proposal: row.proposal }
  }
  return {
    status: row.status as AiComputeStatusValue,
    attempt,
    ...(typeof row.error === 'string' ? { error: row.error } : {}),
  }
}

/** The instant before which a proposal no longer waits. */
const proposalCutoff = (): Date => new Date(Date.now() - PROPOSAL_LIFETIME_MS)

/** The waiting proposals of one field: `proposed`, younger than their lifetime. */
const liveProposalsOf = (appId: string, tableName: string, fieldName: string) =>
  and(
    eq(aiComputeStatus.appId, appId),
    eq(aiComputeStatus.tableName, tableName),
    eq(aiComputeStatus.fieldName, fieldName),
    sql`status = 'proposed'`,
    gt(aiComputeStatus.updatedAt, proposalCutoff())
  )

/**
 * Read the current status row for a key, or `undefined` when none exists.
 */
export const readAiComputeStatus = async (
  db: PortableDb,
  key: AiComputeStatusKey
): Promise<AiComputeFieldStatus | undefined> => {
  const rows = await db.select().from(aiComputeStatus).where(keyMatch(key)).limit(1)
  const row = rows[0]
  if (!row) return undefined
  return fieldStatusOf(row, Date.now())
}

/**
 * Read every status row for a set of records on one table (one query). Returns
 * a `recordId → { fieldName → status }` map for the record-API projection.
 *
 * `recordId`s are stringified to match the `text` column (works for both the
 * INTEGER and TEXT dynamic-table id types, [internal ref]).
 */
export const readAiComputeStatusesForRecords = async (
  db: PortableDb,
  appId: string,
  tableName: string,
  recordIds: readonly (string | number)[]
): Promise<Map<string, Record<string, AiComputeFieldStatus>>> => {
  const stringIds = recordIds.map((id) => String(id))
  if (stringIds.length === 0) return new Map()
  const rows = await db
    .select()
    .from(aiComputeStatus)
    .where(
      and(
        eq(aiComputeStatus.appId, appId),
        eq(aiComputeStatus.tableName, tableName),
        inArray(aiComputeStatus.recordId, stringIds)
      )
    )
  const now = Date.now()
  // Group rows into a plain object-of-objects (immutable), then build the Map.
  const grouped = rows.reduce<Record<string, Record<string, AiComputeFieldStatus>>>(
    (acc, row) => ({
      ...acc,
      [row.recordId]: {
        ...(acc[row.recordId] ?? {}),
        [row.fieldName]: fieldStatusOf(row, now),
      },
    }),
    {}
  )
  return new Map(Object.entries(grouped))
}

/**
 * UPSERT the lifecycle state for a key. On conflict (existing row) the status /
 * attempt / error / updatedAt are overwritten, and a waiting proposal goes:
 * any status but `proposed` ends it. `attempt` is supplied by the
 * caller (the worker increments it when transitioning to `pending`).
 */
export const upsertAiComputeStatus = async (
  db: PortableDb,
  key: AiComputeStatusKey,
  status: AiComputeStatusValue,
  options: { readonly attempt?: number; readonly error?: string } = {}
): Promise<void> => {
  const now = new Date()
  const errorValue = options.error ?? null
  await db
    .insert(aiComputeStatus)
    .values({
      appId: key.appId,
      tableName: key.tableName,
      recordId: key.recordId,
      fieldName: key.fieldName,
      status,
      attempt: options.attempt ?? 0,
      error: errorValue,
      proposal: null,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: KEY_COLUMNS,
      set: {
        status,
        attempt: options.attempt ?? 0,
        error: errorValue,
        proposal: null,
        updatedAt: now,
      },
    })
    .then(() => undefined)
}

/**
 * Hold a reviewed field's proposal: `proposed`, the text, and now as the time
 * it was proposed, ONLY while the field still reads `pending` (the refinement
 * that computed it is still the one owed). A proposal dismissed, accepted or
 * overtaken meanwhile is dropped. The record is not touched.
 */
export const upsertAiComputeProposal = async (
  db: PortableDb,
  key: AiComputeStatusKey,
  proposal: string,
  attempt: number
): Promise<void> => {
  await db
    .update(aiComputeStatus)
    .set({ status: 'proposed', attempt, error: null, proposal, updatedAt: new Date() })
    .where(and(keyMatch(key), sql`status = 'pending'`))
    .then(() => undefined)
}

/** How many live proposals of the key's field wait on records other than the key's. */
export const countLiveAiComputeProposals = async (
  db: PortableDb,
  key: AiComputeStatusKey
): Promise<number> => {
  const rows = await db
    .select({ n: count() })
    .from(aiComputeStatus)
    .where(
      and(
        liveProposalsOf(key.appId, key.tableName, key.fieldName),
        ne(aiComputeStatus.recordId, key.recordId)
      )
    )
  return Number(rows[0]?.n ?? 0)
}

/**
 * End the live proposals of one field on the given records, and the ones
 * still being computed (`pending`): `skipped`, the text gone, the record's
 * value untouched. A late answer then finds no `pending` and is not held.
 * Resolves to how many it ended.
 */
export const dismissAiComputeProposals = async (
  db: PortableDb,
  scope: { readonly appId: string; readonly tableName: string; readonly fieldName: string },
  recordIds: readonly string[]
): Promise<number> => {
  if (recordIds.length === 0) return 0
  const ended = await db
    .update(aiComputeStatus)
    .set({ status: 'skipped', proposal: null, error: null, updatedAt: new Date() })
    .where(
      and(
        or(
          liveProposalsOf(scope.appId, scope.tableName, scope.fieldName),
          and(
            eq(aiComputeStatus.appId, scope.appId),
            eq(aiComputeStatus.tableName, scope.tableName),
            eq(aiComputeStatus.fieldName, scope.fieldName),
            sql`status = 'pending'`
          )
        ),
        inArray(aiComputeStatus.recordId, [...recordIds])
      )
    )
    .returning({ recordId: aiComputeStatus.recordId })
  return ended.length
}

/**
 * One page of the fields an app's statuses mark `pending`, in key order after
 * `after` (exclusive): what a boot resumes, a page at a time, so a large table
 * is read in bounded steps.
 */
export const listPendingAiComputeStatuses = async (
  db: PortableDb,
  appId: string,
  after: AiComputeStatusKey | undefined,
  limit: number
): Promise<readonly AiComputeStatusKey[]> => {
  const afterKey =
    after === undefined
      ? undefined
      : or(
          gt(aiComputeStatus.tableName, after.tableName),
          and(
            eq(aiComputeStatus.tableName, after.tableName),
            gt(aiComputeStatus.recordId, after.recordId)
          ),
          and(
            eq(aiComputeStatus.tableName, after.tableName),
            eq(aiComputeStatus.recordId, after.recordId),
            gt(aiComputeStatus.fieldName, after.fieldName)
          )
        )
  const rows = await db
    .select({
      appId: aiComputeStatus.appId,
      tableName: aiComputeStatus.tableName,
      recordId: aiComputeStatus.recordId,
      fieldName: aiComputeStatus.fieldName,
    })
    .from(aiComputeStatus)
    .where(and(eq(aiComputeStatus.appId, appId), sql`status = 'pending'`, afterKey))
    .orderBy(
      asc(aiComputeStatus.tableName),
      asc(aiComputeStatus.recordId),
      asc(aiComputeStatus.fieldName)
    )
    .limit(limit)
  return rows
}

/** Delete one field's status row. */
export const deleteAiComputeStatus = async (
  db: PortableDb,
  key: AiComputeStatusKey
): Promise<void> => {
  await db.delete(aiComputeStatus).where(keyMatch(key))
}

/**
 * End every proposal of the app older than its lifetime: `skipped`, the text
 * gone. Run by the daily sweep; readers already treat such a proposal as
 * ended, so this only takes its text out of storage. Resolves to how many.
 */
export const expireAiComputeProposals = async (db: PortableDb, appId: string): Promise<number> => {
  const ended = await db
    .update(aiComputeStatus)
    .set({ status: 'skipped', proposal: null, error: null })
    .where(
      and(
        eq(aiComputeStatus.appId, appId),
        sql`status = 'proposed'`,
        lte(aiComputeStatus.updatedAt, proposalCutoff())
      )
    )
    .returning({ recordId: aiComputeStatus.recordId })
  return ended.length
}
