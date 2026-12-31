/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/**
 * Make the store refuse to delete one object, for every user root included:
 * the file is moved aside and a non-empty directory takes its path, so an
 * `unlink` of that path fails (EISDIR on Linux, EPERM on macOS). A `chmod`
 * would not do: a CI job running as root deletes through it, and the spec
 * would pass while asserting nothing. Answers how to lift the fault: the
 * directory goes and the same bytes come back to the same path.
 */
export const refuseByteDelete = async (localDir: string, key: string) => {
  const path = join(localDir, key)
  const aside = join(localDir, '..', `${key.replaceAll('/', '_')}.held`)
  await rename(path, aside)
  await mkdir(path)
  await writeFile(join(path, 'blocks-the-delete'), 'a directory cannot be unlinked')
  return async () => {
    await rm(path, { recursive: true, force: true })
    await rename(aside, path)
  }
}
