/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { WebhookTriggerSchema } from './webhook'

describe('WebhookTriggerSchema', () => {
  test('should accept minimal webhook trigger with required method', () => {
    const input = { type: 'webhook', method: 'POST' }
    const result = Schema.decodeUnknownSync(WebhookTriggerSchema)(input)
    expect(result.type).toBe('webhook')
    expect(result.method).toBe('POST')
  })

  test('should reject webhook trigger missing method', () => {
    const input = { type: 'webhook' }
    expect(() => Schema.decodeUnknownSync(WebhookTriggerSchema)(input)).toThrow(/method/i)
  })

  test('should accept with all optional fields', () => {
    const input = {
      type: 'webhook',
      method: 'POST',
      secret: '$env.WEBHOOK_SECRET',
      respondImmediately: false,
    }
    const result = Schema.decodeUnknownSync(WebhookTriggerSchema)(input)
    expect(result.method).toBe('POST')
    expect(result.secret).toBe('$env.WEBHOOK_SECRET')
    expect(result.respondImmediately).toBe(false)
  })

  test('should accept all valid HTTP methods', () => {
    const methods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const
    for (const method of methods) {
      const result = Schema.decodeSync(WebhookTriggerSchema)({ type: 'webhook', method })
      expect(result.method).toBe(method)
    }
  })

  test('should reject invalid HTTP method', () => {
    const input = { type: 'webhook', method: 'OPTIONS' }
    expect(() => Schema.decodeUnknownSync(WebhookTriggerSchema)(input)).toThrow()
  })
})

describe('WebhookTriggerSchema verification', () => {
  test('accepts a Meta verification handshake with an env verify token', () => {
    const result = Schema.decodeSync(WebhookTriggerSchema)({
      type: 'webhook',
      method: 'POST',
      verification: { style: 'meta', verifyToken: '$env.META_VERIFY_TOKEN' },
    })
    expect(result.verification?.style).toBe('meta')
  })

  test('rejects a verification without a verify token', () => {
    expect(() =>
      Schema.decodeUnknownSync(WebhookTriggerSchema)({
        type: 'webhook',
        method: 'POST',
        verification: { style: 'meta' },
      })
    ).toThrow()
  })

  test('rejects an unknown handshake style', () => {
    expect(() =>
      Schema.decodeUnknownSync(WebhookTriggerSchema)({
        type: 'webhook',
        method: 'POST',
        verification: { style: 'slack', verifyToken: 'x' },
      })
    ).toThrow()
  })
})

describe('WebhookTriggerSchema signature schemes', () => {
  test('accepts each hmac signature scheme', () => {
    for (const scheme of ['hex', 'base64', 'stripe', 'slack', 'svix'] as const) {
      const result = Schema.decodeSync(WebhookTriggerSchema)({
        type: 'webhook',
        method: 'POST',
        auth: { type: 'hmac', secret: '$env.SIGNING_SECRET', scheme },
      })
      expect(result.auth?.scheme).toBe(scheme)
    }
  })

  test('accepts a tolerance in whole seconds', () => {
    const result = Schema.decodeSync(WebhookTriggerSchema)({
      type: 'webhook',
      method: 'POST',
      auth: {
        type: 'hmac',
        secret: '$env.STRIPE_SIGNING_SECRET',
        scheme: 'stripe',
        tolerance: 600,
      },
    })
    expect(result.auth?.tolerance).toBe(600)
  })

  test('rejects an unknown scheme', () => {
    expect(() =>
      Schema.decodeUnknownSync(WebhookTriggerSchema)({
        type: 'webhook',
        method: 'POST',
        auth: { type: 'hmac', secret: 's', scheme: 'github' },
      })
    ).toThrow()
  })

  test('rejects a zero or fractional tolerance', () => {
    for (const tolerance of [0, 1.5]) {
      expect(() =>
        Schema.decodeSync(WebhookTriggerSchema)({
          type: 'webhook',
          method: 'POST',
          auth: { type: 'hmac', secret: 's', scheme: 'slack', tolerance },
        })
      ).toThrow()
    }
  })

  test('accepts the hmac-timestamp scheme with a named header, a format and a tolerance', () => {
    const result = Schema.decodeSync(WebhookTriggerSchema)({
      type: 'webhook',
      method: 'POST',
      auth: {
        type: 'hmac',
        scheme: 'hmac-timestamp',
        header: 'Calendly-Webhook-Signature',
        format: 't=<ts>,v1=<sig>',
        secret: '$env.CALENDLY_WEBHOOK_SIGNING_KEY',
        tolerance: 180,
      },
    })
    expect(result.auth?.scheme).toBe('hmac-timestamp')
    expect(result.auth?.header).toBe('Calendly-Webhook-Signature')
    expect(result.auth?.format).toBe('t=<ts>,v1=<sig>')
    expect(result.auth?.tolerance).toBe(180)
  })

  test('accepts the Paddle layout as a documented format', () => {
    const result = Schema.decodeSync(WebhookTriggerSchema)({
      type: 'webhook',
      method: 'POST',
      auth: {
        type: 'hmac',
        scheme: 'hmac-timestamp',
        header: 'Paddle-Signature',
        format: 'ts=<ts>;h1=<sig>',
        secret: '$env.PADDLE_WEBHOOK_SECRET',
      },
    })
    expect(result.auth?.format).toBe('ts=<ts>;h1=<sig>')
  })

  test('refuses a free-form format the enum does not document', () => {
    expect(() =>
      Schema.decodeUnknownSync(WebhookTriggerSchema)({
        type: 'webhook',
        method: 'POST',
        auth: {
          type: 'hmac',
          scheme: 'hmac-timestamp',
          header: 'X-Signature',
          format: 'timestamp=<ts>&signature=<sig>',
          secret: 's',
        },
      })
    ).toThrow()
  })

  test('accepts the v0-tagged layout as a documented format', () => {
    const result = Schema.decodeSync(WebhookTriggerSchema)({
      type: 'webhook',
      method: 'POST',
      auth: {
        type: 'hmac',
        scheme: 'hmac-timestamp',
        header: 'inbox-signature',
        format: 't=<ts>,v0=<sig>',
        secret: '$env.INBOX_WEBHOOK_SECRET',
      },
    })
    expect(result.auth?.format).toBe('t=<ts>,v0=<sig>')
  })

  test('accepts a layout spelled out with timestampKey, signatureKey, separator and join', () => {
    const result = Schema.decodeSync(WebhookTriggerSchema)({
      type: 'webhook',
      method: 'POST',
      auth: {
        type: 'hmac',
        scheme: 'hmac-timestamp',
        header: 'X-Atelier-Signature',
        timestampKey: 'ts',
        signatureKey: 'sig1',
        separator: ';',
        join: ':',
        secret: '$env.ATELIER_WEBHOOK_SECRET',
      },
    })
    expect(result.auth?.timestampKey).toBe('ts')
    expect(result.auth?.signatureKey).toBe('sig1')
    expect(result.auth?.separator).toBe(';')
    expect(result.auth?.join).toBe(':')
  })

  test('refuses a header key holding a separator or an equals sign', () => {
    for (const key of ['t,v0', 'v0=', '', 'a b']) {
      expect(() =>
        Schema.decodeSync(WebhookTriggerSchema)({
          type: 'webhook',
          method: 'POST',
          auth: {
            type: 'hmac',
            scheme: 'hmac-timestamp',
            header: 'X-Signature',
            timestampKey: 't',
            signatureKey: key,
            secret: 's',
          },
        })
      ).toThrow()
    }
  })

  test('refuses a separator or a join outside the documented characters', () => {
    const auth = {
      type: 'hmac',
      scheme: 'hmac-timestamp',
      header: 'X-Signature',
      timestampKey: 't',
      signatureKey: 'v0',
      secret: 's',
    }
    expect(() =>
      Schema.decodeUnknownSync(WebhookTriggerSchema)({
        type: 'webhook',
        method: 'POST',
        auth: { ...auth, separator: '&' },
      })
    ).toThrow()
    expect(() =>
      Schema.decodeUnknownSync(WebhookTriggerSchema)({
        type: 'webhook',
        method: 'POST',
        auth: { ...auth, join: '|' },
      })
    ).toThrow()
  })

  describe('telemetry protocol', () => {
    const receiver = {
      type: 'webhook',
      method: 'POST',
      protocol: 'sentry',
      items: ['event'],
      auth: { type: 'projectKey', table: 'apps', keyField: 'ingest_key', projectField: 'slug' },
      rateLimit: { per: 'project', maxRequests: 600, windowSeconds: 60 },
    }

    test('accepts a sentry receiver keyed by project, with items and a per-project budget', () => {
      const result = Schema.decodeUnknownSync(WebhookTriggerSchema)(receiver)
      expect(result.protocol).toBe('sentry')
      expect(result.items).toEqual(['event'])
      expect(result.auth?.type).toBe('projectKey')
      expect(result.auth?.keyField).toBe('ingest_key')
      expect(result.auth?.projectField).toBe('slug')
      expect(result.rateLimit?.per).toBe('project')
    })

    test('accepts otlp-logs', () => {
      const result = Schema.decodeUnknownSync(WebhookTriggerSchema)({
        ...receiver,
        protocol: 'otlp-logs',
      })
      expect(result.protocol).toBe('otlp-logs')
    })

    test('refuses a protocol the engine does not receive', () => {
      for (const protocol of ['otlp-traces', 'otlp-metrics', 'graylog']) {
        expect(() =>
          Schema.decodeUnknownSync(WebhookTriggerSchema)({ ...receiver, protocol })
        ).toThrow()
      }
    })

    test('refuses an empty items list and an unknown item kind', () => {
      for (const items of [[], ['attachment']]) {
        expect(() =>
          Schema.decodeUnknownSync(WebhookTriggerSchema)({ ...receiver, items })
        ).toThrow()
      }
    })

    test('refuses an unknown rateLimit per and an empty table name', () => {
      expect(() =>
        Schema.decodeUnknownSync(WebhookTriggerSchema)({
          ...receiver,
          rateLimit: { per: 'user', maxRequests: 10, windowSeconds: 60 },
        })
      ).toThrow()
      expect(() =>
        Schema.decodeUnknownSync(WebhookTriggerSchema)({
          ...receiver,
          auth: { ...receiver.auth, table: '' },
        })
      ).toThrow()
    })
  })
})

describe('WebhookTriggerSchema revealWriteOnly', () => {
  const nodeEndpoint = {
    type: 'webhook',
    method: 'GET',
    auth: { type: 'session', requiredRole: 'node' },
  } as const

  test('accepts table.field names, a table name with spaces and hyphens included', () => {
    const result = Schema.decodeSync(WebhookTriggerSchema)({
      ...nodeEndpoint,
      revealWriteOnly: ['apps.sso_client_secret', 'App Env-2.secret_value'],
    })
    expect(result.revealWriteOnly).toEqual(['apps.sso_client_secret', 'App Env-2.secret_value'])
  })

  test('leaves the option absent when the config does not declare it', () => {
    const result = Schema.decodeSync(WebhookTriggerSchema)(nodeEndpoint)
    expect(result.revealWriteOnly).toBeUndefined()
  })

  test('refuses an entry that is not table.field, naming the expected shape', () => {
    for (const entry of ['sso_client_secret', 'apps.', '.sso_client_secret', 'apps.SSO_Secret']) {
      expect(() =>
        Schema.decodeSync(WebhookTriggerSchema)({
          ...nodeEndpoint,
          revealWriteOnly: [entry],
        })
      ).toThrow(/table\.field/)
    }
  })

  test('refuses an empty list', () => {
    expect(() =>
      Schema.decodeSync(WebhookTriggerSchema)({ ...nodeEndpoint, revealWriteOnly: [] })
    ).toThrow(/revealWriteOnly/)
  })

  test('accepts auth.runAs system beside a session auth and its required role', () => {
    const result = Schema.decodeSync(WebhookTriggerSchema)({
      type: 'webhook',
      method: 'POST',
      auth: { type: 'session', requiredRole: 'node', runAs: 'system' },
    })
    expect(result.auth?.runAs).toBe('system')
  })

  test('leaves auth.runAs absent when omitted, so the caller runs it', () => {
    const result = Schema.decodeSync(WebhookTriggerSchema)({
      type: 'webhook',
      method: 'POST',
      auth: { type: 'session', requiredRole: 'node' },
    })
    expect(result.auth).not.toHaveProperty('runAs')
  })

  test('refuses an auth.runAs other than system', () => {
    for (const runAs of ['caller', 'admin', '']) {
      expect(() =>
        Schema.decodeUnknownSync(WebhookTriggerSchema)({
          type: 'webhook',
          method: 'POST',
          auth: { type: 'session', requiredRole: 'node', runAs },
        })
      ).toThrow()
    }
  })
})

describe('WebhookTriggerSchema function endpoints', () => {
  const decode = Schema.decodeUnknownSync(WebhookTriggerSchema)

  test('accepts a path of lowercase segments with a public auth and declared origins', () => {
    const result = decode({
      type: 'webhook',
      method: 'POST',
      path: 'quotes/price',
      auth: { type: 'public' },
      cors: { origins: ['https://shop.example.com', 'http://localhost:5173', '*'] },
    })
    expect(result.path).toBe('quotes/price')
    expect(result.auth?.type).toBe('public')
    expect(result.cors?.origins).toEqual(['https://shop.example.com', 'http://localhost:5173', '*'])
  })

  test('refuses a path with an uppercase letter, an empty segment, a leading slash or nine segments', () => {
    for (const path of ['Quotes', 'quotes//price', '/quotes', 'a/b/c/d/e/f/g/h/i', 'quotes/../x']) {
      expect(() => decode({ type: 'webhook', method: 'POST', path })).toThrow()
    }
  })

  test('refuses an origin over plain http other than localhost, and an empty origin list', () => {
    expect(() =>
      decode({ type: 'webhook', method: 'GET', cors: { origins: ['http://shop.example.com'] } })
    ).toThrow()
    expect(() => decode({ type: 'webhook', method: 'GET', cors: { origins: [] } })).toThrow()
  })
})
