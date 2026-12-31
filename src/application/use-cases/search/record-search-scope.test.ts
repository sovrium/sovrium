/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  recordSearchTableOpen,
  type RecordSearchReader,
} from '@/domain/models/app/pages/record-search-box-service'
import { endpointTableOpen } from './record-search-scope'
import type { App } from '@/domain/models/app'

const CLUB_PASSWORD = 'oars-and-riggers-2026'

const tables = [
  { id: 1, name: 'regattas', fields: [], permissions: { read: 'all' } },
  { id: 2, name: 'members', fields: [], permissions: { readPassword: CLUB_PASSWORD } },
  { id: 3, name: 'crews', fields: [], permissions: { read: 'authenticated' } },
  { id: 4, name: 'notes', fields: [], permissions: { read: ['admin'] } },
  {
    id: 5,
    name: 'boats',
    fields: [{ id: 1, name: 'owner', type: 'single-line-text' }],
    permissions: { read: ['coach'] },
    rowLevelPermissions: { read: { when: { field: 'owner', operator: 'equals', value: 'x' } } },
  },
]

const noAuth = { name: 'club', tables } as unknown as App
const withAuth = {
  name: 'club',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables,
} as unknown as App

const readers: Readonly<Record<string, RecordSearchReader>> = {
  visitor: {},
  'visitor who typed the password': { unlockedReadPasswords: new Set([CLUB_PASSWORD]) },
  member: { signedIn: { role: 'member', groups: [] } },
  admin: { signedIn: { role: 'admin', groups: [] } },
  'member coached through an access assignment': {
    signedIn: { role: 'member', groups: [], accessRoles: ['coach'] },
  },
}

describe('endpointTableOpen and recordSearchTableOpen answer alike', () => {
  for (const [appName, app] of [
    ['no sign-in', noAuth],
    ['sign-in', withAuth],
  ] as const) {
    for (const [who, reader] of Object.entries(readers)) {
      test(`${appName}, ${who}`, () => {
        const verdicts = (app.tables ?? []).map((table) => [
          table.name,
          endpointTableOpen(app, table, reader),
          recordSearchTableOpen(app, table, reader),
        ])
        for (const [, endpoint, page] of verdicts) expect(endpoint).toBe(page)
      })
    }
  }

  test('the password opens the members table to the visitor who typed it, and only to her', () => {
    const members = noAuth.tables!.find((table) => table.name === 'members')!
    expect(endpointTableOpen(noAuth, members, readers['visitor']!)).toBe(false)
    expect(endpointTableOpen(noAuth, members, readers['visitor who typed the password']!)).toBe(
      true
    )
  })

  test('an access assignment opens a table with row-level rules to a signed-in reader', () => {
    const boats = withAuth.tables!.find((table) => table.name === 'boats')!
    expect(endpointTableOpen(withAuth, boats, readers['member']!)).toBe(false)
    expect(
      endpointTableOpen(withAuth, boats, readers['member coached through an access assignment']!)
    ).toBe(true)
  })
})
