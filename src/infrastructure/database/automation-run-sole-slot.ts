/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The one slot of an automation limited to one run at a time, taken in the
 * database when several servers share it.
 *
 * A server's own semaphore admits one run of such an automation at a time, and
 * stays the first gate: a run waits there without a statement while the slot is
 * busy on its own server. Once through, on a shared PostgreSQL database, the run
 * takes the slot in ONE transaction: a lock on the automation, taken by every
 * server alike (`pg_advisory_xact_lock`, keyed by its name, released with the
 * transaction), then one statement that moves the run from `queued` to
 * `running` with this server as its owner, only when no other run of the
 * automation runs under a live hold (`automation-run-lease.ts`), whichever
 * server or runtime holds it, and no run waits under another server's live hold
 * since before it (arrival order). The judgement is its own statement after the
 * lock, so it reads every run committed before the lock was granted. A run of a
 * server that stopped holds nothing once its hold lapses: nothing waits on it.
 *
 * A hold can also read lapsed while its run is under way: the renewal writes the
 * run's own row, and waits while a write of the run holds that row. So a running
 * run whose hold lapsed still takes the slot while its row is locked: the
 * judgement asks for the row in the renewal's own mode (`FOR NO KEY UPDATE`),
 * skipping a row it cannot have rather than waiting for it, and only a running
 * run whose row it got frees the slot. It asks only for rows whose hold lapsed,
 * so a run renewed on time is never touched; a row it got stays locked until
 * the slot's transaction ends, a moment later.
 *
 * A configuration reload stops the old runtime before the new one boots, so the
 * two never run at once; the new one still honours a run the old one holds,
 * since the hold, not the server, is what is read.
 *
 * When the judgement frees the slot from such a run (its server stopped
 * answering: a crash, a paused container, a host asleep), the claim closes it as
 * interrupted, exactly as a sweep would, in the same transaction and on the row
 * lock the judgement already took; its caller then tells the operators and
 * settles its journal, as after a sweep.
 *
 * Both reads of the judgement go through the `(automation_id, status)` index of
 * the runs table. A SQLite database has one server: its semaphore is the count,
 * and nothing here runs.
 */

import { and, eq, exists, lt, ne, not, or, sql } from 'drizzle-orm'
import { INTERRUPTED_RUN_ERROR } from '@/domain/models/app/automations/automation-run-outcome-service'
import { holdLive, ownedFromNow } from '@/infrastructure/database/automation-run-lease'
import { closeReplacedRuns } from '@/infrastructure/database/automation-run-sweeps'
import {
  isSqliteDialect,
  resolveDialectSchema,
} from '@/infrastructure/database/drizzle/dialect-schema'
import { automationRuns as automationRunsPg } from '@/infrastructure/database/drizzle/schema/automation'
import { automationRuns as automationRunsSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/automation'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import type { PortableDb, PortableTx } from '@/infrastructure/database/drizzle/db'

const automationRuns = resolveDialectSchema(automationRunsPg, automationRunsSqlite)

/** What a claim of the one slot names. */
export interface SoleSlotClaim {
  readonly runId: string
  readonly automationName: string
  readonly admittedAt: Date
  /** Wait behind a run another server queued earlier (arrival order). */
  readonly respectQueued: boolean
}

/** The lock every server takes on the automation `name` before judging its slot. */
const soleSlotLockKey = (name: string): string => `sovrium:automation-slot:${name}`

/** The automation of the run `runId`, as a scalar subquery. */
const automationOfRun = (db: PortableDb | PortableTx, runId: string) =>
  sql`(${db
    .select({ value: automationRuns.automationId })
    .from(automationRuns)
    .where(eq(automationRuns.id, runId))})`

/** A run that arrived before the run `runId`: earlier, or at the same instant with a smaller id. */
const arrivedBefore = (db: PortableDb | PortableTx, runId: string) => {
  const createdAt = sql`(${db
    .select({ value: automationRuns.createdAt })
    .from(automationRuns)
    .where(eq(automationRuns.id, runId))})`
  return or(
    lt(automationRuns.createdAt, createdAt),
    and(eq(automationRuns.createdAt, createdAt), lt(automationRuns.id, runId))
  )
}

/** The other runs of the run `runId`'s automation. */
const otherRunsOf = (db: PortableDb | PortableTx, runId: string) =>
  and(eq(automationRuns.automationId, automationOfRun(db, runId)), ne(automationRuns.id, runId))

/**
 * The other running runs of the claim's automation whose hold lapsed and whose
 * row is free: each locked as the renewal locks it (`FOR NO KEY UPDATE`), never
 * waited for (`SKIP LOCKED`). PostgreSQL only.
 */
const lapsedAndFree = (db: PortableDb | PortableTx, claim: SoleSlotClaim) =>
  sql`(${db
    .select({ id: automationRuns.id })
    .from(automationRuns)
    .where(
      and(otherRunsOf(db, claim.runId), eq(automationRuns.status, 'running'), not(holdLive()))
    )} FOR NO KEY UPDATE SKIP LOCKED)`

/**
 * On PostgreSQL, whether another running run whose hold lapsed has its row
 * locked: a write of it is under way, so the run is not abandoned. A SQLite
 * database has one server and no row locks: nothing is asked.
 */
const lapsedButLocked = (db: PortableDb | PortableTx, claim: SoleSlotClaim) =>
  isSqliteDialect()
    ? undefined
    : exists(
        db
          .select({ one: sql`1` })
          .from(automationRuns)
          .where(
            and(
              otherRunsOf(db, claim.runId),
              eq(automationRuns.status, 'running'),
              not(holdLive()),
              sql`${automationRuns.id} NOT IN ${lapsedAndFree(db, claim)}`
            )
          )
      )

/**
 * Whether the slot of the run `runId`'s automation is taken by another run: one
 * running under a live hold, or (with `respectQueued`) one another server than
 * `owner` queued before it, still held; or, on PostgreSQL, one running whose
 * hold lapsed while its row stays locked.
 */
const slotTaken = (db: PortableDb | PortableTx, claim: SoleSlotClaim, owner: string) =>
  or(
    exists(
      db
        .select({ one: sql`1` })
        .from(automationRuns)
        .where(
          and(
            otherRunsOf(db, claim.runId),
            holdLive(),
            claim.respectQueued
              ? or(
                  eq(automationRuns.status, 'running'),
                  and(
                    eq(automationRuns.status, 'queued'),
                    ne(automationRuns.ownerServer, owner),
                    arrivedBefore(db, claim.runId)
                  )
                )
              : eq(automationRuns.status, 'running')
          )
        )
    ),
    lapsedButLocked(db, claim)
  )

/**
 * On PostgreSQL, the ids of the other running runs of the claim's automation
 * whose hold lapsed, space-separated, read in the claim's own snapshot. When the
 * claim moved its run, each of them is a row its judgement locked (one it could
 * not lock would have kept the slot taken): the runs it replaces. Always null on
 * SQLite, whose one server has no hold to judge.
 */
const lapsedRunningIds = (db: PortableDb | PortableTx, claim: SoleSlotClaim) =>
  isSqliteDialect()
    ? sql<string | null>`null`
    : sql<string | null>`(${db
        .select({ ids: sql`string_agg(${automationRuns.id}::text, ' ')` })
        .from(automationRuns)
        .where(
          and(otherRunsOf(db, claim.runId), eq(automationRuns.status, 'running'), not(holdLive()))
        )})`

/** A run a claim of the slot replaced, closed in the claim's transaction. */
export interface ReplacedRun {
  readonly id: string
  readonly triggerName: string | null
}

/** What a claim answers: whether the run moved, and the runs it replaced. */
export interface SoleSlotClaimRow {
  readonly claimed: boolean
  readonly replaced: readonly ReplacedRun[]
}

/**
 * Move the run to `running` under `owner` when its slot is free. A running run
 * whose hold lapsed and whose row the judgement got is the run it replaces: on
 * PostgreSQL it is closed as interrupted in the same transaction, on the row
 * lock the judgement took, so two runs never read under way at once and its
 * stalled server finds it closed. One statement more, only then.
 */
export const claimSoleSlotRow = async (
  db: PortableDb | PortableTx,
  claim: SoleSlotClaim,
  owner: string
): Promise<SoleSlotClaimRow> => {
  const [moved] = await db
    .update(automationRuns)
    .set({ status: 'running', startedAt: claim.admittedAt, ...ownedFromNow(owner) })
    .where(
      and(
        eq(automationRuns.id, claim.runId),
        eq(automationRuns.status, 'queued'),
        not(slotTaken(db, claim, owner))
      )
    )
    .returning({
      id: automationRuns.id,
      replaced: lapsedRunningIds(db, claim),
    })
  if (moved === undefined) return { claimed: false, replaced: [] }
  const ids = (moved.replaced ?? '').split(' ').filter((id) => id !== '')
  if (ids.length === 0) return { claimed: true, replaced: [] }
  const closed = await closeReplacedRuns(db as PortableDb, { ids, error: INTERRUPTED_RUN_ERROR })
  return {
    claimed: true,
    replaced: closed.map((run) => ({ id: run.id, triggerName: run.triggerName })),
  }
}

/**
 * Hold the lock on the slot of the automation `name` until the transaction of
 * `tx` ends: PostgreSQL only, the one engine several servers share.
 */
export const lockSoleSlot = async (tx: PortableTx, name: string): Promise<void> => {
  await executeRawOn(
    'postgres',
    tx,
    sql`SELECT pg_advisory_xact_lock(hashtextextended(${soleSlotLockKey(name)}, 0))`
  )
}
