/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { EGRESS_PROXY_VAR, parseEgressProxy, redactProxyValue } from './egress-proxy'

const refusalOf = (raw: string): string => {
  const reading = parseEgressProxy(raw)
  if (reading.ok) throw new Error(`"${raw}" was accepted`)
  return reading.refusal
}

describe('SOVRIUM_EGRESS_PROXY', () => {
  test('declares no proxy when unset or blank', () => {
    expect(parseEgressProxy(undefined)).toEqual({ ok: true, proxy: undefined })
    expect(parseEgressProxy('  ')).toEqual({ ok: true, proxy: undefined })
  })

  test('reads an http or https proxy with a port and credentials', () => {
    for (const value of [
      'http://proxy.internal:3128',
      'https://egress.example.net',
      'http://egress:s3cr3t@10.0.0.5:3128/',
    ]) {
      const reading = parseEgressProxy(value)
      expect(reading.ok, value).toBe(true)
    }
    const reading = parseEgressProxy('http://egress:s3cr3t@10.0.0.5:3128')
    if (!reading.ok || reading.proxy === undefined) throw new Error('refused')
    expect(reading.proxy.hostname).toBe('10.0.0.5')
    expect(reading.proxy.port).toBe('3128')
    expect(reading.proxy.username).toBe('egress')
  })

  test('refuses another scheme, no scheme, a path, a query or a fragment, naming the variable', () => {
    for (const [value, why] of [
      ['socks5://proxy.internal:1080', 'only http and https proxies'],
      ['proxy.internal:3128', 'no scheme'],
      ['http://proxy.internal:3128/egress', 'a path'],
      ['http://proxy.internal:3128?via=eu', 'a query or a fragment'],
      ['http://proxy.internal:3128#eu', 'a query or a fragment'],
      ['http://:3128', 'not a URL'],
    ] as const) {
      const refusal = refusalOf(value)
      expect(refusal, value).toContain(EGRESS_PROXY_VAR)
      expect(refusal, value).toContain(why)
    }
  })

  test('never prints the password of a refused value', () => {
    const refusal = refusalOf('ftp://egress:s3cr3t-pass@proxy.internal:21')
    expect(refusal).not.toContain('s3cr3t-pass')
    expect(refusal).toContain('ftp://egress:***@proxy.internal:21')
  })

  test('redacts only the password', () => {
    expect(redactProxyValue('http://egress:pw@proxy:3128')).toBe('http://egress:***@proxy:3128')
    expect(redactProxyValue('http://proxy:3128')).toBe('http://proxy:3128')
  })
})
