/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  oldBinaryPath,
  removeLeftoverOldBinary,
  swapRunningBinary,
  type SwapFileSystem,
} from './update-windows-swap'

const EXE = 'C:\\Users\\me\\AppData\\Local\\Sovrium\\sovrium.exe'
const OLD = `${EXE}.old`

/** An in-memory file system with per-call failure injection and a call log. */
const memoryFs = (
  initial: Readonly<Record<string, string>>,
  fail: {
    readonly rename?: (from: string, to: string) => boolean
    readonly writeFile?: (path: string) => boolean
    readonly unlink?: (path: string) => boolean
  } = {}
) => {
  const files = new Map<string, string>(Object.entries(initial))
  const calls: string[] = []
  const fs: SwapFileSystem = {
    rename: async (from, to) => {
      calls.push(`rename ${from} -> ${to}`)
      if (fail.rename?.(from, to)) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' })
      const content = files.get(from)
      if (content === undefined) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
      files.delete(from)
      files.set(to, content)
    },
    writeFile: async (path, bytes) => {
      calls.push(`write ${path}`)
      if (fail.writeFile?.(path)) {
        files.set(path, 'partial')
        throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' })
      }
      files.set(path, Buffer.from(bytes).toString('utf8'))
    },
    unlink: async (path) => {
      calls.push(`unlink ${path}`)
      if (fail.unlink?.(path)) throw Object.assign(new Error('EPERM'), { code: 'EPERM' })
      if (!files.has(path)) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
      files.delete(path)
    },
  }
  return { fs, files, calls }
}

const NEW = new TextEncoder().encode('new')

describe('swapRunningBinary', () => {
  test('parks the running binary as .old and writes the new one at its path', async () => {
    const { fs, files, calls } = memoryFs({ [EXE]: 'old' })
    expect(await swapRunningBinary(NEW, EXE, fs)).toEqual({ kind: 'replaced' })
    expect(files.get(EXE)).toBe('new')
    expect(files.get(OLD)).toBe('old')
    expect(calls).toEqual([`unlink ${OLD}`, `rename ${EXE} -> ${OLD}`, `write ${EXE}`])
  })

  test('a failed write removes the partial file and renames the old binary back', async () => {
    const { fs, files } = memoryFs({ [EXE]: 'old' }, { writeFile: () => true })
    const outcome = await swapRunningBinary(NEW, EXE, fs)
    expect(outcome.kind).toBe('unchanged')
    expect(files.get(EXE)).toBe('old')
    expect(files.has(OLD)).toBe(false)
  })

  test('a failed write whose rename back also fails names the .old path', async () => {
    const { fs, files } = memoryFs(
      { [EXE]: 'old' },
      { writeFile: () => true, rename: (from) => from === OLD }
    )
    const outcome = await swapRunningBinary(NEW, EXE, fs)
    expect(outcome).toMatchObject({ kind: 'stranded', oldPath: OLD })
    expect(files.get(OLD)).toBe('old')
  })

  test('a refused first rename changes nothing and writes nothing', async () => {
    const { fs, files, calls } = memoryFs({ [EXE]: 'old' }, { rename: () => true })
    const outcome = await swapRunningBinary(NEW, EXE, fs)
    expect(outcome.kind).toBe('unchanged')
    expect(files.get(EXE)).toBe('old')
    expect(calls.some((call) => call.startsWith('write'))).toBe(false)
  })

  test('a leftover .old from a previous update is cleared before parking', async () => {
    const { fs, files } = memoryFs({ [EXE]: 'old', [OLD]: 'older' })
    expect((await swapRunningBinary(NEW, EXE, fs)).kind).toBe('replaced')
    expect(files.get(OLD)).toBe('old')
  })
})

describe('removeLeftoverOldBinary', () => {
  test('deletes the .old file a previous update left', async () => {
    const { fs, files } = memoryFs({ [EXE]: 'new', [OLD]: 'old' })
    await removeLeftoverOldBinary(EXE, fs)
    expect(files.has(OLD)).toBe(false)
    expect(files.get(EXE)).toBe('new')
  })

  test('ignores an absent .old file', async () => {
    const { fs } = memoryFs({ [EXE]: 'new' })
    await expect(removeLeftoverOldBinary(EXE, fs)).resolves.toBeUndefined()
  })

  test('ignores a .old file that is still running and cannot be deleted', async () => {
    const { fs, files } = memoryFs({ [EXE]: 'new', [OLD]: 'old' }, { unlink: () => true })
    await expect(removeLeftoverOldBinary(EXE, fs)).resolves.toBeUndefined()
    expect(files.get(OLD)).toBe('old')
  })

  test('names the parked binary after the original path', () => {
    expect(oldBinaryPath(EXE)).toBe(OLD)
  })
})
