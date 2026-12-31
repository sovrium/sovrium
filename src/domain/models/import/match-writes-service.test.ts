/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { recordWritesOf } from './match-writes-service'
import type { ComparedRecord, ComparedTable } from './match-compare-service'

const table = (...records: readonly ComparedRecord[]): ComparedTable => ({
  ...{ table: 'people', fields: [], covers: [], keptChanges: [], gone: 0 },
  records,
})

const phone = { phone: { kind: 'written', brought: '2', value: '2' } } as const

describe('recordWritesOf', () => {
  test('writes a new record with its id and the day it was created', () => {
    const one = { id: 'a', key: 'a', kind: 'new', createdAt: '2026-01-02', fields: phone } as const
    expect(recordWritesOf([table(one)], []).get('people')).toEqual([
      { key: 'a', fields: { source_id: 'a', phone: '2', created_at: '2026-01-02' } },
    ])
  })

  test('writes on the row it changes, and nowhere when nothing does', () => {
    const changed = { id: 'a', key: 'a', kind: 'held', row: 7, fields: phone } as const
    const same = { id: 'b', key: 'b', kind: 'held', row: 8, fields: {} } as const
    const deleted = { id: 'c', key: 'c', kind: 'deleted', fields: {} } as const
    expect(recordWritesOf([table(changed, same, deleted)], []).get('people')).toEqual([
      { key: 'a', row: 7, fields: { source_id: 'a', phone: '2' } },
    ])
  })

  test('gives a record its new id, even when nothing else changes', () => {
    const one = { id: 'c-1', key: 'c-1', kind: 'held', row: 7, fields: {} } as const
    const adoptions = [{ table: 'people', from: 'name:ann', to: 'c-1' }]
    expect(recordWritesOf([table(one)], adoptions).get('people')).toEqual([
      { key: 'c-1', row: 7, fields: { source_id: 'c-1' } },
    ])
  })
})
