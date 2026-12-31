/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { deriveOptionChipColors } from '@/domain/kernel/color/option-chip-color'
import { resolveCellFill } from './row-color'

const navy = '#1e3a8a'

describe('resolveCellFill', () => {
  test('draws a hand text colour over no fill', () => {
    expect(resolveCellFill({ id: 1, _cellTextColors: { spent: navy } }, 'spent')).toEqual({
      color: navy,
    })
  })

  test('draws a hand text colour over a hand fill', () => {
    const record = { id: 1, _cellColors: { spent: '#fde68a' }, _cellTextColors: { spent: navy } }
    expect(resolveCellFill(record, 'spent')).toEqual({ backgroundColor: '#fde68a', color: navy })
  })

  test("gives a cell a view's rule or scale fills that fill's legible text, not the hand colour", () => {
    const record = {
      id: 1,
      _colors: { cells: { spent: '#ff8080' } },
      _cellColors: { spent: '#fde68a' },
      _cellTextColors: { spent: navy },
    }
    expect(resolveCellFill(record, 'spent')).toEqual({
      backgroundColor: '#ff8080',
      color: deriveOptionChipColors('#ff8080')?.foreground,
    })
  })
})
