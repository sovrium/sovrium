/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { configurationFilesOf, replaceProjectFiles } from './replaced-files'

describe('configurationFilesOf', () => {
  test('is the root and every file it leads to, however far, and no other', () => {
    expect(
      configurationFilesOf(
        new Map([
          ['app.yaml', 'tables:\n  - $ref: ./config/tables/a.yaml\n'],
          ['config/tables/a.yaml', 'name: a\nfields: { $ref: ../parts/fields.yaml }\n'],
          ['config/parts/fields.yaml', '- { id: 1 }\n'],
          ['seed/a.yaml', '- { name: Halden }\n'],
        ])
      )
    ).toEqual(['app.yaml', 'config/parts/fields.yaml', 'config/tables/a.yaml'])
  })
})

describe('replaceProjectFiles', () => {
  let project = ''
  const at = (...parts: readonly string[]): string => join(project, ...parts)
  const history = async (): Promise<readonly string[]> =>
    (await readdir(at('.sovrium', 'history')).catch(() => [])).filter(
      (name) => !name.includes('.json')
    )

  const FILES = new Map([
    ['app.yaml', 'name: new\n'],
    ['config/auth.yaml', 'strategies: []\n'],
  ])

  beforeEach(async () => {
    project = await mkdtemp(join(tmpdir(), 'sovrium-replaced-'))
  })

  afterEach(async () => {
    await rm(project, { recursive: true, force: true })
  })

  test('writes into an empty folder, with nothing to keep a copy of', async () => {
    expect(await replaceProjectFiles(project, FILES, {})).toBeUndefined()
    expect(await readFile(at('config', 'auth.yaml'), 'utf-8')).toBe('strategies: []\n')
    expect(await history()).toEqual([])
  })

  test('keeps a copy of what it replaces, and leaves every other file', async () => {
    await mkdir(at('config'))
    await writeFile(at('app.yaml'), 'name: old\n')
    await writeFile(at('config', 'mine.yaml'), 'mine\n')
    expect(await replaceProjectFiles(project, FILES, {})).toBeUndefined()
    const [version] = await history()
    expect(await readFile(at('.sovrium', 'history', version ?? '', 'app.yaml'), 'utf-8')).toBe(
      'name: old\n'
    )
    expect(await readFile(at('app.yaml'), 'utf-8')).toBe('name: new\n')
    expect(await readFile(at('config', 'mine.yaml'), 'utf-8')).toBe('mine\n')
  })

  test('writes nothing when one of them is a link', async () => {
    await writeFile(at('app.yaml'), 'name: old\n')
    await mkdir(at('config'))
    await writeFile(at('elsewhere.yaml'), 'kept\n')
    await symlink(at('elsewhere.yaml'), at('config', 'auth.yaml'))
    expect((await replaceProjectFiles(project, FILES, {}))?.headline).toContain('auth.yaml')
    expect(await readFile(at('app.yaml'), 'utf-8')).toBe('name: old\n')
    expect(await readFile(at('elsewhere.yaml'), 'utf-8')).toBe('kept\n')
  })

  test('writes nothing when no copy can be kept', async () => {
    await writeFile(at('app.yaml'), 'name: old\n')
    await writeFile(at('.sovrium'), 'a file where the data folder goes\n')
    expect(await replaceProjectFiles(project, FILES, {})).toBeDefined()
    expect(await readFile(at('app.yaml'), 'utf-8')).toBe('name: old\n')
  })
})
