/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { ignoresLetterCase, isHiddenName, namesComparedAt } from './name-comparison'

let root = ''
/** Whether this volume reads `Tables.yaml` and `tables.yaml` as one file. */
let ignored = false

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'sovrium-name-comparison-')))
  await writeFile(join(root, 'tables.yaml'), 'tables: []\n')
  ignored = existsSync(join(root, 'TABLES.yaml'))
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('ignoresLetterCase', () => {
  test('answers what the volume does, for a folder holding a file', async () => {
    expect(await ignoresLetterCase(root)).toBe(ignored)
  })

  test('judges an empty folder, and one not created yet, by its parent', async () => {
    await mkdir(join(root, 'empty'))
    expect(await ignoresLetterCase(join(root, 'empty'))).toBe(ignored)
    expect(await ignoresLetterCase(join(root, 'missing', 'deeper'))).toBe(ignored)
  })

  test('compares names folded where any of the folders ignores the case', async () => {
    const compared = await namesComparedAt(root)
    expect(compared('.Claude') === compared('.claude')).toBe(ignored)
    expect(compared('pages') === compared('tables')).toBe(false)
  })

  test('leaves out the marks such a volume leaves out of a name', async () => {
    const compared = await namesComparedAt(root)
    for (const code of [0x20_0c, 0x20_0d, 0x20_0f, 0x20_2e, 0x20_6a, 0xfe_ff]) {
      const spelled = `.cla${String.fromCodePoint(code)}ude`
      expect(compared(spelled) === compared('.claude'), code.toString(16)).toBe(ignored)
    }
    expect(compared('.cla ude') === compared('.claude')).toBe(false)
  })
})

describe('isHiddenName', () => {
  test('tells a name starting with a dot, whatever mark comes before it', () => {
    const marked = `${String.fromCodePoint(0x20_0c)}.notes`
    for (const name of ['.env', '.notes', '...', marked])
      expect(isHiddenName(name), name).toBe(true)
    for (const name of ['.', '..', '', 'notes', 'a.b', 'notes.']) {
      expect(isHiddenName(name), name).toBe(false)
    }
  })
})
