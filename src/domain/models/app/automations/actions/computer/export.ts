/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { TemplateStringSchema } from '../../template'
import { ActionBaseFields } from '../base'
import { ComputerReplacePropSchema, computerFolderProp, computerPathProp } from './folder'

/**
 * `computer/export` — a file of one of the app's buckets copied into a
 * granted folder, any content: the way the app's documents reach the
 * person's folders. The file is written without execute permission and, on
 * macOS, marked as come from elsewhere. Not offered to agents.
 */
export const ComputerExportActionSchema = Schema.Struct({
  ...ActionBaseFields,
  type: Schema.Literal('computer').pipe(
    Schema.annotate({
      description: "Constant value 'computer' for type discrimination in discriminated unions",
    })
  ),
  operator: Schema.Literal('export').pipe(
    Schema.annotate({
      description:
        "Selects the operation within the 'computer' action family; 'export' copies a bucket file into a granted folder",
    })
  ),
  props: Schema.Struct({
    bucket: Schema.String.pipe(
      Schema.annotate({
        description:
          'The bucket the file is in: a name from buckets. Written literally, never a template.',
        examples: ['quotes'],
      }),
      Schema.check(Schema.isMinLength(1))
    ),
    key: TemplateStringSchema.pipe(
      Schema.annotate({
        description:
          "The file's key in the bucket, often an earlier step's result. In an automation anyone may start, a template is refused at validation.",
        examples: ['{{steps.renderQuote.result.key}}'],
      }),
      Schema.check(Schema.isMinLength(1))
    ),
    folder: computerFolderProp('The folder to write the file into.'),
    path: computerPathProp(
      'Where the file goes in the folder, with its name; missing subfolders are created.'
    ),
    replace: ComputerReplacePropSchema,
  }).pipe(
    Schema.annotate({
      description:
        'The bucket file, the folder and the path it goes to, and whether to replace a file there.',
    })
  ),
}).pipe(
  Schema.annotate({
    identifier: 'ComputerExportAction',
    title: 'Computer Export Action',
    description:
      "Copy a file of one of the app's buckets into a granted folder, whatever its content. Its output is { path, size, sha256 }. A file already there fails file_exists unless replace: true; one over SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES fails file_too_large and writes nothing; a bucket the app does not declare is refused at validation.",
  })
)

/** @public */
export type ComputerExportAction = Schema.Schema.Type<typeof ComputerExportActionSchema>
