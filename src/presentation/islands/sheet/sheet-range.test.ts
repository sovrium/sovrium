/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { rangeOf } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-address-service'
import { growOverMerges, isMultiCell, readTypedRange, selectionRangeOf } from './sheet-range'

const BOUNDS = { rows: 1000, columns: 26 }

describe('selectionRangeOf', () => {
  test('normalises any two corners to top-left and bottom-right', () => {
    expect(rangeOf(selectionRangeOf({ row: 4, column: 4 }, { row: 2, column: 2 }, BOUNDS))).toBe(
      'B2:D4'
    )
    expect(rangeOf(selectionRangeOf({ row: 2, column: 4 }, { row: 4, column: 2 }, BOUNDS))).toBe(
      'B2:D4'
    )
  })

  test('a row header and another select the rows between, every column', () => {
    expect(rangeOf(selectionRangeOf({ row: 2, column: 0 }, { row: 4, column: 0 }, BOUNDS))).toBe(
      'A2:Z4'
    )
  })
})

describe('growOverMerges', () => {
  test('grows B2:C2 over the merge C1:D3 to B1:D3, in no more passes than merges reached', () => {
    const merges = [{ top: 1, bottom: 3, left: 3, right: 4 }]
    const grown = growOverMerges({ top: 2, bottom: 2, left: 2, right: 3 }, merges)
    expect(rangeOf(grown.range)).toBe('B1:D3')
    expect(grown.passes).toBeLessThanOrEqual(merges.length)
  })

  test('a range cutting no merge is left as it is', () => {
    expect(growOverMerges({ top: 1, bottom: 1, left: 1, right: 1 }, []).passes).toBe(0)
  })
})

describe('the Name box', () => {
  test('reads a typed range inside the sheet, and nothing else', () => {
    expect(readTypedRange('B2:C3', BOUNDS)).toEqual({ top: 2, bottom: 3, left: 2, right: 3 })
    expect(readTypedRange('B2', BOUNDS)).toBeUndefined()
    expect(readTypedRange('A1:AB2', BOUNDS)).toBeUndefined()
  })

  test('the Range box is proposed a selection of more than one cell', () => {
    expect(isMultiCell({ top: 2, bottom: 3, left: 2, right: 3 })).toBe(true)
    expect(isMultiCell({ top: 2, bottom: 2, left: 2, right: 2 })).toBe(false)
  })
})
