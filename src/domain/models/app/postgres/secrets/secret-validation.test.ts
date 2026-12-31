/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isEngineAccessVariable, secretsRefusal, type SecretChecksInput } from './secret-validation'
import type { PostgresSecret } from './secret'

const deliveryKey: PostgresSecret = {
  name: 'delivery_key',
  env: 'DELIVERY_SIGNING_KEY',
  roles: ['member'],
}

const input: SecretChecksInput = {
  env: [{ key: 'DELIVERY_SIGNING_KEY' }],
  declaredRoles: ['admin', 'member', 'viewer'],
  callerRoles: ['admin', 'member'],
  declaresTriggers: true,
}

const LEAD = 'postgres.secrets: the secret "delivery_key"'

describe('secretsRefusal', () => {
  test('accepts a declared, always-set variable for roles that call a function', () => {
    expect(secretsRefusal([deliveryKey], input)).toBeUndefined()
    expect(secretsRefusal([{ ...deliveryKey, roles: 'authenticated' }], input)).toBeUndefined()
    expect(
      secretsRefusal([deliveryKey], {
        ...input,
        env: [{ key: 'DELIVERY_SIGNING_KEY', required: false, default: 'dlv_test' }],
      })
    ).toBeUndefined()
  })

  test('refuses a variable env does not declare', () => {
    expect(secretsRefusal([{ ...deliveryKey, env: 'PARTNER_KEY' }], input)).toBe(
      `${LEAD} reads PARTNER_KEY, which env does not declare.`
    )
  })

  test('refuses a variable that may be unset', () => {
    expect(
      secretsRefusal([deliveryKey], {
        ...input,
        env: [{ key: 'DELIVERY_SIGNING_KEY', required: false }],
      })
    ).toBe(
      `${LEAD} reads DELIVERY_SIGNING_KEY, which may be unset: a secret read from SQL always has a value. Remove required: false, or give it a default.`
    )
  })

  test('refuses a variable Sovrium reads for its own access', () => {
    for (const key of ['SOVRIUM_ENCRYPTION_KEY', 'SOVRIUM_TIMEZONE', 'VAULT_TOKEN', 'SMTP_PASS']) {
      expect(secretsRefusal([{ ...deliveryKey, env: key }], { ...input, env: [{ key }] })).toBe(
        `${LEAD} reads ${key}, which Sovrium reads for its own access: a secret for SQL is a variable of the app's own.`
      )
    }
    expect(isEngineAccessVariable('DELIVERY_SIGNING_KEY')).toBe(false)
  })

  test('refuses a role the app does not declare, and one that calls no function', () => {
    expect(secretsRefusal([{ ...deliveryKey, roles: ['courier'] }], input)).toBe(
      `${LEAD} names the role "courier", which this app does not declare.`
    )
    expect(secretsRefusal([{ ...deliveryKey, roles: ['member', 'viewer'] }], input)).toBe(
      `${LEAD} names the role "viewer", which calls no database function: list a role that some function's call names.`
    )
    expect(
      secretsRefusal([{ ...deliveryKey, roles: 'authenticated' }], { ...input, callerRoles: [] })
    ).toBe(
      `${LEAD} names the role "authenticated", which calls no database function: list a role that some function's call names.`
    )
  })

  test('accepts a role that calls no function for a secret handed to triggers', () => {
    expect(
      secretsRefusal([{ ...deliveryKey, roles: ['member', 'viewer'], triggers: true }], input)
    ).toBeUndefined()
  })

  test('refuses a secret handed to triggers in an app that declares none', () => {
    expect(
      secretsRefusal([{ ...deliveryKey, triggers: true }], { ...input, declaresTriggers: false })
    ).toBe(`${LEAD} is handed to triggers, but postgres.triggers declares none.`)
    expect(
      secretsRefusal([{ ...deliveryKey, triggers: false }], { ...input, declaresTriggers: false })
    ).toBeUndefined()
  })
})
