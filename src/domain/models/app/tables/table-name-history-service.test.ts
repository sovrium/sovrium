/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { tableNameHistory, type TableNameSnapshot } from './table-name-history-service'

const at = (appliedAtMs: number | undefined, ...tables: [number | undefined, string][]) =>
  ({
    appliedAtMs,
    tables: tables.map(([id, name]) => (id === undefined ? { name } : { id, name })),
  }) satisfies TableNameSnapshot

describe('tableNameHistory', () => {
  test('no rename: a name reads as itself, and is its only stored name', () => {
    const history = tableNameHistory([at(100, [1, 'quotes'])], [{ id: 1, name: 'quotes' }])
    expect(history.currentNameOf('quotes', 150)).toBe('quotes')
    expect(history.storedNamesOf('quotes')).toEqual(['quotes'])
  })

  test('one rename under an id: the old name reads as the new one', () => {
    const history = tableNameHistory(
      [at(100, [1, 'contracts']), at(200, [1, 'agreements'])],
      [{ id: 1, name: 'agreements' }]
    )
    expect(history.currentNameOf('contracts', 150)).toBe('agreements')
    expect(history.currentNameOf('agreements', 250)).toBe('agreements')
    expect(history.storedNamesOf('agreements')).toEqual(['agreements', 'contracts'])
  })

  test('chained renames are followed to the last name', () => {
    const history = tableNameHistory(
      [at(100, [1, 'a']), at(200, [1, 'b']), at(300, [1, 'c'])],
      [{ id: 1, name: 'c' }]
    )
    expect(history.currentNameOf('a', 150)).toBe('c')
    expect(history.currentNameOf('b', 250)).toBe('c')
    expect(history.storedNamesOf('c')).toEqual(['c', 'a', 'b'])
  })

  test('a name a different table took later is read by when the record was written', () => {
    const history = tableNameHistory(
      [at(100, [1, 'quotes']), at(200, [1, 'estimates']), at(300, [1, 'estimates'], [2, 'quotes'])],
      [
        { id: 1, name: 'estimates' },
        { id: 2, name: 'quotes' },
      ]
    )
    expect(history.currentNameOf('quotes', 150)).toBe('estimates')
    expect(history.currentNameOf('quotes', 350)).toBe('quotes')
    expect(history.storedNamesOf('estimates')).toEqual(['estimates', 'quotes'])
    expect(history.storedNamesOf('quotes')).toEqual(['quotes'])
  })

  test('a table without an id is never read as renamed', () => {
    const history = tableNameHistory(
      [at(100, [undefined, 'quotes']), at(200, [undefined, 'estimates'])],
      [{ name: 'estimates' }]
    )
    expect(history.currentNameOf('quotes', 150)).toBeUndefined()
    expect(history.storedNamesOf('estimates')).toEqual(['estimates'])
  })

  test('a table added first, shifting ids given by position, renames nothing', () => {
    const history = tableNameHistory(
      [at(100, [1, 'quotes'], [2, 'clients'])],
      [
        { id: 1, name: 'leads' },
        { id: 2, name: 'quotes' },
        { id: 3, name: 'clients' },
      ]
    )
    expect(history.currentNameOf('quotes', 150)).toBe('quotes')
    expect(history.storedNamesOf('leads')).toEqual(['leads'])
  })

  test('a dropped table names no table, and a name no snapshot held reads as itself', () => {
    const history = tableNameHistory(
      [at(100, [1, 'quotes'], [2, 'clients']), at(200, [2, 'clients'])],
      [{ id: 2, name: 'clients' }]
    )
    expect(history.currentNameOf('quotes', 150)).toBeUndefined()
    expect(history.currentNameOf('unknown', 150)).toBe('unknown')
  })

  test('a snapshot of unknown time is read as older than any known one', () => {
    const history = tableNameHistory(
      [at(undefined, [1, 'contracts']), at(500, [1, 'agreements'])],
      [{ id: 1, name: 'agreements' }]
    )
    expect(history.currentNameOf('contracts', 100)).toBe('agreements')
    expect(history.currentNameOf('contracts')).toBe('agreements')
  })

  test('an id given by position never renames: a table replaced at the same place is a drop', () => {
    const history = tableNameHistory(
      [
        { ...at(100, [1, 'contracts']), authoredIds: [] },
        { ...at(200, [1, 'offer_letters']), authoredIds: [] },
      ],
      [{ id: 1, name: 'offer_letters' }],
      []
    )
    expect(history.currentNameOf('contracts', 150)).toBeUndefined()
    expect(history.storedNamesOf('offer_letters')).toEqual(['offer_letters'])
  })

  test('an id written in both snapshots renames, a number matching its text form', () => {
    const history = tableNameHistory(
      [
        { ...at(100, [1, 'contracts']), authoredIds: [1] },
        { ...at(200, [1, 'agreements']), authoredIds: ['1'] },
      ],
      [{ id: 1, name: 'agreements' }],
      [1]
    )
    expect(history.currentNameOf('contracts', 150)).toBe('agreements')
  })

  test('a snapshot that does not say which ids were written reads them all as written', () => {
    const history = tableNameHistory(
      [at(100, [1, 'contracts']), { ...at(200, [1, 'agreements']), authoredIds: [1] }],
      [{ id: 1, name: 'agreements' }],
      [1]
    )
    expect(history.currentNameOf('contracts', 150)).toBe('agreements')
  })

  test('no recorded history: every name reads as itself', () => {
    const history = tableNameHistory([], [{ id: 1, name: 'quotes' }])
    expect(history.currentNameOf('quotes', 1)).toBe('quotes')
    expect(history.storedNamesOf('quotes')).toEqual(['quotes'])
  })
})
