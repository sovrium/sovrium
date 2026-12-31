/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { leftOutPathOf, NO_SERVER_PLACES } from '@/domain/kernel/identity/left-out-path'
import { serverPlacesIn, type LinkedDisk } from './server-places'

const PROJECT = '/srv/atelier'

/** A disk answered from tables: the folders that exist, and where each link leads. */
const diskOf = (
  folders: readonly string[],
  links: Readonly<Record<string, string>> = {}
): LinkedDisk => {
  const inodes = new Map(['/', '/srv', PROJECT, ...folders].map((path, i) => [path, BigInt(i + 1)]))
  const real = (path: string): string => {
    const link = Object.keys(links).find((from) => path === from || path.startsWith(`${from}/`))
    return link === undefined ? path : real(`${links[link]}${path.slice(link.length)}`)
  }
  return {
    stat: async (path) => {
      const ino = inodes.get(real(path))
      return ino === undefined ? undefined : { dev: 1n, ino }
    },
    realPath: async (path) => real(path),
    leadsTo: async (path) => links[path],
    ignoresLetterCase: async () => false,
    kindOf: async (path) => (path in links ? 'link' : inodes.has(real(path)) ? 'other' : 'absent'),
  }
}

const dataAt = (...dataFolders: readonly string[]) => ({ ...NO_SERVER_PLACES, dataFolders })

describe('serverPlacesIn', () => {
  test('names .sovrium, and each place the settings put inside the project', async () => {
    const places = await serverPlacesIn(
      PROJECT,
      [],
      {
        dataFolders: ['/srv/atelier/var', '/elsewhere'],
        lockFolders: [PROJECT],
        databases: ['/srv/atelier/store/desk.db', '/srv/desk.db'],
        uploadsFolders: ['/srv/atelier/public/uploads', PROJECT, '/srv'],
      },
      diskOf([])
    )
    expect(places).toEqual({
      dataFolders: ['var', '.sovrium'],
      lockFolders: [''],
      databases: ['store/desk.db'],
      uploadsFolders: ['public/uploads', ''],
    })
  })

  test('judges both places of a data folder that is a link, there already or not', async () => {
    const link = { '/srv/atelier/link': '/srv/atelier/var' }
    for (const disk of [diskOf(['/srv/atelier/var'], link), diskOf([], link)]) {
      const places = await serverPlacesIn(
        PROJECT,
        ['var/database.db', 'var/prices.yaml'],
        dataAt('/srv/atelier/link'),
        disk
      )
      expect(leftOutPathOf('var/database.db', places)?.path).toBe('var/database.db')
      expect(leftOutPathOf('link/database.db', places)?.path).toBe('link/database.db')
      expect(leftOutPathOf('var/prices.yaml', places)).toBeUndefined()
    }
  })

  test('knows a server file a source would reach through a link of the project', async () => {
    const disk = diskOf(['/srv/atelier/var', '/data', '/data/live'], {
      '/srv/atelier/files': '/srv/atelier/var',
      '/srv/atelier/shared': '/data',
    })
    const places = await serverPlacesIn(
      PROJECT,
      ['files/database.db', 'shared/live/lock', 'shared/live/a.csv'],
      dataAt('/srv/atelier/var', '/data/live'),
      disk
    )
    expect(leftOutPathOf('files/database.db', places)?.path).toBe('files/database.db')
    expect(leftOutPathOf('shared/live/lock', places)?.path).toBe('shared/live/lock')
    expect(leftOutPathOf('shared/live/a.csv', places)).toBeUndefined()
  })

  test('a place that cannot be read is no place, and stops nothing', async () => {
    const disk = diskOf([])
    const loop: LinkedDisk = {
      ...disk,
      stat: async (path) => {
        if (path === '/srv/atelier/loop') throw new Error('ELOOP')
        return disk.stat(path)
      },
    }
    expect(
      await serverPlacesIn(PROJECT, [], dataAt('/srv/atelier/loop', '/srv/atelier/var'), loop)
    ).toEqual({ ...NO_SERVER_PLACES, dataFolders: ['var', '.sovrium'] })
  })
})
