/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { and, asc, eq, inArray } from 'drizzle-orm'
import { Effect, Layer } from 'effect'
import {
  ReadStateDatabaseError,
  ReadStateRepository,
  type ReadPosition,
} from '@/application/ports/repositories/tables/read-state-repository'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
import { Database, type DatabaseService } from '@/infrastructure/database/drizzle/layer'
import { readState as readStatePg } from '@/infrastructure/database/drizzle/schema/read-state'
import { readState as readStateSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/read-state'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'

/**
 * Drizzle implementation of the read-state port, resolved once per dialect
 * (`system.read_state` on PostgreSQL, the flat `system_read_state` on SQLite).
 */
const readState = resolveDialectSchema(readStatePg, readStateSqlite)

const wrap = makeDbWrap((cause) => new ReadStateDatabaseError({ cause }))

const toPosition = (row: Readonly<Record<string, unknown>>): ReadPosition => ({
  tableName: String(row['tableName']),
  recordId: String(row['recordId']),
  lastReadAt:
    row['lastReadAt'] instanceof Date ? row['lastReadAt'] : new Date(String(row['lastReadAt'])),
})

/**
 * Date her position now, in one statement, so two marks racing leave one row.
 * "Now" is the clock that stamps a record's `created_at`: dated by another one,
 * a mark would count a message already read, or miss one posted since.
 */
const moveToNow = (
  { client, dialect }: DatabaseService,
  target: { readonly userId: string; readonly tableName: string; readonly recordId: string }
) => {
  const lastReadAt = dialect.sql.nowTimestamp()
  return client
    .insert(readState)
    .values({ ...target, lastReadAt })
    .onConflictDoUpdate({
      target: [readState.userId, readState.tableName, readState.recordId],
      set: { lastReadAt },
    })
}

export const ReadStateRepositoryLive = Layer.effect(
  ReadStateRepository,
  Effect.map(Database, ({ client: db, dialect }) =>
    ReadStateRepository.of({
      markRead: (target) =>
        wrap(() => moveToNow({ client: db, dialect }, target)).pipe(Effect.asVoid),

      markUnread: ({ userId, tableName, recordId }) =>
        wrap(() =>
          db
            .delete(readState)
            .where(
              and(
                eq(readState.userId, userId),
                eq(readState.tableName, tableName),
                eq(readState.recordId, recordId)
              )
            )
        ).pipe(Effect.asVoid),

      positionsOf: ({ userId, tableName, recordIds }) =>
        recordIds.length === 0
          ? Effect.succeed([])
          : wrap(() =>
              db
                .select()
                .from(readState)
                .where(
                  and(
                    eq(readState.userId, userId),
                    eq(readState.tableName, tableName),
                    inArray(readState.recordId, [...recordIds])
                  )
                )
            ).pipe(
              Effect.map((rows) => (rows as readonly Record<string, unknown>[]).map(toPosition))
            ),

      listForUser: (userId) =>
        wrap(() =>
          db
            .select()
            .from(readState)
            .where(eq(readState.userId, userId))
            .orderBy(asc(readState.tableName), asc(readState.recordId))
        ).pipe(Effect.map((rows) => (rows as readonly Record<string, unknown>[]).map(toPosition))),
    })
  )
)
