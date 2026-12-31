/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateParsedConfig } from '@/cli/commands/validate'
import { LOAD_APP_SCHEMA } from './load-app'

/**
 * The load tier runs only when someone dispatches `performance.yml`, so a
 * config the engine stopped accepting, or a default the harness relied on,
 * is otherwise found the day the numbers are needed. Both happened: these two
 * checks run in the unit tier and need no server.
 */
describe('LOAD_APP_SCHEMA', () => {
  test('passes `sovrium validate`, the checks a boot runs included', async () => {
    const outcome = await validateParsedConfig(LOAD_APP_SCHEMA, new Map())
    expect(outcome.errors).toEqual([])
    expect(outcome.valid).toBe(true)
  })

  test('opens sign-up itself, because every simulated client signs up', () => {
    expect(LOAD_APP_SCHEMA.auth.allowSignUp).toBe(true)
  })
})
