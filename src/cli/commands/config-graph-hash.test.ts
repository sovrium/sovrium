/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { captureGraphBytes } from '@/cli/runtime/boot-graph-capture'
import { hashConfigGraph } from './config-graph-hash'

const ROOT = 'name: atelier\npages:\n  $ref: ./pages.yaml\n'

const state = { dir: '', project: '', root: '' }

beforeEach(async () => {
  state.dir = await mkdtemp(join(tmpdir(), 'sovrium-graph-hash-'))
  state.project = join(state.dir, 'project')
  state.root = join(state.project, 'app.yaml')
  await mkdir(state.project)
  await writeFile(state.root, ROOT)
  await writeFile(join(state.project, 'pages.yaml'), '[]\n')
})

afterEach(async () => {
  await rm(state.dir, { recursive: true, force: true })
})

describe('hashConfigGraph', () => {
  test('is the same for the same content, and comes back with it', async () => {
    const first = await hashConfigGraph(state.root)
    expect(first).toMatch(/^[0-9a-f]{12}$/)
    await writeFile(state.root, `${ROOT}# saved again\n`)
    expect(await hashConfigGraph(state.root)).not.toBe(first)
    await writeFile(state.root, ROOT)
    expect(await hashConfigGraph(state.root)).toBe(first)
  })

  test('changes when only a linked file does', async () => {
    const before = await hashConfigGraph(state.root)
    await writeFile(join(state.project, 'pages.yaml'), '[] # none yet\n')
    expect(await hashConfigGraph(state.root)).not.toBe(before)
  })

  test('is the same through a link to the folder, and in a copy elsewhere', async () => {
    const hash = await hashConfigGraph(state.root)
    await symlink(state.project, join(state.dir, 'link'))
    expect(await hashConfigGraph(join(state.dir, 'link', 'app.yaml'))).toBe(hash)
    await mkdir(join(state.dir, 'copy'))
    await writeFile(join(state.dir, 'copy', 'app.yaml'), ROOT)
    await writeFile(join(state.dir, 'copy', 'pages.yaml'), '[]\n')
    expect(await hashConfigGraph(join(state.dir, 'copy', 'app.yaml'))).toBe(hash)
  })

  test('is of the bytes captured, not of a save landing after them', async () => {
    const hash = await hashConfigGraph(state.root)
    const capture = await captureGraphBytes(state.root)
    await writeFile(state.root, 'name: saved-since\n')
    expect(await hashConfigGraph(state.root, { captured: capture?.bytes })).toBe(hash)
    expect(await hashConfigGraph(state.root)).not.toBe(hash)
  })

  test('is there for a graph too large to be captured, and follows its content', async () => {
    const filler = 'x'.repeat(5 * 1024 * 1024)
    await writeFile(join(state.project, 'pages.yaml'), `# ${filler}\n[]\n`)
    const capture = await captureGraphBytes(state.root)
    expect(capture).toEqual({ bytes: undefined, tooLarge: true })
    const hash = await hashConfigGraph(state.root, { captured: capture?.bytes })
    expect(await hashConfigGraph(state.root)).toBe(hash)
    await writeFile(join(state.project, 'pages.yaml'), `# ${filler}y\n[]\n`)
    expect(await hashConfigGraph(state.root)).not.toBe(hash)
  })

  test('is of the root alone when the files it links to cannot be followed', async () => {
    await rm(join(state.project, 'pages.yaml'))
    const missing = await hashConfigGraph(state.root)
    expect(await hashConfigGraph(state.root)).toBe(missing)
    await writeFile(state.root, `${ROOT}# saved again\n`)
    expect(await hashConfigGraph(state.root)).not.toBe(missing)
  })

  test('follows the graph in the project folder the environment given names', async () => {
    const hash = await hashConfigGraph(state.root, { env: { SOVRIUM_PROJECT_DIR: state.project } })
    expect(hash).toBe(await hashConfigGraph(state.root))
    const elsewhere = join(state.dir, 'other')
    const alone = await hashConfigGraph(state.root, { env: { SOVRIUM_PROJECT_DIR: elsewhere } })
    expect(alone).not.toBe(hash)
  })
})
