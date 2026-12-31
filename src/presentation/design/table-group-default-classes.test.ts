/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { computeTableCellClasses } from './table-body-default-classes'
import {
  TABLE_GROUP_INDENT_PX,
  computeTableAddRowClasses,
  computeTableAddRowInputClasses,
  computeTableAddRowTriggerClasses,
  computeTableEmptyStateClasses,
  computeTableGroupCellClasses,
  computeTableGroupRowClasses,
  computeTableGroupSummaryCellClasses,
  computeTableSkeletonBarClasses,
  computeTableSummaryCellClasses,
  computeTableSummaryRowClasses,
} from './table-group-default-classes'
import type { RowHeight } from '@/domain/models/app/pages/components/component-types/data/table/schema'

/** The utilities Tailwind resolves on the padding axis. */
const paddingUtilities = (classes: string): readonly string[] =>
  classes.split(' ').filter((c) => /^p[xytrblse]?-/.test(c))

const ROW_HEIGHTS: readonly RowHeight[] = ['short', 'medium', 'tall']

describe('table-group-default-classes', () => {
  // ──────────────────────────────────────────────────────────────────────────
  // GROUP + SUMMARY
  // ──────────────────────────────────────────────────────────────────────────

  test('a group header sits on GROUND, one step lighter than the summary well', () => {
    expect(computeTableGroupRowClasses()).toContain('bg-background')
    expect(computeTableSummaryRowClasses()).toContain('bg-muted')
  })

  test('group label and summary cells are fixed, never the body density map', () => {
    for (const out of [
      computeTableGroupCellClasses(),
      computeTableGroupSummaryCellClasses(),
      computeTableSummaryCellClasses(),
    ]) {
      expect(out).toContain('px-2')
      expect(out).toContain('text-xs')
      expect(out).toContain('font-medium')
      for (const rowHeight of ROW_HEIGHTS) {
        expect(out).not.toBe(computeTableCellClasses({ rowHeight }))
      }
    }
  })

  /**
   * A whole-view total is the grid's own conclusion; a group's aggregate is an
   * aside beside the group's name. The tone split is what says so.
   */
  test('a footer total reads at full strength, a group aggregate muted', () => {
    expect(computeTableSummaryCellClasses()).toContain('text-foreground')
    expect(computeTableGroupSummaryCellClasses()).toContain('text-muted-foreground')
  })

  /**
   * The indent is a NUMBER rather than a class because a per-level utility
   * cannot be enumerated by a scan-free compiler: a `pl-14` no other module
   * names emits no rule and renders as no indent at all.
   */
  test('the group indent is an inline pixel step, and a modest one', () => {
    expect(TABLE_GROUP_INDENT_PX).toBe(14)
    expect(computeTableGroupCellClasses()).not.toMatch(/(^| )pl-/)
  })

  test('the group label owns the collapse affordance — the whole cell is the toggle', () => {
    expect(computeTableGroupCellClasses()).toContain('cursor-pointer')
  })

  // ──────────────────────────────────────────────────────────────────────────
  // EMPTY STATE + SKELETON
  // ──────────────────────────────────────────────────────────────────────────

  test('the empty state is centred, muted, and at the body type step', () => {
    const out = computeTableEmptyStateClasses()
    expect(out).toContain('text-center')
    expect(out).toContain('text-sm')
    expect(out).toContain('text-muted-foreground')
    expect(paddingUtilities(out).length).toBeGreaterThan(0)
  })

  /**
   * A loading placeholder is a hint at where text will be. Heavier than the
   * values it stands in for, the grid would visibly LIGHTEN on hydration, which
   * reads as content failing to arrive.
   */
  test('the skeleton bar is a hairline hint, not a block heavier than the data', () => {
    const out = computeTableSkeletonBarClasses()
    expect(out).toContain('h-2')
    expect(out).toContain('animate-pulse')
    expect(out).toContain('bg-border')
    expect(out).toContain('rounded-[var(--radius-sm,')
    // Width varies per column and stays with the caller.
    expect(out).not.toMatch(/(^| )w-/)
  })

  // ──────────────────────────────────────────────────────────────────────────
  // ADD ROW
  // ──────────────────────────────────────────────────────────────────────────

  test('the add row is not a record — it sits on ground, like a group header', () => {
    expect(computeTableAddRowClasses()).toBe(computeTableGroupRowClasses())
  })

  test('the add-row trigger is available without asking to be used', () => {
    const out = computeTableAddRowTriggerClasses()
    expect(out).toContain('text-muted-foreground')
    expect(out).toContain('hover:text-foreground')
    expect(out).toContain('text-sm')
  })

  /**
   * `border-strong` at rest rather than `border`: this control sits ON the
   * grid's own ruled surface, so an input drawn in the same tone as the cell
   * borders around it disappears into them.
   */
  test('the inline editor is a narrowed input that separates from the cell rules', () => {
    const out = computeTableAddRowInputClasses()
    expect(out).toContain('h-7')
    expect(out).toContain('border-input')
    expect(out).toContain('focus:border-primary')
    expect(out).toContain('focus:ring-ring')
    expect(out).toContain('focus:outline-none')
  })
})
