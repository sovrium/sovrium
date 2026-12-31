/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { keptRecordsOf } from './kept-records-service'

const link = (name: string, relatedTable: string) => ({ name, type: 'relationship', relatedTable })

const TABLES = [
  { name: 'suppliers', fields: [] },
  { name: 'outside', fields: [], source: {}, legalKeep: { years: 10 } },
  {
    name: 'bills',
    legalKeep: { years: 10 },
    fields: [link('supplier', 'suppliers'), link('entry', 'outside')],
  },
  { name: 'notes', fields: [link('bill', 'bills')] },
]

describe('keptRecordsOf', () => {
  test('a kept table comes with the links its records hold inside the app', () => {
    const kept = keptRecordsOf(TABLES, 'bills')
    expect(kept?.plan.years).toBe(10)
    expect(kept?.links).toEqual([
      {
        from: 'bills',
        to: 'suppliers',
        columns: [{ held: 'supplier', names: 'id' }],
        emptied: ['supplier'],
      },
    ])
  })

  test('a table stating nothing, unknown or outside is not kept', () => {
    expect(keptRecordsOf(TABLES, 'notes')).toBeUndefined()
    expect(keptRecordsOf(TABLES, 'nowhere')).toBeUndefined()
    expect(keptRecordsOf(TABLES, 'outside')).toBeUndefined()
    expect(keptRecordsOf(undefined, 'bills')).toBeUndefined()
  })
})
