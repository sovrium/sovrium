/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The erasure index of automation runs (`system.automation_run_refs`): writing
 * the records a run read, and dropping what an ended run of a lighter history
 * keeps no longer.
 *
 * A run a caller waited for may hand its refs to that caller before it drops
 * them: the caller keeps whatever the called run returned, so it must stay
 * indexed against the records that value came from. The hand-over and the drop
 * are one transaction, so the refs are never in neither run.
 */

import { and, eq, inArray, notInArray } from 'drizzle-orm'
import {
  HELD_ROW_REF,
  INDEXED_REF,
  INDEXED_UP_TO_REF,
} from '@/domain/models/app/automations/run-named-people-service'
import {
  readWithheld,
  storedWithheldOf,
  wordOf,
} from '@/domain/models/app/automations/run-withheld-values-service'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
import {
  automationRuns as automationRunsPg,
  automationRunSteps as automationRunStepsPg,
} from '@/infrastructure/database/drizzle/schema/automation'
import { automationRunRefs as automationRunRefsPg } from '@/infrastructure/database/drizzle/schema/automation-run-refs'
import {
  automationRuns as automationRunsSqlite,
  automationRunSteps as automationRunStepsSqlite,
} from '@/infrastructure/database/drizzle/schema-sqlite/automation'
import { automationRunRefs as automationRunRefsSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/automation-run-refs'
import { refsUnlessAsked, unlessCallHeld } from './automation-run-held-calls'
import type {
  RunRefsHandOver,
  RunRefsToIndex,
} from '@/application/ports/repositories/automations/automation-run-refs'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

const automationRuns = resolveDialectSchema(automationRunsPg, automationRunsSqlite)
const automationRunSteps = resolveDialectSchema(automationRunStepsPg, automationRunStepsSqlite)
const automationRunRefs = resolveDialectSchema(automationRunRefsPg, automationRunRefsSqlite)

/** The marks a run keeps to itself: never handed to another run, nor read as a record. */
const OWN_MARKS = ['', INDEXED_REF, HELD_ROW_REF, INDEXED_UP_TO_REF]

/** How many refs one insert binds: three parameters each, well inside both engines' limit. */
const REFS_PER_INSERT = 500

/** Insert the refs `rows`, those already there kept as they are, however many they are. */
const insertRows = async (
  db: PortableDb,
  rows: readonly {
    readonly runId: string
    readonly tableName: string
    readonly recordId: string
  }[]
): Promise<void> => {
  for (let at = 0; at < rows.length; at += REFS_PER_INSERT)
    await db
      .insert(automationRunRefs)
      .values(rows.slice(at, at + REFS_PER_INSERT))
      .onConflictDoNothing()
}

/**
 * Index the records a run read and the people its trigger names, its own and
 * those the runs its synchronous calls started hold. With `marked`, a run that
 * says what it read, even nothing, is marked as indexed, so the run sweep never
 * reads it again (`automation-run-people-index.ts`); a caller handed the refs
 * of a run it waited for is not, having said nothing of its own yet. A ref
 * already there is kept as it is, so a run finalised twice indexes nothing twice.
 */
export const insertRunRefs = async (
  db: PortableDb,
  runId: string,
  input: RunRefsToIndex,
  options: { readonly marked: boolean } = { marked: false }
): Promise<void> => {
  const own = [
    ...(input.refs ?? []),
    ...(options.marked && input.refs !== undefined ? [{ table: INDEXED_REF, record: '' }] : []),
  ].map((ref) => ({ runId, tableName: ref.table, recordId: ref.record }))
  const inherited =
    input.refsFromRuns === undefined || input.refsFromRuns.length === 0
      ? []
      : await db
          .select({ tableName: automationRunRefs.tableName, recordId: automationRunRefs.recordId })
          .from(automationRunRefs)
          .where(inArray(automationRunRefs.runId, [...input.refsFromRuns]))
  const rows = [
    ...own,
    ...inherited
      .filter((ref) => !OWN_MARKS.includes(ref.tableName))
      .map((ref) => ({ runId, tableName: ref.tableName, recordId: ref.recordId })),
  ]
  await insertRows(db, rows)
}

/**
 * The records the runs `runIds` indexed, each once: what a run hands to the
 * run it feeds, read while those runs still hold them.
 */
export const readRunRefsOn = async (
  db: PortableDb,
  runIds: readonly string[]
): Promise<readonly { readonly table: string; readonly record: string }[]> => {
  if (runIds.length === 0) return []
  const rows = await db
    .selectDistinct({
      tableName: automationRunRefs.tableName,
      recordId: automationRunRefs.recordId,
    })
    .from(automationRunRefs)
    .where(
      and(
        inArray(automationRunRefs.runId, [...runIds]),
        notInArray(automationRunRefs.tableName, OWN_MARKS)
      )
    )
  return rows.map((row) => ({ table: row.tableName, record: row.recordId }))
}

/** Whether the run's row is there: a hand-over to a run that is gone writes nothing. */
const runExists = async (db: PortableDb, runId: string): Promise<boolean> =>
  (
    await db
      .select({ id: automationRuns.id })
      .from(automationRuns)
      .where(eq(automationRuns.id, runId))
      .limit(1)
  ).length > 0

/** Index `refs` against the run `toRunId`, when its row is still there. */
export const handRefsTo = async (
  db: PortableDb,
  toRunId: string,
  refs: RunRefsToIndex
): Promise<void> => {
  if (await runExists(db, toRunId)) await insertRunRefs(db, toRunId, refs)
}

/** Copy every ref `fromRunId` indexed to `toRunId` (the run that waited for it), when there. */
const copyRefs = async (db: PortableDb, fromRunId: string, toRunId: string): Promise<void> => {
  if (!(await runExists(db, toRunId))) return
  const rows = await db
    .select({ tableName: automationRunRefs.tableName, recordId: automationRunRefs.recordId })
    .from(automationRunRefs)
    .where(
      and(
        eq(automationRunRefs.runId, fromRunId),
        notInArray(automationRunRefs.tableName, OWN_MARKS)
      )
    )
  await insertRows(
    db,
    rows.map((row) => ({ runId: toRunId, ...row }))
  )
}

/** Hand the caller that waited for the run what it indexed, and what it read and never indexed. */
const handOver = async (
  db: PortableDb,
  runId: string,
  options: RunRefsHandOver | undefined
): Promise<void> => {
  const caller = options?.handRefsTo
  if (caller === undefined) return
  await copyRefs(db, runId, caller)
  if (options?.unindexed !== undefined) await handRefsTo(db, caller, options.unindexed)
}

/**
 * Drop what an ended run of a lighter history keeps no longer: its steps, its
 * trigger data, the values listed beside it and write mark, and its refs, after
 * handing them to the run that waited for it. Run through a transaction.
 */
export const clearRunHistoryOn = async (
  db: PortableDb,
  runId: string,
  options: RunRefsHandOver | undefined
): Promise<void> => {
  await handOver(db, runId, options)
  // A run that did not succeed keeps its error, and one whose agent asked for an approval the
  // request: each can quote what the run read, so its refs stay.
  if (options?.keepsRefs !== true) {
    await db.delete(automationRunRefs).where(refsUnlessAsked(db, runId))
  }
  await db.delete(automationRunSteps).where(eq(automationRunSteps.runId, runId))
  // What the run says of its passwords stays: its readers judge its error by it.
  const [run] = await db
    .select({ handedValues: automationRuns.handedValues })
    .from(automationRuns)
    .where(eq(automationRuns.id, runId))
  const word = storedWithheldOf(wordOf(readWithheld(run?.handedValues))) ?? null
  await db
    .update(automationRuns)
    .set({ triggerData: null, handedValues: word, writeMark: null })
    .where(eq(automationRuns.id, runId))
}

/**
 * Delete a run and all it kept, after handing its refs to the run that waited
 * for it. Its refs go with the row, by the foreign key's cascade: no statement
 * of their own, on the path every unkept webhook run takes.
 *
 * Answers `false`, the run marked and left as it is, while one of its agents
 * holds a call for approval: the request would go with the run, which the run
 * sweep deletes by that mark later (`automation-run-held-calls.ts`).
 */
export const deleteRunOn = async (
  db: PortableDb,
  runId: string,
  options: RunRefsHandOver | undefined
): Promise<boolean> => {
  await handOver(db, runId, options)
  const deleted = await db
    .delete(automationRuns)
    .where(unlessCallHeld(db, runId))
    .returning({ id: automationRuns.id })
  if (deleted.length === 0 && (await runExists(db, runId))) {
    await insertRows(db, [{ runId, tableName: HELD_ROW_REF, recordId: '' }])
    return false
  }
  await db.delete(automationRunSteps).where(eq(automationRunSteps.runId, runId))
  return true
}
