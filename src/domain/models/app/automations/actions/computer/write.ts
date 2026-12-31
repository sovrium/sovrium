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
 * `computer/write` — text written to a file of a granted folder.
 *
 * Written to a temporary file beside it and renamed into place, so a reader
 * of the folder never sees half a file; missing subfolders are created. The
 * file is created without execute permission. Run history keeps what was
 * written as metadata, never the content.
 */
export const ComputerWriteActionSchema = Schema.Struct({
  ...ActionBaseFields,
  type: Schema.Literal('computer').pipe(
    Schema.annotate({
      description: "Constant value 'computer' for type discrimination in discriminated unions",
    })
  ),
  operator: Schema.Literal('write').pipe(
    Schema.annotate({
      description:
        "Selects the operation within the 'computer' action family; 'write' writes text to a file of a granted folder",
    })
  ),
  props: Schema.Struct({
    folder: computerFolderProp('The folder to write into.'),
    path: computerPathProp('The file to write, with its name; missing subfolders are created.'),
    content: TemplateStringSchema.pipe(
      Schema.annotate({
        description:
          'The text to write, in UTF-8: a template rendered when the step is reached, which may read run data even in an automation anyone may start. Binary content goes through a bucket (computer/export).',
        examples: ['{{steps.renderCsv.text}}'],
      })
    ),
    replace: ComputerReplacePropSchema,
  }).pipe(
    Schema.annotate({
      description:
        'The folder, the file in it, the text to write, and whether to replace a file there.',
    })
  ),
}).pipe(
  Schema.annotate({
    identifier: 'ComputerWriteAction',
    title: 'Computer Write Action',
    description:
      'Write text to a file of a granted folder, creating missing subfolders; a reader of the folder never sees half a file. Its output is { path, size, sha256 }. A file already there fails file_exists unless replace: true; text over SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES fails file_too_large and writes nothing. Files are never deleted by this family.',
  })
)

/** @public */
export type ComputerWriteAction = Schema.Schema.Type<typeof ComputerWriteActionSchema>
