/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import {
  digestOfText,
  madeAfter,
  madeSince,
  readMadeFiles,
  saveMadeFiles,
} from './config-history-made'
import { madeFilesOf } from './config-history-versions'

describe('the record of the files requests created', () => {
  let base = ''
  const at = (...parts: readonly string[]): string => join(base, ...parts)

  beforeEach(async () => {
    base = await mkdtemp(join(tmpdir(), 'sovrium-made-'))
    await mkdir(at('app', 'config'), { recursive: true })
  })

  afterEach(async () => {
    await rm(base, { recursive: true, force: true })
  })

  test('is read back for its own project, and follows it when the folder moves', async () => {
    const dir = at('app', '.sovrium', 'history')
    await saveMadeFiles(dir, at('app'), { 'config/a.yaml': 'one' })
    expect(await readMadeFiles(dir, at('app'))).toEqual({ 'config/a.yaml': 'one' })
    expect(await readMadeFiles(dir, at('other'))).toEqual({})
    await rename(at('app'), at('moved'))
    expect(await readMadeFiles(at('moved', '.sovrium', 'history'), at('moved'))).toEqual({
      'config/a.yaml': 'one',
    })
  })

  test('is private to its owner, and leaves no temporary file', async () => {
    const dir = at('history')
    await saveMadeFiles(dir, at('app'), { 'config/a.yaml': 'one' })
    expect((await stat(join(dir, 'created.json'))).mode & 0o777).toBe(0o600)
    expect(await readdir(dir)).toEqual(['created.json'])
  })

  test('writes nothing when nothing was ever created', async () => {
    await saveMadeFiles(at('history'), at('app'), {})
    expect(await readdir(base)).toEqual(['app'])
  })

  test('reads as nothing when it does not hold one', async () => {
    await mkdir(at('history'))
    await writeFile(at('history', 'created.json'), '{"../app": {"a.yaml": 3}}')
    expect(await readMadeFiles(at('history'), at('app'))).toEqual({})
    expect(madeFilesOf(['a.yaml'])).toBeUndefined()
  })

  test('follows a change: what it creates, changes and takes away', async () => {
    await writeFile(at('app', 'config', 'kept.yaml'), 'k')
    const made = {
      'config/kept.yaml': 'k',
      'config/gone-since.yaml': 'g',
      'config/changed.yaml': 'c',
      'config/taken.yaml': 't',
    }
    const after = madeAfter(
      made,
      [
        { path: 'config/new.yaml', after: 'n', creates: true },
        { path: 'config/changed.yaml', after: 'd', creates: false },
        { path: 'config/hers.yaml', after: 'h', creates: false },
        { path: 'config/taken.yaml', after: undefined, creates: false },
      ],
      at('app')
    )
    expect(after).toEqual({
      'config/kept.yaml': 'k',
      'config/new.yaml': digestOfText('n'),
      'config/changed.yaml': digestOfText('d'),
    })
  })

  test('names what was created since a state that neither recorded nor held it', () => {
    const now = { 'c.yaml': '1', 'a.yaml': '1', 'b.yaml': '1', 'd.yaml': '1' }
    expect(madeSince(now, { made: { 'a.yaml': '0' }, files: ['b.yaml'] })).toEqual([
      'c.yaml',
      'd.yaml',
    ])
  })
})
