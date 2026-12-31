/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { TriggerNameSchema } from './trigger-name'

const decode = Schema.decodeUnknownSync(TriggerNameSchema)

describe('TriggerNameSchema', () => {
  test('accepts kebab-case names', () => {
    expect(decode('nightly')).toBe('nightly')
    expect(decode('warehouse-hook-2')).toBe('warehouse-hook-2')
  })

  test('refuses a name that is not kebab-case, saying what a name is', () => {
    expect(() => decode('Nightly Sync')).toThrow(/A trigger name is kebab-case/)
    expect(() => decode('2-nightly')).toThrow(/A trigger name is kebab-case/)
  })

  test('refuses a name longer than 50 characters', () => {
    expect(decode('a'.repeat(50))).toBe('a'.repeat(50))
    expect(() => decode('a'.repeat(51))).toThrow(/at most 50 characters/)
  })
})
