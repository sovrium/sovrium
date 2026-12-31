/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  VISITOR_AUDIENCE,
  audienceReadsField,
  audienceReadsTable,
  declaredAudienceRoles,
  defaultReadAudience,
  resolveReadAudience,
} from './read-audience-service'
import type { App } from '@/domain/models/app'

const tables = [
  {
    id: 1,
    name: 'tasks',
    fields: [
      { id: 1, name: 'title', type: 'single-line-text', required: true },
      { id: 2, name: 'margin_note', type: 'long-text' },
      { id: 3, name: 'owner_email', type: 'email' },
    ],
    permissions: {
      read: ['admin', 'member'],
      fields: [
        { field: 'margin_note', read: ['admin'] },
        { field: 'owner_email', read: 'authenticated' },
      ],
    },
  },
  {
    id: 2,
    name: 'payroll_runs',
    fields: [{ id: 1, name: 'period', type: 'single-line-text' }],
    permissions: { read: ['admin'] },
  },
  {
    id: 3,
    name: 'catalogue',
    fields: [
      { id: 1, name: 'product', type: 'single-line-text' },
      { id: 2, name: 'supplier_email', type: 'email' },
    ],
    permissions: {
      read: 'all',
      fields: [{ field: 'supplier_email', read: 'authenticated' }],
    },
  },
]

const withAuth = {
  name: 'atelier',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables,
} as unknown as App

const withoutAuth = { name: 'site', tables } as unknown as App

describe('defaultReadAudience', () => {
  test('is the default role on an app with auth, member unless it says otherwise', () => {
    expect(defaultReadAudience(withAuth)).toEqual({ kind: 'role', role: 'member' })
    const viewerDefault = {
      ...withAuth,
      auth: { ...withAuth.auth, defaultRole: 'viewer' },
    } as unknown as App
    expect(defaultReadAudience(viewerDefault)).toEqual({ kind: 'role', role: 'viewer' })
  })

  test('is the visitor on an app with no auth', () => {
    expect(defaultReadAudience(withoutAuth)).toEqual(VISITOR_AUDIENCE)
  })
})

describe('resolveReadAudience', () => {
  test('reads all as the visitor and a declared role as itself', () => {
    expect(resolveReadAudience(withAuth, 'all')).toEqual(VISITOR_AUDIENCE)
    expect(resolveReadAudience(withAuth, 'admin')).toEqual({ kind: 'role', role: 'admin' })
  })

  test('answers nothing for a role the app does not declare', () => {
    expect(resolveReadAudience(withAuth, 'accountant')).toBeUndefined()
    expect(declaredAudienceRoles(withAuth)).toContain('member')
    expect(resolveReadAudience(withoutAuth, 'admin')).toBeUndefined()
    expect(declaredAudienceRoles(withoutAuth)).toEqual([])
  })
})

describe('audienceReadsTable', () => {
  test('a member reads the tables open to members and to everyone, never an admin-only one', () => {
    const member = { kind: 'role', role: 'member' } as const
    expect(audienceReadsTable(withAuth, 'tasks', member)).toBe(true)
    expect(audienceReadsTable(withAuth, 'catalogue', member)).toBe(true)
    expect(audienceReadsTable(withAuth, 'payroll_runs', member)).toBe(false)
    expect(audienceReadsTable(withAuth, 'payroll_runs', { kind: 'role', role: 'admin' })).toBe(true)
  })

  test('the visitor reads only a table opened to all, with auth or without', () => {
    for (const app of [withAuth, withoutAuth]) {
      expect(audienceReadsTable(app, 'catalogue', VISITOR_AUDIENCE)).toBe(true)
      expect(audienceReadsTable(app, 'tasks', VISITOR_AUDIENCE)).toBe(false)
    }
  })
})

describe('audienceReadsField', () => {
  test('follows the field rules for a role', () => {
    const member = { kind: 'role', role: 'member' } as const
    expect(audienceReadsField(withAuth, 'tasks', 'title', member)).toBe(true)
    expect(audienceReadsField(withAuth, 'tasks', 'margin_note', member)).toBe(false)
    expect(audienceReadsField(withAuth, 'tasks', 'owner_email', member)).toBe(true)
    expect(
      audienceReadsField(withAuth, 'tasks', 'margin_note', { kind: 'role', role: 'admin' })
    ).toBe(true)
  })

  test('a field open to signed-in people is not the visitor', () => {
    expect(audienceReadsField(withAuth, 'catalogue', 'product', VISITOR_AUDIENCE)).toBe(true)
    expect(audienceReadsField(withAuth, 'catalogue', 'supplier_email', VISITOR_AUDIENCE)).toBe(
      false
    )
  })
})
