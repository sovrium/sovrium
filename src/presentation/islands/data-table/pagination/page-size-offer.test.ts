/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { pageSizeOffer } from './page-size-offer'

describe('pageSizeOffer', () => {
  test('a grid with no pagination offers nothing', () => {
    expect(pageSizeOffer(undefined)).toBeUndefined()
  })
  test('the grid size joins 25, 50 and 100 in increasing order', () => {
    expect(pageSizeOffer({ pageSize: 30 })).toEqual([25, 30, 50, 100])
    expect(pageSizeOffer({ pageSize: 10 })).toEqual([10, 25, 50, 100])
  })
  test('a grid size already offered appears once', () => {
    expect(pageSizeOffer({ pageSize: 25 })).toEqual([25, 50, 100])
    expect(pageSizeOffer({ pageSize: 100 })).toEqual([25, 50, 100])
  })
  test('a grid with no page size starts from the default of 25', () => {
    expect(pageSizeOffer({})).toEqual([25, 50, 100])
  })
})
