/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { EMPTY_APP } from '@/domain/models/app/tables/empty-app-fixture'
import { appTablesOf } from './match-app-service'
import { decisionFor, placeTables, type TablePlacingInput } from './match-tables-service'
import type { CanonicalBase } from './canonical-base'
import type { AddedInto } from '@/domain/models/app/tables/added-identity-service'

const base = (...names: readonly string[]): CanonicalBase => ({
  tool: 'csv',
  sourceId: 'b',
  name: 'b',
  users: [],
  neverImportable: [],
  tables: names.map((name) => ({ sourceId: name, name, fields: [], views: [], records: [] })),
})

const app = appTablesOf(
  {
    tables: [
      { name: 'companies', label: 'Company', fields: [] },
      { name: 'contacts', label: 'Contact', fields: [] },
    ],
  },
  { companies: { names: ['client', 'société'] }, contacts: { names: ['client', 'people'] } }
)

const place = (names: readonly string[], more: Partial<TablePlacingInput> = {}) =>
  placeTables({
    base: base(...names),
    app,
    decisions: [],
    from: 'crm',
    worded: new Set(['companies', 'contacts']),
    taken: new Set(),
    into: EMPTY_APP,
    ...more,
  }).map(({ name, outcome, couldBe }) => ({ name, outcome, couldBe }))

describe('placeTables', () => {
  test('fills the table of that name, or of a listed word', () => {
    expect(place(['Contacts', 'SOCIETE'])).toEqual([
      { name: 'contacts', outcome: 'filled', couldBe: [] },
      { name: 'companies', outcome: 'filled', couldBe: [] },
    ])
  })

  test('keeps apart a table that could be two, and never matches a part of a name', () => {
    expect(place(['Client', 'Contacts archive'])).toEqual([
      { name: 'client', outcome: 'kept-apart', couldBe: ['companies', 'contacts'] },
      { name: 'contacts_archive', outcome: 'added', couldBe: [] },
    ])
  })

  test('gives a table to the list of its own name before the one of a word', () => {
    expect(place(['People', 'Contacts'])).toEqual([
      { name: 'people', outcome: 'kept-apart', couldBe: ['contacts'] },
      { name: 'contacts', outcome: 'filled', couldBe: [] },
    ])
  })

  test('never gives a list a name the app or one of its pages has', () => {
    const [one] = place(['Orders'], { taken: new Set(['orders']) })
    expect(one?.name).toBe('orders_2')
    expect(place(['Orders'], { prefix: 'old' })[0]?.name).toBe('old_orders')
  })

  test('gives an added list a name and a number the app never had', () => {
    const into: AddedInto = {
      ...EMPTY_APP,
      tables: [{ id: 1, name: 'contacts', fields: [] }],
      stored: { kind: 'read', relations: new Map([['orders', ['id']]]), recordedTables: [] },
    }
    const [added] = placeTables({
      ...{ base: base('Orders'), app, decisions: [], from: 'crm' },
      ...{ worded: new Set<string>(), taken: new Set<string>(), into },
    })
    expect(added).toMatchObject({ name: 'orders_2', outcome: 'added' })
    expect(added?.id).toBeGreaterThan(1)
  })

  test('follows a decision, still apart until a person settles it', () => {
    const decision = {
      from: 'crm',
      source: 'Client',
      couldBe: ['companies', 'contacts'],
      fields: {},
    }
    expect(place(['Client'], { decisions: [{ ...decision, into: 'client' }] })[0]).toMatchObject({
      name: 'client',
      outcome: 'kept-apart',
    })
    expect(place(['Client'], { decisions: [{ ...decision, into: 'companies' }] })[0]).toEqual({
      name: 'companies',
      outcome: 'filled',
      couldBe: [],
    })
  })
})

describe('decisionFor', () => {
  test('finds a table by its id there before its name, in its own source alone', () => {
    const table = base('Renamed').tables[0]!
    const byId = { from: 'crm', source: 'Old', id: 'Renamed', into: 'a', fields: {} }
    const byName = { from: 'crm', source: 'Renamed', into: 'b', fields: {} }
    expect(decisionFor([byName, byId], 'crm', table)).toBe(byId)
    expect(decisionFor([byName], 'other', table)).toBeUndefined()
  })
})
