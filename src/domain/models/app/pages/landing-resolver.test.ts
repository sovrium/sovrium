/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { resolveLandingPath } from './landing-resolver'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'

const baseApp = {
  name: 'landing-app',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    roles: [
      { name: 'engineer', defaultLanding: '/admin' },
      {
        name: 'customer-admin',
        defaultLanding: '/portal/clients/$currentUser.assignments.clients[0]',
        pickerLanding: '/portal/select/clients',
      },
    ],
    landingPath: '/portal',
    noAccessPath: '/403',
  },
} as unknown as App

const appNoNoAccess = {
  ...baseApp,
  auth: { ...baseApp.auth!, noAccessPath: undefined },
} as unknown as App

const adminSession: SessionInfo = { userId: 'u-1', role: 'admin', isUnrestricted: true }
const customerSession: SessionInfo = {
  userId: 'u-2',
  role: 'customer-admin',
  isUnrestricted: false,
}

describe('resolveLandingPath', () => {
  test('global admin matches first bare-URL role', async () => {
    const result = await resolveLandingPath(baseApp, adminSession, async () => [])
    expect(result).toBe('/admin')
  })

  test('templated defaultLanding substitutes assignment id when count is 1', async () => {
    const result = await resolveLandingPath(baseApp, customerSession, async (_userId, table) => {
      expect(table).toBe('clients')
      return ['c1']
    })
    expect(result).toBe('/portal/clients/c1')
  })

  test('templated defaultLanding falls back to pickerLanding when count > 1', async () => {
    const result = await resolveLandingPath(baseApp, customerSession, async () => ['c1', 'c2'])
    expect(result).toBe('/portal/select/clients')
  })

  test('zero assignments + non-admin falls through to noAccessPath', async () => {
    const result = await resolveLandingPath(baseApp, customerSession, async () => [])
    expect(result).toBe('/403')
  })

  test('falls back to /403 when noAccessPath is unset', async () => {
    const result = await resolveLandingPath(appNoNoAccess, customerSession, async () => [])
    expect(result).toBe('/403')
  })

  test('walks roles in declaration order — first role with assignments wins', async () => {
    const multiRoleApp = {
      ...baseApp,
      auth: {
        ...baseApp.auth!,
        roles: [
          { name: 'engineer', defaultLanding: '/admin' },
          {
            name: 'customer-admin',
            defaultLanding: '/portal/clients/$currentUser.assignments.clients[0]',
            pickerLanding: '/portal/select/clients',
          },
          {
            name: 'customer-member',
            defaultLanding: '/portal/projects/$currentUser.assignments.projects[0]',
            pickerLanding: '/portal/select/projects',
          },
        ],
      },
    } as unknown as App

    const result = await resolveLandingPath(multiRoleApp, customerSession, async (_u, table) =>
      table === 'clients' ? ['c1'] : ['p1']
    )
    expect(result).toBe('/portal/clients/c1') // customer-admin wins (declared first)
  })

  test('multi-record without pickerLanding skips the role', async () => {
    const noPickerApp = {
      ...baseApp,
      auth: {
        ...baseApp.auth!,
        roles: [
          {
            name: 'customer-admin',
            defaultLanding: '/portal/clients/$currentUser.assignments.clients[0]',
            // no pickerLanding
          },
        ],
      },
    } as unknown as App

    const result = await resolveLandingPath(noPickerApp, customerSession, async () => ['c1', 'c2'])
    expect(result).toBe('/403')
  })

  test('non-admin does not match bare-URL role', async () => {
    const onlyBareApp = {
      ...baseApp,
      auth: {
        ...baseApp.auth!,
        roles: [{ name: 'engineer', defaultLanding: '/admin' }],
      },
    } as unknown as App

    const result = await resolveLandingPath(onlyBareApp, customerSession, async () => [])
    expect(result).toBe('/403')
  })

  test('encodes special characters in substituted assignment id', async () => {
    const result = await resolveLandingPath(baseApp, customerSession, async () => ['c 1/2'])
    expect(result).toBe('/portal/clients/c%201%2F2')
  })

  test('returns noAccessPath when auth has no roles configured', async () => {
    const emptyRolesApp = {
      ...baseApp,
      auth: { ...baseApp.auth!, roles: [] },
    } as unknown as App

    const result = await resolveLandingPath(emptyRolesApp, adminSession, async () => [])
    expect(result).toBe('/403')
  })

  test('a built-in role listed with a landing lands the accounts that hold it', async () => {
    const app = {
      ...baseApp,
      auth: {
        ...baseApp.auth!,
        roles: [
          { name: 'admin', defaultLanding: '/review' },
          { name: 'member', defaultLanding: '/my-expenses' },
        ],
      },
    } as unknown as App
    const member: SessionInfo = { userId: 'u-3', role: 'member', isUnrestricted: false }
    expect(await resolveLandingPath(app, member, async () => [])).toBe('/my-expenses')
    expect(await resolveLandingPath(app, adminSession, async () => [])).toBe('/review')
    const viewer: SessionInfo = { userId: 'u-4', role: 'viewer', isUnrestricted: false }
    expect(await resolveLandingPath(app, viewer, async () => [])).toBe('/403')
  })

  test('a custom role with a bare-URL landing lands the accounts that hold it, in their own row', async () => {
    const app = {
      ...baseApp,
      auth: {
        ...baseApp.auth!,
        landingPath: '/app',
        roles: [
          { name: 'editor', level: 30, defaultLanding: '/editor' },
          { name: 'coworker', level: 20, defaultLanding: '/varendouce' },
          { name: 'admin', defaultLanding: '/editor' },
        ],
      },
    } as unknown as App
    const coworker: SessionInfo = { userId: 'u-5', role: 'coworker', isUnrestricted: false }
    const editor: SessionInfo = { userId: 'u-6', role: 'editor', isUnrestricted: false }
    const visitor: SessionInfo = { userId: 'u-7', role: 'member', isUnrestricted: false }
    expect(await resolveLandingPath(app, coworker, async () => [])).toBe('/varendouce')
    expect(await resolveLandingPath(app, editor, async () => [])).toBe('/editor')
    expect(await resolveLandingPath(app, visitor, async () => [])).toBe('/403')
    expect(await resolveLandingPath(app, adminSession, async () => [])).toBe('/editor')
  })
})
