/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { isProjectFilePathCheck } from './page-file-path'

/**
 * Page Source Schema
 *
 * Alternative to inline components — loads page content from a file.
 */
export const PageSourceSchema = Schema.Struct({
  file: Schema.String.pipe(
    Schema.annotate({
      description:
        "Markdown file the page body is read from, such as 'content/about.md'. Relative to the folder that holds the config, and inside it: no leading '/', no '..' segment.",
    }),
    Schema.check(Schema.isMinLength(1), isProjectFilePathCheck)
  ),
}).pipe(
  Schema.annotate({
    identifier: 'PageSource',
    title: 'Page Source',
    description: 'File-based content source for the page',
  })
)

/** @public */
export type PageSource = typeof PageSourceSchema.Type
