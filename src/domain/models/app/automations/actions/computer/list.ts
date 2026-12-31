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
 * `computer/list` — one level of a granted folder, or of a subfolder of it.
 *
 * Done by the engine itself, confined to the folder. The engine picks the
 * window; the output always carries the true total and whether entries were
 * left out.
 */
export const ComputerListActionSchema = Schema.Struct({
  ...ActionBaseFields,
  type: Schema.Literal('computer').pipe(
    Schema.annotate({
      description: "Constant value 'computer' for type discrimination in discriminated unions",
    })
  ),
  operator: Schema.Literal('list').pipe(
    Schema.annotate({
      description:
        "Selects the operation within the 'computer' action family; 'list' lists one level of a granted folder",
    })
  ),
  props: Schema.Struct({
    folder: computerFolderProp('The folder to list.'),
    path: Schema.optional(computerPathProp('The subfolder to list instead of the folder itself.')),
  }).pipe(
    Schema.annotate({ description: 'The folder, and optionally the subfolder of it, to list.' })
  ),
}).pipe(
  Schema.annotate({
    identifier: 'ComputerListAction',
    title: 'Computer List Action',
    description:
      'List the files and subfolders of one level of a granted folder, in name order. Its output is { entries: [{ name, path, kind, size, modifiedAt }], total, more }: kind is file, folder, link or other; a long folder gives its first entries, the true total and more: true. A link or a special file is listed as what it is and never followed.',
  })
)

/** @public */
export type ComputerListAction = Schema.Schema.Type<typeof ComputerListActionSchema>
