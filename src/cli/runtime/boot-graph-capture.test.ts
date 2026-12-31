/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { captureGraphBytes } from './boot-graph-capture'

const state = { dir: '' }

beforeEach(async () => {
  state.dir = await mkdtemp(join(tmpdir(), 'sovrium-boot-capture-'))
})

afterEach(async () => {
  await rm(state.dir, { recursive: true, force: true })
})

describe('captureGraphBytes', () => {
  test('captures the bytes of every file of the graph', async () => {
    const root = join(state.dir, 'app.yaml')
    await writeFile(root, 'name: a\npages:\n  $ref: ./pages.yaml\n')
    await writeFile(join(state.dir, 'pages.yaml'), '[]\n')
    const capture = await captureGraphBytes(root)
    expect(capture?.tooLarge).toBe(false)
    expect([...(capture?.bytes?.keys() ?? [])].toSorted()).toEqual([
      join(state.dir, 'app.yaml'),
      join(state.dir, 'pages.yaml'),
    ])
  })

  test('captures nothing when the graph sums to more than 5 MiB', async () => {
    const root = join(state.dir, 'app.yaml')
    await writeFile(root, 'name: a\npages:\n  $ref: ./pages.yaml\n')
    await writeFile(join(state.dir, 'pages.yaml'), `# ${'x'.repeat(5 * 1024 * 1024)}\n[]\n`)
    expect(await captureGraphBytes(root)).toEqual({ bytes: undefined, tooLarge: true })
  })
})
