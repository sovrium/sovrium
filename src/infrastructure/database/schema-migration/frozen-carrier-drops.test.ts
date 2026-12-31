/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { tableNameHistory } from '@/domain/models/app/tables/table-name-history-service'
import { rowsOfDroppedTables, storedNamesOfDropped } from './frozen-carrier-drops'

// The first `quotes` table took the name `estimates`; another table took `quotes` later.
// The config being migrated from still declares both; `estimates` is dropped.
const history = tableNameHistory(
  [
    { appliedAtMs: 100, tables: [{ id: 1, name: 'quotes' }] },
    { appliedAtMs: 200, tables: [{ id: 1, name: 'estimates' }] },
    {
      appliedAtMs: 300,
      tables: [
        { id: 1, name: 'estimates' },
        { id: 2, name: 'quotes' },
      ],
    },
  ],
  [
    { id: 1, name: 'estimates' },
    { id: 2, name: 'quotes' },
  ]
)

describe('a drop of a frozen carrier', () => {
  test('reaches the rows stored under any name the dropped table has had', () => {
    expect(storedNamesOfDropped(history, new Set(['estimates']))).toEqual(['estimates', 'quotes'])
    expect(
      rowsOfDroppedTables(
        history,
        [
          { id: 'old', table_name: 'quotes', created_at: 150 },
          { id: 'renamed', table_name: 'estimates', created_at: 250 },
          { id: 'other', table_name: 'quotes', created_at: 350 },
        ],
        new Set(['estimates'])
      )
    ).toEqual(['old', 'renamed'])
  })

  test('reaches a name no snapshot holds only when it is a dropped name itself', () => {
    expect(
      rowsOfDroppedTables(
        history,
        [
          { id: 'legacy', table_name: 'archive', created_at: 50 },
          { id: 'stray', table_name: 'elsewhere', created_at: 50 },
        ],
        new Set(['archive'])
      )
    ).toEqual(['legacy'])
  })
})
