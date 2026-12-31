/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  envReferenceLocations,
  undeclaredEnvReferenceRefusals,
  validateAllEnvReferences as validateDeclaredApp,
  type AppForEnvReferenceValidation,
} from './env-reference-validation'

/** The rule reads any configuration shape; the fixtures below are partial apps. */
const validateAllEnvReferences = (app: unknown): true | string =>
  validateDeclaredApp(app as AppForEnvReferenceValidation)

const appWithAuth = (
  auth: { type: string; secret?: string; key?: string; token?: string },
  env?: ReadonlyArray<{ key: string }>
) => ({
  ...(env === undefined ? {} : { env }),
  tables: [{ name: 'orders', webhooks: [{ name: 'relay', auth }] }],
})

describe('validateAllEnvReferences', () => {
  test('accepts a reference to a declared variable', () => {
    expect(
      validateAllEnvReferences(
        appWithAuth({ type: 'bearer', token: '$env.BILLING_TOKEN' }, [{ key: 'BILLING_TOKEN' }])
      )
    ).toBe(true)
  })

  test('refuses an undeclared variable and names where it is and where to declare it', () => {
    expect(validateAllEnvReferences(appWithAuth({ type: 'hmac', secret: '$env.MISSING' }))).toBe(
      "Table 'orders' webhook 'relay' auth.secret references $env.MISSING, a variable the app does not declare — declare MISSING in app.env"
    )
  })

  test('finds a reference embedded in a longer string', () => {
    const refused = validateAllEnvReferences(
      appWithAuth({ type: 'apiKey', key: 'prefix-$env.API_KEY' }, [{ key: 'OTHER' }])
    )
    expect(refused).toContain('declare API_KEY in app.env')
  })

  test('accepts literal credentials and webhooks without auth', () => {
    expect(validateAllEnvReferences(appWithAuth({ type: 'bearer', token: 'tok' }))).toBe(true)
    expect(validateAllEnvReferences({ tables: [{ name: 't', webhooks: [{ name: 'w' }] }] })).toBe(
      true
    )
  })

  test('reaches a connection prop, a link password and a nested action', () => {
    expect(
      validateAllEnvReferences({
        connections: [{ name: 'crm', type: 'bearer', props: { token: '$env.CRM_TOKEN' } }],
      })
    ).toBe(
      "Connection 'crm' props.token references $env.CRM_TOKEN, a variable the app does not declare — declare CRM_TOKEN in app.env"
    )
    expect(
      validateAllEnvReferences({ links: [{ slug: 'deck', password: '$env.DECK_PASSWORD' }] })
    ).toContain("Link 'deck' password references $env.DECK_PASSWORD")
    expect(
      validateAllEnvReferences({
        automations: [
          {
            name: 'fan-out',
            actions: [
              {
                name: 'each',
                props: { actions: [{ name: 'push', props: { url: '$env.PUSH_URL' } }] },
              },
            ],
          },
        ],
      })
    ).toContain(
      "Automation 'fan-out' action 'each' props action 'push' props.url references $env.PUSH_URL"
    )
  })

  test('names an unnamed list entry by its position', () => {
    expect(validateAllEnvReferences({ hosts: [{ url: '$env.HOST' }] })).toContain(
      'Hosts[0].url references $env.HOST'
    )
    expect(validateAllEnvReferences({ hosts: ['$env.HOST'] })).toContain(
      'Hosts[0] references $env.HOST'
    )
  })

  test('reports the first undeclared reference in document order', () => {
    expect(
      validateAllEnvReferences({
        env: [{ key: 'FIRST' }],
        automations: [
          { name: 'a', actions: [{ name: 'x', props: { a: '$env.FIRST $env.SECOND' } }] },
        ],
        links: [{ slug: 'l', password: '$env.THIRD' }],
      })
    ).toContain('declare SECOND in app.env')
  })

  test('leaves other dollar tokens alone', () => {
    expect(
      validateAllEnvReferences({
        automations: [
          {
            name: 'a',
            actions: [
              { name: 'x', props: { owner: '$currentUser', day: '$today', to: '$target' } },
            ],
          },
        ],
      })
    ).toBe(true)
  })

  test('does not read a declaration default as a reference', () => {
    expect(validateAllEnvReferences({ env: [{ key: 'UPSTREAM', default: '$env.DISPATCH' }] })).toBe(
      true
    )
  })

  test('ignores a lowercase name that is not a variable key', () => {
    expect(validateAllEnvReferences({ pages: [{ name: 'p', text: 'see $env.lower' }] })).toBe(true)
  })

  test('survives a configuration object that points back at itself', () => {
    const looping: Record<string, unknown> = { name: 'loop', props: { url: '$env.SELF_URL' } }
    Reflect.set(looping, 'self', looping)
    expect(validateAllEnvReferences({ automations: [looping] })).toContain('declare SELF_URL')
  })
})

/** An app whose one step, inside a loop, runs `code`. */
const appRunning = (code: string) => ({
  automations: [
    {
      name: 'book',
      actions: [
        {
          name: 'each',
          type: 'loop',
          props: { actions: [{ name: 'sign', type: 'code', props: { code } }] },
        },
      ],
    },
  ],
})

describe('validateAllEnvReferences: a variable the server keeps for itself', () => {
  const ADVICE =
    "a variable the server keeps for itself — declare a variable under a name of the app's own in app.env, set it to the value the app needs, and read that one"

  test('refuses a read, declared or not, naming the place, the variable and the fix', () => {
    const connections = [{ name: 'carrier', props: { token: '$env.SMTP_PASS' } }]
    const refusal = `Connection 'carrier' props.token reads $env.SMTP_PASS, ${ADVICE}`
    expect(validateAllEnvReferences({ connections })).toBe(refusal)
    expect(validateAllEnvReferences({ connections, env: [{ key: 'SMTP_PASS' }] })).toBe(refusal)
  })

  test('refuses a read inside an expression and inside a longer string', () => {
    for (const text of ['{{uppercase $env.AI_API_KEY}}', 'key-$env.AI_API_KEY-end']) {
      expect(validateAllEnvReferences({ pages: [{ name: 'home', text }] }), text).toBe(
        `Page 'home' text reads $env.AI_API_KEY, ${ADVICE}`
      )
    }
  })

  test('accepts a declaration nothing reads, and reads of settings and of the app own names', () => {
    expect(validateAllEnvReferences({ env: [{ key: 'SMTP_PASS' }] })).toBe(true)
    const env = [{ key: 'AI_MODEL' }, { key: 'OPENAI_API_KEY' }]
    const text = '$env.AI_MODEL $env.OPENAI_API_KEY'
    expect(validateAllEnvReferences({ env, pages: [{ name: 'home', text }] })).toBe(true)
  })

  test('refuses a code step reading one from its context, whatever it calls it', () => {
    for (const code of [
      'async function execute(context) { return context.env.DATABASE_URL }',
      'async function execute(ctx: CodeContext) { return ctx.env.DATABASE_URL }',
      'async function execute({ env }) { return env.DATABASE_URL }',
    ]) {
      expect(validateAllEnvReferences(appRunning(code)), code).toBe(
        `Automation 'book' action 'each' props action 'sign' props.code reads env.DATABASE_URL, ${ADVICE}`
      )
    }
  })

  test('leaves the env of another object, a longer name and text outside a code step alone', () => {
    for (const code of [
      'async function execute(context) { return context.inputData.env.DATABASE_URL }',
      'async function execute(context) { return other.env.DATABASE_URL }',
      'async function execute(context) { return context.env.DATABASE_URL_LABEL }',
    ]) {
      expect(validateAllEnvReferences(appRunning(code)), code).toBe(true)
    }
    expect(
      validateAllEnvReferences({ pages: [{ name: 'help', text: 'Set env.DATABASE_URL first' }] })
    ).toBe(true)
  })
})

describe('undeclaredEnvReferenceRefusals', () => {
  test('names an undeclared variable in a configuration not yet decoded', () => {
    const [refusal] = undeclaredEnvReferenceRefusals({
      env: [{ key: 'KNOWN' }],
      automations: [{ name: 'a', actions: [{ name: 'b', props: { url: '$env.MISSING' } }] }],
    })
    expect(refusal).toContain("Automation 'a' action 'b' props.url references $env.MISSING")
  })

  test('answers nothing when every reference is declared, or for a value that is no object', () => {
    expect(
      undeclaredEnvReferenceRefusals({ env: [{ key: 'KNOWN' }], pages: [{ text: '$env.KNOWN' }] })
    ).toEqual([])
    expect(undeclaredEnvReferenceRefusals(undefined)).toEqual([])
  })

  test('reads an env that is not a list as declaring nothing', () => {
    expect(
      undeclaredEnvReferenceRefusals({ env: { KNOWN: 'x' }, pages: [{ text: '$env.KNOWN' }] })
    ).toHaveLength(1)
  })
})

describe('envReferenceLocations', () => {
  const app = {
    env: [{ key: 'TOKEN', default: '$env.TOKEN' }, { key: 'SECRET' }, { key: 'UNUSED' }],
    tables: [
      {
        name: 'orders',
        webhooks: [
          { name: 'billing', auth: { type: 'bearer', token: '$env.TOKEN' } },
          { name: 'ledger', auth: { type: 'bearer', token: '$env.TOKEN-$env.TOKEN' } },
        ],
      },
    ],
    connections: [{ name: 'crm', props: { clientSecret: '$env.SECRET' } }],
  }

  test('names every place a variable is referenced, in document order, worded as validate words it', () => {
    const locations = envReferenceLocations(app)
    expect(locations.get('TOKEN')).toEqual([
      "Table 'orders' webhook 'billing' auth.token",
      "Table 'orders' webhook 'ledger' auth.token",
    ])
    expect(locations.get('SECRET')).toEqual(["Connection 'crm' props.clientSecret"])
  })

  test('does not walk app.env, and gives an unreferenced variable no entry', () => {
    const locations = envReferenceLocations({ env: app.env })
    expect(locations.size).toBe(0)
    expect(envReferenceLocations(app).has('UNUSED')).toBe(false)
  })
})
