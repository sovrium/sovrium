/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { pageReadsAppData } from './page-reads-data-service'

describe('pageReadsAppData', () => {
  test('a page with a component bound to a table, a view or a system source reads data', () => {
    expect(
      pageReadsAppData({ components: [{ type: 'list', dataSource: { table: 'notices' } }] })
    ).toBe(true)
    expect(
      pageReadsAppData({
        components: [
          {
            type: 'container',
            children: [{ type: 'kpi', dataSource: { system: { endpoint: '/api/x' } } }],
          },
        ],
      })
    ).toBe(true)
    expect(pageReadsAppData({ dataSource: { systemSource: 'overview' }, components: [] })).toBe(
      true
    )
  })

  test('a page with a component bound to a read model reads data', () => {
    expect(
      pageReadsAppData({ components: [{ type: 'table', dataSource: { readModel: 'unpaid' } }] })
    ).toBe(true)
  })

  test('a page of text alone reads none', () => {
    expect(pageReadsAppData({ components: [{ type: 'text', content: 'About us' }] })).toBe(false)
    expect(pageReadsAppData(undefined)).toBe(false)
  })
})
