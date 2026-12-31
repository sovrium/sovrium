/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFile, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'bun:test'
import { buildServerEnv, createServerDataDir } from './server'
import { TEST_ENCRYPTION_KEY } from './test-constants'

/**
 * A test server's `SOVRIUM_DATA_DIR`. Left unset, it resolves against the worker's cwd
 * — the checkout — so every test server would share one `.sovrium/` and a fresh boot
 * would answer as though it had kept earlier runs' internal errors.
 */
describe('test server data directory', () => {
  const created: string[] = []

  afterEach(async () => {
    for (const dir of created.splice(0)) await rm(dir, { recursive: true, force: true })
  })

  const envOf = async (options: { dataDir?: string; env?: Record<string, string> }) => {
    const { env, lockDir } = await buildServerEnv(
      { name: 'data-dir' },
      undefined,
      undefined,
      undefined,
      {
        useAi: false,
        useStorage: false,
        ...options,
      }
    )
    created.push(lockDir)
    return env
  }

  test('the server is handed the data directory the fixture minted', async () => {
    expect((await envOf({ dataDir: '/tmp/sovrium-data-probe' })).SOVRIUM_DATA_DIR).toBe(
      '/tmp/sovrium-data-probe'
    )
  })

  test("a spec's own SOVRIUM_DATA_DIR wins over the fixture's", async () => {
    const env = await envOf({
      dataDir: '/tmp/sovrium-data-probe',
      env: { SOVRIUM_DATA_DIR: '/tmp/spec-chosen' },
    })
    expect(env.SOVRIUM_DATA_DIR).toBe('/tmp/spec-chosen')
  })

  test('a minted directory is empty but for the suite encryption key, owner-only', async () => {
    const dir = await createServerDataDir()
    created.push(dir)
    const keyFile = join(dir, 'encryption-key')
    expect((await readFile(keyFile, 'utf-8')).trim()).toBe(TEST_ENCRYPTION_KEY)
    expect((await stat(keyFile)).mode & 0o777).toBe(0o600)
    await expect(stat(join(dir, 'reports'))).rejects.toThrow()
  })

  test('two mints are two directories', async () => {
    const [a, b] = await Promise.all([createServerDataDir(), createServerDataDir()])
    created.push(a, b)
    expect(a).not.toBe(b)
  })
})
