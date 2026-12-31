/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The record-event depth limit, in ONE place: the rule that says whether a
 * write past the limit would start a record (or comment) automation, and the
 * sentence the write is refused with.
 *
 * Two kinds of writer meet it. A `record` step reads its run's depth from the
 * run's event channel (`record-event-channel.ts`, `comment-event-channel.ts`).
 * A request an automation sent to the app's own address reads the asking
 * run's depth off the in-process mark (`InProcessDepths`), on every road of
 * the records API, a form, the MCP tools, the comments and the signatures.
 * Both are refused with the same sentence, before anything is written, so an
 * operator has one rule to learn and one sentence to search for.
 */

import { listensToRecordEvent } from '@/domain/models/app/automations/record-view-entry-service'
import { triggersOfType } from '@/domain/models/app/automations/trigger-entries-service'
import { isReadonlyComputedFieldType } from '@/domain/models/app/tables/fields/field'
import type { App } from '@/domain/models/app'

/**
 * How many automation writes a chain of record events may cross. A run started
 * by a person's write is at depth 0; a step of a run at this depth may not
 * write into a table whose record automations it would start.
 */
export const MAX_RECORD_EVENT_DEPTH = 4

/** The events a record write raises, in the order a multi-row refusal names them. */
export type RecordEventKind = 'create' | 'update' | 'delete' | 'restore'

const EVENT_ORDER: readonly RecordEventKind[] = ['create', 'update', 'delete', 'restore']

/** Fields the engine stamps on a write, whatever the step names. */
const SYSTEM_STAMPED_TYPES: ReadonlySet<string> = new Set([
  'updated-at',
  'updated-by',
  'created-at',
  'created-by',
  'deleted-at',
  'deleted-by',
])

/**
 * Whether an update naming `fields` may change `watched` in `tableName`: it
 * names it, or the field is not one a step writes directly — a formula, a
 * lookup, a rollup, a count or an autonumber derives from other fields, an
 * authorship or timestamp field is stamped by the engine, and an undeclared
 * name cannot be judged. Erring towards "may change" keeps the depth limit a
 * limit: a watched field a write changes without naming it still stops the loop.
 */
const mayChange = (
  app: App,
  tableName: string,
  fields: readonly string[],
  watched: string
): boolean => {
  if (fields.includes(watched)) return true
  const declared = app.tables
    ?.find((table) => table.name === tableName)
    ?.fields.find((field) => field.name === watched)
  if (declared === undefined) return true
  return isReadonlyComputedFieldType(declared.type) || SYSTEM_STAMPED_TYPES.has(declared.type)
}

/**
 * True when some record automation of `app` fires on `event` in `tableName`.
 *
 * `fields` narrows an update to the fields it writes: an update trigger
 * declaring `watchFields` fires only when one of them may change (see
 * {@link mayChange}), and one with no `watchFields` watches every field.
 * Omitted, any update is watched.
 */
export const isRecordEventWatched = (
  app: App,
  tableName: string,
  event: RecordEventKind,
  fields?: readonly string[]
): boolean =>
  (app.automations ?? []).some((automation) =>
    triggersOfType(automation, 'record').some((trigger) => {
      if (trigger.table !== tableName) return false
      if (!listensToRecordEvent(trigger, event)) return false
      const { watchFields } = trigger
      if (event !== 'update' || fields === undefined || watchFields === undefined) return true
      return watchFields.some((field) => mayChange(app, tableName, fields, field))
    })
  )

/** True when some comment automation of `app` listens to `tableName`. */
export const hasCommentAutomations = (app: App, tableName: string): boolean =>
  (app.automations ?? []).some((automation) =>
    triggersOfType(automation, 'comment').some((trigger) => trigger.table === tableName)
  )

/** The sentence a record write past the limit is refused with, wherever it was made. */
export const recordEventLoopSentence = (
  event: RecordEventKind,
  tableName: string,
  depth: number
): string =>
  `Stopped a record-event loop: this ${event} in '${tableName}' would start its record automations ${String(depth + 1)} automation writes deep, past the depth limit of ${String(MAX_RECORD_EVENT_DEPTH)}.`

/** The sentence a comment past the limit is refused with, wherever it was posted. */
export const commentLoopSentence = (tableName: string, depth: number): string =>
  `Stopped a comment loop: this comment on '${tableName}' would start its comment automations ${String(depth + 1)} automation writes deep, past the depth limit of ${String(MAX_RECORD_EVENT_DEPTH)}.`

/** One event a write may raise; `fields` narrows an update to the fields it writes. */
export interface RecordEventCandidate {
  readonly event: RecordEventKind
  readonly fields?: readonly string[]
}

/**
 * The refusal a write of `event` into `tableName` meets when its writer is at
 * `depth`, or `undefined`: only at the limit, and only when some record
 * automation would fire. A write nothing watches is never refused.
 */
export const recordEventLoopRefusal = (
  app: App,
  depth: number,
  tableName: string,
  write: RecordEventCandidate
): string | undefined =>
  depth >= MAX_RECORD_EVENT_DEPTH && isRecordEventWatched(app, tableName, write.event, write.fields)
    ? recordEventLoopSentence(write.event, tableName, depth)
    : undefined

/** The refusal a comment on `tableName` meets when its writer is at `depth`, or `undefined`. */
export const commentLoopRefusal = (
  app: App,
  depth: number,
  tableName: string
): string | undefined =>
  depth >= MAX_RECORD_EVENT_DEPTH && hasCommentAutomations(app, tableName)
    ? commentLoopSentence(tableName, depth)
    : undefined

/**
 * The refusal of a write that may raise several events (a batch, an upsert, an
 * import): refused whole, naming the first event the table watches in the
 * order create, update, delete, restore; `undefined` when none is watched.
 */
export const multiEventLoopRefusal = (
  app: App,
  depth: number,
  tableName: string,
  candidates: readonly RecordEventCandidate[]
): string | undefined =>
  EVENT_ORDER.flatMap((event) => candidates.filter((candidate) => candidate.event === event))
    .map((candidate) => recordEventLoopRefusal(app, depth, tableName, candidate))
    .find((refusal) => refusal !== undefined)
