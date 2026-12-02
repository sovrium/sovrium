/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The values a record carries on the wire: a field's value, its displayed
 * form, and the related records a read embeds under `_expanded`. Re-exported
 * by `tables.ts`, whose record schemas name them.
 */

import { Schema } from 'effect'
import { optionalField } from '@/domain/kernel/config-parsing/optional-field'
import { timestampSchema } from '../common'

/**
 * Field value schema (for record data)
 *
 * Represents a value in a record field.
 */
/** The member list, shared so a nesting union can SPREAD it. */
const fieldValueMembers = [
  Schema.String,
  Schema.Finite,
  Schema.Boolean,
  Schema.Null,
  Schema.Array(Schema.Unknown),
  Schema.Record(Schema.String, Schema.Unknown),
] as const

export const fieldValueSchema = Schema.Union([...fieldValueMembers]).annotate({
  identifier: 'FieldValue',
})

/**
 * Formatted field value schema (for display formatting)
 *
 * When format=display is requested, fields may include both value and displayValue.
 */
export const formattedFieldValueSchema = Schema.Union([
  ...fieldValueMembers,
  Schema.Struct({
    value: fieldValueSchema,
    displayValue: optionalField(Schema.String),
  }),
]).annotate({ identifier: 'FormattedFieldValue' })

/**
 * A related record a read embeds under `_expanded` (`expand`): the record as
 * its own table's list read answers the caller, without its `_` blocks.
 */
export const embeddedRecordSchema = Schema.Struct({
  ...Schema.Struct({
    id: Schema.String.annotate({
      description: 'Record identifier: always a string, exact beyond 2^53',
    }),
    fields: Schema.Record(Schema.String, formattedFieldValueSchema).annotate({
      description: "The fields the caller may read on the related record's own table",
    }),
    createdBy: optionalField(
      Schema.String.annotate({ description: 'User who created the record' })
    ),
    updatedBy: optionalField(
      Schema.String.annotate({ description: 'User who last updated the record' })
    ),
    deletedBy: optionalField(
      Schema.String.annotate({ description: 'User who deleted the record' })
    ),
  }).fields,
  ...timestampSchema.fields,
}).annotate({
  identifier: 'EmbeddedRecord',
  description:
    "A related record embedded by `expand`, read under its own table's read rules. It carries no `_` block, and its own relationships stay keys",
})

/**
 * The `_expanded` block: for each relationship a read names in `expand`, the
 * record it links (or `null`), or the list of at most 100 records it links.
 */
export const expandedRecordsSchema = Schema.Record(
  Schema.String,
  Schema.Union([Schema.NullOr(embeddedRecordSchema), Schema.Array(embeddedRecordSchema)])
).annotate({
  description:
    'Related records embedded by `expand`, keyed by field name: a record or `null` for a link to one record, a list of at most 100 records for a link to many',
})
