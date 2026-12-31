/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DesignBreakpointsSchema } from './breakpoints'

const decode = (input: unknown): unknown =>
  Schema.decodeUnknownSync(DesignBreakpointsSchema)(input, { onExcessProperty: 'error' })

describe('DesignBreakpointsSchema', () => {
  test('round-trips the default set', () => {
    const breakpoints = { sm: '640px', md: '768px', lg: '1024px', xl: '1280px', '2xl': '1536px' }

    expect(decode(breakpoints)).toEqual(breakpoints)
  })

  test('stays pixel-only, so two look-alike configs cannot respond differently to a zoom', () => {
    expect(() => decode({ md: '48em' })).toThrow()
    expect(() => decode({ md: '768' })).toThrow()
  })

  test('NAMES a hyphenated key rather than dropping it', () => {
    // A checked KEY schema answers `{ 'md-wide': '768px' }` with `{}` — no
    // error, no breakpoint, and every `md-wide` variant in the config silently
    // inert.
    expect(() => decode({ 'md-wide': '768px' })).toThrow(/md-wide/)
  })
})
