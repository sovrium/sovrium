/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { optionalField } from '@/domain/kernel/config-parsing/optional-field'
import { updateRecordResponseSchema } from './tables'

/**
 * `POST /api/tables/{table}/records/{id}/history/{entryId}/restore` answers the
 * record as an update answers it, with what the restore wrote and what it left.
 * Neither list ever names a field the caller may not read.
 *
 * @public Awaiting the restore route (RECVER-1).
 */
export const restoreRecordVersionResponseSchema = Schema.StructWithRest(
  Schema.Struct({
    ...updateRecordResponseSchema.schema.fields,
    restoredFrom: Schema.String.annotate({
      description: 'The id of the history entry whose version was restored',
    }),
    restoredFields: Schema.Array(Schema.String).annotate({
      description:
        'The fields the restore wrote: those the caller may read and write whose value differed from the version',
    }),
    skippedFields: Schema.Array(Schema.String).annotate({
      description:
        'Fields the caller may read whose version value differs but which the restore did not write: she may not write them, or a restore never writes their kind (attachments, signatures, links kept in a link table)',
    }),
  }),
  [Schema.Record(Schema.String, Schema.Unknown)]
).annotate({ title: 'sovrium:open-keys' })

/** @public */
export type RestoreRecordVersionResponse = Schema.Schema.Type<
  typeof restoreRecordVersionResponseSchema
>

/**
 * `GET …/history?named=true` lists only the named versions; any other value, or
 * none, lists the whole history.
 *
 * @public Awaiting the history route's `named` parameter (RECVER-1).
 */
export const recordHistoryQuerySchema = Schema.Struct({
  named: optionalField(
    Schema.Literals(['true', 'false']).annotate({
      description: 'true lists only the versions that carry a name',
    })
  ),
})
