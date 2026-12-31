/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { lostEntry } from './lost-entry'

const APP = { name: 'app', tables: [{ id: 1, name: 'clients' }], pages: [] }

describe('lostEntry', () => {
  test('finds nothing lost when entries were only added', () => {
    const after = { ...APP, tables: [...APP.tables, { id: 2, name: 'invoices' }], forms: [] }
    expect(lostEntry(APP, after)).toBeUndefined()
    expect(lostEntry(undefined, after)).toBeUndefined()
  })

  test('names the first key, item or value that is gone or changed', () => {
    expect(lostEntry(APP, { name: 'app', pages: [] })).toEqual(['tables'])
    expect(lostEntry(APP, { ...APP, tables: [{ id: 2, name: 'invoices' }] })).toEqual([
      'tables',
      0,
      'id',
    ])
    expect(lostEntry(APP, { ...APP, tables: [{ id: '1', name: 'clients' }] })).toEqual([
      'tables',
      0,
      'id',
    ])
  })

  test('reads a list turned into a mapping as lost', () => {
    expect(lostEntry(APP, { ...APP, tables: { 0: APP.tables[0] } })).toEqual(['tables'])
  })
})
