/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DesignPrinciplesSchema } from './principles'

const decode = Schema.decodeUnknownSync(DesignPrinciplesSchema)

describe('DesignPrinciplesSchema', () => {
  test('accepts an ordered list of principles and preserves that order', () => {
    const principles = [
      'Restraint over ornament',
      'The visitor is the hero, not the product',
      'Colour is spent on error, and nowhere else',
    ]

    // Order is load-bearing: the design-system export renders these top-down,
    // so a schema that reordered or deduplicated would change the argument the
    // author is making.
    expect(decode(principles)).toEqual(principles)
  })

  test('accepts an empty list — an app that has not written its principles yet', () => {
    expect(decode([])).toEqual([])
  })

  test('rejects an empty principle, which reaches the export as a blank bullet', () => {
    expect(() => decode(['Restraint over ornament', ''])).toThrow()
  })

  test('rejects a non-string principle', () => {
    expect(() => decode(['Restraint over ornament', 42])).toThrow()
  })
})
