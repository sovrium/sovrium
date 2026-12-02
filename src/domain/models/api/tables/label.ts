/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { recordHistoryEntrySchema } from './comments'

/** The longest name a version may carry, counted after trimming. */
const MAX_VERSION_LABEL_LENGTH = 100

/**
 * `PUT /api/tables/{table}/records/{id}/history/{entryId}/label`: a name for the
 * version an entry left, or `null` (or an empty text) to remove it. The
 * 100-character bound is the route's to answer with its own sentence, so a
 * name that is too long is not refused here.
 *
 * @public Awaiting the label route (RECVER-1).
 */
export const labelRecordVersionRequestSchema = Schema.Struct({
  label: Schema.NullOr(Schema.String).annotate({
    description: `The version's name, at most ${MAX_VERSION_LABEL_LENGTH} characters after trimming; null or an empty text removes it`,
  }),
})

/** @public */
export type LabelRecordVersionRequest = Schema.Schema.Type<typeof labelRecordVersionRequestSchema>

/**
 * The answer to naming a version: the entry as the caller's history shows it.
 *
 * @public Awaiting the label route (RECVER-1).
 */
export const labelRecordVersionResponseSchema = Schema.Struct({
  entry: recordHistoryEntrySchema.annotate({
    description: 'The history entry, as the caller reads it, with its new name',
  }),
})
