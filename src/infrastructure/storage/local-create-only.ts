/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The local disk's create-only write, apart from the other local operations
 * (`local-adapter.ts`) because it is the one that records its send on the
 * write's claim (`create-only-write.ts`).
 */

import { mkdir, open, stat } from 'node:fs/promises'
import { dirname } from 'node:path'
import { PRIVATE_DIRECTORY_MODE } from '@/infrastructure/filesystem/private-modes'
import { resolveStoragePath, unlinkIfPresent } from './local-adapter'
import { writeContentToHandle } from './upload-content'
import type { UploadContent } from '@/application/ports/services/storage-service'

/**
 * The local disk's `upload` that replaces nothing: the file is created exclusively
 * (`wx`), so `taken` comes back when anything is already stored at `key`,
 * and what is there is left as it was.
 *
 * The exclusive create is the store reporting the key free. Only then, and
 * before any byte is written, `recordSend` records the send on the write's
 * claim; when it answers `false` (the claim is gone) or fails, the empty file
 * just created is removed (while it is still the one this write created) and
 * nothing is written.
 */
export const localUploadCreateOnly = async (
  directory: string,
  key: string,
  content: UploadContent,
  recordSend: () => Promise<boolean>
): Promise<'written' | 'taken'> => {
  const filePath = resolveStoragePath(directory, key)
  await mkdir(dirname(filePath), { recursive: true, mode: PRIVATE_DIRECTORY_MODE })
  const created = await open(filePath, 'wx').catch((error: unknown) => {
    if ((error as { readonly code?: unknown }).code === 'EEXIST') return 'taken' as const
    throw error
  })
  if (created === 'taken') return 'taken'
  // Remove the empty file this write created, and only it: by the time the
  // claim is found gone, a newer writer may have moved its own file onto the
  // path, which the same inode on the same device tells apart.
  const abandon = async (): Promise<void> => {
    const own = await created.stat()
    await created.close()
    const there = await stat(filePath).catch(() => undefined)
    if (there !== undefined && there.ino === own.ino && there.dev === own.dev) {
      await unlinkIfPresent(filePath)
    }
  }
  try {
    if (!(await recordSend())) {
      await abandon()
      return 'taken'
    }
  } catch (error) {
    // Nothing was sent: the empty file this write created is its own to remove.
    await abandon()
    throw error
  }
  try {
    await writeContentToHandle(created, content)
  } finally {
    await created.close()
  }
  return 'written'
}
