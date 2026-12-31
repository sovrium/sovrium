/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { chmod, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { copyOneFile } from './remote-template'

describe('copyOneFile', () => {
  let scratch: string

  beforeAll(async () => {
    scratch = await mkdtemp(join(tmpdir(), 'sovrium-copy-one-file-'))
  })

  afterAll(async () => {
    await rm(scratch, { recursive: true, force: true })
  })

  const written = async (name: string, mode: number): Promise<string> => {
    const path = join(scratch, name)
    await writeFile(path, `${name}\n`)
    await chmod(path, mode)
    return path
  }

  test('keeps the right to run a file has, and gives none to one that has not', async () => {
    for (const [name, mode] of [
      ['deploy.sh', 0o755],
      ['notes.md', 0o644],
    ] as const) {
      const copy = join(scratch, 'project', 'scripts', name)
      expect(await copyOneFile(await written(name, mode), copy, false)).toBe(true)
      expect((await stat(copy)).mode & 0o111).toBe(mode & 0o111)
      expect(await readFile(copy, 'utf8')).toBe(`${name}\n`)
    }
  })

  test('leaves a file already there as it is, unless it is to be replaced', async () => {
    const source = await written('app.yaml', 0o644)
    const own = join(scratch, 'own.yaml')
    await writeFile(own, 'name: own\n')
    expect(await copyOneFile(source, own, false)).toBe(false)
    expect(await readFile(own, 'utf8')).toBe('name: own\n')
    expect(await copyOneFile(source, own, true)).toBe(true)
    expect(await readFile(own, 'utf8')).toBe('app.yaml\n')
  })
})
