/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  validateTelemetryProjectReferences,
  validateWebhookTelemetryTrigger,
} from './webhook-telemetry-validation'

const projectKey = { type: 'projectKey', table: 'apps', keyField: 'ingest_key' } as const

const sentryReceiver = {
  type: 'webhook',
  method: 'POST',
  protocol: 'sentry',
  auth: projectKey,
} as const

describe('validateWebhookTelemetryTrigger', () => {
  test('accepts a sentry receiver and an otlp-logs receiver keyed by project', () => {
    expect(validateWebhookTelemetryTrigger('ingest-errors', sentryReceiver)).toBe(true)
    expect(
      validateWebhookTelemetryTrigger('ingest-logs', {
        ...sentryReceiver,
        protocol: 'otlp-logs',
        method: ['POST'],
        rateLimit: { per: 'project' },
      })
    ).toBe(true)
  })

  test('ignores ordinary webhooks and other trigger types', () => {
    expect(
      validateWebhookTelemetryTrigger('ping', {
        type: 'webhook',
        method: ['GET', 'POST'],
        auth: { type: 'bearer' },
        rateLimit: { per: 'ip' },
      })
    ).toBe(true)
    expect(validateWebhookTelemetryTrigger('nightly', { type: 'cron' })).toBe(true)
  })

  test('refuses a protocol without a projectKey auth', () => {
    expect(
      validateWebhookTelemetryTrigger('ingest-errors', {
        ...sentryReceiver,
        auth: { type: 'bearer' },
      })
    ).toContain("protocol 'sentry' needs auth type 'projectKey'")
    expect(
      validateWebhookTelemetryTrigger('ingest-errors', { type: 'webhook', protocol: 'sentry' })
    ).toContain("'ingest-errors'")
  })

  test('refuses a projectKey without a protocol, or without its table and key field', () => {
    expect(
      validateWebhookTelemetryTrigger('ingest-errors', { type: 'webhook', auth: projectKey })
    ).toContain("needs a 'protocol'")
    expect(
      validateWebhookTelemetryTrigger('ingest-errors', {
        ...sentryReceiver,
        auth: { type: 'projectKey', table: 'apps' },
      })
    ).toContain("'table' and 'keyField'")
  })

  test('refuses projectKey properties on another auth type', () => {
    expect(
      validateWebhookTelemetryTrigger('ping', {
        type: 'webhook',
        auth: { type: 'bearer', keyField: 'ingest_key' },
      })
    ).toContain("'keyField' applies only to auth type 'projectKey'")
  })

  test('refuses a per-project budget without a projectKey', () => {
    expect(
      validateWebhookTelemetryTrigger('ping', {
        type: 'webhook',
        auth: { type: 'bearer' },
        rateLimit: { per: 'project' },
      })
    ).toContain("'per: project' needs auth type 'projectKey'")
  })

  test('refuses items and projectField outside the sentry protocol', () => {
    expect(
      validateWebhookTelemetryTrigger('ingest-logs', {
        ...sentryReceiver,
        protocol: 'otlp-logs',
        items: ['event'],
      })
    ).toContain("'items' applies only to protocol 'sentry'")
    expect(
      validateWebhookTelemetryTrigger('ingest-logs', {
        ...sentryReceiver,
        protocol: 'otlp-logs',
        auth: { ...projectKey, projectField: 'slug' },
      })
    ).toContain("'projectField' applies only to protocol 'sentry'")
  })

  test('refuses a method other than POST beside a protocol', () => {
    expect(
      validateWebhookTelemetryTrigger('ingest-errors', {
        ...sentryReceiver,
        method: ['GET', 'POST'],
      })
    ).toContain("'method' must be POST")
  })

  test.each([
    ['respondImmediately', true],
    ['response', { status: 202 }],
    ['requestSchema', { type: 'object' }],
    ['querySchema', { type: 'object' }],
    ['deduplicationKey', '{{trigger.data.event_id}}'],
    ['verification', { style: 'meta', verifyToken: 'token' }],
  ])('refuses %s beside a protocol, naming it', (property, value) => {
    const verdict = validateWebhookTelemetryTrigger('ingest-errors', {
      ...sentryReceiver,
      [property]: value,
    })
    expect(verdict).toContain(`'${property}' cannot be set beside protocol 'sentry'`)
  })
})

describe('validateTelemetryProjectReferences', () => {
  const tables = [
    {
      name: 'apps',
      fields: [{ name: 'name' }, { name: 'ingest_key' }, { name: 'slug' }],
    },
  ]
  const receiver = (auth: Record<string, string>) => ({
    tables,
    automations: [{ name: 'ingest-errors', triggers: [{ ...sentryReceiver, auth }] }],
  })

  test('accepts a table and fields the app declares', () => {
    expect(
      validateTelemetryProjectReferences(receiver({ ...projectKey, projectField: 'slug' }))
    ).toBe(true)
  })

  test('refuses a table the app does not declare', () => {
    expect(validateTelemetryProjectReferences(receiver({ ...projectKey, table: 'projects' }))).toBe(
      "Automation 'ingest-errors': auth 'table' references table 'projects' which does not exist"
    )
  })

  test('refuses a key field or project field missing from the table', () => {
    expect(
      validateTelemetryProjectReferences(receiver({ ...projectKey, keyField: 'dsn_key' }))
    ).toContain("auth 'keyField' references field 'dsn_key'")
    expect(
      validateTelemetryProjectReferences(receiver({ ...projectKey, projectField: 'handle' }))
    ).toContain("auth 'projectField' references field 'handle'")
  })

  test('ignores apps without automations and webhooks without a projectKey', () => {
    expect(validateTelemetryProjectReferences({})).toBe(true)
    expect(
      validateTelemetryProjectReferences({
        automations: [{ name: 'ping', triggers: [{ type: 'webhook', auth: { type: 'bearer' } }] }],
      })
    ).toBe(true)
  })
})
