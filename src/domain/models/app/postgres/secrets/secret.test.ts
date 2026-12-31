/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { PostgresSchema, PostgresSecretsSchema } from '..'

const decode = Schema.decodeUnknownSync(PostgresSecretsSchema)

const deliveryKey = { name: 'delivery_key', env: 'DELIVERY_SIGNING_KEY', roles: ['member'] }

describe('PostgresSecretsSchema', () => {
  test('accepts a secret for a list of roles, and one for every role', () => {
    const secrets = [
      deliveryKey,
      { name: '_partner_key', env: 'PARTNER_KEY', roles: 'authenticated' },
    ] as const
    expect(decode(secrets)).toEqual(secrets)
  })

  test('accepts a secret handed to triggers, and one that says it is not', () => {
    const secrets = [
      { ...deliveryKey, triggers: true },
      { name: 'partner_key', env: 'PARTNER_KEY', roles: ['admin'], triggers: false },
    ] as const
    expect(decode(secrets)).toEqual(secrets)
  })

  test('refuses a triggers value that is not true or false', () => {
    expect(() => decode([{ ...deliveryKey, triggers: 'yes' }])).toThrow()
  })

  test('is read under postgres.secrets', () => {
    expect(Schema.decodeSync(PostgresSchema)({ secrets: [deliveryKey] })).toEqual({
      secrets: [deliveryKey],
    })
  })

  test('refuses a name holding an upper-case letter, starting with a digit, or over 63 characters', () => {
    for (const name of ['DeliveryKey', '9key', `k${'x'.repeat(63)}`]) {
      expect(() => decode([{ ...deliveryKey, name }])).toThrow(
        `"${name}" cannot name a secret: a secret name is a lower-case letter or underscore, then up to 62 lower-case letters, digits or underscores.`
      )
    }
  })

  test('accepts a name of 63 characters', () => {
    const name = `k${'x'.repeat(62)}`
    expect(decode([{ ...deliveryKey, name }])).toEqual([{ ...deliveryKey, name }])
  })

  test('refuses a name declared twice', () => {
    expect(() => decode([deliveryKey, { ...deliveryKey, env: 'OTHER_KEY' }])).toThrow(
      'postgres.secrets declares "delivery_key" twice'
    )
  })

  test('refuses an env key that is not an upper-case variable name', () => {
    expect(() => decode([{ ...deliveryKey, env: 'delivery_signing_key' }])).toThrow()
  })

  test('refuses an empty list of roles and any word but authenticated', () => {
    expect(() => decode([{ ...deliveryKey, roles: [] }])).toThrow()
    expect(() => decode([{ ...deliveryKey, roles: 'everyone' }])).toThrow()
  })

  test('refuses more than 20 secrets', () => {
    const secrets = Array.from({ length: 21 }, (_, index) => ({
      ...deliveryKey,
      name: `key_${index}`,
    }))
    expect(() => decode(secrets)).toThrow()
    expect(decode(secrets.slice(0, 20))).toHaveLength(20)
  })
})
