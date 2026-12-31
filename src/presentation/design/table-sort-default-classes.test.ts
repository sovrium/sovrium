/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  computeTableSortButtonClasses,
  computeTableSortGlyphClasses,
  computeTableSortRowClasses,
} from './table-sort-default-classes'

describe('table-sort-default-classes', () => {
  test('sort glyph separates active from inactive by tone', () => {
    const active = computeTableSortGlyphClasses({ active: true })
    const inactive = computeTableSortGlyphClasses({ active: false })
    expect(active).toContain('text-foreground')
    expect(inactive).toContain('text-muted-foreground')
    expect(active).not.toBe(inactive)
  })

  test('the resting glyph is offered only while its header is pointed at or focused', () => {
    const inactive = computeTableSortGlyphClasses({ active: false }).split(' ')
    expect(inactive).toContain('invisible')
    expect(inactive).toContain('group-hover/th:visible')
    expect(inactive).toContain('group-focus-within/th:visible')
    expect(computeTableSortGlyphClasses({ active: true })).not.toContain('invisible')
  })

  test('the sort button carries a visible focus ring', () => {
    expect(computeTableSortButtonClasses()).toContain('focus-visible:ring-ring/50')
  })

  test('the sort button reaches 24px with its own box, its row taking the padding back', () => {
    const button = computeTableSortButtonClasses().split(' ')
    expect(button).toContain('py-1')
    expect(button.some((token) => token.startsWith('before:'))).toBe(false)
    expect(computeTableSortRowClasses().split(' ')).toContain('-my-1')
  })
})
