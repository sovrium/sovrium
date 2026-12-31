/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  isSecretHeaderName,
  redactCredentialHeaders,
  redactHeadersNamed,
  redactSecretHeaders,
  redactTriggerDataHeaders,
  REDACTED_HEADER_VALUE,
} from './http-header-redaction'

describe('isSecretHeaderName', () => {
  test('matches the credential-bearing names case-insensitively', () => {
    for (const name of [
      'Authorization',
      'authorization',
      'Proxy-Authorization',
      'Cookie',
      'X-Hub-Signature-256',
      'X-Webhook-Signature',
      'X-Api-Key',
      'x-apikey',
      'X-Acme-Api-Token',
      'X-Client-Secret',
    ]) {
      expect(isSecretHeaderName(name)).toBe(true)
    }
  })

  test('leaves ordinary headers alone', () => {
    for (const name of ['content-type', 'User-Agent', 'X-Request-Id', 'Accept', 'Host']) {
      expect(isSecretHeaderName(name)).toBe(false)
    }
  })
})

describe('redactSecretHeaders', () => {
  test('replaces the VALUE and keeps the NAME', () => {
    expect(
      redactSecretHeaders({
        Authorization: 'Bearer sk_live_deadbeef',
        'X-Hub-Signature-256': 'sha256=abc',
        'Content-Type': 'application/json',
      })
    ).toEqual({
      Authorization: REDACTED_HEADER_VALUE,
      'X-Hub-Signature-256': REDACTED_HEADER_VALUE,
      'Content-Type': 'application/json',
    })
  })

  test('no secret in the output for any input value', () => {
    const out = JSON.stringify(redactSecretHeaders({ authorization: 'Bearer sk_live_deadbeef' }))
    expect(out).not.toContain('sk_live_deadbeef')
  })

  test('passes non-object input through unchanged', () => {
    expect(redactSecretHeaders(undefined)).toBeUndefined()
    expect(redactSecretHeaders(null)).toBeNull()
    expect(redactSecretHeaders('not-json')).toBe('not-json')
    expect(redactSecretHeaders([1, 2])).toEqual([1, 2])
  })
})

describe('redactTriggerDataHeaders', () => {
  test('rewrites only the headers sub-object', () => {
    expect(
      redactTriggerDataHeaders({
        headers: { authorization: 'Bearer secret-value', 'user-agent': 'curl' },
        body: { orderId: 7 },
        query: { retry: '1' },
      })
    ).toEqual({
      headers: { authorization: REDACTED_HEADER_VALUE, 'user-agent': 'curl' },
      body: { orderId: 7 },
      query: { retry: '1' },
    })
  })

  test('leaves a payload with no headers key untouched', () => {
    const data = { body: { a: 1 } }
    expect(redactTriggerDataHeaders(data)).toBe(data)
  })

  test('passes non-object input through unchanged', () => {
    expect(redactTriggerDataHeaders(undefined)).toBeUndefined()
    expect(redactTriggerDataHeaders('x')).toBe('x')
  })
})

describe('redactHeadersNamed', () => {
  test('redacts every named header whatever its name, and keeps the rest', () => {
    expect(
      redactHeadersNamed(
        {
          'Content-Type': 'application/json',
          'X-Partner-Access': 'pk_live_partner_5521',
          'X-Ledger-Proof': 'sha256=abc',
          'X-Sovrium-Delivery-Id': 'd-1',
        },
        ['x-partner-access', 'X-Ledger-Proof']
      )
    ).toEqual({
      'Content-Type': 'application/json',
      'X-Partner-Access': REDACTED_HEADER_VALUE,
      'X-Ledger-Proof': REDACTED_HEADER_VALUE,
      'X-Sovrium-Delivery-Id': 'd-1',
    })
  })

  test('names nothing, redacts nothing', () => {
    const headers = { Authorization: 'Bearer kept-by-this-rule' }
    expect(redactHeadersNamed(headers, [])).toEqual(headers)
  })
})

describe('redactCredentialHeaders', () => {
  test('hides the standard credential headers, the named ones and every name-rule match', () => {
    expect(
      redactCredentialHeaders(
        {
          cookie: 'session=abc',
          'set-cookie': 'session=abc',
          authorization: 'Bearer tok',
          'proxy-authorization': 'Basic cHJveHk=',
          'x-partner-access': 'pk_live_1',
          'x-acme-api-token': 'tok_2',
          'x-request-source': 'shopfront',
        },
        ['X-Partner-Access']
      )
    ).toEqual({
      cookie: REDACTED_HEADER_VALUE,
      'set-cookie': REDACTED_HEADER_VALUE,
      authorization: REDACTED_HEADER_VALUE,
      'proxy-authorization': REDACTED_HEADER_VALUE,
      'x-partner-access': REDACTED_HEADER_VALUE,
      'x-acme-api-token': REDACTED_HEADER_VALUE,
      'x-request-source': 'shopfront',
    })
  })

  test('keeps every name and the key order', () => {
    const out = redactCredentialHeaders({ b: '1', cookie: 'x', a: '2' }, [])
    expect(Object.keys(out)).toEqual(['b', 'cookie', 'a'])
  })

  test('is idempotent: a second pass over a marker changes nothing', () => {
    const once = redactCredentialHeaders({ 'x-key': 'v', accept: '*/*' }, ['x-key'])
    expect(redactCredentialHeaders(once, ['x-key'])).toEqual(once)
  })
})

describe('redactTriggerDataHeaders with named headers', () => {
  test('hides a header the trigger names, though its name says nothing of a secret', () => {
    expect(
      redactTriggerDataHeaders(
        { body: { a: 1 }, headers: { 'x-partner-access': 'pk_live_1', accept: '*/*' } },
        ['X-Partner-Access']
      )
    ).toEqual({
      body: { a: 1 },
      headers: { 'x-partner-access': REDACTED_HEADER_VALUE, accept: '*/*' },
    })
  })

  test('without names, an unremarkable header is kept', () => {
    expect(redactTriggerDataHeaders({ headers: { 'x-partner-access': 'pk_live_1' } })).toEqual({
      headers: { 'x-partner-access': 'pk_live_1' },
    })
  })

  test('a non-object headers value is left as recorded', () => {
    const data = { headers: 'not-an-object' }
    expect(redactTriggerDataHeaders(data, ['x'])).toBe(data)
  })
})
