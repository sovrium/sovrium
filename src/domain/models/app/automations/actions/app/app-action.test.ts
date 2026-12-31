/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AppActionSchema } from './app-action'

describe('AppActionSchema', () => {
  const decode = Schema.decodeUnknownSync(AppActionSchema)
  const step = { name: 'reset', type: 'app', operator: 'seed', props: { mode: 'reset' } }

  test('decodes the seed step', () => {
    const result = decode(step)
    expect(result.type).toBe('app')
    expect(result.operator).toBe('seed')
  })

  test('refuses any other app operator — seed is the only one', () => {
    expect(() => decode({ ...step, operator: 'restore' })).toThrow()
  })

  test('refuses a step of another action type', () => {
    expect(() => decode({ ...step, type: 'instance' })).toThrow()
  })
})
