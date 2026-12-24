/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which server works on a run, and until when no other server may close it.
 *
 * A run's row names its owner (`owner_server`, the name of the runtime that
 * works on it: `RunOwner`, drawn per runtime by `server-life.ts`) and the instant its hold lapses (`lease_until`). Both are
 * written in the same statement that makes the run `queued` or `running`: its
 * insert, its admission, a resume. While the owner works on it, the owner
 * renews the hold of all its runs in one statement every
 * {@link RUN_LEASE_RENEW_EVERY_MS} (`run-lease-renewal-live.ts`); a run parked on
 * an approval or a long wait is neither, and holds nothing.
 *
 * Several servers can share one PostgreSQL database (a second container, the
 * old and the new one while a deployment rolls). There, a run is closed by a
 * server other than its owner ONLY once its hold lapsed: at a server's boot, by
 * the periodic close of lapsed runs, and by the sweep of runs stuck past their
 * timeout. Nothing else is read: two servers that share a host name and a data
 * volume are two live servers, so a name never proves its owner is gone. The one
 * exception is a run recorded before runs were owned (an older version wrote
 * it), triggered before this server started: the window of a rolling upgrade.
 * A sweep that closes a run clears its owner, so the server that still runs it
 * learns, at its next renewal, that it lost it, and stops it.
 *
 * A SQLite database has one server, so there nothing reads the owner and the
 * sweeps decide as they always have: every run triggered before the boot is
 * closed at once.
 *
 * A hold is written and judged on ONE clock, the database's (`now()`): servers
 * whose own clocks drift apart never take a live hold for a lapsed one.
 */

import { and, gte, inArray, isNotNull, isNull, lt, ne, eq, or, sql, type SQL } from 'drizzle-orm'
import { Data, Effect } from 'effect'
import {
  RunWriteFence,
  type RunWriteFenceShape,
} from '@/application/ports/contracts/run-write-fence'
import { DatabaseError } from '@/domain/errors'
import { UNFINISHED_RUN_STATUSES } from '@/domain/models/app/automations/trigger/trigger-history-service'
import {
  isSqliteDialect,
  resolveDialectSchema,
} from '@/infrastructure/database/drizzle/dialect-schema'
import { automationRuns as automationRunsPg } from '@/infrastructure/database/drizzle/schema/automation'
import { automationRuns as automationRunsSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/automation'
import { executeRawOn, type RawSqlRunner } from '@/infrastructure/database/sql/dialect-execute'
import type { PortableTx, PortableDb } from '@/infrastructure/database/drizzle/db'
import type { Dialect } from '@/infrastructure/database/drizzle/layer'

const automationRuns = resolveDialectSchema(automationRunsPg, automationRunsSqlite)

/**
 * How long a server holds a run without renewing it: four renewals missed.
 * Long enough that a database answering slowly for a while takes no live run
 * from its owner; short enough that a server gone for good leaves its runs to
 * the next one within a minute.
 */
export const RUN_LEASE_MS = 60_000

/** How often a server working on runs renews its hold on them. */
export const RUN_LEASE_RENEW_EVERY_MS = 15_000

/** The statuses of a run a server works on: waiting for a slot, or running. */
export const RUN_UNDER_WAY_STATUSES: readonly string[] = ['running', 'queued']

/**
 * The statuses of a run not yet ended: held back, queued, running or paused.
 * A run in any other status ended, and nothing moves it again.
 */
export const RUN_NOT_ENDED_STATUSES: readonly string[] = [
  ...UNFINISHED_RUN_STATUSES,
  'held',
  'retrying', // never written by the engine; a client may still cancel one
]

/** A run not yet ended, or already in `status`: an ended run is never moved to another. */
export const runNotEndedOr = (status: string) =>
  or(inArray(automationRuns.status, [...RUN_NOT_ENDED_STATUSES]), eq(automationRuns.status, status))

/** A run not yet ended, or one a cancel just ended: the run's own end still lands on it. */
export const runNotEndedOrCancelled = () =>
  inArray(automationRuns.status, [...RUN_NOT_ENDED_STATUSES, 'cancelled'])

/** {@link RUN_LEASE_MS} as a PostgreSQL interval: a constant, so nothing is bound. */
// sql-literal: number -- RUN_LEASE_MS, a module constant: no caller value reaches it
const LEASE_INTERVAL = sql.raw(`interval '${String(RUN_LEASE_MS)} milliseconds'`)

/**
 * When a hold taken now lapses: on PostgreSQL, {@link RUN_LEASE_MS} past the
 * database's `now()`. A SQLite database has one server and no one judges its
 * holds: there, `nowMs` on this server's clock.
 */
const leaseLapse = (nowMs: number): Date | SQL =>
  isSqliteDialect() ? new Date(nowMs + RUN_LEASE_MS) : sql`now() + ${LEASE_INTERVAL}`

/** Now, on the clock holds are written on (see {@link leaseLapse}). */
const holdClockNow = (): Date | SQL => (isSqliteDialect() ? new Date() : sql`now()`)

/** The owner columns of a run the runtime named `owner` works on from `nowMs`. */
export const ownedFromNow = (owner: string, nowMs: number = Date.now()) => ({
  ownerServer: owner,
  leaseUntil: leaseLapse(nowMs),
})

/** The owner columns of a run entering `status`: `owner`'s when under way, none otherwise. */
export const ownedWhenUnderWay = (status: string, owner: string) =>
  RUN_UNDER_WAY_STATUSES.includes(status) ? ownedFromNow(owner) : {}

/** A run whose owner's hold has lapsed, on the clock holds are written on. */
const holdLapsed = () =>
  or(isNull(automationRuns.leaseUntil), lt(automationRuns.leaseUntil, holdClockNow()))

/** A run some live server holds now, on the clock holds are written on. */
export const holdLive = () =>
  and(isNotNull(automationRuns.leaseUntil), gte(automationRuns.leaseUntil, holdClockNow()))

/** What a sweep writes on a run it closes on a shared database: it belongs to no server. */
export const releasedBySweep = { ownerServer: null, leaseUntil: null } as const

/**
 * The under-way runs whose owner, another server, stopped renewing its hold:
 * what the periodic close of lapsed runs closes on a shared database. Never an
 * unowned run, whose fate the boot alone decides.
 */
export const lapsedElsewhere = (name: string) =>
  and(isNotNull(automationRuns.ownerServer), ne(automationRuns.ownerServer, name), holdLapsed())

/**
 * The under-way runs the server named `name` may close as interrupted at its
 * boot on a shared database: an owned run no live server holds, or an unowned
 * run (written by a version that did not own runs) triggered before
 * `startedBefore`. Never one of its own.
 */
export const interruptedOnSharedDatabase = (input: {
  readonly name: string
  readonly startedBefore: Readonly<Date>
}) =>
  or(
    and(
      isNull(automationRuns.ownerServer),
      lt(automationRuns.createdAt, input.startedBefore as Date)
    ),
    lapsedElsewhere(input.name)
  )

/**
 * The running runs the server named `name` may close as stuck on a shared
 * database: its own, unowned ones, and those no live server holds. Another live
 * server's run is that server's to sweep.
 */
export const sweepableOnSharedDatabase = (name: string) =>
  or(isNull(automationRuns.ownerServer), eq(automationRuns.ownerServer, name), holdLapsed())

/**
 * How long until the latest hold among the selected rows lapses, in milliseconds
 * on the clock holds are written on (see {@link leaseLapse}).
 */
const latestLapseIn = () =>
  isSqliteDialect()
    ? sql<unknown>`max(${automationRuns.leaseUntil}) - ${Date.now()}`
    : sql<unknown>`extract(epoch from (max(${automationRuns.leaseUntil}) - now())) * 1000`

/**
 * How long until the latest live hold another server has on an under-way run
 * lapses, in milliseconds on the clock holds are written on; `undefined` when
 * no other server holds one. What a booting server waits before closing the
 * runs of a server that is gone, rather than for the periodic close.
 */
export const untilHeldElsewhereLapse = async (
  db: PortableDb,
  name: string
): Promise<number | undefined> => {
  const [row] = await db
    .select({ ms: latestLapseIn() })
    .from(automationRuns)
    .where(
      and(
        inArray(automationRuns.status, [...RUN_UNDER_WAY_STATUSES]),
        isNotNull(automationRuns.ownerServer),
        ne(automationRuns.ownerServer, name),
        holdLive()
      )
    )
  const ms = Number(row?.ms ?? Number.NaN)
  return Number.isFinite(ms) ? Math.max(0, Math.ceil(ms)) : undefined
}

/** What one renewal found: the runs the server holds, and those a write in flight held. */
export interface RunLeaseRenewal {
  /** Every run the server holds and works on, renewed now or not. */
  readonly held: readonly string[]
  /** Of those, the runs whose row a journaled write in flight holds: not renewed yet. */
  readonly skipped: readonly string[]
}

/** The runs the server named `name` holds and works on. */
const heldBy = (name: string) =>
  and(
    eq(automationRuns.ownerServer, name),
    inArray(automationRuns.status, [...RUN_UNDER_WAY_STATUSES])
  )

/**
 * The renewal on PostgreSQL, one statement: every run the server holds is read,
 * and those whose row is free are renewed. A row a journaled write in flight
 * holds (its fence, `FOR SHARE`, until it commits) is skipped rather than waited
 * for: a renewal that waited on it would renew none of the rows after it, and a
 * peer could close those runs once their holds lapsed. Each row is judged again
 * once locked, so a run a peer closed meanwhile is never renewed.
 */
/** {@link heldBy} as raw PostgreSQL, for the renewals written as one statement. */
const heldByOnPostgres = (name: string) => {
  const underWay = sql.join(
    RUN_UNDER_WAY_STATUSES.map((status) => sql`${status}`),
    sql`, `
  )
  return sql`owner_server = ${name} AND status IN (${underWay})`
}

const renewFreeRowsOnPostgres = (dialect: Dialect, name: string) => {
  const held = heldByOnPostgres(name)
  return sql`WITH held AS (SELECT id FROM ${dialect.sql.systemTableRef('automation_runs')} WHERE ${held}),
    free AS (SELECT id FROM ${dialect.sql.systemTableRef('automation_runs')} WHERE id IN (SELECT id FROM held) AND ${held} FOR NO KEY UPDATE SKIP LOCKED),
    renewed AS (UPDATE ${dialect.sql.systemTableRef('automation_runs')} SET lease_until = now() + ${LEASE_INTERVAL} WHERE id IN (SELECT id FROM free) AND ${held} RETURNING id)
    SELECT held.id AS id, renewed.id IS NOT NULL AS renewed FROM held LEFT JOIN renewed ON renewed.id = held.id`
}

/**
 * Renew, in one statement, the hold of every run the server named `name` works
 * on whose row no write holds now; answers the runs it holds and those it
 * skipped, renewed by {@link renewRunLeaseOnceFree}. Never waits on a row lock.
 * On SQLite (one writer, no row locks, and nobody else to close its runs)
 * every run it holds is renewed, none skipped.
 */
export const renewRunLeases = async (
  db: PortableDb,
  dialect: Dialect,
  name: string,
  nowMs: number
): Promise<RunLeaseRenewal> => {
  if (dialect.sql.singleWriter) {
    const renewed = await db
      .update(automationRuns)
      .set({ leaseUntil: leaseLapse(nowMs) })
      .where(heldBy(name))
      .returning({ id: automationRuns.id })
    return { held: renewed.map((row) => row.id), skipped: [] }
  }
  const rows = await executeRawOn(dialect.kind, db, renewFreeRowsOnPostgres(dialect, name))
  const unrenewed = rows.filter((row) => row['renewed'] !== true).map((row) => String(row['id']))
  // A row the statement did not renew is either held by a write in flight, or was closed
  // (or taken) since its snapshot and failed its judgement once locked: the statement cannot
  // tell the two apart. One read, only then, keeps the ones still held, so a closed run is
  // neither waited for nor counted as held, and is told as taken away in this same tick.
  const stillHeld = unrenewed.length === 0 ? new Set<string>() : await heldNow(db, name, unrenewed)
  const gone = new Set(unrenewed.filter((id) => !stillHeld.has(id)))
  return {
    held: rows.map((row) => String(row['id'])).filter((id) => !gone.has(id)),
    skipped: unrenewed.filter((id) => stillHeld.has(id)),
  }
}

/** Of `ids`, the runs the server named `name` still holds now: a plain read, no lock. */
const heldNow = async (
  db: PortableDb,
  name: string,
  ids: readonly string[]
): Promise<ReadonlySet<string>> =>
  new Set(
    (
      await db
        .select({ id: automationRuns.id })
        .from(automationRuns)
        .where(and(inArray(automationRuns.id, [...ids]), heldBy(name)))
    ).map((row) => row.id)
  )

/**
 * The renewal of run `runId` on PostgreSQL, once the write that holds its row
 * commits. The row is locked first and its lapse computed only then: an UPDATE
 * alone computes its new values before it waits on a row a write merely holds
 * (no new version to re-read), so its lapse would count from the wait's start
 * and a write longer than a hold would leave the run renewed into the past.
 * The lock is queued like the UPDATE's, ahead of a peer's close that came
 * later, and the row is judged again once locked.
 */
const renewOnceFreeOnPostgres = (dialect: Dialect, name: string, runId: string) => {
  const held = heldByOnPostgres(name)
  return sql`WITH free AS (SELECT id FROM ${dialect.sql.systemTableRef('automation_runs')} WHERE id = ${runId} AND ${held} FOR NO KEY UPDATE)
    UPDATE ${dialect.sql.systemTableRef('automation_runs')} SET lease_until = clock_timestamp() + ${LEASE_INTERVAL} WHERE id IN (SELECT id FROM free) AND ${held} RETURNING id`
}

/**
 * Renew the hold of run `runId`, waiting for the write that holds its row to
 * commit: what follows a renewal that skipped it. Its lapse counts from the
 * moment the row is free, not from the wait's start. Answers whether the server
 * named `name` still held it.
 */
export const renewRunLeaseOnceFree = async (
  db: PortableDb,
  dialect: Dialect,
  name: string,
  runId: string
): Promise<boolean> =>
  dialect.sql.singleWriter
    ? (
        await db
          .update(automationRuns)
          .set({ leaseUntil: new Date(Date.now() + RUN_LEASE_MS) })
          .where(and(eq(automationRuns.id, runId), heldBy(name)))
          .returning({ id: automationRuns.id })
      ).length > 0
    : (await executeRawOn(dialect.kind, db, renewOnceFreeOnPostgres(dialect, name, runId))).length >
      0

/**
 * Of `ids`, the runs the server named `name` no longer holds because something
 * else ended or took them: a sweep (which clears the owner), a cancel (maybe
 * made on another server), another server. A run this server ended itself
 * keeps its owner and is never named.
 */
export const runsTakenAway = async (
  db: PortableDb,
  name: string,
  ids: readonly string[]
): Promise<readonly string[]> =>
  ids.length === 0
    ? []
    : (
        await db
          .select({ id: automationRuns.id })
          .from(automationRuns)
          .where(
            and(
              inArray(automationRuns.id, [...ids]),
              or(
                isNull(automationRuns.ownerServer),
                ne(automationRuns.ownerServer, name),
                eq(automationRuns.status, 'cancelled')
              )
            )
          )
      ).map((row) => row.id)

/** A fenced write whose run its runtime no longer owns: thrown out of its transaction, rolling it back. */
export class RunNoLongerOwnedError extends Data.TaggedError('RunNoLongerOwnedError')<{
  readonly runId: string
}> {}

/**
 * The fence of a journaled record write, the first statement of the write's own
 * transaction `tx`: the run must still be owned by the fence's runtime, or the
 * fence is told it lost it and {@link RunNoLongerOwnedError} rolls the write
 * back, changing nothing. A close of the run (a sweep, a peer's boot, a stop)
 * clears its owner, so a write that comes after it is refused here.
 *
 * On PostgreSQL the read holds the run's row (`FOR SHARE`) until the write
 * commits: a close, which updates that row, waits for the write in flight, and
 * the undo it then runs sees the write's entry. Several writes of one run (its
 * branches) share the hold and never wait for one another. A SQLite database
 * runs one write at a time, so its read alone orders them. No fence, nothing read.
 */
export const fenceRunWriteIn = async (
  tx: Readonly<RawSqlRunner>,
  dialect: Dialect,
  fence: RunWriteFenceShape | undefined
): Promise<void> => {
  if (fence === undefined) return
  const runs = dialect.sql.systemTableRef('automation_runs')
  const held = await executeRawOn(
    dialect.kind,
    tx,
    sql`SELECT 1 AS held FROM ${runs} WHERE id = ${fence.runId} AND owner_server = ${fence.owner}${dialect.sql.byEngine(
      { postgres: sql` FOR SHARE`, sqlite: sql`` }
    )}`
  )
  if (held.length > 0) return
  fence.noteLost()
  throw new RunNoLongerOwnedError({ runId: fence.runId })
}

/** {@link fenceRunWriteIn} of the fence in scope, for a write transaction whose body is an Effect. */
export const fenceRunWrite = (tx: Readonly<PortableTx>, dialect: Dialect) =>
  Effect.flatMap(RunWriteFence, (fence) =>
    Effect.tryPromise({
      try: () => fenceRunWriteIn(tx, dialect, fence),
      catch: (cause) => new DatabaseError('A run write was refused by its fence', cause),
    })
  )
