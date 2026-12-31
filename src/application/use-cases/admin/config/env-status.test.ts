/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit coverage for the env status projection, focused on the ONE decision in
 * it that carries a security consequence: whether a declared `default` literal
 * is echoed back to the operator.
 *
 * `specs/admin/config/env.spec.ts` covers the three marker states end-to-end
 * through the endpoint and the rendered page. What it cannot reach cheaply is
 * the interaction between the marker and the OTHER shapes a declaration can
 * take — a blank default, a marker on a variable with no default, a disclosed
 * default whose OS variable is also set — each of which would cost a booted
 * server and a config the schema has to accept.
 *
 * The polarity is the thing to protect: `secret` defaults to TRUE, so a
 * declaration that says nothing about it is withheld.
 */

import { describe, expect, test } from 'bun:test'
import { buildEnvVarStatuses } from './env-status'
import type { App } from '@/domain/models/app'

const SECRET_LITERAL = 'sk_live_unit_probe_9f3a'
const PUBLIC_LITERAL = 'https://api.example.com/v2'

/** Build a one-variable app around a declaration under test. */
const appWith = (envVar: Record<string, unknown>): App =>
  ({ name: 'unit-env-app', env: [envVar] }) as unknown as App

const statusOf = (envVar: Record<string, unknown>, processEnv: Record<string, string> = {}) =>
  buildEnvVarStatuses(appWith(envVar), processEnv)[0]!

describe('buildEnvVarStatuses — default disclosure', () => {
  test('discloses the literal when the author marked the variable `secret: false`', () => {
    const status = statusOf({ key: 'PUBLIC_API_BASE', default: PUBLIC_LITERAL, secret: false })

    expect(status.defaultValue).toBe(PUBLIC_LITERAL)
    // `hasDefault` stays true alongside it. The two fields answer different
    // questions and collapsing them would lose the presence diagnostic for
    // every withheld variable.
    expect(status.hasDefault).toBe(true)
  })

  test('withholds the literal when the marker is OMITTED', () => {
    // A declaration that says nothing of the marker is the case that decides
    // the polarity: a `!secret` test would disclose here.
    const status = statusOf({ key: 'LEGACY_KEY', default: SECRET_LITERAL })

    expect(status.defaultValue).toBeUndefined()
    expect(status.hasDefault).toBe(true)
  })

  test('withholds the literal when the marker is explicitly `secret: true`', () => {
    const status = statusOf({ key: 'MARKED_KEY', default: SECRET_LITERAL, secret: true })

    expect(status.defaultValue).toBeUndefined()
    expect(status.hasDefault).toBe(true)
  })

  test('an omitted and an explicit-true marker are indistinguishable in the output', () => {
    // The equivalence is the guarantee: writing `secret: true` out changes
    // nothing of what is shown.
    const [omitted, explicit] = buildEnvVarStatuses(
      {
        name: 'unit-env-app',
        env: [
          { key: 'OMITTED_KEY', default: SECRET_LITERAL },
          { key: 'EXPLICIT_KEY', default: SECRET_LITERAL, secret: true },
        ],
      } as unknown as App,
      {}
    )

    expect(omitted!.defaultValue).toBe(explicit!.defaultValue)
    expect(omitted!.hasDefault).toBe(explicit!.hasDefault)
  })

  test('`secret: false` does not invent a default where none is declared', () => {
    // Absence of `defaultValue` must keep meaning "withheld" only where
    // `hasDefault` is true. Emitting `''` here would make "no fallback
    // declared" and "fallback withheld" the same answer.
    const status = statusOf({ key: 'NO_DEFAULT_AT_ALL', secret: false })

    expect(status.hasDefault).toBe(false)
    expect(status.defaultValue).toBeUndefined()
  })

  test('reports a blank default as no default at all', () => {
    // `default: ''` resolves to the same nothing as no default (`source` is
    // `unset`), so the row must not also claim a fallback exists: "has a
    // default" beside "Not set" would tell the operator two contradictory
    // things.
    const status = statusOf({ key: 'BLANK_DEFAULT', default: '', secret: false })

    expect(status.hasDefault).toBe(false)
    expect(status.defaultState).toBe('none')
    expect(status.defaultValue).toBeUndefined()
    expect(status.source).toBe('unset')
  })

  test('disclosure is independent of whether the OS variable is set', () => {
    // The declared default is a config literal; whether this box overrides it
    // is a different question, answered by `source`. A projection that hid the
    // default once an OS value won would make the page unable to answer "what
    // would this fall back to?" — the question it exists for.
    const status = statusOf(
      { key: 'PUBLIC_API_BASE', default: PUBLIC_LITERAL, secret: false },
      { PUBLIC_API_BASE: 'https://override.example.com' }
    )

    expect(status.defaultValue).toBe(PUBLIC_LITERAL)
    expect(status.source).toBe('environment')
    // And the RESOLVED value never appears, disclosed default or not.
    expect(JSON.stringify(status)).not.toContain('override.example.com')
  })
})

describe('buildEnvVarStatuses — defaultState', () => {
  test('reports `none` when no default is declared', () => {
    expect(statusOf({ key: 'STRIPE_API_KEY' }).defaultState).toBe('none')
  })

  test('reports `withheld` for a declared default the author did not release', () => {
    expect(statusOf({ key: 'STRIPE_API_KEY', default: SECRET_LITERAL }).defaultState).toBe(
      'withheld'
    )
    expect(
      statusOf({ key: 'STRIPE_API_KEY', default: SECRET_LITERAL, secret: true }).defaultState
    ).toBe('withheld')
  })

  test('reports `disclosed` only for an explicit `secret: false`', () => {
    expect(
      statusOf({ key: 'PUBLIC_API_BASE', default: PUBLIC_LITERAL, secret: false }).defaultState
    ).toBe('disclosed')
  })

  test('`disclosed` holds if and only if `defaultValue` is present', () => {
    // The invariant the `/env` page depends on. It gates the "Default <literal>"
    // line on the STATE rather than on the literal, because a declarative row
    // template has no presence test — so a `disclosed` row carrying no literal
    // would render a bare "Default" with nothing after it.
    const declarations = [
      { key: 'A_NONE' },
      { key: 'B_WITHHELD', default: SECRET_LITERAL },
      { key: 'C_EXPLICIT_SECRET', default: SECRET_LITERAL, secret: true },
      { key: 'D_DISCLOSED', default: PUBLIC_LITERAL, secret: false },
      // A blank default is a real value, not an absent one — it must still
      // travel as `disclosed`, or the page would drop a legitimate literal.
      { key: 'E_BLANK_DISCLOSED', default: '', secret: false },
    ]

    for (const declaration of declarations) {
      const status = statusOf(declaration)
      expect(
        status.defaultState === 'disclosed',
        `defaultState/defaultValue disagree for ${status.key}`
      ).toBe(status.defaultValue !== undefined)
    }
  })

  test('`none` holds if and only if `hasDefault` is false', () => {
    for (const declaration of [
      { key: 'A_NONE' },
      { key: 'B_WITHHELD', default: SECRET_LITERAL },
      { key: 'C_DISCLOSED', default: PUBLIC_LITERAL, secret: false },
    ]) {
      const status = statusOf(declaration)
      expect(
        status.defaultState === 'none',
        `defaultState/hasDefault disagree for ${status.key}`
      ).toBe(!status.hasDefault)
    }
  })
})

describe('buildEnvVarStatuses — a variable read from the secret store', () => {
  const STORE = {
    SECRETS_PROVIDER: 'vault',
    VAULT_ADDR: 'https://vault.example.com',
    VAULT_TOKEN: 'operator-token',
  }
  const declaration = { key: 'CRM_TOKEN', fromStore: 'sales/crm#token' }

  test('is read from the store, with its path#key and never a value, when a store is set', () => {
    const status = statusOf(declaration, STORE)
    expect(status.source).toBe('store')
    expect(status.isSet).toBe(true)
    expect(status.storeReference).toBe('sales/crm#token')
    expect(JSON.stringify(status)).not.toContain('operator-token')
  })

  test('is read from the environment, and may be unset, when no store is set', () => {
    const status = statusOf(declaration)
    expect(status.source).toBe('unset')
    expect(status.storeReference).toBeUndefined()
  })
})

describe('buildEnvVarStatuses — the places, in the reader’s nouns', () => {
  const app = {
    name: 'unit-env-app',
    env: [{ key: 'TOKEN' }],
    tables: [
      {
        name: 'orders',
        webhooks: [
          { name: 'relay', auth: { token: '$env.TOKEN' } },
          { name: 'mirror', auth: { token: '$env.TOKEN' } },
        ],
      },
    ],
    connections: [{ name: 'crm', props: { clientSecret: '$env.TOKEN' } }],
  } as unknown as App

  test('each place keeps its stable kind, its noun inflected for the places sharing it', () => {
    const places = buildEnvVarStatuses(app, {})[0]?.usedByPlaces ?? []
    expect(places.map((place) => place.kind)).toEqual(['webhook', 'webhook', 'connection'])
    expect(places.map((place) => place.noun)).toEqual(['webhooks', 'webhooks', 'connection'])
  })

  test('in French, the nouns are French and the kinds unchanged', () => {
    const places = buildEnvVarStatuses(app, {}, 'fr')[0]?.usedByPlaces ?? []
    expect(places.map((place) => place.kind)).toEqual(['webhook', 'webhook', 'connection'])
    expect(places.map((place) => place.noun)).toEqual(['webhooks', 'webhooks', 'connexion'])
  })
})
