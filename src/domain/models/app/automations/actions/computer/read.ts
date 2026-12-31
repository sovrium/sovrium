/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { ActionBaseFields } from '../base'
import { computerFolderProp, computerPathProp } from './folder'

/**
 * `computer/read` — the text of a UTF-8 file in a granted folder.
 *
 * The text reaches later steps of the same run in memory only: run history
 * keeps the folder, the path, the size, the modification time and the
 * SHA-256, never the content. A binary file goes through a bucket instead
 * (`computer/import`).
 */
export const ComputerReadActionSchema = Schema.Struct({
  ...ActionBaseFields,
  type: Schema.Literal('computer').pipe(
    Schema.annotate({
      description: "Constant value 'computer' for type discrimination in discriminated unions",
    })
  ),
  operator: Schema.Literal('read').pipe(
    Schema.annotate({
      description:
        "Selects the operation within the 'computer' action family; 'read' reads a text file of a granted folder",
    })
  ),
  props: Schema.Struct({
    folder: computerFolderProp('The folder the file is in.'),
    path: computerPathProp('The file to read.'),
  }).pipe(Schema.annotate({ description: 'The folder, and the text file in it, to read.' })),
}).pipe(
  Schema.annotate({
    identifier: 'ComputerReadAction',
    title: 'Computer Read Action',
    description:
      'Read a text file (UTF-8: CSV, JSON, Markdown, plain text) of a granted folder. Its output is { path, size, modifiedAt, sha256, text }; later steps of the run read the text, and run history keeps everything but the text. A file that is not UTF-8 text fails file_type_refused (import it into a bucket instead), a missing one file_not_found, one over SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES file_too_large.',
  })
)

/** @public */
export type ComputerReadAction = Schema.Schema.Type<typeof ComputerReadActionSchema>
