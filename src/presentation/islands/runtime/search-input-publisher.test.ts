/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { publishedSearchValue } from './search-input-publisher'

describe('publishedSearchValue', () => {
  test('publishes the trimmed query', () => {
    expect(publishedSearchValue('  Vaillant ', 0)).toBe('Vaillant')
  })

  test('withdraws the param when the box is cleared', () => {
    expect(publishedSearchValue('', 0)).toBe('')
    expect(publishedSearchValue('   ', 0)).toBe('')
  })

  test('withdraws the param while the query is shorter than the minimum', () => {
    expect(publishedSearchValue('ab', 3)).toBe('')
    expect(publishedSearchValue('abc', 3)).toBe('abc')
  })
})
