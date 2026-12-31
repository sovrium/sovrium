/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AllowOriginsSchema, allowOriginsNavigateConflict } from './action-allow-origins'

const decode = Schema.decodeUnknownSync(AllowOriginsSchema)

describe('AllowOriginsSchema', () => {
  test('accepts exact https origins, with or without a port', () => {
    expect(decode(['https://checkout.stripe.com', 'https://pay.example.com:8443'])).toEqual([
      'https://checkout.stripe.com',
      'https://pay.example.com:8443',
    ])
  })

  test('accepts http://localhost, with or without a port', () => {
    expect(decode(['http://localhost', 'http://localhost:4242'])).toHaveLength(2)
  })

  test('refuses a path, a wildcard, a trailing slash, another http origin or an empty list', () => {
    expect(() => decode(['https://checkout.stripe.com/pay'])).toThrow(/no path/)
    expect(() => decode(['https://*.stripe.com'])).toThrow()
    expect(() => decode(['https://checkout.stripe.com/'])).toThrow()
    expect(() => decode(['http://checkout.stripe.com'])).toThrow()
    expect(() => decode(['javascript:alert(1)'])).toThrow()
    expect(() => decode([])).toThrow()
  })
})

describe('allowOriginsNavigateConflict', () => {
  test('reads the list beside a lone $response reference', () => {
    expect(
      allowOriginsNavigateConflict({
        allowOrigins: ['https://checkout.stripe.com'],
        navigate: '$response.output.url',
      })
    ).toBe(true)
  })

  test('refuses the list beside a literal or composed navigate, or none', () => {
    const allowOrigins = ['https://checkout.stripe.com']
    expect(allowOriginsNavigateConflict({ allowOrigins, navigate: '/thanks' })).toMatch(
      /lone \$response/
    )
    expect(
      allowOriginsNavigateConflict({ allowOrigins, navigate: '/orders/$response.id' })
    ).toMatch(/lone \$response/)
    expect(allowOriginsNavigateConflict({ allowOrigins })).toMatch(/lone \$response/)
  })

  test('says nothing when no list is declared', () => {
    expect(allowOriginsNavigateConflict({ navigate: '/thanks' })).toBe(true)
  })
})
