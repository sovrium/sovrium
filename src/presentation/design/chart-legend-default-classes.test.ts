/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The legend recipe's load-bearing contract: which role token the chip spends,
 * that the hidden axis is real, that the swatch carries no colour of its own,
 * and that the strip adds no inset over the shell's. Geometry is not pinned as
 * literals, for the reason given in `chart-default-classes.test.ts`.
 */

import { describe, expect, test } from 'bun:test'
import { computeChartShellClasses } from './chart-default-classes'
import {
  computeChartLegendChipClasses,
  computeChartLegendChipSwatchClasses,
  computeChartLegendClasses,
} from './chart-legend-default-classes'

describe('legend', () => {
  test('the chip paints its caption with the muted role, not the tick role', () => {
    // The caption reads in `muted-foreground`; spending the tick's `sv-fg-subtle` here
    // would flatten the legend into the axis furniture.
    expect(computeChartLegendChipClasses()).toContain('text-muted-foreground')
    expect(computeChartLegendChipClasses()).not.toContain('sv-fg-subtle')
  })

  test('the hidden axis is real — a suppressed series reads as suppressed', () => {
    const shown = computeChartLegendChipClasses()
    const hidden = computeChartLegendChipClasses({ hidden: true })
    expect(hidden).not.toBe(shown)
    expect(hidden.startsWith(shown)).toBe(true)
    expect(shown).not.toContain('opacity-')
  })

  test('the swatch carries no colour of its own', () => {
    // The series paint is a runtime per-series value and arrives as an inline
    // `backgroundColor`; a colour baked into the recipe would either be
    // overridden invisibly or fight it.
    const out = computeChartLegendChipSwatchClasses()
    expect(out).not.toContain('bg-')
    expect(out).toContain('rounded-[var(--radius-sm,')
  })

  test('the strip owns no padding — the shell inset is the only one', () => {
    expect(
      computeChartLegendClasses()
        .split(' ')
        .some((c) => /^p[xytrbl]?-/.test(c))
    ).toBe(false)
    expect(
      computeChartShellClasses()
        .split(' ')
        .some((c) => /^p[xy]-/.test(c))
    ).toBe(true)
  })
})
