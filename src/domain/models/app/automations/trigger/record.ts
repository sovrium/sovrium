/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { ConditionGroupSchema } from '../conditions'
import { TriggerHistorySchema } from './trigger-history'
import { TriggerNameSchema } from './trigger-name'

/**
 * Record Trigger
 *
 * Triggered by record CRUD operations on a specific table.
 */
export const RecordTriggerSchema = Schema.Struct({
  type: Schema.Literal('record').pipe(
    Schema.annotate({
      description: "Constant value 'record' for type discrimination in discriminated unions",
    })
  ),

  /** Name of this trigger within its automation (defaults to its type) */
  name: Schema.optional(TriggerNameSchema),

  /** How much of a run this trigger starts is kept once it ends (defaults to `full`) */
  history: Schema.optional(TriggerHistorySchema),
  table: Schema.String.pipe(
    Schema.annotate({ description: 'Name of the table to watch for record events' }),
    Schema.check(Schema.isMinLength(1))
  ),
  events: Schema.Array(Schema.Literals(['create', 'update', 'delete', 'restore', 'enter'])).pipe(
    Schema.annotate({
      description:
        "Record events that trigger this automation. `restore` fires when a deleted record is brought back from the trash, once per record restored; it is not a `create`, so an automation that greets new records does not run again for one that already existed. `enter` fires when a write brings a record into the `view` the trigger names: created, updated or restored so that it matches the view's filter when it did not before. It needs `view`.",
    }),
    Schema.check(Schema.isMinLength(1))
  ),
  view: Schema.optional(
    Schema.Union([
      Schema.Finite,
      Schema.String.pipe(Schema.check(Schema.isPattern(/^[a-z0-9_-]+$/))),
    ]).pipe(
      Schema.annotate({
        description:
          "The view of `table` whose filter the `enter` event watches. A record enters it when a write makes it match the view's filter and it did not match before; a record staying in the view, or leaving it, starts nothing. Judged on writes only: a filter on a relative date does not fire as time passes.",
      })
    )
  ),
  watchFields: Schema.optional(
    Schema.Array(Schema.String).pipe(
      Schema.annotate({ description: 'Only trigger on update when these fields change' }),
      Schema.check(Schema.isMinLength(1))
    )
  ),
  condition: Schema.optional(ConditionGroupSchema),
}).pipe(
  Schema.check(
    Schema.makeFilter(({ events, view }) => {
      const enters = events.includes('enter')
      if (enters && view === undefined)
        return 'the "enter" event needs "view", the view a record enters'
      if (!enters && view !== undefined)
        return '"view" is read by the "enter" event alone: add it to "events"'
      return true
    })
  ),
  Schema.annotate({
    identifier: 'RecordTrigger',
    title: 'Record Trigger',
    description:
      'Trigger automation when records are created, updated, or deleted. The run reads the row as stored at trigger.data.record (id, created_at, updated_at and the stamped columns included) and, for a record created through the records API or written by an automation step, who made the write at trigger.user ({ id, role, email, name }; id and role read system, email and name empty, for a write no person made).',
  })
)

/** @public */
export type RecordTrigger = Schema.Schema.Type<typeof RecordTriggerSchema>
