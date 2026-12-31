/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  DEFAULT_PAGE_READ_WAIT_MS,
  PAGE_ANSWER_MARGIN_MS,
  pageReadWaitMs,
  pageReadWaitOrDefaultMs,
} from './page-read-wait'

describe('pageReadWaitMs', () => {
  test('a page stops waiting the margin before the default guard would answer it', () => {
    expect(pageReadWaitMs(10)).toBe(8000)
    expect(DEFAULT_PAGE_READ_WAIT_MS).toBe(8000)
  })

  test('follows the guard the operator sets', () => {
    expect(pageReadWaitMs(30)).toBe(28_000)
    expect(pageReadWaitMs(4)).toBe(2000)
  })

  test('a guard that leaves less than the margin of waiting leaves the page no wait of its own', () => {
    expect(pageReadWaitMs(3)).toBeUndefined()
    expect(pageReadWaitMs(2)).toBeUndefined()
    expect(pageReadWaitOrDefaultMs(2)).toBe(DEFAULT_PAGE_READ_WAIT_MS)
    expect(pageReadWaitOrDefaultMs(30)).toBe(28_000)
  })

  test('a guard past what the listener can hold counts at its cap', () => {
    expect(pageReadWaitMs(255)).toBe(251_000 - PAGE_ANSWER_MARGIN_MS)
  })
})
