/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { and, count, desc, eq, inArray, isNull, lte, sql } from 'drizzle-orm'
import { Effect } from 'effect'
import { DatabaseError } from '@/domain/errors'
import {
  authUsersTable,
  resolveDialectSchema,
} from '@/infrastructure/database/drizzle/dialect-schema'
import { recordComments as recordCommentsPg } from '@/infrastructure/database/drizzle/schema/record-comments'
import { recordComments as recordCommentsSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/record-comments'
import { ownedOrNobodys } from '../statement/owned-rows'
import type { TenantDatabase, TenantDialect } from '../statement/tenant-relation'

const recordComments = resolveDialectSchema(recordCommentsPg, recordCommentsSqlite)

/** The reply summary of one record: how many, who replied last, when. @public */
export interface CommentSummary {
  readonly count: number
  /**
   * The names of the last people who replied, most recent first, each once, at
   * most three; `null` stands for the app itself, whose comments carry no name.
   */
  readonly lastRepliers: readonly (string | null)[]
  /** When the last reply was posted, as an ISO instant. */
  readonly lastAt: string
}

/** How many of the most recent replies are read to name the last three repliers. */
const RECENT_REPLIES = 50

/** The published comments of the records: approved and live, on any key of their table. */
const publishedOn = (
  dialect: TenantDialect,
  tableKeys: readonly string[],
  recordIds: readonly string[]
) =>
  and(
    inArray(recordComments.tableId, [...tableKeys]),
    inArray(recordComments.recordId, [...recordIds]),
    eq(recordComments.status, 'approved'),
    isNull(recordComments.deletedAt),
    ownedOrNobodys(dialect, recordComments.organizationId)
  )

/** How many published comments each record has, in one statement. */
async function countsOf(
  { client: db, dialect }: TenantDatabase,
  tableKeys: readonly string[],
  recordIds: readonly string[]
) {
  const rows = await db
    .select({ recordId: recordComments.recordId, count: count() })
    .from(recordComments)
    .where(publishedOn(dialect, tableKeys, recordIds))
    .groupBy(recordComments.recordId)
  return new Map(rows.map((row) => [String(row.recordId), Number(row.count)]))
}

/** One published reply, as the summary names its author. */
interface Reply {
  readonly recordId: string
  readonly name: string | null
  readonly createdAt: Date | string
}

/** The most recent replies of each record, latest first, in one statement. */
async function recentRepliesOf(
  { client: db, dialect }: TenantDatabase,
  tableKeys: readonly string[],
  recordIds: readonly string[]
): Promise<readonly Reply[]> {
  const users = authUsersTable()
  const ranked = db
    .select({
      recordId: recordComments.recordId,
      userName: users.name,
      guestName: recordComments.guestName,
      postedByApp: recordComments.postedByApp,
      createdAt: recordComments.createdAt,
      id: recordComments.id,
      replyRank:
        sql<number>`row_number() over (partition by ${recordComments.recordId} order by ${recordComments.createdAt} desc, ${recordComments.id} desc)`.as(
          'reply_rank'
        ),
    })
    .from(recordComments)
    .leftJoin(users, eq(recordComments.userId, users.id))
    .where(publishedOn(dialect, tableKeys, recordIds))
    .as('ranked_replies')
  const rows = await db
    .select({
      recordId: ranked.recordId,
      userName: ranked.userName,
      guestName: ranked.guestName,
      postedByApp: ranked.postedByApp,
      createdAt: ranked.createdAt,
    })
    .from(ranked)
    .where(lte(ranked.replyRank, RECENT_REPLIES))
    .orderBy(desc(ranked.createdAt), desc(ranked.id))
  return rows.map((row) => ({
    recordId: String(row.recordId),
    // The app's own comment is named after the app by the page; any other by its author.
    name: row.postedByApp ? null : (row.userName ?? row.guestName ?? ''),
    createdAt: row.createdAt as Date | string,
  }))
}

/**
 * The reply summary of each record: its APPROVED, live comments only — what
 * every reader of the record sees in its thread, so the summary needs no
 * reader of its own beyond the read gate the record was drawn under. A record
 * with no reply has no summary. Every record is read together, in two
 * statements whatever their number; `counts` reads only how many, in one.
 *
 * @public
 */
export async function readCommentSummaries(
  { client: db, dialect }: TenantDatabase,
  tableKeys: readonly string[],
  recordIds: readonly string[],
  read: 'summaries' | 'counts' = 'summaries'
): Promise<ReadonlyMap<string, CommentSummary>> {
  const ids = [...new Set(recordIds)]
  if (ids.length === 0) return new Map()
  const [counts, replies] = await Promise.all([
    countsOf({ client: db, dialect }, tableKeys, ids),
    read === 'counts' ? [] : recentRepliesOf({ client: db, dialect }, tableKeys, ids),
  ])
  return new Map(
    [...counts].map(([recordId, total]) => {
      const own = replies.filter((reply) => reply.recordId === recordId)
      const names = own.map((reply) => reply.name).filter((name) => name !== '')
      const latest = own[0]
      const summary: CommentSummary = {
        count: total,
        lastRepliers: [...new Set(names)].slice(0, 3),
        lastAt: latest === undefined ? '' : new Date(latest.createdAt).toISOString(),
      }
      return [recordId, summary] as const
    })
  )
}

/**
 * One record's published comments, by the same count statement the summary
 * read draws a page's comment counts with: the number every reader of the record's comments is
 * told, whatever she wrote or moderates.
 */
export const countPublishedComments = (
  { client: db, dialect }: TenantDatabase,
  config: { readonly tableKeys: readonly string[]; readonly recordId: string }
): Effect.Effect<number, DatabaseError> =>
  Effect.tryPromise({
    try: async () =>
      (await countsOf({ client: db, dialect }, config.tableKeys, [config.recordId])).get(
        config.recordId
      ) ?? 0,
    catch: (error) => new DatabaseError('Failed to count published comments', error),
  })
