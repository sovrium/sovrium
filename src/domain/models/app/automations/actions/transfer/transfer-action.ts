/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { TransferDeleteActionSchema } from './delete'
import { TransferDownloadActionSchema } from './download'
import { TransferListActionSchema } from './list'
import { TransferRenameActionSchema } from './rename'
import { TransferUploadActionSchema } from './upload'

/** Transfer Action — files moved to and from an SFTP or FTPS server over a connection. */
export const TransferActionSchema = Schema.Union([
  TransferUploadActionSchema,
  TransferDownloadActionSchema,
  TransferListActionSchema,
  TransferRenameActionSchema,
  TransferDeleteActionSchema,
]).pipe(
  Schema.annotate({
    identifier: 'TransferAction',
    title: 'Transfer Action',
    description:
      'File-server operations over an sftp or ftp connection: upload, download, list, rename and delete',
  })
)

/** @public */
export type TransferAction = Schema.Schema.Type<typeof TransferActionSchema>
