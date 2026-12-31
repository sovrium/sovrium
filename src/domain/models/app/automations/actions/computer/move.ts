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
 * `computer/move` — a file moved or renamed inside a granted folder, or into
 * another granted folder. The source is gone afterwards and the target holds
 * the same bytes, with no execute permission.
 */
export const ComputerMoveActionSchema = Schema.Struct({
  ...ActionBaseFields,
  type: Schema.Literal('computer').pipe(
    Schema.annotate({
      description: "Constant value 'computer' for type discrimination in discriminated unions",
    })
  ),
  operator: Schema.Literal('move').pipe(
    Schema.annotate({
      description:
        "Selects the operation within the 'computer' action family; 'move' moves or renames a file of a granted folder",
    })
  ),
  props: Schema.Struct({
    folder: computerFolderProp('The folder the file is in.'),
    path: computerPathProp('The file to move.'),
    to: computerPathProp(
      'Where the file goes, with its name: relative to toFolder when it is given, else to folder.'
    ),
    toFolder: Schema.optional(
      computerFolderProp(
        'Another granted folder to move the file into. Omitted, the file stays in folder.'
      )
    ),
    replace: ComputerReplacePropSchema,
  }).pipe(
    Schema.annotate({
      description: 'The file to move, where it goes, and whether to replace a file there.',
    })
  ),
}).pipe(
  Schema.annotate({
    identifier: 'ComputerMoveAction',
    title: 'Computer Move Action',
    description:
      'Move or rename a file inside a granted folder, or into another granted folder (toFolder). Its output is { path, toFolder, to }. A file already at the target fails file_exists unless replace: true; a missing source fails file_not_found; a toFolder nobody granted fails folder_not_bound and leaves the source where it was.',
  })
)

/** @public */
export type ComputerMoveAction = Schema.Schema.Type<typeof ComputerMoveActionSchema>
