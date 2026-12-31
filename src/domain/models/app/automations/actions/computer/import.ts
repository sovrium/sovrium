/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { TemplateStringSchema } from '../../template'
import { ActionBaseFields } from '../base'
import { computerFolderProp, computerPathProp } from './folder'

/**
 * `computer/import` — a file of a granted folder copied into one of the app's
 * buckets, any content: the way a binary file enters the app.
 *
 * Uses the same storage as the `file` family, so its output is a stored file
 * any `file` step or attachment column reads. Not offered to agents.
 */
export const ComputerImportActionSchema = Schema.Struct({
  ...ActionBaseFields,
  type: Schema.Literal('computer').pipe(
    Schema.annotate({
      description: "Constant value 'computer' for type discrimination in discriminated unions",
    })
  ),
  operator: Schema.Literal('import').pipe(
    Schema.annotate({
      description:
        "Selects the operation within the 'computer' action family; 'import' copies a file from a granted folder into a bucket",
    })
  ),
  props: Schema.Struct({
    folder: computerFolderProp('The folder the file is in.'),
    path: computerPathProp('The file to import.'),
    bucket: Schema.String.pipe(
      Schema.annotate({
        description:
          'The bucket to store the file in: a name from buckets. Written literally, never a template.',
        examples: ['bank-statements'],
      }),
      Schema.check(Schema.isMinLength(1))
    ),
    key: Schema.optional(
      TemplateStringSchema.pipe(
        Schema.annotate({
          description:
            "The file's key in the bucket. Omitted, the engine picks one from the file's name. In an automation anyone may start, a template is refused at validation.",
          examples: ['statements/{{trigger.data.month}}.csv'],
        }),
        Schema.check(Schema.isMinLength(1))
      )
    ),
  }).pipe(
    Schema.annotate({
      description: 'The folder and the file in it, and the bucket (and key) to store it under.',
    })
  ),
}).pipe(
  Schema.annotate({
    identifier: 'ComputerImportAction',
    title: 'Computer Import Action',
    description:
      "Copy a file of a granted folder into one of the app's buckets, whatever its content. Its output is the file family's stored file: { key, filename, contentType, size }. A missing file fails file_not_found, one over SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES file_too_large; a bucket the app does not declare is refused at validation.",
  })
)

/** @public */
export type ComputerImportAction = Schema.Schema.Type<typeof ComputerImportActionSchema>
