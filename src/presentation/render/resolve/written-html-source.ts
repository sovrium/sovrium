/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Tells an `htmlSrc` WRITTEN in full from one FILLED by a value.
 *
 * A `customHTML` may take part of its path, or all of it, from the page
 * address, a record or any other reference. Such a path reaches HTML files
 * only (`custom-html-resolver.ts`), where one written in full reads the file the
 * author named. Once the references resolve both are plain paths, so the ones
 * written in full are stamped before, with the texts written empty
 * (`authored-empty-text.ts`): template placements inlined, their variables
 * filled, and nothing else. A path carrying no stamp counts as filled.
 */

import { isWrittenInFull } from '@/domain/models/app/pages/page-file-path'

/** The render-time field a `customHTML` whose `htmlSrc` is written in full carries. */
export const WRITTEN_HTML_SOURCE_KEY = '_htmlSrcWritten'

/** Whether a node, its references not resolved yet, names its HTML file in full. */
export const writesHtmlSourceInFull = (node: Readonly<Record<string, unknown>>): boolean =>
  node['type'] === 'customHTML' &&
  typeof node['htmlSrc'] === 'string' &&
  isWrittenInFull(node['htmlSrc'])
