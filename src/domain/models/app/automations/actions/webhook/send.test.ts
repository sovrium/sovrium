/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { WebhookSendActionSchema } from './send'

describe('WebhookSendActionSchema', () => {
  test('should accept valid webhook send action', () => {
    const input = {
      name: 'notifySlack',
      type: 'webhook',
      operator: 'send',
      props: {
        url: 'https://hooks.slack.com/services/xxx',
        event: 'user_created',
      },
    }
    const result = Schema.decodeUnknownSync(WebhookSendActionSchema)(input)
    expect(result.type).toBe('webhook')
    expect(result.operator).toBe('send')
    expect(result.props.event).toBe('user_created')
  })

  test('should accept with data and secret', () => {
    const input = {
      name: 'sendWebhook',
      type: 'webhook',
      operator: 'send',
      props: {
        url: 'https://example.com/webhook',
        event: 'order_completed',
        data: { orderId: '{{trigger.data.id}}', total: 99.99 },
        secret: '$env.WEBHOOK_SECRET',
      },
    }
    const result = Schema.decodeUnknownSync(WebhookSendActionSchema)(input)
    expect(result.props.data).toEqual({ orderId: '{{trigger.data.id}}', total: 99.99 })
    expect(result.props.secret).toBe('$env.WEBHOOK_SECRET')
  })

  test('should reject missing url', () => {
    const input = {
      name: 'bad',
      type: 'webhook',
      operator: 'send',
      props: { event: 'test' },
    }
    expect(() => Schema.decodeUnknownSync(WebhookSendActionSchema)(input)).toThrow()
  })

  test('should accept pass-through mode with method and body', () => {
    const input = {
      name: 'sendNotification',
      type: 'webhook',
      operator: 'send',
      props: {
        url: 'https://hooks.slack.com/services/xxx',
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: { text: 'Hello from automation' },
      },
    }
    const result = Schema.decodeUnknownSync(WebhookSendActionSchema)(input)
    expect(result.props.method).toBe('POST')
    expect(result.props.body).toEqual({ text: 'Hello from automation' })
    expect(result.props.headers).toEqual({ 'Content-Type': 'application/json' })
  })

  test('should accept connection field for auth injection', () => {
    const input = {
      name: 'authedHook',
      type: 'webhook',
      operator: 'send',
      props: {
        url: 'https://api.example.com/hook',
        method: 'POST',
        body: { ping: true },
        connection: 'my-bearer',
      },
    }
    const result = Schema.decodeUnknownSync(WebhookSendActionSchema)(input)
    expect(result.props.connection).toBe('my-bearer')
  })

  // Empty mode (url-only) must reject — neither envelope nor
  // pass-through signal is present, so the runtime has no payload to dispatch.
  test('should reject url-only config (neither envelope nor pass-through mode)', () => {
    const input = {
      name: 'emptyHook',
      type: 'webhook',
      operator: 'send',
      props: {
        url: 'https://example.com/webhook',
      },
    }
    expect(() => Schema.decodeUnknownSync(WebhookSendActionSchema)(input)).toThrow(
      /webhook\/send requires either an `event`.*or one of `method`\/`body`\/`headers`/
    )
  })

  // Secret-only (HMAC configured but no payload) is also empty-mode
  // and must reject. The HMAC header has nothing to sign without a body.
  test('should reject secret-only config (no envelope or pass-through signal)', () => {
    const input = {
      name: 'hmacOnlyHook',
      type: 'webhook',
      operator: 'send',
      props: {
        url: 'https://example.com/webhook',
        secret: '$env.WEBHOOK_SECRET',
      },
    }
    expect(() => Schema.decodeUnknownSync(WebhookSendActionSchema)(input)).toThrow(
      /webhook\/send requires either an `event`.*or one of `method`\/`body`\/`headers`/
    )
  })

  // Connection-only (auth header configured but no payload) — same
  // rationale as secret-only. The connection's auth header has nothing to
  // attach without a body.
  test('should reject connection-only config (auth without payload)', () => {
    const input = {
      name: 'connOnlyHook',
      type: 'webhook',
      operator: 'send',
      props: {
        url: 'https://example.com/webhook',
        connection: 'my-bearer',
      },
    }
    expect(() => Schema.decodeUnknownSync(WebhookSendActionSchema)(input)).toThrow(
      /webhook\/send requires either an `event`.*or one of `method`\/`body`\/`headers`/
    )
  })

  // Minimal envelope mode (only `event`, no `data`) IS valid — the
  // runtime synthesizes `{event}` as the body. This guards against an over-
  // tightening of the filter that would also require `data`.
  test('should accept event-only config (minimal envelope mode)', () => {
    const input = {
      name: 'eventOnlyHook',
      type: 'webhook',
      operator: 'send',
      props: {
        url: 'https://example.com/webhook',
        event: 'ping',
      },
    }
    const result = Schema.decodeUnknownSync(WebhookSendActionSchema)(input)
    expect(result.props.event).toBe('ping')
    expect(result.props.data).toBeUndefined()
  })

  // Minimal pass-through (only `headers`, no body/method) IS valid —
  // some destinations only need a header-only POST (e.g. webhook health pings).
  test('should accept headers-only config (minimal pass-through mode)', () => {
    const input = {
      name: 'headersOnlyHook',
      type: 'webhook',
      operator: 'send',
      props: {
        url: 'https://example.com/webhook',
        headers: { 'X-Trigger-Source': 'sovrium' },
      },
    }
    const result = Schema.decodeUnknownSync(WebhookSendActionSchema)(input)
    expect(result.props.headers).toEqual({ 'X-Trigger-Source': 'sovrium' })
  })
})
