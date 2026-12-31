/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateColumnVisibility } from './column-visibility-validation'

const grid = (columns: readonly unknown[]) => ({
  pages: [{ name: 'quotes', path: '/quotes', sections: [{ type: 'table', columns }] }],
})

describe('validateColumnVisibility', () => {
  test('refuses a grid whose every field column starts hidden', () => {
    const messages = validateColumnVisibility(
      grid([
        { field: 'reference', visible: 'hidden' },
        { field: 'amount', visible: 'hidden' },
      ])
    )
    expect(messages).toHaveLength(1)
    expect(messages[0]).toContain('pages[0].sections[0].columns')
    expect(messages[0]).toMatch(/at least one/i)
  })

  test('accepts a grid drawing one column beside hidden ones', () => {
    expect(
      validateColumnVisibility(
        grid([{ field: 'reference' }, { field: 'amount', visible: 'hidden' }])
      )
    ).toEqual([])
  })

  test('judges only the columns that exist: removed ones do not count', () => {
    expect(
      validateColumnVisibility(
        grid([
          { field: 'reference', visible: false },
          { field: 'amount', visible: 'hidden' },
        ])
      )
    ).toHaveLength(1)
  })

  test('ignores a grid with no field column and a config with no pages', () => {
    expect(validateColumnVisibility(grid([{ type: 'actions', actions: [] }]))).toEqual([])
    expect(validateColumnVisibility({})).toEqual([])
    expect(validateColumnVisibility(null)).toEqual([])
  })
})
