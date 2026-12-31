/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Taking back a change the running app refused: every file it wrote gets its
 * earlier bytes, one it created goes, one it took away comes back.
 */

import { readFile } from 'node:fs/promises'
import { relative, resolve } from 'node:path'
import { landingPathOf } from '@/infrastructure/config/shared-folders'
import { requireSamePlace } from './mcp-config-write-atomic'
import { commitWrites, inLandingOrder } from './mcp-config-write-commit'
import { withConfigWriteLock } from './mcp-config-write-lock'
import { keepMadeFiles } from './mcp-config-write-made'
import type { MadeFiles } from './config-history-versions'
import type { ConfigWriteContext } from './mcp-config-write'
import type { ConfigEditFileNow } from '@/application/ports/services/config-edit-workspace'
import type { TextChange } from '@/domain/kernel/config-parsing/ref-text-write-back'

/** What a change did: its files, by path from the project, and what requests had created before it. */
interface DoneChange {
  readonly changes: readonly TextChange[]
  readonly madeBefore: MadeFiles
}

/**
 * Put the bytes a change replaced back, under the write lock, only while every
 * file still holds the change: an edit someone saved in between is theirs, and
 * the files of one change are never left half put back. Says what they hold
 * once done.
 */
export const putBack = async (
  context: Readonly<ConfigWriteContext>,
  { changes, madeBefore }: DoneChange
): Promise<ConfigEditFileNow> => {
  // At its real path, as the write that is put back opened it.
  const projectDir = await landingPathOf(context.projectDir)
  const files = await Promise.all(
    changes.map(async ({ path, before, after }) => ({
      path: await landingPathOf(resolve(context.projectDir, path)),
      // The commit goes from what was written back to what was there.
      before: after,
      after: before,
    }))
  )
  try {
    const locked = await withConfigWriteLock(
      context.configPath,
      async (): Promise<ConfigEditFileNow> => {
        const now = await Promise.all(
          files.map(({ path }) => readFile(path, 'utf-8').catch(() => undefined))
        )
        // One already as it was needs nothing: it was left in place.
        const changed = files.flatMap((file, index) =>
          now[index] === file.after ? [] : [{ file, now: now[index] }]
        )
        // Gone, put there or rewritten since: someone else's, left alone.
        if (changed.some(({ file, now: held }) => held !== file.before)) return 'saved-since'
        const root = await landingPathOf(resolve(context.configPath))
        await commitWrites(
          inLandingOrder(
            changed.map(({ file }) => file),
            root
          ),
          {
            projectDir,
            beforeEach: ({ path }) => requireSamePlace(projectDir, relative(projectDir, path)),
          }
        )
        await keepMadeFiles(context, madeBefore)
        return 'previous'
      }
    )
    // The lock not taken: nothing was put back.
    return locked._tag === 'Ran' ? locked.value : 'refused-change'
  } catch {
    // The write back failed: the refused change is what the files still hold.
    return 'refused-change'
  }
}
