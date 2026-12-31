/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { seedPasswordRefusals } from './seed-password-policy'

const bounds = { minLength: 8, maxLength: 12 }

describe('seedPasswordRefusals', () => {
  test('accepts passwords within the bounds, both ends included', () => {
    expect(
      seedPasswordRefusals(
        [
          { email: 'a@example.org', password: '12345678' },
          { email: 'b@example.org', password: '123456789012' },
        ],
        bounds
      )
    ).toEqual([])
  })

  test('refuses a password too short or too long, naming each account', () => {
    const refusals = seedPasswordRefusals(
      [
        { email: 'short@example.org', password: 'short' },
        { email: 'ok@example.org', password: 'long-enough' },
        { email: 'long@example.org', password: 'much-too-long-for-it' },
      ],
      bounds
    )
    expect(refusals).toHaveLength(2)
    expect(refusals[0]).toContain('"short@example.org"')
    expect(refusals[1]).toContain('"long@example.org"')
    expect(refusals[0]).toContain('8 to 12 characters')
  })
})
