/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What putting an earlier state of the app back writes and takes away: the
 * texts its files had, and the files requests created since, which go.
 *
 * Only a file a request created is ever taken away, and only as a request left
 * it: one changed since holds somebody's work, so nothing is put back over it.
 * One the person put in the project stays, whether the app put back uses it or
 * not.
 */

import { digestOfText, madeSince } from './config-history-made'
import type { AppFiles } from './assist-history-files'
import type { MadeFiles } from './config-history-versions'

/** An earlier state to put back: files by path in the project, and what is taken away. */
export interface PutBack {
  readonly files: AppFiles
  readonly removed: readonly string[]
  /** The files requests had created, once this is put back. */
  readonly made: MadeFiles
}

/** Going back to a point: every file it kept, those requests created since gone. */
export const goingBack = (
  { files, made }: { readonly files: AppFiles; readonly made: MadeFiles },
  now: MadeFiles
): PutBack => ({ files, removed: madeSince(now, { made, files: Object.keys(files) }), made })

/** Whether a file going back would take away was changed by somebody since a request wrote it. */
export const takesSomebodysWork = (
  removed: readonly string[],
  now: AppFiles,
  made: MadeFiles
): boolean =>
  removed.some((path) => {
    const text = now[path]
    return text !== undefined && digestOfText(text) !== made[path]
  })
