/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { redactConnectionUrl } from '@/domain/kernel/sanitize/redact-connection-url'
import { configSchemaResponseSchema, REDACTION_PLACEHOLDER } from './schema'

describe('REDACTION_PLACEHOLDER', () => {
  test('is the literal "***" that redactSecretsForApp substitutes', () => {
    // The redactor does `split(secret).join('***')`. This constant exists so the
    // endpoint, the UI and the E2E specs assert ONE literal rather than three
    // that can drift apart.
    expect(REDACTION_PLACEHOLDER).toBe('***')
  })

  test('is fixed-width — it must not encode the redacted value length', () => {
    // A mask of `'*'.repeat(secret.length)` would be a length oracle: across a
    // handful of keys it fingerprints which credential format a provider issues.
    expect(REDACTION_PLACEHOLDER.length).toBe(3)
  })

  test('is the same spelling `redactConnectionUrl` emits (DEC-109)', () => {
    // `redactConnectionUrl` (src/domain/kernel/sanitize/) cannot IMPORT this
    // constant: eslint-plugin-boundaries confines `domain-kernel` to other kernel
    // topics and `domain-error`, so `domain-model-api` is out of reach. So it
    // re-declares the literal — and this assertion
    // is what stops the two drifting, since the comment saying so cannot.
    //
    // The check runs from THIS side because the allowed direction is
    // `domain-model-api` -> `domain-kernel`, not the reverse.
    expect(redactConnectionUrl('postgres://admin:hunter2@db:5432/app')).toBe(
      `postgres://admin:${REDACTION_PLACEHOLDER}@db:5432/app`
    )
  })
})

describe('configSchemaResponseSchema', () => {
  test('accepts a reflection of a minimal app', () => {
    const result = decodeOrThrow(configSchemaResponseSchema)({
      app: { name: 'my-app' },
      generatedAt: '2026-08-14T10:14:32.000Z',
    })
    expect(result.app['name']).toBe('my-app')
    expect(result.generatedAt).toBe('2026-08-14T10:14:32.000Z')
  })

  test('accepts an arbitrarily deep app object without mirroring AppSchema', () => {
    // The whole point of typing `app` as an opaque record: a 22-property,
    // deeply-recursive config tree round-trips without this contract having to
    // re-declare (and then drift from) AppSchema.
    const deep = {
      name: 'partner',
      tables: [{ name: 'clients', fields: [{ name: 'email', type: 'single-line-text' }] }],
      automations: [{ name: 'notify', trigger: { type: 'webhook', path: '/hook' }, actions: [] }],
      connections: [{ name: 'stripe', type: 'apiKey', props: { key: '***' } }],
    }
    const result = decodeOrThrow(configSchemaResponseSchema)({
      app: deep,
      generatedAt: '2026-08-14T10:14:32.000Z',
    })
    expect(result.app).toEqual(deep)
  })

  test('accepts an app carrying an unresolved $env reference token', () => {
    // `$env.X` is a variable NAME, not a credential. It survives redaction by
    // design — it is what tells the operator which variable feeds the field.
    const result = decodeOrThrow(configSchemaResponseSchema)({
      app: {
        name: 'a',
        connections: [
          { name: 'g', type: 'oauth2', props: { clientSecret: '$env.GOOGLE_CLIENT_SECRET' } },
        ],
      },
      generatedAt: '2026-08-14T10:14:32.000Z',
    })
    const connections = result.app['connections'] as Array<{ props: { clientSecret: string } }>
    expect(connections[0]!.props.clientSecret).toBe('$env.GOOGLE_CLIENT_SECRET')
  })

  test('rejects a response missing the app object', () => {
    expect(() =>
      decodeOrThrow(configSchemaResponseSchema)({ generatedAt: '2026-08-14T10:14:32.000Z' })
    ).toThrow()
  })

  test('rejects a response missing generatedAt', () => {
    expect(() => decodeOrThrow(configSchemaResponseSchema)({ app: { name: 'a' } })).toThrow()
  })

  test('rejects a non-ISO generatedAt', () => {
    expect(() =>
      decodeOrThrow(configSchemaResponseSchema)({ app: { name: 'a' }, generatedAt: 'last tuesday' })
    ).toThrow()
  })

  test('rejects an app that is an array rather than an object', () => {
    expect(() =>
      decodeOrThrow(configSchemaResponseSchema)({
        app: [],
        generatedAt: '2026-08-14T10:14:32.000Z',
      })
    ).toThrow()
  })
})
