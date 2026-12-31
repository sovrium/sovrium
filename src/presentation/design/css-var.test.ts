/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { TOKENS, withVarFallback } from './css-var'

describe('withVarFallback', () => {
  test('rewrites spaces in OKLCH fallback to underscores so Tailwind parses', () => {
    const out = withVarFallback('sv-primary-hover', 'oklch(0.62 0.18 265)')
    expect(out).toBe('var(--sv-primary-hover,oklch(0.62_0.18_265))')
    expect(out).not.toContain(' ')
  })

  test('rewrites every space in a shadow fallback, however many the value has', () => {
    // Read the value off TOKENS rather than restating it: the ramp is a design
    // decision that moves, and a hard-coded copy of one step turns a token
    // change into a test failure that says nothing about the rewriting rule
    // this test is actually for.
    const out = withVarFallback('shadow-md', TOKENS.shadowMd)
    expect(out).toBe(`var(--shadow-md,${TOKENS.shadowMd.replaceAll(' ', '_')})`)
    expect(out).not.toContain(' ')
    // The rewrite has to be doing work — a value with no space would satisfy
    // the two assertions above without exercising anything.
    expect(TOKENS.shadowMd).toContain(' ')
  })

  test('passes through fallbacks with no whitespace unchanged', () => {
    expect(withVarFallback('radius-md', '6px')).toBe('var(--radius-md,6px)')
    expect(withVarFallback('radius-full', '9999px')).toBe('var(--radius-full,9999px)')
  })

  test('preserves hyphenated var names', () => {
    const out = withVarFallback('sv-primary-subtle-fg', TOKENS.primarySubtleFg)
    expect(out.startsWith('var(--sv-primary-subtle-fg,')).toBe(true)
  })
})
