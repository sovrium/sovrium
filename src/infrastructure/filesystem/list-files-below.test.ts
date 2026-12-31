/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { listFilesBelow } from './list-files-below'

let scratch = ''

beforeEach(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'sovrium-list-files-below-'))
})

afterEach(async () => {
  await rm(scratch, { recursive: true, force: true })
})

describe('listFilesBelow', () => {
  test('lists nested regular files as sorted POSIX paths', async () => {
    const root = join(scratch, 'root')
    await mkdir(join(root, 'b', 'c'), { recursive: true })
    await writeFile(join(root, 'z.txt'), 'z')
    await writeFile(join(root, 'b', 'c', 'deep.txt'), 'd')
    await writeFile(join(root, 'a.txt'), 'a')
    expect(await listFilesBelow(root)).toEqual(['a.txt', 'b/c/deep.txt', 'z.txt'])
  })

  test('never enters a symlinked directory, nor lists a symlinked file', async () => {
    const root = join(scratch, 'root')
    const outside = join(scratch, 'outside')
    await mkdir(join(outside, 'deep'), { recursive: true })
    await writeFile(join(outside, 'secret.txt'), 'secret')
    await writeFile(join(outside, 'deep', 'more.txt'), 'more')
    await mkdir(join(root, 'sub'), { recursive: true })
    await writeFile(join(root, 'sub', 'own.txt'), 'own')
    await symlink(outside, join(root, 'linked-dir'))
    await symlink(join(outside, 'secret.txt'), join(root, 'linked-file.txt'))
    await symlink(join(scratch, 'nowhere'), join(root, 'dangling'))
    expect(await listFilesBelow(root)).toEqual(['sub/own.txt'])
  })

  test('a link cycle neither hangs nor rejects the listing', async () => {
    const root = join(scratch, 'root')
    await mkdir(join(root, 'a'), { recursive: true })
    await writeFile(join(root, 'a', 'f.txt'), 'f')
    await symlink('..', join(root, 'a', 'up'))
    expect(await listFilesBelow(root)).toEqual(['a/f.txt'])
  })

  test('rejects when the root itself is missing', async () => {
    await expect(listFilesBelow(join(scratch, 'missing'))).rejects.toMatchObject({ code: 'ENOENT' })
  })
})
