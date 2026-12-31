/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  parseTrustedClientIpHeader,
  parseTrustedProxyHops,
  resolveTrustedClientIpHeader,
  resolveTrustedProxyHops,
  TRUSTED_PROXY_HOPS_DEFAULT,
  trustedClientIpHeaderRefusal,
} from './proxy'

describe('parseTrustedProxyHops', () => {
  test('defaults to trusting no proxy when the var is unset', () => {
    // The zero-config binary must not believe a caller-supplied forwarding
    // header, so the absent-value case has to resolve to 0.
    expect(parseTrustedProxyHops({})).toBe(0)
    expect(TRUSTED_PROXY_HOPS_DEFAULT).toBe(0)
  })

  test('decodes the single-proxy case operators behind Caddy/Scalingo need', () => {
    expect(parseTrustedProxyHops({ TRUSTED_PROXY_HOPS: '1' })).toBe(1)
  })

  test('decodes a two-proxy chain (Cloudflare in front of Caddy)', () => {
    expect(parseTrustedProxyHops({ TRUSTED_PROXY_HOPS: '2' })).toBe(2)
  })

  test('accepts an explicit 0', () => {
    expect(parseTrustedProxyHops({ TRUSTED_PROXY_HOPS: '0' })).toBe(0)
  })

  test('rejects a negative hop count', () => {
    expect(() => parseTrustedProxyHops({ TRUSTED_PROXY_HOPS: '-1' })).toThrow()
  })

  test('rejects a non-integer hop count', () => {
    expect(() => parseTrustedProxyHops({ TRUSTED_PROXY_HOPS: '1.5' })).toThrow()
  })

  test('rejects a non-numeric value', () => {
    // Loudly rejecting a typo matters: silently reading it as 0 on a genuinely
    // proxied deployment collapses every client into one rate-limit bucket.
    expect(() => parseTrustedProxyHops({ TRUSTED_PROXY_HOPS: 'true' })).toThrow()
  })

  test('rejects an implausibly deep chain', () => {
    expect(() => parseTrustedProxyHops({ TRUSTED_PROXY_HOPS: '99' })).toThrow()
  })
})

/** A looser reading: any whole number of one or more. */
const looserReading = (raw: string): boolean => {
  const hops = Number(raw)
  return Number.isInteger(hops) && hops >= 1
}

describe('resolveTrustedProxyHops', () => {
  test('returns the declared hop count when it is valid', () => {
    expect(resolveTrustedProxyHops({ TRUSTED_PROXY_HOPS: '1' })).toBe(1)
    expect(resolveTrustedProxyHops({ TRUSTED_PROXY_HOPS: '10' })).toBe(10)
  })

  test('an unset variable is no proxy', () => {
    expect(resolveTrustedProxyHops({})).toBe(TRUSTED_PROXY_HOPS_DEFAULT)
  })

  test.each(['abc', '-1', '1.5', 'Infinity', 'true'])(
    'an invalid value %p degrades to no proxy instead of throwing',
    (value) => {
      expect(resolveTrustedProxyHops({ TRUSTED_PROXY_HOPS: value })).toBe(0)
    }
  )

  test('a chain deeper than 10 is invalid, so it trusts NO forwarding header', () => {
    // One parser decides for the printed-origin resolver and for the
    // client-address resolver, and a value it finds invalid trusts nothing.
    expect(looserReading('11')).toBe(true)
    expect(resolveTrustedProxyHops({ TRUSTED_PROXY_HOPS: '11' })).toBe(0)
    expect(resolveTrustedProxyHops({ TRUSTED_PROXY_HOPS: '99' })).toBe(0)
  })
})

/** An environment declaring one proxy and naming `value`. */
const behindProxy = (value: string) => ({
  TRUSTED_PROXY_HOPS: '1',
  TRUSTED_CLIENT_IP_HEADER: value,
})

describe('TRUSTED_CLIENT_IP_HEADER', () => {
  test.each([
    'CF-Connecting-IP',
    'X-Real-IP',
    'Fly-Client-IP',
    'True-Client-IP',
    'x',
    'a'.repeat(64),
  ])('accepts the header name %s behind a declared proxy, as written', (value) => {
    expect(trustedClientIpHeaderRefusal(behindProxy(value))).toBeUndefined()
    expect(parseTrustedClientIpHeader(behindProxy(value))).toBe(value)
    expect(resolveTrustedClientIpHeader(behindProxy(value))).toBe(value)
  })

  test('trims the value', () => {
    expect(parseTrustedClientIpHeader(behindProxy('  X-Real-IP  '))).toBe('X-Real-IP')
  })

  test.each([undefined, '', '   '])(
    'unset or blank (%p) is no header, whatever the hops',
    (value) => {
      const env = { TRUSTED_CLIENT_IP_HEADER: value }
      expect(trustedClientIpHeaderRefusal(env)).toBeUndefined()
      expect(parseTrustedClientIpHeader(env)).toBeUndefined()
      expect(resolveTrustedClientIpHeader(env)).toBeUndefined()
    }
  )

  test.each(['X Real IP', 'X-Real-IP, CF-Connecting-IP', 'X-Real-IP:', 'a'.repeat(65), 'Héader'])(
    'refuses %p: not one header name',
    (value) => {
      expect(() => parseTrustedClientIpHeader(behindProxy(value))).toThrow(
        `TRUSTED_CLIENT_IP_HEADER must name one HTTP header, such as CF-Connecting-IP or X-Real-IP; "${value}" is not one.`
      )
      expect(resolveTrustedClientIpHeader(behindProxy(value))).toBeUndefined()
    }
  )

  test.each([
    'X-Forwarded-For',
    'x-forwarded-for',
    'Forwarded',
    'X-Sovrium-Client-Address',
    'x-sovrium-anything',
  ])("refuses %p: read otherwise, or the engine's own", (value) => {
    expect(() => parseTrustedClientIpHeader(behindProxy(value))).toThrow(
      `TRUSTED_CLIENT_IP_HEADER cannot be "${value}": X-Forwarded-For is read through TRUSTED_PROXY_HOPS, Forwarded is not read, and X-Sovrium- headers are the engine's own. Name the header your proxy writes the client's address into.`
    )
  })

  test.each([{}, { TRUSTED_PROXY_HOPS: '0' }, { TRUSTED_PROXY_HOPS: '' }])(
    'refuses a header named with no proxy declared (%p)',
    (hops) => {
      expect(() =>
        parseTrustedClientIpHeader({ ...hops, TRUSTED_CLIENT_IP_HEADER: 'CF-Connecting-IP' })
      ).toThrow(
        'TRUSTED_CLIENT_IP_HEADER is set but TRUSTED_PROXY_HOPS is not: the header is believed only behind a declared proxy. Set TRUSTED_PROXY_HOPS to the number of proxies in front of the app, or unset TRUSTED_CLIENT_IP_HEADER.'
      )
    }
  )

  test('both set is the normal setup, not a refusal', () => {
    expect(
      trustedClientIpHeaderRefusal({
        TRUSTED_PROXY_HOPS: '2',
        TRUSTED_CLIENT_IP_HEADER: 'CF-Connecting-IP',
      })
    ).toBeUndefined()
  })
})
