/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

// The path of a file, or a directory, a page reads by name: `customHTML.htmlSrc`,
// `markdown.file`, `source.file` and `contentDir.directory`. One rule for the
// four, read when the config loads and again by each reader, since an `htmlSrc`
// can be filled from the page address after the config was accepted.

/**
 * Whether a path names something below the project folder BY ITS SPELLING:
 * relative, written with `/`, with no `..` segment, no drive letter and no home
 * shorthand. A leading `./`, a trailing `/` and a doubled `/` are harmless and
 * accepted, unlike in an asset path (`isContainedPath`), whose spelling is also
 * the name an action calls the asset by.
 *
 * Where a symbolic link leads cannot be seen from the spelling; the reader
 * checks that against the filesystem.
 */
export const isProjectFilePath = (path: string): boolean =>
  !path.startsWith('/') &&
  !path.startsWith('~') &&
  !path.includes('\\') &&
  !/^[A-Za-z]:/.test(path) &&
  !path.split('/').includes('..')

/** Whether a path is written in full: none of it is filled by a reference when the page opens. */
export const isWrittenInFull = (path: string): boolean => !/\$|\{\{/.test(path)

/** The refusal for a page path that leaves the project folder: the value, then what to write. */
export const projectFilePathRefusal = (path: string): string =>
  `the path ${JSON.stringify(path)} must stay inside the app: write it relative to the folder that holds the config, with '/' and no '..' segment, such as 'content/about.md'. What a page reads by path stays in the app, even when the app lists folders under sharedFolders: copy it into the app.`

/** The check each of the four keys adds to its own description. */
export const isProjectFilePathCheck = Schema.makeFilter(
  (path: string) => isProjectFilePath(path) || projectFilePathRefusal(path)
)
