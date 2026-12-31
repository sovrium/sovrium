/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { WebhookAuthSchema } from './auth'
import { WebhookPayloadSchema } from './payload'
import { WebhookRetrySchema } from './retry'
import { WebhookSchema } from './webhook'

describe('WebhookAuthSchema', () => {
  const decode = Schema.decodeUnknownSync(WebhookAuthSchema)

  test('accepts HMAC auth', () => {
    const result = decode({ type: 'hmac', secret: '$env.WEBHOOK_SECRET' })
    expect(result.type).toBe('hmac')
  })

  test('accepts HMAC with algorithm and header', () => {
    const result = decode({
      type: 'hmac',
      secret: '$env.SECRET',
      algorithm: 'sha256',
      header: 'X-Signature-256',
    })
    if (result.type === 'hmac') {
      expect(result.algorithm).toBe('sha256')
      expect(result.header).toBe('X-Signature-256')
    }
  })

  test('accepts apiKey auth', () => {
    const result = decode({ type: 'apiKey', key: '$env.API_KEY', header: 'X-API-Key' })
    expect(result.type).toBe('apiKey')
  })

  test('accepts bearer auth', () => {
    const result = decode({ type: 'bearer', token: '$env.BEARER_TOKEN' })
    expect(result.type).toBe('bearer')
  })

  test('rejects HMAC without secret', () => {
    expect(() => decode({ type: 'hmac' })).toThrow()
  })

  test('rejects apiKey without key', () => {
    expect(() => decode({ type: 'apiKey' })).toThrow()
  })

  test('rejects bearer without token', () => {
    expect(() => decode({ type: 'bearer' })).toThrow()
  })

  test('rejects unknown auth type', () => {
    expect(() => decode({ type: 'oauth', clientId: 'x' })).toThrow()
  })
})

describe('WebhookRetrySchema', () => {
  const decode = Schema.decodeUnknownSync(WebhookRetrySchema)

  test('accepts valid retry config', () => {
    const result = decode({ maxAttempts: 5 })
    expect(result.maxAttempts).toBe(5)
  })

  test('accepts maxAttempts of 0 (no retries)', () => {
    const result = decode({ maxAttempts: 0 })
    expect(result.maxAttempts).toBe(0)
  })

  test('rejects negative maxAttempts', () => {
    expect(() => decode({ maxAttempts: -1 })).toThrow()
  })

  test('rejects non-integer maxAttempts', () => {
    expect(() => decode({ maxAttempts: 2.5 })).toThrow()
  })
})

describe('WebhookPayloadSchema', () => {
  const decode = Schema.decodeUnknownSync(WebhookPayloadSchema)

  test('accepts includeFields', () => {
    const result = decode({ includeFields: ['customer', 'status'] })
    expect(result.includeFields).toEqual(['customer', 'status'])
  })

  test('accepts excludeFields', () => {
    const result = decode({ excludeFields: ['internal-notes'] })
    expect(result.excludeFields).toEqual(['internal-notes'])
  })

  test('accepts includePreviousValues and includeMetadata', () => {
    const result = decode({ includePreviousValues: true, includeMetadata: true })
    expect(result.includePreviousValues).toBe(true)
    expect(result.includeMetadata).toBe(true)
  })

  test('rejects both includeFields and excludeFields', () => {
    expect(() => decode({ includeFields: ['a'], excludeFields: ['b'] })).toThrow()
  })

  test('accepts empty config (all defaults)', () => {
    const result = decode({})
    expect(result.includeFields).toBeUndefined()
    expect(result.excludeFields).toBeUndefined()
  })
})

describe('WebhookSchema', () => {
  const decode = Schema.decodeUnknownSync(WebhookSchema)

  test('accepts minimal webhook', () => {
    const result = decode({
      name: 'notify-fulfillment',
      url: 'https://example.com/hooks',
      events: ['create'],
    })
    expect(result.name).toBe('notify-fulfillment')
    expect(result.events).toEqual(['create'])
    expect(result.enabled).toBeUndefined()
  })

  test('accepts full webhook config', () => {
    const result = decode({
      name: 'full-webhook',
      url: 'https://partner.example.com/hooks',
      events: ['create', 'update', 'delete'],
      enabled: true,
      auth: { type: 'hmac', secret: '$env.SECRET', algorithm: 'sha256' },
      retry: { maxAttempts: 5, backoff: 'exponential', initialDelay: 1000, maxDelay: 300_000 },
      payload: { includeFields: ['customer', 'status'], includePreviousValues: true },
    })
    expect(result.events).toEqual(['create', 'update', 'delete'])
    expect(result.auth?.type).toBe('hmac')
    expect(result.retry?.maxAttempts).toBe(5)
  })

  test('accepts disabled webhook', () => {
    const result = decode({
      name: 'paused',
      url: 'https://example.com/hooks',
      events: ['delete'],
      enabled: false,
    })
    expect(result.enabled).toBe(false)
  })

  test('accepts the restore event beside the three write events', () => {
    const result = decode({
      name: 'crm-mirror',
      url: 'https://crm.example.com/hooks/leads',
      events: ['create', 'update', 'delete', 'restore'],
    })
    expect(result.events).toEqual(['create', 'update', 'delete', 'restore'])
  })

  test('rejects empty events array', () => {
    expect(() => decode({ name: 'bad', url: 'https://example.com', events: [] })).toThrow()
  })

  test('rejects invalid event type', () => {
    expect(() => decode({ name: 'bad', url: 'https://example.com', events: ['modify'] })).toThrow()
  })

  test('rejects empty name', () => {
    expect(() => decode({ name: '', url: 'https://example.com', events: ['create'] })).toThrow()
  })

  test('rejects missing url', () => {
    expect(() => decode({ name: 'test', events: ['create'] })).toThrow()
  })
})
