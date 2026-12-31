/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  formatMeasure,
  formatOptionalMeasure,
  renderSections,
  table,
} from './design-system-markdown-table-service'

describe('table', () => {
  test('writes the header, the separator row and one row per entry', () => {
    expect(table(['Token', 'Value'], [['primary', '#fff']])).toEqual([
      '| Token | Value |',
      '| --- | --- |',
      '| primary | #fff |',
    ])
  })

  test('an authored pipe cannot open a new column', () => {
    const [, , row] = table(['A'], [['left | right']])
    expect(row).not.toBe('| left | right |')
    expect(row?.startsWith('| left ')).toBe(true)
  })
})

describe('renderSections', () => {
  test('drops a section with no lines and frames the rest under an H2', () => {
    expect(
      renderSections([
        { title: 'Empty', lines: [] },
        { title: 'Colors', lines: ['- primary'] },
      ])
    ).toEqual(['## Colors', '', '- primary', ''])
  })
})

describe('formatMeasure', () => {
  test('joins the value and its unit', () => {
    expect(formatMeasure({ value: 4, unit: 'rem' })).toBe('4rem')
    expect(formatOptionalMeasure({ value: 12, unit: 'px' })).toBe('12px')
  })

  test('an absent measure is an empty cell', () => {
    expect(formatOptionalMeasure(undefined)).toBe('')
  })
})
