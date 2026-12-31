/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { applyHarnessAuthPolicy } from './auth-policy'

const STRATEGIES = [{ type: 'emailAndPassword' }]

describe('applyHarnessAuthPolicy', () => {
  test('opens sign-up on a config that declares auth without allowSignUp', () => {
    const schema: Readonly<Record<string, unknown>> = {
      name: 'app',
      auth: { strategies: STRATEGIES },
    }
    expect(applyHarnessAuthPolicy(schema)).toEqual({
      name: 'app',
      auth: { strategies: STRATEGIES, allowSignUp: true },
    })
    // The caller's object is never mutated
    expect(schema['auth']).toEqual({ strategies: STRATEGIES })
  })

  test('keeps an explicit allowSignUp, true or false', () => {
    const closed = { name: 'app', auth: { strategies: STRATEGIES, allowSignUp: false } }
    const open = { name: 'app', auth: { strategies: STRATEGIES, allowSignUp: true } }
    expect(applyHarnessAuthPolicy(closed)).toBe(closed)
    expect(applyHarnessAuthPolicy(open)).toBe(open)
  })

  test('never adds auth to a config without it', () => {
    const schema = { name: 'app', tables: [] }
    expect(applyHarnessAuthPolicy(schema)).toBe(schema)
  })

  test("boots the config as written under authPolicy 'engine'", () => {
    const schema = { name: 'app', auth: { strategies: STRATEGIES } }
    expect(applyHarnessAuthPolicy(schema, 'engine')).toBe(schema)
  })
})
