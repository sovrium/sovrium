/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { TemplateStringSchema } from '../../template'
import { ActionBaseFields } from '../base'
import { FileRefSchema } from '../document/shared'
import {
  TransferConnectionPropSchema,
  TransferTimeoutPropSchema,
  TransferTypeSchema,
  transferOperator,
  transferPathProp,
} from './shared'

/**
 * `transfer/upload` — a file the run holds, or text, written to the server.
 *
 * Written under `<name>.sovrium-<id>.part` in the target directory, then
 * renamed: the name the step was given never holds a partial file. Never
 * retried once a byte may have reached the server.
 */
export const TransferUploadActionSchema = Schema.Struct({
  ...ActionBaseFields,
  type: TransferTypeSchema,
  operator: transferOperator('upload'),
  props: Schema.Struct({
    connection: TransferConnectionPropSchema,
    input: Schema.optional(FileRefSchema),
    content: Schema.optional(
      TemplateStringSchema.pipe(
        Schema.annotate({
          description:
            'Text to write as the file, in UTF-8, in place of input (a CSV a previous step rendered, for instance)',
        })
      )
    ),
    path: transferPathProp('Where the file is written on the server, with its name.'),
    ifExists: Schema.optional(
      Schema.Literals(['fail', 'replace']).pipe(
        Schema.annotate({
          defaultNote: 'fail',
          description:
            'When a file already has that name: fail leaves it untouched and fails the step; replace overwrites it.',
        })
      )
    ),
    createDirectories: Schema.optional(
      Schema.Boolean.pipe(
        Schema.annotate({
          defaultNote: 'false',
          description:
            "Create the path's missing directories, inside the connection's baseDirectory only",
        })
      )
    ),
    timeout: TransferTimeoutPropSchema,
  }).pipe(
    Schema.annotate({
      description: 'The connection, the file (input) or the text (content), and where it goes.',
    }),
    Schema.check(
      Schema.makeFilter((props) =>
        (props.input === undefined) === (props.content === undefined)
          ? 'a transfer upload takes exactly one of input (a file) or content (text)'
          : true
      )
    )
  ),
}).pipe(
  Schema.annotate({
    identifier: 'TransferUploadAction',
    title: 'Transfer Upload Action',
    description:
      'Write a file or text to an SFTP or FTPS server, by a temporary name renamed once complete',
  })
)

/** @public */
export type TransferUploadAction = Schema.Schema.Type<typeof TransferUploadActionSchema>
