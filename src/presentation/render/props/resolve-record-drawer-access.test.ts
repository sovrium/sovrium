/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  applyDrawerFieldAccess,
  DRAWER_FIELD_ACCESS_KEY,
  DRAWER_HOST_KEY,
  markDrawerFieldAccess,
  readDrawerFieldAccess,
  unreadableTableFields,
} from './resolve-record-drawer-access'
import type { App } from '@/domain/models/app'
import type { Component } from '@/domain/models/app/pages/components'

const app = {
  name: 'claims',
  tables: [
    {
      id: 1,
      name: 'claims',
      fields: [
        { id: 1, name: 'description', type: 'single-line-text' },
        { id: 2, name: 'cost_centre', type: 'single-line-text' },
        { id: 3, name: 'audit_note', type: 'long-text' },
      ],
      permissions: {
        fields: [
          { field: 'audit_note', read: ['admin'], write: ['admin'] },
          { field: 'cost_centre', write: ['admin'] },
        ],
      },
    },
  ],
} as unknown as App

const drawer = {
  type: 'sheet',
  dataSource: { table: 'claims' },
  props: { title: 'Claim' },
} as unknown as Component

const stampOf = (component: Component | undefined) =>
  (component as unknown as { props?: Record<string, unknown> } | undefined)?.props?.[
    DRAWER_FIELD_ACCESS_KEY
  ]

describe('markDrawerFieldAccess', () => {
  test('stamps the fields a member may not read and may not write', () => {
    const [marked] = markDrawerFieldAccess([drawer], app, { userId: 'u1', role: 'member' })
    expect(stampOf(marked)).toEqual({
      unreadable: ['audit_note'],
      unwritable: ['cost_centre', 'audit_note'],
    })
  })

  test('leaves the drawer untouched for an admin', () => {
    expect(stampOf(markDrawerFieldAccess([drawer], app, { userId: 'u1', role: 'admin' })[0])).toBe(
      undefined
    )
  })

  test('stamps the fields an anonymous reader may not read, and no write mark', () => {
    expect(stampOf(markDrawerFieldAccess([drawer], app, undefined)[0])).toEqual({
      unreadable: ['audit_note'],
      unwritable: [],
    })
  })

  test('reaches a drawer nested in children', () => {
    const section = { type: 'section', children: [drawer] } as unknown as Component
    const [marked] = markDrawerFieldAccess([section], app, { userId: 'u1', role: 'member' })
    const [nested] = (marked as unknown as { children: Component[] }).children
    expect(stampOf(nested)).toBeDefined()
  })
})

const hostOf = (component: Component | undefined) =>
  (component as unknown as { props?: Record<string, unknown> } | undefined)?.props?.[
    DRAWER_HOST_KEY
  ]

describe('markDrawerFieldAccess host facts on a mounted console', () => {
  // The console renders from its own preset, which declares no `auth`; the
  // operator's app, which does, is the host.
  const preset = { name: 'console', tables: app.tables } as unknown as App
  const operator = {
    ...app,
    auth: { strategies: [{ type: 'emailAndPassword' }], scopeTables: ['claims'] },
  } as unknown as App
  test('answers a console caller as a signed-in admin, not as the open app’s anyone', () => {
    const [marked] = markDrawerFieldAccess([drawer], preset, undefined, {
      capabilities: ['admin-console', 'administer-accounts'],
      hostApp: operator,
    })
    expect(hostOf(marked)).toEqual({ console: { admin: true }, scoped: true })
  })

  test('reads scope tables from the host app, never the rendering one', () => {
    const [marked] = markDrawerFieldAccess([drawer], preset, undefined, { hostApp: preset })
    expect(hostOf(marked)).toEqual({ mode: 'open' })
  })

  test('decides a console admin’s field access for her role on the host app, never as anonymous', () => {
    const [marked] = markDrawerFieldAccess([drawer], preset, undefined, {
      capabilities: ['admin-console', 'administer-accounts'],
      hostApp: operator,
      fieldReader: { role: 'admin', groups: [] },
    })
    expect(stampOf(marked)).toBeUndefined()
  })

  test('still withholds from a console reader a field whose rule does not name her role', () => {
    const [marked] = markDrawerFieldAccess([drawer], preset, undefined, {
      capabilities: ['admin-console'],
      hostApp: operator,
      fieldReader: { role: 'admin-viewer', groups: [] },
    })
    expect(stampOf(marked)).toEqual({
      unreadable: ['audit_note'],
      unwritable: ['cost_centre', 'audit_note'],
    })
  })
})

const withAuth = (passkeys?: { readonly requireForAdmin: boolean }) =>
  ({
    ...app,
    auth: {
      strategies: [{ type: 'emailAndPassword' }],
      ...(passkeys === undefined ? {} : { passkeys }),
    },
  }) as unknown as App

const factsOf = (host: App, session: { role: string; signInMethod?: string }) =>
  hostOf(markDrawerFieldAccess([drawer], host, { userId: 'u1', ...session })[0])

describe('markDrawerFieldAccess marks who administers the app', () => {
  test('an admin, and never a member', () => {
    expect(factsOf(withAuth(), { role: 'admin' })).toEqual({ administers: true })
    expect(factsOf(withAuth(), { role: 'member' })).toEqual({})
  })

  test('only with her passkey where the app requires one', () => {
    const guarded = withAuth({ requireForAdmin: true })
    expect(factsOf(guarded, { role: 'admin' })).toEqual({})
    expect(factsOf(guarded, { role: 'admin', signInMethod: 'passkey' })).toEqual({
      administers: true,
    })
  })
})

describe('applyDrawerFieldAccess', () => {
  test('drops an unreadable entry and marks an unwritable one read-only', () => {
    const access = readDrawerFieldAccess({
      [DRAWER_FIELD_ACCESS_KEY]: { unreadable: ['audit_note'], unwritable: ['cost_centre'] },
    })
    expect(
      applyDrawerFieldAccess(
        [{ name: 'description' }, { name: 'cost_centre' }, { name: 'audit_note' }],
        access
      )
    ).toEqual([{ name: 'description' }, { name: 'cost_centre', readOnly: true }])
  })

  test('returns the entries unchanged without a stamp', () => {
    const entries = [{ name: 'description' }]
    expect(applyDrawerFieldAccess(entries, readDrawerFieldAccess({}))).toBe(entries)
  })
})

describe('unreadableTableFields', () => {
  test('lists the fields a member and an anonymous reader may not read, and none for an admin', () => {
    expect(unreadableTableFields(app, { userId: 'u1', role: 'member' })).toEqual({
      claims: ['audit_note'],
    })
    expect(unreadableTableFields(app, undefined)).toEqual({ claims: ['audit_note'] })
    expect(unreadableTableFields(app, { userId: 'u1', role: 'admin' })).toEqual({})
  })

  test('a field kept to signed-in readers is one a visitor may not read, with sign-in or without', () => {
    const [claims] = app.tables!
    const visited = {
      name: 'claims',
      tables: [
        {
          ...claims,
          permissions: {
            read: 'all',
            fields: [{ field: 'cost_centre', read: 'authenticated', write: 'all' }],
          },
        },
      ],
    } as unknown as App
    expect(unreadableTableFields(visited, undefined)).toEqual({ claims: ['cost_centre'] })
    const [marked] = markDrawerFieldAccess([drawer], visited, undefined)
    expect(stampOf(marked)).toEqual({ unreadable: ['cost_centre'], unwritable: [] })
    const signIn = {
      ...visited,
      auth: { strategies: [{ type: 'emailAndPassword' }] },
    } as unknown as App
    expect(unreadableTableFields(signIn, undefined)).toEqual({ claims: ['cost_centre'] })
    expect(stampOf(markDrawerFieldAccess([drawer], signIn, undefined)[0])).toEqual({
      unreadable: ['cost_centre'],
      unwritable: [],
    })
    expect(unreadableTableFields(signIn, { userId: 'u1', role: 'member' })).toEqual({})
    const mounted = { ...visited, mountBasePath: '/_admin' } as App
    expect(unreadableTableFields(mounted, undefined)).toEqual({})
  })
})
