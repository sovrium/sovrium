/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import {
  ENTRY_READ_BOUND,
  blockedEntryOf,
  purgeFailureMessage,
  type TreeEntry,
  type TreeReader,
} from './instance-blocked-entry'

/**
 * A tree held in memory: `folders` maps a folder to its entries, `locked`
 * lists the folders the agent may not write into, and every read is counted.
 */
const memoryTree = (
  folders: ReadonlyMap<string, readonly TreeEntry[]>,
  locked: ReadonlySet<string> = new Set()
) => {
  const read = { entries: 0 }
  const reader: TreeReader = {
    entries: async (dir, limit) => {
      const entries = (folders.get(dir) ?? []).slice(0, limit)
      read.entries += entries.length
      return entries
    },
    writable: async (dir) => !locked.has(dir),
    owner: async () => 4242,
  }
  return { reader, read }
}

const files = (count: number, prefix = 'f'): readonly TreeEntry[] =>
  Array.from({ length: count }, (_, i) => ({ name: `${prefix}${String(i)}`, isDirectory: false }))

describe('blockedEntryOf', () => {
  const asRoot = process.getuid?.() === 0

  test('answers nothing for a directory that is gone or whose entries are all removable', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sovrium-blocked-'))
    try {
      await mkdir(join(dir, 'rev-r1', 'project'), { recursive: true })
      await writeFile(join(dir, 'rev-r1', 'project', 'app.json'), '{}')
      expect(await blockedEntryOf(dir)).toBeUndefined()
      expect(await blockedEntryOf(join(dir, 'missing'))).toBeUndefined()
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test.skipIf(asRoot)(
    'names the first entry of a folder the agent may not write into, and its owner',
    async () => {
      const dir = await mkdtemp(join(tmpdir(), 'sovrium-blocked-'))
      const locked = join(dir, 'restore', 'extracted')
      try {
        await mkdir(locked, { recursive: true })
        await writeFile(join(locked, 'app.db'), 'SQLite format 3')
        await chmod(locked, 0o555)
        expect(await blockedEntryOf(dir)).toEqual({
          path: join(locked, 'app.db'),
          uid: process.getuid?.() ?? -1,
        })
      } finally {
        await chmod(locked, 0o755).catch(() => undefined)
        await rm(dir, { recursive: true, force: true })
      }
    }
  )
})

describe('the search bound', () => {
  test('stops after 10,000 entries when nothing blocks the removal, reading no more', async () => {
    const { reader, read } = memoryTree(
      new Map([
        [
          '/i',
          [
            { name: 'a', isDirectory: true },
            { name: 'b', isDirectory: true },
          ],
        ],
        ['/i/a', files(ENTRY_READ_BOUND)],
        ['/i/b', files(5, 'late')],
      ])
    )
    expect(await blockedEntryOf('/i', reader)).toBe('bound')
    expect(read.entries).toBeLessThanOrEqual(ENTRY_READ_BOUND + 1)
  })

  test('a tree of exactly the bound is searched whole', async () => {
    const { reader } = memoryTree(
      new Map([
        ['/i', [{ name: 'a', isDirectory: true }]],
        ['/i/a', files(ENTRY_READ_BOUND - 1)],
      ])
    )
    expect(await blockedEntryOf('/i', reader)).toBeUndefined()
  })

  test('finds a blocked entry within the bound, and a smaller bound applies the same way', async () => {
    const tree = new Map<string, readonly TreeEntry[]>([
      [
        '/i',
        [
          { name: 'a', isDirectory: true },
          { name: 'b', isDirectory: true },
        ],
      ],
      ['/i/a', files(3)],
      ['/i/b', files(2, 'db')],
    ])
    const { reader } = memoryTree(tree, new Set(['/i/b']))
    expect(await blockedEntryOf('/i', reader)).toEqual({ path: '/i/b/db0', uid: 4242 })
    expect(await blockedEntryOf('/i', reader, 4)).toBe('bound')
  })

  test('the purge message names the bound after the removal error, or the entry and its owner', () => {
    const removal = 'could not remove /srv/instances/crm: EBUSY: resource busy'
    expect(purgeFailureMessage(removal, 'EBUSY: resource busy', 'bound')).toBe(
      `${removal} (no entry blocking the removal among the first 10,000 read)`
    )
    expect(
      purgeFailureMessage(removal, 'EACCES: permission denied', { path: '/srv/x/db', uid: 61_234 })
    ).toBe('could not remove /srv/x/db (owned by uid 61234): EACCES: permission denied')
    expect(purgeFailureMessage(removal, 'EBUSY', undefined)).toBe(removal)
  })
})
