/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'bun:test'
import { loadTsConfigGraph } from './ts-config-graph'

const dirs: string[] = []

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

const writeConfig = async (source: string): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-graph-test-'))
  dirs.push(dir)
  const path = join(dir, 'app.ts')
  await writeFile(path, source, 'utf-8')
  return path
}

describe('loadTsConfigGraph', () => {
  test('a config reads NODE_ENV as the process holds it, never a value the bundler chose', async () => {
    const path = await writeConfig(`export default { name: 'app', mode: process.env.NODE_ENV }\n`)
    const { config } = await loadTsConfigGraph(path)
    expect((config as unknown as { readonly mode?: string }).mode).toBe(process.env.NODE_ENV)
  })
})
