/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  computeTableBulkBarClasses,
  computeTableBulkBarCountClasses,
  computeTablePagerButtonClasses,
  computeTablePagerClasses,
  computeTablePagerSelectClasses,
} from './table-pager-default-classes'

describe('table-pager-default-classes', () => {
  // ──────────────────────────────────────────────────────────────────────────
  // PAGER
  // ──────────────────────────────────────────────────────────────────────────

  /**
   * The footer speaks at `text-xs`, under the `text-sm` cells: the chrome that
   * counts the values never reads louder than them.
   */
  test('the pager speaks at caption weight, below the values it counts', () => {
    const out = computeTablePagerClasses()
    expect(out).toContain('text-xs')
    expect(out).toContain('text-muted-foreground')
    expect(out).not.toContain('text-md')
  })

  /** A footer separates itself from the rows above; a header pager from below. */
  test('the pager rules the edge its position faces', () => {
    expect(computeTablePagerClasses({ position: 'bottom' })).toContain('border-t')
    expect(computeTablePagerClasses({ position: 'top' })).toContain('border-b')
    expect(computeTablePagerClasses({ position: 'top' })).not.toContain('border-t')
  })

  /**
   * Justification stays with the caller: the page-number pager spreads its
   * summary and steps apart, the load-more control centres one button, and both
   * are properties of what the bar holds rather than of the bar.
   */
  test('the pager ships no justification', () => {
    expect(computeTablePagerClasses()).not.toMatch(/justify-/)
  })

  test('the page-size select does not stretch to its widest option', () => {
    const out = computeTablePagerSelectClasses()
    expect(out).toContain('w-auto')
    expect(out).toContain('h-6')
    expect(out).toContain('text-xs')
  })

  test('the page-size select opts into the compact chevron', () => {
    // CSS cannot read a control's height, so the 26px select carries the marker
    // that swaps the full-height 36px end inset for a proportionate one.
    expect(computeTablePagerSelectClasses().split(' ')).toContain('select-compact')
  })

  /**
   * A 28px control inside a bar of 11px type and 6px padding is taller than the
   * bar it sits in — the button would set the footer's height rather than the
   * footer setting the button's. So exactly one height may survive the merge.
   */
  test('a pager step button resolves to ONE height, the shrunken 26px', () => {
    const heights = computeTablePagerButtonClasses()
      .split(' ')
      .filter((c) => c.startsWith('h-'))
    expect(heights).toEqual(['h-6'])
  })

  // ──────────────────────────────────────────────────────────────────────────
  // BULK BAR
  // ──────────────────────────────────────────────────────────────────────────

  /**
   * The selection takes the bottom bar's left half once rows are checked, as a
   * NEUTRAL muted well inside the bar's row — no rule of its own, and never the
   * primary hue: selection is chrome reporting a count, not a call to action.
   */
  test('the selection is a neutral muted well in the bottom bar, not a primary tint', () => {
    const out = computeTableBulkBarClasses()
    expect(out).toContain('bg-muted')
    expect(out).not.toContain('primary')
    expect(out).not.toMatch(/(^| )border-/)
  })

  /** The bottom bar is 36px whatever it holds — summary, selection or controls. */
  test('the bar keeps a 36px floor rather than a fixed height, so a phone can wrap it', () => {
    const out = computeTablePagerClasses({ position: 'bottom' }).split(' ')
    expect(out).toContain('min-h-9')
    expect(out.filter((c) => /^h-\d/.test(c))).toEqual([])
  })

  /**
   * The count changes on every click, and in a proportional face `1 selected`
   * and `11 selected` are different widths — so every button after it would
   * shift sideways each time the reader ticked a row.
   */
  test('the selected count uses tabular digits so the bar does not shift as it changes', () => {
    expect(computeTableBulkBarCountClasses()).toContain('tabular-nums')
  })
})
