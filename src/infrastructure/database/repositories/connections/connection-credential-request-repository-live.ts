/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Connection Credential Request Repository (Drizzle), over both engines.
 *
 * Reading a link never writes: the lookup by hash reads an unused, unexpired
 * row of the connection, and the returned hash is compared again in constant
 * time before it is believed. The single use is one statement at the
 * callback: `UPDATE … SET used_at = now WHERE id = ? AND used_at IS NULL AND
 * expires_at > now`, so PostgreSQL re-checks the predicate on the row it
 * locked and SQLite serialises writers, and of two consents completing from
 * one link exactly one matches; a claim whose token could not be stored is
 * given back on its own stamp. Asking for a link revokes the connection's
 * unused ones and records the new one in one transaction that locks the
 * connection's row first, so two asks leave one live link. The sweep reads the earliest expired ids
 * through the `expires_at` index, at most `limit` of them, and deletes those.
 */

import { timingSafeEqual } from 'node:crypto'
import { and, asc, eq, gt, inArray, isNull, lte, sql } from 'drizzle-orm'
import {
  ConnectionCredentialRequestDatabaseError,
  ConnectionCredentialRequestRepository,
} from '@/application/ports/repositories/connections/connection-credential-request-repository'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
import {
  layerOverDatabase,
  type MembersOverDatabase,
} from '@/infrastructure/database/drizzle/layer'
import {
  connectionCredentialRequests as requestsPg,
  connections as connectionsPg,
} from '@/infrastructure/database/drizzle/schema/connection'
import {
  connectionCredentialRequests as requestsSqlite,
  connections as connectionsSqlite,
} from '@/infrastructure/database/drizzle/schema-sqlite/connection'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'
import { withPromiseTransaction } from '@/infrastructure/database/transaction'

const requests = resolveDialectSchema(requestsPg, requestsSqlite)
const connections = resolveDialectSchema(connectionsPg, connectionsSqlite)

const wrap = makeDbWrap((cause) => new ConnectionCredentialRequestDatabaseError({ cause }))

/** Whether two hashes are equal, compared in constant time. */
const sameHash = (stored: string, presented: string): boolean => {
  const a = Buffer.from(stored, 'utf8')
  const b = Buffer.from(presented, 'utf8')
  return a.length === b.length && timingSafeEqual(a, b)
}

const members: MembersOverDatabase<typeof ConnectionCredentialRequestRepository> = {
  replaceUnused:
    (db) =>
    ({ connectionId, secretHash, createdBy, expiresAt, now }) =>
      withPromiseTransaction(
        db,
        async (tx) => {
          // A no-op write locking the connection's row: concurrent asks queue here.
          await tx
            .update(connections)
            .set({ name: sql`${connections.name}` })
            .where(eq(connections.id, connectionId))
          const revoked = await tx
            .delete(requests)
            .where(
              and(
                eq(requests.connectionId, connectionId),
                isNull(requests.usedAt),
                gt(requests.expiresAt, now)
              )
            )
            .returning({ id: requests.id })
          const [row] = await tx
            .insert(requests)
            .values({ connectionId, secretHash, createdBy, expiresAt })
            .returning({ id: requests.id })
          if (row === undefined) throw new Error('credential request not recorded')
          return { id: row.id, revoked: revoked.map((gone) => gone.id) }
        },
        (cause) => new ConnectionCredentialRequestDatabaseError({ cause })
      ),

  findLiveByHash:
    (db) =>
    ({ connectionId, secretHash, now }) =>
      wrap(async () => {
        const [row] = await db
          .select({
            id: requests.id,
            createdBy: requests.createdBy,
            secretHash: requests.secretHash,
          })
          .from(requests)
          .where(
            and(
              eq(requests.secretHash, secretHash),
              eq(requests.connectionId, connectionId),
              isNull(requests.usedAt),
              gt(requests.expiresAt, now)
            )
          )
          .limit(1)
        return row !== undefined && sameHash(row.secretHash, secretHash)
          ? { id: row.id, createdBy: row.createdBy ?? null }
          : undefined
      }),

  findLiveById:
    (db) =>
    ({ id, now }) =>
      wrap(async () => {
        const [row] = await db
          .select({ id: requests.id, createdBy: requests.createdBy })
          .from(requests)
          .where(and(eq(requests.id, id), isNull(requests.usedAt), gt(requests.expiresAt, now)))
          .limit(1)
        return row === undefined ? undefined : { id: row.id, createdBy: row.createdBy ?? null }
      }),

  claim:
    (db) =>
    ({ id, now }) =>
      wrap(async () => {
        const claimed = await db
          .update(requests)
          .set({ usedAt: now })
          .where(and(eq(requests.id, id), isNull(requests.usedAt), gt(requests.expiresAt, now)))
          .returning({ id: requests.id })
        return claimed.length === 1
      }),

  release:
    (db) =>
    ({ id, usedAt }) =>
      wrap(async () => {
        await db
          .update(requests)
          .set({ usedAt: null })
          .where(and(eq(requests.id, id), eq(requests.usedAt, usedAt)))
      }),

  deleteExpired:
    (db) =>
    ({ now, limit }) =>
      wrap(async () => {
        const due = await db
          .select({ id: requests.id, connection: connections.name, usedAt: requests.usedAt })
          .from(requests)
          .innerJoin(connections, eq(connections.id, requests.connectionId))
          .where(lte(requests.expiresAt, now))
          .orderBy(asc(requests.expiresAt), asc(requests.id))
          .limit(limit)
        if (due.length === 0) return []
        const deleted = await db
          .delete(requests)
          .where(
            inArray(
              requests.id,
              due.map((row) => row.id)
            )
          )
          .returning({ id: requests.id })
        const gone = new Set(deleted.map((row) => row.id))
        return due
          .filter((row) => gone.has(row.id))
          .map((row) => ({ id: row.id, connection: row.connection, used: row.usedAt !== null }))
      }),
}

export const ConnectionCredentialRequestRepositoryLive = layerOverDatabase(
  ConnectionCredentialRequestRepository,
  members
)
