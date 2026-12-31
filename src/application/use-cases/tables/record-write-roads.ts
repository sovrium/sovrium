/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The single-record write roads every door but an automation step takes: the
 * records API's routes, the MCP tools, a hosted form, a form edit link and the
 * AI chat. Each is its operation's orchestration (`record-*-orchestration.ts`)
 * with the record automations started by the records API's own dispatch.
 *
 * A write a request the app sent to its own address made is a write of the
 * run that asked (`record-event-loop-gate.ts`): past the record-event depth
 * limit it is refused before anything is written, and below it its record
 * automations start one level deeper than that run.
 *
 * The record automations a write starts run in a tracked background fiber, as a
 * batch write's do: the write answers once its row is committed, whatever the
 * runs take, and a stopping server waits for them or records them as stopped.
 * The automations one event matches still run one after another, each under
 * its own `concurrency`. The caller is promised the row, nothing about the runs.
 *
 * An automation step takes the same orchestrations with its run's record-event
 * channel instead (`action-handlers/record/events.ts`). The binding lives here,
 * apart from the orchestrations, because the records API's dispatch imports the
 * automation run loop — which imports the step handlers, which import the
 * orchestrations: binding it there would close that cycle.
 */

import { Effect } from 'effect'
import { startRecordEventAutomationsInBackground } from '@/application/use-cases/automations/record-event-background'
import { updateRecordWithDependencies } from './date-dependency-moves'
import {
  createRecordVia,
  engineMergesAiBaseline,
  type RecordCreateInput,
} from './record-create-orchestration'
import { deleteRecordVia, type RecordDeleteInput } from './record-delete-orchestration'
import { refuseRecordEventLoop } from './record-event-loop-gate'
import { type RecordUpdateInput } from './record-update-orchestration'
import type { TriggerRecordEventInput } from '@/application/use-cases/automations/trigger-record-event'

/**
 * Start the record automations of one event in a tracked background fiber,
 * which keeps the services of the write that started it.
 */
export const dispatchRecordEventInBackground = (input: TriggerRecordEventInput) =>
  startRecordEventAutomationsInBackground([input]).pipe(
    Effect.withSpan('tables.dispatch-record-event-in-background', {
      attributes: { tableName: input.tableName, event: input.event },
    })
  )

/**
 * A road's input, whose `isSqlite` a door may leave out: the engine then
 * answers whether the AI-compute baseline is merged into the write here.
 */
type EngineAnswered<I> = Omit<I, 'isSqlite'> & { readonly isSqlite?: boolean }

/** The door's answer when it gave one (a road that never merges says `false`), else the engine's. */
const settleIsSqlite = (isSqlite: boolean | undefined) =>
  isSqlite === undefined ? engineMergesAiBaseline : Effect.succeed(isSqlite)

/** Create one record and run every side effect the create carries. */
export const createRecordWithSideEffects = (input: EngineAnswered<RecordCreateInput>) =>
  refuseRecordEventLoop(input.app, input.tableName, [{ event: 'create' }]).pipe(
    Effect.andThen(settleIsSqlite(input.isSqlite)),
    Effect.flatMap((isSqlite) =>
      createRecordVia({ ...input, isSqlite }, dispatchRecordEventInBackground)
    ),
    Effect.withSpan('tables.create-record-road', { attributes: { tableName: input.tableName } })
  )

/** Update one record and run every side effect the update carries. */
export const updateRecordWithSideEffects = (input: EngineAnswered<RecordUpdateInput>) =>
  refuseRecordEventLoop(input.app, input.tableName, [
    { event: 'update', fields: Object.keys(input.fields) },
  ]).pipe(
    Effect.andThen(settleIsSqlite(input.isSqlite)),
    Effect.flatMap((isSqlite) =>
      updateRecordWithDependencies({ ...input, isSqlite }, dispatchRecordEventInBackground)
    ),
    Effect.withSpan('tables.update-record-road', { attributes: { tableName: input.tableName } })
  )

/** Delete one record and run every side effect the delete carries. */
export const deleteRecordWithSideEffects = (input: RecordDeleteInput) =>
  refuseRecordEventLoop(input.app, input.tableName, [{ event: 'delete' }]).pipe(
    Effect.andThen(deleteRecordVia(input, dispatchRecordEventInBackground)),
    Effect.withSpan('tables.delete-record-road', { attributes: { tableName: input.tableName } })
  )
