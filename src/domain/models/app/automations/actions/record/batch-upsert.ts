/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { TemplateStringSchema } from '../../template'
import { ActionBaseFields } from '../base'
import { RecordWriteOrganizationSchema } from './organization-props'

/**
 * Record Batch Upsert Action (type: record, operator: batchUpsert)
 *
 * Insert or update multiple records in a single operation using a match field.
 * For each item, if a record matching the `matchField` value exists it is
 * updated; otherwise a new record is created.
 */
export const RecordBatchUpsertActionSchema = Schema.Struct({
  ...ActionBaseFields,
  type: Schema.Literal('record').pipe(
    Schema.annotate({
      description: "Constant value 'record' for type discrimination in discriminated unions",
    })
  ),
  operator: Schema.Literal('batchUpsert').pipe(
    Schema.annotate({
      description:
        "Selects the operation within the 'record' action family; it decides which props the step takes",
    })
  ),
  props: Schema.Struct({
    /** Target table name */
    table: TemplateStringSchema.pipe(
      Schema.annotate({ description: 'Table to upsert records in' })
    ),

    /** The organisation written in, in an automation serving every one. */
    organization: Schema.optional(RecordWriteOrganizationSchema),

    /** Template variable referencing an array of record data objects */
    items: TemplateStringSchema.pipe(
      Schema.annotate({
        description:
          'A template naming the list of record data objects to upsert, such as "{{fetchContacts.result}}". Filled in, it must be a list; a code step passes the list itself',
      })
    ),

    /** Field used to match existing records for upsert logic */
    matchField: Schema.String.pipe(
      Schema.annotate({
        description:
          'Field name used to match existing records (e.g., "externalId"). If a record with a matching value exists, it is updated; otherwise a new record is created.',
      }),
      Schema.check(Schema.isMinLength(1))
    ),

    /** Continue processing remaining records if one fails */
    continueOnItemError: Schema.optional(
      Schema.Boolean.pipe(
        Schema.annotate({
          defaultNote: 'false',
          description: 'Continue processing remaining items if one fails (default: false)',
        })
      )
    ),
  }).annotate({
    description: 'The table, the records to write, and the field that decides insert or update.',
  }),
}).pipe(
  Schema.annotate({
    identifier: 'RecordBatchUpsertAction',
    title: 'Record Batch Upsert Action',
    description: 'Insert or update multiple records using a match field',
  })
)

/** @public */
export type RecordBatchUpsertAction = Schema.Schema.Type<typeof RecordBatchUpsertActionSchema>
