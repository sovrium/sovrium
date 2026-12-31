/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isCredentialName, quoteOriginal, REDACTED } from './credential-redaction-service'

describe('isCredentialName', () => {
  test('names every header and parameter that carries a credential', () => {
    const names = [
      'Authorization',
      'proxy-authorization',
      'Cookie',
      'X-API-Key',
      'api-key',
      'apikey',
      'api_key',
      'X-N8N-API-KEY',
      'X-Auth-Token',
      'Private-Token',
      'X-Shopify-Access-Token',
      'access_token',
      'client_secret',
      'authPass',
      'password',
      'X-Webhook-Signature',
    ]
    expect(names.filter((name) => !isCredentialName(name))).toEqual([])
  })

  test('leaves ordinary names alone', () => {
    const names = ['Content-Type', 'Accept', 'author', 'email', 'url', 'User-Agent', 'X-Request-Id']
    expect(names.filter(isCredentialName)).toEqual([])
  })
})

describe('quoteOriginal', () => {
  test('quotes an expression as the source wrote it, not as its tokens', () => {
    const quoted = quoteOriginal({
      app: 'google-sheets',
      inputs: {
        value: {
          kind: 'expression',
          source: '{{1.email}}',
          tokens: [{ kind: 'reference', path: ['1', 'email'] }],
        },
      },
    })
    expect(quoted).toContain('"value": "{{1.email}}"')
    expect(quoted).not.toContain('tokens')
  })

  test('replaces a credential found by its key, its header name or its scheme', () => {
    const quoted = quoteOriginal({
      mapper: {
        authUser: 'ops',
        authPass: 'hunter2',
        headers: [
          { name: 'Authorization', value: 'Bearer sk_live_123' },
          { name: 'Accept', value: 'application/json' },
        ],
        qs: [{ name: 'api_key', value: { kind: 'expression', source: 'k-999', tokens: [] } }],
        note: 'Basic b3BzOmh1bnRlcjI=',
      },
    })
    expect(quoted).not.toContain('hunter2')
    expect(quoted).not.toContain('sk_live_123')
    expect(quoted).not.toContain('k-999')
    expect(quoted).not.toContain('b3BzOmh1bnRlcjI=')
    expect(quoted).toContain('"authUser": "ops"')
    expect(quoted).toContain('"value": "application/json"')
    expect(quoted).toContain(REDACTED)
  })

  test('keeps only the host of a URL that is itself a credential', () => {
    const quoted = quoteOriginal({ url: 'https://hooks.zapier.com/hooks/catch/123/abcdef/' })
    expect(quoted).toContain(`"url": "https://hooks.zapier.com/${REDACTED}"`)
    expect(quoted).not.toContain('abcdef')
    expect(quoteOriginal({ url: 'https://api.example.com/v1/items' })).toContain(
      'https://api.example.com/v1/items'
    )
  })
})
