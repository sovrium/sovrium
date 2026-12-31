/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  computeDividerLabelTextClasses,
  computeDividerLabelWrapperClasses,
  computeDividerRuleClasses,
} from './layout-default-classes'

describe('layout-default-classes', () => {
  test("separator rule colours its border with shadcn's border role (style stays inline)", () => {
    const out = computeDividerRuleClasses()
    expect(out).toContain('border-border')
    expect(out).not.toContain('border-style')
    expect(out).not.toContain('solid')
  })

  test('separator label wrapper is a muted flex row with small-text rhythm', () => {
    const out = computeDividerLabelWrapperClasses()
    expect(out).toContain('flex items-center')
    expect(out).toContain('gap-')
    expect(out).toContain('text-muted-foreground')
  })

  test('separator label text is muted + select-none for passive-chrome reading', () => {
    const out = computeDividerLabelTextClasses()
    expect(out).toContain('text-muted-foreground')
    expect(out).toContain('select-none')
  })

  test('divider rule className is chrome-only (no padding / no shadow / no bg)', () => {
    const out = computeDividerRuleClasses()
    expect(out).not.toContain('p-')
    expect(out).not.toContain('shadow-')
    expect(out).not.toContain('bg-[var(')
  })

  test('every layout recipe returns a distinct, non-empty class list', () => {
    const recipes = [
      computeDividerRuleClasses(),
      computeDividerLabelWrapperClasses(),
      computeDividerLabelTextClasses(),
    ]
    expect(new Set(recipes).size).toBe(recipes.length)
    for (const classes of recipes) expect(classes.trim().length).toBeGreaterThan(0)
  })
})
