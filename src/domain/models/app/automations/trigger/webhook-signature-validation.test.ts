/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateWebhookSignatureScheme } from './webhook-signature-validation'

const webhook = (auth: Record<string, unknown>) => ({ type: 'webhook', auth })

describe('validateWebhookSignatureScheme', () => {
  test('accepts a named scheme on its own', () => {
    expect(validateWebhookSignatureScheme('pay', webhook({ type: 'hmac', scheme: 'stripe' }))).toBe(
      true
    )
  })

  test('refuses a header, prefix or algorithm beside a named scheme, naming both', () => {
    for (const property of ['header', 'prefix', 'algorithm']) {
      const result = validateWebhookSignatureScheme(
        'stripe-payments',
        webhook({ type: 'hmac', scheme: 'svix', [property]: 'x' })
      )
      expect(result).toContain('stripe-payments')
      expect(result).toContain(property)
    }
  })

  test('refuses a tolerance beside a scheme that signs no timestamp', () => {
    expect(
      validateWebhookSignatureScheme(
        'orders',
        webhook({ type: 'hmac', scheme: 'base64', tolerance: 60 })
      )
    ).toContain('tolerance')
    expect(
      validateWebhookSignatureScheme('orders', webhook({ type: 'hmac', tolerance: 60 }))
    ).toContain('tolerance')
  })

  test('keeps header and prefix for the raw-body schemes, and ignores other auth types', () => {
    expect(
      validateWebhookSignatureScheme(
        'orders',
        webhook({ type: 'hmac', scheme: 'base64', header: 'X' })
      )
    ).toBe(true)
    expect(validateWebhookSignatureScheme('x', webhook({ type: 'bearer', prefix: 'Bot' }))).toBe(
      true
    )
    expect(validateWebhookSignatureScheme('x', { type: 'cron' })).toBe(true)
  })

  test('accepts hmac-timestamp with a header, a format and a tolerance', () => {
    expect(
      validateWebhookSignatureScheme(
        'bookings',
        webhook({
          type: 'hmac',
          scheme: 'hmac-timestamp',
          header: 'Calendly-Webhook-Signature',
          format: 't=<ts>,v1=<sig>',
          tolerance: 180,
        })
      )
    ).toBe(true)
  })

  test('requires a header and a format with hmac-timestamp', () => {
    expect(
      validateWebhookSignatureScheme(
        'bookings',
        webhook({ type: 'hmac', scheme: 'hmac-timestamp', format: 't=<ts>,v1=<sig>' })
      )
    ).toContain("'header'")
    expect(
      validateWebhookSignatureScheme(
        'bookings',
        webhook({ type: 'hmac', scheme: 'hmac-timestamp', header: 'X-Sig' })
      )
    ).toContain("'format'")
  })

  test('refuses prefix or algorithm beside hmac-timestamp', () => {
    for (const extra of [{ prefix: 'sha256=' }, { algorithm: 'sha512' }]) {
      expect(
        validateWebhookSignatureScheme(
          'bookings',
          webhook({
            type: 'hmac',
            scheme: 'hmac-timestamp',
            header: 'X-Sig',
            format: 'ts=<ts>;h1=<sig>',
            ...extra,
          })
        )
      ).toContain(Object.keys(extra)[0]!)
    }
  })

  test('refuses a format beside any other scheme', () => {
    expect(
      validateWebhookSignatureScheme(
        'payments',
        webhook({ type: 'hmac', scheme: 'stripe', format: 't=<ts>,v1=<sig>' })
      )
    ).toContain("'format'")
    expect(
      validateWebhookSignatureScheme(
        'payments',
        webhook({ type: 'hmac', format: 't=<ts>,v1=<sig>' })
      )
    ).toContain("'format'")
  })

  test('accepts a layout spelled out with both keys, a separator and a join', () => {
    expect(
      validateWebhookSignatureScheme(
        'relay',
        webhook({
          type: 'hmac',
          scheme: 'hmac-timestamp',
          header: 'X-Relay-Signature',
          timestampKey: 'ts',
          signatureKey: 'h1',
          separator: ';',
          join: ':',
        })
      )
    ).toBe(true)
  })

  test('refuses a format beside spelled-out keys, naming both', () => {
    const result = validateWebhookSignatureScheme(
      'messages',
      webhook({
        type: 'hmac',
        scheme: 'hmac-timestamp',
        header: 'inbox-signature',
        format: 't=<ts>,v0=<sig>',
        timestampKey: 't',
        signatureKey: 'v0',
      })
    )
    expect(result).toContain("'format'")
    expect(result).toContain("'timestampKey'")
  })

  test('refuses one key without the other, and a separator or join without keys', () => {
    const base = { type: 'hmac', scheme: 'hmac-timestamp', header: 'X-Sig' }
    expect(validateWebhookSignatureScheme('m', webhook({ ...base, timestampKey: 't' }))).toContain(
      "'signatureKey'"
    )
    expect(validateWebhookSignatureScheme('m', webhook({ ...base, signatureKey: 'v0' }))).toContain(
      "'timestampKey'"
    )
    expect(validateWebhookSignatureScheme('m', webhook({ ...base, join: ':' }))).toContain("'join'")
  })

  test('refuses a timestamp and a signature read from the same entry', () => {
    const base = { type: 'hmac', scheme: 'hmac-timestamp', header: 'X-Sig' }
    expect(
      validateWebhookSignatureScheme(
        'm',
        webhook({ ...base, timestampKey: 't', signatureKey: 't' })
      )
    ).toContain('two different entries')
  })

  test('refuses a layout key beside any other scheme', () => {
    expect(
      validateWebhookSignatureScheme(
        'm',
        webhook({ type: 'hmac', scheme: 'stripe', signatureKey: 'v0' })
      )
    ).toContain("'signatureKey'")
    expect(
      validateWebhookSignatureScheme('m', webhook({ type: 'hmac', header: 'X-Sig', join: ':' }))
    ).toContain("'join'")
  })
})

describe('validateWebhookSignatureScheme — requiredRole', () => {
  test('is accepted beside a session auth', () => {
    expect(
      validateWebhookSignatureScheme('deploy', {
        type: 'webhook',
        auth: { type: 'session', requiredRole: 'admin' },
      })
    ).toBe(true)
  })

  test('is refused beside a shared-secret auth, naming the property', () => {
    const result = validateWebhookSignatureScheme('deploy', {
      type: 'webhook',
      auth: { type: 'bearer', requiredRole: 'admin' },
    })
    expect(result).toContain('requiredRole')
    expect(result).toContain("'bearer'")
  })
})
