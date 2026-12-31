/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { placeWithin, placesWithin, type FolderDisk } from './folder-place'

/**
 * A disk answered from a table, so every rule is held whatever the disk the test
 * runs on: `folders` lists each path that exists with its inode, and `links`
 * where a path really leads. `dangling` lists the links to something not there yet.
 */
const diskOf = (
  folders: Readonly<Record<string, bigint>>,
  options: {
    readonly links?: Readonly<Record<string, string>>
    readonly dangling?: Readonly<Record<string, string>>
    readonly ignoresCase?: boolean
  } = {}
): FolderDisk => {
  const ignoresCase = options.ignoresCase === true
  const found = Object.entries(folders).map(
    ([path, ino]) => [ignoresCase ? path.toLowerCase() : path, ino] as const
  )
  return {
    stat: async (path) => {
      const ino = found.find(([held]) => held === (ignoresCase ? path.toLowerCase() : path))?.[1]
      return ino === undefined ? undefined : { dev: 1n, ino }
    },
    realPath: async (path) => options.links?.[path] ?? path,
    leadsTo: async (path) => options.dangling?.[path],
    ignoresLetterCase: async () => ignoresCase,
  }
}

const SRV = { '/': 1n, '/srv': 2n, '/srv/atelier': 3n }

describe('placeWithin, by device and inode', () => {
  test('a folder is itself, holds what is below it, and nothing beside it', async () => {
    const disk = diskOf({ ...SRV, '/srv/shop': 4n })
    expect(await placeWithin('/srv/atelier', '/srv/atelier', disk)).toBe('')
    expect(await placeWithin('/srv', '/srv/atelier', disk)).toBe('atelier')
    expect(await placeWithin('/', '/srv/atelier', disk)).toBe('srv/atelier')
    expect(await placeWithin('/srv/shop', '/srv/atelier', disk)).toBeUndefined()
    expect(await placeWithin('/srv/atelier', '/srv', disk)).toBeUndefined()
  })

  test('two names of one inode are one folder, and a near spelling is not', async () => {
    const disk = diskOf({ ...SRV, '/linked': 3n, '/mounted': 2n, '/srv/atelier-2': 5n })
    expect(await placeWithin('/linked', '/srv/atelier', disk)).toBe('')
    expect(await placeWithin('/mounted', '/srv/atelier', disk)).toBe('atelier')
    expect(await placeWithin('/srv/atelier-2', '/srv/atelier', disk)).toBeUndefined()
  })

  test('the same inode number on another device is another folder', async () => {
    const disk = diskOf(SRV)
    const two: FolderDisk = {
      ...disk,
      stat: async (path) => (path === '/backup' ? { dev: 2n, ino: 3n } : disk.stat(path)),
    }
    expect(await placeWithin('/backup', '/srv/atelier', two)).toBeUndefined()
  })

  test('a project reached through a link is found in the folder that really holds it', async () => {
    const disk = diskOf(
      { '/': 1n, '/home': 6n, '/home/me': 3n, '/data': 7n, '/data/atelier': 3n },
      { links: { '/home/me': '/data/atelier' } }
    )
    expect(await placeWithin('/data', '/home/me', disk)).toBe('atelier')
    expect(await placeWithin('/home', '/home/me', disk)).toBe('me')
  })

  test('two inodes a number cannot tell apart are two folders', async () => {
    const large = 9_007_199_254_740_992n
    const disk = diskOf({ '/': 1n, '/a': large, '/b': large + 1n })
    expect(await placeWithin('/a', '/b', disk)).toBeUndefined()
  })
})

describe('placeWithin, for a folder that does not exist yet', () => {
  test('it is a new folder below its nearest parent, never that parent', async () => {
    const disk = diskOf(SRV)
    expect(await placeWithin('/srv/atelier/uploads', '/srv/atelier', disk)).toBeUndefined()
    expect(await placeWithin('/srv/atelier', '/srv/atelier/data/live', disk)).toBe('data/live')
  })

  test('two folders to create are one when their parent and their names are', async () => {
    const disk = diskOf({ ...SRV, '/linked': 3n })
    expect(await placeWithin('/linked/data', '/srv/atelier/data', disk)).toBe('')
    expect(await placeWithin('/linked/data', '/srv/atelier/data/live', disk)).toBe('live')
    expect(await placeWithin('/linked/other', '/srv/atelier/data', disk)).toBeUndefined()
  })
})

describe('placesWithin', () => {
  test('gives the place a path is written with and the one its link leads to', async () => {
    const disk = diskOf(
      { ...SRV, '/srv/atelier/var': 9n, '/srv/atelier/link': 9n },
      { links: { '/srv/atelier/link': '/srv/atelier/var' } }
    )
    expect(await placesWithin('/srv/atelier', '/srv/atelier/link', disk)).toEqual(['link', 'var'])
    expect(await placesWithin('/srv/atelier', '/srv/atelier/link/live', disk)).toEqual([
      'link/live',
      'var/live',
    ])
    expect(await placesWithin('/srv/atelier', '/srv/atelier/var', disk)).toEqual(['var'])
    expect(await placesWithin('/srv/atelier', '/srv/shop', disk)).toEqual([])
  })

  test('follows a link to a folder that does not exist yet, one after the other', async () => {
    const disk = diskOf(SRV, {
      dangling: {
        '/srv/atelier/link': '/srv/atelier/next',
        '/srv/atelier/next': '/srv/atelier/var',
      },
    })
    expect(await placesWithin('/srv/atelier', '/srv/atelier/link', disk)).toEqual(['link', 'var'])
    expect(await placesWithin('/srv/atelier', '/srv/atelier/link/live', disk)).toEqual([
      'link/live',
      'var/live',
    ])
  })
})

describe('placeWithin, by letter case', () => {
  test('another letter case is the same folder on a disk that ignores case', async () => {
    const disk = diskOf(SRV, { ignoresCase: true })
    expect(await placeWithin('/SRV/Atelier', '/srv/atelier', disk)).toBe('')
    expect(await placeWithin('/srv/atelier/DATA', '/srv/atelier/data', disk)).toBe('')
  })

  test('and another folder on a disk that respects it', async () => {
    const disk = diskOf({ ...SRV, '/srv/Atelier': 8n })
    expect(await placeWithin('/srv/Atelier', '/srv/atelier', disk)).toBeUndefined()
    expect(await placeWithin('/srv/atelier/DATA', '/srv/atelier/data', disk)).toBeUndefined()
  })
})

describe('placeWithin, on a file system that gives no inode', () => {
  test('compares the real paths, links followed and letter case left out', async () => {
    const disk = diskOf(
      { '/': 0n, '/srv': 0n, '/srv/atelier': 0n, '/linked': 0n, '/srv/shop': 0n },
      { links: { '/linked': '/SRV/Atelier' } }
    )
    expect(await placeWithin('/linked', '/srv/atelier', disk)).toBe('')
    expect(await placeWithin('/srv', '/srv/atelier', disk)).toBe('atelier')
    expect(await placeWithin('/srv/shop', '/srv/atelier', disk)).toBeUndefined()
  })
})

describe('placeWithin, on this disk', () => {
  let dir: string

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'sovrium-folder-place-'))
    await mkdir(join(dir, 'srv', 'atelier'), { recursive: true })
    await symlink(join(dir, 'srv', 'atelier'), join(dir, 'linked'))
  })

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  test('sees a link to the folder, the folder above it, and a folder of its own', async () => {
    const project = join(dir, 'srv', 'atelier')
    expect(await placeWithin(join(dir, 'linked'), project)).toBe('')
    expect(await placeWithin(dir, project)).toBe('srv/atelier')
    expect(await placeWithin(join(project, 'uploads'), project)).toBeUndefined()
    expect(await placeWithin(project, join(dir, 'linked', 'data'))).toBe('data')
  })
})
