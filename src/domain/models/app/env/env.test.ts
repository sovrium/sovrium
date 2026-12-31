/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { EnvVarSchema, EnvVarsSchema } from '.'

const decodeVar = Schema.decodeUnknownSync(EnvVarSchema)
const decodeVars = Schema.decodeUnknownSync(EnvVarsSchema)

describe('EnvVarSchema', () => {
  test('should accept a minimal declaration carrying only a key', () => {
    const result = decodeVar({ key: 'API_KEY' })
    expect(result.key).toBe('API_KEY')
  })

  test('should accept every optional field together', () => {
    const result = decodeVar({
      key: 'STRIPE_KEY',
      description: 'Stripe secret key',
      required: true,
      default: 'sk_test_fallback',
      secret: true,
    })
    expect(result.default).toBe('sk_test_fallback')
    expect(result.secret).toBe(true)
  })

  test.each([['lowercase'], ['1_LEADING_DIGIT'], ['HAS-HYPHEN'], ['HAS SPACE'], ['']])(
    'should reject key %p (not uppercase snake_case)',
    (key) => {
      expect(() => decodeVar({ key })).toThrow()
    }
  )

  test('should accept a key containing digits after the first character', () => {
    expect(decodeVar({ key: 'S3_BUCKET' }).key).toBe('S3_BUCKET')
  })
})

describe('EnvVarSchema `secret` marker', () => {
  /**
   * The load-bearing property: a declaration that says nothing about `secret`
   * reads as secret. Decoding preserving `undefined` (rather than materialising
   * `false`) is what lets the consumer apply the `?? true` default; a decoder
   * that filled in `false` would silently invert the polarity.
   */
  test('should leave `secret` undefined when omitted, never defaulting it to false', () => {
    const result = decodeVar({ key: 'PORT', default: '3000' })
    expect(result.secret).toBeUndefined()
    expect(result.secret ?? true).toBe(true)
  })

  test('should accept an explicit `secret: false` opting a harmless default into visibility', () => {
    const result = decodeVar({ key: 'PORT', default: '3000', secret: false })
    expect(result.secret).toBe(false)
  })

  test('should reject a non-boolean `secret`', () => {
    expect(() => decodeVar({ key: 'PORT', secret: 'false' })).toThrow()
  })

  test('should accept `secret: false` with no `default` (a no-op, not an error)', () => {
    expect(decodeVar({ key: 'REGION', secret: false }).secret).toBe(false)
  })
})

describe('EnvVarsSchema', () => {
  test('should refuse a key the platform sign-in reserves', () => {
    expect(() => decodeVars([{ key: 'SOVRIUM_PLATFORM_SSO_CLIENT_SECRET' }])).toThrow(
      /'SOVRIUM_PLATFORM_SSO_CLIENT_SECRET' is reserved/
    )
    expect(decodeVars([{ key: 'SOVRIUM_PLATFORM_SSOX' }])).toHaveLength(1)
    expect(decodeVars([{ key: 'PLATFORM_SSO_CLIENT_SECRET' }])).toHaveLength(1)
  })

  test('should accept an empty list', () => {
    expect(decodeVars([])).toHaveLength(0)
  })

  test('should accept distinct keys', () => {
    expect(decodeVars([{ key: 'A_KEY' }, { key: 'B_KEY' }])).toHaveLength(2)
  })

  test('should reject duplicate keys', () => {
    expect(() => decodeVars([{ key: 'A_KEY' }, { key: 'A_KEY' }])).toThrow()
  })

  test('should reject duplicates even when the sibling fields differ', () => {
    expect(() =>
      decodeVars([
        { key: 'A_KEY', secret: false },
        { key: 'A_KEY', secret: true, default: 'x' },
      ])
    ).toThrow()
  })
})

describe('EnvVarSchema fromStore', () => {
  test('accepts a path and a key', () => {
    const result = Schema.decodeSync(EnvVarSchema)({
      key: 'STRIPE_KEY',
      fromStore: 'billing/stripe#apiKey',
    })
    expect(result.fromStore).toBe('billing/stripe#apiKey')
  })

  test('refuses a reference without a key or with spaces', () => {
    expect(() =>
      Schema.decodeSync(EnvVarSchema)({ key: 'STRIPE_KEY', fromStore: 'billing/stripe' })
    ).toThrow()
    expect(() =>
      Schema.decodeSync(EnvVarSchema)({ key: 'STRIPE_KEY', fromStore: 'billing stripe#k' })
    ).toThrow()
  })
})
