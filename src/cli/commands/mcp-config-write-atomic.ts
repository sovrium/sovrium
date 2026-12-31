/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  checkDestination,
  DestinationRefused,
  replaceFile,
  requireReplaceable,
} from './history-restore-write'

/**
 * Throw unless `file` is still reached through no link and owned by the same
 * account. A file with several hard links passes: the rename replaces one name.
 */
export const requireSamePlace = async (projectDir: string, file: string): Promise<void> => {
  const verdict = await checkDestination(projectDir, file)
  if (verdict.kind === 'link' || verdict.kind === 'foreign')
    throw new DestinationRefused(verdict, file)
}

/** Why a destination that changed under a write stops it, in the writer's words. */
export const destinationRefusal = ({ verdict, file }: DestinationRefused): string =>
  verdict.kind === 'foreign'
    ? `Refused: the write would replace ${file}, which belongs to another account. Nothing was written.`
    : `Refused: ${file} is reached through a symlink or is not a plain file. Nothing was written.`

/**
 * Write a config file via temp file + rename, keeping the replaced file's
 * permissions; answers the refusal when the destination changed under it.
 *
 * The rename is atomic on every filesystem this ships to, so a reader (the
 * config watcher, a second tool call, the operator's editor) never observes a
 * half-written config. The temp file is named beside its target rather than in
 * `/tmp`, because a rename across filesystems is a copy and stops being atomic.
 * It is the restore's own writer (`replaceFile`), so both take the same rules:
 * a missing folder is created inside the project one component at a time, the
 * path is checked for links again just before the rename, and the in-place write
 * a file mounted on its own needs re-checks the destination first (a regular
 * file, one link, no link on the way, the same owner).
 *
 * @public
 */
export const writeAtomically = async (
  target: {
    readonly projectDir: string
    readonly absolutePath: string
    readonly relativePath: string
  },
  content: string
): Promise<string | undefined> => {
  const { projectDir } = target
  try {
    await replaceFile(target.absolutePath, new TextEncoder().encode(content), {
      root: projectDir,
      beforeRename: () => requireSamePlace(projectDir, target.relativePath),
      beforeInPlace: () => requireReplaceable(projectDir, target.relativePath),
    })
    return undefined
  } catch (error) {
    if (!(error instanceof DestinationRefused)) throw error
    return destinationRefusal(error)
  }
}
