/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  computeRatingHalfClasses,
  computeRatingItemClasses,
  computeRatingRankClasses,
} from './rating-default-classes'

describe('rating recipe', () => {
  test('tones a star by its state: primary when earned, muted otherwise', () => {
    const item = computeRatingItemClasses()
    expect(item).toContain('data-[state=on]:text-primary')
    expect(item).toContain('text-muted-foreground ')
    expect(item).not.toContain('text-muted-foreground/')
  })

  test('draws the earned half of a half star in the primary colour', () => {
    expect(computeRatingHalfClasses()).toContain('text-primary')
  })

  test('rings an input rank when its radio holds keyboard focus', () => {
    expect(computeRatingRankClasses()).toContain('has-[:focus-visible]:ring-ring/50')
  })
})
