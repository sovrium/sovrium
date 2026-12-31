/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  bearerKeyOf,
  declaresTelemetryProtocol,
  isSentryEnvelopePath,
  receivesItemKind,
  sentryKeyOf,
  strictestIngestBudget,
  telemetryReceivers,
} from './webhook-telemetry-service'
import type { WebhookTrigger } from './webhook'

const projectKey = { type: 'projectKey', table: 'apps', keyField: 'ingest_key' } as const
const sentry = (extra: Partial<WebhookTrigger> = {}): WebhookTrigger => ({
  type: 'webhook',
  method: 'POST',
  protocol: 'sentry',
  auth: projectKey,
  ...extra,
})

const automations = [
  { name: 'errors', triggers: [sentry({ items: ['event'] })] },
  { name: 'logs', triggers: [{ ...sentry(), protocol: 'otlp-logs' } as WebhookTrigger] },
  { name: 'off', enabled: false, triggers: [sentry()] },
  { name: 'plain', triggers: [{ type: 'webhook', method: 'POST' } as WebhookTrigger] },
]

describe('telemetryReceivers', () => {
  test('lists the enabled, unpaused automations declaring the protocol', () => {
    expect(telemetryReceivers(automations, 'sentry', new Set()).map((r) => r.automation)).toEqual([
      'errors',
    ])
    expect(telemetryReceivers(automations, 'sentry', new Set(['errors']))).toEqual([])
    expect(declaresTelemetryProtocol(automations, 'otlp-logs')).toBe(true)
    expect(declaresTelemetryProtocol([], 'sentry')).toBe(false)
  })

  test('items narrows the kinds a receiver takes', () => {
    expect(receivesItemKind(sentry({ items: ['event'] }), 'transaction')).toBe(false)
    expect(receivesItemKind(sentry(), 'transaction')).toBe(true)
  })
})

describe('keys and paths', () => {
  test('reads the Sentry key from the auth header, Authorization or the query', () => {
    const header = 'Sentry sentry_version=7, sentry_client=sentry.python/2.18.0, sentry_key=abc123'
    expect(
      sentryKeyOf({ sentryAuthHeader: header, authorizationHeader: undefined, queryKey: undefined })
    ).toBe('abc123')
    expect(
      sentryKeyOf({
        sentryAuthHeader: undefined,
        authorizationHeader: `Sentry sentry_key=k2`,
        queryKey: undefined,
      })
    ).toBe('k2')
    expect(
      sentryKeyOf({ sentryAuthHeader: undefined, authorizationHeader: undefined, queryKey: 'q' })
    ).toBe('q')
    expect(
      sentryKeyOf({ sentryAuthHeader: 'Sentry x=y', authorizationHeader: undefined, queryKey: '' })
    ).toBe(undefined)
  })

  test('reads a bearer key', () => {
    expect(bearerKeyOf('Bearer abc')).toBe('abc')
    expect(bearerKeyOf('Basic abc')).toBeUndefined()
    expect(bearerKeyOf(undefined)).toBeUndefined()
  })

  test('recognises the envelope path with and without the slash', () => {
    expect(isSentryEnvelopePath('/api/12/envelope/')).toBe(true)
    expect(isSentryEnvelopePath('/api/slug/envelope')).toBe(true)
    expect(isSentryEnvelopePath('/api/a/b/envelope/')).toBe(false)
  })
})

describe('strictestIngestBudget', () => {
  test('defaults to 1200 per 60 s per project', () => {
    expect(strictestIngestBudget([sentry()])).toEqual({
      maxRequests: 1200,
      windowSeconds: 60,
      per: 'project',
    })
    expect(strictestIngestBudget([])).toEqual({
      maxRequests: 1200,
      windowSeconds: 60,
      per: 'project',
    })
  })

  test('the strictest declared budget wins, even when looser than the default', () => {
    const loose = sentry({ rateLimit: { maxRequests: 6000, windowSeconds: 60 } })
    const strict = sentry({ rateLimit: { maxRequests: 3, windowSeconds: 60, per: 'ip' } })
    expect(strictestIngestBudget([loose])).toEqual({
      maxRequests: 6000,
      windowSeconds: 60,
      per: 'project',
    })
    expect(strictestIngestBudget([loose, strict])).toEqual({
      maxRequests: 3,
      windowSeconds: 60,
      per: 'ip',
    })
  })
})
