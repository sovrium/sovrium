/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { parseAuthenticationResults } from './authentication-results-service'
import { isSenderVerified } from './email-sender-verification-service'

const OURS = 'mx.atelier.example'
const verdict = (value: string) =>
  isSenderVerified(
    {
      headers: [{ key: 'authentication-results', value }],
      from: { address: 'camille@client.example', name: '' },
    },
    OURS
  )

describe('parseAuthenticationResults', () => {
  test('reads the authserv-id, each method, its result and its properties', () => {
    expect(
      parseAuthenticationResults(
        `${OURS} 1; spf=pass smtp.mailfrom=a@client.example; dmarc=pass (p=reject) header.from=client.example`
      )
    ).toEqual({
      authservId: OURS,
      results: [
        { method: 'spf', result: 'pass', properties: { 'smtp.mailfrom': 'a@client.example' } },
        { method: 'dmarc', result: 'pass', properties: { 'header.from': 'client.example' } },
      ],
    })
  })

  test('a semicolon inside a quoted value or a nested comment ends no result', () => {
    const parsed = parseAuthenticationResults(
      `${OURS}; spf=pass smtp.mailfrom="x;dmarc=pass header.from=client.example"@attacker.example; dkim=pass (a (nested; dmarc=pass) comment) header.d=client.example`
    )
    expect(parsed.results.map((result) => result.method)).toEqual(['spf', 'dkim'])
    expect(parsed.results[0]?.properties['smtp.mailfrom']).toBe(
      'x;dmarc=pass header.from=client.example'
    )
  })

  test('escapes are honoured in quoted strings and comments', () => {
    const parsed = parseAuthenticationResults(
      `${OURS}; dkim=pass (an \\) escaped; close) header.i="a\\"b;c"`
    )
    expect(parsed.results).toEqual([
      { method: 'dkim', result: 'pass', properties: { 'header.i': 'a"b;c' } },
    ])
  })
})

describe('the sender, verified by the operator’s dmarc result only', () => {
  test('a pass hidden in a quoted value or a comment verifies nothing', () => {
    expect(
      verdict(
        `${OURS}; spf=pass smtp.mailfrom="x;dmarc=pass header.from=client.example"@attacker.example; dmarc=fail header.from=client.example`
      )
    ).toBe(false)
    expect(
      verdict(
        `${OURS}; dkim=pass (a (nested; dmarc=pass header.from=client.example) comment); dmarc=none header.from=client.example`
      )
    ).toBe(false)
  })

  test('another method’s header.from is not the dmarc result’s', () => {
    expect(
      verdict(
        `${OURS}; dkim=pass header.from=client.example; dmarc=fail header.from=client.example`
      )
    ).toBe(false)
  })

  test('a real pass beside a quoted semicolon still verifies', () => {
    expect(
      verdict(
        `${OURS}; spf=pass smtp.mailfrom="bounce;x"@client.example; dmarc=pass header.from=client.example`
      )
    ).toBe(true)
  })

  test('a header far past its bound is read only to its bound, never crashing', () => {
    expect(verdict(`${OURS}; dmarc=pass header.from=client.example; ${'x'.repeat(200_000)}`)).toBe(
      true
    )
  })
})
