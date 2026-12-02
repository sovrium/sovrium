/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { and, desc, eq, getTableColumns, isNotNull, sql } from 'drizzle-orm'
import {
  AutomationRunDatabaseError,
  AutomationRunRepository,
  type CreateRunInput,
  type CreateStepInput,
  type ListRunsOptions,
  type PersistedRun,
  type PersistedStep,
} from '@/application/ports/repositories/automations/automation-run-repository'
import * as park from '@/infrastructure/database/automation-run-park'
import {
  clearRunHistoryOn,
  deleteRunOn,
  handRefsTo,
  insertRunRefs,
  readRunRefsOn,
} from '@/infrastructure/database/automation-run-refs'
import {
  listRunsHoldingValues,
  withholdRunInTransaction,
} from '@/infrastructure/database/automation-run-withhold'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
import {
  layerOverDatabase,
  type MembersOverDatabase,
} from '@/infrastructure/database/drizzle/layer'
import {
  automationDefinitions as automationDefinitionsPg,
  automationRuns as automationRunsPg,
  automationRunSteps as automationRunStepsPg,
} from '@/infrastructure/database/drizzle/schema/automation'
import {
  automationDefinitions as automationDefinitionsSqlite,
  automationRuns as automationRunsSqlite,
  automationRunSteps as automationRunStepsSqlite,
} from '@/infrastructure/database/drizzle/schema-sqlite/automation'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'
import { withPromiseTransaction } from '@/infrastructure/database/transaction'
import { heldRunMembers } from './automation-held-run-repository-live'
import { listAllRuns, readableByFilters, toIso, toRun } from './automation-run-list-repository-live'
import { runWriteJournalMembers } from './automation-run-write-journal-repository-live'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

const automationDefinitions = resolveDialectSchema(
  automationDefinitionsPg,
  automationDefinitionsSqlite
)
const automationRuns = resolveDialectSchema(automationRunsPg, automationRunsSqlite)
const automationRunSteps = resolveDialectSchema(automationRunStepsPg, automationRunStepsSqlite)

/**
 * Every run column, and the definition's name read IN THE SAME STATEMENT, so a
 * write that hands back the run needs no second query for the name — a run
 * makes three such writes.
 */
const runWithDefinitionName = {
  ...getTableColumns(automationRuns),
  definitionName: sql<
    string | null
  >`(SELECT ${automationDefinitions.name} FROM ${automationDefinitions} WHERE ${automationDefinitions.id} = ${automationRuns.automationId})`,
}

/** Wrap a DB promise, adapting failures to AutomationRunDatabaseError. */
const wrap = makeDbWrap((cause) => new AutomationRunDatabaseError({ cause }))

const toStep = (row: Readonly<typeof automationRunSteps.$inferSelect>): PersistedStep => ({
  id: row.id,
  runId: row.runId,
  actionName: row.actionName,
  stepIndex: row.stepIndex,
  status: row.status,
  input: row.input,
  output: row.output,
  startedAt: toIso(row.startedAt),
  completedAt: toIso(row.completedAt),
  durationMs: row.durationMs,
  error: row.error,
  logs: row.logs,
  reads: row.reads,
  nested: row.nested,
  clientError: row.clientError,
})

/** The values an in-process start handed the run, kept while it may go on; none, no column. */
const handedColumn = (handed: readonly string[] | undefined) =>
  handed === undefined || handed.length === 0 ? {} : { handedValues: [...handed] }

/** The optional-column overlay for a run insert, out of `create` for its complexity. */
const runInsertOptionals = (input: Readonly<CreateRunInput>) => ({
  ...(input.triggerData !== undefined ? { triggerData: input.triggerData as object } : {}),
  ...(input.triggeredByUserId !== undefined ? { triggeredByUserId: input.triggeredByUserId } : {}),
  ...(input.startedByHand === true ? { startedByHand: true } : {}),
  startedAsGuest: input.startedAsGuest === true,
  confidential: input.confidential === true,
  ...(input.triggerName !== undefined ? { triggerName: input.triggerName } : {}),
  ...(input.relay !== undefined ? { relay: input.relay as object } : {}),
  origin: input.origin, // undefined leaves the column NULL
  rootRunId: input.rootRunId,
  id: input.id, // a mail chain's root, minted beforehand; undefined takes the default
  ...handedColumn(input.handedValues),
  writeMark: input.writeMark, // its mutation id while it may go on; undefined leaves NULL
  ...(input.startedAt !== undefined ? { startedAt: input.startedAt } : {}),
  ...(input.completedAt !== undefined ? { completedAt: input.completedAt } : {}),
  ...(input.durationMs !== undefined ? { durationMs: input.durationMs } : {}),
  ...(input.error !== undefined ? { error: input.error } : {}),
})

/** A step's recorded extras — what it logged, read and ran, and its client error — when set. */
const stepRecordColumns = (step: CreateStepInput) => ({
  ...(step.logs !== undefined ? { logs: step.logs as object } : {}),
  ...(step.reads !== undefined ? { reads: step.reads as object } : {}),
  ...(step.nested !== undefined ? { nested: step.nested as object } : {}),
  ...(step.clientError !== undefined ? { clientError: step.clientError } : {}),
})

const stepValues = (runId: string, steps: readonly CreateStepInput[]) =>
  steps.map((step) => ({
    runId,
    actionName: step.actionName,
    stepIndex: step.stepIndex,
    status: step.status,
    ...(step.input !== undefined ? { input: step.input as object } : {}),
    ...(step.output !== undefined ? { output: step.output as object } : {}),
    ...(step.startedAt !== undefined ? { startedAt: step.startedAt } : {}),
    ...(step.completedAt !== undefined ? { completedAt: step.completedAt } : {}),
    ...(step.durationMs !== undefined ? { durationMs: step.durationMs } : {}),
    ...(step.error !== undefined ? { error: step.error } : {}),
    ...stepRecordColumns(step),
  }))

/** Whether a run is written with more than its own row: steps, or refs to index. */
export const writesBesideTheRunRow = (input: CreateRunInput): boolean =>
  (input.steps ?? []).length > 0 ||
  (input.refs ?? []).length > 0 ||
  (input.refsFromRuns ?? []).length > 0

/** Insert a run's row, then its steps and its refs, through `db` (the client or a transaction). */
const insertRun = async (db: PortableDb, input: CreateRunInput) => {
  const [runRow] = await db
    .insert(automationRuns)
    .values({
      automationId: input.automationId,
      status: input.status,
      ...runInsertOptionals(input),
      ...(input.createdAt !== undefined ? { createdAt: input.createdAt } : {}),
    })
    .returning(runWithDefinitionName)
  if (!runRow) throw new Error('Failed to insert automation_run row')
  const steps = input.steps ?? []
  if (steps.length > 0) await db.insert(automationRunSteps).values(stepValues(runRow.id, steps))
  await insertRunRefs(db, runRow.id, input)
  return toRun(runRow, runRow.definitionName ?? '')
}

/**
 * Automation Run Repository Implementation (Drizzle).
 *
 * Backs `system.automation_runs` and `system.automation_run_steps` — the
 * execution-history tables read by the Runs API. The engine calls
 * `create()` after a run completes; readers (`listByAutomationName`,
 * `findById`, `findStepsByRunId`) JOIN definitions by `automation_id` so
 * callers can filter by user-facing name.
 */
/** The run row's columns a finalisation writes: status, timings, error, and the park or its clearing. */
const finalisedColumns = (
  input: Parameters<(typeof AutomationRunRepository.Service)['finaliseRun']>[0]
): Readonly<Record<string, unknown>> => ({
  status: input.status,
  ...park.parkedColumns(input.park),
  // A pausing run stores what it wrote and read; any other finalisation clears it.
  filesLedger: input.filesLedger ?? null,
  // A pausing run stores the trigger data its resume reads; otherwise the column is untouched.
  ...(input.triggerData !== undefined ? { triggerData: input.triggerData } : {}),
  ...finalisedTimings(input),
  ...(input.error !== undefined ? { error: input.error } : {}),
})

/** When the run ended, how long it ran and how many steps it executed, when set. */
const finalisedTimings = (
  input: Parameters<(typeof AutomationRunRepository.Service)['finaliseRun']>[0]
) => ({
  ...(input.completedAt !== undefined ? { completedAt: input.completedAt } : {}),
  ...(input.durationMs !== undefined ? { durationMs: input.durationMs } : {}),
  ...(input.stepExecutions !== undefined ? { stepExecutions: input.stepExecutions } : {}),
})

const findRunById = async (db: PortableDb, id: string): Promise<PersistedRun | undefined> => {
  const rows = await db
    .select({ run: automationRuns, definitionName: automationDefinitions.name })
    .from(automationRuns)
    .innerJoin(automationDefinitions, eq(automationDefinitions.id, automationRuns.automationId))
    .where(eq(automationRuns.id, id))
    .limit(1)
  const head = rows[0]
  return head ? toRun(head.run, head.definitionName) : undefined
}

const members: MembersOverDatabase<typeof AutomationRunRepository> = {
  ...heldRunMembers,
  ...runWriteJournalMembers,
  findById: (db) => (id) => wrap(() => findRunById(db, id)),

  listByAutomationName: (db, dialect) => (automationName, readableBy) =>
    wrap(async () => {
      const rows = await db
        .select({
          run: automationRuns,
          definitionName: automationDefinitions.name,
        })
        .from(automationRuns)
        .innerJoin(automationDefinitions, eq(automationDefinitions.id, automationRuns.automationId))
        .where(
          and(
            eq(automationDefinitions.name, automationName),
            ...readableByFilters(readableBy, dialect)
          )
        )
        .orderBy(desc(automationRuns.createdAt))
      return rows.map((row) => toRun(row.run, row.definitionName))
    }),

  listAll: (db, dialect) => (options: ListRunsOptions) =>
    wrap(async () => listAllRuns(db, dialect, options)),

  findStepsByRunId: (db) => (runId) =>
    wrap(async () => {
      const rows = await db
        .select()
        .from(automationRunSteps)
        .where(eq(automationRunSteps.runId, runId))
        .orderBy(automationRunSteps.stepIndex)
      return rows.map(toStep)
    }),

  // With steps or refs, one transaction: all of it lands or none, never a second row for one
  // start. A queued run is its row alone: one INSERT, atomic on its own, no transaction.
  create: (db) => (input) =>
    writesBesideTheRunRow(input)
      ? withPromiseTransaction(
          db,
          (tx) => insertRun(tx, input),
          (cause) => new AutomationRunDatabaseError({ cause })
        )
      : wrap(() => insertRun(db, input)),

  updateStatus: (db) => (input) =>
    wrap(async () => {
      // Plain UPDATE: `status` is `text` with no CHECK, so any engine label is accepted.
      const [updated] = await db
        .update(automationRuns)
        .set({
          status: input.status,
          ...(input.startedAt !== undefined ? { startedAt: input.startedAt } : {}),
        })
        .where(eq(automationRuns.id, input.id))
        .returning(runWithDefinitionName)
      return updated === undefined ? undefined : toRun(updated, updated.definitionName ?? '')
    }),

  recordStepOutput:
    (db) =>
    ({ runId, stepIndex, output }) =>
      wrap(async () => {
        const updated = await db
          .update(automationRunSteps)
          .set({ output: output as object })
          .where(
            and(eq(automationRunSteps.runId, runId), eq(automationRunSteps.stepIndex, stepIndex))
          )
          .returning({ id: automationRunSteps.id })
        return updated.length > 0
      }),

  recordDefect: (db) => (id, defect) =>
    wrap(async () => {
      await db
        .update(automationRuns)
        .set({
          defectClass: defect.errorClass,
          defectSignature: defect.signature,
          defectFrames: defect.frames ?? null,
        })
        .where(eq(automationRuns.id, id))
    }),

  finaliseRun: (db) => (input) =>
    wrap(async () => {
      const [updated] = await db
        .update(automationRuns)
        .set(finalisedColumns(input))
        .where(eq(automationRuns.id, input.id))
        .returning(runWithDefinitionName)
      if (!updated) return undefined

      // Append step rows: they land with the terminal status, never earlier.
      const steps = input.steps ?? []
      if (steps.length > 0) {
        await db.insert(automationRunSteps).values(stepValues(updated.id, steps))
      }
      await insertRunRefs(db, updated.id, input)
      return toRun(updated, updated.definitionName ?? '')
    }),

  clearRunHistory: (db) => (runId, options) =>
    withPromiseTransaction(
      db,
      (tx) => clearRunHistoryOn(tx, runId, options),
      (cause) => new AutomationRunDatabaseError({ cause })
    ),
  handRunRefs: (db) => (toRunId, refs) =>
    withPromiseTransaction(
      db,
      (tx) => handRefsTo(tx, toRunId, refs),
      (cause) => new AutomationRunDatabaseError({ cause })
    ),
  readRunRefs: (db) => (runIds) => wrap(() => readRunRefsOn(db, runIds)),

  withholdRunValues: (db) => (runId, note, options) =>
    withPromiseTransaction(
      db,
      (tx) =>
        withholdRunInTransaction(tx, { runId, note, onlyIfMarked: options?.onlyIfMarked === true }),
      (cause) => new AutomationRunDatabaseError({ cause })
    ),
  listRunsHoldingWithheldValues: (db) => (input) => wrap(() => listRunsHoldingValues(db, input)),

  replaceTriggerData: (db) => (runId, triggerData, options) =>
    wrap(async () => {
      // Ending a hand-off touches only a row that still keeps its handed values.
      const handed = options?.endHandOff === true
      await db
        .update(automationRuns)
        .set(handed ? { triggerData, handedValues: null } : { triggerData })
        .where(
          handed
            ? and(eq(automationRuns.id, runId), isNotNull(automationRuns.handedValues))
            : eq(automationRuns.id, runId)
        )
    }),

  recordActedAs: (db) => (runId, userId) =>
    wrap(async () => {
      await db.update(automationRuns).set({ actedAs: userId }).where(eq(automationRuns.id, runId))
    }),

  deleteRun: (db) => (runId, options) =>
    withPromiseTransaction(
      db,
      (tx) => deleteRunOn(tx, runId, options),
      (cause) => new AutomationRunDatabaseError({ cause })
    ),

  hasWaitingDelayRuns: (db) => wrap(() => park.hasWaitingDelayRuns(db)),
  listDueDelayedRuns: (db) => (input) => wrap(() => park.listDueDelayedRuns(db, input)),
  claimDelayedRun: (db) => (input) =>
    wrap(async () => {
      const claimed = await park.claimDelayedRun(db, input)
      const run = claimed === undefined ? undefined : await findRunById(db, input.id)
      return run === undefined ? undefined : { run, cursor: claimed?.cursor }
    }),
  cancelWaitingRun: (db) => (input) => wrap(() => park.cancelWaitingRun(db, input)),
  updateStep: (db) => (input) => wrap(() => park.updateRunStep(db, input)),
}

export const AutomationRunRepositoryLive = layerOverDatabase(AutomationRunRepository, members)
