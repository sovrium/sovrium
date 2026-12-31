/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { declaredEgressProxy, isEgressHostAllowed, validateEgressEnv } from './egress-posture'

const url = (href: string): URL => new URL(href)

describe('isEgressHostAllowed', () => {
  test('allows every host while the list is unset', () => {
    expect(isEgressHostAllowed(url('https://anything.example/'), {})).toBe(true)
  })

  test('allows the listed hosts and subdomains only', () => {
    const source = { SOVRIUM_EGRESS_ALLOW_HOSTS: 'api.stripe.com,*.partner.example' }
    expect(isEgressHostAllowed(url('https://API.Stripe.com:8443/x'), source)).toBe(true)
    expect(isEgressHostAllowed(url('https://eu.api.partner.example/'), source)).toBe(true)
    expect(isEgressHostAllowed(url('https://partner.example/'), source)).toBe(false)
    expect(isEgressHostAllowed(url('https://evilpartner.example/'), source)).toBe(false)
    expect(isEgressHostAllowed(url('https://other.example/'), source)).toBe(false)
  })

  test('allows nothing when the list cannot be read', () => {
    expect(
      isEgressHostAllowed(url('https://api.stripe.com/'), { SOVRIUM_EGRESS_ALLOW_HOSTS: '*' })
    ).toBe(false)
  })
})

describe('validateEgressEnv', () => {
  test('names the variable and the entry of a list wider than one host', () => {
    expect(validateEgressEnv({ SOVRIUM_EGRESS_ALLOW_HOSTS: 'a.example,*.com' })).toContain(
      '"*.com"'
    )
  })

  test('hides the password of a proxy it refuses', () => {
    const refusal = validateEgressEnv({ SOVRIUM_EGRESS_PROXY: 'ftp://u:s3cret@p.internal:21' })
    expect(refusal).toContain('SOVRIUM_EGRESS_PROXY')
    expect(refusal).not.toContain('s3cret')
  })

  test('accepts both unset, and usable values', () => {
    expect(validateEgressEnv({})).toBeUndefined()
    expect(
      validateEgressEnv({
        SOVRIUM_EGRESS_ALLOW_HOSTS: 'api.stripe.com',
        SOVRIUM_EGRESS_PROXY: 'http://u:p@127.0.0.1:3128',
      })
    ).toBeUndefined()
  })
})

describe('declaredEgressProxy', () => {
  test('reads the proxy, or none', () => {
    expect(declaredEgressProxy({})).toBeUndefined()
    expect(declaredEgressProxy({ SOVRIUM_EGRESS_PROXY: 'http://p.internal:3128' })?.host).toBe(
      'p.internal:3128'
    )
  })
})
