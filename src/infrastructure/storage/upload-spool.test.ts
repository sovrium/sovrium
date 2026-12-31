/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { chmod, mkdir, mkdtemp, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { assertPrivateSpoolDirectory, openUploadSpool, uploadSpoolDirectory } from './upload-spool'

describe('the upload spool directory', () => {
  const state = { root: '' }

  beforeAll(async () => {
    state.root = await mkdtemp(join(tmpdir(), 'sovrium-spool-check-'))
  })

  afterAll(async () => {
    await rm(state.root, { recursive: true, force: true })
  })

  test("is this process's own, private, and the same for every upload", async () => {
    const first = await uploadSpoolDirectory()
    expect(await uploadSpoolDirectory()).toBe(first)
    expect((await stat(first)).mode & 0o077).toBe(0)
    await assertPrivateSpoolDirectory(first)
  })

  test("the process's directory, removed by a temporary-directory cleaner, is made again", async () => {
    const first = await openUploadSpool()
    const blob = await first.finish()
    await first.discard()
    const gone = await uploadSpoolDirectory()
    await rm(gone, { recursive: true, force: true })
    const second = await openUploadSpool()
    await second.write(new TextEncoder().encode('a meter photo'))
    expect(await (await second.finish()).text()).toBe('a meter photo')
    const remade = await uploadSpoolDirectory()
    expect((await stat(remade)).mode & 0o077).toBe(0)
    await assertPrivateSpoolDirectory(remade)
    await second.discard()
    expect(blob.size).toBe(0)
  })

  test('a directory open to other users is refused, and no spool is opened in it', async () => {
    const shared = join(state.root, 'shared')
    await mkdir(shared)
    await chmod(shared, 0o777)
    await expect(assertPrivateSpoolDirectory(shared)).rejects.toThrow('is open to other users')
    await expect(openUploadSpool(shared)).rejects.toThrow('is open to other users')
  })

  test('a symbolic link to a directory is refused', async () => {
    const real = join(state.root, 'real')
    await mkdir(real, { mode: 0o700 })
    const link = join(state.root, 'link')
    await symlink(real, link)
    await expect(assertPrivateSpoolDirectory(link)).rejects.toThrow('is a symbolic link')
  })

  test('a file in the place of the directory is refused', async () => {
    const file = join(state.root, 'not-a-directory')
    await writeFile(file, '')
    await expect(assertPrivateSpoolDirectory(file)).rejects.toThrow('is not a directory')
  })

  test('a spool is written, read back, and removed', async () => {
    const spool = await openUploadSpool(join(state.root, 'private'))
    await spool.write(new TextEncoder().encode('a floor plan'))
    const blob = await spool.finish()
    expect(await blob.text()).toBe('a floor plan')
    await spool.discard()
    expect(await (blob as ReturnType<typeof Bun.file>).exists()).toBe(false)
  })
})
