/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { and, desc, eq, getTableColumns, isNotNull } from 'drizzle-orm'
import {
  AutomationRunDatabaseError,
  AutomationRunRepository,
  type CreateRunInput,
  type ListRunsOptions,
  type PersistedRun,
} from '@/application/ports/repositories/automations/automation-run-repository'
import { RunOwner, type RunOwnerShape } from '@/application/ports/services/run-owner'
import { definitionNameOf } from '@/infrastructure/database/automation-definition-names'
import {
  endForgettingWrites,
  stillOwnedBy,
} from '@/infrastructure/database/automation-run-end-forget'
import {
  ownedWhenUnderWay,
  runNotEndedOr,
  runNotEndedOrCancelled,
} from '@/infrastructure/database/automation-run-lease'
import * as park from '@/infrastructure/database/automation-run-park'
import {
  clearRunHistoryOn,
  deleteRunOn,
  handRefsTo,
  insertRunRefs,
  readRunRefsOn,
} from '@/infrastructure/database/automation-run-refs'
import { runInsertOptionals, stepValues } from '@/infrastructure/database/automation-run-row-values'
import {
  listRunsHoldingValues,
  withholdRunInTransaction,
} from '@/infrastructure/database/automation-run-withhold'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
import {
  layerOverDatabaseWith,
  type MembersOverDatabaseWith,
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
import {
  listAllRuns,
  readableByFilters,
  toRun,
  toStep,
} from './automation-run-list-repository-live'
import { soleSlotMembers } from './automation-run-sole-slot-repository-live'
import { runWriteJournalMembers } from './automation-run-write-journal-repository-live'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

const automationDefinitions = resolveDialectSchema(
  automationDefinitionsPg,
  automationDefinitionsSqlite
)
const automationRuns = resolveDialectSchema(automationRunsPg, automationRunsSqlite)
const automationRunSteps = resolveDialectSchema(automationRunStepsPg, automationRunStepsSqlite)

/**
 * Every run column. A write hands its run back with its automation's name from
 * the names the client already read (`automation-definition-names.ts`), so it
 * reads the definitions table once per automation, not once per write.
 */
const runColumns = getTableColumns(automationRuns)

/** `row` as a run, named after its automation (read once per automation and client). */
const namedRun = async (
  client: PortableDb,
  db: PortableDb,
  row: Readonly<typeof automationRuns.$inferSelect>
): Promise<PersistedRun> => toRun(row, await definitionNameOf(client, db, row.automationId))

/** Wrap a DB promise, adapting failures to AutomationRunDatabaseError. */
const wrap = makeDbWrap((cause) => new AutomationRunDatabaseError({ cause }))

/** What a finalisation writes: the run's end, and the steps and refs it adds. */
type FinaliseRunInput = Parameters<(typeof AutomationRunRepository.Service)['finaliseRun']>[0]

/** Whether a run is written with more than its own row: steps, or refs to index. */
export const writesBesideTheRunRow = (input: CreateRunInput | FinaliseRunInput): boolean =>
  (input.steps ?? []).length > 0 ||
  (input.refs ?? []).length > 0 ||
  (input.refsFromRuns ?? []).length > 0

/** Insert the steps a run ran and the refs it read, through `db` (the client or a transaction). */
const insertStepsAndRefs = async (
  db: PortableDb,
  runId: string,
  input: CreateRunInput | FinaliseRunInput
) => {
  const steps = input.steps ?? []
  if (steps.length > 0) await db.insert(automationRunSteps).values(stepValues(runId, steps))
  await insertRunRefs(db, runId, input)
}

/**
 * Insert a run's row, then its steps and its refs, through `db` (`client` or one
 * of its transactions); a queued or running run is `owner`'s.
 */
const insertRun = async (
  client: PortableDb,
  db: PortableDb,
  input: CreateRunInput,
  owner: string
) => {
  const [runRow] = await db
    .insert(automationRuns)
    .values({
      automationId: input.automationId,
      status: input.status,
      ...ownedWhenUnderWay(input.status, owner), // a queued or running run is this server's
      ...runInsertOptionals(input),
      ...(input.createdAt !== undefined ? { createdAt: input.createdAt } : {}),
    })
    .returning(runColumns)
  if (!runRow) throw new Error('Failed to insert automation_run row')
  await insertStepsAndRefs(db, runRow.id, input)
  return namedRun(client, db, runRow)
}

/**
 * The run history tables the Runs API reads (`system.automation_runs`, `_steps`); readers
 * join definitions by `automation_id`, so callers filter by the automation's name.
 */
/** The run row's columns a finalisation writes: status, timings, error, and the park or its clearing. */
const finalisedColumns = (input: FinaliseRunInput): Readonly<Record<string, unknown>> => ({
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
const finalisedTimings = (input: FinaliseRunInput) => ({
  ...(input.completedAt !== undefined ? { completedAt: input.completedAt } : {}),
  ...(input.durationMs !== undefined ? { durationMs: input.durationMs } : {}),
  ...(input.stepExecutions !== undefined ? { stepExecutions: input.stepExecutions } : {}),
})

/**
 * End a run through `db` (the client or a transaction): its row, then the steps it ran and
 * the refs it read. `undefined` when the row is gone.
 */
const finaliseRunOn = async (
  client: PortableDb,
  db: PortableDb,
  input: FinaliseRunInput
): Promise<PersistedRun | undefined> => {
  const [updated] = await db
    .update(automationRuns)
    .set(finalisedColumns(input))
    // A run another server closed meanwhile keeps how it was closed. A cancel ends the row
    // first, and the run then writes its own end over it (its steps, still `cancelled`).
    // An end forgetting the journal lands only while its owner still holds the run.
    .where(
      and(
        eq(automationRuns.id, input.id),
        runNotEndedOrCancelled(),
        ...stillOwnedBy(input.forgetWrites)
      )
    )
    .returning(runColumns)
  if (!updated) return undefined
  // Append step rows: they land with the terminal status, never earlier.
  await insertStepsAndRefs(db, updated.id, input)
  return namedRun(client, db, updated)
}

/** Move a run's status through `db` (the client or a transaction); `undefined` when no row moved. */
const updateStatusOn = async (
  client: PortableDb,
  db: PortableDb,
  input: Parameters<(typeof AutomationRunRepository.Service)['updateStatus']>[0],
  owner: string
): Promise<PersistedRun | undefined> => {
  // Plain UPDATE: `status` is `text` with no CHECK, so any engine label is accepted.
  const [updated] = await db
    .update(automationRuns)
    .set({
      status: input.status,
      ...ownedWhenUnderWay(input.status, owner), // running again: this server's
      ...(input.startedAt !== undefined ? { startedAt: input.startedAt } : {}),
    })
    // An ended run is not moved again; one ended as asked (its own end beat a cancel) answers.
    .where(and(eq(automationRuns.id, input.id), runNotEndedOr(input.status)))
    .returning(runColumns)
  return updated === undefined ? undefined : namedRun(client, db, updated)
}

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

const members: MembersOverDatabaseWith<typeof AutomationRunRepository, RunOwnerShape> = {
  ...heldRunMembers,
  ...runWriteJournalMembers,
  ...soleSlotMembers,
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
  create: (db, _dialect, owner) => (input) =>
    writesBesideTheRunRow(input)
      ? withPromiseTransaction(
          db,
          (tx) => insertRun(db, tx, input, owner.name),
          (cause) => new AutomationRunDatabaseError({ cause })
        )
      : wrap(() => insertRun(db, db, input, owner.name)),

  updateStatus: (db, _dialect, owner) => (input) =>
    input.forgetWrites === undefined
      ? wrap(() => updateStatusOn(db, db, input, owner.name))
      : endForgettingWrites(
          db,
          input.id,
          (tx) => updateStatusOn(db, tx, input, owner.name),
          (ended) => ended !== undefined
        ),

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

  // With steps or refs, one transaction: the end, the steps and the refs land together or
  // not at all, so a run is never shown as ended without the steps it ran; on a failure the
  // row keeps the status it had. A run ending with neither is its one UPDATE.
  finaliseRun: (db) => (input) => {
    if (input.forgetWrites !== undefined)
      return endForgettingWrites(
        db,
        input.id,
        (tx) => finaliseRunOn(db, tx, input),
        (ended) => ended !== undefined
      )
    return writesBesideTheRunRow(input)
      ? withPromiseTransaction(
          db,
          (tx) => finaliseRunOn(db, tx, input),
          (cause) => new AutomationRunDatabaseError({ cause })
        )
      : wrap(() => finaliseRunOn(db, db, input))
  },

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
  claimDelayedRun: (db, _dialect, owner) => (input) =>
    wrap(async () => {
      const claimed = await park.claimDelayedRun(db, { ...input, owner: owner.name })
      const run = claimed === undefined ? undefined : await findRunById(db, input.id)
      return run === undefined ? undefined : { run, cursor: claimed?.cursor }
    }),
  cancelWaitingRun: (db) => (input) =>
    input.forgetWrites === undefined
      ? wrap(() => park.cancelWaitingRun(db, input))
      : endForgettingWrites(
          db,
          input.id,
          (tx) => park.cancelWaitingRun(tx, input),
          (cancelled) => cancelled
        ),
  updateStep: (db) => (input) => wrap(() => park.updateRunStep(db, input)),
}

export const AutomationRunRepositoryLive = layerOverDatabaseWith(
  AutomationRunRepository,
  RunOwner,
  members
)
