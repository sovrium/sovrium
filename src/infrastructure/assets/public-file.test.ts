/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import { readPublicFileText } from './public-file'

const dir = await mkdtemp(join(tmpdir(), 'sovrium-public-file-'))
const publicDir = join(dir, 'public')
await mkdir(join(publicDir, 'plans'), { recursive: true })
await writeFile(join(publicDir, 'plans', 'a.svg'), '<svg></svg>')
await writeFile(join(publicDir, '.env'), 'SECRET=1')
await writeFile(join(dir, 'outside.svg'), '<svg>outside</svg>')
await symlink(join(dir, 'outside.svg'), join(publicDir, 'escape.svg'))
await symlink(join(publicDir, 'plans', 'a.svg'), join(publicDir, 'inside.svg'))
await symlink(join(publicDir, '.env'), join(publicDir, 'secret.svg'))

afterAll(() => rm(dir, { recursive: true, force: true }))

describe('readPublicFileText', () => {
  test('reads a file of the directory', async () => {
    expect(await readPublicFileText(publicDir, '/plans/a.svg')).toBe('<svg></svg>')
  })

  test('follows a link that stays inside', async () => {
    expect(await readPublicFileText(publicDir, '/inside.svg')).toBe('<svg></svg>')
  })

  test.each([
    ['a missing file', '/plans/missing.svg'],
    ['a directory', '/plans'],
    ['the directory itself', '/'],
    ['a climb out', '/../outside.svg'],
    ['a link leading out', '/escape.svg'],
    ['a blocklisted name', '/.env'],
    ['a link to a blocklisted name', '/secret.svg'],
    ['a relative path', 'plans/a.svg'],
    ['a protocol-relative path', '//plans/a.svg'],
  ])('%s is not read', async (_label, path) => {
    expect(await readPublicFileText(publicDir, path)).toBeUndefined()
  })

  test('no directory, no file', async () => {
    expect(await readPublicFileText(undefined, '/plans/a.svg')).toBeUndefined()
    expect(await readPublicFileText(join(dir, 'absent'), '/plans/a.svg')).toBeUndefined()
  })
})
