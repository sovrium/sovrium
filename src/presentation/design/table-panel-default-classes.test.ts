/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  computeTableChipClasses,
  computeTableChipValueClasses,
  computeTablePanelCaptionClasses,
  computeTablePanelClasses,
  computeTablePanelControlClasses,
  computeTablePanelLinkClasses,
  computeTablePanelRemoveClasses,
  computeTableSaveIndicatorClasses,
} from './table-panel-default-classes'

/** The utilities Tailwind resolves on the padding axis. */
const paddingUtilities = (classes: string): readonly string[] =>
  classes.split(' ').filter((c) => /^p[xytrblse]?-/.test(c))

describe('table-panel-default-classes', () => {
  // ──────────────────────────────────────────────────────────────────────────
  // PANEL
  // ──────────────────────────────────────────────────────────────────────────

  /**
   * Two E2E assertions read `getComputedStyle(panel).backgroundColor` and
   * reject a transparent sentinel, so the tone may move but the FILL may never
   * be dropped.
   */
  test('the panel keeps a real fill — one step down from the frame, never none', () => {
    const out = computeTablePanelClasses()
    expect(out).toContain(`bg-background`)
    expect(out).not.toContain('bg-transparent')
    expect(out).not.toContain('bg-card')
  })

  test('the filter and sort panels share ONE chrome', () => {
    const out = computeTablePanelClasses()
    expect(out).toContain('flex flex-col')
    expect(paddingUtilities(out)).toEqual(['p-2.5'])
    expect(out).toContain('gap-2')
  })

  /**
   * A panel row is three controls side by side inside a panel that is itself
   * inside the grid; at full 36px control height the row alone would be taller
   * than two records.
   */
  test('a panel control is the narrowed 32px field, separated from the rules', () => {
    const out = computeTablePanelControlClasses()
    expect(out).toContain('h-8')
    expect(out).toContain('border-input')
    expect(out).toContain('text-sm')
  })

  test('the list-box variant grows with its rows and keeps the control surface', () => {
    const out = computeTablePanelControlClasses({ multiple: true })
    expect(out).not.toContain('h-8')
    expect(out).toContain('h-auto')
    expect(out).toContain('min-w-40')
    expect(out).toContain('border-input')
    expect(out).toContain('text-sm')
  })

  /** A caption carries tone only; the panel's own step owns the size. */
  test('a panel caption declares no type step of its own', () => {
    const out = computeTablePanelCaptionClasses()
    expect(out).toBe(`text-muted-foreground`)
    expect(out).not.toMatch(/text-(xs|sm|base|md)/)
  })

  /**
   * `Clear all` and `Close` undo or dismiss. Drawing them as buttons would put
   * three equal-weight affordances beside the one commit the reader came for.
   */
  test('the panel text actions are underlined and muted, not buttons', () => {
    const out = computeTablePanelLinkClasses()
    expect(out).toContain('underline')
    expect(out).toContain('text-muted-foreground')
    expect(out).toContain('hover:text-foreground')
    expect(out).not.toContain('border')
  })

  /**
   * A fixed column so the removes line up down the right edge of a stack of
   * rows whose contents are all different widths.
   */
  test('the remove glyph is a ghost icon-xs button, so removes line up', () => {
    const out = computeTablePanelRemoveClasses().split(' ')
    expect(out).toEqual(expect.arrayContaining(['size-6', 'hover:bg-muted']))
  })

  // ──────────────────────────────────────────────────────────────────────────
  // SAVE INDICATOR
  // ──────────────────────────────────────────────────────────────────────────

  /**
   * `saved` in the success tone would put a green word on the toolbar for the
   * most routine event in the grid — someone editing a cell. Only a FAILURE
   * earns colour, so the indicator never changes hue on the happy path.
   */
  test('every save outcome but a failure is the same quiet grey', () => {
    const muted = `text-muted-foreground`
    expect(computeTableSaveIndicatorClasses({ status: 'idle' })).toContain(muted)
    expect(computeTableSaveIndicatorClasses({ status: 'saving' })).toContain(muted)
    expect(computeTableSaveIndicatorClasses({ status: 'saved' })).toContain(muted)
    expect(computeTableSaveIndicatorClasses({ status: 'saved' })).not.toContain('success')
  })

  test('a failed save is the one status with a hue', () => {
    expect(computeTableSaveIndicatorClasses({ status: 'error' })).toContain(`text-destructive`)
  })

  // ──────────────────────────────────────────────────────────────────────────
  // CHIP
  // ──────────────────────────────────────────────────────────────────────────

  /**
   * A chip is a thing the reader put there and can pick up again, so it sits ON
   * the panel's surface. A WELL on a raised panel would be the elevation upside
   * down.
   */
  test('a chip sits ON the panel ground as an outline badge, not pressed into it', () => {
    const out = computeTableChipClasses()
    expect(out).toContain(`bg-background`)
    expect(out).toContain(`border-border`)
    expect(out).not.toContain(`bg-muted`)
  })

  /**
   * Most of a chip is grammar the reader already chose. The value is the part
   * that distinguishes one chip from the next, so it takes the ink and the rest
   * recedes.
   */
  test('a chip recedes and its value carries the ink', () => {
    expect(computeTableChipClasses()).toContain(`text-muted-foreground`)
    const value = computeTableChipValueClasses()
    expect(value).toContain(`text-foreground`)
    expect(value).toContain('font-medium')
  })
})
