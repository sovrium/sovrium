/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { CountryCodeSchema } from './structured-data-vocabulary'

describe('CountryCodeSchema', () => {
  const decode = Schema.decodeUnknownSync(CountryCodeSchema)

  test('should accept valid ISO 3166-1 alpha-2 codes', () => {
    expect(decode('US')).toBe('US')
    expect(decode('FR')).toBe('FR')
    expect(decode('GB')).toBe('GB')
  })

  test('should reject invalid country codes', () => {
    expect(() => decode('us')).toThrow()
    expect(() => decode('USA')).toThrow()
    expect(() => decode('1A')).toThrow()
  })
})
