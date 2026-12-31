/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { movedRow, moveReferences } from './xlsx-references'

const THREE_LINES = [{ row: 5, added: 2 }]

describe('moveReferences', () => {
  test('a range covering the repeated row grows to every copy', () => {
    expect(moveReferences('SUM(D5:D5)', THREE_LINES)).toBe('SUM(D5:D7)')
    expect(moveReferences('SUM(D4:D6)', THREE_LINES)).toBe('SUM(D4:D8)')
  })

  test('a cell below the repeated row moves down, absolute or not', () => {
    expect(moveReferences('D6*0.2+$D$9', THREE_LINES)).toBe('D8*0.2+$D$11')
    expect(moveReferences('A1+B4', THREE_LINES)).toBe('A1+B4')
  })

  test('copy k of the repeated row moves its relative rows by k, never its absolute ones', () => {
    expect(moveReferences('B5*C5', THREE_LINES, 1)).toBe('B6*C6')
    expect(moveReferences('B5*$C$2', THREE_LINES, 2)).toBe('B7*$C$2')
  })

  test('leaves other sheets, function names and quoted text alone', () => {
    expect(moveReferences('Terms!A9+LOG10(A9)&"A9"', THREE_LINES)).toBe('Terms!A9+LOG10(A11)&"A9"')
  })

  test('movedRow adds the rows every insertion above made', () => {
    expect(movedRow(6, THREE_LINES)).toBe(8)
    expect(movedRow(5, THREE_LINES)).toBe(5)
  })
})
