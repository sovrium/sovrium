/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { ConditionGroupSchema } from '../../conditions'
import { TemplateStringSchema } from '../../template'
import { ActionBaseFields } from '../base'
import { RecordWriteOrganizationSchema } from './organization-props'

/**
 * Record Upsert Action (type: record, operator: upsert)
 *
 * Atomic create-or-update on a single record. Requires a `table`,
 * `data` payload, and either an `id` (primary key lookup) or a `filter`
 * with conditions to match the existing record. If a match is found
 * the record is updated; otherwise a new record is created.
 *
 * The `id` and `filter` props are mutually exclusive — providing both
 * is a schema validation error (enforced in the cross-validation layer).
 */
export const RecordUpsertActionSchema = Schema.Struct({
  ...ActionBaseFields,
  type: Schema.Literal('record').pipe(
    Schema.annotate({
      description: "Constant value 'record' for type discrimination in discriminated unions",
    })
  ),
  operator: Schema.Literal('upsert').pipe(
    Schema.annotate({
      description:
        "Selects the operation within the 'record' action family; it decides which props the step takes",
    })
  ),
  props: Schema.Struct({
    table: Schema.String.pipe(
      Schema.annotate({ description: 'Target table name' }),
      Schema.check(Schema.isMinLength(1))
    ),

    /** The organisation written in, in an automation serving every one. */
    organization: Schema.optional(RecordWriteOrganizationSchema),
    data: Schema.Record(Schema.String, Schema.Unknown).pipe(
      Schema.annotate({
        description: 'Record field values to create or update (supports template variables)',
      })
    ),
    id: Schema.optional(
      TemplateStringSchema.pipe(
        Schema.annotate({
          description: 'Primary key of the record to upsert (mutually exclusive with filter)',
        })
      )
    ),
    filter: Schema.optional(ConditionGroupSchema),
    runAs: Schema.optional(
      Schema.Literals(['system', 'triggering-user']).pipe(
        Schema.annotate({
          description:
            "Action-ownership attribution for the write. 'system' (default): authorship (created-by on the create branch, updated-by on both branches) is attributed to the durable system actor. 'triggering-user': attribute authorship, and the write session, to the user who triggered the automation when one exists (form submitter, record-event actor, authenticated webhook caller), falling back to the system actor for user-less triggers (a cron schedule, or an automation-call from a run nobody started). Omitting the field is byte-identical to 'system'. A run someone started by hand (a manual trigger, a table button, an MCP action template or automation tool), and any automation it calls through automation-call at any depth, is always attributed to that person, whatever this option says.",
        })
      )
    ),
  }).annotate({
    description:
      'The table, how an existing record is found, the values to write, and whose permissions apply.',
  }),
}).pipe(
  Schema.annotate({
    identifier: 'RecordUpsertAction',
    title: 'Record Upsert Action',
    description: 'Atomically create a record if not found, or update it if it exists',
  })
)

/** @public */
export type RecordUpsertAction = Schema.Schema.Type<typeof RecordUpsertActionSchema>
