/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { TemplateStringSchema } from '../../template'
import { ActionBaseFields } from '../base'
import { ComputerFileTypeSchema, computerFolderProp } from './folder'

/**
 * `computer/search` — the files of a granted folder and its subfolders whose
 * name holds every word of a query.
 *
 * Done by the engine itself, with its own walk confined to the folder: never
 * the operating system's search index, which does not stop at the folder's
 * edge. The walk never follows a link and skips hidden entries. The engine
 * bounds it (how many results, how deep, how many entries, how long) and says
 * when it stopped early; none of those bounds is a key. Only names are
 * matched: the files' text is never read.
 */

/** The longest query a step may write. */
export const MAX_COMPUTER_SEARCH_QUERY_LENGTH = 200

export const ComputerSearchActionSchema = Schema.Struct({
  ...ActionBaseFields,
  type: Schema.Literal('computer').pipe(
    Schema.annotate({
      description: "Constant value 'computer' for type discrimination in discriminated unions",
    })
  ),
  operator: Schema.Literal('search').pipe(
    Schema.annotate({
      description:
        "Selects the operation within the 'computer' action family; 'search' finds files by name in a granted folder and its subfolders",
    })
  ),
  props: Schema.Struct({
    folder: computerFolderProp('The folder to search, with its subfolders.'),
    query: TemplateStringSchema.pipe(
      Schema.annotate({
        description: `The words to look for in file names, a template rendered when the step is reached: a file matches when its name holds every word, ignoring letter case and accents. At most ${String(MAX_COMPUTER_SEARCH_QUERY_LENGTH)} characters as written. It may read run data, even in an automation anyone may start: it chooses which names match, never where the search looks.`,
        examples: ['statement {{trigger.data.month}}', 'contract lefevre'],
      }),
      Schema.check(Schema.isMinLength(1), Schema.isMaxLength(MAX_COMPUTER_SEARCH_QUERY_LENGTH))
    ),
    fileTypes: Schema.optional(
      Schema.Array(ComputerFileTypeSchema).pipe(
        Schema.annotate({
          description:
            'The file extensions to keep, without the dot; a file of another type is left out.',
          defaultNote: 'every file type',
          examples: [['pdf', 'csv']],
        }),
        Schema.check(Schema.isMinLength(1))
      )
    ),
  }).pipe(
    Schema.annotate({
      description: 'The folder to search, the words to find in names, and optionally the types.',
    })
  ),
}).pipe(
  Schema.annotate({
    identifier: 'ComputerSearchAction',
    title: 'Computer Search Action',
    description:
      'Find the files of a granted folder and its subfolders whose name holds every word of the query, newest first. Its output is { results: [{ path, name, size, modifiedAt }], total, more, stoppedEarly, stoppedBy? }: a long answer gives its first results, the true total of the matches found and more: true; a walk the engine had to stop early returns what it found with stoppedEarly: true and stoppedBy saying which of its bounds stopped it (depth, entries or time). Links are never followed and hidden files are skipped. Only names are searched, never the text inside the files. An unbound folder fails folder_not_bound.',
  })
)

/** @public */
export type ComputerSearchAction = Schema.Schema.Type<typeof ComputerSearchActionSchema>
