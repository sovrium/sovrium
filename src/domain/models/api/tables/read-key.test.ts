/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readKeyOf, readKeyOfAddress, readOfKey } from './read-key'

describe('readKeyOf', () => {
  test('sorts the parameters by name, so the order written never changes the key', () => {
    expect(
      readKeyOf('/api/tables/deals/records', { sort: 'name:asc', limit: '25', page: '1' })
    ).toBe('/api/tables/deals/records?limit=25&page=1&sort=name%3Aasc')
  })

  test('a read with no parameter is its path alone', () => {
    expect(readKeyOf('/api/tables/deals/aggregate', {})).toBe('/api/tables/deals/aggregate')
  })

  test('a repeated parameter keeps the order of its values', () => {
    expect(readKeyOf('/p', { b: ['2', '1'], a: 'x' })).toBe('/p?a=x&b=2&b=1')
  })
})

describe('readKeyOfAddress', () => {
  test('an address and its key agree, whatever the order and origin written', () => {
    const key = readKeyOf('/api/tables/deals/aggregate', {
      groupBy: 'stage',
      aggregate: 'value:sum',
    })
    expect(
      readKeyOfAddress(
        'http://localhost:3000/api/tables/deals/aggregate?groupBy=stage&aggregate=value%3Asum'
      )
    ).toBe(key)
  })
})

describe('readOfKey', () => {
  test('reads a key back as the path and query its GET sends', () => {
    expect(readOfKey('/api/tables/deals/records?filter=%7B%7D&limit=25')).toEqual({
      path: '/api/tables/deals/records',
      query: { filter: ['{}'], limit: ['25'] },
    })
  })
})
