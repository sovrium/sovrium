/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { ActionBaseFields } from '../base'
import {
  TransferConnectionPropSchema,
  TransferTimeoutPropSchema,
  TransferTypeSchema,
  transferOperator,
  transferPathProp,
} from './shared'

/** `transfer/rename` — a file moved or renamed on the server, never retried once sent. */
export const TransferRenameActionSchema = Schema.Struct({
  ...ActionBaseFields,
  type: TransferTypeSchema,
  operator: transferOperator('rename'),
  props: Schema.Struct({
    connection: TransferConnectionPropSchema,
    from: transferPathProp('The file to move.'),
    to: transferPathProp('Its new path and name; the step fails when a file already has it.'),
    timeout: TransferTimeoutPropSchema,
  }).pipe(Schema.annotate({ description: 'The connection, the file and where it goes.' })),
}).pipe(
  Schema.annotate({
    identifier: 'TransferRenameAction',
    title: 'Transfer Rename Action',
    description: 'Move or rename one file on an SFTP or FTPS server',
  })
)

/** @public */
export type TransferRenameAction = Schema.Schema.Type<typeof TransferRenameActionSchema>
