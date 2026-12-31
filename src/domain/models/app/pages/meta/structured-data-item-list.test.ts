/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { isItemListCarrier, ItemListSourceSchema } from './structured-data-item-list'

describe('ItemListSourceSchema', () => {
  const decode = Schema.decodeUnknownSync(ItemListSourceSchema)

  test('should accept a table, a filter, a sort and a templated item', () => {
    const result = decode({
      dataSource: {
        table: 'apps',
        filter: [{ field: 'status', operator: 'eq', value: 'published' }],
        sort: [{ field: 'name', direction: 'asc' }],
      },
      item: { name: '$record.name', url: '/apps/$record.slug' },
    })
    expect(result.dataSource.table).toBe('apps')
    expect(result.dataSource.sort?.[0]?.direction).toBe('asc')
    expect(result.item.url).toBe('/apps/$record.slug')
  })

  test('should accept a table with no filter and no sort', () => {
    const result = decode({
      dataSource: { table: 'apps' },
      item: { name: '$record.name', url: '/apps/$record.slug' },
    })
    expect(result.dataSource.filter).toBeUndefined()
  })

  test('should reject an item with no url', () => {
    expect(() =>
      decode({ dataSource: { table: 'apps' }, item: { name: '$record.name' } })
    ).toThrow()
  })

  test('should reject a missing dataSource', () => {
    expect(() => decode({ item: { name: '$record.name', url: '/apps' } })).toThrow()
  })

  test('should reject a sort with an unknown direction', () => {
    expect(() =>
      decode({
        dataSource: { table: 'apps', sort: [{ field: 'name', direction: 'up' }] },
        item: { name: '$record.name', url: '/apps/$record.slug' },
      })
    ).toThrow()
  })
})

describe('isItemListCarrier', () => {
  test('should recognise only a plain object carrying itemList', () => {
    expect(isItemListCarrier({ itemList: {} })).toBe(true)
    expect(isItemListCarrier({ organization: {} })).toBe(false)
    expect(isItemListCarrier([{ itemList: {} }])).toBe(false)
    expect(isItemListCarrier(null)).toBe(false)
  })
})
