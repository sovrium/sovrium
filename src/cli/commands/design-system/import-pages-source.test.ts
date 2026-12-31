/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import { diskView } from './import-pages-source'

const scratch = mkdtempSync(join(tmpdir(), 'sovrium-page-source-'))
const root = join(scratch, 'drawing')
const outside = join(scratch, 'outside')
mkdirSync(join(root, 'boards'), { recursive: true })
mkdirSync(outside)
writeFileSync(join(root, 'boards', 'home.html'), '<x-dc></x-dc>')
writeFileSync(join(outside, 'secret.html'), 'not part of the drawing')
symlinkSync(outside, join(root, 'linked'))
symlinkSync(join(outside, 'secret.html'), join(root, 'boards', 'secret.html'))

afterAll(() => rmSync(scratch, { recursive: true, force: true }))

describe('diskView', () => {
  const view = diskView(root)

  test('reads a regular file below the root', async () => {
    expect(new TextDecoder().decode(await view.read('boards/home.html'))).toBe('<x-dc></x-dc>')
    expect(await view.list('boards')).toEqual(['home.html'])
  })

  test('never reads through a linked folder below the root', async () => {
    expect(await view.read('linked/secret.html')).toBeUndefined()
    expect(await view.list('linked')).toEqual([])
  })

  test('never reads a linked file, nor a path climbing out of the root', async () => {
    expect(await view.read('boards/secret.html')).toBeUndefined()
    expect(await view.read('../outside/secret.html')).toBeUndefined()
  })
})
