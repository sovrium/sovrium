/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { resolvePresencePage } from './page-presence-access-service'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'

const intranet = {
  name: 'studio-intranet',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  pages: [
    { name: 'Home', path: '/', components: [] },
    { name: 'Payroll', path: '/payroll', access: ['admin'], presence: true, components: [] },
    {
      name: 'Handbook',
      path: '/handbook',
      access: { require: 'authenticated' },
      presence: true,
      components: [],
    },
    { name: 'Order', path: '/orders/:id', presence: true, components: [] },
  ],
} as unknown as App

const member: SessionInfo = { userId: 'theo', role: 'member' }
const admin: SessionInfo = { userId: 'ines', role: 'admin' }

describe('resolvePresencePage', () => {
  test('answers the page for a caller its access admits', () => {
    expect(resolvePresencePage(intranet, '/handbook', member)?.page.name).toBe('Handbook')
    expect(resolvePresencePage(intranet, '/payroll', admin)?.page.name).toBe('Payroll')
  })

  test('refuses a page whose access does not admit the caller', () => {
    expect(resolvePresencePage(intranet, '/payroll', member)).toBeUndefined()
    expect(resolvePresencePage(intranet, '/handbook', undefined)).toBeUndefined()
  })

  test('refuses a page that does not declare presence', () => {
    expect(resolvePresencePage(intranet, '/', admin)).toBeUndefined()
  })

  test('refuses a path that is no page', () => {
    expect(resolvePresencePage(intranet, '/salary-review-2027', admin)).toBeUndefined()
  })

  test('carries the route parameters of a parameterised page', () => {
    expect(resolvePresencePage(intranet, '/orders/42', member)?.params).toEqual({ id: '42' })
  })
})
