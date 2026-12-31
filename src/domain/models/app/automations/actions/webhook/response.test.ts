/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { WebhookResponseActionSchema } from './response'

describe('WebhookResponseActionSchema', () => {
  test('should accept minimal webhook response action', () => {
    const input = {
      name: 'respond',
      type: 'webhook',
      operator: 'response',
      props: {},
    }
    const result = Schema.decodeUnknownSync(WebhookResponseActionSchema)(input)
    expect(result.type).toBe('webhook')
    expect(result.operator).toBe('response')
  })

  test('should accept with all optional fields', () => {
    const input = {
      name: 'customResponse',
      type: 'webhook',
      operator: 'response',
      props: {
        status: 201,
        body: { message: 'Created', id: '{{createRecord.id}}' },
        headers: { 'X-Request-Id': '{{trigger.requestId}}' },
      },
    }
    const result = Schema.decodeUnknownSync(WebhookResponseActionSchema)(input)
    expect(result.props.status).toBe(201)
    expect(result.props.headers).toEqual({ 'X-Request-Id': '{{trigger.requestId}}' })
  })

  test('should accept string body', () => {
    const input = {
      name: 'textResponse',
      type: 'webhook',
      operator: 'response',
      props: { body: 'OK' },
    }
    const result = Schema.decodeUnknownSync(WebhookResponseActionSchema)(input)
    expect(result.props.body).toBe('OK')
  })

  test('should reject status below 100', () => {
    const input = {
      name: 'bad',
      type: 'webhook',
      operator: 'response',
      props: { status: 50 },
    }
    expect(() => Schema.decodeUnknownSync(WebhookResponseActionSchema)(input)).toThrow()
  })

  test('should reject status above 599', () => {
    const input = {
      name: 'bad',
      type: 'webhook',
      operator: 'response',
      props: { status: 600 },
    }
    expect(() => Schema.decodeUnknownSync(WebhookResponseActionSchema)(input)).toThrow()
  })
})
