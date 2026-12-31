/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  webhookEventSchema,
  webhookDeliveryStatusSchema,
  webhookDeliverySchema,
  listDeliveriesQuerySchema,
  listDeliveriesResponseSchema,
  retryDeliveryResponseSchema,
  testWebhookResponseSchema,
  listWebhooksResponseSchema,
  webhookOutboxSweepResponseSchema,
} from './webhooks'

describe('webhookEventSchema', () => {
  test('accepts valid event types', () => {
    expect(decodeOrThrow(webhookEventSchema)('record.create')).toBe('record.create')
    expect(decodeOrThrow(webhookEventSchema)('webhook.test')).toBe('webhook.test')
  })

  test('rejects invalid event type', () => {
    expect(() => decodeOrThrow(webhookEventSchema)('invalid')).toThrow()
  })
})

describe('webhookDeliveryStatusSchema', () => {
  test('accepts valid statuses', () => {
    expect(decodeOrThrow(webhookDeliveryStatusSchema)('success')).toBe('success')
    expect(decodeOrThrow(webhookDeliveryStatusSchema)('failed')).toBe('failed')
    expect(() => decodeOrThrow(webhookDeliveryStatusSchema)('retrying')).toThrow()
  })
})

/** The route's literal body must leave the decode byte for byte. */
const expectUnchanged = (schema: Parameters<typeof decodeOrThrow>[0], body: unknown) =>
  expect(JSON.stringify(decodeOrThrow(schema)(body))).toBe(JSON.stringify(body))

const delivery = {
  id: '12',
  webhookName: 'my-webhook',
  tableName: 'orders',
  event: 'record.create',
  url: 'https://hooks.example.com/orders',
  status: 'success',
  httpStatus: 200,
  attemptCount: 1,
  responseBody: '{"ok":true}',
  duration: 150,
  requestedAt: '2025-01-01T00:00:00.000Z',
  completedAt: '2025-01-01T00:00:01.000Z',
  payload: '{"event":"record.create"}',
  requestHeaders: { authorization: '[redacted]' },
}

describe('webhookDeliverySchema', () => {
  test('keeps the whole stored row, payload and headers included', () => {
    expectUnchanged(webhookDeliverySchema, delivery)
  })

  test('accepts an attempt nothing answered: no status, no body, a measured nothing', () => {
    const { httpStatus: _status, responseBody: _body, ...unanswered } = delivery
    expectUnchanged(webhookDeliverySchema, { ...unanswered, status: 'failed', duration: 0 })
  })

  test('keeps header text the store could not parse', () => {
    expectUnchanged(webhookDeliverySchema, { ...delivery, requestHeaders: 'not json' })
  })
})

describe('listDeliveriesQuerySchema', () => {
  test('accepts empty query', () => {
    const result = decodeOrThrow(listDeliveriesQuerySchema)({})
    expect(result.status).toBeUndefined()
  })

  test('accepts filter by status', () => {
    const result = decodeOrThrow(listDeliveriesQuerySchema)({ status: 'failed' })
    expect(result.status).toBe('failed')
  })
})

describe('listDeliveriesResponseSchema', () => {
  test('has no nextCursor on the last page', () => {
    expectUnchanged(listDeliveriesResponseSchema, { deliveries: [], totalCount: 0 })
  })

  test('puts the cursor after the count, as the route writes it', () => {
    expectUnchanged(listDeliveriesResponseSchema, {
      deliveries: [delivery],
      totalCount: 2,
      nextCursor: '12',
    })
  })
})

describe('retryDeliveryResponseSchema', () => {
  test('answers the outcome and the new delivery', () => {
    expectUnchanged(retryDeliveryResponseSchema, { success: true, deliveryId: '13' })
  })

  test('answers a failed resend as a 200 with success false', () => {
    expectUnchanged(retryDeliveryResponseSchema, { success: false })
  })
})

describe('listWebhooksResponseSchema', () => {
  test('lists the name, address, events and state of a webhook', () => {
    expectUnchanged(listWebhooksResponseSchema, {
      webhooks: [{ name: 'billing', url: 'https://x.test', events: ['create'], enabled: true }],
    })
  })
})

describe('webhookOutboxSweepResponseSchema', () => {
  test('names the deliveries of one sweep by outcome', () => {
    expectUnchanged(webhookOutboxSweepResponseSchema, {
      delivered: ['a'],
      retrying: [],
      dead: ['b'],
    })
  })
})

describe('testWebhookResponseSchema', () => {
  test('answers the status the endpoint gave', () => {
    expectUnchanged(testWebhookResponseSchema, { success: true, httpStatus: 200, duration: 150 })
  })

  test('names why an answer that came back was a failure', () => {
    expectUnchanged(testWebhookResponseSchema, {
      success: false,
      httpStatus: 500,
      duration: 40,
      error: 'HTTP 500',
    })
  })
})
