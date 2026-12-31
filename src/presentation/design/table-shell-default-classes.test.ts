/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { computeTableCellClasses } from './table-body-default-classes'
import {
  computeTableElementClasses,
  computeTableHeaderCellClasses,
  computeTableHeaderRowClasses,
  computeTableResizeHandleClasses,
  computeTableScrollEdgeClasses,
  computeTableShellClasses,
} from './table-shell-default-classes'
import type { RowHeight } from '@/domain/models/app/pages/components/component-types/data/table/schema'

const ROW_HEIGHTS: readonly RowHeight[] = ['short', 'medium', 'tall']

describe('table-shell-default-classes', () => {
  // ──────────────────────────────────────────────────────────────────────────
  // SHELL
  // ──────────────────────────────────────────────────────────────────────────

  /**
   * The shell sits on `bg-RAISED`, not `bg`: a frame at the page's own tone
   * would leave the border doing all the work of separating a surface from the
   * ground it is lifted off.
   */
  test('shell paints a RAISED surface, never the page ground', () => {
    const out = computeTableShellClasses()
    expect(out).toContain('bg-card')
    expect(out).not.toMatch(/(^|\s)bg-background(\s|$)/)
    expect(out).toContain('border-border')
    expect(out).toContain('rounded-[var(--radius-md,')
    expect(out).toContain('overflow-hidden')
  })

  test('shell ships no width — placement stays with the caller', () => {
    expect(computeTableShellClasses()).not.toContain('w-full')
  })

  // ──────────────────────────────────────────────────────────────────────────
  // TABLE ELEMENT + HEADER
  // ──────────────────────────────────────────────────────────────────────────

  test('table element collapses its borders so column seams are one rule, not two', () => {
    expect(computeTableElementClasses()).toContain('border-collapse')
  })

  /**
   * `table-fixed` is what this grid cannot have: it caps the table at its
   * container, and the frozen-column contract is asserted against the
   * horizontal scroll that only exists when the table can outgrow it.
   * `min-w-full` is the half that keeps both behaviours.
   */
  test('the table can still outgrow its scroll box — the pin contract needs it to', () => {
    const out = computeTableElementClasses()
    expect(out).toContain('min-w-full')
    expect(out).not.toContain('table-fixed')
  })

  /**
   * The header row is EMPTY on purpose and stays a computer rather than
   * becoming an omission, so the `<thead>` keeps one named seam.
   */
  test('header row carries no fill; its separation is the header cell rule', () => {
    expect(computeTableHeaderRowClasses()).toBe('')
    expect(computeTableHeaderCellClasses()).toContain('border-b')
    expect(computeTableHeaderCellClasses()).toContain('border-border')
  })

  /**
   * The decoupling this module exists for: a header's padding is a constant of
   * the design, not a function of how much air the reader wants around VALUES.
   * A header that grew with `rowHeight` would turn a row-density control into
   * one that also inflated the chrome above the rows.
   */
  test('header cell padding is fixed and does NOT track the row height', () => {
    const header = computeTableHeaderCellClasses()
    for (const rowHeight of ROW_HEIGHTS) {
      expect(header).not.toBe(computeTableCellClasses({ rowHeight }))
    }
    expect(header).toContain('px-2')
    // A density DECISION, not a literal — `design.density` has to reach it.
    expect(header).toContain('pt-(--sv-density-row-y)')
    expect(computeTableHeaderCellClasses({ inTable: false })).toContain('py-(--sv-density-row-y)')
  })

  /**
   * Under `border-collapse` the header rule is shared with the first body row,
   * so the header row owns half of it: the half pixel of extra bottom padding
   * is what draws the row, and the grid holding it, on a whole pixel.
   */
  test('a header cell inside a table pads its bottom by the half rule it shares', () => {
    expect(computeTableHeaderCellClasses()).toContain('pb-[calc(var(--sv-density-row-y)+0.5px)]')
    expect(computeTableHeaderCellClasses({ inTable: false })).not.toContain('0.5px')
  })

  test('header cell is base-nova TableHead: medium weight, foreground, never a tint', () => {
    const out = computeTableHeaderCellClasses()
    expect(out).toContain('font-medium')
    expect(out).toContain('text-foreground')
    expect(out).toContain('border-border')
    expect(out).not.toContain('bg-[')
    expect(out).not.toContain('uppercase')
  })

  test('header cell clips an overlong label rather than wrapping the row taller', () => {
    const out = computeTableHeaderCellClasses()
    expect(out).toContain('whitespace-nowrap')
    expect(out).toContain('overflow-hidden')
    expect(out).toContain('text-ellipsis')
  })

  // ──────────────────────────────────────────────────────────────────────────
  // RESIZE HANDLE
  // ──────────────────────────────────────────────────────────────────────────

  /**
   * `resize-handle` is a CONTRACT, not styling: spec locators resolve the
   * affordance as `.resize-handle, [data-resize-handle]`, so dropping the class
   * half of that pair makes the handle unaddressable.
   */
  test('resize handle keeps its locator class and is invisible until hover', () => {
    const out = computeTableResizeHandleClasses()
    expect(out).toContain('resize-handle')
    expect(out).toContain('opacity-0')
    expect(out).toContain('hover:opacity-100')
    expect(out).toContain('cursor-col-resize')
    expect(out).toContain('hover:bg-primary')
  })
})

/** The alpha of the edge shadow a class token paints, or `undefined` when it paints none. */
const edgeAlphaOf = (token: string | undefined): number | undefined => {
  const alpha = token?.match(/_\/_([0-9.]+)\)\]$/)?.[1]
  return alpha === undefined ? undefined : Number(alpha)
}

describe('computeTableScrollEdgeClasses', () => {
  const tokens = computeTableScrollEdgeClasses().split(' ')
  const light = tokens.find((token) => token.startsWith('shadow-['))
  const dark = tokens.find((token) => token.startsWith('dark:shadow-['))

  test('the edge is an inward shadow on the light surface', () => {
    expect(light).toContain('inset_-12px_0_8px_-8px')
    expect(edgeAlphaOf(light)).toBeGreaterThan(0)
  })

  test('the dark surface takes a stronger tone of the same edge, so it still reads', () => {
    expect(dark).toContain('inset_-12px_0_8px_-8px')
    expect(edgeAlphaOf(dark)).toBeGreaterThanOrEqual(2 * (edgeAlphaOf(light) ?? 1))
  })
})
