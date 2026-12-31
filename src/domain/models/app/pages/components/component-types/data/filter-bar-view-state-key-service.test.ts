/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  filterBarKeyOf,
  filterBarKeysOf,
  namesDeclaredFilterBar,
} from './filter-bar-view-state-key-service'

const bar = (extra: Record<string, unknown> = {}) => ({
  type: 'filter-bar',
  publishes: { bindTo: 'invoices-filter' },
  ...extra,
})

describe('filterBarKeyOf', () => {
  test('keys a bar without an id by its channel', () => {
    expect(filterBarKeyOf('/invoices', bar())).toBe('/invoices#filter-bar:invoices-filter')
  })

  test('keys a bar by its own id when it declares one', () => {
    expect(filterBarKeyOf('/invoices', bar({ props: { id: 'top' } }))).toBe('/invoices#top')
    expect(filterBarKeyOf('/invoices', bar({ props: { id: '' } }))).toBe(
      '/invoices#filter-bar:invoices-filter'
    )
  })

  test('has no key without a channel, or past the longest key', () => {
    expect(filterBarKeyOf('/invoices', { type: 'filter-bar' })).toBeUndefined()
    expect(filterBarKeyOf(`/${'a'.repeat(600)}`, bar())).toBeUndefined()
  })
})

describe('filterBarKeysOf', () => {
  test('finds bars at any depth, and nothing else', () => {
    const nested = bar({ props: { id: 'nested' } })
    const keys = filterBarKeysOf({
      path: '/invoices',
      components: [bar(), { type: 'container', children: [nested] }, { type: 'table' }],
    })
    expect([...keys.values()]).toEqual(['/invoices#filter-bar:invoices-filter', '/invoices#nested'])
    expect(keys.get(nested)).toBe('/invoices#nested')
  })

  test('has none for a page without a declared path', () => {
    expect(filterBarKeysOf({ components: [bar()] }).size).toBe(0)
  })
})

describe('namesDeclaredFilterBar', () => {
  const pages = [{ path: '/invoices', components: [bar()] }]

  test('accepts a key naming a bar of a page', () => {
    expect(namesDeclaredFilterBar(pages, '/invoices#filter-bar:invoices-filter')).toBe(true)
  })

  test('refuses a key naming no bar', () => {
    expect(namesDeclaredFilterBar(pages, '/invoices#filter-bar:other')).toBe(false)
    expect(namesDeclaredFilterBar(pages, '/quotes#filter-bar:invoices-filter')).toBe(false)
  })
})
