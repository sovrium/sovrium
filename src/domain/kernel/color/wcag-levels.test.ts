/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, it } from 'bun:test'
import { contrastLevelOf, WCAG_AA_LARGE_TEXT_RATIO, WCAG_AA_TEXT_RATIO } from './wcag-levels'

describe('the WCAG thresholds', () => {
  it('names the AA body-text and large-text ratios', () => {
    expect(WCAG_AA_TEXT_RATIO).toBe(4.5)
    expect(WCAG_AA_LARGE_TEXT_RATIO).toBe(3)
  })
})

describe('contrastLevelOf', () => {
  it('grades at normal body-text size, on unrounded thresholds', () => {
    expect(contrastLevelOf(21)).toBe('AAA')
    expect(contrastLevelOf(7)).toBe('AAA')
    expect(contrastLevelOf(6.99)).toBe('AA')
    expect(contrastLevelOf(4.5)).toBe('AA')
    expect(contrastLevelOf(4.497)).toBe('fail')
    expect(contrastLevelOf(3)).toBe('fail')
  })
})
