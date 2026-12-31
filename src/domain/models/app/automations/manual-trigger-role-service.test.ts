/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  declaresItsStarters,
  holdsRequiredRole,
  mayPressPageAutomation,
  mayRunManualAutomation,
  mayStartAutomationByName,
  triggerPermissionAdmits,
  usesUserScopedConnection,
} from './manual-trigger-role-service'
import type { App } from '@/domain/models/app'

/**
 * Build a minimal App-shaped test fixture. The predicate only inspects
 * `connections` and `automation.actions[*].props.connection`, so the rest
 * is filled with stub values to satisfy the type without exercising any
 * other code path.
 */
const makeApp = (
  connections: ReadonlyArray<Record<string, unknown>>,
  actions: ReadonlyArray<Record<string, unknown>>
): { app: App; automation: NonNullable<App['automations']>[number] } => {
  const automation = {
    name: 'test-automation',
    enabled: true,
    triggers: [{ type: 'manual' }],
    actions,
  } as unknown as NonNullable<App['automations']>[number]
  const app = {
    name: 'test-app',
    connections,
    automations: [automation],
  } as unknown as App
  return { app, automation }
}

describe('usesUserScopedConnection (mixed-scope safety)', () => {
  test('returns false when app has no connections', () => {
    const { app, automation } = makeApp([], [{ type: 'http', operator: 'request', props: {} }])
    expect(usesUserScopedConnection(automation, app)).toBe(false)
  })

  test('returns false when automation has no connection-bound actions', () => {
    const { app, automation } = makeApp(
      [
        {
          name: 'api',
          type: 'oauth2',
          props: { clientId: 'x', clientSecret: 'y', scope: 'user' },
        },
      ],
      [
        { type: 'state', operator: 'set', props: { key: 'foo', value: 'bar' } },
        { type: 'log', operator: 'info', props: { message: 'hello' } },
      ]
    )
    expect(usesUserScopedConnection(automation, app)).toBe(false)
  })

  // ─── (a) all-app scope ─────────────────────────────────────────────────────
  test('all-app oauth2 connections → admin required (returns false)', () => {
    const { app, automation } = makeApp(
      [
        { name: 'app-api', type: 'oauth2', props: { clientId: 'x', clientSecret: 'y' } }, // implicit 'app'
        {
          name: 'explicit-app',
          type: 'oauth2',
          props: { clientId: 'x', clientSecret: 'y', scope: 'app' },
        },
      ],
      [
        { type: 'http', operator: 'request', props: { connection: 'app-api', url: 'https://x' } },
        {
          type: 'http',
          operator: 'request',
          props: { connection: 'explicit-app', url: 'https://y' },
        },
      ]
    )
    expect(usesUserScopedConnection(automation, app)).toBe(false)
  })

  test('non-oauth2 connection (apiKey) is implicitly app-scoped → admin required', () => {
    const { app, automation } = makeApp(
      [{ name: 'svc', type: 'apiKey', props: { key: '$env.K' } }],
      [{ type: 'http', operator: 'request', props: { connection: 'svc', url: 'https://x' } }]
    )
    expect(usesUserScopedConnection(automation, app)).toBe(false)
  })

  // ─── (b) all-user scope ────────────────────────────────────────────────────
  test('all-user oauth2 connections → member sufficient (returns true)', () => {
    const { app, automation } = makeApp(
      [
        {
          name: 'user-api',
          type: 'oauth2',
          props: { clientId: 'x', clientSecret: 'y', scope: 'user' },
        },
      ],
      [{ type: 'http', operator: 'request', props: { connection: 'user-api', url: 'https://x' } }]
    )
    expect(usesUserScopedConnection(automation, app)).toBe(true)
  })

  test('multiple user-scope actions referencing different user connections → returns true', () => {
    const { app, automation } = makeApp(
      [
        {
          name: 'user-a',
          type: 'oauth2',
          props: { clientId: '1', clientSecret: '2', scope: 'user' },
        },
        {
          name: 'user-b',
          type: 'oauth2',
          props: { clientId: '3', clientSecret: '4', scope: 'user' },
        },
      ],
      [
        { type: 'http', operator: 'request', props: { connection: 'user-a', url: 'https://a' } },
        { type: 'http', operator: 'request', props: { connection: 'user-b', url: 'https://b' } },
      ]
    )
    expect(usesUserScopedConnection(automation, app)).toBe(true)
  })

  test('user-scope http action plus non-connection action (state, log) → returns true', () => {
    const { app, automation } = makeApp(
      [
        {
          name: 'user-api',
          type: 'oauth2',
          props: { clientId: 'x', clientSecret: 'y', scope: 'user' },
        },
      ],
      [
        { type: 'state', operator: 'set', props: { key: 'k', value: 'v' } },
        { type: 'http', operator: 'request', props: { connection: 'user-api', url: 'https://x' } },
        { type: 'log', operator: 'info', props: { message: 'done' } },
      ]
    )
    expect(usesUserScopedConnection(automation, app)).toBe(true)
  })

  // ─── (c) mixed scope ───────────────────────────────────────────────────────
  test('mixed app+user scope → admin required (returns false)', () => {
    const { app, automation } = makeApp(
      [
        { name: 'app-svc', type: 'oauth2', props: { clientId: 'x', clientSecret: 'y' } }, // implicit 'app'
        {
          name: 'user-svc',
          type: 'oauth2',
          props: { clientId: 'x', clientSecret: 'y', scope: 'user' },
        },
      ],
      [
        { type: 'http', operator: 'request', props: { connection: 'user-svc', url: 'https://u' } },
        { type: 'http', operator: 'request', props: { connection: 'app-svc', url: 'https://a' } },
      ]
    )
    expect(usesUserScopedConnection(automation, app)).toBe(false)
  })

  test('user-scope action plus app-scope action via apiKey → admin required (returns false)', () => {
    const { app, automation } = makeApp(
      [
        {
          name: 'user-oauth',
          type: 'oauth2',
          props: { clientId: 'x', clientSecret: 'y', scope: 'user' },
        },
        { name: 'app-key', type: 'apiKey', props: { key: '$env.K' } },
      ],
      [
        {
          type: 'http',
          operator: 'request',
          props: { connection: 'user-oauth', url: 'https://u' },
        },
        { type: 'http', operator: 'request', props: { connection: 'app-key', url: 'https://k' } },
      ]
    )
    expect(usesUserScopedConnection(automation, app)).toBe(false)
  })

  // ─── Fail-closed semantics ─────────────────────────────────────────────────
  test('unknown connection name (typo / deleted) is treated as app-scoped → returns false', () => {
    const { app, automation } = makeApp(
      [
        {
          name: 'user-api',
          type: 'oauth2',
          props: { clientId: 'x', clientSecret: 'y', scope: 'user' },
        },
      ],
      [
        { type: 'http', operator: 'request', props: { connection: 'user-api', url: 'https://x' } },
        // Reference to a non-existent connection — fail-closed: stays at admin.
        { type: 'http', operator: 'request', props: { connection: 'ghost', url: 'https://g' } },
      ]
    )
    expect(usesUserScopedConnection(automation, app)).toBe(false)
  })

  test('empty connections array on an automation with no connection actions → returns false', () => {
    const { app, automation } = makeApp([], [])
    expect(usesUserScopedConnection(automation, app)).toBe(false)
  })

  test('app with undefined connections (omitted from schema) → returns false', () => {
    const automation = {
      name: 'a',
      enabled: true,
      triggers: [{ type: 'manual' }],
      actions: [
        { type: 'http', operator: 'request', props: { connection: 'anything', url: 'https://x' } },
      ],
    } as unknown as NonNullable<App['automations']>[number]
    const app = { name: 'no-connections', automations: [automation] } as unknown as App
    expect(usesUserScopedConnection(automation, app)).toBe(false)
  })
})

const withRequiredRole = (requiredRole: string | undefined) => {
  const automation = {
    name: 'restart-queue',
    enabled: true,
    triggers: [{ type: 'manual', ...(requiredRole === undefined ? {} : { requiredRole }) }],
    actions: [],
  } as unknown as NonNullable<App['automations']>[number]
  return { automation, app: { name: 'ops', automations: [automation] } as unknown as App }
}

describe('mayRunManualAutomation', () => {
  test('the role the trigger names may run it, and admin may run anything', () => {
    const { automation, app } = withRequiredRole('viewer')
    expect(mayRunManualAutomation(automation, app, 'viewer')).toBe(true)
    expect(mayRunManualAutomation(automation, app, 'admin')).toBe(true)
  })

  test('any other role is refused, including one ranked above the requirement', () => {
    const { automation, app } = withRequiredRole('viewer')
    expect(mayRunManualAutomation(automation, app, 'member')).toBe(false)
  })

  test('an omitted requiredRole defaults to admin', () => {
    const { automation, app } = withRequiredRole(undefined)
    expect(mayRunManualAutomation(automation, app, 'member')).toBe(false)
    expect(mayRunManualAutomation(automation, app, 'admin')).toBe(true)
  })

  test('a caller with no role may run nothing', () => {
    const { automation, app } = withRequiredRole('viewer')
    expect(mayRunManualAutomation(automation, app, undefined)).toBe(false)
  })
})

/** `withRequiredRole`, in an app whose top role is the custom `engineer` (level 80). */
const withTopRole = (requiredRole: string | undefined) => {
  const { automation, app } = withRequiredRole(requiredRole)
  const roles = [
    { name: 'engineer', level: 80 },
    { name: 'staff', level: 20 },
  ]
  return { automation, app: { ...app, auth: { roles } } as unknown as App }
}

describe('holdsRequiredRole — the rule a session webhook shares', () => {
  test('a role inside an organisation is held by whoever holds it there', () => {
    const app = {} as App
    const owner = ['organization:owner', 'organization:member']
    expect(holdsRequiredRole('organization:owner', app, 'member', owner)).toBe(true)
    expect(holdsRequiredRole('organization:owner', app, 'member', ['organization:member'])).toBe(
      false
    )
    expect(holdsRequiredRole('organization:owner', app, 'member')).toBe(false)
  })

  test('the named role and an admin hold it; another role and an anonymous caller do not', () => {
    const { app } = withRequiredRole(undefined)
    expect(holdsRequiredRole('admin', app, 'admin')).toBe(true)
    expect(holdsRequiredRole('member', app, 'member')).toBe(true)
    expect(holdsRequiredRole('member', app, 'admin')).toBe(true)
    expect(holdsRequiredRole('admin', app, 'member')).toBe(false)
    expect(holdsRequiredRole('member', app, undefined)).toBe(false)
  })

  test('the app top role holds any requirement', () => {
    const { app } = withTopRole(undefined)
    expect(holdsRequiredRole('staff', app, 'engineer')).toBe(true)
    expect(holdsRequiredRole('engineer', app, 'staff')).toBe(false)
  })
})

describe('mayRunManualAutomation — the app top role is admin-equivalent', () => {
  test('the top role runs a trigger that names no role, as admin does', () => {
    const { automation, app } = withTopRole(undefined)
    expect(mayRunManualAutomation(automation, app, 'engineer')).toBe(true)
    expect(mayRunManualAutomation(automation, app, 'admin')).toBe(true)
  })

  test('the top role satisfies any named requirement', () => {
    const { automation, app } = withTopRole('staff')
    expect(mayRunManualAutomation(automation, app, 'engineer')).toBe(true)
  })

  test('a lower custom role and a member are still refused', () => {
    const { automation, app } = withTopRole(undefined)
    expect(mayRunManualAutomation(automation, app, 'staff')).toBe(false)
    expect(mayRunManualAutomation(automation, app, 'member')).toBe(false)
  })
})

/** A member-level manual trigger, narrowed (or not) by `permissions.trigger`. */
const narrowedTo = (trigger: unknown) => {
  const { automation, app } = withRequiredRole('member')
  const narrowed = {
    ...automation,
    ...(trigger === undefined ? {} : { permissions: { trigger } }),
  } as unknown as NonNullable<App['automations']>[number]
  return { automation: narrowed, app }
}

describe('mayStartAutomationByName — the trigger permission narrows, never widens', () => {
  test('an undeclared trigger permission leaves the role rule alone', () => {
    const { automation, app } = narrowedTo(undefined)
    expect(mayStartAutomationByName(automation, app, 'member')).toBe(true)
    expect(mayStartAutomationByName(automation, app, 'viewer')).toBe(false)
  })

  test('a trigger permission naming only admins refuses a member the role rule admits', () => {
    const { automation, app } = narrowedTo(['admin'])
    expect(mayStartAutomationByName(automation, app, 'member')).toBe(false)
    expect(mayStartAutomationByName(automation, app, 'admin')).toBe(true)
  })

  test('a trigger permission cannot widen past the role rule', () => {
    const { automation, app } = narrowedTo(['viewer'])
    expect(mayStartAutomationByName(automation, app, 'viewer')).toBe(false)
  })

  test('an anonymous caller and a non-manual automation are refused', () => {
    const { automation, app } = narrowedTo(undefined)
    expect(mayStartAutomationByName(automation, app, undefined)).toBe(false)
    const webhook = {
      ...automation,
      triggers: [{ type: 'webhook' }],
    } as unknown as NonNullable<App['automations']>[number]
    expect(mayStartAutomationByName(webhook, app, 'admin')).toBe(false)
  })
})

/** A manual trigger that asks for no role, with a declared `permissions.trigger` (or none). */
const startedBy = (trigger: unknown) => {
  const { automation, app } = withRequiredRole(undefined)
  const declared = {
    ...automation,
    ...(trigger === undefined ? {} : { permissions: { trigger } }),
  } as unknown as NonNullable<App['automations']>[number]
  return { automation: declared, app }
}

/** Who among a visitor, a member and an admin presses a page's button for it. */
const pressers = ({ automation, app }: ReturnType<typeof startedBy>) =>
  [undefined, 'member', 'admin'].filter((role) => mayPressPageAutomation(automation, app, role))

describe('triggerPermissionAdmits — a visitor who is not signed in', () => {
  test('`all` and an undeclared list admit her, the other rungs do not', () => {
    const admitted = [undefined, 'all', 'authenticated', ['member']].map((trigger) => {
      const { automation, app } = startedBy(trigger)
      return triggerPermissionAdmits(automation, app, undefined)
    })
    expect(admitted).toEqual([true, true, false, false])
  })

  test('`all` still starts nothing by name for her: the role rule holds', () => {
    const { automation, app } = startedBy('all')
    expect(mayStartAutomationByName(automation, app, undefined)).toBe(false)
  })
})

describe('mayPressPageAutomation — what the automation declares, and nothing it does not', () => {
  test('with no declared role, the declared list alone decides', () => {
    expect(pressers(startedBy(undefined))).toEqual([undefined, 'member', 'admin'])
    expect(pressers(startedBy('all'))).toEqual([undefined, 'member', 'admin'])
    expect(pressers(startedBy('authenticated'))).toEqual(['member', 'admin'])
    expect(pressers(startedBy(['member']))).toEqual(['member', 'admin'])
    expect(pressers(startedBy(['admin']))).toEqual(['admin'])
  })

  test('beside a declared role, both must hold', () => {
    expect(pressers(narrowedTo(undefined))).toEqual(['member', 'admin'])
    expect(pressers(narrowedTo('all'))).toEqual(['member', 'admin'])
    expect(pressers(narrowedTo(['admin']))).toEqual(['admin'])
  })

  test('a role held inside the organisation satisfies a list naming it', () => {
    const { automation, app } = startedBy(['organization:owner'])
    expect(mayPressPageAutomation(automation, app, 'member', ['organization:owner'])).toBe(true)
    expect(mayPressPageAutomation(automation, app, 'member')).toBe(false)
  })
})

describe('declaresItsStarters', () => {
  test('a declared role or a declared list does, neither does not', () => {
    expect(declaresItsStarters(startedBy(undefined).automation)).toBe(false)
    expect(declaresItsStarters(startedBy('all').automation)).toBe(true)
    expect(declaresItsStarters(narrowedTo(undefined).automation)).toBe(true)
  })
})

/** A lead intake a public form posts to, which only an admin may start by hand. */
const intake = (manualRole: string | undefined) => {
  const automation = {
    name: 'intake-lead',
    enabled: true,
    triggers: [
      { name: 'website', type: 'webhook', method: 'POST' },
      {
        name: 'operator',
        type: 'manual',
        ...(manualRole === undefined ? {} : { requiredRole: manualRole }),
      },
    ],
    actions: [],
  } as unknown as NonNullable<App['automations']>[number]
  return { automation, app: { name: 'crm', automations: [automation] } as unknown as App }
}

describe('an automation with several triggers keeps the manual one’s role rule', () => {
  test('the public webhook entry never relaxes the manual entry’s role', () => {
    const { automation, app } = intake('admin')
    expect(mayStartAutomationByName(automation, app, 'member')).toBe(false)
    expect(mayStartAutomationByName(automation, app, 'admin')).toBe(true)
  })

  test('the manual entry’s own role applies, wherever it sits in the list', () => {
    const { automation, app } = intake('member')
    expect(mayRunManualAutomation(automation, app, 'member')).toBe(true)
    expect(mayRunManualAutomation(automation, app, 'viewer')).toBe(false)
  })

  test('an omitted role on the manual entry defaults to admin', () => {
    const { automation, app } = intake(undefined)
    expect(mayRunManualAutomation(automation, app, 'member')).toBe(false)
  })

  test('an automation with no manual entry cannot be started by name', () => {
    const webhookOnly = {
      name: 'ping',
      triggers: [
        { type: 'webhook', method: 'POST' },
        { name: 'nightly', type: 'cron' },
      ],
      actions: [],
    } as unknown as NonNullable<App['automations']>[number]
    const app = { name: 'ops', automations: [webhookOnly] } as unknown as App
    expect(mayStartAutomationByName(webhookOnly, app, 'admin')).toBe(false)
  })
})
