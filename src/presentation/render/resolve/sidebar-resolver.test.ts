/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { resolvePageSidebar, resolveSidebarSection } from './sidebar-resolver'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { SidebarItem } from '@/domain/models/app/pages/layout'
import type { DataSourceDb } from '@/presentation/render/resolve/data-source-contracts'

// Minimal app shell with a `projects` table and one `customer-admin` role.
const baseApp = {
  name: 'sidebar-test-app',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    roles: [{ name: 'customer-admin' }],
    scopeTables: ['projects'],
  },
  tables: [{ name: 'projects', fields: [{ name: 'name', type: 'single-line-text' }] }],
} as unknown as App

const session = (overrides: Partial<SessionInfo> = {}): SessionInfo => ({
  userId: 'u1',
  email: 'alice@example.com',
  role: 'customer-admin',
  isUnrestricted: false,
  ...overrides,
})

const item: SidebarItem = {
  dataSource: {
    table: 'projects',
    filter: [{ field: 'id', operator: 'in', value: '$currentUser.assignments.projects' }],
    sort: [{ field: 'name', direction: 'asc' }],
  },
  template: {
    label: '$record.name',
    href: '/portal/projects/$record.id',
    archivedField: 'archived',
  },
}

const itemWithActive: SidebarItem = {
  ...item,
  activeIndicator: '$currentUser.activeAssignment',
}

const makeDb = (overrides: Partial<DataSourceDb> = {}): DataSourceDb => ({
  fetchRecords: async () => [],
  countRecords: async () => 0,
  fetchSingleRecord: async () => undefined,
  // Fails closed by default: a test that does not stub `user_access` grants
  // no assignments, so no cookie can mark an entry active.
  fetchUserAssignments: async () => [],
  // Every row admitted: these tests judge the read gates, not the list's admission.
  readReaderRows: async () => ({ admission: { kind: 'every-row' }, grants: new Map() }),
  ...overrides,
})

describe('resolveSidebarSection', () => {
  test('returns undefined when an unauthenticated session hits a $currentUser filter', async () => {
    const db = makeDb({
      fetchRecords: async () => [{ id: 'p1', name: 'Alpha' }],
    })
    const result = await resolveSidebarSection(item, baseApp, {
      session: undefined,
      cookies: undefined,
      db,
    })
    expect(result).toBeUndefined()
  })

  test('resolves entries scoped by $currentUser.assignments', async () => {
    const db = makeDb({
      fetchRecords: async () => [
        { id: 'p1', name: 'Alpha', archived: false },
        { id: 'p2', name: 'Beta', archived: false },
      ],
      fetchUserAssignments: async () => ['p1', 'p2'],
    })
    const result = await resolveSidebarSection(item, baseApp, {
      session: session(),
      cookies: undefined,
      db,
    })
    expect(result?.entries.map((e) => e.recordId)).toEqual(['p1', 'p2'])
  })

  test('drops archived records via the configured archivedField', async () => {
    const db = makeDb({
      fetchRecords: async () => [
        { id: 'p1', name: 'Alpha', archived: false },
        { id: 'p2', name: 'Beta', archived: true },
      ],
      fetchUserAssignments: async () => ['p1', 'p2'],
    })
    const result = await resolveSidebarSection(item, baseApp, {
      session: session(),
      cookies: undefined,
      db,
    })
    expect(result?.entries.map((e) => e.recordId)).toEqual(['p1'])
  })

  test('marks the entry whose id matches the active-assignment cookie', async () => {
    const db = makeDb({
      fetchRecords: async () => [
        { id: 'p1', name: 'Alpha', archived: false },
        { id: 'p2', name: 'Beta', archived: false },
      ],
      fetchUserAssignments: async () => ['p1', 'p2'],
    })
    const result = await resolveSidebarSection(itemWithActive, baseApp, {
      session: session(),
      cookies: { sovrium_active_assignment_projects: 'p2' },
      db,
    })
    const active = result?.entries.find((e) => e.active)
    expect(active?.recordId).toBe('p2')
  })

  test('discards a tampered active-assignment cookie (not in user_access)', async () => {
    const db = makeDb({
      fetchRecords: async () => [{ id: 'p1', name: 'Alpha', archived: false }],
      fetchUserAssignments: async () => ['p1'],
    })
    const result = await resolveSidebarSection(itemWithActive, baseApp, {
      session: session(),
      cookies: { sovrium_active_assignment_projects: 'p999' },
      db,
    })
    const anyActive = result?.entries.some((e) => e.active)
    expect(anyActive).toBe(false)
  })

  test('Better Auth admin (isUnrestricted) bypasses the assignment filter', async () => {
    let receivedFilter: unknown
    const db = makeDb({
      fetchRecords: async (_table, opts) => {
        receivedFilter = opts?.filter
        return [
          { id: 'p1', name: 'Alpha', archived: false },
          { id: 'p2', name: 'Beta', archived: false },
          { id: 'p3', name: 'Gamma', archived: false },
        ]
      },
      // user_access is empty for this admin — they still see all
      fetchUserAssignments: async () => [],
    })
    const result = await resolveSidebarSection(item, baseApp, {
      session: session({ isUnrestricted: true }),
      cookies: undefined,
      db,
    })
    expect(result?.entries.map((e) => e.recordId)).toEqual(['p1', 'p2', 'p3'])
    // The bypassed assignment filter must be dropped before fetchRecords.
    expect(receivedFilter).toEqual([])
  })

  test('falls back to no active mark when the cookie is missing', async () => {
    const db = makeDb({
      fetchRecords: async () => [{ id: 'p1', name: 'Alpha', archived: false }],
      fetchUserAssignments: async () => ['p1'],
    })
    const result = await resolveSidebarSection(itemWithActive, baseApp, {
      session: session(),
      cookies: undefined,
      db,
    })
    expect(result?.entries.every((e) => e.active === false)).toBe(true)
  })
})

describe('resolvePageSidebar', () => {
  test('returns undefined when the page declares no sidebar', async () => {
    const result = await resolvePageSidebar(undefined, baseApp, {
      session: undefined,
      cookies: undefined,
      db: makeDb(),
    })
    expect(result).toBeUndefined()
  })

  test('returns undefined when the sidebar array is empty', async () => {
    const result = await resolvePageSidebar([], baseApp, {
      session: undefined,
      cookies: undefined,
      db: makeDb(),
    })
    expect(result).toBeUndefined()
  })

  test('drops sections that fail to resolve (unauthorized)', async () => {
    const db = makeDb({
      fetchRecords: async () => [{ id: 'p1', name: 'Alpha' }],
    })
    // Sidebar with a $currentUser filter, no session → unauthorized → dropped.
    const result = await resolvePageSidebar([item], baseApp, {
      session: undefined,
      cookies: undefined,
      db,
    })
    expect(result).toBeUndefined()
  })

  test('returns all resolved sections in declaration order', async () => {
    const db = makeDb({
      fetchRecords: async () => [{ id: 'p1', name: 'Alpha', archived: false }],
      fetchUserAssignments: async () => ['p1'],
    })
    const result = await resolvePageSidebar([item, item], baseApp, {
      session: session(),
      cookies: undefined,
      db,
    })
    expect(result).toHaveLength(2)
  })
})
