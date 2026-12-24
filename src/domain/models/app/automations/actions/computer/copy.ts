/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { ActionBaseFields } from '../base'
import { ComputerReplacePropSchema, computerFolderProp, computerPathProp } from './folder'

/**
 * `computer/copy` — a file copied inside a granted folder, or into another
 * granted folder. The source is unchanged and the copy holds the same bytes,
 * with no execute permission.
 */
export const ComputerCopyActionSchema = Schema.Struct({
  ...ActionBaseFields,
  type: Schema.Literal('computer').pipe(
    Schema.annotate({
      description: "Constant value 'computer' for type discrimination in discriminated unions",
    })
  ),
  operator: Schema.Literal('copy').pipe(
    Schema.annotate({
      description:
        "Selects the operation within the 'computer' action family; 'copy' copies a file of a granted folder",
    })
  ),
  props: Schema.Struct({
    folder: computerFolderProp('The folder the file is in.'),
    path: computerPathProp('The file to copy.'),
    to: computerPathProp(
      'Where the file goes, with its name: relative to toFolder when it is given, else to folder.'
    ),
    toFolder: Schema.optional(
      computerFolderProp(
        'Another granted folder to copy the file into. Omitted, the file stays in folder.'
      )
    ),
    replace: ComputerReplacePropSchema,
  }).pipe(
    Schema.annotate({
      description: 'The file to copy, where the copy goes, and whether to replace a file there.',
    })
  ),
}).pipe(
  Schema.annotate({
    identifier: 'ComputerCopyAction',
    title: 'Computer Copy Action',
    description:
      'Copy a file inside a granted folder, or into another granted folder (toFolder). Its output is { path, toFolder, to, size, sha256 }. A file already at the target fails file_exists unless replace: true; a missing source fails file_not_found; a file over SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES fails file_too_large and copies nothing.',
  })
)

/** @public */
export type ComputerCopyAction = Schema.Schema.Type<typeof ComputerCopyActionSchema>
