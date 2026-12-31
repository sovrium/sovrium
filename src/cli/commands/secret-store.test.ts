/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import {
  loadProjectSecrets,
  readSecretStore,
  secretStorePath,
  writeSecretStore,
} from './secret-store'

const state = { dir: '' }
const NAME = 'SOVRIUM_UNIT_SECRET_STORE_KEY'

beforeEach(async () => {
  state.dir = await mkdtemp(join(tmpdir(), 'sovrium-secret-store-'))
  delete process.env[NAME]
})

afterEach(async () => {
  delete process.env[NAME]
  await rm(state.dir, { recursive: true, force: true })
})

describe('the project secret store', () => {
  test('keeps values readable by their owner alone, in a folder git ignores whole', async () => {
    await writeSecretStore(state.dir, { [NAME]: 'sk_test_0042' })
    expect(await readSecretStore(state.dir)).toEqual({ [NAME]: 'sk_test_0042' })
    expect((await stat(secretStorePath(state.dir))).mode & 0o777).toBe(0o600)
    expect(await readFile(join(state.dir, '.sovrium', '.gitignore'), 'utf-8')).toBe('*\n')
  })

  test('removes the store once it keeps nothing, and reads an unreadable one as empty', async () => {
    await writeSecretStore(state.dir, { [NAME]: 'sk_test_0042' })
    await writeSecretStore(state.dir, {})
    await expect(stat(secretStorePath(state.dir))).rejects.toThrow()
    expect(await readSecretStore(join(state.dir, 'nowhere'))).toEqual({})
  })

  test('puts a kept value in the environment of the app, unless the environment sets it', async () => {
    await writeSecretStore(state.dir, { [NAME]: 'from-the-store' })
    await loadProjectSecrets(join(state.dir, 'app.yaml'))
    expect(process.env[NAME]).toBe('from-the-store')
    process.env[NAME] = 'from-the-environment'
    await loadProjectSecrets(join(state.dir, 'app.yaml'))
    expect(process.env[NAME]).toBe('from-the-environment')
  })
})
