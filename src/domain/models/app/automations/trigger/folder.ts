/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { ComputerFileTypeSchema, computerFolderProp } from '../actions/computer/folder'
import { TriggerHistorySchema } from './trigger-history'
import { TriggerNameSchema } from './trigger-name'

/**
 * Folder Trigger
 *
 * Starts a run for each file that finishes arriving directly in a granted
 * folder of the person's computer: a scanned receipt, a downloaded statement.
 *
 * The config names the folder, never a path to it: the person grants where it
 * is in the desktop app, or the operator binds it with
 * `SOVRIUM_COMPUTER_FOLDER_<NAME>` on a server. How often the folder is looked
 * at, how long a file must stay unchanged to count as finished, and which
 * in-progress names are ignored are the engine's, never keys (ADR-069).
 *
 * A file's name and content are chosen by whoever fills the folder, so this
 * trigger is one anyone may start: its file fields are run data like a form's.
 */

export const FolderTriggerSchema = Schema.Struct({
  type: Schema.Literal('folder').pipe(
    Schema.annotate({
      description: "Constant value 'folder' for type discrimination in discriminated unions",
    })
  ),

  /** Name of this trigger within its automation (defaults to its type) */
  name: Schema.optional(TriggerNameSchema),

  /** How much of a run this trigger starts is kept once it ends (defaults to `full`) */
  history: Schema.optional(TriggerHistorySchema),

  folder: computerFolderProp(
    'The granted folder whose new files start a run: one run per file that finishes arriving directly in it (subfolders are not watched), and one more each time that file changes.'
  ),

  fileTypes: Schema.optional(
    Schema.Array(ComputerFileTypeSchema).pipe(
      Schema.annotate({
        description:
          'The file extensions that start a run, without the dot; a file of another type is left alone.',
        defaultNote: 'every file type',
        examples: [['pdf', 'jpg', 'png']],
      }),
      Schema.check(Schema.isMinLength(1))
    )
  ),
}).pipe(
  Schema.annotate({
    identifier: 'FolderTrigger',
    title: 'Folder Trigger',
    description:
      "Trigger automation when a file finishes arriving in a granted folder of the computer. The run's trigger data is `file`: `{ folder, path, name, extension, size, modifiedAt }`. Files already in the folder when it is first seen start nothing; files that arrived while the app was stopped or the automation was paused start their run afterwards.",
  })
)

/** @public */
export type FolderTrigger = Schema.Schema.Type<typeof FolderTriggerSchema>
