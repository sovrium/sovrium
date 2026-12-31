/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { filterSeededRows, passesSeededRowRule, queriedSeededRows } from './seeded-rows-service'

const vessels = [
  { id: 1, name: 'Kestrel Dawn', status: 'Adrift', skipper: 'user-1' },
  { id: 2, name: 'Marlow Tug Seven', status: 'Moored', skipper: 'user-2' },
  { id: 3, name: 'Saint-Malo Pilot', status: 'Moored' },
]

describe('filterSeededRows', () => {
  test('keeps the rows a field equals, whatever the spelling of a number', () => {
    expect(filterSeededRows(vessels, [{ field: 'id', operator: 'eq', value: '2' }])).toEqual([
      vessels[1] as (typeof vessels)[number],
    ])
  })

  test('keeps the rows the reader owns', () => {
    const mine = filterSeededRows(vessels, [{ field: 'skipper', operator: 'eq', value: 'user-1' }])
    expect(mine.map((row) => row.name)).toEqual(['Kestrel Dawn'])
  })

  test('reads in, contains and the emptiness operators', () => {
    expect(
      filterSeededRows(vessels, [{ field: 'id', operator: 'in', value: [1, 3] }]).map((r) => r.id)
    ).toEqual([1, 3])
    expect(
      filterSeededRows(vessels, [{ field: 'name', operator: 'contains', value: 'tug' }]).length
    ).toBe(1)
    expect(filterSeededRows(vessels, [{ field: 'skipper', operator: 'isEmpty' }]).length).toBe(1)
  })

  test('an operator it does not know keeps every row', () => {
    expect(filterSeededRows(vessels, [{ field: 'name', operator: 'near', value: 'x' }])).toEqual(
      vessels
    )
  })
})

describe('queriedSeededRows', () => {
  test('sorts descending, then answers one page', () => {
    const page = queriedSeededRows(vessels, {
      sort: [{ field: 'name', direction: 'desc' }],
      pageSize: 2,
      page: 1,
    })
    expect(page.map((row) => row.name)).toEqual(['Saint-Malo Pilot', 'Marlow Tug Seven'])
  })
})

describe('passesSeededRowRule', () => {
  test('reads a row rule as the database reads it: equals, notEquals, in, and and/or groups', () => {
    const mine = { field: 'skipper', operator: 'equals', value: 'user-1' }
    const moored = { field: 'status', operator: 'in', value: ['Moored'] }
    expect(vessels.filter((row) => passesSeededRowRule(row, mine)).map((r) => r.id)).toEqual([1])
    expect(
      vessels.filter((row) => passesSeededRowRule(row, { or: [mine, moored] })).map((r) => r.id)
    ).toEqual([1, 2, 3])
    expect(
      vessels
        .filter((row) =>
          passesSeededRowRule(row, {
            and: [moored, { field: 'id', operator: 'notEquals', value: 3 }],
          })
        )
        .map((r) => r.id)
    ).toEqual([2])
  })

  test('reads a rule leaving out several values, which a row holding none never passes', () => {
    const rows = [{ id: 1, due: '2026-03-01' }, { id: 2, due: '2026-03-02' }, { id: 3 }]
    const rule = { field: 'due', operator: 'notIn', value: ['2026-03-01', '2026-3-1'] }
    expect(rows.filter((row) => passesSeededRowRule(row, rule)).map((r) => r.id)).toEqual([2])
  })

  test('reads a condition on a field holding several values as the database reads it', () => {
    const rows = [
      { id: 1, crew: ['ana', 'bo'], ports: ['7'] },
      { id: 2, crew: ['cy'], ports: [] },
      { id: 3, crew: [], ports: ['8'] },
    ]
    const admitted = (rule: Parameters<typeof passesSeededRowRule>[1]) =>
      rows.filter((row) => passesSeededRowRule(row, rule)).map((row) => row.id)
    expect(admitted({ field: 'crew', operator: 'holdsListMember', value: ['ana'] })).toEqual([1])
    expect(admitted({ field: 'crew', operator: 'holdsNoListMember', value: ['ana'] })).toEqual([2])
    const links = {
      ...{ sourceTable: 'vessels', relatedTable: 'ports', linkTable: 'vessels_ports' },
      ids: ['7'],
      stored: true,
    }
    const linked = (operator: string) =>
      admitted({ field: 'ports', operator: 'matchesLinkedRecords', value: { operator, ...links } })
    expect(linked('in')).toEqual([1])
    expect(linked('notIn')).toEqual([3])
  })

  test('fails closed: an in over nothing or an unknown operator admits no row', () => {
    expect(
      vessels.some((row) => passesSeededRowRule(row, { field: 'id', operator: 'in', value: [] }))
    ).toBe(false)
    expect(
      vessels.some((row) => passesSeededRowRule(row, { field: 'id', operator: 'like', value: 1 }))
    ).toBe(false)
  })

  test('a query keeps the rows its rule admits before it pages them', () => {
    const rowRule = { field: 'status', operator: 'equals', value: 'Moored' }
    expect(queriedSeededRows(vessels, { rowRule, pageSize: 1 }).map((r) => r.id)).toEqual([2])
  })
})
