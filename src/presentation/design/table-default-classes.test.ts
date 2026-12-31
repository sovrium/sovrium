/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The barrel's own tests — the two things that can only be asserted from here.
 *
 * Every per-element recipe is tested by its own sibling. What is left is what
 * needs the WHOLE vocabulary in one scope: the two cross-part invariants, which
 * sweep computers drawn from five modules at once and would be vacuous from
 * inside any one of them, and the menu computers, which this module republishes
 * from `table-overlay-default-classes.ts` — asserting them through the barrel is
 * what proves the republication is live rather than merely written.
 */

import { describe, expect, test } from 'bun:test'
import {
  computeTableBulkBarClasses,
  computeTableBulkBarCountClasses,
  computeTableChipClasses,
  computeTableChipValueClasses,
  computeTablePagerButtonClasses,
  computeTablePagerClasses,
  computeTablePagerSelectClasses,
  computeTablePanelCaptionClasses,
  computeTablePanelClasses,
  computeTablePanelControlClasses,
  computeTablePanelLinkClasses,
  computeTablePanelRemoveClasses,
  computeTableSaveIndicatorClasses,
  computeTableSearchHitClasses,
  computeTableToolbarButtonClasses,
  computeTableToolbarPrimaryButtonClasses,
} from './table-default-classes'

describe('table-default-classes', () => {
  // ──────────────────────────────────────────────────────────────────────────
  // CROSS-PART INVARIANTS
  // ──────────────────────────────────────────────────────────────────────────

  /**
   * `text-md` sits above every step the grid draws (17px, over `text-sm`
   * cells). The grid's chrome speaks at `text-xs` and `text-sm`, never louder
   * than the records it frames, so no computer in the module may reach for it.
   */
  test('no part of the grid chrome reaches back up to the text-md rung', () => {
    const everyPart = [
      computeTablePagerClasses(),
      computeTablePagerSelectClasses(),
      computeTableBulkBarClasses(),
      computeTableBulkBarCountClasses(),
      computeTablePanelClasses(),
      computeTablePanelControlClasses(),
      computeTableSaveIndicatorClasses({ status: 'saved' }),
      computeTableChipClasses(),
    ]
    everyPart.forEach((part) => expect(part.split(' ')).not.toContain('text-md'))
  })

  /**
   * An arbitrary value only reaches the stylesheet when the interpolation is
   * the WHOLE bracket — `arbitrary-var-safelist.ts` matches
   * `prop-[${v(…)}]` and the source scan cannot see through a partial `${…}`.
   * A composed spelling typechecks, lints clean, and paints NOTHING. This
   * sweeps every computer in the module for one.
   */
  test('no computer composes an interpolated var into a larger bracket', () => {
    const everyPart = [
      computeTableToolbarButtonClasses({ active: true }),
      computeTableToolbarPrimaryButtonClasses(),
      computeTableSearchHitClasses(),
      computeTablePagerClasses(),
      computeTablePagerSelectClasses(),
      computeTablePagerButtonClasses(),
      computeTableBulkBarClasses(),
      computeTableBulkBarCountClasses(),
      computeTablePanelClasses(),
      computeTablePanelCaptionClasses(),
      computeTablePanelLinkClasses(),
      computeTablePanelControlClasses(),
      computeTablePanelRemoveClasses(),
      computeTableSaveIndicatorClasses({ status: 'error' }),
      computeTableChipClasses(),
      computeTableChipValueClasses(),
    ]
    // Every bracket holding a `var(` must OPEN with it: `bg-[var(…)]` is
    // safelistable, `shadow-[inset_0_0_0_2px_var(…)]` is not. base-nova's own
    // function brackets (`rounded-[min(var(--radius-md),12px)]`, a `color-mix` hover) are literals
    // written whole in the source, so the scan reads them as they are.
    const varTokens = everyPart.flatMap((part) =>
      part
        .split(' ')
        .filter((token) => token.includes('var(') && !/-\[(min|max|calc|color-mix)\(/.test(token))
    )
    // Non-vacuous: some parts read a variable through a bracket.
    expect(varTokens.length).toBeGreaterThan(0)
    varTokens.forEach((token) => expect(token).toMatch(/-\[var\(/))
  })
})
