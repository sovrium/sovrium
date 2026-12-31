/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validatePageEmailExports } from './page-email-export-validation'

const configWith = (view: string) => ({
  tables: [
    {
      id: 1,
      name: 'orders',
      views: [
        { id: 'open', name: 'Open orders', filters: { field: 'status', operator: 'equals' } },
        { id: 'totals', name: 'Totals', query: 'SELECT status FROM orders' },
      ],
    },
  ],
  pages: [
    {
      name: 'desk',
      path: '/desk',
      components: [
        {
          type: 'button',
          content: 'Email',
          action: { action: 'openEmailExport', table: 'orders', view },
        },
      ],
    },
  ],
})

describe('validatePageEmailExports', () => {
  test('a button sending a described view passes', () => {
    expect(validatePageEmailExports(configWith('open'))).toEqual([])
    expect(validatePageEmailExports(configWith('Open orders'))).toEqual([])
  })

  test('a button sending a view written as a query is refused, by its id or its name', () => {
    for (const view of ['totals', 'Totals']) {
      expect(validatePageEmailExports(configWith(view))).toEqual([
        "Page 'desk': openEmailExport.view: the view 'totals' of table 'orders' is written as a query, which is never served as records. Bind the table directly, or a view described by fields, filters and sorts, instead.",
      ])
    }
  })

  test('a view or a table the config does not declare is left to the button', () => {
    expect(validatePageEmailExports(configWith('nope'))).toEqual([])
    expect(validatePageEmailExports({ pages: configWith('totals').pages })).toEqual([])
  })
})
