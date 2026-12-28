/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A run row as the raw `system.automation_runs` tools answer it: its trigger
 * data masked as the admin run read masks it (`run-list-body.ts`), a credential
 * header, every value held under a write-only name, and every value an
 * in-process start handed the run, whose list is never answered. The stored
 * copy is left whole, because a run that resumes reads it back. A password the
 * run opened an account with is masked too, there and in its steps' rows.
 */

import { Effect } from 'effect'
import { McpInternalsRepository } from '@/application/ports/repositories/mcp/mcp-internals-repository'
import { requestsAsTheirRunsRead } from '@/application/use-cases/automations/request-message'
import { maskPasswords } from '@/application/use-cases/automations/run/account-passwords'
import { withHandedValuesMasked } from '@/application/use-cases/automations/run/handed-values'
import { maskStoredNested } from '@/application/use-cases/automations/run/nested-step-record'
import {
  maskShown,
  maskStartingData,
  maskStepPart,
  withNestedAnswersHidden,
  type RunMask,
  type StepPart,
} from '@/application/use-cases/automations/run/unsaid-run'
import { withWriteOnlyValuesMasked } from '@/application/use-cases/automations/run/write-only-values'
import {
  judgeOf,
  runMasksOf,
  type RunToRead,
  type StoredTime,
} from '@/application/use-cases/automations/run-password-view'
import { parseJsonOr } from '@/domain/kernel/format/json-text'
import { shownCursorOf } from '@/domain/models/app/automations/run-resume-cursor-service'
import {
  readWithheld,
  type RunWithheldValues,
} from '@/domain/models/app/automations/run-withheld-values-service'
import { redactRunTriggerData } from '@/domain/models/app/automations/trigger/webhook-credential-headers-service'
import { InternalTableRegistry } from '@/domain/models/app/tables/internal-tables'
import type { App } from '@/domain/models/app'
import type { InternalTableEntry } from '@/domain/models/app/tables/internal-tables'

export type RunRow = Readonly<Record<string, unknown>>

/** Whether this registry entry is the table of run rows. */
export const isRunsTable = (entry: InternalTableEntry): boolean =>
  entry.schema === 'system' && entry.name === 'automation_runs'

const DEFINITIONS_TABLE = InternalTableRegistry.find(
  (entry) => entry.schema === 'system' && entry.name === 'automation_definitions'
)

/** The name of each automation the rows belong to, keyed by definition id. */
const definitionNamesOf = (
  repository: McpInternalsRepository['Service'],
  rows: ReadonlyArray<RunRow>
) =>
  Effect.gen(function* () {
    if (DEFINITIONS_TABLE === undefined) return new Map<string, unknown>()
    const ids = [...new Set(rows.map((row) => String(row['automation_id'])))]
    const definitions = yield* Effect.forEach(ids, (id) =>
      repository.readRow(DEFINITIONS_TABLE, id)
    )
    return new Map<string, unknown>(
      definitions.map((definition, index) => [String(ids[index]), definition?.['name']])
    )
  })

/**
 * Trigger data with the masks applied, in the shape it came in: SQLite stores it
 * as JSON text, PostgreSQL's driver hands back the value.
 */
const maskedTriggerData = (
  app: App,
  automationName: unknown,
  stored: unknown,
  withheld: RunWithheldValues
): unknown => {
  const mask = (data: unknown): unknown =>
    withHandedValuesMasked(
      withheld,
      withWriteOnlyValuesMasked(
        app,
        redactRunTriggerData(
          data,
          app.automations?.find((automation) => automation.name === automationName)
        )
      )
    )
  if (typeof stored !== 'string') return mask(stored)
  // Text that does not parse cannot be masked, so it is not answered at all.
  const parsed = parseJsonOr(stored, null)
  return parsed === null ? null : JSON.stringify(mask(parsed))
}

/** How a cell is shown; `step` is the name of the step whose row holds it, for one that does. */
type CellMask = (value: unknown, mask: RunMask, step: unknown) => unknown

const stepPart =
  (part: StepPart): CellMask =>
  (value, mask, step) =>
    maskStepPart(step, part, value, mask)

/** The cells that are not masked as any text a run shows is. */
const CELL_MASKS: Readonly<Record<string, CellMask>> = {
  output: stepPart('answer'),
  logs: stepPart('logs'),
  error: stepPart('error'),
  client_error: stepPart('error'),
  nested: (value, mask, step) =>
    withNestedAnswersHidden(
      step,
      maskStoredNested(value, (held) => maskShown(held, mask)),
      mask
    ),
  // Once shown, it says where the run stands and nothing of what it was given.
  resume_cursor: (value, { passwords, tells }) => {
    const own = maskPasswords(value, passwords)
    return tells === undefined ? own : maskShown(own, tells)
  },
  trigger_data: maskStartingData,
}

/** `cell` through `mask`, in the shape it came in: JSON text, or the value. */
export const throughCell = (cell: unknown, mask: (value: unknown) => unknown): unknown => {
  const parsed = typeof cell === 'string' ? parseJsonOr(cell, undefined) : undefined
  return typeof parsed === 'string' || (parsed !== null && typeof parsed === 'object')
    ? JSON.stringify(mask(parsed))
    : mask(cell)
}

/** Where a paused run stands, without what it keeps there to go on with. */
const shownCursor = (stored: unknown): unknown =>
  typeof stored === 'string'
    ? JSON.stringify(shownCursorOf(parseJsonOr(stored, null)))
    : shownCursorOf(stored)

/** A row's cells, those `names` lists masked. */
const withCellsMasked = (row: RunRow, names: readonly string[], mask: RunMask): RunRow => ({
  ...row,
  ...Object.fromEntries(
    names
      .filter((name) => name in row)
      .map((name) => {
        const masked = CELL_MASKS[name] ?? maskShown<unknown>
        return [name, throughCell(row[name], (value) => masked(value, mask, row['action_name']))]
      })
  ),
})

/** A JSON cell's value: SQLite stores it as text, PostgreSQL's driver hands back the value. */
const jsonCellOf = (cell: unknown): unknown =>
  typeof cell === 'string' ? parseJsonOr(cell, null) : cell

/** The raw run row `row` of the automation `name`, as it is judged. */
const rawRunOf = (row: RunRow, name: unknown): RunToRead => ({
  run: {
    id: String(row['id']),
    automationName: String(name ?? ''),
    status: typeof row['status'] === 'string' ? row['status'] : null,
    triggerData: jsonCellOf(row['trigger_data']),
    handedValues: row['handed_values'],
    relay: jsonCellOf(row['relay']),
    error: row['error'],
    startedAt: row['started_at'] as StoredTime,
    createdAt: row['created_at'] as StoredTime,
  },
})

/** The cells of a step's row that hold what the run gave it, or what it answered. */
const STEP_CELLS = ['input', 'output', 'error', 'client_error', 'logs', 'reads', 'nested']

/** Whether this registry entry is the table of the steps of the runs. */
export const isRunStepsTable = (entry: InternalTableEntry): boolean =>
  entry.schema === 'system' && entry.name === 'automation_run_steps'

const RUNS_TABLE = InternalTableRegistry.find(isRunsTable)

/**
 * The rows of one answer of the steps table, each with the passwords its run
 * carried masked, as the run's own detail shows it. Each run is read once.
 */
export const answeredRunStepRows = Effect.fn('mcp.answered-run-step-rows')(function* (
  app: App,
  rows: ReadonlyArray<RunRow>
) {
  if (RUNS_TABLE === undefined) return []
  const repository = yield* McpInternalsRepository
  const ids = [...new Set(rows.map((row) => String(row['run_id'])))]
  const read = yield* Effect.forEach(ids, (id) => repository.readRow(RUNS_TABLE, id))
  const runs = read.flatMap((run) => (run === undefined ? [] : [run]))
  const names = yield* definitionNamesOf(repository, runs)
  const judge = yield* judgeOf(app)
  const judged = yield* runMasksOf(
    judge,
    runs.map((run) => rawRunOf(run, names.get(String(run['automation_id']))))
  )
  const masks = new Map(runs.map((run, at) => [String(run['id']), judged[at]!] as const))
  // A step whose run went meanwhile cannot be judged: it is not answered.
  return rows.flatMap((row) => {
    const mask = masks.get(String(row['run_id']))
    return mask === undefined ? [] : [withCellsMasked(row, STEP_CELLS, mask)]
  })
})

/** The rows of one answer, each one's trigger data masked by its own automation. */
export const answeredRunRows = Effect.fn('mcp.answered-run-rows')(function* (
  app: App,
  rows: ReadonlyArray<RunRow>
) {
  const names = yield* definitionNamesOf(yield* McpInternalsRepository, rows)
  const judge = yield* judgeOf(app)
  const nameOf = (row: RunRow): unknown => names.get(String(row['automation_id']))
  const masks = yield* runMasksOf(
    judge,
    rows.map((row) => rawRunOf(row, nameOf(row)))
  )
  // What a row withholds is masked in the trigger data and never answered itself.
  return rows.map((stored, at) => {
    const { handed_values: withheld, ...row } = stored
    const kept = readWithheld(withheld)
    const shown = {
      ...row,
      trigger_data: maskedTriggerData(app, nameOf(row), row['trigger_data'], kept),
      ...('resume_cursor' in row ? { resume_cursor: shownCursor(row['resume_cursor']) } : {}),
    }
    return withCellsMasked(shown, ['trigger_data', 'error', 'resume_cursor'], masks[at]!)
  })
})

/** Whether this registry entry is the table of the approval requests. */
const isRequestsTable = (entry: InternalTableEntry): boolean =>
  entry.schema === 'system' && entry.name === 'automation_approval_requests'

/** The rows of one answer of the requests table, each message as the page of its run reads. */
const answeredRequestRows = Effect.fn('mcp.answered-request-rows')(function* (
  app: App,
  rows: ReadonlyArray<RunRow>
) {
  const read = yield* requestsAsTheirRunsRead(
    app,
    rows.map((row) => ({
      runId: typeof row['run_id'] === 'string' ? row['run_id'] : null,
      message: typeof row['message'] === 'string' ? row['message'] : null,
      createdAt: row['created_at'] as StoredTime,
    }))
  )
  return rows.map((row, at) =>
    typeof row['message'] === 'string' ? { ...row, message: read[at]!.message } : row
  )
})

/** The rows of one answer of the table `entry`: a run, its steps and its requests as its page reads. */
export const answeredRunTables = Effect.fn('mcp.answered-run-tables')(function* (
  app: App,
  entry: InternalTableEntry,
  rows: ReadonlyArray<RunRow>
) {
  if (isRunsTable(entry)) return yield* answeredRunRows(app, rows)
  if (isRunStepsTable(entry)) return yield* answeredRunStepRows(app, rows)
  return isRequestsTable(entry) ? yield* answeredRequestRows(app, rows) : rows
})
