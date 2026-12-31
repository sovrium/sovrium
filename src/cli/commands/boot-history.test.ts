/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { recordBoot } from './boot-history'

const saved = process.env['SOVRIUM_DATA_DIR']
const state = { dir: '' }

beforeEach(async () => {
  state.dir = await mkdtemp(join(tmpdir(), 'sovrium-boot-history-'))
  process.env['SOVRIUM_DATA_DIR'] = join(state.dir, 'data')
})

afterEach(async () => {
  if (saved === undefined) delete process.env['SOVRIUM_DATA_DIR']
  else process.env['SOVRIUM_DATA_DIR'] = saved
  await rm(state.dir, { recursive: true, force: true })
})

describe('recordBoot', () => {
  test('records the captured bytes, not the disk, and releases them', async () => {
    const root = join(state.dir, 'app.yaml')
    await writeFile(root, 'name: changed-on-disk\n')
    const capture = {
      bytes: new Map([[root, new TextEncoder().encode('name: as-read\n')]]),
      tooLarge: false,
    }
    await recordBoot(root, capture)
    expect(capture.bytes).toBeUndefined()
    const version = (await readdir(join(state.dir, 'data', 'history'))).find(
      (name) => !name.endsWith('.json')
    )
    expect(await Bun.file(join(state.dir, 'data', 'history', version!, 'app.yaml')).text()).toBe(
      'name: as-read\n'
    )
  })

  test('records nothing for a capture too large to record', async () => {
    const root = join(state.dir, 'app.yaml')
    await writeFile(root, 'name: big\n')
    await recordBoot(root, { bytes: undefined, tooLarge: true })
    expect(await readdir(join(state.dir, 'data', 'history')).catch(() => [])).toEqual([])
  })
})
