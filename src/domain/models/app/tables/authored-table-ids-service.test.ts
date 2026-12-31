/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  authoredTableIdPositions,
  authoredTableIds,
  NO_AUTHORED_TABLE_IDS,
} from './authored-table-ids-service'

describe('authoredTableIdPositions', () => {
  test('lists the positions of the tables that declare an id', () => {
    const raw = { tables: [{ name: 'a' }, { id: 7, name: 'b' }, { id: 'c', name: 'c' }] }
    expect([...authoredTableIdPositions(raw)]).toEqual([1, 2])
  })

  test('reads nothing from a document without a tables array', () => {
    expect(authoredTableIdPositions(undefined).size).toBe(0)
    expect(authoredTableIdPositions({ name: 'app' }).size).toBe(0)
    expect(authoredTableIdPositions({ tables: 'orders' }).size).toBe(0)
  })
})

describe('authoredTableIds', () => {
  test('answers the ids of the decoded tables whose raw counterpart carried an id', () => {
    const ids = authoredTableIds({ tables: [{ id: 1, name: 'orders' }, { name: 'notes' }] }, [
      { id: 1 },
      { id: 2 },
    ])
    expect([...ids]).toEqual([1])
  })

  test('survives a copy of the table objects, which object identity did not', () => {
    const decoded = { id: 'catalog', name: 'products' }
    const ids = authoredTableIds({ tables: [{ id: 'catalog', name: 'products' }] }, [decoded])
    const copied = { ...decoded, fields: [] }
    expect(ids.has(copied.id)).toBe(true)
  })

  test('tolerates an app without tables', () => {
    expect(authoredTableIds({ name: 'app' }, undefined).size).toBe(0)
    expect(NO_AUTHORED_TABLE_IDS.size).toBe(0)
  })
})
