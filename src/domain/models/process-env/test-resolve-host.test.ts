/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { hintedAddresses, parseTestResolveHints } from './test-resolve-host'

describe('parseTestResolveHints', () => {
  test('unset or blank lists nothing', () => {
    expect(parseTestResolveHints(undefined).size).toBe(0)
    expect(parseTestResolveHints('').size).toBe(0)
    expect(parseTestResolveHints(' , ').size).toBe(0)
  })

  test('reads name=address entries, comma-separated, with surrounding spaces', () => {
    const hints = parseTestResolveHints(' billing-sidecar.test=127.0.0.1 , cdn.test = 10.0.0.5 ')
    expect(hintedAddresses(hints, 'billing-sidecar.test')).toEqual(['127.0.0.1'])
    expect(hintedAddresses(hints, 'cdn.test')).toEqual(['10.0.0.5'])
  })

  test('a name listed twice resolves to both addresses, in order', () => {
    const hints = parseTestResolveHints('api.test=93.184.215.14,api.test=10.0.0.5')
    expect(hintedAddresses(hints, 'api.test')).toEqual(['93.184.215.14', '10.0.0.5'])
  })

  test('names compare case-insensitively and ignore a trailing dot, on both sides', () => {
    const hints = parseTestResolveHints('Billing-Sidecar.TEST.=127.0.0.1')
    expect(hintedAddresses(hints, 'billing-sidecar.test')).toEqual(['127.0.0.1'])
    expect(hintedAddresses(hints, 'BILLING-SIDECAR.test.')).toEqual(['127.0.0.1'])
  })

  test('accepts IPv6 literals, bracketed or not', () => {
    const hints = parseTestResolveHints('v6.test=::1,v6b.test=[FD00::5]')
    expect(hintedAddresses(hints, 'v6.test')).toEqual(['::1'])
    expect(hintedAddresses(hints, 'v6b.test')).toEqual(['fd00::5'])
  })

  test('ignores malformed entries and keeps the well-formed ones', () => {
    const hints = parseTestResolveHints(
      [
        'no-equals.test',
        '=127.0.0.1',
        'named.test=other.test',
        'octet.test=256.0.0.1',
        'short.test=127.1',
        'empty.test=',
        'bad name.test=127.0.0.1',
        'ok.test=127.0.0.1',
      ].join(',')
    )
    expect([...hints.keys()]).toEqual(['ok.test'])
  })

  test('a name not listed has no hint', () => {
    expect(hintedAddresses(parseTestResolveHints('a.test=127.0.0.1'), 'b.test')).toBeUndefined()
  })
})
