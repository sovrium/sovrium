/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { givenIn, givenTablesOf } from './edit-operation-given-detail-service'

const tables = givenTablesOf([
  {
    name: 'people',
    fields: [
      { name: 'last_news', type: 'formula', formula: 'x', resultType: 'date' },
      { name: 'stage', type: 'single-select', options: ['New'] },
      { type: 'date' },
      'not a field',
    ],
  },
  {
    name: 'calls',
    fields: [
      { name: 'person', type: 'relationship', relatedTable: 'people' },
      { name: 'stage', type: 'lookup', relationshipField: 'person', relatedField: 'stage' },
    ],
  },
  { fields: [] },
])

describe('givenTablesOf', () => {
  test('keeps the tables and the details that have a name', () => {
    expect(tables.map(({ name, fields }) => [name, fields.length])).toEqual([
      ['people', 2],
      ['calls', 2],
    ])
  })
})

describe('givenIn', () => {
  test('a worked out detail reads as what it gives, any other as itself', () => {
    const [lastNews, stage] = tables[0]!.fields
    expect(givenIn(lastNews!, 'people', tables)['type']).toBe('date')
    expect(givenIn(stage!, 'people', tables)).toBe(stage!)
    expect(givenIn(tables[1]!.fields[1]!, 'calls', tables)).toMatchObject({
      type: 'single-select',
      options: ['New'],
    })
  })

  test('a detail that has no name is returned as it is', () => {
    const nameless = { type: 'formula', resultType: 'date' }
    expect(givenIn(nameless, 'people', tables)).toBe(nameless)
  })
})
