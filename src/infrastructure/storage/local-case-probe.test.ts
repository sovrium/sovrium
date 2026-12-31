/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'bun:test'
import { probeCaseInsensitiveDirectory, probeLocalCaseOnce } from './local-case-probe'

const directories: string[] = []
const freshDirectory = async (): Promise<string> => {
  const directory = await mkdtemp(join(tmpdir(), 'sovrium-case-probe-'))
  directories.push(directory)
  return directory
}

afterEach(async () => {
  await Promise.all(directories.splice(0).map((d) => rm(d, { recursive: true, force: true })))
})

/** What the disk under the temp directory does, measured independently of the probe. */
const diskIgnoresCase = async (directory: string): Promise<boolean> => {
  await writeFile(join(directory, 'Reference-Case'), '')
  const found = await stat(join(directory, 'reference-case')).then(
    () => true,
    () => false
  )
  await rm(join(directory, 'Reference-Case'), { force: true })
  return found
}

describe('probeCaseInsensitiveDirectory', () => {
  test('answers what the disk does, and leaves nothing behind', async () => {
    const directory = await freshDirectory()
    const expected = await diskIgnoresCase(directory)
    expect(await probeCaseInsensitiveDirectory(directory)).toBe(expected)
    expect(await readdir(directory)).toEqual([])
  })

  test('rejects when the directory cannot be written', async () => {
    const directory = join(await freshDirectory(), 'missing')
    await expect(probeCaseInsensitiveDirectory(directory)).rejects.toThrow()
  })
})

describe('probeLocalCaseOnce', () => {
  test('measures a directory once per process', async () => {
    const directory = await freshDirectory()
    const calls: string[] = []
    const probe = async (d: string) => {
      calls.push(d)
      return false
    }
    expect(await probeLocalCaseOnce(directory, probe)).toEqual({ caseInsensitive: false })
    expect(await probeLocalCaseOnce(directory, probe)).toEqual({ caseInsensitive: false })
    expect(calls).toEqual([directory])
  })

  test('a probe that fails answers case-insensitive and carries the cause', async () => {
    const directory = await freshDirectory()
    const result = await probeLocalCaseOnce(directory, () => Promise.reject(new Error('EACCES')))
    expect(result.caseInsensitive).toBe(true)
    expect(String(result.cause)).toContain('EACCES')
  })
})
