/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { optionalField } from '@/domain/kernel/config-parsing/optional-field'
import { createRecordResponseSchema, fieldValueSchema } from './tables'

/** The most child tables one duplicate copies along. */
export const MAX_DUPLICATE_CHILD_LINKS = 5

/** A link from a child table to the duplicated record's table. */
const childLinkSchema = Schema.Struct({
  table: Schema.String.pipe(
    Schema.annotate({ description: 'The table whose rows are copied with the record' }),
    Schema.check(Schema.isMinLength(1))
  ),
  field: Schema.String.pipe(
    Schema.annotate({
      description: "That table's many-to-one relationship pointing at the duplicated record",
    }),
    Schema.check(Schema.isMinLength(1))
  ),
})

/**
 * `POST /api/tables/{table}/records/{id}/duplicate`: the body is optional.
 */
export const duplicateRecordRequestSchema = Schema.Struct({
  fields: optionalField(
    Schema.Record(Schema.String, fieldValueSchema).annotate({
      description: 'Values of the copy that replace the copied ones, keyed by field name',
    })
  ),
  children: optionalField(
    Schema.Array(childLinkSchema).pipe(
      Schema.annotate({
        description: `Child rows copied with the record, at most ${MAX_DUPLICATE_CHILD_LINKS} links and 500 rows`,
      }),
      Schema.check(
        Schema.isMaxLength(MAX_DUPLICATE_CHILD_LINKS, {
          message: `a duplicate copies the rows of at most ${MAX_DUPLICATE_CHILD_LINKS} child links`,
        })
      )
    )
  ),
})

/** @public */
export type DuplicateRecordRequest = Schema.Schema.Type<typeof duplicateRecordRequestSchema>

/** The copy, shaped as a create's answer, with where it came from and what came with it. */
export const duplicateRecordResponseSchema = Schema.StructWithRest(
  Schema.Struct({
    ...createRecordResponseSchema.schema.fields,
    duplicatedFrom: Schema.String.annotate({ description: 'The id of the record copied' }),
    children: Schema.Array(
      Schema.Struct({
        ...childLinkSchema.fields,
        count: Schema.Int.annotate({ description: 'How many child rows were copied' }),
      })
    ).annotate({ description: 'The child rows copied with the record, per link' }),
  }),
  [Schema.Record(Schema.String, Schema.Unknown)]
).annotate({ title: 'sovrium:open-keys' })
