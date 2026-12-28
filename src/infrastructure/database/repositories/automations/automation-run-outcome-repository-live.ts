/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { and, asc, desc, eq, gt, gte, inArray, isNull, lt, or, sql } from 'drizzle-orm'
import { Effect } from 'effect'
import {
  AutomationRunOutcomeDatabaseError,
  AutomationRunOutcomeRepository,
} from '@/application/ports/repositories/automations/automation-run-outcome-repository'
import { RunOwner, type RunOwnerShape } from '@/application/ports/services/run-owner'
import { toFiniteCount } from '@/domain/kernel/sql/count-coercion'
import {
  FINAL_FAILURE_RUN_STATUSES,
  INTERRUPTED_RUN_ERROR,
  STREAK_TERMINAL_RUN_STATUSES,
  type FinalFailure,
} from '@/domain/models/app/automations/automation-run-outcome-service'
import { untilHeldElsewhereLapse } from '@/infrastructure/database/automation-run-lease'
import {
  closeLapsedRuns,
  closeOrphans,
  closeOwnRunsAtStop,
  closeStuckRuns,
  nameClosedRuns,
  ownRunsUnderWay,
} from '@/infrastructure/database/automation-run-sweeps'
import { selectStreakRuns } from '@/infrastructure/database/automation-streak-runs'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
import {
  layerOverDatabaseWith,
  type MembersOverDatabaseWith,
} from '@/infrastructure/database/drizzle/layer'
import {
  automationDefinitions as automationDefinitionsPg,
  automationRuns as automationRunsPg,
} from '@/infrastructure/database/drizzle/schema/automation'
import {
  automationDefinitions as automationDefinitionsSqlite,
  automationRuns as automationRunsSqlite,
} from '@/infrastructure/database/drizzle/schema-sqlite/automation'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'
import { withPromiseTransaction } from '@/infrastructure/database/transaction'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

const automationDefinitions = resolveDialectSchema(
  automationDefinitionsPg,
  automationDefinitionsSqlite
)
const automationRuns = resolveDialectSchema(automationRunsPg, automationRunsSqlite)

/** Wrap a DB promise, adapting failures to AutomationRunOutcomeDatabaseError. */
const wrap = makeDbWrap((cause) => new AutomationRunOutcomeDatabaseError({ cause }))

/** Started after `instant`, or never started and created after it. */
const startedAfterInstant = (instant: Readonly<Date>) =>
  or(
    gt(automationRuns.startedAt, instant),
    and(isNull(automationRuns.startedAt), gt(automationRuns.createdAt, instant))
  )

/** Runs created in `[from, to)`. */
const createdBetween = (from: Readonly<Date>, to: Readonly<Date>) =>
  and(gte(automationRuns.createdAt, from as Date), lt(automationRuns.createdAt, to as Date))

/** `1` for each row matching `condition`, summed — portable across both engines. */
// drizzle's `SQL` is a class carrying its own methods; `Readonly<SQL>` drops them.
const countWhere = (condition: ReturnType<typeof and>) =>
  sql<unknown>`sum(case when ${condition} then 1 else 0 end)`

/** Group the window's runs by automation, in the database. */
const tallyRuns = async (db: PortableDb, from: Readonly<Date>, to: Readonly<Date>) => {
  const rows = await db
    .select({
      automationName: automationDefinitions.name,
      runs: sql<unknown>`count(*)`,
      failed: countWhere(inArray(automationRuns.status, [...FINAL_FAILURE_RUN_STATUSES])),
      timedOut: countWhere(eq(automationRuns.status, 'timed-out')),
      interrupted: countWhere(
        and(eq(automationRuns.status, 'failed'), eq(automationRuns.error, INTERRUPTED_RUN_ERROR))
      ),
    })
    .from(automationRuns)
    .innerJoin(automationDefinitions, eq(automationDefinitions.id, automationRuns.automationId))
    .where(createdBetween(from, to))
    .groupBy(automationDefinitions.name)
  // Counts reach JS as numbers on SQLite and as strings on PostgreSQL (`int8`),
  // so every one goes through the shared coercion.
  return rows.map((row) => ({
    automationName: row.automationName,
    runs: toFiniteCount(row.runs),
    failed: toFiniteCount(row.failed),
    timedOut: toFiniteCount(row.timedOut),
    interrupted: toFiniteCount(row.interrupted),
  }))
}

export const runOutcomeMembers: MembersOverDatabaseWith<
  typeof AutomationRunOutcomeRepository,
  RunOwnerShape
> = {
  failOrphanedRuns:
    (db, dialect, owner) =>
    ({ startedBefore, error }) =>
      wrap(async () =>
        nameClosedRuns(
          db,
          await closeOrphans(db, {
            singleWriter: dialect.sql.singleWriter,
            startedBefore,
            error,
            owner: owner.name,
          })
        )
      ),

  failLapsedRuns:
    (db, dialect, owner) =>
    ({ error }) =>
      wrap(async () =>
        nameClosedRuns(
          db,
          await closeLapsedRuns(db, {
            singleWriter: dialect.sql.singleWriter,
            error,
            owner: owner.name,
          })
        )
      ),

  ownRunsUnderWay: (db) => (input) =>
    wrap(async () => nameClosedRuns(db, await ownRunsUnderWay(db, input))),

  closeOwnRunsAtStop: (db) => (input) =>
    withPromiseTransaction(
      db,
      (tx) => closeOwnRunsAtStop(tx, input),
      (cause) => new AutomationRunOutcomeDatabaseError({ cause })
    ).pipe(
      Effect.flatMap(({ settled, closed }) =>
        wrap(async () => ({
          settled: await nameClosedRuns(db, settled),
          closed: await nameClosedRuns(db, closed),
        }))
      )
    ),

  untilHeldElsewhereLapse: (db, dialect, owner) =>
    dialect.sql.singleWriter
      ? Effect.undefined
      : wrap(() => untilHeldElsewhereLapse(db, owner.name)),

  timeOutStuckRuns: (db, dialect, owner) => (input) =>
    wrap(() =>
      closeStuckRuns(db, { singleWriter: dialect.sql.singleWriter, owner: owner.name }, input)
    ),

  listFinalFailures:
    (db) =>
    ({ from, to, automationName }) =>
      wrap(async () => {
        const rows = await db
          .select({
            id: automationRuns.id,
            automationName: automationDefinitions.name,
            completedAt: automationRuns.completedAt,
            error: automationRuns.error,
          })
          .from(automationRuns)
          .innerJoin(
            automationDefinitions,
            eq(automationDefinitions.id, automationRuns.automationId)
          )
          .where(
            and(
              inArray(automationRuns.status, [...FINAL_FAILURE_RUN_STATUSES]),
              gte(automationRuns.completedAt, from),
              lt(automationRuns.completedAt, to),
              ...(automationName === undefined
                ? []
                : [eq(automationDefinitions.name, automationName)])
            )
          )
          .orderBy(asc(automationRuns.completedAt))
        return rows.flatMap((row): readonly FinalFailure[] =>
          row.completedAt instanceof Date ? [{ ...row, completedAt: row.completedAt }] : []
        )
      }),

  findFirstCompletedAfter:
    (db) =>
    ({ automationName, after }) =>
      wrap(async () => {
        const rows = await db
          .select({ completedAt: automationRuns.completedAt })
          .from(automationRuns)
          .innerJoin(
            automationDefinitions,
            eq(automationDefinitions.id, automationRuns.automationId)
          )
          .where(
            and(
              eq(automationDefinitions.name, automationName),
              eq(automationRuns.status, 'completed'),
              gt(automationRuns.completedAt, after)
            )
          )
          .orderBy(asc(automationRuns.completedAt))
          .limit(1)
        const first = rows[0]?.completedAt
        return first instanceof Date ? first : undefined
      }),

  listRecentEndedStatuses:
    (db) =>
    ({ automationName, limit, startedAfter }) =>
      wrap(async () => {
        const rows = await db
          .select({ status: automationRuns.status })
          .from(automationRuns)
          .innerJoin(
            automationDefinitions,
            eq(automationDefinitions.id, automationRuns.automationId)
          )
          .where(
            and(
              eq(automationDefinitions.name, automationName),
              inArray(automationRuns.status, [...STREAK_TERMINAL_RUN_STATUSES]),
              ...(startedAfter === undefined ? [] : [startedAfterInstant(startedAfter)])
            )
          )
          // A run closed while still queued was never stamped: it sorts by when
          // it was created, like everywhere else a missing start is read.
          .orderBy(desc(sql`coalesce(${automationRuns.startedAt}, ${automationRuns.createdAt})`))
          .limit(limit)
        return rows.map((row) => row.status)
      }),

  listStreakRuns: (db) => (input) => wrap(() => selectStreakRuns(db, input)),

  countRunsByAutomationBetween:
    (db) =>
    ({ from, to }) =>
      wrap(() => tallyRuns(db, from, to)),

  findLastFailureError:
    (db) =>
    ({ automationName, from, to }) =>
      wrap(async () => {
        const rows = await db
          .select({ id: automationRuns.id, error: automationRuns.error })
          .from(automationRuns)
          .innerJoin(
            automationDefinitions,
            eq(automationDefinitions.id, automationRuns.automationId)
          )
          .where(
            and(
              eq(automationDefinitions.name, automationName),
              inArray(automationRuns.status, [...FINAL_FAILURE_RUN_STATUSES]),
              createdBetween(from, to)
            )
          )
          .orderBy(desc(automationRuns.createdAt))
          .limit(1)
        const [last] = rows
        return typeof last?.error === 'string' && last.error !== ''
          ? { id: last.id, error: last.error }
          : undefined
      }),
}

/**
 * Automation Run Outcome Repository Implementation (Drizzle).
 *
 * Every timestamp goes through the dialect's own column mapping, so the same
 * `Date` compares correctly against `timestamptz` on PostgreSQL and against
 * epoch milliseconds on SQLite.
 */
export const AutomationRunOutcomeRepositoryLive = layerOverDatabaseWith(
  AutomationRunOutcomeRepository,
  RunOwner,
  runOutcomeMembers
)
