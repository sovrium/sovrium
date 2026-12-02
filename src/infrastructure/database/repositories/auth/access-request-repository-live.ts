/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { and, asc, eq, gte, inArray, isNull, lt, or } from 'drizzle-orm'
import { Effect, Layer, type Context } from 'effect'
import {
  AccessRequestDatabaseError,
  AccessRequestRepository,
  type AccessRequestRow,
  type AccessRequestState,
} from '@/application/ports/repositories/auth/access-request-repository'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
import { Database } from '@/infrastructure/database/drizzle/layer'
import { accessRequests as accessRequestsPg } from '@/infrastructure/database/drizzle/schema/access-requests'
import { accessRequests as accessRequestsSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/access-requests'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'

/** `auth.access_request` on PostgreSQL, the flat `auth_access_request` on SQLite. */
const accessRequests = resolveDialectSchema(accessRequestsPg, accessRequestsSqlite)

const wrap = makeDbWrap((cause) => new AccessRequestDatabaseError({ cause }))

const STATES: readonly AccessRequestState[] = [
  'pending',
  'deciding',
  'approved',
  'declined',
  'withdrawn',
]

/** The states a request is closed in: its address and note erased when it enters one. */
const CLOSED_STATES: ReadonlySet<AccessRequestState> = new Set([
  'approved',
  'declined',
  'withdrawn',
])

const rowOf = (row: Readonly<Record<string, unknown>>): AccessRequestRow => ({
  id: String(row['id']),
  requesterId: String(row['requesterId']),
  kind: row['kind'] === 'role' ? 'role' : 'invite',
  role: String(row['role']),
  email: typeof row['email'] === 'string' ? row['email'] : null,
  note: typeof row['note'] === 'string' ? row['note'] : null,
  createdAt:
    row['createdAt'] instanceof Date ? row['createdAt'] : new Date(String(row['createdAt'])),
  state: STATES.find((state) => state === row['state']) ?? 'pending',
})

/** The client the live layer reads and writes through. */
type Client = Context.Service.Shape<typeof Database>['client']

/** Pending requests opened at or after `since`, oldest first; one requester's when named. */
const listSince =
  (db: Client): AccessRequestRepository['Service']['listSince'] =>
  ({ since, requesterId, limit }) =>
    wrap(() =>
      db
        .select()
        .from(accessRequests)
        .where(
          and(
            eq(accessRequests.state, 'pending'),
            gte(accessRequests.createdAt, since),
            requesterId === undefined ? undefined : eq(accessRequests.requesterId, requesterId)
          )
        )
        .orderBy(asc(accessRequests.createdAt))
        .limit(limit)
    ).pipe(Effect.map((rows) => rows.map(rowOf)))

/**
 * The compare-and-set every decision and withdrawal passes (see the port):
 * only the call whose update moved the row from `from` goes on. A closed
 * state erases the address and the note, and stamps `closed_at`.
 */
const transition =
  (db: Client): AccessRequestRepository['Service']['transition'] =>
  (id, from, to) =>
    wrap(() =>
      db
        .update(accessRequests)
        .set(
          CLOSED_STATES.has(to)
            ? { state: to, email: null, note: null, closedAt: new Date(), decidingSince: null }
            : { state: to, decidingSince: to === 'deciding' ? new Date() : null }
        )
        .where(and(eq(accessRequests.id, id), eq(accessRequests.state, from)))
        .returning({ id: accessRequests.id })
    ).pipe(Effect.map((rows) => rows.length > 0))

/**
 * A request left `deciding` since before `before`: stamped earlier, or carrying
 * no stamp at all (moved to `deciding` before the stamp existed).
 */
const staleDecision = (before: Date) =>
  and(
    eq(accessRequests.state, 'deciding'),
    or(isNull(accessRequests.decidingSince), lt(accessRequests.decidingSince, before))
  )

/**
 * Return the stale decisions to `pending` (see the port): the ids are read
 * first, at most `limit`, then moved by one compare-and-set that still asks
 * for a stale `deciding` row, so one concluded meanwhile is left alone.
 */
const releaseStaleDecisions =
  (db: Client): AccessRequestRepository['Service']['releaseStaleDecisions'] =>
  (before, limit) =>
    wrap(async () => {
      const stale = await db
        .select({ id: accessRequests.id })
        .from(accessRequests)
        .where(staleDecision(before))
        .limit(limit)
      if (stale.length === 0) return 0
      const released = await db
        .update(accessRequests)
        .set({ state: 'pending', decidingSince: null })
        .where(
          and(
            inArray(
              accessRequests.id,
              stale.map((row) => row.id)
            ),
            staleDecision(before)
          )
        )
        .returning({ id: accessRequests.id })
      return released.length
    })

/** Requests opened before `before`, oldest first: the expiry sweep's batch, over the `created_at` index. */
const listOpenedBefore =
  (db: Client): AccessRequestRepository['Service']['listOpenedBefore'] =>
  (before, limit) =>
    wrap(() =>
      db
        .select()
        .from(accessRequests)
        .where(lt(accessRequests.createdAt, before))
        .orderBy(asc(accessRequests.createdAt))
        .limit(limit)
    ).pipe(Effect.map((rows) => rows.map(rowOf)))

export const AccessRequestRepositoryLive = Layer.effect(
  AccessRequestRepository,
  Effect.map(Database, ({ client: db }) =>
    AccessRequestRepository.of({
      insert: (row) => wrap(() => db.insert(accessRequests).values({ ...row })).pipe(Effect.asVoid),
      findById: (id) =>
        wrap(() => db.select().from(accessRequests).where(eq(accessRequests.id, id)).limit(1)).pipe(
          Effect.map((rows) => (rows[0] === undefined ? undefined : rowOf(rows[0])))
        ),
      listSince: listSince(db),
      transition: transition(db),
      // An expiry, or a role the configuration stopped listing: only the call
      // whose delete removed the row goes on.
      remove: (id) =>
        wrap(() =>
          db
            .delete(accessRequests)
            .where(eq(accessRequests.id, id))
            .returning({ id: accessRequests.id })
        ).pipe(Effect.map((rows) => rows.length > 0)),
      releaseStaleDecisions: releaseStaleDecisions(db),
      listOpenedBefore: listOpenedBefore(db),
    })
  )
)
