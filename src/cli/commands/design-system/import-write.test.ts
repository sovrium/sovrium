/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { chmod, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { writeAtomically } from './import-write'

/** The permission bits of a file: its mode without the file type. */
const modeOf = async (path: string): Promise<number> => (await stat(path)).mode & 0o777

const ORIGINAL = 'name: harbour-ops\ndesign:\n  colors:\n    primary: "#1d4ed8"\n'
const PATCHED = 'name: harbour-ops\ndesign:\n  colors:\n    primary: "#0f766e"\n'

describe('writeAtomically', () => {
  let dir = ''
  let config = ''

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'sovrium-atomic-write-'))
    config = join(dir, 'app.yaml')
    await writeFile(config, ORIGINAL, 'utf-8')
    await chmod(config, 0o600)
  })

  afterEach(async () => {
    // The folder may have been made read-only by a test.
    await chmod(dir, 0o755)
    await rm(dir, { recursive: true, force: true })
  })

  test('keeps the permission bits of the file it replaces', async () => {
    await writeAtomically(config, PATCHED)

    expect(await readFile(config, 'utf-8')).toBe(PATCHED)
    expect(await modeOf(config)).toBe(0o600)
  })

  test('leaves the original file, its bytes and its mode untouched when the write fails', async () => {
    // A folder that cannot be written to: the temp file beside the target cannot be created.
    await chmod(dir, 0o500)

    await expect(writeAtomically(config, PATCHED)).rejects.toThrow()

    await chmod(dir, 0o755)
    expect(await readFile(config, 'utf-8')).toBe(ORIGINAL)
    expect(await modeOf(config)).toBe(0o600)
    expect(await readdir(dir)).toEqual(['app.yaml'])
  })
})
