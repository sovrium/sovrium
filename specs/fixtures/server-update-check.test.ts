/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { rm } from 'node:fs/promises'
import { afterEach, describe, expect, test } from 'bun:test'
import { buildServerEnv } from './server'
import { UPDATE_CHECK_OFF_ENV } from './test-constants'

/**
 * The engine's release check is on by default in the product (ADR-036 A5) and
 * off for every test server: no test boot may call GitHub. A spec of the check
 * itself turns it back on through `options.env`, which must still win.
 */
describe('test server release check', () => {
  const created: string[] = []

  afterEach(async () => {
    for (const dir of created.splice(0)) await rm(dir, { recursive: true, force: true })
  })

  const envOf = async (env?: Record<string, string>) => {
    const built = await buildServerEnv({ name: 'update-check' }, undefined, undefined, undefined, {
      useAi: false,
      useStorage: false,
      ...(env !== undefined && { env }),
    })
    created.push(built.lockDir)
    return built.env
  }

  test('the harness constant names the off value', () => {
    expect(UPDATE_CHECK_OFF_ENV).toEqual({ SOVRIUM_UPDATE_CHECK: 'off' })
  })

  test('a test server is handed the check switched off', async () => {
    expect((await envOf()).SOVRIUM_UPDATE_CHECK).toBe('off')
  })

  test("a spec's own SOVRIUM_UPDATE_CHECK wins over the harness default", async () => {
    expect((await envOf({ SOVRIUM_UPDATE_CHECK: 'on' })).SOVRIUM_UPDATE_CHECK).toBe('on')
  })
})
