/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { chmod, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { commitWrites, inLandingOrder, type CommitFs } from './mcp-config-write-commit'

const realFs: CommitFs = { writeFile, rename, rm, stat, chmod }

/** A check before each file that stops at `name`. */
const failingAt =
  (name: string) =>
  async ({ path }: { readonly path: string }): Promise<void> => {
    if (path.endsWith(name)) throw new Error('it may no longer be written')
  }

describe('commitWrites', () => {
  let folder = ''

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'sovrium-ref-write-'))
    await writeFile(join(folder, 'a.yaml'), 'a: 1\n')
    await writeFile(join(folder, 'b.yaml'), 'b: 1\n')
    await writeFile(join(folder, 'c.yaml'), 'c: 1\n')
  })

  afterEach(async () => {
    await rm(folder, { recursive: true, force: true })
  })

  const writes = () =>
    ['a', 'b', 'c'].map((name) => ({
      path: join(folder, `${name}.yaml`),
      before: `${name}: 1\n`,
      after: `${name}: 2\n`,
    }))

  test('writes every file, leaving no temporary file behind', async () => {
    await commitWrites(writes())
    expect(await readFile(join(folder, 'b.yaml'), 'utf-8')).toBe('b: 2\n')
    expect((await readdir(folder)).toSorted()).toEqual(['a.yaml', 'b.yaml', 'c.yaml'])
  })

  test('puts back the files already renamed when a rename fails, and names the file', async () => {
    const failing: CommitFs = {
      ...realFs,
      rename: async (from, to) => {
        if (String(to).endsWith('b.yaml')) throw new Error('disk full')
        return rename(from, to)
      },
    }
    await expect(commitWrites(writes(), { fs: failing })).rejects.toThrow(join(folder, 'b.yaml'))
    expect(await readFile(join(folder, 'a.yaml'), 'utf-8')).toBe('a: 1\n')
    expect(await readFile(join(folder, 'b.yaml'), 'utf-8')).toBe('b: 1\n')
    expect(await readFile(join(folder, 'c.yaml'), 'utf-8')).toBe('c: 1\n')
    expect((await readdir(folder)).toSorted()).toEqual(['a.yaml', 'b.yaml', 'c.yaml'])
  })

  test('keeps the permission bits of each file it replaces', async () => {
    await chmod(join(folder, 'a.yaml'), 0o600)
    await commitWrites(writes())
    expect((await stat(join(folder, 'a.yaml'))).mode & 0o777).toBe(0o600)
  })

  test('stops at a file that may no longer be written, and puts back the others', async () => {
    await expect(commitWrites(writes(), { beforeEach: failingAt('c.yaml') })).rejects.toThrow(
      join(folder, 'c.yaml')
    )
    expect(await readFile(join(folder, 'a.yaml'), 'utf-8')).toBe('a: 1\n')
    expect((await readdir(folder)).toSorted()).toEqual(['a.yaml', 'b.yaml', 'c.yaml'])
  })

  test('takes away a new file when a later one cannot be written', async () => {
    const added = { path: join(folder, 'new.yaml'), before: undefined, after: 'n: 1\n' }
    const options = { beforeEach: failingAt('a.yaml') }
    await expect(commitWrites([added, ...writes()], options)).rejects.toThrow('a.yaml')
    expect((await readdir(folder)).toSorted()).toEqual(['a.yaml', 'b.yaml', 'c.yaml'])
  })

  test('writes in place a file mounted on its own, which no rename replaces', async () => {
    const mounted: CommitFs = {
      ...realFs,
      rename: async (from, to) => {
        if (String(to).endsWith('b.yaml')) throw Object.assign(new Error('busy'), { code: 'EBUSY' })
        return rename(from, to)
      },
    }
    await commitWrites(writes(), { fs: mounted })
    expect(await readFile(join(folder, 'b.yaml'), 'utf-8')).toBe('b: 2\n')
    expect((await readdir(folder)).toSorted()).toEqual(['a.yaml', 'b.yaml', 'c.yaml'])
  })

  test('makes the folder of a new file inside the project, and takes a file away with its folder', async () => {
    const added = {
      path: join(folder, 'config/tables/fleet.yaml'),
      before: undefined,
      after: 'f\n',
    }
    const taken = { path: join(folder, 'a.yaml'), before: 'a: 1\n', after: undefined }
    await commitWrites([added, taken], { projectDir: folder })
    expect(await readFile(added.path, 'utf-8')).toBe('f\n')
    expect((await readdir(folder)).toSorted()).toEqual(['b.yaml', 'c.yaml', 'config'])

    const back = { path: added.path, before: 'f\n', after: undefined }
    await commitWrites([back], { projectDir: folder })
    expect((await readdir(folder)).toSorted()).toEqual(['b.yaml', 'c.yaml'])
  })

  test('puts back a file taken away, and leaves no folder, when a later one cannot be moved', async () => {
    const added = { path: join(folder, 'config/fleet.yaml'), before: undefined, after: 'f\n' }
    const taken = { path: join(folder, 'a.yaml'), before: 'a: 1\n', after: undefined }
    const last = { path: join(folder, 'c.yaml'), before: 'c: 1\n', after: undefined }
    await expect(
      commitWrites([added, taken, last], { projectDir: folder, beforeEach: failingAt('c.yaml') })
    ).rejects.toThrow('c.yaml')
    expect(await readFile(join(folder, 'a.yaml'), 'utf-8')).toBe('a: 1\n')
    expect((await readdir(folder)).toSorted()).toEqual(['a.yaml', 'b.yaml', 'c.yaml'])
  })

  test('never writes over a file that came where a new one goes', async () => {
    const added = { path: join(folder, 'b.yaml'), before: undefined, after: 'mine\n' }
    await expect(commitWrites([added])).rejects.toThrow('b.yaml')
    expect(await readFile(join(folder, 'b.yaml'), 'utf-8')).toBe('b: 1\n')
    expect((await readdir(folder)).toSorted()).toEqual(['a.yaml', 'b.yaml', 'c.yaml'])
  })
})

describe('inLandingOrder', () => {
  test('lands new files, changed files, the root, then the files taken away', () => {
    const writes = [
      { path: 'a.yaml', before: 'a', after: undefined },
      { path: 'app.yaml', before: 'r', after: 's' },
      { path: 'b.yaml', before: 'b', after: 'c' },
      { path: 'z.yaml', before: undefined, after: 'z' },
    ]
    expect(inLandingOrder(writes, 'app.yaml').map(({ path }) => path)).toEqual([
      'z.yaml',
      'b.yaml',
      'app.yaml',
      'a.yaml',
    ])
  })
})
