/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import {
  readOnlyMark,
  sharedFolderEntriesOf,
  sharedFolderWriteRefusal,
  sharedFoldersChangeRefusal,
  sharedFoldersWriteRefusal,
  sharedRootsOf,
} from './mcp-config-shared-folders'

/** A monorepo on disk: `brand-kit/`, `brand-kit-old/` and the `apps/crm` app listing the kit. */
const repo = { root: '', app: '', config: '' }

const ROOT_CONFIG = 'name: crm\nsharedFolders:\n  - ../../brand-kit\n'

beforeEach(async () => {
  repo.root = await realpath(await mkdtemp(join(tmpdir(), 'sovrium-mcp-shared-')))
  repo.app = join(repo.root, 'apps', 'crm')
  repo.config = join(repo.app, 'app.yaml')
  await mkdir(repo.app, { recursive: true })
  await mkdir(join(repo.root, 'brand-kit'), { recursive: true })
  await mkdir(join(repo.root, 'brand-kit-old'), { recursive: true })
  await writeFile(join(repo.root, 'brand-kit', 'design.yaml'), 'colors: {}\n')
  await writeFile(repo.config, ROOT_CONFIG)
})

afterEach(async () => {
  await rm(repo.root, { recursive: true, force: true })
})

const roots = () => sharedRootsOf(repo.config, ['../../brand-kit'])

describe('sharedFolderWriteRefusal', () => {
  test('refuses a path inside a listed folder, naming the folder', async () => {
    const refused = await sharedFolderWriteRefusal(
      repo.app,
      await roots(),
      '../../brand-kit/design.yaml'
    )
    expect(refused).toContain('shared folder brand-kit')
    expect(refused).toContain('Nothing was written.')
  })

  test('lets a path of the app through, and one in an unlisted sibling', async () => {
    expect(await sharedFolderWriteRefusal(repo.app, await roots(), 'app.yaml')).toBeUndefined()
    expect(
      await sharedFolderWriteRefusal(repo.app, await roots(), '../../brand-kit-old/design.yaml')
    ).toBeUndefined()
  })

  test('resolves the entries from the config folder when the project is the whole monorepo', async () => {
    // The project names the monorepo root; the list is relative to apps/crm.
    const refused = await sharedFolderWriteRefusal(
      repo.root,
      await roots(),
      'brand-kit/design.yaml'
    )
    expect(refused).toContain('shared folder brand-kit')
  })

  test('refuses a case variant or a link of a listed folder', async () => {
    const caseVariant = await sharedFolderWriteRefusal(
      repo.root,
      await roots(),
      'Brand-Kit/design.yaml'
    )
    // A case-sensitive file system holds no `Brand-Kit`: the write lands elsewhere.
    const caseInsensitive = await Bun.file(join(repo.root, 'BRAND-KIT', 'design.yaml')).exists()
    if (caseInsensitive) expect(caseVariant).toContain('shared folder brand-kit')
    await symlink(join(repo.root, 'brand-kit'), join(repo.app, 'kit'))
    expect(await sharedFolderWriteRefusal(repo.app, await roots(), 'kit/design.yaml')).toContain(
      'shared folder brand-kit'
    )
  })

  test('refuses a path through a link to nowhere whose relative target stays in a listed folder', async () => {
    // `kit-sub` names `brand-kit/sub` from the app; inside it, `pending.yaml`
    // points at `../later.yaml`, which the system takes from `brand-kit/sub`.
    await mkdir(join(repo.root, 'brand-kit', 'sub'), { recursive: true })
    await symlink(join(repo.root, 'brand-kit', 'sub'), join(repo.app, 'kit-sub'))
    await symlink('../later.yaml', join(repo.root, 'brand-kit', 'sub', 'pending.yaml'))
    expect(
      await sharedFolderWriteRefusal(repo.app, await roots(), 'kit-sub/pending.yaml')
    ).toContain('shared folder brand-kit')
  })
})

describe('sharedFoldersWriteRefusal', () => {
  test('refuses a root write that widens the list, under any spelling of the root', async () => {
    const widened = `${ROOT_CONFIG}  - ../../brand-kit-old\n`
    expect(
      await sharedFoldersWriteRefusal(
        { projectDir: repo.app, configPath: repo.config },
        { path: 'app.yaml', content: widened }
      )
    ).toContain('changes sharedFolders')
    const caseInsensitive = await Bun.file(join(repo.app, 'APP.YAML')).exists()
    if (caseInsensitive) {
      expect(
        await sharedFoldersWriteRefusal(
          { projectDir: repo.app, configPath: repo.config },
          {
            path: 'APP.yaml',
            content: widened,
          }
        )
      ).toContain('changes sharedFolders')
    }
  })

  test('accepts a root write that keeps the list', async () => {
    expect(
      await sharedFoldersWriteRefusal(
        { projectDir: repo.app, configPath: repo.config },
        {
          path: 'app.yaml',
          content: `${ROOT_CONFIG}version: 1.0.0\n`,
        }
      )
    ).toBeUndefined()
  })
})

describe('sharedFoldersChangeRefusal', () => {
  test('accepts the same list, in the same order', () => {
    expect(sharedFoldersChangeRefusal(['../a', '../b'], ['../a', '../b'])).toBeUndefined()
  })

  test('refuses an added, removed or reordered entry', () => {
    expect(sharedFoldersChangeRefusal(['../a'], ['../a', '../b'])).toContain('sharedFolders')
    expect(sharedFoldersChangeRefusal(['../a', '../b'], ['../a'])).toContain('sharedFolders')
    expect(sharedFoldersChangeRefusal(['../a', '../b'], ['../b', '../a'])).toContain(
      'sharedFolders'
    )
  })
})

describe('sharedFolderEntriesOf', () => {
  test('reads the string entries, and none without the key', () => {
    expect(sharedFolderEntriesOf({ sharedFolders: ['../a', 3] })).toEqual(['../a'])
    expect(sharedFolderEntriesOf({ name: 'crm' })).toEqual([])
    expect(sharedFolderEntriesOf(undefined)).toEqual([])
  })
})

describe('readOnlyMark', () => {
  test('marks a file outside the app, and only that', async () => {
    expect(
      await readOnlyMark(repo.app, await roots(), join(repo.root, 'brand-kit', 'design.yaml'))
    ).toEqual({ readOnly: true })
    expect(await readOnlyMark(repo.app, await roots(), repo.config)).toEqual({})
  })

  test('marks a shared file the project holds when the project is the whole monorepo', async () => {
    expect(
      await readOnlyMark(repo.root, await roots(), join(repo.root, 'brand-kit', 'design.yaml'))
    ).toEqual({ readOnly: true })
  })
})
