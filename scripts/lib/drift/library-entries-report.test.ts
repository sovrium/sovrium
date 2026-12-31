/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { entriesNoun, formatReport } from './library-entries-report'

describe('library entries report', () => {
  test('should count entries in words', () => {
    expect(entriesNoun(1)).toBe('1 entry')
    expect(entriesNoun(3)).toBe('3 entries')
  })

  test('should group findings by rule and close each group with its remedy', () => {
    const report = formatReport([
      { rule: 'requires', entry: 'recipe/a', detail: 'requires connection/b' },
    ] as never)
    expect(report).toContain('Library Entry Validity: 1 finding(s).')
    expect(report).toContain('requires (1):')
    expect(report).toContain('recipe/a — requires connection/b')
    expect(report).toContain('Ship the required entry first')
  })
})
