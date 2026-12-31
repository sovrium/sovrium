/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { ActionBaseFields } from '../base'
import { DocumentOutputSchema } from '../document/shared'
import {
  TransferConnectionPropSchema,
  TransferTimeoutPropSchema,
  TransferTypeSchema,
  transferOperator,
  transferPathProp,
} from './shared'

/**
 * `transfer/download` — a server file streamed into the app's storage.
 *
 * Fails, keeping nothing, once it passes `SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES`.
 * Its output is a file reference a later step reads (`{ step: <name> }`).
 */
export const TransferDownloadActionSchema = Schema.Struct({
  ...ActionBaseFields,
  type: TransferTypeSchema,
  operator: transferOperator('download'),
  props: Schema.Struct({
    connection: TransferConnectionPropSchema,
    path: transferPathProp('The file to read from the server.'),
    output: Schema.optional(
      DocumentOutputSchema.pipe(
        Schema.annotate({
          description:
            "Where the file is stored: temporary storage by default, under the server file's name, or a record's attachment field",
        })
      )
    ),
    timeout: TransferTimeoutPropSchema,
  }).pipe(
    Schema.annotate({
      description: 'The connection, the file to read, and where it is stored.',
    })
  ),
}).pipe(
  Schema.annotate({
    identifier: 'TransferDownloadAction',
    title: 'Transfer Download Action',
    description:
      'Read a file from an SFTP or FTPS server into storage, bounded as its bytes arrive',
  })
)

/** @public */
export type TransferDownloadAction = Schema.Schema.Type<typeof TransferDownloadActionSchema>
