/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { optionalField } from '@/domain/kernel/config-parsing/optional-field'

/**
 * What a records list read with `named=<field>:<text>` answers beside its page:
 * the record that goes by that name, looked up over the whole table. `null`
 * covers every reason there is none to show the caller, a record she may not
 * read included, so the answer never tells her that one exists.
 */
export const namedRecordSchema = Schema.Struct({
  id: Schema.String.annotate({
    description: 'Record identifier: always a string, exact beyond 2^53',
  }),
  name: Schema.String.annotate({ description: "The field's text, as the caller reads it" }),
})

/** The answer's `named` key: absent unless `named` was sent, and after the first page. */
export const namedRecordField = optionalField(
  Schema.NullOr(namedRecordSchema).annotate({
    description:
      'With `named`, on the first page: the record that goes by that name, whether or not it is among `records`, or `null` when there is none the caller may read',
  })
)

/** The record that goes by the name asked, as the caller reads it. */
export type NamedRecord = Schema.Schema.Type<typeof namedRecordSchema>
