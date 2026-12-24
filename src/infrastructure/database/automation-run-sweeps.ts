/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The sweeps that close runs nothing will finish: the runs a stopped server left
 * `running` or `queued` (closed `failed` as interrupted, at a server's boot and,
 * on a shared database, periodically once their owner's hold lapsed), and the
 * runs still `running` past their timeout (closed `timed-out`). Which of them a
 * server may close on a database it shares with others is
 * `automation-run-lease.ts`'s; a run closed there belongs to no server after.
 */

import { and, eq, inArray, isNull, lt, not, notInArray, notLike, or, sql } from 'drizzle-orm'
import {
  holdLive,
  interruptedOnSharedDatabase,
  lapsedElsewhere,
  releasedBySweep,
  RUN_UNDER_WAY_STATUSES,
  sweepableOnSharedDatabase,
} from '@/infrastructure/database/automation-run-lease'
import {
  isSqliteDialect,
  resolveDialectSchema,
} from '@/infrastructure/database/drizzle/dialect-schema'
import {
  automationDefinitions as automationDefinitionsPg,
  automationDelayedSteps as automationDelayedStepsPg,
  automationRuns as automationRunsPg,
} from '@/infrastructure/database/drizzle/schema/automation'
import {
  automationDefinitions as automationDefinitionsSqlite,
  automationDelayedSteps as automationDelayedStepsSqlite,
  automationRuns as automationRunsSqlite,
} from '@/infrastructure/database/drizzle/schema-sqlite/automation'
import { awaitsNoStart } from '@/infrastructure/database/repositories/automations/config-apply-repository-live'
import { ofThisProcessPattern } from '@/infrastructure/process/server-life'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'
import type { SQL } from 'drizzle-orm'

const automationDefinitions = resolveDialectSchema(
  automationDefinitionsPg,
  automationDefinitionsSqlite
)
const automationDelayedSteps = resolveDialectSchema(
  automationDelayedStepsPg,
  automationDelayedStepsSqlite
)
const automationRuns = resolveDialectSchema(automationRunsPg, automationRunsSqlite)

/**
 * A run predates `instant` when it was TRIGGERED before it: `created_at` is the
 * trigger instant and never moves. Its start is deliberately not read — a run
 * this server created may carry an old `started_at` and is still this server's
 * to finish or to sweep as stuck, never an interruption.
 */
const predates = (instant: Readonly<Date>) => lt(automationRuns.createdAt, instant)

/**
 * The runs with a delayed step still `waiting`, which a restart must not close.
 * Inert today — nothing writes `automation_delayed_steps` — and kept for the
 * day delayed steps are resumed from the database (see the port).
 */
const resumableRunIds = (db: PortableDb) =>
  db
    .select({ runId: automationDelayedSteps.runId })
    .from(automationDelayedSteps)
    .where(eq(automationDelayedSteps.status, 'waiting'))

/** An orphaned row just closed. */
interface ClosedOrphan {
  readonly id: string
  readonly automationId: string
  readonly triggerName: string | null
}

/** What a close answers of each row: its id, its automation's id, its trigger's name. */
const closedOrphanColumns = {
  id: automationRuns.id,
  automationId: automationRuns.automationId,
  triggerName: automationRuns.triggerName,
}

/** The under-way rows `which` names that a close as interrupted moves: none resumable or marked. */
const interruptible = (db: PortableDb, which: SQL | undefined) =>
  and(
    inArray(automationRuns.status, [...RUN_UNDER_WAY_STATUSES]),
    which,
    notInArray(automationRuns.id, resumableRunIds(db)),
    awaitsNoStart(db)
  )

/** The rows `where` names no transaction holds, locked, never waited for (PostgreSQL): read
 *  as an array, once per statement, where `IN (…)` may be a semi-join locking again per row. */
const freeRowsOf = (db: PortableDb, where: SQL | undefined) =>
  isSqliteDialect()
    ? undefined
    : sql`${automationRuns.id} = ANY (ARRAY(${db
        .select({ id: automationRuns.id })
        .from(automationRuns)
        .where(where)} FOR NO KEY UPDATE SKIP LOCKED))`

/**
 * Close the under-way rows `which` names as interrupted, answering them. A run
 * closed here belongs to no server after, on either engine: the server still
 * running it learns it lost it, and that server's stop never counts it among
 * the runs it closed itself ({@link closeOwnRunsAtStop}). With `skipLocked`, a
 * locked row is not waited for ({@link freeRowsOf}).
 */
const closeInterrupted = async (
  db: PortableDb,
  input: { readonly which: SQL | undefined; readonly error: string; readonly skipLocked?: boolean }
) => {
  const where = interruptible(db, input.which)
  return (await db
    .update(automationRuns)
    .set({ status: 'failed', error: input.error, completedAt: new Date(), ...releasedBySweep })
    .where(input.skipLocked === true ? and(where, freeRowsOf(db, where)) : where)
    .returning(closedOrphanColumns)) as ReadonlyArray<ClosedOrphan>
}

/**
 * A run no runtime of THIS process owns: unowned, or owned by a runtime of an
 * earlier process. One process at a time runs a SQLite database, so such an
 * owner cannot be alive; another runtime of this process (the in-process E2E
 * harness, a library embed) may be, and its runs are its own to close.
 */
const ownedByNoRuntimeOfThisProcess = () =>
  or(
    isNull(automationRuns.ownerServer),
    notLike(automationRuns.ownerServer, ofThisProcessPattern())
  )

/**
 * Close the orphaned rows, answering their ids, automation ids and trigger names.
 * A queued run an opening or a configuration apply still marks is spared: it is started next.
 * One process runs a SQLite database: every run triggered before the boot that no
 * runtime of this process owns is orphaned, so a lone server restarting closes
 * its earlier life's runs at once, and a second runtime booting in the same
 * process spares the first's. On a shared database, only a run no live server
 * holds is (`automation-run-lease.ts`); never one of `owner`'s, the runtime booting.
 */
export const closeOrphans = (
  db: PortableDb,
  input: {
    readonly singleWriter: boolean
    readonly startedBefore: Readonly<Date>
    readonly error: string
    readonly owner: string
  }
) =>
  closeInterrupted(db, {
    which: input.singleWriter
      ? and(predates(input.startedBefore), ownedByNoRuntimeOfThisProcess())
      : interruptedOnSharedDatabase({ name: input.owner, startedBefore: input.startedBefore }),
    error: input.error,
    skipLocked: !input.singleWriter,
  })

/**
 * Close the under-way rows another server left once its hold on them lapsed:
 * the periodic close of a shared database. Nothing on a SQLite database, whose
 * one server closes at its boot every run it did not start: there, a run
 * triggered before the boot may since be this server's own, claimed after it.
 */
export const closeLapsedRuns = async (
  db: PortableDb,
  input: { readonly singleWriter: boolean; readonly error: string; readonly owner: string }
): Promise<ReadonlyArray<ClosedOrphan>> =>
  input.singleWriter
    ? []
    : closeInterrupted(db, { which: lapsedElsewhere(input.owner), ...input, skipLocked: true })

/**
 * Close as interrupted the running runs `ids` whose hold lapsed, which a claim of
 * a limit-1 slot replaces, in the claim's transaction `tx` that locked them.
 */
export const closeReplacedRuns = (
  tx: PortableDb,
  input: { readonly ids: readonly string[]; readonly error: string }
) =>
  closeInterrupted(tx, {
    which: and(
      inArray(automationRuns.id, [...input.ids]),
      eq(automationRuns.status, 'running'),
      not(holdLive())
    ),
    error: input.error,
  })

/** The rows the server named `owner` owns: a name is drawn per boot, so no other server's. */
const ownedBy = (owner: string) => eq(automationRuns.ownerServer, owner)

/**
 * The under-way rows the server named `owner` still holds, but those in
 * `except` (runs it executes still): what its stop closes once their journals
 * are settled ({@link closeOwnRunsAtStop}).
 */
export const ownRunsUnderWay = async (
  db: PortableDb,
  input: { readonly owner: string; readonly except: readonly string[] }
) =>
  (await db
    .select(closedOrphanColumns)
    .from(automationRuns)
    .where(
      interruptible(
        db,
        and(
          ownedBy(input.owner),
          input.except.length === 0 ? undefined : notInArray(automationRuns.id, [...input.except])
        )
      )
    )) as ReadonlyArray<ClosedOrphan>

/**
 * At the stop of the server named `owner` (read at its own boot: several servers
 * can live in one process), through one transaction `tx`: of the runs it stopped,
 * those their own guard closed as interrupted, released (`settled`); then each
 * run of `closing` it still holds under way (one queued here, one whose fiber did
 * not exit in time, its journal already settled), closed as interrupted and
 * released (`closed`). Safe on any database: the owner is this life's own name,
 * so no judgement of a hold is needed. A run something else closed first was
 * released by it and is in neither list, so it is never told twice.
 */
export const closeOwnRunsAtStop = async (
  tx: PortableDb,
  input: {
    readonly stopped: readonly string[]
    readonly closing: readonly string[]
    readonly owner: string
    readonly error: string
  }
) => {
  const settled =
    input.stopped.length === 0
      ? []
      : ((await tx
          .update(automationRuns)
          .set(releasedBySweep)
          .where(
            and(
              inArray(automationRuns.id, [...input.stopped]),
              ownedBy(input.owner),
              eq(automationRuns.status, 'failed'),
              eq(automationRuns.error, input.error)
            )
          )
          .returning(closedOrphanColumns)) as ReadonlyArray<ClosedOrphan>)
  const closed =
    input.closing.length === 0
      ? []
      : await closeInterrupted(tx, {
          which: and(ownedBy(input.owner), inArray(automationRuns.id, [...input.closing])),
          error: input.error,
        })
  return { settled, closed }
}

/** Name each closed run by its definition, in one read. */
export const nameClosedRuns = async (db: PortableDb, closed: ReadonlyArray<ClosedOrphan>) => {
  if (closed.length === 0) return []
  const definitions = await db
    .select({ id: automationDefinitions.id, name: automationDefinitions.name })
    .from(automationDefinitions)
    .where(
      inArray(
        automationDefinitions.id,
        closed.map((run) => run.automationId)
      )
    )
  const names = new Map(definitions.map((definition) => [definition.id, definition.name]))
  return closed.map((run) => ({
    id: run.id,
    automationName: names.get(run.automationId) ?? '',
    triggerName: run.triggerName,
  }))
}

/** A run's start as a `Date`: `started_at`, or `created_at` when it was never stamped. */
const startOf = (row: {
  readonly startedAt: Date | null
  readonly createdAt: Date | null
}): Readonly<Date> | undefined =>
  row.startedAt instanceof Date
    ? row.startedAt
    : row.createdAt instanceof Date
      ? row.createdAt
      : undefined

/** On a shared database, the runs the stuck sweep of `owner` may close; on one server's, all. */
const sweepableHere = (singleWriter: boolean, owner: string) =>
  singleWriter ? [] : [sweepableOnSharedDatabase(owner)]

/**
 * Close one stuck run, unless it finished meanwhile or, on a shared database, its
 * owner renewed its hold since it was read or its row is held now (a later sweep's);
 * answers whether it was closed. The run belongs to no server after, on either
 * engine: a journaled write its fiber still makes is refused by its fence.
 */
const closeStuckRun = async (
  db: PortableDb,
  run: { readonly id: string; readonly start: Readonly<Date> },
  close: {
    readonly error: string
    readonly now: Readonly<Date>
    readonly singleWriter: boolean
    readonly owner: string
  }
): Promise<boolean> => {
  const { error, now } = close
  const stuck = and(
    eq(automationRuns.id, run.id),
    eq(automationRuns.status, 'running'),
    ...sweepableHere(close.singleWriter, close.owner)
  )
  const closed = await db
    .update(automationRuns)
    .set({
      status: 'timed-out',
      error,
      completedAt: now as Date,
      durationMs: Math.max(0, now.getTime() - run.start.getTime()),
      ...releasedBySweep,
    })
    .where(and(stuck, freeRowsOf(db, stuck)))
    .returning({ id: automationRuns.id })
  return closed.length > 0
}

/** The `running` rows a stuck sweep of `owner` may close (see the module header). */
const runningRows = (db: PortableDb, singleWriter: boolean, owner: string) =>
  db
    .select({
      id: automationRuns.id,
      automationName: automationDefinitions.name,
      triggerName: automationRuns.triggerName,
      startedAt: automationRuns.startedAt,
      createdAt: automationRuns.createdAt,
    })
    .from(automationRuns)
    .innerJoin(automationDefinitions, eq(automationDefinitions.id, automationRuns.automationId))
    .where(
      and(
        eq(automationRuns.status, 'running'),
        notInArray(automationRuns.id, resumableRunIds(db)),
        ...sweepableHere(singleWriter, owner)
      )
    )

/**
 * Find the `running` rows past their automation's cutoff, then close each one. On a
 * shared database, another live server's run is left to that server's own sweep.
 */
export const closeStuckRuns = async (
  db: PortableDb,
  sweeper: { readonly singleWriter: boolean; readonly owner: string },
  input: {
    readonly cutoffs: ReadonlyArray<{
      readonly automationName: string
      readonly startedBefore: Readonly<Date>
    }>
    readonly defaultStartedBefore: Readonly<Date>
    readonly error: string
  }
) => {
  const { singleWriter, owner } = sweeper
  const rows = await runningRows(db, singleWriter, owner)
  const cutoffByName = new Map(
    input.cutoffs.map((cutoff) => [cutoff.automationName, cutoff.startedBefore.getTime()])
  )
  const stuck = rows.flatMap((row) => {
    const start = startOf(row)
    const cutoff = cutoffByName.get(row.automationName) ?? input.defaultStartedBefore.getTime()
    return start !== undefined && start.getTime() < cutoff
      ? [{ id: row.id, automationName: row.automationName, triggerName: row.triggerName, start }]
      : []
  })
  const now = new Date()
  // One row at a time: a sweep closes a handful of rows at most, and a serial
  // chain holds one pooled connection rather than one per stuck run.
  const closed = await stuck.reduce<Promise<ReadonlyArray<(typeof stuck)[number]>>>(
    async (previous, run) => {
      const done = await previous
      const close = { error: input.error, now, singleWriter, owner }
      return (await closeStuckRun(db, run, close)) ? [...done, run] : done
    },
    Promise.resolve([])
  )
  return closed.map((run) => ({
    id: run.id,
    automationName: run.automationName,
    triggerName: run.triggerName,
  }))
}
