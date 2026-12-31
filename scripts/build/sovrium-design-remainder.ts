/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The Sovrium remainder of the default design: what the shadcn/ui registry
 * snapshot does not declare, and what the recipes not yet ported to shadcn's
 * anatomy still read. TEMPORARY, every part of it.
 *
 * ADR-045 makes shadcn/ui's registry the token source: the colour variables
 * (light and dark), `--radius` and its ladder, and the Geist font families come
 * from `scripts/baselines/shadcn-registry/`, read by
 * `shadcn-registry-to-design-source.ts`. That module completes THIS object into
 * the typed source `generate-default-design.ts` derives its five files from.
 * Nothing here duplicates a value the snapshot declares: a Sovrium role with a
 * shadcn counterpart is neither declared nor emitted — its readers name the
 * shadcn variable (`--background`, `--primary`, `--chart-1` …) directly.
 *
 * What remains, and when it leaves:
 *
 * | Part | Read by |
 * |---|---|
 * | the neutral and semantic ramps, the roles with no shadcn twin (`bg-inset`, `fg-subtle`, `primary-hover`, the status roles) | recipes through `withVarFallback('sv-…')`, the `--color-*` utilities |
 * | the type ladder, spacing, line-heights, weights, tracking, shadows | recipes, the `text-*` rungs Tailwind has no name for (`2xs`, `md`) |
 * | the density ladder | `design.density`, the density-aware recipes (shadcn has no density) |
 * | durations and easings | one recipe (`specialty-ssr-default-classes.ts`) |
 * | `REMAINDER_RADII` (`none`, `base`, `full`) | the control recipes |
 * | the neutral floor (`baseline: 'replace'`) scales | the replaced baseline |
 * | the safelist, the `TOKENS` catalogue order, the inherited projection | the CSS compiler, the islands, the console |
 *
 * Regenerate after ANY edit: `bun run build:default-design`.
 */

import {
  REMAINDER_COLOR_REGISTRATIONS,
  REMAINDER_FLOOR_DARK,
  REMAINDER_FLOOR_LIGHT,
  REMAINDER_ROLE_BRIDGE,
  REMAINDER_V1_DARK,
  REMAINDER_V1_LIGHT,
} from './sovrium-design-remainder-blocks'
import {
  CANONICAL_COLOR_UTILITIES,
  CANONICAL_FONT_UTILITIES,
  INHERITED,
  LEGACY_ALIASES,
  TOKEN_CATALOGUE,
} from './sovrium-design-remainder-views'
import type {
  DesignRemainder,
  DensityStep,
  OrderedScale,
  Scale,
  TokenBlock,
} from './design-source-types'
import type { Design as DesignConfig } from '@/domain/models/app'

/* ─────────────── the sub-objects that survive a `Design` round trip ─────── */

type DesignTokens = DesignConfig

/**
 * The radius steps shadcn/ui's ladder does not name. `sm`…`4xl` come from the
 * snapshot's `--radius` (see `SHADCN_RADIUS_LADDER`); these three are the
 * Sovrium spellings recipes still read: `none` and `full` are the two ends,
 * and `base` is the 4px step the control recipes use until their family port
 * moves them onto shadcn's ladder. Round-trip proven: `design.radius` accepts
 * and preserves each key.
 */
export const REMAINDER_RADII = {
  none: '0px',
  base: '4px',
  full: '9999px',
} as const satisfies NonNullable<DesignTokens['radius']>

/**
 * The elevation ramp — FOUR levels, each naming a thing that floats.
 *
 * A shadow is spent only where something genuinely leaves the page, and the
 * system admits three such things: a menu, a dialog, and the switch thumb.
 * Everything else is bounded by a border, which states an edge more honestly
 * than a blur does. So the ramp is `none` plus one level per floating thing,
 * and a level with no floating thing to name does not exist.
 *
 * Two steps are absent because they fail that test:
 *
 * - `xs` (`0 1px 0 0 rgb(0 0 0 / 0.04)`) would be a hairline pretending to be
 *   elevation. At zero blur and 4% it IS a 1px rule, drawn in the wrong medium
 *   — a `border` renders the same intent, snaps to the device pixel, and
 *   survives a background change.
 * - `xl` (`0 24px 48px -8px …`) would be elevation above the dialog, and
 *   nothing in the system sits above a dialog. Toasts share the dialog plane
 *   and are told apart by their ink ground.
 *
 * The values are single-layer: a second, tight dark layer is invisible at 12px
 * blur and 6% opacity, and costs a second paint pass on every open menu.
 */
export const DEFAULT_SHADOWS = {
  none: 'none',
  /** The switch thumb — the one 1px lift the system admits. */
  sm: '0 1px 2px rgb(0 0 0 / 0.08)',
  /** Menus, popovers, hover cards: floating, but anchored to a trigger. */
  md: '0 4px 12px rgb(0 0 0 / 0.06)',
  /** Dialogs, drawers, toasts: floating free of the page. */
  lg: '0 8px 24px rgb(0 0 0 / 0.12)',
} as const satisfies NonNullable<DesignTokens['elevation']>

/**
 * The font slot shadcn/ui does not declare: `display` follows the sans stack.
 * `sans` and `mono` come from the snapshot (`font-geist.json` and the
 * `font-geist-mono` registry item).
 */
const REMAINDER_FONT_FAMILIES = {
  display: { family: 'var(--font-sans)' },
} as const satisfies NonNullable<NonNullable<DesignTokens['typeScale']>['families']>

/**
 * The density ladder. Round-trip proven, and the second-strongest `satisfies`
 * here: `DensityStepSchema` requires all five of `rowY` / `controlH` /
 * `buttonH` / `gap` / `text`, so a dropped key is a type error rather than a
 * silently thinner step.
 *
 * `compact` IS the `:root` default and its `rowY` / `gap` / `text` are the
 * sizes every app draws by default, so those three must not move without a
 * visual review.
 *
 * ## Why `controlH` and `buttonH` are two numbers
 *
 * A text field and a small button are both "inline controls" only in the sense
 * that they sit on a line: a field is a place to TYPE and wants room for a
 * cursor, a descender and a comfortable click target, while a small button is
 * a label with a box drawn round it and wants to disappear into a toolbar. The
 * reference drawings put them 8px apart — field 36, small button 28 — and
 * under one key no density step could move either alone.
 *
 * The ladder therefore carries both, and both ascend: fields 36 / 40 / 44,
 * buttons 28 / 32 / 36. `roomy`'s field lands exactly on the 44px WCAG 2.2
 * §2.5.8 enhanced target ({@link DENSITY_FLOORS.hit}), which is what a loose
 * step is for.
 */
export const DEFAULT_DENSITY = {
  steps: {
    compact: { rowY: '5px', controlH: '36px', buttonH: '28px', gap: '7px', text: '11px' },
    cozy: { rowY: '8px', controlH: '40px', buttonH: '32px', gap: '10px', text: '13px' },
    roomy: { rowY: '14px', controlH: '44px', buttonH: '36px', gap: '16px', text: '14px' },
  },
} as const satisfies NonNullable<DesignConfig['density']>

/* ───────────── scales with no `Design` home (see the docstring) ─────────── */

/**
 * The `2xs`…`6xl` platform font-size ladder, registered into Tailwind's
 * `--text-*` namespace. `typeScale.steps` is a separate, closed 12-step Struct
 * carrying an app's own SEMANTIC ladder (`display`…`overline`); the two never
 * collide, because their rung names are disjoint.
 *
 * ─── WHY `--text-*` AND NOT `--font-size-*` ─────────────────────────────────
 *
 * `--font-size-*` is not a Tailwind v4 namespace, so no utility would ever read
 * it, and `text-base` would resolve to Tailwind's own `--text-base: 1rem`
 * whatever this block says.
 *
 * Emitting `--text-*` is what makes a rung real — it populates `:root` AND backs
 * the `text-{rung}` utility — so a recipe names `text-base` instead of copying a
 * rem literal.
 *
 * ─── WHY THESE VALUES ───────────────────────────────────────────────────────
 *
 * The ten rungs Tailwind names (`xs` … `6xl`) take Tailwind's default size and
 * leading, the ladder shadcn/ui's blocks are drawn against: `sm` 14px, `base`
 * 16px, `2xl` 24px. An app that declares no `typeScale` therefore draws a
 * shadcn block at the block's own measures.
 *
 * The two rungs only Sovrium has keep their place on a strictly ascending
 * ladder: `2xs` stays 10px, below `xs`, and `md` sits between `base` and `lg`,
 * at 17px. Keeping `md` at 14px would put two rungs at one size.
 */
const FONT_SIZES = {
  '2xs': '0.625rem',
  xs: '0.75rem',
  sm: '0.875rem',
  base: '1rem',
  md: '1.0625rem',
  lg: '1.125rem',
  xl: '1.25rem',
  '2xl': '1.5rem',
  '3xl': '1.875rem',
  '4xl': '2.25rem',
  '5xl': '3rem',
  '6xl': '3.75rem',
} as const satisfies Scale

/**
 * The leading paired with each rung, emitted as `--text-{rung}--line-height`.
 *
 * Emitted rather than inherited, for a discontinuity rather than a preference.
 * Tailwind ships a `--text-{rung}--line-height` modifier for its OWN rungs
 * only, spelled `calc(<leading-rem> / <size-rem>)` so leading lands on the 4px
 * grid. Redeclaring a size without its modifier leaves the stale ratio in place
 * — and, worse, `2xs` and `md` are rungs Tailwind does not have at all, so they
 * would fall through to the browser's `normal` (~1.2) while every rung either
 * side of them sat at 1.4–1.55.
 *
 * The ten Tailwind rungs carry Tailwind's own leading, so redeclaring them is a
 * no-op against a stock theme and keeps the pair explicit; `2xs` and `md` carry
 * leadings on the same 4px grid. The `calc(a/b)` spelling is Tailwind's own,
 * kept because it makes the target readable: the numerator is the leading in
 * rem, the denominator the size.
 */
const FONT_SIZE_LEADINGS = {
  '2xs': 'calc(0.875 / 0.625)',
  xs: 'calc(1 / 0.75)',
  sm: 'calc(1.25 / 0.875)',
  base: 'calc(1.5 / 1)',
  md: 'calc(1.5 / 1.0625)',
  lg: 'calc(1.75 / 1.125)',
  xl: 'calc(1.75 / 1.25)',
  '2xl': 'calc(2 / 1.5)',
  '3xl': 'calc(2.25 / 1.875)',
  '4xl': 'calc(2.5 / 2.25)',
  '5xl': '1',
  '6xl': '1',
} as const satisfies Scale

/** The four weights. No `Design` home at all. */
const FONT_WEIGHTS = {
  regular: '400',
  medium: '500',
  semibold: '600',
  bold: '700',
} as const satisfies Scale

/** The five line-heights. No `Design` home (`typeScale` is per-STEP). */
const LINE_HEIGHTS = {
  none: '1',
  tight: '1.1',
  snug: '1.25',
  normal: '1.55',
  relaxed: '1.7',
} as const satisfies Scale

/** The five tracking steps. No `Design` home. */
const LETTER_SPACINGS = {
  tighter: '-0.022em',
  tight: '-0.012em',
  normal: '0',
  wide: '0.02em',
  caps: '0.04em',
} as const satisfies Scale

/**
 * The spacing scale, as an ORDERED list rather than a record.
 *
 * A record cannot carry this scale. Its keys (`0`, `1`, `2`, …) are
 * integer-like, and JavaScript hoists integer-like keys to the front of a plain
 * object in ascending numeric order regardless of insertion order — so
 * `{ '0': …, px: …, '0-5': …, '1': … }` iterates as 0, 1, 2, … then px, 0-5,
 * 1-5, 2-5, and the emitted CSS silently reorders into a block that still
 * compiles.
 *
 * Also: `theme.spacing` is NOT a home for this — its key pattern matches no
 * digit, so `Schema.Record` drops every key here (see the file docstring).
 */
const SPACINGS = [
  ['0', '0px'],
  ['px', '1px'],
  ['0-5', '0.125rem'],
  ['1', '0.25rem'],
  ['1-5', '0.375rem'],
  ['2', '0.5rem'],
  ['2-5', '0.625rem'],
  ['3', '0.75rem'],
  ['4', '1rem'],
  ['5', '1.25rem'],
  ['6', '1.5rem'],
  ['8', '2rem'],
  ['10', '2.5rem'],
  ['12', '3rem'],
  ['16', '4rem'],
  ['20', '5rem'],
  ['24', '6rem'],
  ['32', '8rem'],
] as const satisfies OrderedScale

/**
 * THREE durations, paired one-to-one with the three curves below.
 *
 * There is no `instant: 0ms` and no `deliberate: 340ms`: `0ms` is the absence
 * of a transition, which is spelled by not declaring one, and 340ms is past
 * the point where a UI transition stops reading as motion and starts reading
 * as lag.
 */
const DURATIONS = {
  /** Leaving: dialogs, drawers and toasts dismissing. Pairs with `exit`. */
  fast: '120ms',
  /** The default: hover, selection, a tab underline sliding. Pairs with `default`. */
  base: '180ms',
  /** Arriving: dialogs, drawers, menus and accordion panels opening. Pairs with `enter`. */
  slow: '260ms',
} as const satisfies Scale

/**
 * THREE easing curves, one per phase: steady, arriving, leaving.
 *
 * There is no `emphasized` (`cubic-bezier(0.3, 0, 0.1, 1.1)`): its terminal
 * `1.1` overshoots, and nothing in the system bounces.
 */
const EASINGS = {
  /** Symmetric. Anything that changes state in place. */
  default: 'cubic-bezier(0.2, 0, 0, 1)',
  /** Decelerating. Anything appearing: it arrives fast and settles. */
  enter: 'cubic-bezier(0, 0, 0.2, 1)',
  /** Accelerating. Anything leaving: it commits immediately and is gone. */
  exit: 'cubic-bezier(0.4, 0, 1, 1)',
} as const satisfies Scale

/** The neutral floor's line-heights — the one scale it does NOT share with v1. */
const NEUTRAL_FLOOR_LINE_HEIGHTS = {
  none: '1',
  tight: '1.1',
  snug: '1.25',
  normal: '1.5',
  relaxed: '1.625',
} as const satisfies Scale

/** The neutral floor's system font stacks. */
const NEUTRAL_FLOOR_FONT_FAMILIES = {
  sans: {
    family: "ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
  },
  mono: { family: "ui-monospace, 'SF Mono', Menlo, Consolas, monospace" },
  display: { family: 'var(--font-sans)' },
} as const satisfies NonNullable<NonNullable<DesignTokens['typeScale']>['families']>

/* ───────────────── derivations, so a value is written exactly once ─────── */

/**
 * The four declarations of one density step.
 *
 * Written as a derivation rather than as four literals in the block, because
 * the block and {@link DEFAULT_DENSITY} would otherwise be two copies of the
 * same numbers — the precise defect this whole file exists to remove. `knip`
 * caught it: the `satisfies`-checked object was exported and unused while the
 * block carried the values.
 */
const densityBlock = (selector: string, step: DensityStep): TokenBlock => ({
  selector,
  items: [
    { kind: 'decl', property: '--sv-density-row-y', value: step.rowY },
    { kind: 'decl', property: '--sv-density-control-h', value: step.controlH },
    { kind: 'decl', property: '--sv-density-button-h', value: step.buttonH },
    { kind: 'decl', property: '--sv-density-gap', value: step.gap },
    { kind: 'decl', property: '--sv-density-text', value: step.text },
  ],
})

export const SOVRIUM_DESIGN_REMAINDER = {
  safelist: {
    colorUtilities: CANONICAL_COLOR_UTILITIES,
    fontUtilities: CANONICAL_FONT_UTILITIES,
  },
  tokenCatalogue: TOKEN_CATALOGUE,
  colorRegistrations: REMAINDER_COLOR_REGISTRATIONS,
  scales: {
    fontFamilies: REMAINDER_FONT_FAMILIES,
    fontSizes: FONT_SIZES,
    fontSizeLeadings: FONT_SIZE_LEADINGS,
    fontWeights: FONT_WEIGHTS,
    lineHeights: LINE_HEIGHTS,
    letterSpacings: LETTER_SPACINGS,
    spacings: SPACINGS,
    radii: REMAINDER_RADII,
    shadows: DEFAULT_SHADOWS,
    durations: DURATIONS,
    easings: EASINGS,
  },
  v1: {
    light: REMAINDER_V1_LIGHT,
    dark: REMAINDER_V1_DARK,
  },
  roleBridge: REMAINDER_ROLE_BRIDGE,
  density: {
    root: densityBlock(':root', DEFAULT_DENSITY.steps.compact),
    steps: [
      densityBlock("[data-density='cozy']", DEFAULT_DENSITY.steps.cozy),
      densityBlock("[data-density='roomy']", DEFAULT_DENSITY.steps.roomy),
    ],
  },
  neutralFloor: {
    light: REMAINDER_FLOOR_LIGHT,
    dark: REMAINDER_FLOOR_DARK,
    scales: {
      fontFamilies: NEUTRAL_FLOOR_FONT_FAMILIES,
      fontSizes: FONT_SIZES,
      fontSizeLeadings: FONT_SIZE_LEADINGS,
      fontWeights: FONT_WEIGHTS,
      lineHeights: NEUTRAL_FLOOR_LINE_HEIGHTS,
      radii: REMAINDER_RADII,
      shadows: DEFAULT_SHADOWS,
    },
  },
  legacyAliases: LEGACY_ALIASES,
  inherited: INHERITED,
} as const satisfies DesignRemainder
