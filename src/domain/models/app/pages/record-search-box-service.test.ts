/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  openRecordSearchTables,
  recordSearchBoxGroups,
  recordSearchTableOpen,
} from './record-search-box-service'
import type { App } from '@/domain/models/app'
import type { Table } from '@/domain/models/app/tables'

const tables = [
  { id: 1, name: 'guides', labelPlural: 'Guides', fields: [], permissions: { read: 'all' } },
  { id: 2, name: 'internal_notes', fields: [], permissions: { read: ['admin'] } },
  {
    id: 3,
    name: 'orders',
    fields: [],
    source: { connection: 'erp' },
    permissions: { read: 'all' },
  },
  { id: 4, name: 'members', fields: [], permissions: { readPassword: 'oars-and-riggers-2026' } },
] as unknown as readonly Table[]

const app = { name: 'club', auth: { strategies: [] }, tables } as unknown as App

describe('recordSearchTableOpen', () => {
  test('opens to a visitor what everyone reads, and a table whose password she typed', () => {
    const [guides, notes, , members] = tables
    expect(recordSearchTableOpen(app, guides!, {})).toBe(true)
    expect(recordSearchTableOpen(app, notes!, {})).toBe(false)
    expect(recordSearchTableOpen(app, members!, {})).toBe(false)
    expect(
      recordSearchTableOpen(app, members!, {
        unlockedReadPasswords: new Set(['oars-and-riggers-2026']),
      })
    ).toBe(true)
  })

  test('opens to a signed-in reader by her role, never a table in an outside database', () => {
    const admin = { signedIn: { role: 'admin', groups: [] } }
    expect(recordSearchTableOpen(app, tables[1]!, admin)).toBe(true)
    expect(recordSearchTableOpen(app, tables[2]!, admin)).toBe(false)
  })
})

describe('openRecordSearchTables and recordSearchBoxGroups', () => {
  test('keeps the open tables in the order named, each once, then labels them', () => {
    const open = openRecordSearchTables(app, ['internal_notes', 'guides', 'guides', 'missing'], {})
    expect(open).toEqual(['guides'])
    expect(
      recordSearchBoxGroups(tables, ['guides', 'internal_notes'], (t) => t.toUpperCase())
    ).toEqual([
      { table: 'guides', label: 'GUIDES' },
      { table: 'internal_notes', label: 'Internal notes' },
    ])
  })
})
