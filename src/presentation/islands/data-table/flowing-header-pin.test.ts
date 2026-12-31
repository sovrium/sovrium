/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { headerPinOffset } from './flowing-header-pin'

describe('headerPinOffset', () => {
  test('does not move a header whose table still starts below the visible top', () => {
    expect(headerPinOffset({ line: 100, naturalTop: 240, headHeight: 40, tableBottom: 900 })).toBe(
      0
    )
  })

  test('carries the header down by the distance scrolled past it', () => {
    expect(headerPinOffset({ line: 100, naturalTop: -300, headHeight: 40, tableBottom: 900 })).toBe(
      400
    )
  })

  test('never carries the header past the last row of its table', () => {
    expect(headerPinOffset({ line: 100, naturalTop: -800, headHeight: 40, tableBottom: 60 })).toBe(
      820
    )
  })

  test('leaves a header in place once the table has scrolled wholly past', () => {
    expect(
      headerPinOffset({ line: 100, naturalTop: -800, headHeight: 40, tableBottom: -800 })
    ).toBe(0)
  })
})
