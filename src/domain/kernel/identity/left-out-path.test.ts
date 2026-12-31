/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  NO_SERVER_PLACES,
  everythingServersKeep,
  isDataDirectoryName,
  isDataFileName,
  isEnvironmentFileOfProject,
  leftOutPathOf,
  sortOutPaths,
} from './left-out-path'

const data = (path: string) => ({ kind: 'data-directory', path }) as const
const environment = (path: string) => ({ kind: 'environment-file', path }) as const
const versionControl = (path: string) => ({ kind: 'version-control', path }) as const

const dataIn = (...dataFolders: readonly string[]) => ({ ...NO_SERVER_PLACES, dataFolders })
const bytes = (text: string) => new TextEncoder().encode(text)

describe('isDataDirectoryName', () => {
  test('counts .sovrium in any letter case, and every name a disk opens it by', () => {
    const names = [
      '.sovrium',
      '.Sovrium',
      '.SOVRIUM',
      '.sovrium.',
      '.sovrium ',
      '.sovrium::$INDEX_ALLOCATION',
      '.so\u200bvrium',
      'SOVRIU~1',
      'sovriu~12',
    ]
    expect(names.filter(isDataDirectoryName)).toEqual(names)
  })

  test('leaves the other names of a project alone, near ones included', () => {
    const names = [
      '.sovrium-version',
      '.sovrium-template.json',
      '.sovrium-store',
      '.sovrium.yaml',
      'sovrium',
      'sovrium.yaml',
      'sovriu~x',
      '.sovriums',
      '',
    ]
    expect(names.filter(isDataDirectoryName)).toEqual([])
  })
})

describe('isDataFileName', () => {
  test('counts the files that decide something in a data folder, as a disk opens them', () => {
    const names = ['database.db', 'DATABASE.DB-wal', 'encryption-key', 'lock', 'browse~1']
    expect(names.filter(isDataFileName)).toEqual(names)
    expect(['storage', 'history', 'clients.yaml', ''].filter(isDataFileName)).toEqual([])
  })
})

describe('leftOutPathOf', () => {
  test('names a data directory once, by its own path, in any folder', () => {
    expect(leftOutPathOf('.sovrium/database.db')).toEqual(data('.sovrium'))
    expect(leftOutPathOf('apps/shop/.Sovrium/storage/a.pdf')).toEqual(data('apps/shop/.Sovrium'))
    expect(leftOutPathOf('apps\\shop\\.sovrium\\encryption-key')).toEqual(
      data('apps/shop/.sovrium')
    )
    expect(leftOutPathOf('./.sovrium/lock')).toEqual(data('.sovrium'))
  })

  test('counts a file of that name, which takes the place the server needs', () => {
    expect(leftOutPathOf('apps/blog/.sovrium')).toEqual(data('apps/blog/.sovrium'))
  })

  test('names an environment file by its path, and one inside a data directory by the directory', () => {
    expect(leftOutPathOf('config/.ENV.production')).toEqual(environment('config/.ENV.production'))
    expect(leftOutPathOf('.sovrium/.env')).toEqual(data('.sovrium'))
  })

  test('writes everything else, a database of another name included', () => {
    const paths = ['app.yaml', '.env.example', 'public/database.db', 'database.db', 'seed/a.csv']
    expect(paths.filter((path) => leftOutPathOf(path) !== undefined)).toEqual([])
  })

  test('leaves out only the files a server keeps in the folder its settings name', () => {
    const names = [
      'database.db',
      'DATABASE.DB',
      'database.db-wal',
      'database.db-shm',
      'database.db-journal',
      'encryption-key',
      'lock',
      'Browser-Sessions',
      'ENCRYP~1',
      'databa~2.db-',
      'browse~1',
    ]
    for (const folder of ['', 'var/data']) {
      const paths = names.map((name) => (folder === '' ? name : `${folder}/${name}`))
      expect(paths.map((path) => leftOutPathOf(path, dataIn(folder)))).toEqual(paths.map(data))
    }
    expect(leftOutPathOf('Var/Data/database.db', dataIn('var/data'))).toEqual(
      data('Var/Data/database.db')
    )
    expect(leftOutPathOf('SERVER~1/database.db', dataIn('server-data'))).toEqual(
      data('SERVER~1/database.db')
    )
    expect(leftOutPathOf('data/browser-sessions/shop/state.json', dataIn('data'))).toEqual(
      data('data/browser-sessions')
    )
  })

  test('writes what people keep beside them, and what a server writes there that decides nothing', () => {
    const paths = [
      'data',
      'data/clients.yaml',
      'data/content/pages.yaml',
      'data/content/database.db',
      'data/storage/a.pdf',
      'data/history/1.json',
      'data/output.css',
      'data/status.json',
      'data/locks',
      'data-sheets/database.db',
      'apps/data/database.db',
    ]
    expect(paths.filter((path) => leftOutPathOf(path, dataIn('data')) !== undefined)).toEqual([])
    expect(leftOutPathOf('.sovrium/history/1.json', dataIn('data'))).toEqual(data('.sovrium'))
  })

  test('leaves out all a server writes there, and the uploads whole, for an archive to share', () => {
    const settings = { ...dataIn('data', ''), uploadsFolders: ['public/uploads', ''] }
    const cases = [
      ['data/storage/a.pdf', 'data/storage'],
      ['data/History/1.json', 'data/History'],
      ['data/reports/last-error.json', 'data/reports'],
      ['data/heap-snapshots/a.heapsnapshot', 'data/heap-snapshots'],
      ['data/search-index/0', 'data/search-index'],
      ['data/tmp/a', 'data/tmp'],
      ['data/output.css', 'data/output.css'],
      ['data/status.json', 'data/status.json'],
      ['data/encryption-key', 'data/encryption-key'],
      ['storage/a.pdf', 'storage'],
      ['public/Uploads/2026/a.pdf', 'public/Uploads'],
    ] as const
    for (const [path, named] of cases) {
      expect(leftOutPathOf(path, everythingServersKeep(settings))).toEqual(data(named))
    }
    const kept = ['data/opening-hours.json', 'public/uploads-2025/a.pdf', 'app.yaml', 'public']
    expect(
      kept.filter((path) => leftOutPathOf(path, everythingServersKeep(settings)) !== undefined)
    ).toEqual([])
    // A project made from somebody else's files gets them: they decide nothing.
    expect(leftOutPathOf('public/uploads/a.pdf', settings)).toBeUndefined()
  })

  test('leaves out the database the settings name, with the three files beside it', () => {
    const places = { ...NO_SERVER_PLACES, databases: ['store/desk.db'] }
    const paths = [
      'store/desk.db',
      'store/Desk.DB',
      'store/desk.db-wal',
      'store/desk.db-shm',
      'store/desk.db-journal',
      'store/desk~1.db-',
    ]
    expect(paths.map((path) => leftOutPathOf(path, places))).toEqual(paths.map(data))
    expect(
      ['store/prices.yaml', 'store/desk.db.txt', 'desk.db', 'store'].filter(
        (path) => leftOutPathOf(path, places) !== undefined
      )
    ).toEqual([])
  })

  test('leaves out the lock where the settings put it, and nothing else there', () => {
    const places = { ...NO_SERVER_PLACES, lockFolders: ['run', ''] }
    expect(leftOutPathOf('run/lock', places)).toEqual(data('run/lock'))
    expect(leftOutPathOf('LOCK', places)).toEqual(data('LOCK'))
    expect(leftOutPathOf('run/database.db', places)).toBeUndefined()
  })

  test('names a version control folder, or a file of that name, once by its own path', () => {
    const left = [
      ['.git/hooks/pre-commit', '.git'],
      ['apps/shop/.GIT/config', 'apps/shop/.GIT'],
      ['content/.git', 'content/.git'],
      ['apps\\blog\\.hg\\hgrc', 'apps/blog/.hg'],
      ['.git./config', '.git.'],
      ['.git::$INDEX_ALLOCATION/config', '.git::$INDEX_ALLOCATION'],
      ['.g\u200bit/config', '.g\u200bit'],
      ['git~1/config', 'git~1'],
      ['HG~2/hgrc', 'HG~2'],
    ] as const
    expect(left.map(([path]) => leftOutPathOf(path))).toEqual(
      left.map(([, name]) => versionControl(name))
    )
    const written = ['.gitignore', '.gitattributes', '.gitmodules', '.github/ci.yml', '.hgignore']
    expect(written.filter((path) => leftOutPathOf(path) !== undefined)).toEqual([])
  })

  test('knows a repository under another name by its HEAD, whatever the letter case', () => {
    const heads = [
      'ref: refs/heads/main\n',
      'ref:refs/heads/main',
      'a1'.repeat(20),
      'B2'.repeat(32),
    ]
    for (const text of heads) {
      expect(leftOutPathOf('mirror/HEAD', NO_SERVER_PLACES, bytes(text))).toEqual(
        versionControl('mirror/HEAD')
      )
    }
    expect(leftOutPathOf('head', NO_SERVER_PLACES, bytes('ref: x'))).toEqual(versionControl('head'))
    expect(leftOutPathOf('mirror/HEAD', NO_SERVER_PLACES, bytes('Head of the workshop'))).toBe(
      undefined
    )
    expect(leftOutPathOf('mirror/HEAD.md', NO_SERVER_PLACES, bytes('ref: x'))).toBeUndefined()
  })

  test('names the folder nearest the root when one lies in another', () => {
    expect(leftOutPathOf('.git/.sovrium/lock')).toEqual(versionControl('.git'))
    expect(leftOutPathOf('.sovrium/.git/HEAD', NO_SERVER_PLACES, bytes('ref: x'))).toEqual(
      data('.sovrium')
    )
  })
})

describe('sortOutPaths', () => {
  const by = { pathOf: (path: string) => path, bytesOf: () => bytes('ref: refs/heads/main\n') }

  test('keeps the order of what is written, and names each thing left out once', () => {
    const paths = [
      '.sovrium/a',
      'app.yaml',
      '.sovrium/b',
      '.env',
      'data/x',
      'data/lock',
      'mirror/HEAD',
      'mirror/config',
    ]
    expect(sortOutPaths(paths, by, dataIn('data'))).toEqual({
      kept: ['app.yaml', 'data/x', 'mirror/config'],
      leftOut: [
        data('.sovrium'),
        environment('.env'),
        data('data/lock'),
        versionControl('mirror/HEAD'),
      ],
    })
  })

  test('asks for the bytes of a HEAD alone', () => {
    const asked: string[] = []
    sortOutPaths(['app.yaml', 'a/HEAD', 'header.md'], {
      ...by,
      bytesOf: (path) => {
        asked.push(path)
        return undefined
      },
    })
    expect(asked).toEqual(['a/HEAD'])
  })
})

describe('isEnvironmentFileOfProject', () => {
  test('judges only what lies in the project, wherever the project sits', () => {
    expect(isEnvironmentFileOfProject('.env', '')).toBe(true)
    expect(isEnvironmentFileOfProject('tickets/.env.local', '')).toBe(true)
    expect(isEnvironmentFileOfProject('atelier/.env', 'Atelier')).toBe(true)
    expect(isEnvironmentFileOfProject('shop/.env', 'atelier')).toBe(false)
    expect(isEnvironmentFileOfProject('atelier/app.yaml', 'atelier')).toBe(false)
    expect(isEnvironmentFileOfProject('atelier/.env.example', 'atelier')).toBe(false)
  })
})
