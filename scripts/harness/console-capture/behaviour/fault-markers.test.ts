/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { EMPTY_MARKERS, ERROR_MARKERS } from './fault-markers'

describe('fault markers', () => {
  test('specific first: the generic alert is the LAST error marker', () => {
    expect(ERROR_MARKERS.at(-1)?.selector).toBe('[role="alert"]')
    expect(ERROR_MARKERS.findIndex((m) => m.island === 'toast')).toBeLessThan(
      ERROR_MARKERS.length - 1
    )
  })

  test('every selector is unique and named after an island', () => {
    for (const list of [ERROR_MARKERS, EMPTY_MARKERS]) {
      const selectors = list.map((m) => m.selector)
      expect(new Set(selectors).size).toBe(selectors.length)
      expect(list.every((m) => m.island !== '' && m.selector !== '')).toBe(true)
    }
  })
})
