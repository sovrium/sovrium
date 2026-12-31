/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { EMPTY_APP } from '@/domain/models/app/tables/empty-app-fixture'
import { appTablesOf } from './match-app-service'
import { recordIdsOf, sharedTables, type ListsInput } from './match-lists-service'
import { placeTables } from './match-tables-service'
import type { CanonicalBase } from './canonical-base'

const base: CanonicalBase = {
  tool: 'csv',
  sourceId: 'b',
  name: 'b',
  users: [],
  neverImportable: [],
  tables: ['People', 'Guests'].map((name) => ({
    sourceId: name,
    name,
    fields: [],
    views: [],
    records: [{ sourceId: '1', values: {} }],
  })),
}

const into = (source: string, more = {}) => ({
  from: 'crm',
  source,
  into: 'contacts',
  fields: {},
  ...more,
})

const lists = (
  decisions: ListsInput['decisions'],
  held: readonly string[] = [],
  identities: ListsInput['identities'] = {}
): ListsInput => ({
  places: placeTables({
    base,
    app: appTablesOf({ tables: [{ name: 'contacts', fields: [] }] }, undefined),
    decisions,
    from: 'crm',
    worded: new Set(['contacts']),
    taken: new Set(),
    into: EMPTY_APP,
  }),
  decisions,
  from: 'crm',
  identities,
  heldIds: new Map([['contacts', new Set(held)]]),
})

describe('recordIdsOf', () => {
  test('keeps the ids of a list alone in its table', () => {
    expect(recordIdsOf(lists([into('People')]))('People', '1')).toBe('1')
  })

  test('tells a later list from the first one of its table', () => {
    const idOf = recordIdsOf(lists([into('People'), into('Guests')]))
    expect(idOf('People', '1')).toBe('1')
    expect(idOf('Guests', '1')).toBe('Guests:1')
  })

  test('never takes for the first a list a person settled afterwards', () => {
    const idOf = recordIdsOf(lists([into('People', { couldBe: ['contacts'] }), into('Guests')]))
    expect(idOf('People', '1')).toBe('People:1')
    expect(idOf('Guests', '1')).toBe('1')
  })

  test('goes by the ids the table holds before the order of the decisions', () => {
    const idOf = recordIdsOf(lists([into('Guests'), into('People')], ['Guests:1', '1']))
    expect(idOf('Guests', '1')).toBe('Guests:1')
    expect(idOf('People', '1')).toBe('1')
  })
})

describe('sharedTables', () => {
  test('names the tables more than one list goes into', () => {
    expect(sharedTables(lists([into('People')]))).toEqual([])
    expect(sharedTables(lists([into('People'), into('Guests')]))).toEqual(['contacts'])
  })
})
