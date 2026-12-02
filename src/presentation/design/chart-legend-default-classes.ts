/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Prestyled-by-default paint declarations for the `chart` data view's LEGEND:
 * the `<ul>` strip and each clickable series chip with its colour swatch.
 *
 * The chart's other parts (shell, layout, axis, series marks) and the reasoning
 * shared by every chart recipe — why these live in `presentation/design/`, the
 * class-computer vs SVG-constant split, the colour mapping — are in
 * `chart-default-classes.ts`. The legend is its own file because it is its own
 * job: it is spent by the shadcn chart legend (`islands/parts/chart-primitives
 * .tsx`) alone, and it is DOM, never SVG, so it is classes throughout.
 *
 * ## Type ladder
 *
 * The legend chip's 11px is an exact rung (`text-xs`).
 */

import { TOKENS as T, withVarFallback as v } from '@/presentation/design/css-var'

// ──────────────────────────────────────────────────────────────────────────────
// LEGEND (the `<ul>` strip beside the chart body)
// ──────────────────────────────────────────────────────────────────────────────

// Two axes, because the strip runs along whichever edge of the plot it occupies.
// The canvas draws a 14px gap between chips laid in a ROW (`top` / `bottom`,
// centred over the plot) and a 6px gap between chips STACKED in a column
// (`left` / `right`), where the chips read as a list rather than as a strip.
//
// The column axis was left unmodelled while the shell stacked every legend above
// the body regardless of what was declared — a parameter no caller could reach
// would have read as capability that existed. `legend.position` is a real
// placement now, so both axes are reachable and both are declared here.
//
// No padding of its own: the shell's `px-3 py-2.5` is the card's inset, and the
// legend's old `px-2 py-1` doubled it on the top edge.
const CHART_LEGEND_ROW = 'flex flex-wrap justify-center gap-3.5'

// `shrink-0` so a side legend keeps its content width and the plot absorbs the
// squeeze instead — the body is the element with a `min-w-0` escape hatch.
const CHART_LEGEND_COLUMN = 'flex flex-col shrink-0 gap-1.5'

/**
 * Compute the default className for the legend `<ul>`. `column` is the stacked
 * form used when the legend sits to the left or the right of the plot; the
 * default is the horizontal strip used above and below it.
 *
 * The `chart-legend` locator hook stays in the JSX — it is identity, not paint,
 * and specs select on it (`[class*="legend"]`).
 */
export const computeChartLegendClasses = ({
  column = false,
}: {
  column?: boolean
} = {}): string => (column ? CHART_LEGEND_COLUMN : CHART_LEGEND_ROW)

// ──────────────────────────────────────────────────────────────────────────────
// LEGENDCHIP (one series entry + its swatch)
// ──────────────────────────────────────────────────────────────────────────────

const CHART_LEGEND_CHIP = [
  // canvas: inline-flex, align-items:center, gap:6px
  'inline-flex items-center gap-1.5',
  // A legend chip toggles its series, so it is a 24px target (WCAG 2.2 SC
  // 2.5.8) in its OWN box: the 16px line grows to 24 rather than a layer
  // drawn around it, which would add scroll to the card. A one-letter label
  // still leaves a 24px-wide box.
  'min-h-6 min-w-6',
  // canvas 11px → the `text-xs` rung (11/16), exact. Was `text-md` (14).
  'text-xs',
  // canvas `#565656` (`prose`) → `muted-foreground` per the R-D colour mapping
  'text-muted-foreground',
].join(' ')

const CHART_LEGEND_CHIP_HIDDEN = 'opacity-40'

/**
 * Compute the default className for a legend entry's `<button>`. The `hidden`
 * axis is real: clicking a chip toggles its series off the canvas, and the chip
 * dims to show which series are currently suppressed.
 */
export const computeChartLegendChipClasses = ({
  hidden = false,
}: {
  hidden?: boolean
} = {}): string => (hidden ? `${CHART_LEGEND_CHIP} ${CHART_LEGEND_CHIP_HIDDEN}` : CHART_LEGEND_CHIP)

const CHART_LEGEND_CHIP_SWATCH = [
  // canvas: 10px box, `flex:none`. Was `size-3` (12px).
  'inline-block size-2.5 shrink-0',
  // canvas `border-radius:2px` → the `radius-sm` rung, exact. Was `rounded-sm`.
  `rounded-[${v('radius-sm', T.radiusSm)}]`,
].join(' ')

/**
 * Compute the default className for the colour swatch inside a legend chip.
 * Carries no colour: the series paint is a per-series runtime value and arrives
 * as an inline `backgroundColor`.
 */
export const computeChartLegendChipSwatchClasses = (): string => CHART_LEGEND_CHIP_SWATCH
