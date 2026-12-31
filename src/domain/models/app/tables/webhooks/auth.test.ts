/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { WebhookAuthSchema } from './auth'

describe('WebhookAuthSchema', () => {
  const decode = Schema.decodeUnknownSync(WebhookAuthSchema)

  test('accepts HMAC auth', () => {
    const result = decode({
      type: 'hmac',
      secret: '$env.WEBHOOK_SECRET',
    })
    expect(result.type).toBe('hmac')
  })

  test('accepts HMAC auth with algorithm and header', () => {
    const result = decode({
      type: 'hmac',
      secret: 'my-secret',
      algorithm: 'sha256',
      header: 'X-Signature-256',
    })
    expect(result.type).toBe('hmac')
  })

  test('accepts API key auth', () => {
    const result = decode({
      type: 'apiKey',
      key: '$env.API_KEY',
    })
    expect(result.type).toBe('apiKey')
  })

  test('accepts API key auth with custom header', () => {
    const result = decode({
      type: 'apiKey',
      key: 'my-key',
      header: 'X-Custom-Key',
    })
    expect(result.type).toBe('apiKey')
  })

  test('accepts bearer auth', () => {
    const result = decode({
      type: 'bearer',
      token: '$env.BEARER_TOKEN',
    })
    expect(result.type).toBe('bearer')
  })

  test('rejects unknown auth type', () => {
    expect(() => decode({ type: 'oauth', clientId: 'abc' })).toThrow()
  })

  test('rejects HMAC without secret', () => {
    expect(() => decode({ type: 'hmac' })).toThrow()
  })

  test('rejects invalid HMAC algorithm', () => {
    expect(() => decode({ type: 'hmac', secret: 's', algorithm: 'md5' })).toThrow()
  })
})
