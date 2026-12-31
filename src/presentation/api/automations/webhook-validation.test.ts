/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateAgainstSchema } from './webhook-validation'

const EMAIL_SCHEMA = {
  type: 'object',
  properties: { email: { type: 'string', format: 'email' } },
  required: ['email'],
} as const

describe('validateAgainstSchema, format: email', () => {
  test('accepts a real address', () => {
    expect(validateAgainstSchema({ email: 'ada.lovelace@example.org' }, EMAIL_SCHEMA)).toEqual([])
  })

  test('refuses a value that is not an address', () => {
    expect(validateAgainstSchema({ email: 'ada' }, EMAIL_SCHEMA)).toEqual([
      'email: must be a valid email',
    ])
    expect(validateAgainstSchema({ email: 'ada@localhost' }, EMAIL_SCHEMA)).toEqual([
      'email: must be a valid email',
    ])
  })

  test('refuses an address-shaped value longer than 254 characters', () => {
    expect(
      validateAgainstSchema({ email: `${'a'.repeat(250)}@example.org` }, EMAIL_SCHEMA)
    ).toEqual(['email: must be a valid email'])
  })

  test('refuses a 1 MiB value within the one-second separation budget', () => {
    const value = { email: `a@${'.'.repeat(1 << 20)}@` }
    const fastest = Math.min(
      ...[0, 1, 2].map(() => {
        const started = performance.now()
        validateAgainstSchema(value, EMAIL_SCHEMA)
        return performance.now() - started
      })
    )
    expect(validateAgainstSchema(value, EMAIL_SCHEMA)).toEqual(['email: must be a valid email'])
    expect(fastest).toBeLessThan(1000)
  })
})
