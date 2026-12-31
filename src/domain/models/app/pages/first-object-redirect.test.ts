/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { fillHrefTemplate, findFirstObjectSource, pickFirstObject } from './first-object-redirect'

describe('findFirstObjectSource', () => {
  test('finds a component-level rows endpoint and its rowsKey', () => {
    const page = {
      components: [
        { type: 'list', dataSource: { system: { endpoint: '/api/x', rowsKey: 'records' } } },
      ],
    }
    expect(findFirstObjectSource(page)).toEqual({
      kind: 'system',
      endpoint: '/api/x',
      rowsKey: 'records',
    })
  })

  test('defaults rowsKey to the envelope default when unstated', () => {
    const page = { components: [{ type: 'list', dataSource: { system: { endpoint: '/api/x' } } }] }
    expect(findFirstObjectSource(page)).toEqual({
      kind: 'system',
      endpoint: '/api/x',
      rowsKey: 'items',
    })
  })

  test('finds a nested endpoint — the source need not be a top-level component', () => {
    const page = {
      components: [
        {
          type: 'container',
          children: [{ type: 'list', dataSource: { system: { endpoint: '/api/deep' } } }],
        },
      ],
    }
    expect(findFirstObjectSource(page)).toMatchObject({ endpoint: '/api/deep' })
  })

  test('a page-level list binding wins over a component endpoint', () => {
    // It is the PAGE's own binding, so it is what "the page's list" means.
    const page = {
      dataSource: { table: 'products', mode: 'list' },
      components: [{ type: 'list', dataSource: { system: { endpoint: '/api/x' } } }],
    }
    expect(findFirstObjectSource(page)).toEqual({ kind: 'table', table: 'products' })
  })

  test('a page-level SINGLE binding is not a list', () => {
    const page = { dataSource: { table: 'products', mode: 'single' } }
    expect(findFirstObjectSource(page)).toBeUndefined()
  })

  test('a page with no list source resolves nothing', () => {
    expect(findFirstObjectSource({ components: [{ type: 'text', content: 'hi' }] })).toBeUndefined()
  })
})

describe('fillHrefTemplate', () => {
  test('fills a placeholder from the row', () => {
    expect(fillHrefTemplate('/products/{name}', { name: 'anvil' })).toBe('/products/anvil')
  })

  test('fills several placeholders', () => {
    expect(fillHrefTemplate('/t/{table}/r/{id}', { table: 'orders', id: 7 })).toBe('/t/orders/r/7')
  })

  test('percent-encodes a value that is not path-safe', () => {
    expect(fillHrefTemplate('/products/{name}', { name: 'a b/c' })).toBe('/products/a%20b%2Fc')
  })

  test('an unfillable placeholder yields NO href rather than a broken one', () => {
    // A 302 to a path that does not exist is strictly worse than rendering the
    // page and letting the operator see its own list.
    expect(fillHrefTemplate('/products/{slug}', { name: 'anvil' })).toBeUndefined()
    expect(fillHrefTemplate('/products/{name}', { name: '' })).toBeUndefined()
    expect(fillHrefTemplate('/products/{name}', { name: null })).toBeUndefined()
  })

  test('an object-valued field is not an address', () => {
    expect(fillHrefTemplate('/p/{attachment}', { attachment: { url: '/x' } })).toBeUndefined()
  })

  test('a template with no placeholder passes through', () => {
    expect(fillHrefTemplate('/products/first', {})).toBe('/products/first')
  })
})

describe('pickFirstObject', () => {
  test('passes over the rows that count nothing for the first that holds something', () => {
    const rows = [
      { name: 'corrections', rowCount: 0 },
      { name: 'movements', rowCount: 2 },
      { name: 'products', rowCount: 1 },
    ]
    expect(pickFirstObject(rows)?.name).toBe('movements')
  })

  test('falls back to the first row when none holds anything', () => {
    expect(
      pickFirstObject([
        { name: 'a', rowCount: 0 },
        { name: 'b', rowCount: 0 },
      ])?.name
    ).toBe('a')
  })

  test('a list whose rows carry no count opens its first, and an empty list none', () => {
    expect(pickFirstObject([{ name: 'a' }, { name: 'b', rowCount: 3 }])?.name).toBe('b')
    expect(pickFirstObject([{ name: 'a' }, { name: 'b' }])?.name).toBe('a')
    expect(pickFirstObject([])).toBeUndefined()
  })
})
