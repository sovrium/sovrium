/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  revealKeyHint,
  validateRevealWriteOnly,
  validateWebhookRunAs,
} from './trigger-reveal-validation'

const tables = [
  {
    name: 'apps',
    fields: [
      { name: 'sso_client_id' },
      { name: 'sso_client_secret', writeOnly: true },
      { name: 'signing_key', writeOnly: true },
    ],
  },
]

/** An app whose one webhook names `reveal`, beside `trigger`'s other settings. */
const appWith = (
  trigger: Record<string, unknown>,
  reveal: readonly string[] = ['apps.sso_client_secret']
) => ({
  tables,
  automations: [
    {
      name: 'node-desired-state',
      triggers: [{ type: 'webhook', revealWriteOnly: reveal, ...trigger }],
    },
  ],
})

const machineSession = { auth: { type: 'session', requiredRole: 'node' } }

describe('validateRevealWriteOnly — who may receive the value', () => {
  test.each([
    ['bearer', { auth: { type: 'bearer' } }],
    ['apiKey', { auth: { type: 'apiKey' } }],
    ['session with a requiredRole', machineSession],
  ])('accepts a webhook authenticating a machine: %s', (_, trigger) => {
    expect(validateRevealWriteOnly(appWith(trigger))).toBe(true)
  })

  test.each([
    ['no auth', {}, 'authenticates a machine'],
    ['session without a role', { auth: { type: 'session' } }, 'requiredRole'],
    [
      'session requiring the sign-up role',
      { auth: { type: 'session', requiredRole: 'member' } },
      'defaultRole',
    ],
    ['hmac', { auth: { type: 'hmac' } }, "'hmac'"],
    ['basic', { auth: { type: 'basic' } }, "'basic'"],
    ['projectKey', { auth: { type: 'projectKey' } }, "'projectKey'"],
    ['respondImmediately', { ...machineSession, respondImmediately: true }, 'respondImmediately'],
  ])('refuses %s, naming the automation, the option and the cause', (_, trigger, cause) => {
    const verdict = validateRevealWriteOnly(appWith(trigger))
    expect(verdict).toContain("Automation 'node-desired-state'")
    expect(verdict).toContain('revealWriteOnly')
    expect(verdict).toContain(cause)
  })
})

/** A session webhook requiring `role`, in an app whose sign-ups receive `defaultRole`. */
const requiring = (role: string, defaultRole: string) => ({
  ...appWith({ auth: { type: 'session', requiredRole: role } }),
  auth: { defaultRole },
})

describe('validateRevealWriteOnly — the sign-up role', () => {
  test("refuses the app's own defaultRole and accepts member once sign-ups receive another", () => {
    expect(validateRevealWriteOnly(requiring('viewer', 'viewer'))).toContain("role 'viewer'")
    expect(validateRevealWriteOnly(requiring('member', 'viewer'))).toBe(true)
  })
})

describe('validateRevealWriteOnly — what it names', () => {
  test('accepts every write-only field of a table of the app', () => {
    const app = appWith(machineSession, ['apps.sso_client_secret', 'apps.signing_key'])
    expect(validateRevealWriteOnly(app)).toBe(true)
  })

  test.each([
    ['apps.sso_client_id', /'apps\.sso_client_id' is not a write-only field/],
    ['apps.sso_client_secrets', /'apps\.sso_client_secrets'.*does not exist in table 'apps'/],
    ['billing.sso_client_secret', /'billing\.sso_client_secret'.*table 'billing'/],
    ['sso_client_secret', /'sso_client_secret' must name a field as table\.field/],
  ])('refuses %s, naming the entry', (entry, message) => {
    expect(validateRevealWriteOnly(appWith(machineSession, [entry]))).toMatch(message)
  })

  test('reports the first bad entry of a list', () => {
    const app = appWith(machineSession, ['apps.sso_client_secret', 'apps.slug', 'apps.nope'])
    expect(validateRevealWriteOnly(app)).toContain("'apps.slug'")
  })
})

describe('validateRevealWriteOnly — what it ignores', () => {
  test('a webhook without the option, a non-webhook trigger and an app without automations', () => {
    expect(
      validateRevealWriteOnly({
        tables,
        automations: [{ name: 'a', triggers: [{ type: 'webhook' }] }],
      })
    ).toBe(true)
    expect(
      validateRevealWriteOnly({
        tables,
        automations: [{ name: 'a', triggers: [{ type: 'cron', revealWriteOnly: ['x.y'] }] }],
      })
    ).toBe(true)
    expect(validateRevealWriteOnly({})).toBe(true)
  })
})

/** An app whose one manual trigger carries `trigger` and names `reveal`. */
const manualWith = (
  trigger: Record<string, unknown>,
  reveal: readonly string[] = ['apps.sso_client_secret']
) => ({
  tables,
  automations: [
    { name: 'back-up', triggers: [{ type: 'manual', revealWriteOnly: reveal, ...trigger }] },
  ],
})

describe('validateRevealWriteOnly — a manual trigger', () => {
  test('accepts the option beside a declared requiredRole', () => {
    expect(validateRevealWriteOnly(manualWith({ requiredRole: 'admin' }))).toBe(true)
  })

  test('refuses it without requiredRole, naming the automation, the option and the role', () => {
    const verdict = validateRevealWriteOnly(manualWith({}))
    expect(verdict).toContain("Automation 'back-up'")
    expect(verdict).toContain('revealWriteOnly')
    expect(verdict).toContain('requiredRole')
  })

  test('refuses an entry that is not a write-only field', () => {
    const app = manualWith({ requiredRole: 'admin' }, ['apps.sso_client_id'])
    expect(validateRevealWriteOnly(app)).toMatch(/'apps\.sso_client_id' is not a write-only field/)
  })
})

describe('revealKeyHint', () => {
  const document = { automations: [{ name: 'nightly' }, { name: 'back-up' }] }

  test('names the automation of a trigger that refused the key', () => {
    const hint = revealKeyHint('automations[1].trigger', 'cron', 'revealWriteOnly', { document })
    expect(hint).toContain("Automation 'back-up'")
    expect(hint).toContain('cron')
  })

  test('reads a trigger of a list too, and falls back to the path without a name', () => {
    expect(
      revealKeyHint('automations[0].triggers[2]', 'cron', 'revealWriteOnly', { document })
    ).toContain("Automation 'nightly'")
    expect(revealKeyHint('automations[3].trigger', 'cron', 'revealWriteOnly')).toContain(
      'automations[3].trigger'
    )
  })

  test('says nothing about another key or another node', () => {
    expect(revealKeyHint('automations[0].trigger', 'cron', 'expression')).toBeUndefined()
    expect(revealKeyHint('tables[0]', undefined, 'revealWriteOnly')).toBeUndefined()
  })
})

/** An app whose one webhook declares `auth`, its sign-up role `defaultRole`. */
const appRunningAs = (auth: Record<string, unknown>, defaultRole?: string) => ({
  ...(defaultRole === undefined ? {} : { auth: { defaultRole } }),
  automations: [{ name: 'node-report', triggers: [{ type: 'webhook', auth }] }],
})

describe('validateWebhookRunAs', () => {
  test('runAs system beside a session webhook requiring a dedicated role is accepted', () => {
    expect(
      validateWebhookRunAs(appRunningAs({ type: 'session', requiredRole: 'node', runAs: 'system' }))
    ).toBe(true)
  })

  test('a webhook without runAs is not judged', () => {
    expect(validateWebhookRunAs(appRunningAs({ type: 'bearer' }))).toBe(true)
  })

  test.each([
    ['no requiredRole', { type: 'session', runAs: 'system' }, 'requiredRole'],
    ['the sign-up role', { type: 'session', requiredRole: 'member', runAs: 'system' }, 'member'],
    ['a bearer webhook', { type: 'bearer', runAs: 'system' }, "'bearer'"],
    ['no auth type', { runAs: 'system' }, "'none'"],
  ])('runAs system with %s is refused, naming the automation and runAs', (_, auth, needle) => {
    const verdict = validateWebhookRunAs(appRunningAs(auth))
    expect(verdict).toContain("Automation 'node-report'")
    expect(verdict).toContain('runAs')
    expect(verdict).toContain(needle)
  })

  test('the sign-up role is read from auth.defaultRole', () => {
    const auth = { type: 'session', requiredRole: 'client', runAs: 'system' }
    expect(validateWebhookRunAs(appRunningAs(auth, 'client'))).toContain("'client'")
    expect(validateWebhookRunAs(appRunningAs(auth))).toBe(true)
  })
})

/** The app with a form whose password question writes `apps.sso_client_secret`. */
const withPasswordForm = (reveal: readonly string[]) => ({
  ...appWith({ auth: { type: 'bearer' } }, reveal),
  forms: [
    {
      name: 'sso-setup',
      submitTo: { table: 'apps', mapping: { secret: 'sso_client_secret' } },
      fields: [{ kind: 'standalone', name: 'secret', inputType: 'password' }],
    },
  ],
})

describe('validateRevealWriteOnly — a password question’s column', () => {
  test('refuses an entry naming a column a password question writes', () => {
    expect(validateRevealWriteOnly(withPasswordForm(['apps.sso_client_secret']))).toBe(
      "Automation 'node-desired-state': revealWriteOnly names 'apps.sso_client_secret', which password question 'secret' of form 'sso-setup' writes; a password is never read back"
    )
  })

  test('accepts an entry naming another write-only column', () => {
    expect(validateRevealWriteOnly(withPasswordForm(['apps.signing_key']))).toBe(true)
  })
})
