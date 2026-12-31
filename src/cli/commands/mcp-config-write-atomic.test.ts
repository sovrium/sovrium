/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { link, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { writeAtomically } from './mcp-config-write-atomic'

let root = ''

const at = (relativePath: string) => ({
  projectDir: root,
  absolutePath: join(root, relativePath),
  relativePath,
})

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'sovrium-write-atomic-')))
  await mkdir(join(root, 'config'))
  await writeFile(join(root, 'config', 'tables.yaml'), 'before\n')
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('writeAtomically', () => {
  test('replaces a plain file, and creates one with the folder it needs', async () => {
    expect(await writeAtomically(at('config/tables.yaml'), 'after\n')).toBeUndefined()
    expect(await writeAtomically(at('new/pages.yaml'), 'pages\n')).toBeUndefined()
    expect(await readFile(join(root, 'config', 'tables.yaml'), 'utf-8')).toBe('after\n')
    expect(await readFile(join(root, 'new', 'pages.yaml'), 'utf-8')).toBe('pages\n')
  })

  test('checks the path for links before the rename, and leaves no temporary file', async () => {
    await symlink(join(root, 'config'), join(root, 'desk'))
    expect(await writeAtomically(at('desk/tables.yaml'), 'after\n')).toContain('symlink')
    expect(await readFile(join(root, 'config', 'tables.yaml'), 'utf-8')).toBe('before\n')
    expect([...new Bun.Glob('**/*').scanSync(join(root, 'config'))]).toEqual(['tables.yaml'])
  })

  test('replaces one name of a file with several hard links', async () => {
    await link(join(root, 'config', 'tables.yaml'), join(root, 'copy.yaml'))
    expect(await writeAtomically(at('config/tables.yaml'), 'after\n')).toBeUndefined()
    expect(await readFile(join(root, 'copy.yaml'), 'utf-8')).toBe('before\n')
  })
})
