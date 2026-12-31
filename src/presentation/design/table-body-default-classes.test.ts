/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { resolveClasses } from '@/presentation/design/resolve-classes'
import {
  computeTableBodyClasses,
  computeTableCellClasses,
  computeTableCellCursorClasses,
  computeTableCheckboxCellClasses,
  computeTableCheckboxClasses,
  computeTableCheckboxHeaderRowClasses,
  computeTableCheckboxControlClasses,
  computeTableCheckboxIndicatorClasses,
  computeTableFillHandleClasses,
  computeTableFillPreviewClasses,
  computeTableFrozenCellClasses,
  computeTableRowClasses,
  computeTableRowNumberClasses,
} from './table-body-default-classes'
import { computeTableHeaderCellClasses } from './table-shell-default-classes'
import type { RowHeight } from '@/domain/models/app/pages/components/component-types/data/table/schema'

/** The utilities Tailwind resolves on the padding axis. */
const paddingUtilities = (classes: string): readonly string[] =>
  classes.split(' ').filter((c) => /^p[xytrblse]?-/.test(c))

const ROW_HEIGHTS: readonly RowHeight[] = ['short', 'medium', 'tall']

describe('table-body-default-classes', () => {
  // ──────────────────────────────────────────────────────────────────────────
  // CELL
  // ──────────────────────────────────────────────────────────────────────────

  test('every row height yields a distinct, explicit cell height', () => {
    const heights = ROW_HEIGHTS.map((rowHeight) => computeTableCellClasses({ rowHeight }))
    expect(new Set(heights).size).toBe(heights.length)
    expect(computeTableCellClasses({ rowHeight: 'short' })).toContain('h-9')
    expect(computeTableCellClasses({ rowHeight: 'medium' })).toContain('h-11')
    expect(computeTableCellClasses({ rowHeight: 'tall' })).toContain('h-14')
  })

  /**
   * Density is a VERTICAL question — how many records fit on a screen. Coupling
   * the horizontal gutter to it would move every column sideways each time the
   * reader changed row height.
   */
  test('x-padding is constant across densities; only the height moves', () => {
    const gutters = ROW_HEIGHTS.map((rowHeight) =>
      computeTableCellClasses({ rowHeight })
        .split(' ')
        .filter((c) => c.startsWith('px-'))
        .join(' ')
    )
    expect(new Set(gutters).size).toBe(1)
    expect(gutters[0]).toBe('px-2')
  })

  test('a cell clips its value to one line so a row is its density height', () => {
    const out = computeTableCellClasses({ rowHeight: 'medium' })
    expect(out).toContain('whitespace-nowrap')
    expect(out).toContain('overflow-hidden')
    expect(out).toContain('text-ellipsis')
    expect(out).toContain('align-middle')
  })

  /**
   * The body takes the LARGER type step and the header keeps the smaller one:
   * a table is read for its values.
   */
  test('body cells read one step above the header', () => {
    expect(computeTableCellClasses({ rowHeight: 'medium' })).toContain('text-sm')
    expect(computeTableHeaderCellClasses()).toContain('text-xs')
  })

  test('an author padding replaces the recipe padding outright', () => {
    const merged = resolveClasses(computeTableCellClasses({ rowHeight: 'medium' }), 'p-8')
    expect(paddingUtilities(merged)).toEqual(['p-8'])
  })

  // ──────────────────────────────────────────────────────────────────────────
  // BODY
  // ──────────────────────────────────────────────────────────────────────────

  /**
   * A grid emits MANY `<tbody>` elements, not one — a bucket per group, plus
   * separate ones for the skeleton and the empty state — and each of them needs
   * this string. The separator lives here rather than on the row for a reason
   * worth pinning: `divide-y` rules BETWEEN siblings, so the last row of a
   * group carries no rule and the group's own boundary is not doubled.
   */
  test('a body group paints the raised surface and rules between its rows', () => {
    const out = computeTableBodyClasses()
    expect(out).toContain('divide-y')
    expect(out).toContain('divide-border')
    expect(out).toContain('bg-card')
  })

  /**
   * The body is the surface the rows sit ON; the row states paint over it. A
   * body that carried a row's own tone would make `striped` and `selected`
   * fight the element beneath them instead of replacing it.
   */
  test('a body group holds no row state and no cell padding', () => {
    const out = computeTableBodyClasses()
    expect(paddingUtilities(out)).toHaveLength(0)
    expect(out).not.toContain('hover:')
    expect(out).not.toContain('bg-muted')
  })

  // ──────────────────────────────────────────────────────────────────────────
  // ROW
  // ──────────────────────────────────────────────────────────────────────────

  test('every row state is distinct and carries the shared hover', () => {
    const states = (['default', 'striped', 'selected', 'filled'] as const).map((state) =>
      computeTableRowClasses({ state })
    )
    for (const out of states) {
      expect(out).toContain('hover:bg-muted/50')
      expect(out).toContain('transition-colors')
    }
    // `filled` is base-only, so it collides with `default` by construction —
    // three distinct paints across four states is the correct count.
    expect(new Set(states).size).toBe(3)
  })

  test('striping lands one step lighter than selection, on the muted well', () => {
    expect(computeTableRowClasses({ state: 'striped' })).toContain('bg-muted/30')
    expect(computeTableRowClasses({ state: 'selected' })).toContain('bg-muted')
    expect(computeTableRowClasses({ state: 'selected' })).not.toContain('bg-muted/30')
  })

  /**
   * Selection is a NEUTRAL well. A primary tint would wash the whole selected
   * row in the saturated brand hue of an app that overrides `primary` — a
   * chrome surface taking a colour that belongs to controls.
   */
  test('selection never spends the primary hue', () => {
    expect(computeTableRowClasses({ state: 'selected' })).not.toContain('primary')
  })

  /**
   * ADR-024 A7 ruling 1: record data owns the colour channel. A `rowColorField`
   * fill arrives as an inline style, and the recipe must emit no fill utility
   * that would compete for the same declaration.
   */
  test('a filled row emits no background utility of its own', () => {
    const out = computeTableRowClasses({ state: 'filled' })
    expect(out).toBe(computeTableRowClasses())
    expect(out).not.toMatch(/(^| )bg-/)
  })

  test('the default row omits both fills', () => {
    const out = computeTableRowClasses()
    expect(out).not.toMatch(/(^| )bg-/)
  })

  // ──────────────────────────────────────────────────────────────────────────
  // CURSOR + FILL
  // ──────────────────────────────────────────────────────────────────────────

  /**
   * An attribute alone paints nothing unless a rule in the compiled stylesheet
   * answers it. These assertions are what keep the paint attached to the
   * behaviour.
   */
  test('the cursor paints an INSET ring — a collapsed-border td has no box to outline', () => {
    const out = computeTableCellCursorClasses()
    expect(out).toContain('inset-ring-2')
    expect(out).toContain('inset-ring-primary')
    expect(out).not.toContain('outline')
  })

  /**
   * A ring utility rather than a composed `shadow-[inset_…]`: the two compose in
   * separate box-shadow slots, so a cursor on a frozen cell keeps its edge shadow.
   */
  test('both markers ring in the primary ink, never a composed shadow', () => {
    for (const out of [computeTableCellCursorClasses(), computeTableFillPreviewClasses()]) {
      expect(out).not.toContain('shadow-[inset')
      expect(out).toContain('inset-ring-primary')
    }
  })

  test('the fill preview is a thinner ring than the cursor it anchors on', () => {
    const preview = computeTableFillPreviewClasses()
    expect(preview).toContain('inset-ring-1')
    expect(preview).toContain('bg-muted')
    expect(preview).not.toBe(computeTableCellCursorClasses())
  })

  test('the fill handle sits on the cursor cell corner, above its content', () => {
    const out = computeTableFillHandleClasses()
    expect(out).toContain('absolute')
    expect(out).toContain('right-0')
    expect(out).toContain('bottom-0')
    expect(out).toContain('cursor-crosshair')
    expect(out).toContain('bg-primary')
  })

  // ──────────────────────────────────────────────────────────────────────────
  // FROZEN CELL + ROW NUMBER + CHECKBOX CELL
  // ──────────────────────────────────────────────────────────────────────────

  /**
   * The opaque fill is load-bearing rather than decorative: a `<tr>`'s
   * background is not inherited by a positioned child, so without one the
   * columns scrolling underneath read straight through the pinned values.
   */
  test('a frozen cell is opaque and casts a LEADING edge shadow', () => {
    const out = computeTableFrozenCellClasses()
    expect(out).toContain('bg-card')
    expect(out).toContain('shadow-[4px_0_8px_-4px_')
    expect(out).toContain('relative')
  })

  test('row numbers use tabular figures so the ordinals stay in a column', () => {
    const out = computeTableRowNumberClasses()
    expect(out).toContain('tabular-nums')
    expect(out).toContain('text-muted-foreground')
  })

  test('the checkbox column is a gutter, not an empty first column', () => {
    expect(computeTableCheckboxCellClasses()).toContain('w-8')
  })

  /**
   * Without the size and the accent a checkbox falls through to the user
   * agent's own control, at its own size and in its own blue. Asserting both is
   * asserting that a checkbox anywhere in the grid is a 16px box in the
   * platform's ink.
   */
  test('every checkbox in the grid is the shadcn 16px box, filled with the primary once ticked', () => {
    for (const out of [
      computeTableCheckboxControlClasses(),
      computeTableCheckboxControlClasses({ interactive: true }),
    ]) {
      expect(out).toContain('size-4')
      expect(out).toContain('appearance-none')
      expect(out).toContain('checked:bg-primary')
      expect(out).toContain('indeterminate:bg-primary')
    }
    expect(computeTableCheckboxIndicatorClasses()).toContain('peer-checked:visible')
  })

  /**
   * `interactive` is about the CLICK TARGET. The columns menu's toggle sits
   * inside a `<label>` that already carries the pointer and `cursor` inherits,
   * so the default arm must NOT emit one — a second claim on a decision that
   * label has made.
   */
  test('only a directly-clicked checkbox asks for the pointer cursor', () => {
    expect(computeTableCheckboxControlClasses({ interactive: true })).toContain('cursor-pointer')
    expect(computeTableCheckboxControlClasses()).not.toContain('cursor-pointer')
  })

  /**
   * WCAG 2.2's 24px target (SC 2.5.8) without growing the 36px row: the label
   * is a padded 24px box that takes its padding back with a negative margin,
   * and reaches no further than its own box, so nothing around it overflows.
   */
  test('a grid checkbox offers a 24px target with its own box', () => {
    const wrapper = computeTableCheckboxClasses().split(' ')
    expect(wrapper).toContain('size-6')
    expect(wrapper).toContain('p-1')
    expect(wrapper).toContain('-m-1')
    expect(wrapper.some((token) => token.startsWith('before:'))).toBe(false)
    expect(computeTableCheckboxHeaderRowClasses().split(' ')).toEqual(['py-1', '-my-1'])
    expect(computeTableCheckboxIndicatorClasses()).toContain('inset-1')
    expect(computeTableCheckboxControlClasses().split(' ')).toContain('relative')
  })
})
