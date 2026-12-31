/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { mayCreate, writeGateRoles } from './record-create-offer-service'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'

const tables = [
  { id: 1, name: 'orders', fields: [], permissions: { create: ['member', 'group:workshop'] } },
  { id: 2, name: 'visits', fields: [], permissions: { create: 'all' } },
]
const signedIn = {
  name: 'shop',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables,
} as unknown as App
const open = { name: 'shop', tables } as unknown as App

const as = (role: string, groups: readonly string[] = []): SessionInfo => ({
  userId: 'u1',
  role,
  groups,
})

describe('writeGateRoles', () => {
  test('names the account role first, then each group', () => {
    expect(writeGateRoles(as('viewer', ['workshop']))).toEqual(['viewer', 'group:workshop'])
    expect(writeGateRoles(undefined)).toEqual([''])
  })
})

describe('mayCreate', () => {
  test('follows the create grant of the table for a signed-in reader', () => {
    expect(mayCreate('orders', { app: signedIn, session: as('member') })).toBe(true)
    expect(mayCreate('orders', { app: signedIn, session: as('editor') })).toBe(false)
    expect(mayCreate('orders', { app: signedIn, session: undefined })).toBe(false)
  })

  test('offers a viewer no write a group would give her', () => {
    expect(mayCreate('orders', { app: signedIn, session: as('viewer', ['workshop']) })).toBe(false)
  })

  test('offers a visitor of an app with no sign-in what the table opens to everyone', () => {
    expect(mayCreate('visits', { app: open, session: undefined })).toBe(true)
    expect(mayCreate('orders', { app: open, session: undefined })).toBe(false)
  })

  test('offers nothing on a mount whose caller may not edit', () => {
    const offer = { app: signedIn, session: as('admin') }
    expect(mayCreate('orders', { ...offer, granted: new Set() })).toBe(false)
    expect(mayCreate('orders', { ...offer, granted: new Set(['edit-operations'] as const) })).toBe(
      true
    )
  })
})
