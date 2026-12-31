/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateRecordSearchBoxes } from './search-records-validation'

const appWith = (box: Record<string, unknown>) => ({
  tables: [
    { name: 'guides', fields: [] },
    { name: 'erp_orders', fields: [], source: { connection: 'erp' } },
  ],
  pages: [
    {
      name: 'help',
      path: '/help',
      components: [{ type: 'section', children: [{ type: 'search-input', ...box }] }],
    },
  ],
})

describe('validateRecordSearchBoxes', () => {
  test('accepts a records box naming declared tables, and ignores other boxes', () => {
    expect(validateRecordSearchBoxes(appWith({ scope: 'records', tables: ['guides'] }))).toEqual([])
    expect(validateRecordSearchBoxes(appWith({ scope: 'page' }))).toEqual([])
  })

  test('refuses a records box without tables', () => {
    const [refusal] = validateRecordSearchBoxes(appWith({ scope: 'records' }))
    expect(refusal).toMatch(/scope: records[\s\S]*tables/)
    expect(refusal).toContain("Page 'help'")
  })

  test('refuses an undeclared table and an outside table, naming each', () => {
    const refusals = validateRecordSearchBoxes(
      appWith({ scope: 'records', tables: ['guides', 'faqs', 'erp_orders'] })
    )
    expect(refusals).toHaveLength(2)
    expect(refusals[0]).toContain("'faqs'")
    expect(refusals[1]).toContain("'erp_orders'")
  })
})
