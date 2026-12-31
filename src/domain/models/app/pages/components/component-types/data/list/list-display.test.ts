/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ListDisplaySchema, ListItemTemplateSchema } from './list-display'
import { listFields, ListTypeLiteral } from '.'

describe('ListItemTemplateSchema', () => {
  test('takes a body drawn whole under the title', () => {
    const result = Schema.decodeSync(ListItemTemplateSchema)({
      title: '$record.title',
      body: '$record.notes',
    })
    expect(result.body).toBe('$record.notes')
  })

  test('should accept full template', () => {
    const result = Schema.decodeSync(ListItemTemplateSchema)({
      title: '$record.name',
      subtitle: '$record.description',
      image: '$record.thumbnail',
      badge: '$record.category',
      metadata: [{ field: 'price', format: 'currency' }],
    })
    expect(result.title).toBe('$record.name')
    expect(result.metadata).toHaveLength(1)
  })

  test('should accept empty object (all optional)', () => {
    const result = Schema.decodeSync(ListItemTemplateSchema)({})
    expect(result).toBeDefined()
  })

  test('should reject empty metadata array', () => {
    expect(() => Schema.decodeSync(ListItemTemplateSchema)({ metadata: [] })).toThrow()
  })
  test('a metadata entry carries classes of its own, apart from the meta part', () => {
    const template = {
      metadata: [{ field: 'due_date', format: 'short-date', className: 'font-medium text-error' }],
    }
    expect(Schema.decodeSync(ListItemTemplateSchema)(template)).toEqual(template)
  })

  test('should accept a per-entry currency for a plain number column', () => {
    const result = Schema.decodeSync(ListItemTemplateSchema)({
      metadata: [{ field: 'budget', format: 'currency', options: { currency: 'EUR' } }],
    })
    expect(result.metadata?.[0]?.options?.currency).toBe('EUR')
  })

  test('should refuse a currency that is not an ISO 4217 code', () => {
    expect(() =>
      Schema.decodeSync(ListItemTemplateSchema)({
        metadata: [{ field: 'budget', format: 'currency', options: { currency: 'euro' } }],
      })
    ).toThrow()
    expect(() =>
      Schema.decodeSync(ListItemTemplateSchema)({
        metadata: [{ field: 'budget', format: 'currency', options: { currency: 'eur' } }],
      })
    ).toThrow()
  })
})

describe('ListDisplaySchema', () => {
  test('should accept full list display config', () => {
    const result = Schema.decodeSync(ListDisplaySchema)({
      itemTemplate: { title: '$record.name' },
      emptyMessage: 'No results',
      loadMore: 'infinite',
      highlight: true,
      divider: true,
      maxItems: 50,
    })
    expect(result.loadMore).toBe('infinite')
    expect(result.maxItems).toBe(50)
  })

  test('should accept loadMore button', () => {
    const result = Schema.decodeSync(ListDisplaySchema)({ loadMore: 'button' })
    expect(result.loadMore).toBe('button')
  })

  test('should accept empty object', () => {
    const result = Schema.decodeSync(ListDisplaySchema)({})
    expect(result).toBeDefined()
  })

  test('should reject invalid loadMore value', () => {
    expect(() => Schema.decodeUnknownSync(ListDisplaySchema)({ loadMore: 'scroll' })).toThrow()
  })

  test('should reject zero maxItems', () => {
    expect(() => Schema.decodeSync(ListDisplaySchema)({ maxItems: 0 })).toThrow()
  })
})

// ---------------------------------------------------------------------------
// list dataSource.system (inherited via the shared dataBoundFields union)
// ---------------------------------------------------------------------------

describe('list dataSource.system (inherited via dataBoundFields)', () => {
  const decodeList = Schema.decodeUnknownSync(
    Schema.Struct({ type: ListTypeLiteral, ...listFields })
  )

  test('a list accepts a system read-endpoint data source', () => {
    const result = decodeList({
      type: 'list',
      dataSource: {
        system: { endpoint: '/api/admin/automations/runs', rowsKey: 'items', idKey: 'id' },
      },
      listDisplay: { itemTemplate: { title: '$record.automationName' } },
    })
    if (result.dataSource === undefined || !('system' in result.dataSource)) {
      throw new Error('expected a system data source on the list')
    }
    expect(result.dataSource.system.endpoint).toBe('/api/admin/automations/runs')
    expect(result.dataSource.system.rowsKey).toBe('items')
  })
})

describe('ListDisplaySchema — itemLayout', () => {
  test('decodes inline and stacked, and refuses anything else', () => {
    const decode = Schema.decodeUnknownSync(ListDisplaySchema)
    expect(decode({ itemLayout: 'stacked' }).itemLayout).toBe('stacked')
    expect(decode({ itemLayout: 'inline' }).itemLayout).toBe('inline')
    expect(() => decode({ itemLayout: 'grid' })).toThrow()
  })
})

describe('ListDisplaySchema — hideWhenEmpty', () => {
  test('decodes a boolean, leaves the key absent by default, and refuses anything else', () => {
    const decode = Schema.decodeUnknownSync(ListDisplaySchema)
    expect(decode({ hideWhenEmpty: true }).hideWhenEmpty).toBe(true)
    expect(decode({ hideWhenEmpty: false }).hideWhenEmpty).toBe(false)
    expect(decode({})).not.toHaveProperty('hideWhenEmpty')
    expect(() => decode({ hideWhenEmpty: 'yes' })).toThrow()
  })
})
