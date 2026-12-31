/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync } from 'node:fs'
import { link, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { candidateOverlay, isSameFile } from './mcp-config-write-target'

let root = ''
/** Whether this volume reads `Tables.yaml` and `tables.yaml` as one file. */
let ignored = false

const folded = (name: string) => name.toUpperCase()

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'sovrium-write-target-')))
  await writeFile(join(root, 'tables.yaml'), 'tables: []\n')
  ignored = existsSync(join(root, 'TABLES.yaml'))
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('isSameFile', () => {
  test('compares files that exist by what they are, and missing ones by name', () => {
    expect(isSameFile(join(root, 'tables.yaml'), join(root, 'TABLES.yaml'), folded)).toBe(ignored)
    expect(isSameFile(join(root, 'new.yaml'), join(root, 'NEW.yaml'), folded)).toBe(true)
    expect(isSameFile(join(root, 'new.yaml'), join(root, 'NEW.yaml'))).toBe(false)
    expect(isSameFile(join(root, 'new.yaml'), join(root, 'tables.yaml'), folded)).toBe(false)
  })

  test('takes a second hard link of a file as another file: a write replaces one name', async () => {
    await link(join(root, 'tables.yaml'), join(root, 'copy.yaml'))
    expect(isSameFile(join(root, 'tables.yaml'), join(root, 'copy.yaml'), folded)).toBe(false)
  })
})

describe('candidateOverlay', () => {
  test('stands in for the target by where the graph lands, whatever the graph calls it', async () => {
    const target = join(root, 'tables.yaml')
    const overlay = await candidateOverlay(target, 'candidate')
    expect(overlay(join(root, 'desk', 'tables.yaml'), target)).toBe('candidate')
    expect(overlay(target, join(root, 'pages.yaml'))).toBeUndefined()
  })

  test('stands in for a file the write creates', async () => {
    const overlay = await candidateOverlay(join(root, 'new', 'rows.yaml'), 'candidate')
    const other = join(root, 'New', 'Rows.yaml')
    expect(overlay(other, other)).toBe(ignored ? 'candidate' : undefined)
  })
})
