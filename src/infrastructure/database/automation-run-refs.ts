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

import { and, eq, inArray, ne } from 'drizzle-orm'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
import {
  automationRunRefs as automationRunRefsPg,
  automationRuns as automationRunsPg,
  automationRunSteps as automationRunStepsPg,
} from '@/infrastructure/database/drizzle/schema/automation'
import {
  automationRunRefs as automationRunRefsSqlite,
  automationRuns as automationRunsSqlite,
  automationRunSteps as automationRunStepsSqlite,
} from '@/infrastructure/database/drizzle/schema-sqlite/automation'
import type {
  RunRefsHandOver,
  RunRefsToIndex,
} from '@/application/ports/repositories/automations/automation-run-refs'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

const automationRuns = resolveDialectSchema(automationRunsPg, automationRunsSqlite)
const automationRunSteps = resolveDialectSchema(automationRunStepsPg, automationRunStepsSqlite)
const automationRunRefs = resolveDialectSchema(automationRunRefsPg, automationRunRefsSqlite)

/**
 * Index the records a run read, its own and those the runs its synchronous
 * calls started read. A ref already there is kept as it is, so a run finalised
 * twice indexes nothing twice.
 */
export const insertRunRefs = async (
  db: PortableDb,
  runId: string,
  input: RunRefsToIndex
): Promise<void> => {
  const own = (input.refs ?? []).map((ref) => ({
    runId,
    tableName: ref.table,
    recordId: ref.record,
  }))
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
      .filter((ref) => ref.tableName !== '')
      .map((ref) => ({ runId, tableName: ref.tableName, recordId: ref.recordId })),
  ]
  if (rows.length === 0) return
  await db.insert(automationRunRefs).values(rows).onConflictDoNothing()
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
    .where(and(inArray(automationRunRefs.runId, [...runIds]), ne(automationRunRefs.tableName, '')))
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
    .where(and(eq(automationRunRefs.runId, fromRunId), ne(automationRunRefs.tableName, '')))
  if (rows.length === 0) return
  await db
    .insert(automationRunRefs)
    .values(rows.map((row) => ({ runId: toRunId, ...row })))
    .onConflictDoNothing()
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
 * trigger data, handed values and write mark, and its refs, after handing them
 * to the run that waited for it. Run through a transaction.
 */
export const clearRunHistoryOn = async (
  db: PortableDb,
  runId: string,
  options: RunRefsHandOver | undefined
): Promise<void> => {
  await handOver(db, runId, options)
  // A run that did not succeed keeps its error, which can quote what it read: its refs stay.
  if (options?.keepsRefs !== true) {
    await db.delete(automationRunRefs).where(eq(automationRunRefs.runId, runId))
  }
  await db.delete(automationRunSteps).where(eq(automationRunSteps.runId, runId))
  await db
    .update(automationRuns)
    .set({ triggerData: null, handedValues: null, writeMark: null })
    .where(eq(automationRuns.id, runId))
}

/**
 * Delete a run and all it kept, after handing its refs to the run that waited
 * for it. Its refs go with the row, by the foreign key's cascade: no statement
 * of their own, on the path every unkept webhook run takes.
 */
export const deleteRunOn = async (
  db: PortableDb,
  runId: string,
  options: RunRefsHandOver | undefined
): Promise<void> => {
  await handOver(db, runId, options)
  await db.delete(automationRunSteps).where(eq(automationRunSteps.runId, runId))
  await db.delete(automationRuns).where(eq(automationRuns.id, runId))
}
