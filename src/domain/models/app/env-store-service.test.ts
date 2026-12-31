/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateAllEnvReferences } from './env-reference-validation'
import {
  storeReferenceOf,
  storeVariablesReadBy,
  storeVariablesReadBySecrets,
} from './env-store-service'

describe('storeReferenceOf', () => {
  test('splits path and key', () => {
    expect(storeReferenceOf({ key: 'CRM', fromStore: 'sales/crm#token' })).toEqual({
      variable: 'CRM',
      path: 'sales/crm',
      key: 'token',
      written: 'sales/crm#token',
    })
    expect(storeReferenceOf({ key: 'CRM' })).toBeUndefined()
  })

  test('refuses a path climbing out, empty segments, or an absolute address', () => {
    for (const fromStore of ['a/../b#k', '../b#k', 'a//b#k', '/a#k', 'https:x#k', 'a\u0001#k']) {
      expect(storeReferenceOf({ key: 'CRM', fromStore })).toHaveProperty('refusal')
    }
  })
})

describe('storeVariablesReadBy', () => {
  const env = [
    { key: 'CRM', fromStore: 'sales/crm#token' },
    { key: 'BILLING', fromStore: 'billing#key' },
    { key: 'PLAIN' },
  ]
  test('keeps the store variables the steps read, or the connections they name read', () => {
    const read = storeVariablesReadBy({
      env,
      steps: [{ props: { connection: 'crm' } }],
      connections: [
        { name: 'crm', props: { token: '$env.CRM' } },
        { name: 'billing', props: { token: '$env.BILLING' } },
      ],
    })
    expect(read.map((variable) => variable.key)).toEqual(['CRM'])
    const direct = storeVariablesReadBy({
      env,
      steps: [{ props: { url: '$env.BILLING $env.PLAIN' } }],
      connections: [],
    })
    expect(direct.map((variable) => variable.key)).toEqual(['BILLING'])
  })
})

describe('a store variable read outside automations and connections', () => {
  test('is refused naming the variable and the place', () => {
    const verdict = validateAllEnvReferences({
      env: [{ key: 'CRM', fromStore: 'sales/crm#token' }],
      pages: [{ name: 'status', components: [{ content: '$env.CRM' }] }],
    } as never)
    expect(verdict).toContain('CRM')
    expect(verdict).toContain("'status'")
  })

  test('is accepted in an automation or a connection', () => {
    expect(
      validateAllEnvReferences({
        env: [{ key: 'CRM', fromStore: 'sales/crm#token' }],
        connections: [{ name: 'crm', type: 'bearer', props: { token: '$env.CRM' } }],
        automations: [{ name: 'a', actions: [{ props: { x: '$env.CRM' } }] }],
      } as never)
    ).toBe(true)
  })
})

describe('a store variable a database secret reads', () => {
  test('is read by name from postgres.secrets, and validates', () => {
    const stored = { key: 'SIGNING_KEY', fromStore: 'shipping/partner#signingKey' }
    const env = [stored, { key: 'PLAIN_KEY' }, { key: 'OTHER', fromStore: 'sales/crm#token' }]
    expect(
      storeVariablesReadBySecrets({
        env,
        secrets: [{ env: 'SIGNING_KEY' }, { env: 'PLAIN_KEY' }],
      })
    ).toEqual([stored])
    expect(storeVariablesReadBySecrets({ env, secrets: undefined })).toEqual([])
    expect(
      validateAllEnvReferences({
        env,
        postgres: { secrets: [{ name: 'k', env: 'SIGNING_KEY', roles: ['member'] }] },
      } as never)
    ).toBe(true)
  })

  test('is still refused as a $env reference elsewhere in the block', () => {
    const verdict = validateAllEnvReferences({
      env: [{ key: 'CRM', fromStore: 'sales/crm#token' }],
      postgres: { functions: [{ name: 'f', body: "SELECT '$env.CRM'" }] },
    } as never)
    expect(verdict).toContain('CRM')
  })
})

describe('a store variable read outside any run', () => {
  const env = [{ key: 'CRM', fromStore: 'sales/crm#secret' }]

  test('is refused under any prop of an oauth2 connection, naming the variable and the connection', () => {
    const verdict = validateAllEnvReferences({
      env,
      connections: [{ name: 'crm-oauth', type: 'oauth2', props: { clientSecret: '$env.CRM' } }],
    } as never)
    expect(verdict).toContain('CRM')
    expect(verdict).toContain("'crm-oauth'")
  })

  test('is refused in a token request', () => {
    const verdict = validateAllEnvReferences({
      env,
      connections: [
        { name: 'swap', type: 'tokenExchange', props: { tokenUrl: 'x', body: { k: '$env.CRM' } } },
      ],
    } as never)
    expect(verdict).toContain("'swap'")
  })

  test('is refused in a trigger, naming the automation', () => {
    const verdict = validateAllEnvReferences({
      env,
      automations: [
        {
          name: 'push-lead',
          trigger: { type: 'webhook', auth: { type: 'apiKey', key: '$env.CRM' } },
          actions: [],
        },
      ],
    } as never)
    expect(verdict).toContain("'push-lead'")
    expect(verdict).toContain('CRM')
  })

  test('is accepted in apiKey, bearer and basic connections and in step props', () => {
    expect(
      validateAllEnvReferences({
        env,
        connections: ['apiKey', 'bearer', 'basic'].map((type) => ({
          name: type,
          type,
          props: { key: '$env.CRM' },
        })),
        automations: [
          { name: 'a', trigger: { type: 'manual' }, actions: [{ props: { x: '$env.CRM' } }] },
        ],
      } as never)
    ).toBe(true)
  })
})
