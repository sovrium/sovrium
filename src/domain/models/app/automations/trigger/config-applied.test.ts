/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ConfigAppliedTriggerSchema } from './config-applied'

describe('ConfigAppliedTriggerSchema', () => {
  const decode = Schema.decodeSync(ConfigAppliedTriggerSchema)

  test('accepts the bare trigger', () => {
    expect(decode({ type: 'config-applied' }).type).toBe('config-applied')
  })

  test('accepts a name and a history setting', () => {
    const result = decode({ type: 'config-applied', name: 'site-published', history: 'minimal' })
    expect(result.name).toBe('site-published')
    expect(result.history).toBe('minimal')
  })

  test('refuses an unknown key', () => {
    expect(() =>
      Schema.decodeUnknownSync(ConfigAppliedTriggerSchema, { onExcessProperty: 'error' })({
        type: 'config-applied',
        content: 'the whole config',
      })
    ).toThrow()
  })

  test('refuses another type', () => {
    expect(() => Schema.decodeUnknownSync(ConfigAppliedTriggerSchema)({ type: 'cron' })).toThrow()
  })
})
