/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Withholding the values of an ended confidential run, and finding the ended
 * confidential runs that still hold one.
 *
 * A withhold is ONE transaction: the run row, every step row and the message
 * of every approval request it raised are emptied together, or none of them is.
 * A withhold that failed is found again by {@link listRunsHoldingValues}, which
 * the confidential-run sweep reads at boot and every hour after.
 */

import {
  and,
  asc,
  eq,
  isNotNull,
  ne,
  not,
  notInArray,
  or,
  sql,
  type AnyColumn,
  type SQL,
} from 'drizzle-orm'
import { confidentialStepOutline } from '@/domain/models/app/automations/confidential-run-service'
import { UNFINISHED_RUN_STATUSES } from '@/domain/models/app/automations/trigger/trigger-history-service'
import {
  isSqliteDialect,
  resolveDialectSchema,
} from '@/infrastructure/database/drizzle/dialect-schema'
import {
  automationRuns as automationRunsPg,
  automationRunSteps as automationRunStepsPg,
} from '@/infrastructure/database/drizzle/schema/automation'
import { automationApprovalRequests as automationApprovalRequestsPg } from '@/infrastructure/database/drizzle/schema/automation-approval-requests'
import {
  automationRuns as automationRunsSqlite,
  automationRunSteps as automationRunStepsSqlite,
} from '@/infrastructure/database/drizzle/schema-sqlite/automation'
import { automationApprovalRequests as automationApprovalRequestsSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/automation-approval-requests'
import type { PortableDb, PortableTx } from '@/infrastructure/database/drizzle/db'

const automationRuns = resolveDialectSchema(automationRunsPg, automationRunsSqlite)
const automationRunSteps = resolveDialectSchema(automationRunStepsPg, automationRunStepsSqlite)
const automationApprovalRequests = resolveDialectSchema(
  automationApprovalRequestsPg,
  automationApprovalRequestsSqlite
)

/** Whether the run is marked confidential; `false` when there is no such run. */
const isMarked = async (tx: Readonly<PortableTx>, runId: string): Promise<boolean> => {
  const rows = await tx
    .select({ confidential: automationRuns.confidential })
    .from(automationRuns)
    .where(eq(automationRuns.id, runId))
    .limit(1)
  return rows[0]?.confidential === true
}

/**
 * Whether a step's stored output is an outline a confidential run keeps: a
 * command step's, exactly `exitCode` (a number or null) and `durationMs` (a
 * number), or a `computer` step's, exactly `durationMs` — the shapes
 * `confidentialStepOutline` answers. Read by the sweep, so a kept outline is
 * not a value it withholds again.
 */
const isKeptOutline = (output: AnyColumn): SQL =>
  // Total on both dialects: a key the object lacks reads NULL, and NOT(NULL)
  // would drop the step from the sweep, so the whole test is COALESCEd to false.
  isSqliteDialect()
    ? sql`COALESCE((CASE WHEN json_type(${output}) = 'object' THEN json_type(${output}, '$.durationMs') IN ('integer', 'real') AND (((SELECT count(*) FROM json_each(${output})) = 2 AND json_type(${output}, '$.exitCode') IN ('integer', 'real', 'null')) OR (SELECT count(*) FROM json_each(${output})) = 1) ELSE 0 END), 0)`
    : sql`COALESCE((CASE WHEN jsonb_typeof(${output}) = 'object' THEN (${output} - 'exitCode' - 'durationMs') = '{}'::jsonb AND jsonb_typeof(${output} -> 'durationMs') = 'number' AND (${output} -> 'exitCode' IS NULL OR jsonb_typeof(${output} -> 'exitCode') IN ('number', 'null')) ELSE false END), false)`

/** Every step output of the run as the confidential run keeps it: an outline, else nothing. */
const keepStepOutlines = async (tx: Readonly<PortableTx>, runId: string): Promise<void> => {
  const rows = await tx
    .select({ id: automationRunSteps.id, output: automationRunSteps.output })
    .from(automationRunSteps)
    .where(and(eq(automationRunSteps.runId, runId), isNotNull(automationRunSteps.output)))
  for (const row of rows) {
    await tx
      .update(automationRunSteps)
      .set({ output: confidentialStepOutline(row.output) ?? null })
      .where(eq(automationRunSteps.id, row.id))
  }
}

/**
 * Empty what an ended confidential run keeps of its values, inside `tx`: its
 * trigger data, resume cursor, file ledgers and handed values; every step's input, output
 * (but a command step's exit code and duration, `confidentialStepOutline`),
 * logs, reads and nested record; every error text (the run's and each
 * step's) replaced by `note`; the message and next reminder of every approval
 * request it raised.
 * With `onlyIfMarked`, a run that is not marked confidential is left as it is.
 */
export const withholdRunInTransaction = async (
  tx: Readonly<PortableTx>,
  input: { readonly runId: string; readonly note: string; readonly onlyIfMarked: boolean }
): Promise<void> => {
  const { runId, note } = input
  if (input.onlyIfMarked && !(await isMarked(tx, runId))) return
  await tx
    .update(automationRuns)
    .set({
      triggerData: null,
      resumeCursor: null,
      filesLedger: null,
      handedValues: null,
      writeMark: null,
    })
    .where(eq(automationRuns.id, runId))
  await tx
    .update(automationRuns)
    .set({ error: note })
    .where(and(eq(automationRuns.id, runId), isNotNull(automationRuns.error)))
  await tx
    .update(automationRunSteps)
    .set({ input: null, logs: null, reads: null, nested: null })
    .where(eq(automationRunSteps.runId, runId))
  await keepStepOutlines(tx, runId)
  await tx
    .update(automationRunSteps)
    .set({ error: note })
    .where(and(eq(automationRunSteps.runId, runId), isNotNull(automationRunSteps.error)))
  await tx
    .update(automationRunSteps)
    .set({ clientError: note })
    .where(and(eq(automationRunSteps.runId, runId), isNotNull(automationRunSteps.clientError)))
  await tx
    .update(automationApprovalRequests)
    .set({ message: null, nextReminderAt: null })
    .where(eq(automationApprovalRequests.runId, runId))
}

/** An error text that is not the withheld note: a value may sit in it. */
const notWithheld = (column: AnyColumn, note: string) => and(isNotNull(column), ne(column, note))

/** A step of the run that still holds a value. */
const stepHoldingValue = (note: string): SQL =>
  sql`EXISTS (SELECT 1 FROM ${automationRunSteps} WHERE ${automationRunSteps.runId} = ${automationRuns.id} AND (${or(
    isNotNull(automationRunSteps.input),
    and(isNotNull(automationRunSteps.output), not(isKeptOutline(automationRunSteps.output))),
    isNotNull(automationRunSteps.logs),
    isNotNull(automationRunSteps.reads),
    isNotNull(automationRunSteps.nested),
    notWithheld(automationRunSteps.error, note),
    notWithheld(automationRunSteps.clientError, note)
  )}))`

/** An approval request the run raised whose message is still kept. */
const requestHoldingMessage: SQL = sql`EXISTS (SELECT 1 FROM ${automationApprovalRequests} WHERE ${automationApprovalRequests.runId} = ${automationRuns.id} AND ${automationApprovalRequests.message} IS NOT NULL)`

/**
 * The ended runs marked confidential that still hold a value (a withhold that
 * failed half-way, a closer that did not withhold), oldest first, at most
 * `limit`: what one pass of the sweep withholds.
 */
export const listRunsHoldingValues = async (
  db: Readonly<PortableDb>,
  input: { readonly note: string; readonly limit: number }
): Promise<readonly string[]> => {
  const rows = await db
    .select({ id: automationRuns.id })
    .from(automationRuns)
    .where(
      and(
        eq(automationRuns.confidential, true),
        notInArray(automationRuns.status, [...UNFINISHED_RUN_STATUSES]),
        or(
          isNotNull(automationRuns.triggerData),
          isNotNull(automationRuns.resumeCursor),
          isNotNull(automationRuns.filesLedger),
          notWithheld(automationRuns.error, input.note),
          stepHoldingValue(input.note),
          requestHoldingMessage
        )
      )
    )
    .orderBy(asc(automationRuns.createdAt))
    .limit(input.limit)
  return rows.map((row) => row.id)
}
