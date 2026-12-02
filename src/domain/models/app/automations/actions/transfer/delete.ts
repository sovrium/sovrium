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

/** `transfer/delete` — one file removed from the server; a directory is refused. */
export const TransferDeleteActionSchema = Schema.Struct({
  ...ActionBaseFields,
  type: TransferTypeSchema,
  operator: transferOperator('delete'),
  props: Schema.Struct({
    connection: TransferConnectionPropSchema,
    path: transferPathProp('The file to remove (a directory is refused).'),
    timeout: TransferTimeoutPropSchema,
  }).pipe(Schema.annotate({ description: 'The connection and the file to remove.' })),
}).pipe(
  Schema.annotate({
    identifier: 'TransferDeleteAction',
    title: 'Transfer Delete Action',
    description: 'Remove one file from an SFTP or FTPS server',
  })
)

/** @public */
export type TransferDeleteAction = Schema.Schema.Type<typeof TransferDeleteActionSchema>
