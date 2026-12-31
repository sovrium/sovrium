/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Reference app schema for the Design System spec tier.
 *
 * This schema is the single source of truth for the `specs/design-system/` tier.
 * It is mounted by `startServerWithSchema(designSystemReferenceApp)` and the
 * resulting server is what every design-system spec navigates against.
 *
 * Architectural rules (locked by DEC-025 in `docs/user-stories/decisions.md`):
 *
 *   1. NO `app.design` token override. The reference app snapshots the canonical v1
 *      defaults emitted by `src/infrastructure/css/theme/default-theme-layer.ts`
 *      (V1_TOKEN_LAYER + ROLE_TOKEN_BRIDGE). Any deviation from v1 must surface
 *      in the foundation snapshots.
 *
 *   2. ZERO new schema primitives. Every page is composed from the existing component-types.
 *     Customization, when needed, flows through the existing `app.design.*` token engine — never
 *     through new schema primitives or per-instance style props.
 *
 *   3. Token enumerations MIRROR the canonical TS constants. The
 *      foundations page's swatch grids enumerate the same keys minted
 *      by `V1_TOKEN_LAYER` in `src/infrastructure/css/theme/default-theme-layer.ts`,
 *      so adding a new step in the token layer requires appending it to the
 *      matching array below (drift surfaces as a visible PNG diff on next run).
 *
 * @see specs/design-system/foundations.spec.ts
 * @see docs/user-stories/decisions.md#DEC-025
 * @see docs/user-stories/as-developer/design-system/foundations.md
 */

import { computeChartShellClasses } from '@/presentation/design/data-default-classes'
import {
  computeKanbanCardClasses,
  computeKanbanColumnClasses,
} from '@/presentation/design/kanban-default-classes'
import {
  computeBlockquoteClasses,
  computeBlockquoteEmphasisClasses,
  computeBodyClasses,
  computeCodeBlockClasses,
  computeHeadingClasses,
  computeListClasses,
  computeListItemClasses,
} from '@/presentation/design/typography-default-classes'
import { seedData, type SeedNavItem } from './seed-data'
import type { AppEncoded } from '@/domain/models/app'

// ────────────────────────────────────────────────────────────────────────────
// Token enumerations
//
// MIRRORED from `V1_TOKEN_LAYER` in
// `src/infrastructure/css/theme/default-theme-layer.ts` (the inlined string
// constant that IS the source of truth for the default token layer).
// Mirroring is acceptable here because:
//   (a) the canonical values live in V1_TOKEN_LAYER (CSS-side); these arrays
//       are KEY enumerations only — they drive which Tailwind utility names
//       get composed into swatches, not the values themselves.
//   (b) drift between these key lists and V1_TOKEN_LAYER surfaces as a
//       visible PNG diff on the corresponding foundation section — a
//       token step added/removed will be caught the moment the spec runs.
// If a future step is added (e.g. `neutral-25`), append it to the matching
// array below and re-dispatch `.github/workflows/update-snapshots.yml` (Linux only).
// ────────────────────────────────────────────────────────────────────────────

/**
 * Neutral ramp steps the foundations page renders as color swatches.
 * Mapped 1:1 to the `bg-neutral-*` utilities minted by V1_TOKEN_LAYER.
 */
const NEUTRAL_STEPS = [
  '50',
  '100',
  '200',
  '300',
  '400',
  '500',
  '600',
  '700',
  '800',
  '900',
  '950',
] as const

/**
 * Surface / role colors the foundations page demos via `bg-*` utilities.
 * Each role resolves through ROLE_TOKEN_BRIDGE; no theme override needed.
 *
 * `darkTile: true` flips the swatch label from `text-muted-foreground` (which
 * disappears on dark fills) to `text-background` (inverted, readable on dark).
 */
const ROLE_COLORS = [
  { utility: 'bg-background', label: 'background', darkTile: false },
  { utility: 'bg-muted', label: 'background-subtle', darkTile: false },
  { utility: 'bg-card', label: 'background-raised', darkTile: false },
  { utility: 'bg-popover', label: 'background-overlay', darkTile: true },
  { utility: 'bg-foreground', label: 'foreground', darkTile: true },
  { utility: 'bg-primary', label: 'primary', darkTile: true },
  { utility: 'bg-neutral-500', label: 'neutral-500', darkTile: true },
  { utility: 'bg-success-solid', label: 'success-solid', darkTile: true },
  { utility: 'bg-warning-solid', label: 'warning-solid', darkTile: true },
  { utility: 'bg-destructive', label: 'error-solid', darkTile: true },
  { utility: 'bg-info-solid', label: 'info-solid', darkTile: true },
] as const

/**
 * Semantic ramp colors (success/warning/error/info) — used to validate that
 * V1_TOKEN_LAYER mints the soft `*-bg` / `*-border` / `*-fg` slots too.
 * Each ramp ships steps 50, 100, 300, 500, 700, 950 (v1 ramp authoring choice
 * — not every numeric step is present).
 */
const SEMANTIC_RAMP_STEPS = ['100', '300', '500', '700', '950'] as const
const SEMANTIC_RAMPS = [
  { name: 'success', samples: SEMANTIC_RAMP_STEPS },
  { name: 'warning', samples: SEMANTIC_RAMP_STEPS },
  { name: 'error', samples: SEMANTIC_RAMP_STEPS },
  { name: 'info', samples: SEMANTIC_RAMP_STEPS },
] as const

/**
 * Font sizes — Tailwind utility names match the v1 token keys 1:1
 * (text-2xs, text-xs, text-sm, text-base, text-md, ..., text-6xl).
 */
const TYPOGRAPHY_SIZES = [
  '2xs',
  'xs',
  'sm',
  'base',
  'md',
  'lg',
  'xl',
  '2xl',
  '3xl',
  '4xl',
  '5xl',
  '6xl',
] as const

/**
 * Spacing steps — rendered as horizontal bars sized via inline `width: var(--spacing-*)`
 * so the relative scale is visible.
 */
const SPACING_STEPS = [
  '0',
  'px',
  '0.5',
  '1',
  '1.5',
  '2',
  '2.5',
  '3',
  '4',
  '5',
  '6',
  '8',
  '10',
  '12',
  '16',
  '20',
  '24',
  '32',
] as const

/**
 * Radius steps — rendered as `h-12 w-12 bg-primary rounded-{step}` swatches.
 */
const RADIUS_STEPS = ['none', 'sm', 'base', 'md', 'lg', 'xl', 'full'] as const

/**
 * Shadow steps — rendered as `h-16 w-16 bg-card shadow-{step}`
 * cards on a `bg-muted` parent so the elevation reads.
 */
const SHADOW_STEPS = ['none', 'xs', 'sm', 'md', 'lg', 'xl'] as const

/**
 * Motion durations (ms) — v1's four motion steps. Rendered as paired
 * at-rest / translated tiles so the duration token name reads alongside its
 * motion endpoint. Hover state is intentionally not captured (it's
 * non-deterministic in PNG snapshots).
 */
const MOTION_DURATIONS = ['100', '160', '240', '320'] as const

/**
 * Tailwind breakpoint tokens — v1 inherits the canonical sm/md/lg/xl/2xl
 * scale. Each entry's tile is gated by `hidden {key}:block`, so the snapshot
 * at Playwright's default 1280×720 viewport documents which breakpoints are
 * active: `sm` / `md` / `lg` / `xl` render visible, `2xl` renders hidden.
 * The assertion is the captured state, not the responsive behaviour itself.
 */
const BREAKPOINTS = [
  { key: 'sm', minWidth: '640px' },
  { key: 'md', minWidth: '768px' },
  { key: 'lg', minWidth: '1024px' },
  { key: 'xl', minWidth: '1280px' },
  { key: '2xl', minWidth: '1536px' },
] as const

// ────────────────────────────────────────────────────────────────────────────
// Section builders
// Each section is composed exclusively from existing schema primitives
// (container, text, grid, card, divider). The carrier prop is always
// `props.className`, which every primitive passes to its root element.
// ────────────────────────────────────────────────────────────────────────────

interface ComponentNode {
  readonly type: string
  readonly element?: string
  readonly content?: string
  readonly props?: Record<string, unknown>
  readonly children?: ReadonlyArray<ComponentNode | string>
  // Schema component-types accept additional top-level fields (e.g. button's
  // variant / size / loading). Permit arbitrary extras so the fixture can
  // emit bare schema nodes without per-helper casts.
  readonly [key: string]: unknown
}

const sectionHeading = (text: string): ComponentNode => ({
  type: 'text',
  element: 'h2',
  content: text,
  props: {
    className: 'text-3xl font-semibold text-foreground mt-12 mb-6 tracking-tight',
  },
})

const subHeading = (text: string): ComponentNode => ({
  type: 'text',
  element: 'h3',
  content: text,
  props: {
    className: 'text-xl font-medium text-muted-foreground mt-6 mb-3',
  },
})

const tokenLabel = (text: string, darkTile = false): ComponentNode => ({
  type: 'text',
  element: 'span',
  content: text,
  props: {
    // On dark tiles, `text-muted-foreground` collapses to invisible — flip to
    // `text-background` so the token name stays readable.
    className: darkTile
      ? 'text-xs font-mono text-background'
      : 'text-xs font-mono text-muted-foreground',
  },
})

/**
 * Ramp-step heuristic: steps 500..950 are dark enough across all neutral and
 * semantic ramps that `text-muted-foreground` becomes unreadable against the
 * fill. Used to drive the `darkTile` flag on `swatch()` without per-ramp
 * bookkeeping. `'px'` and other non-numeric keys never hit this path.
 */
const isDarkRampStep = (step: string): boolean => {
  const n = Number(step)
  return Number.isFinite(n) && n >= 500
}

const swatch = (utility: string, label: string, darkTile = false): ComponentNode => ({
  type: 'card',
  props: {
    className: `flex flex-col gap-2 p-3 rounded-md border border-border ${utility}`,
  },
  children: [
    {
      type: 'container',
      props: { className: 'h-16 rounded' },
    },
    tokenLabel(label, darkTile),
  ],
})

const colorsSection = (): ComponentNode => ({
  type: 'container',
  props: {
    'data-testid': 'foundations-colors',
    className: 'space-y-6',
  },
  children: [
    sectionHeading('Colors'),
    subHeading('Neutral ramp'),
    {
      type: 'grid',
      props: { className: 'grid grid-cols-11 gap-3' },
      children: NEUTRAL_STEPS.map((step) =>
        // Neutral steps 600+ are dark enough to swallow `text-muted-foreground`;
        // flip those labels to `text-background` so the step keys stay readable.
        swatch(`bg-neutral-${step}`, `neutral-${step}`, isDarkRampStep(step))
      ),
    },
    subHeading('Surface and role colors'),
    {
      type: 'grid',
      props: { className: 'grid grid-cols-4 gap-3' },
      children: ROLE_COLORS.map((r) => swatch(r.utility, r.label, r.darkTile)),
    },
    subHeading('Semantic ramps'),
    {
      type: 'container',
      props: { className: 'space-y-4' },
      children: SEMANTIC_RAMPS.flatMap((ramp) => [
        tokenLabel(ramp.name),
        {
          type: 'grid',
          props: { className: 'grid grid-cols-11 gap-2' },
          children: ramp.samples.map((step) =>
            // Semantic ramp steps 500/700/950 fill the tile dark enough that
            // the muted label vanishes — flip those to the inverted label.
            swatch(
              `bg-${ramp.name}-${step}` as string,
              `${ramp.name}-${step}`,
              isDarkRampStep(step)
            )
          ),
        },
      ]),
    },
  ],
})

const typographySection = (): ComponentNode => ({
  type: 'container',
  props: {
    'data-testid': 'foundations-typography',
    className: 'space-y-4',
  },
  children: [
    sectionHeading('Typography'),
    subHeading('Font family'),
    {
      type: 'container',
      props: { className: 'space-y-2' },
      children: [
        {
          type: 'text',
          element: 'p',
          content: 'Geist — the workhorse. The quick brown fox jumps over the lazy dog.',
          props: { className: 'font-sans text-lg text-foreground' },
        },
        {
          type: 'text',
          element: 'p',
          content: 'Source Serif — the grace note. The quick brown fox jumps over the lazy dog.',
          props: { className: ' italic text-lg text-foreground' },
        },
        {
          type: 'text',
          element: 'p',
          // Source Serif italic — the v1 grace-note pillar. The default theme layer ships no
          // @font-face for Source Serif, so this line renders in the fallback face.
          content: "On peut être rigoureux et avoir le sens de l'accueil.",
          props: { className: ' italic text-lg text-foreground' },
        },
        {
          type: 'text',
          element: 'p',
          content: 'Geist Mono — code. const x = 42; // The quick brown fox',
          props: { className: 'font-mono text-base text-foreground' },
        },
      ],
    },
    subHeading('Size scale'),
    {
      type: 'container',
      props: { className: 'space-y-1' },
      children: TYPOGRAPHY_SIZES.map((size) => ({
        type: 'container',
        props: { className: 'flex items-baseline gap-4' },
        children: [
          tokenLabel(`text-${size}`),
          {
            type: 'text',
            element: 'span',
            content: 'The quick brown fox',
            props: { className: `text-${size} text-foreground` },
          },
        ],
      })),
    },
    subHeading('Weights'),
    {
      type: 'container',
      props: { className: 'space-y-1' },
      children: ['regular', 'medium', 'semibold', 'bold'].map((weight) => ({
        type: 'container',
        props: { className: 'flex items-baseline gap-4' },
        children: [
          tokenLabel(`font-${weight}`),
          {
            type: 'text',
            element: 'span',
            content: 'The quick brown fox',
            props: { className: `font-${weight} text-lg text-foreground` },
          },
        ],
      })),
    },
  ],
})

const spacingSection = (): ComponentNode => ({
  type: 'container',
  props: {
    'data-testid': 'foundations-spacing',
    className: 'space-y-3',
  },
  children: [
    sectionHeading('Spacing'),
    {
      type: 'container',
      props: { className: 'space-y-1' },
      children: SPACING_STEPS.map((step) => ({
        type: 'container',
        props: { className: 'flex items-center gap-4' },
        children: [
          {
            type: 'container',
            props: {
              className: 'w-20 flex justify-end',
            },
            children: [tokenLabel(`spacing-${step}`)],
          },
          // `w-{step}` resolves via Tailwind to width: var(--spacing-{step}).
          // The `0.5`/`1.5`/etc. keys map to `w-0.5` / `w-1.5` utilities (Tailwind
          // accepts the `.` directly in its bracketless class names). 0 and `px`
          // get the special `w-0` / `w-px` utilities.
          {
            type: 'container',
            props: {
              className: `h-4 bg-primary rounded-sm w-${step}`,
            },
          },
        ],
      })),
    },
  ],
})

const radiiSection = (): ComponentNode => ({
  type: 'container',
  props: {
    'data-testid': 'foundations-radii',
    className: 'space-y-4',
  },
  children: [
    sectionHeading('Radii'),
    {
      type: 'grid',
      props: { className: 'grid grid-cols-7 gap-4' },
      children: RADIUS_STEPS.map((step) => ({
        type: 'container',
        props: { className: 'flex flex-col items-center gap-2' },
        children: [
          {
            type: 'card',
            props: {
              className: `h-16 w-16 bg-primary rounded-${step}`,
            },
          },
          tokenLabel(`radius-${step}`),
        ],
      })),
    },
  ],
})

const shadowsSection = (): ComponentNode => ({
  type: 'container',
  props: {
    'data-testid': 'foundations-shadows',
    // Seat shadow tiles on a slightly tinted canvas. `bg-muted` is almost the same hue as the tile
    // fill (`bg-card`), so depth differences between `shadow-xs` and `shadow-xl` would be
    // unreadable. `bg-foreground/5` produces just enough contrast for the elevation steps to
    // resolve in both light and dark.
    className: 'space-y-4 p-8 bg-foreground/5 rounded-md',
  },
  children: [
    sectionHeading('Shadows'),
    {
      type: 'grid',
      props: { className: 'grid grid-cols-6 gap-6' },
      children: SHADOW_STEPS.map((step) => ({
        type: 'container',
        props: { className: 'flex flex-col items-center gap-3' },
        children: [
          {
            type: 'card',
            props: {
              className: `h-20 w-20 bg-card rounded-md shadow-${step}`,
            },
          },
          tokenLabel(`shadow-${step}`),
        ],
      })),
    },
  ],
})

/**
 * Motion section — renders v1's four duration tokens (100/160/240/320 ms) as
 * paired at-rest + translated tiles. The translated tile is rendered with a
 * fixed `translate-x-4` so the reader can see the motion endpoint alongside
 * the duration token name without depending on hover state (which is non-
 * deterministic in PNG snapshots).
 *
 * The `transition-all duration-{step}` class on the at-rest tile documents the
 * intent — the tile would animate over `{step}ms` if it were hovered.
 */
const motionSection = (): ComponentNode => ({
  type: 'container',
  props: {
    'data-testid': 'foundations-motion',
    className: 'space-y-4',
  },
  children: [
    sectionHeading('Motion'),
    {
      type: 'grid',
      props: { className: 'grid grid-cols-4 gap-6' },
      children: MOTION_DURATIONS.map((step) => ({
        type: 'container',
        props: { className: 'flex flex-col items-center gap-3' },
        children: [
          {
            type: 'container',
            props: { className: 'flex items-center gap-2' },
            children: [
              {
                type: 'card',
                props: {
                  className: `h-3 w-10 bg-primary rounded-sm transition-all duration-${step}`,
                },
              },
              {
                type: 'card',
                props: {
                  className: `h-3 w-10 bg-primary rounded-sm translate-x-4 opacity-60`,
                },
              },
            ],
          },
          tokenLabel(`duration-${step}`),
        ],
      })),
    },
  ],
})

/**
 * Breakpoints section — renders a single row of `sm`/`md`/`lg`/`xl`/`2xl`
 * tiles, each gated on its breakpoint via `hidden {key}:block`. The snapshot
 * is captured at Playwright's default 1280×720 viewport, so `sm` / `md` /
 * `lg` / `xl` are visible and `2xl` is hidden. The captured state itself
 * documents which breakpoints are active — the test does not (and cannot)
 * exercise the responsive behaviour from a single fixed viewport.
 */
const breakpointsSection = (): ComponentNode => ({
  type: 'container',
  props: {
    'data-testid': 'foundations-breakpoints',
    className: 'space-y-4',
  },
  children: [
    sectionHeading('Breakpoints'),
    {
      type: 'container',
      props: { className: 'flex flex-wrap items-end gap-4' },
      children: BREAKPOINTS.map((bp) => ({
        type: 'card',
        props: {
          // `hidden {key}:block` — tile renders only at its breakpoint upward.
          // At 1280×720 (Playwright default) sm/md/lg/xl resolve to block;
          // 2xl stays hidden.
          className: `hidden ${bp.key}:block flex-col gap-2 rounded-md border border-border bg-card p-3 shadow-sm`,
        },
        children: [
          {
            type: 'text',
            element: 'span',
            content: bp.key,
            props: { className: 'block text-base font-semibold text-foreground' },
          },
          {
            type: 'text',
            element: 'span',
            content: `≥ ${bp.minWidth}`,
            props: { className: 'block text-xs font-mono text-muted-foreground' },
          },
        ],
      })),
    },
  ],
})

/**
 * Voice-patterns section — captures the four canonical "moments where the
 * system speaks" (empty / loading / error / success) as a visual reference.
 * The microcopy exemplars live in
 * `docs/architecture/patterns/voice-and-microcopy.md`; this section locks the
 * rendered output as a PNG baseline.
 *
 * Italic serif lines in the error + empty states render via Source Serif 4
 * (italic `@font-face` shipped through `SOURCE_SERIF_ITALIC_FONT_FACE` in
 * `default-theme-layer.ts`).
 */
const voiceSection = (): ComponentNode => ({
  type: 'container',
  props: {
    'data-testid': 'foundations-voice',
    className: 'space-y-4',
  },
  children: [
    sectionHeading('Voice patterns'),
    {
      type: 'grid',
      props: { className: 'grid grid-cols-2 gap-6' },
      children: [
        // 1. Empty state
        {
          type: 'card',
          props: {
            className:
              'flex flex-col items-center gap-3 rounded-md border border-border bg-card p-6 text-center shadow-sm',
          },
          children: [
            {
              type: 'text',
              element: 'span',
              content: '○',
              props: { className: 'text-4xl text-muted-foreground' },
            },
            {
              type: 'text',
              element: 'p',
              content: "Rien à voir pour l'instant.",
              props: { className: 'text-base font-semibold text-foreground' },
            },
            {
              type: 'text',
              element: 'p',
              content: "On commence dès qu'il y a quelque chose à montrer.",
              props: { className: ' italic text-sm text-foreground' },
            },
          ],
        },
        // 2. Loading state
        {
          type: 'card',
          props: {
            className: 'flex flex-col gap-3 rounded-md border border-border bg-card p-6 shadow-sm',
          },
          children: [
            {
              type: 'container',
              props: { className: 'space-y-2' },
              children: [
                { type: 'container', props: { className: 'h-3 w-3/4 bg-foreground/10 rounded' } },
                { type: 'container', props: { className: 'h-3 w-1/2 bg-foreground/10 rounded' } },
                { type: 'container', props: { className: 'h-3 w-5/6 bg-foreground/10 rounded' } },
              ],
            },
            {
              type: 'text',
              element: 'p',
              content: 'Ça travaille en arrière-plan.',
              props: { className: 'text-sm text-muted-foreground' },
            },
          ],
        },
        // 3. Error state
        {
          type: 'card',
          props: {
            className:
              'flex flex-col gap-2 rounded-md border border-error-border bg-error-bg p-6 text-error-fg shadow-sm',
          },
          children: [
            {
              type: 'text',
              element: 'p',
              content: 'Quelque chose a accroché.',
              props: { className: 'text-base font-semibold text-error-fg' },
            },
            {
              type: 'text',
              element: 'p',
              content: "Voici ce qui s'est passé — et ce qu'on peut faire.",
              props: { className: 'text-sm text-error-fg' },
            },
            {
              type: 'text',
              element: 'p',
              content: "On s'en occupe.",
              props: { className: ' italic text-sm text-error-fg' },
            },
          ],
        },
        // 4. Success state
        {
          type: 'card',
          props: {
            className:
              'flex flex-col gap-2 rounded-md border border-success-border bg-success-bg p-6 text-success-fg shadow-sm',
          },
          children: [
            {
              type: 'text',
              element: 'p',
              content: "C'est validé.",
              props: { className: 'text-base font-semibold text-success-fg' },
            },
            {
              type: 'text',
              element: 'p',
              content: 'Vous pouvez fermer cet onglet.',
              props: { className: 'text-sm text-success-fg' },
            },
          ],
        },
      ],
    },
  ],
})

// ────────────────────────────────────────────────────────────────────────────
// /foundations page
// Renders all five token sections in a single scroll-down composition so the
// regression test can step through each section without re-navigating.
// ────────────────────────────────────────────────────────────────────────────

// ────────────────────────────────────────────────────────────────────────────
// Field-types catalog page builders
//
// Each field-type page renders a single field-type's "display card": a card
// composed exclusively from existing schema primitives (container, text, card,
// divider) showing the field's visual identity — name, type badge, key config
// excerpt, and a representative input affordance painted via theme tokens.
//
// This pattern matches the foundations page approach: locked visual contract
// via theme-aware className strings, no new schema primitives, no per-instance
// style props (DEC-025). The scenes are where field-types are mounted as real form controls with
// seeded data; these pages cover the type-identity surface.
// ────────────────────────────────────────────────────────────────────────────

interface FieldTypeCardConfig {
  readonly testId: string
  readonly typeName: string
  readonly label: string
  readonly tagline: string
  readonly affordance: ComponentNode
}

const fieldTypeBadge = (typeName: string): ComponentNode => ({
  type: 'text',
  element: 'span',
  content: typeName,
  props: {
    className:
      'inline-flex items-center rounded-md border border-border bg-muted px-2 py-0.5 text-xs font-mono text-muted-foreground',
  },
})

/**
 * Compose a single field-type display card. The card surface paints the
 * type label, a type-name badge, and a representative affordance — all via
 * theme-aware className strings so a v1-token drift produces a visible diff.
 */
const fieldTypeCard = (config: FieldTypeCardConfig): ComponentNode => ({
  type: 'card',
  props: {
    'data-testid': config.testId,
    className: 'flex flex-col gap-3 rounded-md border border-border bg-card p-5 shadow-sm',
  },
  children: [
    {
      type: 'container',
      props: { className: 'flex items-center justify-between gap-3' },
      children: [
        {
          type: 'text',
          element: 'h3',
          content: config.label,
          props: { className: 'text-base font-semibold text-foreground' },
        },
        fieldTypeBadge(config.typeName),
      ],
    },
    {
      type: 'text',
      element: 'p',
      content: config.tagline,
      props: { className: 'text-sm text-muted-foreground' },
    },
    config.affordance,
  ],
})

// ─── Relational affordances (visual representations only) ───────────────────

const relationshipAffordance = (): ComponentNode => ({
  type: 'container',
  props: {
    className:
      'flex items-center gap-2 rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground',
  },
  children: [
    {
      type: 'text',
      element: 'span',
      content: '#',
      props: { className: 'text-muted-foreground font-mono' },
    },
    {
      type: 'text',
      element: 'span',
      content: 'Linked record — Acme Corp',
      props: { className: 'text-foreground' },
    },
    {
      type: 'text',
      element: 'span',
      content: '↗',
      props: { className: 'ml-auto text-muted-foreground' },
    },
  ],
})

const lookupAffordance = (): ComponentNode => ({
  type: 'container',
  props: {
    className:
      'flex items-center gap-2 rounded-md border border-dashed border-border bg-muted px-3 py-2 text-sm text-muted-foreground',
  },
  children: [
    {
      type: 'text',
      element: 'span',
      content: 'ƒ',
      props: { className: 'font-mono text-muted-foreground' },
    },
    {
      type: 'text',
      element: 'span',
      content: 'customer.email — derived from relationship',
      props: { className: 'text-muted-foreground' },
    },
  ],
})

const rollupAffordance = (): ComponentNode => ({
  type: 'container',
  props: {
    className:
      'flex items-center gap-2 rounded-md border border-dashed border-border bg-muted px-3 py-2 text-sm',
  },
  children: [
    {
      type: 'text',
      element: 'span',
      content: 'Σ',
      props: { className: 'font-mono text-muted-foreground' },
    },
    {
      type: 'text',
      element: 'span',
      content: 'SUM(orders.amount) = $12,480',
      props: { className: 'text-foreground' },
    },
  ],
})

// ─── Text affordances ────────────────────────────────────────────────────────

const singleLineTextAffordance = (): ComponentNode => ({
  type: 'container',
  props: {
    className:
      'flex items-center gap-2 rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground',
  },
  children: [
    {
      type: 'text',
      element: 'span',
      content: 'Jane Doe',
      props: { className: 'text-foreground' },
    },
    {
      type: 'text',
      element: 'span',
      content: '|',
      props: { className: 'ml-auto text-muted-foreground' },
    },
  ],
})

const longTextAffordance = (): ComponentNode => ({
  type: 'container',
  props: {
    className:
      'flex flex-col gap-1 rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground min-h-[5rem]',
  },
  children: [
    {
      type: 'text',
      element: 'span',
      content:
        'Notes from the last sync: customer requested an updated proposal by Friday and confirmed the renewal scope.',
      props: { className: 'text-foreground max-w-[65ch]' },
    },
  ],
})

const richTextAffordance = (): ComponentNode => ({
  type: 'container',
  props: { className: 'flex flex-col gap-2' },
  children: [
    {
      type: 'container',
      props: {
        className:
          'flex items-center gap-1 rounded-t-md border border-border bg-muted px-3 py-1.5 text-xs font-mono text-muted-foreground',
      },
      children: [
        {
          type: 'text',
          element: 'span',
          content: 'B',
          props: { className: 'font-bold text-foreground' },
        },
        {
          type: 'text',
          element: 'span',
          content: 'I',
          props: { className: 'italic text-foreground' },
        },
        {
          type: 'text',
          element: 'span',
          content: 'U',
          props: { className: 'underline text-foreground' },
        },
        {
          type: 'text',
          element: 'span',
          content: '•',
          props: { className: 'text-muted-foreground' },
        },
        {
          type: 'text',
          element: 'span',
          content: 'H1',
          props: { className: 'text-foreground' },
        },
      ],
    },
    {
      type: 'container',
      props: {
        className:
          'rounded-b-md border border-t-0 border-border bg-background px-3 py-2 text-sm text-foreground min-h-[3.5rem]',
      },
      children: [
        {
          type: 'text',
          element: 'span',
          content: 'Welcome — formatted content with ',
          props: { className: 'text-foreground' },
        },
        {
          type: 'text',
          element: 'span',
          content: 'bold',
          props: { className: 'font-bold text-foreground' },
        },
        {
          type: 'text',
          element: 'span',
          content: ' and ',
          props: { className: 'text-foreground' },
        },
        {
          type: 'text',
          element: 'span',
          content: 'italic',
          props: { className: 'italic text-foreground' },
        },
        {
          type: 'text',
          element: 'span',
          content: ' marks.',
          props: { className: 'text-foreground' },
        },
      ],
    },
  ],
})

const emailAffordance = (): ComponentNode => ({
  type: 'container',
  props: {
    className:
      'flex items-center gap-2 rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground',
  },
  children: [
    {
      type: 'text',
      element: 'span',
      content: '@',
      props: { className: 'text-muted-foreground font-mono' },
    },
    {
      type: 'text',
      element: 'span',
      content: 'jane.doe@example.com',
      props: { className: 'text-foreground' },
    },
    {
      type: 'text',
      element: 'span',
      content: '✓',
      props: { className: 'ml-auto text-success-solid' },
    },
  ],
})

const urlAffordance = (): ComponentNode => ({
  type: 'container',
  props: {
    className:
      'flex items-center gap-2 rounded-md border border-border bg-background px-3 py-2 text-sm',
  },
  children: [
    {
      type: 'text',
      element: 'span',
      content: '🔗',
      props: { className: 'text-muted-foreground' },
    },
    {
      type: 'text',
      element: 'span',
      content: 'https://sovrium.com/docs',
      props: { className: 'text-info-solid underline' },
    },
    {
      type: 'text',
      element: 'span',
      content: '↗',
      props: { className: 'ml-auto text-muted-foreground' },
    },
  ],
})

const phoneNumberAffordance = (): ComponentNode => ({
  type: 'container',
  props: {
    className:
      'flex items-center gap-2 rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground',
  },
  children: [
    {
      type: 'text',
      element: 'span',
      content: '+1',
      props: { className: 'text-muted-foreground font-mono' },
    },
    {
      type: 'text',
      element: 'span',
      content: '(415) 555-0142',
      props: { className: 'text-foreground font-mono' },
    },
    {
      type: 'text',
      element: 'span',
      content: '📞',
      props: { className: 'ml-auto text-muted-foreground' },
    },
  ],
})

// ─── Numeric affordances ────────────────────────────────────────────────────

const currencyAffordance = (): ComponentNode => ({
  type: 'container',
  props: {
    className:
      'flex items-center gap-2 rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground',
  },
  children: [
    {
      type: 'text',
      element: 'span',
      content: '$',
      props: { className: 'text-muted-foreground font-mono' },
    },
    {
      type: 'text',
      element: 'span',
      content: '1,249.00',
      props: { className: 'text-foreground font-mono' },
    },
    {
      type: 'text',
      element: 'span',
      content: 'USD',
      props: { className: 'ml-auto text-muted-foreground text-xs font-mono' },
    },
  ],
})

const decimalAffordance = (): ComponentNode => ({
  type: 'container',
  props: {
    className:
      'flex items-center gap-2 rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground',
  },
  children: [
    {
      type: 'text',
      element: 'span',
      content: '42.75',
      props: { className: 'text-foreground font-mono' },
    },
    {
      type: 'text',
      element: 'span',
      content: 'kg',
      props: { className: 'ml-auto text-muted-foreground text-xs' },
    },
  ],
})

const integerAffordance = (): ComponentNode => ({
  type: 'container',
  props: {
    className:
      'flex items-center gap-2 rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground',
  },
  children: [
    {
      type: 'text',
      element: 'span',
      content: '128',
      props: { className: 'text-foreground font-mono' },
    },
    {
      type: 'container',
      props: { className: 'ml-auto flex items-center gap-1' },
      children: [
        {
          type: 'text',
          element: 'span',
          content: '−',
          props: {
            className:
              'inline-flex h-5 w-5 items-center justify-center rounded-sm border border-border text-muted-foreground text-xs',
          },
        },
        {
          type: 'text',
          element: 'span',
          content: '+',
          props: {
            className:
              'inline-flex h-5 w-5 items-center justify-center rounded-sm border border-border text-muted-foreground text-xs',
          },
        },
      ],
    },
  ],
})

const percentageAffordance = (): ComponentNode => ({
  type: 'container',
  props: {
    className:
      'flex items-center gap-2 rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground',
  },
  children: [
    {
      type: 'text',
      element: 'span',
      content: '12.5',
      props: { className: 'text-foreground font-mono' },
    },
    {
      type: 'text',
      element: 'span',
      content: '%',
      props: { className: 'text-muted-foreground font-mono' },
    },
    {
      type: 'text',
      element: 'span',
      content: 'tax rate',
      props: { className: 'ml-auto text-muted-foreground text-xs' },
    },
  ],
})

const progressAffordance = (): ComponentNode => ({
  type: 'container',
  props: { className: 'flex flex-col gap-2' },
  children: [
    {
      type: 'container',
      props: { className: 'flex items-baseline justify-between' },
      children: [
        {
          type: 'text',
          element: 'span',
          content: '67%',
          props: { className: 'text-foreground font-mono text-sm' },
        },
        {
          type: 'text',
          element: 'span',
          content: '67 / 100',
          props: { className: 'text-muted-foreground font-mono text-xs' },
        },
      ],
    },
    {
      type: 'container',
      props: {
        className: 'h-2 w-full overflow-hidden rounded-full bg-muted',
      },
      children: [
        {
          type: 'container',
          props: {
            className: 'h-full w-2/3 rounded-full bg-primary',
          },
        },
      ],
    },
  ],
})

const ratingAffordance = (): ComponentNode => ({
  type: 'container',
  props: {
    className:
      'flex items-center gap-2 rounded-md border border-border bg-background px-3 py-2 text-sm',
  },
  children: [
    {
      type: 'container',
      props: { className: 'flex items-center gap-0.5' },
      children: [
        { type: 'text', element: 'span', content: '★', props: { className: 'text-neutral-500' } },
        { type: 'text', element: 'span', content: '★', props: { className: 'text-neutral-500' } },
        { type: 'text', element: 'span', content: '★', props: { className: 'text-neutral-500' } },
        { type: 'text', element: 'span', content: '★', props: { className: 'text-neutral-500' } },
        {
          type: 'text',
          element: 'span',
          content: '☆',
          props: { className: 'text-muted-foreground' },
        },
      ],
    },
    {
      type: 'text',
      element: 'span',
      content: '4 / 5',
      props: { className: 'ml-auto text-muted-foreground font-mono text-xs' },
    },
  ],
})

// ─── Date-time affordances ──────────────────────────────────────────────────

const dateAffordance = (): ComponentNode => ({
  type: 'container',
  props: {
    className:
      'flex items-center gap-2 rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground',
  },
  children: [
    {
      type: 'text',
      element: 'span',
      content: '📅',
      props: { className: 'text-muted-foreground' },
    },
    {
      type: 'text',
      element: 'span',
      content: '2026-03-14',
      props: { className: 'text-foreground font-mono' },
    },
    {
      type: 'text',
      element: 'span',
      content: 'ISO',
      props: { className: 'ml-auto text-muted-foreground text-xs font-mono' },
    },
  ],
})

const datetimeAffordance = (): ComponentNode => ({
  type: 'container',
  props: {
    className:
      'flex items-center gap-2 rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground',
  },
  children: [
    {
      type: 'text',
      element: 'span',
      content: '🕒',
      props: { className: 'text-muted-foreground' },
    },
    {
      type: 'text',
      element: 'span',
      content: '2026-03-14T09:30:00Z',
      props: { className: 'text-foreground font-mono' },
    },
    {
      type: 'text',
      element: 'span',
      content: 'UTC',
      props: { className: 'ml-auto text-muted-foreground text-xs font-mono' },
    },
  ],
})

const timeAffordance = (): ComponentNode => ({
  type: 'container',
  props: {
    className:
      'flex items-center gap-2 rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground',
  },
  children: [
    {
      type: 'text',
      element: 'span',
      content: '⏱',
      props: { className: 'text-muted-foreground' },
    },
    {
      type: 'text',
      element: 'span',
      content: '09:30:00',
      props: { className: 'text-foreground font-mono' },
    },
    {
      type: 'text',
      element: 'span',
      content: '24h',
      props: { className: 'ml-auto text-muted-foreground text-xs font-mono' },
    },
  ],
})

const durationAffordance = (): ComponentNode => ({
  type: 'container',
  props: {
    className:
      'flex items-center gap-2 rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground',
  },
  children: [
    {
      type: 'text',
      element: 'span',
      content: 'Σt',
      props: { className: 'text-muted-foreground font-mono' },
    },
    {
      type: 'text',
      element: 'span',
      content: '2:45',
      props: { className: 'text-foreground font-mono' },
    },
    {
      type: 'text',
      element: 'span',
      content: 'h:mm',
      props: { className: 'ml-auto text-muted-foreground text-xs font-mono' },
    },
  ],
})

const createdAtAffordance = (): ComponentNode => ({
  type: 'container',
  props: {
    className:
      'flex items-center gap-2 rounded-md border border-dashed border-border bg-muted px-3 py-2 text-sm text-muted-foreground',
  },
  children: [
    {
      type: 'text',
      element: 'span',
      content: '＋',
      props: { className: 'font-mono text-muted-foreground' },
    },
    {
      type: 'text',
      element: 'span',
      content: '2026-03-14T09:30:00Z',
      props: { className: 'text-foreground font-mono' },
    },
    {
      type: 'text',
      element: 'span',
      content: 'auto',
      props: { className: 'ml-auto text-muted-foreground text-xs font-mono' },
    },
  ],
})

const updatedAtAffordance = (): ComponentNode => ({
  type: 'container',
  props: {
    className:
      'flex items-center gap-2 rounded-md border border-dashed border-border bg-muted px-3 py-2 text-sm text-muted-foreground',
  },
  children: [
    {
      type: 'text',
      element: 'span',
      content: '↻',
      props: { className: 'font-mono text-muted-foreground' },
    },
    {
      type: 'text',
      element: 'span',
      content: '2026-03-14T11:42:18Z',
      props: { className: 'text-foreground font-mono' },
    },
    {
      type: 'text',
      element: 'span',
      content: 'auto',
      props: { className: 'ml-auto text-muted-foreground text-xs font-mono' },
    },
  ],
})

const deletedAtAffordance = (): ComponentNode => ({
  type: 'container',
  props: {
    className:
      'flex items-center gap-2 rounded-md border border-dashed border-border bg-muted px-3 py-2 text-sm text-muted-foreground',
  },
  children: [
    {
      type: 'text',
      element: 'span',
      content: '∅',
      props: { className: 'font-mono text-muted-foreground' },
    },
    {
      type: 'text',
      element: 'span',
      content: 'NULL — active record',
      props: { className: 'text-muted-foreground italic' },
    },
    {
      type: 'text',
      element: 'span',
      content: 'soft-delete',
      props: { className: 'ml-auto text-muted-foreground text-xs font-mono' },
    },
  ],
})

// ─── Selection affordances ──────────────────────────────────────────────────

const checkboxAffordance = (): ComponentNode => ({
  type: 'container',
  props: {
    className:
      'flex items-center gap-3 rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground',
  },
  children: [
    {
      type: 'text',
      element: 'span',
      content: '☑',
      props: { className: 'text-primary text-lg' },
    },
    {
      type: 'text',
      element: 'span',
      content: 'Subscribed to weekly digest',
      props: { className: 'text-foreground' },
    },
    {
      type: 'text',
      element: 'span',
      content: 'bool',
      props: { className: 'ml-auto text-muted-foreground text-xs font-mono' },
    },
  ],
})

const singleSelectAffordance = (): ComponentNode => ({
  type: 'container',
  props: {
    className:
      'flex items-center gap-2 rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground',
  },
  children: [
    {
      type: 'text',
      element: 'span',
      content: '◉',
      props: { className: 'text-primary font-mono' },
    },
    {
      type: 'text',
      element: 'span',
      content: 'High priority',
      props: { className: 'text-foreground' },
    },
    {
      type: 'text',
      element: 'span',
      content: '▾',
      props: { className: 'ml-auto text-muted-foreground' },
    },
  ],
})

const multiSelectAffordance = (): ComponentNode => ({
  type: 'container',
  props: { className: 'flex flex-col gap-2' },
  children: [
    {
      type: 'container',
      props: {
        className:
          'flex flex-wrap items-center gap-2 rounded-md border border-border bg-background px-3 py-2',
      },
      children: [
        {
          type: 'text',
          element: 'span',
          content: 'engineering',
          props: {
            className:
              'inline-flex items-center rounded-md border border-border bg-muted px-2 py-0.5 text-xs text-foreground',
          },
        },
        {
          type: 'text',
          element: 'span',
          content: 'q2-launch',
          props: {
            className:
              'inline-flex items-center rounded-md border border-border bg-muted px-2 py-0.5 text-xs text-foreground',
          },
        },
        {
          type: 'text',
          element: 'span',
          content: 'urgent',
          props: {
            className:
              'inline-flex items-center rounded-md border border-border bg-muted px-2 py-0.5 text-xs text-foreground',
          },
        },
        {
          type: 'text',
          element: 'span',
          content: '▾',
          props: { className: 'ml-auto text-muted-foreground text-sm' },
        },
      ],
    },
  ],
})

const statusAffordance = (): ComponentNode => ({
  type: 'container',
  props: {
    className:
      'flex items-center gap-2 rounded-md border border-border bg-background px-3 py-2 text-sm',
  },
  children: [
    {
      type: 'container',
      props: {
        className: 'h-2 w-2 rounded-full bg-success-solid',
      },
    },
    {
      type: 'text',
      element: 'span',
      content: 'In progress',
      props: { className: 'text-foreground' },
    },
    {
      type: 'text',
      element: 'span',
      content: 'workflow',
      props: { className: 'ml-auto text-muted-foreground text-xs font-mono' },
    },
  ],
})

// ─── User affordances ───────────────────────────────────────────────────────

const userAffordance = (): ComponentNode => ({
  type: 'container',
  props: {
    className:
      'flex items-center gap-3 rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground',
  },
  children: [
    {
      type: 'container',
      props: {
        className:
          'inline-flex h-7 w-7 items-center justify-center rounded-full bg-primary text-background font-mono text-xs',
      },
      children: [
        {
          type: 'text',
          element: 'span',
          content: 'JD',
          props: { className: 'text-background' },
        },
      ],
    },
    {
      type: 'text',
      element: 'span',
      content: 'Jane Doe',
      props: { className: 'text-foreground' },
    },
    {
      type: 'text',
      element: 'span',
      content: 'assignee',
      props: { className: 'ml-auto text-muted-foreground text-xs font-mono' },
    },
  ],
})

const createdByAffordance = (): ComponentNode => ({
  type: 'container',
  props: {
    className:
      'flex items-center gap-3 rounded-md border border-dashed border-border bg-muted px-3 py-2 text-sm text-muted-foreground',
  },
  children: [
    {
      type: 'container',
      props: {
        className:
          'inline-flex h-7 w-7 items-center justify-center rounded-full bg-card border border-border text-muted-foreground font-mono text-xs',
      },
      children: [
        {
          type: 'text',
          element: 'span',
          content: 'AS',
          props: { className: 'text-muted-foreground' },
        },
      ],
    },
    {
      type: 'text',
      element: 'span',
      content: 'Alice Smith',
      props: { className: 'text-foreground' },
    },
    {
      type: 'text',
      element: 'span',
      content: '＋ auto',
      props: { className: 'ml-auto text-muted-foreground text-xs font-mono' },
    },
  ],
})

const updatedByAffordance = (): ComponentNode => ({
  type: 'container',
  props: {
    className:
      'flex items-center gap-3 rounded-md border border-dashed border-border bg-muted px-3 py-2 text-sm text-muted-foreground',
  },
  children: [
    {
      type: 'container',
      props: {
        className:
          'inline-flex h-7 w-7 items-center justify-center rounded-full bg-card border border-border text-muted-foreground font-mono text-xs',
      },
      children: [
        {
          type: 'text',
          element: 'span',
          content: 'BG',
          props: { className: 'text-muted-foreground' },
        },
      ],
    },
    {
      type: 'text',
      element: 'span',
      content: 'Bob Garcia',
      props: { className: 'text-foreground' },
    },
    {
      type: 'text',
      element: 'span',
      content: '↻ auto',
      props: { className: 'ml-auto text-muted-foreground text-xs font-mono' },
    },
  ],
})

const deletedByAffordance = (): ComponentNode => ({
  type: 'container',
  props: {
    className:
      'flex items-center gap-3 rounded-md border border-dashed border-border bg-muted px-3 py-2 text-sm text-muted-foreground',
  },
  children: [
    {
      type: 'text',
      element: 'span',
      content: '∅',
      props: { className: 'font-mono text-muted-foreground text-lg' },
    },
    {
      type: 'text',
      element: 'span',
      content: 'NULL — active record',
      props: { className: 'text-muted-foreground italic' },
    },
    {
      type: 'text',
      element: 'span',
      content: 'soft-delete',
      props: { className: 'ml-auto text-muted-foreground text-xs font-mono' },
    },
  ],
})

// ─── Media affordances ───────────────────────────────────────────────────────

const barcodeAffordance = (): ComponentNode => ({
  type: 'container',
  props: {
    className:
      'flex items-center justify-between gap-3 rounded-md border border-border bg-background px-3 py-2 text-sm font-mono text-foreground',
  },
  children: [
    {
      type: 'text',
      element: 'span',
      content: '5901234123457',
      props: { className: 'text-foreground' },
    },
    {
      type: 'text',
      element: 'span',
      content: 'EAN-13',
      props: { className: 'text-muted-foreground text-xs' },
    },
  ],
})

const singleAttachmentAffordance = (): ComponentNode => ({
  type: 'container',
  props: {
    className:
      'flex items-center gap-3 rounded-md border border-dashed border-border bg-muted px-4 py-3 text-sm text-muted-foreground',
  },
  children: [
    {
      type: 'text',
      element: 'span',
      content: '+',
      props: { className: 'text-muted-foreground text-lg font-mono' },
    },
    {
      type: 'text',
      element: 'span',
      content: 'Drop a file or click to upload',
      props: { className: 'text-muted-foreground' },
    },
  ],
})

const multipleAttachmentsAffordance = (): ComponentNode => ({
  type: 'container',
  props: { className: 'flex flex-col gap-2' },
  children: [
    {
      type: 'container',
      props: {
        className:
          'flex items-center gap-3 rounded-md border border-dashed border-border bg-muted px-4 py-3 text-sm text-muted-foreground',
      },
      children: [
        {
          type: 'text',
          element: 'span',
          content: '+',
          props: { className: 'text-muted-foreground text-lg font-mono' },
        },
        {
          type: 'text',
          element: 'span',
          content: 'Drop files or click to upload multiple',
          props: { className: 'text-muted-foreground' },
        },
      ],
    },
    {
      type: 'container',
      props: { className: 'flex flex-wrap gap-2' },
      children: [
        {
          type: 'text',
          element: 'span',
          content: 'spec.pdf · 24 KB',
          props: {
            className:
              'inline-flex items-center rounded-md border border-border bg-background px-2 py-0.5 text-xs text-foreground',
          },
        },
        {
          type: 'text',
          element: 'span',
          content: 'photo.png · 1.2 MB',
          props: {
            className:
              'inline-flex items-center rounded-md border border-border bg-background px-2 py-0.5 text-xs text-foreground',
          },
        },
      ],
    },
  ],
})

// ─── Advanced affordances ───────────────────────────────────────────────────

const arrayAffordance = (): ComponentNode => ({
  type: 'container',
  props: {
    className:
      'flex flex-wrap items-center gap-2 rounded-md border border-border bg-background px-3 py-2',
  },
  children: [
    {
      type: 'text',
      element: 'span',
      content: 'alpha',
      props: {
        className:
          'inline-flex items-center rounded-md border border-border bg-muted px-2 py-0.5 text-xs font-mono text-foreground',
      },
    },
    {
      type: 'text',
      element: 'span',
      content: 'beta',
      props: {
        className:
          'inline-flex items-center rounded-md border border-border bg-muted px-2 py-0.5 text-xs font-mono text-foreground',
      },
    },
    {
      type: 'text',
      element: 'span',
      content: 'gamma',
      props: {
        className:
          'inline-flex items-center rounded-md border border-border bg-muted px-2 py-0.5 text-xs font-mono text-foreground',
      },
    },
    {
      type: 'text',
      element: 'span',
      content: 'string[]',
      props: { className: 'ml-auto text-muted-foreground text-xs font-mono' },
    },
  ],
})

const autonumberAffordance = (): ComponentNode => ({
  type: 'container',
  props: {
    className:
      'flex items-center gap-2 rounded-md border border-border bg-background px-3 py-2 text-sm font-mono text-foreground',
  },
  children: [
    {
      type: 'text',
      element: 'span',
      content: 'INV-',
      props: { className: 'text-muted-foreground' },
    },
    {
      type: 'text',
      element: 'span',
      content: '01042',
      props: { className: 'text-foreground' },
    },
    {
      type: 'text',
      element: 'span',
      content: '+ auto',
      props: { className: 'ml-auto text-muted-foreground text-xs' },
    },
  ],
})

const buttonAffordance = (): ComponentNode => ({
  type: 'container',
  props: {
    className: 'flex items-center justify-between gap-3',
  },
  children: [
    {
      type: 'text',
      element: 'span',
      content: 'Approve',
      props: {
        className:
          'inline-flex items-center rounded-md border border-border bg-primary px-4 py-2 text-sm font-medium text-background shadow-sm',
      },
    },
    {
      type: 'text',
      element: 'span',
      content: '→ automation',
      props: { className: 'text-muted-foreground text-xs font-mono' },
    },
  ],
})

const codeAffordance = (): ComponentNode => ({
  type: 'container',
  props: {
    className:
      'rounded-md border border-border bg-muted px-3 py-2 text-sm font-mono text-foreground',
  },
  children: [
    {
      type: 'container',
      props: { className: 'flex items-center justify-between mb-1' },
      children: [
        {
          type: 'text',
          element: 'span',
          content: 'typescript',
          props: { className: 'text-muted-foreground text-xs' },
        },
        {
          type: 'text',
          element: 'span',
          content: '◷ 3 lines',
          props: { className: 'text-muted-foreground text-xs' },
        },
      ],
    },
    {
      type: 'text',
      element: 'pre',
      content: 'const greet = (name: string) =>\n  `Hello, ${name}!`',
      props: { className: 'text-foreground text-xs whitespace-pre-wrap' },
    },
  ],
})

const colorAffordance = (): ComponentNode => ({
  type: 'container',
  props: {
    className:
      'flex items-center gap-3 rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground',
  },
  children: [
    {
      type: 'container',
      props: {
        className: 'h-6 w-6 rounded-md border border-border bg-primary',
      },
    },
    {
      type: 'text',
      element: 'span',
      content: '#3B82F6',
      props: { className: 'font-mono text-foreground' },
    },
    {
      type: 'text',
      element: 'span',
      content: 'hex',
      props: { className: 'ml-auto text-muted-foreground text-xs font-mono' },
    },
  ],
})

const countAffordance = (): ComponentNode => ({
  type: 'container',
  props: {
    className:
      'flex items-center gap-3 rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground',
  },
  children: [
    {
      type: 'text',
      element: 'span',
      content: '42',
      props: { className: 'text-2xl font-semibold text-foreground tabular-nums' },
    },
    {
      type: 'text',
      element: 'span',
      content: 'linked records',
      props: { className: 'text-muted-foreground text-xs' },
    },
    {
      type: 'text',
      element: 'span',
      content: '→ tasks',
      props: { className: 'ml-auto text-muted-foreground text-xs font-mono' },
    },
  ],
})

const formulaAffordance = (): ComponentNode => ({
  type: 'container',
  props: {
    className:
      'rounded-md border border-border bg-muted px-3 py-2 text-sm font-mono text-foreground',
  },
  children: [
    {
      type: 'container',
      props: { className: 'flex items-center justify-between mb-1' },
      children: [
        {
          type: 'text',
          element: 'span',
          content: 'ƒ formula',
          props: { className: 'text-muted-foreground text-xs' },
        },
        {
          type: 'text',
          element: 'span',
          content: '= number',
          props: { className: 'text-muted-foreground text-xs' },
        },
      ],
    },
    {
      type: 'text',
      element: 'pre',
      content: 'price * quantity',
      props: { className: 'text-foreground text-xs whitespace-pre-wrap' },
    },
  ],
})

const geolocationAffordance = (): ComponentNode => ({
  type: 'container',
  props: {
    className:
      'flex items-center gap-3 rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground',
  },
  children: [
    {
      type: 'text',
      element: 'span',
      content: '◉',
      props: { className: 'text-primary text-lg' },
    },
    {
      type: 'container',
      props: { className: 'flex flex-col' },
      children: [
        {
          type: 'text',
          element: 'span',
          content: '48.8566, 2.3522',
          props: { className: 'font-mono text-foreground' },
        },
        {
          type: 'text',
          element: 'span',
          content: 'lat, lng',
          props: { className: 'text-muted-foreground text-xs font-mono' },
        },
      ],
    },
    {
      type: 'text',
      element: 'span',
      content: 'WGS-84',
      props: { className: 'ml-auto text-muted-foreground text-xs font-mono' },
    },
  ],
})

const jsonAffordance = (): ComponentNode => ({
  type: 'container',
  props: {
    className:
      'rounded-md border border-border bg-muted px-3 py-2 text-sm font-mono text-foreground',
  },
  children: [
    {
      type: 'container',
      props: { className: 'flex items-center justify-between mb-1' },
      children: [
        {
          type: 'text',
          element: 'span',
          content: '{ } json',
          props: { className: 'text-muted-foreground text-xs' },
        },
        {
          type: 'text',
          element: 'span',
          content: '3 keys',
          props: { className: 'text-muted-foreground text-xs' },
        },
      ],
    },
    {
      type: 'text',
      element: 'pre',
      content: '{\n  "locale": "en-US",\n  "version": 2\n}',
      props: { className: 'text-foreground text-xs whitespace-pre-wrap' },
    },
  ],
})

// ─── AI affordances (derived AI-computed fields) ────────────────────────────
//
// Every AI field-type shares a common visual contract:
//   - a small "AI" badge in primary tone (signals derived value)
//   - the computed value (or a representative preview)
//   - a muted footer line naming the source fields the AI reads from
// Differences are encoded in (a) the badge label/icon, (b) the value preview
// shape (single category vs. multiple tags vs. structured JSON vs. free text),
// and (c) the source-fields footer copy.

const aiBadge = (label: string): ComponentNode => ({
  type: 'container',
  props: {
    className:
      'inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-mono font-medium text-primary',
  },
  children: [
    {
      type: 'text',
      element: 'span',
      content: '◆',
      props: { className: 'text-primary text-[10px]' },
    },
    {
      type: 'text',
      element: 'span',
      content: label,
      props: { className: 'text-primary' },
    },
  ],
})

const aiCategorizeAffordance = (): ComponentNode => ({
  type: 'container',
  props: {
    className:
      'rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground space-y-2',
  },
  children: [
    {
      type: 'container',
      props: { className: 'flex items-center justify-between' },
      children: [
        aiBadge('AI · categorize'),
        {
          type: 'text',
          element: 'span',
          content: '1 of 4',
          props: { className: 'text-muted-foreground text-xs font-mono' },
        },
      ],
    },
    {
      type: 'container',
      props: {
        className:
          'inline-flex items-center gap-2 rounded-full bg-success-solid/15 px-3 py-1 text-xs font-medium text-success-solid',
      },
      children: [{ type: 'text', element: 'span', content: 'billing', props: { className: '' } }],
    },
    {
      type: 'text',
      element: 'span',
      content: '↳ from subject, description',
      props: { className: 'block text-muted-foreground text-xs font-mono' },
    },
  ],
})

const aiExtractAffordance = (): ComponentNode => ({
  type: 'container',
  props: {
    className:
      'rounded-md border border-border bg-muted px-3 py-2 text-sm font-mono text-foreground space-y-1',
  },
  children: [
    {
      type: 'container',
      props: { className: 'flex items-center justify-between mb-1' },
      children: [
        aiBadge('AI · extract'),
        {
          type: 'text',
          element: 'span',
          content: '→ jsonb',
          props: { className: 'text-muted-foreground text-xs' },
        },
      ],
    },
    {
      type: 'text',
      element: 'pre',
      content: '{\n  "vendor_name": "Acme Inc.",\n  "total_amount": 1249.50\n}',
      props: { className: 'text-foreground text-xs whitespace-pre-wrap' },
    },
    {
      type: 'text',
      element: 'span',
      content: '↳ from raw_text',
      props: { className: 'block text-muted-foreground text-xs' },
    },
  ],
})

const aiGenerateAffordance = (): ComponentNode => ({
  type: 'container',
  props: {
    className:
      'rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground space-y-2',
  },
  children: [
    {
      type: 'container',
      props: { className: 'flex items-center justify-between' },
      children: [
        aiBadge('AI · generate'),
        {
          type: 'text',
          element: 'span',
          content: '≤ 500 tok',
          props: { className: 'text-muted-foreground text-xs font-mono' },
        },
      ],
    },
    {
      type: 'text',
      element: 'p',
      content:
        'Discover the next generation of project tooling — built for teams that move fast without breaking what matters.',
      props: { className: 'text-foreground text-xs leading-relaxed italic max-w-[65ch]' },
    },
    {
      type: 'text',
      element: 'span',
      content: '↳ from product_name, features',
      props: { className: 'block text-muted-foreground text-xs font-mono' },
    },
  ],
})

const aiSentimentAffordance = (): ComponentNode => ({
  type: 'container',
  props: {
    className:
      'rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground space-y-2',
  },
  children: [
    {
      type: 'container',
      props: { className: 'flex items-center justify-between' },
      children: [
        aiBadge('AI · sentiment'),
        {
          type: 'text',
          element: 'span',
          content: '0.92',
          props: { className: 'text-muted-foreground text-xs font-mono' },
        },
      ],
    },
    {
      type: 'container',
      props: {
        className:
          'inline-flex items-center gap-2 rounded-full bg-success-solid/15 px-3 py-1 text-xs font-medium text-success-solid',
      },
      children: [
        {
          type: 'text',
          element: 'span',
          content: '▲ positive',
          props: { className: '' },
        },
      ],
    },
    {
      type: 'text',
      element: 'span',
      content: '↳ from review_title, review_text',
      props: { className: 'block text-muted-foreground text-xs font-mono' },
    },
  ],
})

const aiSummaryAffordance = (): ComponentNode => ({
  type: 'container',
  props: {
    className:
      'rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground space-y-2',
  },
  children: [
    {
      type: 'container',
      props: { className: 'flex items-center justify-between' },
      children: [
        aiBadge('AI · summary'),
        {
          type: 'text',
          element: 'span',
          content: '≤ 200 ch',
          props: { className: 'text-muted-foreground text-xs font-mono' },
        },
      ],
    },
    {
      type: 'text',
      element: 'p',
      content:
        'Customer reports intermittent login failures after the recent SSO migration; issue isolated to legacy accounts created before 2024.',
      props: { className: 'text-foreground text-xs leading-relaxed max-w-[65ch]' },
    },
    {
      type: 'text',
      element: 'span',
      content: '↳ from subject, description, customer_notes',
      props: { className: 'block text-muted-foreground text-xs font-mono' },
    },
  ],
})

const aiTagAffordance = (): ComponentNode => ({
  type: 'container',
  props: {
    className:
      'rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground space-y-2',
  },
  children: [
    {
      type: 'container',
      props: { className: 'flex items-center justify-between' },
      children: [
        aiBadge('AI · tag'),
        {
          type: 'text',
          element: 'span',
          content: '3 of 4',
          props: { className: 'text-muted-foreground text-xs font-mono' },
        },
      ],
    },
    {
      type: 'container',
      props: { className: 'flex flex-wrap gap-1' },
      children: [
        {
          type: 'text',
          element: 'span',
          content: 'technology',
          props: {
            className:
              'inline-flex items-center rounded-full bg-info-solid/15 px-2 py-0.5 text-xs font-medium text-info-solid',
          },
        },
        {
          type: 'text',
          element: 'span',
          content: 'business',
          props: {
            className:
              'inline-flex items-center rounded-full bg-info-solid/15 px-2 py-0.5 text-xs font-medium text-info-solid',
          },
        },
        {
          type: 'text',
          element: 'span',
          content: 'science',
          props: {
            className:
              'inline-flex items-center rounded-full bg-info-solid/15 px-2 py-0.5 text-xs font-medium text-info-solid',
          },
        },
      ],
    },
    {
      type: 'text',
      element: 'span',
      content: '↳ from title, body',
      props: { className: 'block text-muted-foreground text-xs font-mono' },
    },
  ],
})

const aiTranslateAffordance = (): ComponentNode => ({
  type: 'container',
  props: {
    className:
      'rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground space-y-2',
  },
  children: [
    {
      type: 'container',
      props: { className: 'flex items-center justify-between' },
      children: [
        aiBadge('AI · translate'),
        {
          type: 'text',
          element: 'span',
          content: 'en → fr',
          props: { className: 'text-muted-foreground text-xs font-mono' },
        },
      ],
    },
    {
      type: 'text',
      element: 'p',
      content:
        "Découvrez la nouvelle génération d'outils de projet — conçus pour les équipes qui avancent vite sans rien casser.",
      props: { className: 'text-foreground text-xs leading-relaxed' },
    },
    {
      type: 'text',
      element: 'span',
      content: '↳ from description_en',
      props: { className: 'block text-muted-foreground text-xs font-mono' },
    },
  ],
})

// ─── Page builders ──────────────────────────────────────────────────────────

/**
 * Build a field-type catalog page. Wraps the field-type card in a `main`
 * container with the canonical `data-testid="field-<typeName>"` and the
 * theme-aware background/foreground/font classes used by every design-system
 * reference page.
 */
const buildFieldTypePage = (
  category:
    | 'relational'
    | 'media'
    | 'text'
    | 'numeric'
    | 'date-time'
    | 'selection'
    | 'user'
    | 'advanced'
    | 'ai',
  typeName: string,
  card: FieldTypeCardConfig
) => ({
  name: `field-types-${category}-${typeName}`,
  path: `/field-types/${category}/${typeName}`,
  meta: {
    lang: 'en-US',
    title: `Design System — Field Type · ${typeName}`,
    description: `Reference rendering of the \`${typeName}\` field-type's visual identity. Locks canonical v1 styling on the type-identity surface — no app.theme override.`,
  },
  components: [
    {
      type: 'container',
      element: 'main',
      props: {
        'data-testid': 'field-types-page',
        className: 'min-h-screen bg-background text-foreground font-sans p-8 max-w-2xl mx-auto',
      },
      children: [
        {
          type: 'text',
          element: 'h1',
          content: `Field type · ${typeName}`,
          props: {
            className: 'text-3xl font-bold text-foreground tracking-tight mb-2',
          },
        },
        {
          type: 'text',
          element: 'p',
          content: `${category} category — canonical v1 visual contract`,
          props: { className: 'text-sm text-muted-foreground mb-6 font-mono' },
        },
        fieldTypeCard(card),
      ],
    },
  ],
})

// ─── Relational page configs ────────────────────────────────────────────────

const relationshipPage = buildFieldTypePage('relational', 'relationship', {
  testId: 'field-relationship',
  typeName: 'relationship',
  label: 'Customer',
  tagline: 'Links a record to another table with referential integrity (many-to-one).',
  affordance: relationshipAffordance(),
})

const lookupPage = buildFieldTypePage('relational', 'lookup', {
  testId: 'field-lookup',
  typeName: 'lookup',
  label: 'Customer email',
  tagline: 'Displays a value from a related record without aggregation.',
  affordance: lookupAffordance(),
})

const rollupPage = buildFieldTypePage('relational', 'rollup', {
  testId: 'field-rollup',
  typeName: 'rollup',
  label: 'Total sales',
  tagline: 'Aggregates values from related records (SUM, AVG, COUNT).',
  affordance: rollupAffordance(),
})

// ─── Media page configs ─────────────────────────────────────────────────────

const barcodePage = buildFieldTypePage('media', 'barcode', {
  testId: 'field-barcode',
  typeName: 'barcode',
  label: 'Product barcode',
  tagline: 'Stores barcode values (EAN, UPC, QR) for inventory and identification.',
  affordance: barcodeAffordance(),
})

const singleAttachmentPage = buildFieldTypePage('media', 'single-attachment', {
  testId: 'field-single-attachment',
  typeName: 'single-attachment',
  label: 'Profile photo',
  tagline: 'A single uploaded file, stored in the configured app bucket.',
  affordance: singleAttachmentAffordance(),
})

const multipleAttachmentsPage = buildFieldTypePage('media', 'multiple-attachments', {
  testId: 'field-multiple-attachments',
  typeName: 'multiple-attachments',
  label: 'Supporting documents',
  tagline: 'Multiple uploaded files attached to one record.',
  affordance: multipleAttachmentsAffordance(),
})

// ─── Text page configs ──────────────────────────────────────────────────────

const singleLineTextPage = buildFieldTypePage('text', 'single-line-text', {
  testId: 'field-single-line-text',
  typeName: 'single-line-text',
  label: 'Full name',
  tagline: 'A single line of plain text — names, titles, short labels.',
  affordance: singleLineTextAffordance(),
})

const longTextPage = buildFieldTypePage('text', 'long-text', {
  testId: 'field-long-text',
  typeName: 'long-text',
  label: 'Notes',
  tagline: 'Multi-line plain text — descriptions, observations, free-form notes.',
  affordance: longTextAffordance(),
})

const richTextPage = buildFieldTypePage('text', 'rich-text', {
  testId: 'field-rich-text',
  typeName: 'rich-text',
  label: 'Article body',
  tagline: 'Formatted content with bold, italic, headings, and lists (Tiptap WYSIWYG).',
  affordance: richTextAffordance(),
})

const emailPage = buildFieldTypePage('text', 'email', {
  testId: 'field-email',
  typeName: 'email',
  label: 'Contact email',
  tagline: 'A validated email address with optional verification badge.',
  affordance: emailAffordance(),
})

const urlPage = buildFieldTypePage('text', 'url', {
  testId: 'field-url',
  typeName: 'url',
  label: 'Website',
  tagline: 'A clickable URL with protocol validation.',
  affordance: urlAffordance(),
})

const phoneNumberPage = buildFieldTypePage('text', 'phone-number', {
  testId: 'field-phone-number',
  typeName: 'phone-number',
  label: 'Mobile',
  tagline: 'An international phone number with country-code formatting.',
  affordance: phoneNumberAffordance(),
})

// ─── Numeric page configs ───────────────────────────────────────────────────

const currencyPage = buildFieldTypePage('numeric', 'currency', {
  testId: 'field-currency',
  typeName: 'currency',
  label: 'Price',
  tagline: 'A monetary amount with currency code and fixed decimal precision.',
  affordance: currencyAffordance(),
})

const decimalPage = buildFieldTypePage('numeric', 'decimal', {
  testId: 'field-decimal',
  typeName: 'decimal',
  label: 'Weight',
  tagline: 'A number with configurable decimal precision — measurements, calculations.',
  affordance: decimalAffordance(),
})

const integerPage = buildFieldTypePage('numeric', 'integer', {
  testId: 'field-integer',
  typeName: 'integer',
  label: 'Quantity',
  tagline: 'A whole number — counts, quantities, custom IDs.',
  affordance: integerAffordance(),
})

const percentagePage = buildFieldTypePage('numeric', 'percentage', {
  testId: 'field-percentage',
  typeName: 'percentage',
  label: 'Tax rate',
  tagline: 'A percentage value (0–100) rendered with the % symbol.',
  affordance: percentageAffordance(),
})

const progressPage = buildFieldTypePage('numeric', 'progress', {
  testId: 'field-progress',
  typeName: 'progress',
  label: 'Task completion',
  tagline: 'A completion percentage rendered as a progress bar.',
  affordance: progressAffordance(),
})

const ratingPage = buildFieldTypePage('numeric', 'rating', {
  testId: 'field-rating',
  typeName: 'rating',
  label: 'Product rating',
  tagline: 'A 1–N rating rendered as stars or other visual indicators.',
  affordance: ratingAffordance(),
})

// ─── Date-time page configs ─────────────────────────────────────────────────

const datePage = buildFieldTypePage('date-time', 'date', {
  testId: 'field-date',
  typeName: 'date',
  label: 'Due date',
  tagline: 'A calendar date — deadlines, anniversaries, scheduled days.',
  affordance: dateAffordance(),
})

const datetimePage = buildFieldTypePage('date-time', 'datetime', {
  testId: 'field-datetime',
  typeName: 'datetime',
  label: 'Starts at',
  tagline: 'A timezone-aware timestamp — events, appointments, deadlines (TIMESTAMPTZ).',
  affordance: datetimeAffordance(),
})

const timePage = buildFieldTypePage('date-time', 'time', {
  testId: 'field-time',
  typeName: 'time',
  label: 'Opening time',
  tagline: 'A time-of-day value without a date — schedules, opening hours, slots.',
  affordance: timeAffordance(),
})

const durationPage = buildFieldTypePage('date-time', 'duration', {
  testId: 'field-duration',
  typeName: 'duration',
  label: 'Work hours',
  tagline: 'An elapsed-time interval — work hours, task durations, time tracking.',
  affordance: durationAffordance(),
})

const createdAtPage = buildFieldTypePage('date-time', 'created-at', {
  testId: 'field-created-at',
  typeName: 'created-at',
  label: 'Created at',
  tagline: 'System-managed timestamp captured at record creation — read-only audit trail.',
  affordance: createdAtAffordance(),
})

const updatedAtPage = buildFieldTypePage('date-time', 'updated-at', {
  testId: 'field-updated-at',
  typeName: 'updated-at',
  label: 'Updated at',
  tagline: 'System-managed timestamp refreshed on every record modification — read-only.',
  affordance: updatedAtAffordance(),
})

const deletedAtPage = buildFieldTypePage('date-time', 'deleted-at', {
  testId: 'field-deleted-at',
  typeName: 'deleted-at',
  label: 'Deleted at',
  tagline: 'Soft-delete marker — NULL while active, timestamp once deleted.',
  affordance: deletedAtAffordance(),
})

// ─── Selection page configs ─────────────────────────────────────────────────

const checkboxPage = buildFieldTypePage('selection', 'checkbox', {
  testId: 'field-checkbox',
  typeName: 'checkbox',
  label: 'Newsletter opt-in',
  tagline: 'A boolean on/off flag — preferences, confirmations, simple toggles.',
  affordance: checkboxAffordance(),
})

const singleSelectPage = buildFieldTypePage('selection', 'single-select', {
  testId: 'field-single-select',
  typeName: 'single-select',
  label: 'Priority',
  tagline: 'Exactly one value chosen from a predefined option list.',
  affordance: singleSelectAffordance(),
})

const multiSelectPage = buildFieldTypePage('selection', 'multi-select', {
  testId: 'field-multi-select',
  typeName: 'multi-select',
  label: 'Tags',
  tagline: 'Zero or more values chosen from a predefined option list — labels, categories.',
  affordance: multiSelectAffordance(),
})

const statusPage = buildFieldTypePage('selection', 'status', {
  testId: 'field-status',
  typeName: 'status',
  label: 'Task status',
  tagline: 'A workflow state chosen from a predefined status list — todo/doing/done.',
  affordance: statusAffordance(),
})

// ─── User page configs ──────────────────────────────────────────────────────

const userPage = buildFieldTypePage('user', 'user', {
  testId: 'field-user',
  typeName: 'user',
  label: 'Assignee',
  tagline: 'A reference to one or more users — assignees, owners, reviewers.',
  affordance: userAffordance(),
})

const createdByPage = buildFieldTypePage('user', 'created-by', {
  testId: 'field-created-by',
  typeName: 'created-by',
  label: 'Created by',
  tagline: 'System-managed reference to the user who created the record — read-only audit.',
  affordance: createdByAffordance(),
})

const updatedByPage = buildFieldTypePage('user', 'updated-by', {
  testId: 'field-updated-by',
  typeName: 'updated-by',
  label: 'Updated by',
  tagline: 'System-managed reference to the user who last modified the record — read-only.',
  affordance: updatedByAffordance(),
})

const deletedByPage = buildFieldTypePage('user', 'deleted-by', {
  testId: 'field-deleted-by',
  typeName: 'deleted-by',
  label: 'Deleted by',
  tagline: 'Soft-delete marker — NULL while active, user reference once deleted.',
  affordance: deletedByAffordance(),
})

// ─── Advanced page configs ──────────────────────────────────────────────────

const arrayPage = buildFieldTypePage('advanced', 'array', {
  testId: 'field-array',
  typeName: 'array',
  label: 'Tags',
  tagline: 'Stores an ordered list of values with optional item-type and length constraints.',
  affordance: arrayAffordance(),
})

const autonumberPage = buildFieldTypePage('advanced', 'autonumber', {
  testId: 'field-autonumber',
  typeName: 'autonumber',
  label: 'Invoice number',
  tagline:
    'Auto-incrementing sequence with optional prefix and zero padding — read-only after creation.',
  affordance: autonumberAffordance(),
})

const buttonPage = buildFieldTypePage('advanced', 'button', {
  testId: 'field-button',
  typeName: 'button',
  label: 'Action',
  tagline: 'Interactive trigger that opens a URL or runs a named automation.',
  affordance: buttonAffordance(),
})

const codePage = buildFieldTypePage('advanced', 'code', {
  testId: 'field-code',
  typeName: 'code',
  label: 'Snippet',
  tagline: 'Source code stored as plain text with syntax highlighting (CodeMirror 6).',
  affordance: codeAffordance(),
})

const colorPage = buildFieldTypePage('advanced', 'color', {
  testId: 'field-color',
  typeName: 'color',
  label: 'Brand color',
  tagline: 'Hexadecimal color value (#RRGGBB) — rendered with a swatch + picker.',
  affordance: colorAffordance(),
})

// ─── Advanced page configs, continued ──────────────────────────────────────

const countPage = buildFieldTypePage('advanced', 'count', {
  testId: 'field-count',
  typeName: 'count',
  label: 'Task count',
  tagline:
    'Counts the number of linked records from a relationship field — read-only, optionally filtered.',
  affordance: countAffordance(),
})

const formulaPage = buildFieldTypePage('advanced', 'formula', {
  testId: 'field-formula',
  typeName: 'formula',
  label: 'Total price',
  tagline:
    'Computed value derived from a formula expression over sibling fields — read-only, typed result.',
  affordance: formulaAffordance(),
})

const geolocationPage = buildFieldTypePage('advanced', 'geolocation', {
  testId: 'field-geolocation',
  typeName: 'geolocation',
  label: 'Office location',
  tagline:
    'Geographic coordinates (latitude, longitude) — rendered with a map pin affordance and WGS-84 datum.',
  affordance: geolocationAffordance(),
})

const jsonPage = buildFieldTypePage('advanced', 'json', {
  testId: 'field-json',
  typeName: 'json',
  label: 'Metadata',
  tagline:
    'Structured JSON object with optional schema validation — rendered as a monospace code block.',
  affordance: jsonAffordance(),
})

// ─── AI page configs (derived AI-computed fields) ───────────────────────────

const aiCategorizePage = buildFieldTypePage('ai', 'ai-categorize', {
  testId: 'field-ai-categorize',
  typeName: 'ai-categorize',
  label: 'Department',
  tagline:
    'AI-classified single category drawn from a predefined list — derived from source fields.',
  affordance: aiCategorizeAffordance(),
})

const aiExtractPage = buildFieldTypePage('ai', 'ai-extract', {
  testId: 'field-ai-extract',
  typeName: 'ai-extract',
  label: 'Extracted data',
  tagline:
    'AI-parsed structured data conforming to a JSON schema — derived from unstructured text.',
  affordance: aiExtractAffordance(),
})

const aiGeneratePage = buildFieldTypePage('ai', 'ai-generate', {
  testId: 'field-ai-generate',
  typeName: 'ai-generate',
  label: 'Marketing copy',
  tagline: 'AI-generated free-form text from a prompt template with {{fieldName}} substitution.',
  affordance: aiGenerateAffordance(),
})

const aiSentimentPage = buildFieldTypePage('ai', 'ai-sentiment', {
  testId: 'field-ai-sentiment',
  typeName: 'ai-sentiment',
  label: 'Sentiment',
  tagline:
    'AI-analyzed emotional tone with label (positive/negative/neutral/mixed) and confidence score.',
  affordance: aiSentimentAffordance(),
})

const aiSummaryPage = buildFieldTypePage('ai', 'ai-summary', {
  testId: 'field-ai-summary',
  typeName: 'ai-summary',
  label: 'Ticket summary',
  tagline: 'AI-condensed summary of source field content — respects an optional max-length cap.',
  affordance: aiSummaryAffordance(),
})

const aiTagPage = buildFieldTypePage('ai', 'ai-tag', {
  testId: 'field-ai-tag',
  typeName: 'ai-tag',
  label: 'Topics',
  tagline:
    'AI-assigned multi-label set drawn from a predefined tag list — respects an optional max-tags cap.',
  affordance: aiTagAffordance(),
})

const aiTranslatePage = buildFieldTypePage('ai', 'ai-translate', {
  testId: 'field-ai-translate',
  typeName: 'ai-translate',
  label: 'Description (FR)',
  tagline: 'AI-translated text from one source field into an ISO 639-1 target language.',
  affordance: aiTranslateAffordance(),
})

// ────────────────────────────────────────────────────────────────────────────
// Composed scenes
//
// Scenes COMPOSE multiple component-types (or, equivalently, multiple visual
// surfaces painted with className-on-primitives) against shared seed-data.
// They exercise realistic screens — not isolated default-config snapshots like the catalog pages.
//
// Forms category: contact-form, settings-form, multi-step-form, search-filter-form. Each scene
// mounts a multi-field form surface with labels, default values seeded from `seed-data.users`,
// helper text, and a submit button. Visual contract is locked via theme-aware className strings on
// primitives — no new schema concepts.
//
// The shared helpers below (sceneShell, sceneFormField, sceneSubmitButton, etc.) cover the visual
// primitives common to the forms category.
//
// Architectural rules (DEC-025):
//   1. No new schema primitives. Every node is `container` / `text` / `card` /
//      `divider` / `grid` from the existing catalog.
//   2. Carrier prop is always `props.className`.
//   3. Seed values come from `seedData` — never inlined per-scene so future
//      data changes propagate uniformly.
// ────────────────────────────────────────────────────────────────────────────

interface SceneFormFieldConfig {
  readonly label: string
  /** Visual representation of the input — value preview, placeholder, or both. */
  readonly affordance: ComponentNode
  readonly helper?: string
  readonly required?: boolean
}

const sceneFieldLabel = (text: string, required?: boolean): ComponentNode => ({
  type: 'container',
  props: { className: 'flex items-center gap-1' },
  children: [
    {
      type: 'text',
      element: 'label',
      content: text,
      props: { className: 'text-sm font-medium text-foreground' },
    },
    ...(required
      ? [
          {
            type: 'text',
            element: 'span',
            content: '*',
            props: { className: 'text-destructive' },
          } as ComponentNode,
        ]
      : []),
  ],
})

const sceneTextInputAffordance = (value: string): ComponentNode => ({
  type: 'container',
  props: {
    className:
      'flex items-center rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground',
  },
  children: [
    {
      type: 'text',
      element: 'span',
      content: value,
      props: { className: 'text-foreground' },
    },
  ],
})

const sceneTextareaAffordance = (value: string): ComponentNode => ({
  type: 'container',
  props: {
    className:
      'rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground min-h-[5rem]',
  },
  children: [
    {
      type: 'text',
      element: 'span',
      content: value,
      props: { className: 'text-foreground' },
    },
  ],
})

const sceneSelectAffordance = (value: string): ComponentNode => ({
  type: 'container',
  props: {
    className:
      'flex items-center gap-2 rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground',
  },
  children: [
    {
      type: 'text',
      element: 'span',
      content: value,
      props: { className: 'text-foreground' },
    },
    {
      type: 'text',
      element: 'span',
      content: '▾',
      props: { className: 'ml-auto text-muted-foreground' },
    },
  ],
})

const sceneCheckboxAffordance = (label: string, checked: boolean): ComponentNode => ({
  type: 'container',
  props: { className: 'flex items-center gap-3' },
  children: [
    {
      type: 'text',
      element: 'span',
      content: checked ? '☑' : '☐',
      props: {
        className: checked ? 'text-primary text-lg' : 'text-muted-foreground text-lg',
      },
    },
    {
      type: 'text',
      element: 'span',
      content: label,
      props: { className: 'text-sm text-foreground' },
    },
  ],
})

const sceneFormField = (config: SceneFormFieldConfig): ComponentNode => ({
  type: 'container',
  props: { className: 'flex flex-col gap-1.5' },
  children: [
    sceneFieldLabel(config.label, config.required),
    config.affordance,
    ...(config.helper
      ? [
          {
            type: 'text',
            element: 'span',
            content: config.helper,
            props: { className: 'text-xs text-muted-foreground' },
          } as ComponentNode,
        ]
      : []),
  ],
})

const sceneSubmitButton = (label: string): ComponentNode => ({
  type: 'text',
  element: 'span',
  content: label,
  props: {
    className:
      'inline-flex items-center justify-center rounded-md border border-border bg-primary px-4 py-2 text-sm font-medium text-background shadow-sm',
  },
})

const sceneSecondaryButton = (label: string): ComponentNode => ({
  type: 'text',
  element: 'span',
  content: label,
  props: {
    className:
      'inline-flex items-center justify-center rounded-md border border-border bg-muted px-4 py-2 text-sm font-medium text-foreground',
  },
})

const sceneSectionTitle = (text: string): ComponentNode => ({
  type: 'text',
  element: 'h3',
  content: text,
  props: { className: 'text-base font-semibold text-foreground' },
})

const sceneSectionDescription = (text: string): ComponentNode => ({
  type: 'text',
  element: 'p',
  content: text,
  props: { className: 'text-xs text-muted-foreground mb-2' },
})

// ─── Scene 1: contact-form ───────────────────────────────────────────────────

const contactFormScene = (): ComponentNode => {
  const sampleUser = seedData.users[0]
  return {
    type: 'container',
    props: {
      'data-testid': 'scene-contact-form',
      className:
        'flex flex-col gap-6 rounded-md border border-border bg-background text-foreground p-6 shadow-sm',
    },
    children: [
      {
        type: 'container',
        props: { className: 'flex flex-col gap-1' },
        children: [
          {
            type: 'text',
            element: 'h2',
            content: 'Contact us',
            props: { className: 'text-xl font-semibold text-foreground' },
          },
          {
            type: 'text',
            element: 'p',
            content: 'Tell us how we can help — we typically reply within one business day.',
            props: { className: 'text-sm text-muted-foreground' },
          },
        ],
      },
      {
        type: 'container',
        props: { className: 'flex flex-col gap-4' },
        children: [
          sceneFormField({
            label: 'Name',
            required: true,
            affordance: sceneTextInputAffordance(sampleUser.name),
          }),
          sceneFormField({
            label: 'Email',
            required: true,
            affordance: sceneTextInputAffordance(sampleUser.email),
            helper: 'We will only use this to reply to your message.',
          }),
          sceneFormField({
            label: 'Subject',
            affordance: sceneSelectAffordance('General inquiry'),
          }),
          sceneFormField({
            label: 'Message',
            required: true,
            affordance: sceneTextareaAffordance(
              'Hi team — I would like to learn more about your platform pricing for small teams.'
            ),
          }),
        ],
      },
      {
        type: 'container',
        props: { className: 'flex items-center justify-end gap-3' },
        children: [sceneSecondaryButton('Cancel'), sceneSubmitButton('Send message')],
      },
    ],
  }
}

// ─── Scene 2: settings-form ──────────────────────────────────────────────────

const settingsSectionDivider = (): ComponentNode => ({
  type: 'separator',
  props: { className: 'border-border' },
})

const settingsFormScene = (): ComponentNode => {
  const sampleUser = seedData.users[0]
  return {
    type: 'container',
    props: {
      'data-testid': 'scene-settings-form',
      className:
        'flex flex-col gap-6 rounded-md border border-border bg-background text-foreground p-6 shadow-sm',
    },
    children: [
      {
        type: 'text',
        element: 'h2',
        content: 'Settings',
        props: { className: 'text-xl font-semibold text-foreground' },
      },
      // ── Profile section
      {
        type: 'container',
        props: { className: 'flex flex-col gap-4' },
        children: [
          sceneSectionTitle('Profile'),
          sceneSectionDescription('How others see you across the workspace.'),
          sceneFormField({
            label: 'Display name',
            affordance: sceneTextInputAffordance(sampleUser.name),
          }),
          sceneFormField({
            label: 'Email',
            affordance: sceneTextInputAffordance(sampleUser.email),
            helper: 'Used for sign-in and account notifications.',
          }),
        ],
      },
      settingsSectionDivider(),
      // ── Preferences section
      {
        type: 'container',
        props: { className: 'flex flex-col gap-4' },
        children: [
          sceneSectionTitle('Preferences'),
          sceneSectionDescription('Adjust how the app looks and behaves.'),
          sceneFormField({
            label: 'Theme',
            affordance: sceneSelectAffordance('System default'),
          }),
          sceneFormField({
            label: 'Language',
            affordance: sceneSelectAffordance('English (US)'),
          }),
        ],
      },
      settingsSectionDivider(),
      // ── Notifications section
      {
        type: 'container',
        props: { className: 'flex flex-col gap-4' },
        children: [
          sceneSectionTitle('Notifications'),
          sceneSectionDescription('Choose what we email you about.'),
          sceneCheckboxAffordance('Product updates and release notes', true),
          sceneCheckboxAffordance('Weekly activity digest', true),
          sceneCheckboxAffordance('Marketing announcements', false),
        ],
      },
      {
        type: 'container',
        props: { className: 'flex items-center justify-end gap-3' },
        children: [sceneSecondaryButton('Reset'), sceneSubmitButton('Save changes')],
      },
    ],
  }
}

// ─── Scene 3: multi-step-form ────────────────────────────────────────────────

const stepIndicator = (
  step: number,
  label: string,
  state: 'complete' | 'current' | 'upcoming'
): ComponentNode => {
  const dotClass =
    state === 'current'
      ? 'bg-primary text-background border-primary'
      : state === 'complete'
        ? 'bg-success-solid text-background border-success-solid'
        : 'bg-muted text-muted-foreground border-border'
  const labelClass = state === 'upcoming' ? 'text-muted-foreground' : 'text-foreground font-medium'
  return {
    type: 'container',
    props: { className: 'flex items-center gap-2' },
    children: [
      {
        type: 'container',
        props: {
          className: `inline-flex h-7 w-7 items-center justify-center rounded-full border text-xs font-mono ${dotClass}`,
        },
        children: [
          {
            type: 'text',
            element: 'span',
            content: state === 'complete' ? '✓' : String(step),
            props: { className: '' },
          },
        ],
      },
      {
        type: 'text',
        element: 'span',
        content: label,
        props: { className: `text-sm ${labelClass}` },
      },
    ],
  }
}

const stepSeparator = (): ComponentNode => ({
  type: 'container',
  props: {
    className: 'h-px flex-1 bg-border',
  },
})

const multiStepFormScene = (): ComponentNode => {
  const sampleUser = seedData.users[0]
  return {
    type: 'container',
    props: {
      'data-testid': 'scene-multi-step-form',
      className:
        'flex flex-col gap-6 rounded-md border border-border bg-background text-foreground p-6 shadow-sm',
    },
    children: [
      {
        type: 'text',
        element: 'h2',
        content: 'Onboarding',
        props: { className: 'text-xl font-semibold text-foreground' },
      },
      // ── Step indicator strip
      {
        type: 'container',
        props: { className: 'flex items-center gap-3' },
        children: [
          stepIndicator(1, 'Account', 'complete'),
          stepSeparator(),
          stepIndicator(2, 'Workspace', 'current'),
          stepSeparator(),
          stepIndicator(3, 'Invite team', 'upcoming'),
        ],
      },
      settingsSectionDivider(),
      // ── Current step body
      {
        type: 'container',
        props: { className: 'flex flex-col gap-4' },
        children: [
          sceneSectionTitle('Step 2 of 3 — Workspace details'),
          sceneSectionDescription('Name the shared space where your team will collaborate.'),
          sceneFormField({
            label: 'Workspace name',
            required: true,
            affordance: sceneTextInputAffordance(`${sampleUser.name}'s team`),
          }),
          sceneFormField({
            label: 'Workspace URL',
            required: true,
            affordance: sceneTextInputAffordance('alice-team.sovrium.app'),
            helper: 'You can change this later in workspace settings.',
          }),
          sceneFormField({
            label: 'Industry',
            affordance: sceneSelectAffordance('Software & internet'),
          }),
        ],
      },
      {
        type: 'container',
        props: { className: 'flex items-center justify-between gap-3' },
        children: [
          sceneSecondaryButton('← Back'),
          {
            type: 'container',
            props: { className: 'flex items-center gap-3' },
            children: [sceneSecondaryButton('Skip for now'), sceneSubmitButton('Continue →')],
          },
        ],
      },
    ],
  }
}

// ─── Scene 4: search-filter-form ─────────────────────────────────────────────

const sceneSearchInputAffordance = (placeholder: string): ComponentNode => ({
  type: 'container',
  props: {
    className:
      'flex items-center gap-2 rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground min-w-[16rem]',
  },
  children: [
    {
      type: 'text',
      element: 'span',
      content: '⌕',
      props: { className: 'text-muted-foreground' },
    },
    {
      type: 'text',
      element: 'span',
      content: placeholder,
      props: { className: 'text-muted-foreground' },
    },
    {
      type: 'text',
      element: 'span',
      content: '⌘K',
      props: {
        className:
          'ml-auto inline-flex items-center rounded border border-border bg-muted px-1.5 py-0.5 text-xs font-mono text-muted-foreground',
      },
    },
  ],
})

const filterPill = (label: string, active: boolean): ComponentNode => ({
  type: 'text',
  element: 'span',
  content: label,
  props: {
    className: active
      ? 'inline-flex items-center rounded-full bg-primary px-3 py-1 text-xs font-medium text-background'
      : 'inline-flex items-center rounded-full border border-border bg-muted px-3 py-1 text-xs font-medium text-foreground',
  },
})

const searchFilterFormScene = (): ComponentNode => ({
  type: 'container',
  props: {
    'data-testid': 'scene-search-filter-form',
    className:
      'flex flex-col gap-4 rounded-md border border-border bg-background text-foreground p-6 shadow-sm',
  },
  children: [
    {
      type: 'container',
      props: { className: 'flex flex-col gap-1' },
      children: [
        {
          type: 'text',
          element: 'h2',
          content: 'Browse records',
          props: { className: 'text-xl font-semibold text-foreground' },
        },
        {
          type: 'text',
          element: 'p',
          content: 'Find a record by name, status, or assignee.',
          props: { className: 'text-sm text-muted-foreground' },
        },
      ],
    },
    // ── Toolbar row: search + filters + sort
    {
      type: 'container',
      props: { className: 'flex flex-wrap items-center gap-3' },
      children: [
        sceneSearchInputAffordance('Search records…'),
        {
          type: 'container',
          props: { className: 'flex items-center gap-2' },
          children: [
            {
              type: 'text',
              element: 'span',
              content: 'Status:',
              props: { className: 'text-xs text-muted-foreground font-mono' },
            },
            filterPill('All', false),
            filterPill('Active', true),
            filterPill('Archived', false),
          ],
        },
        {
          type: 'container',
          props: { className: 'ml-auto flex items-center gap-2' },
          children: [
            {
              type: 'text',
              element: 'span',
              content: 'Sort:',
              props: { className: 'text-xs text-muted-foreground font-mono' },
            },
            sceneSelectAffordance('Recently updated'),
          ],
        },
      ],
    },
    // ── Active-filter summary row
    {
      type: 'container',
      props: {
        className:
          'flex flex-wrap items-center gap-2 rounded-md border border-dashed border-border bg-muted px-3 py-2 text-xs text-muted-foreground',
      },
      children: [
        {
          type: 'text',
          element: 'span',
          content: '3 filters applied',
          props: { className: 'text-muted-foreground font-mono' },
        },
        filterPill('status = active', true),
        filterPill('owner = Alice Doe', true),
        filterPill('updated ≤ 7d', true),
        {
          type: 'text',
          element: 'span',
          content: 'Clear all',
          props: {
            className: 'ml-auto text-xs text-info-solid underline cursor-pointer',
          },
        },
      ],
    },
  ],
})

// ─── data scene helpers ──────────────────────────────────────────────────────

const dataSceneFrame = (testId: string, title: string, subtitle: string): ComponentNode => ({
  type: 'container',
  props: {
    'data-testid': testId,
    className:
      'flex flex-col gap-4 rounded-md border border-border bg-background text-foreground p-6 shadow-sm',
  },
  children: [
    {
      type: 'container',
      props: { className: 'flex flex-col gap-1' },
      children: [
        {
          type: 'text',
          element: 'h2',
          content: title,
          props: { className: 'text-xl font-semibold text-foreground' },
        },
        {
          type: 'text',
          element: 'p',
          content: subtitle,
          props: { className: 'text-sm text-muted-foreground' },
        },
      ],
    },
  ],
})

const statusPill = (status: string): ComponentNode => {
  const cls =
    status === 'done'
      ? 'inline-flex items-center rounded-full bg-success-solid px-2 py-0.5 text-xs font-medium text-background'
      : status === 'in-progress'
        ? 'inline-flex items-center rounded-full bg-primary px-2 py-0.5 text-xs font-medium text-background'
        : 'inline-flex items-center rounded-full border border-border bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground'
  return {
    type: 'text',
    element: 'span',
    content: status,
    props: { className: cls },
  }
}

const priorityPill = (priority: string): ComponentNode => {
  const cls =
    priority === 'high'
      ? 'inline-flex items-center rounded-full border border-border bg-muted px-2 py-0.5 text-xs font-mono text-destructive'
      : priority === 'medium'
        ? 'inline-flex items-center rounded-full border border-border bg-muted px-2 py-0.5 text-xs font-mono text-warning-solid'
        : 'inline-flex items-center rounded-full border border-border bg-muted px-2 py-0.5 text-xs font-mono text-muted-foreground'
  return {
    type: 'text',
    element: 'span',
    content: priority,
    props: { className: cls },
  }
}

// ─── Scene 5: populated-data-table ───────────────────────────────────────────

const dataTableHeaderCell = (label: string): ComponentNode => ({
  type: 'text',
  element: 'span',
  content: label,
  props: {
    className:
      'px-3 py-2 text-left text-xs font-semibold uppercase tracking-wider text-muted-foreground',
  },
})

const dataTableTextCell = (value: string, mono?: boolean): ComponentNode => ({
  type: 'text',
  element: 'span',
  content: value,
  props: {
    className: mono
      ? 'px-3 py-2 text-xs font-mono text-muted-foreground'
      : 'px-3 py-2 text-sm text-foreground',
  },
})

const dataTableCellWrap = (child: ComponentNode): ComponentNode => ({
  type: 'container',
  props: { className: 'px-3 py-2 flex items-center' },
  children: [child],
})

const dataTableRow = (task: (typeof seedData.tasks)[number], zebra: boolean): ComponentNode => ({
  type: 'container',
  props: {
    className: `grid grid-cols-[5rem_1fr_8rem_6rem_10rem] items-center border-t border-border ${zebra ? 'bg-muted' : 'bg-background'}`,
  },
  children: [
    dataTableTextCell(task.id, true),
    dataTableTextCell(task.title),
    dataTableCellWrap(statusPill(task.status)),
    dataTableCellWrap(priorityPill(task.priority)),
    dataTableTextCell(task.owner),
  ],
})

const populatedDataTableScene = (): ComponentNode => {
  const rows = seedData.tasks.slice(0, 10) // first page (10 of 20)
  return {
    type: 'container',
    props: {
      'data-testid': 'scene-populated-data-table',
      className:
        'flex flex-col gap-4 rounded-md border border-border bg-background text-foreground p-6 shadow-sm',
    },
    children: [
      {
        type: 'container',
        props: { className: 'flex items-center justify-between gap-3' },
        children: [
          {
            type: 'container',
            props: { className: 'flex flex-col gap-1' },
            children: [
              {
                type: 'text',
                element: 'h2',
                content: 'Tasks',
                props: { className: 'text-xl font-semibold text-foreground' },
              },
              {
                type: 'text',
                element: 'p',
                content: 'All tracked work for the current cycle.',
                props: { className: 'text-sm text-muted-foreground' },
              },
            ],
          },
          sceneSubmitButton('+ New task'),
        ],
      },
      {
        type: 'container',
        props: { className: 'flex flex-col rounded-md border border-border overflow-hidden' },
        children: [
          // Header row
          {
            type: 'container',
            props: {
              className: 'grid grid-cols-[5rem_1fr_8rem_6rem_10rem] items-center bg-muted',
            },
            children: [
              dataTableHeaderCell('ID'),
              dataTableHeaderCell('Title'),
              dataTableHeaderCell('Status'),
              dataTableHeaderCell('Priority'),
              dataTableHeaderCell('Owner'),
            ],
          },
          ...rows.map((task, i) => dataTableRow(task, i % 2 === 1)),
        ],
      },
      // Pagination
      {
        type: 'container',
        props: {
          className:
            'flex items-center justify-between text-xs text-muted-foreground pt-2 border-t border-border',
        },
        children: [
          {
            type: 'text',
            element: 'span',
            content: `Showing 1 - ${rows.length} of ${seedData.tasks.length}`,
            props: { className: 'font-mono' },
          },
          {
            type: 'container',
            props: { className: 'flex items-center gap-2' },
            children: [
              sceneSecondaryButton('← Prev'),
              {
                type: 'text',
                element: 'span',
                content: 'Page 1 of 2',
                props: { className: 'font-mono text-muted-foreground' },
              },
              sceneSecondaryButton('Next →'),
            ],
          },
        ],
      },
    ],
  }
}

// ─── Scene 6: calendar-with-events ───────────────────────────────────────────

const calendarDayLabel = (day: string): ComponentNode => ({
  type: 'text',
  element: 'span',
  content: day,
  props: {
    className: 'px-2 py-1 text-center text-xs font-semibold uppercase text-muted-foreground',
  },
})

const calendarEventChip = (event: (typeof seedData.events)[number]): ComponentNode => {
  const kindCls =
    event.kind === 'meeting'
      ? 'bg-primary text-background'
      : event.kind === 'review'
        ? 'bg-info-solid text-background'
        : event.kind === 'planning'
          ? 'bg-warning-solid text-background'
          : event.kind === 'external'
            ? 'bg-success-solid text-background'
            : 'border border-border bg-muted text-foreground'
  return {
    type: 'container',
    props: { className: `rounded px-2 py-1 text-xs ${kindCls}` },
    children: [
      {
        type: 'text',
        element: 'span',
        content: `${event.time} ${event.title}`,
        props: { className: 'block truncate' },
      },
    ],
  }
}

const calendarDayColumn = (
  day: string,
  events: ReadonlyArray<(typeof seedData.events)[number]>
): ComponentNode => ({
  type: 'container',
  props: {
    className:
      'flex flex-col gap-1 border-r border-border last:border-r-0 min-h-[14rem] p-2 bg-background',
  },
  children: [
    {
      type: 'text',
      element: 'span',
      content: day.toUpperCase(),
      props: { className: 'text-xs font-mono text-muted-foreground mb-1' },
    },
    ...events.map(calendarEventChip),
  ],
})

const calendarWithEventsScene = (): ComponentNode => {
  const days = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const
  return {
    type: 'container',
    props: {
      'data-testid': 'scene-calendar-with-events',
      className:
        'flex flex-col gap-4 rounded-md border border-border bg-background text-foreground p-6 shadow-sm',
    },
    children: [
      {
        type: 'container',
        props: { className: 'flex items-center justify-between gap-3' },
        children: [
          {
            type: 'container',
            props: { className: 'flex flex-col gap-1' },
            children: [
              {
                type: 'text',
                element: 'h2',
                content: 'This week',
                props: { className: 'text-xl font-semibold text-foreground' },
              },
              {
                type: 'text',
                element: 'p',
                content: '14 events across 7 days.',
                props: { className: 'text-sm text-muted-foreground' },
              },
            ],
          },
          {
            type: 'container',
            props: { className: 'flex items-center gap-2' },
            children: [
              sceneSecondaryButton('Today'),
              sceneSecondaryButton('← Prev'),
              sceneSecondaryButton('Next →'),
            ],
          },
        ],
      },
      // Header strip
      {
        type: 'container',
        props: {
          className: 'grid grid-cols-7 rounded-t-md border border-b-0 border-border bg-muted',
        },
        children: days.map((d) => calendarDayLabel(d.toUpperCase())),
      },
      // Day columns
      {
        type: 'container',
        props: {
          className: 'grid grid-cols-7 rounded-b-md border border-border overflow-hidden',
        },
        children: days.map((d) =>
          calendarDayColumn(
            d,
            seedData.events.filter((e) => e.day === d)
          )
        ),
      },
    ],
  }
}

// ─── Scene 7: kanban-board ───────────────────────────────────────────────────

const kanbanCard = (task: (typeof seedData.tasks)[number]): ComponentNode => ({
  type: 'card',
  props: {
    className: 'flex flex-col gap-2 rounded-md border border-border bg-background p-3 shadow-sm',
  },
  children: [
    {
      type: 'text',
      element: 'span',
      content: task.id,
      props: { className: 'text-xs font-mono text-muted-foreground' },
    },
    {
      type: 'text',
      element: 'span',
      content: task.title,
      props: { className: 'text-sm font-medium text-foreground' },
    },
    {
      type: 'container',
      props: { className: 'flex items-center justify-between gap-2' },
      children: [
        priorityPill(task.priority),
        {
          type: 'text',
          element: 'span',
          content: task.owner,
          props: { className: 'text-xs text-muted-foreground' },
        },
      ],
    },
  ],
})

const kanbanColumn = (
  title: string,
  status: string,
  cards: ReadonlyArray<(typeof seedData.tasks)[number]>
): ComponentNode => ({
  type: 'container',
  props: {
    className:
      'flex flex-col gap-3 rounded-md border border-border bg-muted p-3 flex-1 min-w-[16rem]',
  },
  children: [
    {
      type: 'container',
      props: { className: 'flex items-center justify-between gap-2' },
      children: [
        {
          type: 'text',
          element: 'h3',
          content: title,
          props: { className: 'text-sm font-semibold text-foreground' },
        },
        {
          type: 'text',
          element: 'span',
          content: String(cards.length),
          props: {
            className:
              'inline-flex items-center rounded-full border border-border bg-background px-2 py-0.5 text-xs font-mono text-muted-foreground',
          },
        },
      ],
    },
    {
      type: 'container',
      props: { className: 'flex flex-col gap-2' },
      children: cards.slice(0, 5).map(kanbanCard),
    },
    statusPill(status),
  ],
})

const kanbanBoardScene = (): ComponentNode => {
  const todo = seedData.tasks.filter((t) => t.status === 'todo')
  const inProgress = seedData.tasks.filter((t) => t.status === 'in-progress')
  const done = seedData.tasks.filter((t) => t.status === 'done')
  return {
    type: 'container',
    props: {
      'data-testid': 'scene-kanban-board',
      className:
        'flex flex-col gap-4 rounded-md border border-border bg-background text-foreground p-6 shadow-sm',
    },
    children: [
      {
        type: 'container',
        props: { className: 'flex items-center justify-between gap-3' },
        children: [
          {
            type: 'container',
            props: { className: 'flex flex-col gap-1' },
            children: [
              {
                type: 'text',
                element: 'h2',
                content: 'Sprint board',
                props: { className: 'text-xl font-semibold text-foreground' },
              },
              {
                type: 'text',
                element: 'p',
                content: 'Drag cards across columns to update status.',
                props: { className: 'text-sm text-muted-foreground' },
              },
            ],
          },
          sceneSubmitButton('+ Card'),
        ],
      },
      {
        type: 'container',
        props: { className: 'flex flex-row gap-3' },
        children: [
          kanbanColumn('To do', 'todo', todo),
          kanbanColumn('In progress', 'in-progress', inProgress),
          kanbanColumn('Done', 'done', done),
        ],
      },
    ],
  }
}

// ─── Scene 8: dashboard ──────────────────────────────────────────────────────

const kpiCard = (kpi: (typeof seedData.kpis)[number]): ComponentNode => {
  const trendCls =
    kpi.trend === 'up'
      ? 'text-success-solid'
      : kpi.trend === 'down'
        ? 'text-destructive'
        : 'text-muted-foreground'
  const trendGlyph = kpi.trend === 'up' ? '▲' : kpi.trend === 'down' ? '▼' : '—'
  return {
    type: 'card',
    props: {
      className:
        'flex flex-col gap-2 rounded-md border border-border bg-background p-4 shadow-sm flex-1 min-w-[12rem]',
    },
    children: [
      {
        type: 'text',
        element: 'span',
        content: kpi.label,
        props: { className: 'text-xs uppercase tracking-wider text-muted-foreground' },
      },
      {
        type: 'text',
        element: 'span',
        content: kpi.value,
        props: { className: 'text-3xl font-bold text-foreground tracking-tight' },
      },
      {
        type: 'container',
        props: { className: 'flex items-center gap-1' },
        children: [
          {
            type: 'text',
            element: 'span',
            content: trendGlyph,
            props: { className: `text-xs ${trendCls}` },
          },
          {
            type: 'text',
            element: 'span',
            content: kpi.delta,
            props: { className: `text-xs font-mono ${trendCls}` },
          },
          {
            type: 'text',
            element: 'span',
            content: 'vs. last period',
            props: { className: 'text-xs text-muted-foreground' },
          },
        ],
      },
    ],
  }
}

const chartBar = (label: string, value: number, max: number): ComponentNode => {
  // Map the bar height to a fixed Tailwind utility (12-step ladder). Using
  // utility classes rather than `style` keeps the scene compliant with DEC-025
  // ("no per-instance style props") and snapshot-deterministic.
  const ratio = value / max
  const heightClass =
    ratio >= 0.95
      ? 'h-32'
      : ratio >= 0.85
        ? 'h-28'
        : ratio >= 0.75
          ? 'h-24'
          : ratio >= 0.65
            ? 'h-20'
            : ratio >= 0.55
              ? 'h-16'
              : ratio >= 0.45
                ? 'h-12'
                : ratio >= 0.35
                  ? 'h-10'
                  : ratio >= 0.25
                    ? 'h-8'
                    : 'h-6'
  return {
    type: 'container',
    props: { className: 'flex flex-col items-center gap-1 flex-1 min-w-0' },
    children: [
      {
        type: 'container',
        props: { className: 'flex flex-col justify-end h-32 w-full' },
        children: [
          {
            type: 'container',
            props: {
              className: `w-full rounded-t bg-primary ${heightClass}`,
            },
          },
        ],
      },
      {
        type: 'text',
        element: 'span',
        content: label,
        props: { className: 'text-xs font-mono text-muted-foreground' },
      },
    ],
  }
}

const recentActivityRow = (task: (typeof seedData.tasks)[number]): ComponentNode => ({
  type: 'container',
  props: {
    className:
      'flex items-center justify-between gap-3 py-2 border-t border-border first:border-t-0',
  },
  children: [
    {
      type: 'container',
      props: { className: 'flex flex-col gap-0.5' },
      children: [
        {
          type: 'text',
          element: 'span',
          content: task.title,
          props: { className: 'text-sm text-foreground' },
        },
        {
          type: 'text',
          element: 'span',
          content: `${task.owner} • ${task.id}`,
          props: { className: 'text-xs font-mono text-muted-foreground' },
        },
      ],
    },
    statusPill(task.status),
  ],
})

const dashboardScene = (): ComponentNode => {
  const maxRevenue = Math.max(...seedData.metrics.map((m) => m.revenue))
  const recent = seedData.tasks.slice(10, 15)
  return {
    type: 'container',
    props: {
      'data-testid': 'scene-dashboard',
      className:
        'flex flex-col gap-6 rounded-md border border-border bg-background text-foreground p-6 shadow-sm',
    },
    children: [
      {
        type: 'container',
        props: { className: 'flex items-center justify-between gap-3' },
        children: [
          {
            type: 'container',
            props: { className: 'flex flex-col gap-1' },
            children: [
              {
                type: 'text',
                element: 'h2',
                content: 'Overview',
                props: { className: 'text-xl font-semibold text-foreground' },
              },
              {
                type: 'text',
                element: 'p',
                content: 'Key metrics for the last 30 days.',
                props: { className: 'text-sm text-muted-foreground' },
              },
            ],
          },
          sceneSelectAffordance('Last 30 days'),
        ],
      },
      // KPI row
      {
        type: 'container',
        props: { className: 'flex flex-wrap gap-3' },
        children: seedData.kpis.map(kpiCard),
      },
      // Chart card
      {
        type: 'card',
        props: {
          className:
            'flex flex-col gap-4 rounded-md border border-border bg-background p-4 shadow-sm',
        },
        children: [
          {
            type: 'container',
            props: { className: 'flex items-center justify-between gap-2' },
            children: [
              {
                type: 'text',
                element: 'h3',
                content: 'Revenue trend',
                props: { className: 'text-sm font-semibold text-foreground' },
              },
              {
                type: 'text',
                element: 'span',
                content: '12 months • kUSD',
                props: { className: 'text-xs font-mono text-muted-foreground' },
              },
            ],
          },
          {
            type: 'container',
            props: { className: 'flex items-end gap-2' },
            children: seedData.metrics.map((m) => chartBar(m.month, m.revenue, maxRevenue)),
          },
        ],
      },
      // Recent activity
      {
        type: 'card',
        props: {
          className:
            'flex flex-col gap-2 rounded-md border border-border bg-background p-4 shadow-sm',
        },
        children: [
          {
            type: 'text',
            element: 'h3',
            content: 'Recent activity',
            props: { className: 'text-sm font-semibold text-foreground mb-1' },
          },
          ...recent.map(recentActivityRow),
        ],
      },
    ],
  }
}

// ─── Scene 9: gallery-grid ───────────────────────────────────────────────────

const galleryTile = (product: (typeof seedData.products)[number]): ComponentNode => ({
  type: 'card',
  props: {
    className:
      'flex flex-col gap-2 rounded-md border border-border bg-background overflow-hidden shadow-sm',
  },
  children: [
    // Image placeholder — flat theme-aware tinted block (no inline style per
    // DEC-025; we use the `tone` field on the seed product to pick a
    // theme-aware utility). Acts as a stand-in for product photography while
    // keeping the snapshot deterministic.
    {
      type: 'container',
      props: {
        className: `flex h-28 w-full items-center justify-center ${product.tone}`,
      },
      children: [
        {
          type: 'text',
          element: 'span',
          content: product.id.toUpperCase(),
          props: { className: 'text-xs font-mono text-background opacity-80' },
        },
      ],
    },
    {
      type: 'container',
      props: { className: 'flex flex-col gap-1 p-3' },
      children: [
        {
          type: 'text',
          element: 'span',
          content: product.title,
          props: { className: 'text-sm font-medium text-foreground truncate' },
        },
        {
          type: 'container',
          props: { className: 'flex items-center justify-between gap-2' },
          children: [
            {
              type: 'text',
              element: 'span',
              content: product.price,
              props: { className: 'text-sm font-mono text-foreground' },
            },
            {
              type: 'text',
              element: 'span',
              content: product.id,
              props: { className: 'text-xs font-mono text-muted-foreground' },
            },
          ],
        },
      ],
    },
  ],
})

const galleryGridScene = (): ComponentNode => ({
  type: 'container',
  props: {
    'data-testid': 'scene-gallery-grid',
    className:
      'flex flex-col gap-4 rounded-md border border-border bg-background text-foreground p-6 shadow-sm',
  },
  children: [
    {
      type: 'container',
      props: { className: 'flex items-center justify-between gap-3' },
      children: [
        {
          type: 'container',
          props: { className: 'flex flex-col gap-1' },
          children: [
            {
              type: 'text',
              element: 'h2',
              content: 'Catalog',
              props: { className: 'text-xl font-semibold text-foreground' },
            },
            {
              type: 'text',
              element: 'p',
              content: '12 items in this collection.',
              props: { className: 'text-sm text-muted-foreground' },
            },
          ],
        },
        sceneSelectAffordance('Sort: featured'),
      ],
    },
    {
      type: 'container',
      props: { className: 'grid grid-cols-4 gap-4' },
      children: seedData.products.map(galleryTile),
    },
  ],
})

// ─── Scene 10: timeline-with-events ──────────────────────────────────────────

const timelineKindGlyph = (kind: string): string => {
  if (kind === 'meeting') return '◉'
  if (kind === 'review') return '◆'
  if (kind === 'planning') return '★'
  if (kind === 'external') return '◎'
  return '○'
}

const timelineEntry = (event: (typeof seedData.events)[number]): ComponentNode => ({
  type: 'container',
  props: {
    className: 'flex items-start gap-4 py-3 border-t border-border first:border-t-0',
  },
  children: [
    {
      type: 'container',
      props: { className: 'flex flex-col items-center w-16 shrink-0' },
      children: [
        {
          type: 'text',
          element: 'span',
          content: event.day.toUpperCase(),
          props: { className: 'text-xs font-mono text-muted-foreground' },
        },
        {
          type: 'text',
          element: 'span',
          content: event.time,
          props: { className: 'text-sm font-semibold text-foreground' },
        },
      ],
    },
    {
      type: 'container',
      props: {
        className:
          'flex h-8 w-8 items-center justify-center rounded-full border border-border bg-muted text-primary',
      },
      children: [
        {
          type: 'text',
          element: 'span',
          content: timelineKindGlyph(event.kind),
          props: { className: 'text-sm' },
        },
      ],
    },
    {
      type: 'container',
      props: { className: 'flex flex-col gap-0.5 flex-1' },
      children: [
        {
          type: 'text',
          element: 'span',
          content: event.title,
          props: { className: 'text-sm font-medium text-foreground' },
        },
        {
          type: 'text',
          element: 'span',
          content: `${event.kind} • ${event.duration} min`,
          props: { className: 'text-xs font-mono text-muted-foreground' },
        },
      ],
    },
  ],
})

const timelineWithEventsScene = (): ComponentNode => {
  // Use a stable subset of 8 events covering Mon-Fri
  const subset = seedData.events
    .filter((e) => ['mon', 'tue', 'wed', 'thu', 'fri'].includes(e.day))
    .slice(0, 8)
  return {
    type: 'container',
    props: {
      'data-testid': 'scene-timeline-with-events',
      className:
        'flex flex-col gap-4 rounded-md border border-border bg-background text-foreground p-6 shadow-sm',
    },
    children: [
      {
        type: 'container',
        props: { className: 'flex items-center justify-between gap-3' },
        children: [
          {
            type: 'container',
            props: { className: 'flex flex-col gap-1' },
            children: [
              {
                type: 'text',
                element: 'h2',
                content: 'Activity timeline',
                props: { className: 'text-xl font-semibold text-foreground' },
              },
              {
                type: 'text',
                element: 'p',
                content: '8 entries this week.',
                props: { className: 'text-sm text-muted-foreground' },
              },
            ],
          },
          sceneSecondaryButton('Filter'),
        ],
      },
      {
        type: 'container',
        props: { className: 'flex flex-col' },
        children: subset.map(timelineEntry),
      },
    ],
  }
}

// (dataSceneFrame is intentionally available for future variants — kept above.)
void dataSceneFrame

// ─── navigation scene helpers ────────────────────────────────────────────────

/**
 * Icon glyph for a nav item. Returns a single-character text span styled as a
 * monospace label so every nav surface (sidebar / header / tabs) renders the
 * same glyph against the same v1 token palette. No new schema primitive — the
 * glyph is a regular `text` node (DEC-025).
 */
const navIconGlyph = (icon: string): ComponentNode => {
  const glyph =
    icon === 'home'
      ? '⌂'
      : icon === 'check'
        ? '✓'
        : icon === 'calendar'
          ? '◰'
          : icon === 'chart'
            ? '⌁'
            : icon === 'gear'
              ? '⚙'
              : '•'
  return {
    type: 'text',
    element: 'span',
    content: glyph,
    props: { className: 'inline-flex h-5 w-5 items-center justify-center text-base font-mono' },
  }
}

/**
 * Vertical sidebar entry — icon + label, with active state painted via the
 * primary role token. Active state is owned by the calling scene so the same
 * nav-items dataset can drive both a sidebar and a tab bar.
 */
const sidebarItem = (item: SeedNavItem, active: boolean): ComponentNode => ({
  type: 'container',
  props: {
    className: active
      ? 'flex items-center gap-3 rounded-md bg-primary px-3 py-2 text-sm font-medium text-background'
      : 'flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium text-muted-foreground hover:text-foreground',
  },
  children: [
    navIconGlyph(item.icon),
    {
      type: 'text',
      element: 'span',
      content: item.label,
      props: { className: 'flex-1' },
    },
  ],
})

/**
 * Horizontal header link — used by `header-with-search`. No leading glyph
 * (header bars are denser than sidebars); active state uses an underline + a
 * border-bottom accent painted with the primary role token.
 */
const headerLink = (item: SeedNavItem, active: boolean): ComponentNode => ({
  type: 'text',
  element: 'span',
  content: item.label,
  props: {
    className: active
      ? 'inline-flex items-center border-b-2 border-primary px-3 py-2 text-sm font-medium text-foreground'
      : 'inline-flex items-center border-b-2 border-transparent px-3 py-2 text-sm font-medium text-muted-foreground',
  },
})

/**
 * Breadcrumb segment — clickable label OR current crumb (no link styling).
 * Composed with a small chevron separator between segments by the parent
 * scene.
 */
const breadcrumbCrumb = (label: string, current: boolean): ComponentNode => ({
  type: 'text',
  element: 'span',
  content: label,
  props: {
    className: current
      ? 'text-sm font-medium text-foreground'
      : 'text-sm text-muted-foreground hover:text-foreground',
  },
})

const breadcrumbSeparator = (): ComponentNode => ({
  type: 'text',
  element: 'span',
  content: '›',
  props: { className: 'text-sm text-muted-foreground font-mono' },
})

/**
 * Tab item — used by `tab-navigation`. Optional `badge` is rendered as a
 * small pill (numeric counter) to the right of the label. Active tab carries
 * the underline + foreground color.
 */
const tabItem = (
  label: string,
  active: boolean,
  badge?: { value: string; tone: 'primary' | 'info' | 'warning' }
): ComponentNode => ({
  type: 'container',
  props: {
    className: active
      ? 'inline-flex items-center gap-2 border-b-2 border-primary px-4 py-2 text-sm font-medium text-foreground'
      : 'inline-flex items-center gap-2 border-b-2 border-transparent px-4 py-2 text-sm font-medium text-muted-foreground',
  },
  children: [
    {
      type: 'text',
      element: 'span',
      content: label,
    },
    ...(badge
      ? [
          {
            type: 'text',
            element: 'span',
            content: badge.value,
            props: {
              className:
                badge.tone === 'primary'
                  ? 'inline-flex items-center rounded-full bg-primary px-2 py-0.5 text-xs font-mono text-background'
                  : badge.tone === 'info'
                    ? 'inline-flex items-center rounded-full bg-info-solid px-2 py-0.5 text-xs font-mono text-background'
                    : 'inline-flex items-center rounded-full bg-warning-solid px-2 py-0.5 text-xs font-mono text-background',
            },
          } as ComponentNode,
        ]
      : []),
  ],
})

// ─── Scene 1: sidebar-app ────────────────────────────────────────────────────

/**
 * Sidebar-app scene — vertical nav rail. Composes branding (Sovrium wordmark
 * + workspace name), the nav-items list (with one active item), and a user
 * footer (avatar circle + name + email). Frames the scene in a width-fixed
 * column so the snapshot is deterministic regardless of viewport.
 */
const sidebarAppScene = (): ComponentNode => {
  const sampleUser = seedData.users[0]
  return {
    type: 'container',
    props: {
      'data-testid': 'scene-sidebar-app',
      className:
        'flex w-64 flex-col gap-6 rounded-md border border-border bg-background text-foreground p-4 shadow-sm',
    },
    children: [
      // ── Branding
      {
        type: 'container',
        props: { className: 'flex items-center gap-3 px-1' },
        children: [
          {
            type: 'text',
            element: 'span',
            content: 'S',
            props: {
              className:
                'inline-flex h-8 w-8 items-center justify-center rounded-md bg-primary text-base font-bold text-background',
            },
          },
          {
            type: 'container',
            props: { className: 'flex flex-col' },
            children: [
              {
                type: 'text',
                element: 'span',
                content: 'Sovrium',
                props: { className: 'text-sm font-semibold text-foreground' },
              },
              {
                type: 'text',
                element: 'span',
                content: 'Acme workspace',
                props: { className: 'text-xs text-muted-foreground font-mono' },
              },
            ],
          },
        ],
      },
      // ── Nav items
      {
        type: 'container',
        props: { className: 'flex flex-col gap-1' },
        children: seedData.navItems.map((item, i) => sidebarItem(item, i === 0)),
      },
      // ── Spacer divider before user footer
      {
        type: 'separator',
        props: { className: 'mt-auto border-border' },
      },
      // ── User footer
      {
        type: 'container',
        props: { className: 'flex items-center gap-3 px-1' },
        children: [
          {
            type: 'text',
            element: 'span',
            content: 'A',
            props: {
              className:
                'inline-flex h-8 w-8 items-center justify-center rounded-full bg-muted text-sm font-semibold text-foreground',
            },
          },
          {
            type: 'container',
            props: { className: 'flex flex-col' },
            children: [
              {
                type: 'text',
                element: 'span',
                content: sampleUser.name,
                props: { className: 'text-sm font-medium text-foreground' },
              },
              {
                type: 'text',
                element: 'span',
                content: sampleUser.email,
                props: { className: 'text-xs text-muted-foreground font-mono' },
              },
            ],
          },
        ],
      },
    ],
  }
}

// ─── Scene 2: header-with-search ─────────────────────────────────────────────

/**
 * Header-with-search scene — top app-bar layout. Composes a logo cluster, a
 * horizontal nav (first nav item active), a centered search input, and a
 * trailing user-actions cluster (notification + avatar). One row, theme-aware
 * background, theme-aware divider beneath.
 */
const headerWithSearchScene = (): ComponentNode => {
  const sampleUser = seedData.users[0]
  return {
    type: 'container',
    props: {
      'data-testid': 'scene-header-with-search',
      className:
        'flex flex-col rounded-md border border-border bg-background text-foreground shadow-sm overflow-hidden',
    },
    children: [
      {
        type: 'container',
        props: { className: 'flex items-center gap-4 px-6 py-3 bg-background' },
        children: [
          // ── Branding
          {
            type: 'container',
            props: { className: 'flex items-center gap-2' },
            children: [
              {
                type: 'text',
                element: 'span',
                content: 'S',
                props: {
                  className:
                    'inline-flex h-7 w-7 items-center justify-center rounded-md bg-primary text-sm font-bold text-background',
                },
              },
              {
                type: 'text',
                element: 'span',
                content: 'Sovrium',
                props: { className: 'text-sm font-semibold text-foreground' },
              },
            ],
          },
          // ── Horizontal nav
          {
            type: 'container',
            props: { className: 'flex items-center gap-1' },
            children: seedData.navItems.map((item, i) => headerLink(item, i === 0)),
          },
          // ── Search input (pushed to center/right by ml-auto on the trailing cluster)
          {
            type: 'container',
            props: { className: 'ml-auto flex items-center gap-3' },
            children: [
              sceneSearchInputAffordance('Search workspace…'),
              {
                type: 'text',
                element: 'span',
                content: '🔔',
                props: {
                  className:
                    'inline-flex h-8 w-8 items-center justify-center rounded-md border border-border bg-muted text-sm text-muted-foreground',
                },
              },
              {
                type: 'text',
                element: 'span',
                content: sampleUser.name.slice(0, 1).toUpperCase(),
                props: {
                  className:
                    'inline-flex h-8 w-8 items-center justify-center rounded-full bg-primary text-sm font-semibold text-background',
                },
              },
            ],
          },
        ],
      },
      {
        type: 'separator',
        props: { className: 'border-border' },
      },
    ],
  }
}

// ─── Scene 3: breadcrumb-deep ────────────────────────────────────────────────

/**
 * Breadcrumb-deep scene — 5-level breadcrumb trail (Home › Workspace › Tables
 * › Tasks › Task #t01). Renders chevron separators between crumbs; the final
 * crumb carries the foreground role token to indicate "current location".
 * The trail is framed in a `nav` semantic container so accessibility tools
 * pick it up.
 */
const breadcrumbDeepScene = (): ComponentNode => ({
  type: 'container',
  element: 'nav',
  props: {
    'data-testid': 'scene-breadcrumb-deep',
    'aria-label': 'Breadcrumb',
    className:
      'flex flex-wrap items-center gap-2 rounded-md border border-border bg-background text-foreground px-6 py-3 shadow-sm',
  },
  children: [
    breadcrumbCrumb('Home', false),
    breadcrumbSeparator(),
    breadcrumbCrumb('Acme workspace', false),
    breadcrumbSeparator(),
    breadcrumbCrumb('Tables', false),
    breadcrumbSeparator(),
    breadcrumbCrumb('Tasks', false),
    breadcrumbSeparator(),
    breadcrumbCrumb('Task #t01 — Draft launch announcement', true),
  ],
})

// ─── Scene 4: tab-navigation ─────────────────────────────────────────────────

/**
 * Tab-navigation scene — five tabs with mixed badges (counters in primary /
 * info / warning tones) and the first tab active. Demonstrates the
 * underline-active pattern plus badge-tone composition against v1 role
 * tokens.
 */
const tabNavigationScene = (): ComponentNode => ({
  type: 'container',
  props: {
    'data-testid': 'scene-tab-navigation',
    className:
      'flex flex-col rounded-md border border-border bg-background text-foreground shadow-sm overflow-hidden',
  },
  children: [
    {
      type: 'container',
      props: { className: 'flex items-center gap-1 border-b border-border px-2' },
      children: [
        tabItem('Overview', true),
        tabItem('Tasks', false, { value: '12', tone: 'primary' }),
        tabItem('Activity', false, { value: '3', tone: 'info' }),
        tabItem('Issues', false, { value: '5', tone: 'warning' }),
        tabItem('Settings', false),
      ],
    },
    // ── Tab panel placeholder content (so the bottom edge has weight in the snapshot)
    {
      type: 'container',
      props: { className: 'px-6 py-6 flex flex-col gap-2' },
      children: [
        {
          type: 'text',
          element: 'h3',
          content: 'Overview',
          props: { className: 'text-base font-semibold text-foreground' },
        },
        {
          type: 'text',
          element: 'p',
          content: 'Currently-active tab panel content. Switch tabs to see other surfaces.',
          props: { className: 'text-sm text-muted-foreground' },
        },
      ],
    },
  ],
})

// ─── Scene 1: auth-layout ────────────────────────────────────────────────────

/**
 * Auth-layout scene — centered login card. Composes the Sovrium wordmark, a
 * welcome heading, two form fields (email + password) reusing the existing
 * scene-form affordances, a primary submit button, and a "Forgot password?"
 * link. The whole card is centered against a tinted `bg-muted`
 * page surface so the snapshot exercises every shell role token (background +
 * background-subtle + foreground + foreground-muted + primary).
 */
const authLayoutScene = (): ComponentNode => {
  const sampleUser = seedData.users[0]
  return {
    type: 'container',
    props: {
      'data-testid': 'scene-auth-layout',
      className:
        'flex items-center justify-center rounded-md border border-border bg-muted px-6 py-12 shadow-sm',
    },
    children: [
      {
        type: 'container',
        props: {
          className:
            'flex w-full max-w-sm flex-col gap-6 rounded-md border border-border bg-background p-8 text-foreground shadow-sm',
        },
        children: [
          // ── Branding cluster
          {
            type: 'container',
            props: { className: 'flex flex-col items-center gap-2' },
            children: [
              {
                type: 'text',
                element: 'span',
                content: 'S',
                props: {
                  className:
                    'inline-flex h-10 w-10 items-center justify-center rounded-md bg-primary text-lg font-bold text-background',
                },
              },
              {
                type: 'text',
                element: 'h1',
                content: 'Welcome back',
                props: { className: 'text-xl font-semibold text-foreground' },
              },
              {
                type: 'text',
                element: 'p',
                content: 'Sign in to your Sovrium workspace.',
                props: { className: 'text-sm text-muted-foreground' },
              },
            ],
          },
          // ── Form fields
          {
            type: 'container',
            props: { className: 'flex flex-col gap-4' },
            children: [
              sceneFormField({
                label: 'Email',
                required: true,
                affordance: sceneTextInputAffordance(sampleUser.email),
              }),
              sceneFormField({
                label: 'Password',
                required: true,
                affordance: sceneTextInputAffordance('••••••••••••'),
              }),
            ],
          },
          // ── Submit button (full width)
          {
            type: 'text',
            element: 'span',
            content: 'Sign in',
            props: {
              className:
                'inline-flex w-full items-center justify-center rounded-md border border-border bg-primary px-4 py-2 text-sm font-medium text-background shadow-sm',
            },
          },
          // ── Forgot-password link
          {
            type: 'container',
            props: { className: 'flex items-center justify-center' },
            children: [
              {
                type: 'text',
                element: 'span',
                content: 'Forgot password?',
                props: {
                  className: 'text-xs text-info-solid underline font-mono cursor-pointer',
                },
              },
            ],
          },
        ],
      },
    ],
  }
}

// ─── Scene 2: empty ──────────────────────────────────────────────────────────

/**
 * Empty-state scene — neutral "nothing to show" surface. Composes a centered
 * icon placeholder (glyph painted with the `bg-muted` ring), a
 * heading, body text, and a primary CTA button. Frames the scene with a
 * dashed border to evoke the conventional empty-state affordance without a
 * new schema primitive.
 */
const emptyScene = (): ComponentNode => ({
  type: 'container',
  props: {
    'data-testid': 'scene-empty',
    className:
      'flex flex-col items-center justify-center gap-4 rounded-md border border-dashed border-border bg-background px-6 py-12 text-center text-foreground shadow-sm',
  },
  children: [
    // ── Icon placeholder
    {
      type: 'container',
      props: {
        className:
          'inline-flex h-14 w-14 items-center justify-center rounded-full bg-muted text-2xl text-muted-foreground',
      },
      children: [
        {
          type: 'text',
          element: 'span',
          content: '∅',
          props: { className: 'font-mono' },
        },
      ],
    },
    // ── Heading
    {
      type: 'text',
      element: 'h2',
      content: 'No tasks yet',
      props: { className: 'text-lg font-semibold text-foreground' },
    },
    // ── Body
    {
      type: 'text',
      element: 'p',
      content:
        'Tasks you create or are assigned will appear here. Get started by adding your first one.',
      props: { className: 'text-sm text-muted-foreground max-w-sm' },
    },
    // ── CTA button
    {
      type: 'text',
      element: 'span',
      content: '+ Create task',
      props: {
        className:
          'inline-flex items-center justify-center rounded-md border border-border bg-primary px-4 py-2 text-sm font-medium text-background shadow-sm',
      },
    },
  ],
})

// ─── Scene 3: error-page ─────────────────────────────────────────────────────

/**
 * Error-page scene — 404 / generic error layout. Composes a large semantic
 * status code, a heading, body text explaining the situation, and a pair of
 * action buttons ("Go home" primary + "Contact support" secondary). The
 * status code is painted with the `text-destructive` role token so the
 * snapshot locks the v1 error ramp output in both modes.
 */
const errorPageScene = (): ComponentNode => ({
  type: 'container',
  props: {
    'data-testid': 'scene-error-page',
    className:
      'flex flex-col items-center justify-center gap-4 rounded-md border border-border bg-background px-6 py-12 text-center text-foreground shadow-sm',
  },
  children: [
    // ── Status code
    {
      type: 'text',
      element: 'span',
      content: '404',
      props: {
        className: 'text-6xl font-bold tracking-tight text-destructive font-mono',
      },
    },
    // ── Heading
    {
      type: 'text',
      element: 'h1',
      content: 'Page not found',
      props: { className: 'text-2xl font-semibold text-foreground' },
    },
    // ── Body
    {
      type: 'text',
      element: 'p',
      content:
        'The page you are looking for does not exist or has been moved. Check the URL or head back to the dashboard.',
      props: { className: 'text-sm text-muted-foreground max-w-md' },
    },
    // ── Action buttons (primary + secondary)
    {
      type: 'container',
      props: { className: 'flex items-center justify-center gap-3 pt-2' },
      children: [sceneSubmitButton('Go home'), sceneSecondaryButton('Contact support')],
    },
  ],
})

// ─── Scene 4: app-shell ──────────────────────────────────────────────────────

/**
 * App-shell scene — the master composition that brings together navigation,
 * header, and main content surfaces in a single layout. Composes:
 *
 *   - A vertical sidebar (reusing `sidebarItem`) on the left
 *   - A top header bar (logo + page title + user avatar) above the content
 *   - A main content region with a section heading and a populated KPI grid
 *     (reusing the `kpis` dataset)
 *
 * This is the "kitchen sink" scene: it exercises every chrome role
 * (background-subtle outer / background inner / foreground / foreground-muted
 * / primary / divider) and demonstrates that the catalog primitives compose
 * into a complete app shell without any new schema concepts. The fixed
 * width-768 outer frame keeps the snapshot deterministic.
 */
const appShellScene = (): ComponentNode => {
  const sampleUser = seedData.users[0]
  return {
    type: 'container',
    props: {
      'data-testid': 'scene-app-shell',
      className:
        'flex w-[768px] overflow-hidden rounded-md border border-border bg-muted text-foreground shadow-sm',
    },
    children: [
      // ── Sidebar (left rail)
      {
        type: 'container',
        props: {
          className: 'flex w-56 flex-col gap-4 border-r border-border bg-background p-4',
        },
        children: [
          // Branding
          {
            type: 'container',
            props: { className: 'flex items-center gap-2 px-1' },
            children: [
              {
                type: 'text',
                element: 'span',
                content: 'S',
                props: {
                  className:
                    'inline-flex h-7 w-7 items-center justify-center rounded-md bg-primary text-sm font-bold text-background',
                },
              },
              {
                type: 'text',
                element: 'span',
                content: 'Sovrium',
                props: { className: 'text-sm font-semibold text-foreground' },
              },
            ],
          },
          // Nav items
          {
            type: 'container',
            props: { className: 'flex flex-col gap-1' },
            children: seedData.navItems.map((item, i) => sidebarItem(item, i === 0)),
          },
        ],
      },
      // ── Main column (header + content)
      {
        type: 'container',
        props: { className: 'flex flex-1 flex-col' },
        children: [
          // Header bar
          {
            type: 'container',
            props: {
              className: 'flex items-center gap-3 border-b border-border bg-background px-6 py-3',
            },
            children: [
              {
                type: 'text',
                element: 'h1',
                content: 'Dashboard',
                props: { className: 'text-base font-semibold text-foreground' },
              },
              {
                type: 'container',
                props: { className: 'ml-auto flex items-center gap-3' },
                children: [
                  {
                    type: 'text',
                    element: 'span',
                    content: '🔔',
                    props: {
                      className:
                        'inline-flex h-7 w-7 items-center justify-center rounded-md border border-border bg-muted text-xs text-muted-foreground',
                    },
                  },
                  {
                    type: 'text',
                    element: 'span',
                    content: sampleUser.name.slice(0, 1).toUpperCase(),
                    props: {
                      className:
                        'inline-flex h-7 w-7 items-center justify-center rounded-full bg-primary text-xs font-semibold text-background',
                    },
                  },
                ],
              },
            ],
          },
          // Main content body
          {
            type: 'container',
            props: { className: 'flex flex-col gap-4 bg-muted p-6' },
            children: [
              {
                type: 'text',
                element: 'h2',
                content: 'Overview',
                props: { className: 'text-lg font-semibold text-foreground' },
              },
              // KPI grid (2x2) reusing the kpis dataset
              {
                type: 'container',
                props: { className: 'grid grid-cols-2 gap-3' },
                children: seedData.kpis.map((kpi) => ({
                  type: 'container',
                  props: {
                    className:
                      'flex flex-col gap-1 rounded-md border border-border bg-background p-4 shadow-sm',
                  },
                  children: [
                    {
                      type: 'text',
                      element: 'span',
                      content: kpi.label,
                      props: { className: 'text-xs text-muted-foreground font-mono' },
                    },
                    {
                      type: 'text',
                      element: 'span',
                      content: kpi.value,
                      props: { className: 'text-xl font-semibold text-foreground' },
                    },
                    {
                      type: 'text',
                      element: 'span',
                      content: kpi.delta,
                      props: {
                        className:
                          kpi.trend === 'up'
                            ? 'text-xs font-mono text-success-solid'
                            : kpi.trend === 'down'
                              ? 'text-xs font-mono text-destructive'
                              : 'text-xs font-mono text-muted-foreground',
                      },
                    },
                  ],
                })),
              },
            ],
          },
        ],
      },
    ],
  }
}

// ─── Scene page builder ──────────────────────────────────────────────────────

interface ScenePageConfig {
  readonly category: 'forms' | 'data' | 'navigation' | 'layouts'
  readonly sceneName: string
  readonly title: string
  readonly tagline: string
  readonly scene: ComponentNode
}

/**
 * Build a scene catalog page. Wraps a composed scene in a `main` container with
 * the canonical `data-testid="scenes-page"` and the theme-aware page chrome.
 *
 * Scene pages render at `/scenes/{category}/{name}` and present a single
 * scene's composed surface against shared seed data. The visual contract is
 * the rendered scene itself — any v1-token drift surfaces as a PNG diff.
 */
const buildScenePage = (config: ScenePageConfig) => ({
  name: `scenes-${config.category}-${config.sceneName}`,
  path: `/scenes/${config.category}/${config.sceneName}`,
  meta: {
    lang: 'en-US',
    title: `Design System — Scene · ${config.sceneName}`,
    description: `Reference rendering of the \`${config.sceneName}\` composed scene against seed data. Locks canonical v1 styling — no theme override.`,
  },
  components: [
    {
      type: 'container',
      element: 'main',
      props: {
        'data-testid': 'scenes-page',
        className: 'min-h-screen bg-background text-foreground font-sans p-8 max-w-3xl mx-auto',
      },
      children: [
        {
          type: 'text',
          element: 'h1',
          content: `Scene · ${config.title}`,
          props: {
            className: 'text-3xl font-bold text-foreground tracking-tight mb-2',
          },
        },
        {
          type: 'text',
          element: 'p',
          content: `${config.category} category — ${config.tagline}`,
          props: { className: 'text-sm text-muted-foreground mb-6 font-mono' },
        },
        config.scene,
      ],
    },
  ],
})

// ─── forms scenes ────────────────────────────────────────────────────────────

const contactFormPage = buildScenePage({
  category: 'forms',
  sceneName: 'contact-form',
  title: 'contact-form',
  tagline: 'multi-field form with labels, helpers, and submit/cancel actions.',
  scene: contactFormScene(),
})

const settingsFormPage = buildScenePage({
  category: 'forms',
  sceneName: 'settings-form',
  title: 'settings-form',
  tagline: 'grouped form with profile, preferences, and notifications sections.',
  scene: settingsFormScene(),
})

const multiStepFormPage = buildScenePage({
  category: 'forms',
  sceneName: 'multi-step-form',
  title: 'multi-step-form',
  tagline: 'stepper + form composition (3 steps, step 2 active).',
  scene: multiStepFormScene(),
})

const searchFilterFormPage = buildScenePage({
  category: 'forms',
  sceneName: 'search-filter-form',
  title: 'search-filter-form',
  tagline: 'toolbar layout — search input + status filters + sort selector.',
  scene: searchFilterFormScene(),
})

// ─── data scenes ─────────────────────────────────────────────────────────────

const populatedDataTablePage = buildScenePage({
  category: 'data',
  sceneName: 'populated-data-table',
  title: 'populated-data-table',
  tagline: 'table with 10 rows + pagination indicator (20 total tasks).',
  scene: populatedDataTableScene(),
})

const calendarWithEventsPage = buildScenePage({
  category: 'data',
  sceneName: 'calendar-with-events',
  title: 'calendar-with-events',
  tagline: 'week view with 14 events distributed across 7 day columns.',
  scene: calendarWithEventsScene(),
})

const kanbanBoardPage = buildScenePage({
  category: 'data',
  sceneName: 'kanban-board',
  title: 'kanban-board',
  tagline: '3 columns (To do · In progress · Done) with 5 cards each.',
  scene: kanbanBoardScene(),
})

const dashboardPage = buildScenePage({
  category: 'data',
  sceneName: 'dashboard',
  title: 'dashboard',
  tagline: 'KPI cards + 12-month chart + recent activity feed.',
  scene: dashboardScene(),
})

const galleryGridPage = buildScenePage({
  category: 'data',
  sceneName: 'gallery-grid',
  title: 'gallery-grid',
  tagline: 'product gallery — 12 tiles in a 4-column grid.',
  scene: galleryGridScene(),
})

const timelineWithEventsPage = buildScenePage({
  category: 'data',
  sceneName: 'timeline-with-events',
  title: 'timeline-with-events',
  tagline: 'vertical timeline with 8 entries (day + time + kind + duration).',
  scene: timelineWithEventsScene(),
})

// ─── navigation scenes ───────────────────────────────────────────────────────

const sidebarAppPage = buildScenePage({
  category: 'navigation',
  sceneName: 'sidebar-app',
  title: 'sidebar-app',
  tagline: 'vertical sidebar — branding + 5 nav items (Dashboard active) + user footer.',
  scene: sidebarAppScene(),
})

const headerWithSearchPage = buildScenePage({
  category: 'navigation',
  sceneName: 'header-with-search',
  title: 'header-with-search',
  tagline: 'top app-bar — logo + horizontal nav + search input + user actions.',
  scene: headerWithSearchScene(),
})

const breadcrumbDeepPage = buildScenePage({
  category: 'navigation',
  sceneName: 'breadcrumb-deep',
  title: 'breadcrumb-deep',
  tagline: '5-level breadcrumb trail with chevron separators.',
  scene: breadcrumbDeepScene(),
})

const tabNavigationPage = buildScenePage({
  category: 'navigation',
  sceneName: 'tab-navigation',
  title: 'tab-navigation',
  tagline: '5 tabs with mixed badges (Overview active, counter pills on 3 tabs).',
  scene: tabNavigationScene(),
})

// ─── layouts scenes ──────────────────────────────────────────────────────────

const authLayoutPage = buildScenePage({
  category: 'layouts',
  sceneName: 'auth-layout',
  title: 'auth-layout',
  tagline: 'centered login card — branding + email/password + submit + forgot-password link.',
  scene: authLayoutScene(),
})

const emptyPage = buildScenePage({
  category: 'layouts',
  sceneName: 'empty',
  title: 'empty',
  tagline: 'centered empty surface — icon placeholder + heading + body + CTA button.',
  scene: emptyScene(),
})

const errorPagePage = buildScenePage({
  category: 'layouts',
  sceneName: 'error-page',
  title: 'error-page',
  tagline: '404 layout — large status code + heading + body + primary/secondary action buttons.',
  scene: errorPageScene(),
})

const appShellPage = buildScenePage({
  category: 'layouts',
  sceneName: 'app-shell',
  title: 'app-shell',
  tagline:
    'master composition — sidebar + header + main content with KPI grid (reuses Phase 5b kpis dataset).',
  scene: appShellScene(),
})

const foundationsPage = {
  name: 'foundations',
  path: '/foundations',
  meta: {
    lang: 'en-US',
    title: 'Design System — Foundations',
    description:
      'Reference rendering of every v1 token category (colors, typography, spacing, radii, shadows). Locks the canonical v1 defaults — no app.theme override.',
  },
  components: [
    {
      type: 'container',
      element: 'main',
      props: {
        'data-testid': 'foundations-page',
        className: 'min-h-screen bg-background text-foreground font-sans p-8 max-w-6xl mx-auto',
      },
      children: [
        {
          type: 'text',
          element: 'h1',
          content: 'Sovrium v1 — Foundations',
          props: {
            className: 'text-5xl font-bold text-foreground tracking-tight mb-2',
          },
        },
        {
          type: 'text',
          element: 'p',
          content:
            'Rendered against canonical V1_TOKEN_LAYER (no app.theme override). Light and dark modes share these tokens via the @media (prefers-color-scheme: dark) cascade.',
          props: {
            className: 'text-lg text-muted-foreground mb-8 max-w-[65ch]',
          },
        },
        colorsSection(),
        { type: 'separator', props: { className: 'my-12 border-border' } },
        typographySection(),
        { type: 'separator', props: { className: 'my-12 border-border' } },
        spacingSection(),
        { type: 'separator', props: { className: 'my-12 border-border' } },
        radiiSection(),
        { type: 'separator', props: { className: 'my-12 border-border' } },
        shadowsSection(),
        { type: 'separator', props: { className: 'my-12 border-border' } },
        motionSection(),
        { type: 'separator', props: { className: 'my-12 border-border' } },
        breakpointsSection(),
        { type: 'separator', props: { className: 'my-12 border-border' } },
        voiceSection(),
      ],
    },
  ],
}

// ────────────────────────────────────────────────────────────────────────────
// Component-type catalog pages
//
// Each page mounts a single component-type at its canonical default config,
// wrapped in a theme-aware section container with `data-testid="component-
// <typeKebab>"` for snapshot targeting. Routing convention:
// `/component-types/<category>/<type-kebab>`. Consts are `ct`-prefixed to
// avoid colliding with the field-type pages (`progressPage`, `buttonPage`) and scene pages
// (`emptyPage`) defined above;
// the runtime path + testid derive solely from the helper args, so the const
// names are local-only.
// ────────────────────────────────────────────────────────────────────────────

const componentSamplePage = (category: string, typeKebab: string, body: ComponentNode) => ({
  name: `component-${typeKebab}`,
  path: `/component-types/${category}/${typeKebab}`,
  meta: {
    lang: 'en-US',
    title: `Design System — ${typeKebab}`,
    description: `Canonical default rendering of the ${typeKebab} component-type, with no app.theme override.`,
  },
  components: [
    {
      type: 'container',
      element: 'main',
      props: {
        className: 'min-h-screen bg-background text-foreground font-sans p-8',
      },
      children: [
        {
          type: 'container',
          props: {
            'data-testid': `component-${typeKebab}`,
            className:
              'flex flex-col gap-4 p-8 bg-background text-foreground rounded-md border border-border max-w-3xl',
          },
          children: [
            {
              type: 'text',
              element: 'h2',
              content: typeKebab,
              props: {
                className: 'text-xl font-medium text-foreground tracking-tight',
              },
            },
            body,
          ],
        },
      ],
    },
  ],
})

// ── feedback ────────────────────────────────────────────────────────────────

const ctProgressPage = componentSamplePage('feedback', 'progress', {
  // Canonical default: 65% of 100, bar variant, medium size, label visible.
  // The schema's `ProgressVariantSchema` is `'bar' | 'circle'`; the renderer
  // maps `bar` → linear horizontal bar (the default branch). `showLabel:
  // true` so the swatch reads as a real token sample, not a 0% empty bar.
  type: 'progress',
  progressValue: 65,
  progressMax: 100,
  showLabel: true,
  progressVariant: 'bar',
  size: 'default',
  props: { label: 'Loading' },
})

const ctSkeletonPage = componentSamplePage('feedback', 'skeleton', {
  type: 'container',
  props: { className: 'flex flex-col gap-3' },
  children: [
    // Three skeleton bars at common sizes so the snapshot reads as a card
    // placeholder, not a lone bar. `animate: false` makes the snapshot
    // deterministic — animate-pulse keyframes would diff across captures.
    {
      type: 'skeleton',
      skeletonVariant: 'text',
      skeletonWidth: '100%',
      skeletonHeight: '1rem',
      animate: false,
    },
    {
      type: 'skeleton',
      skeletonVariant: 'text',
      skeletonWidth: '75%',
      skeletonHeight: '1rem',
      animate: false,
    },
    {
      type: 'skeleton',
      skeletonVariant: 'rectangular',
      skeletonWidth: '100%',
      skeletonHeight: '6rem',
      animate: false,
    },
  ],
})

const ctSpinnerPage = componentSamplePage('feedback', 'spinner', {
  // Spinner renders as a `<div>` per the registry — the SSR renderer doesn't
  // emit a built-in glyph, so we provide a Tailwind spinner via className so
  // the snapshot has visible chrome. animate-spin is purely visual; Playwright
  // pauses CSS animations via `animations: 'disabled'` on the screenshot
  // assertion, so the rotation freezes at frame 0 each run — deterministic.
  type: 'spinner',
  props: {
    className:
      'inline-block h-10 w-10 rounded-full border-4 border-border border-t-primary animate-spin',
    'aria-label': 'Loading',
    role: 'status',
  },
})

// ── structural ──────────────────────────────────────────────────────────────

const ctSeparatorPage = componentSamplePage('structural', 'separator', {
  type: 'container',
  props: { className: 'flex flex-col gap-6' },
  children: [
    {
      type: 'text',
      element: 'p',
      content: 'Section before the divider',
      props: { className: 'text-base text-foreground' },
    },
    { type: 'separator', props: { className: 'border-border' } },
    {
      type: 'text',
      element: 'p',
      content: 'Section after the divider',
      props: { className: 'text-base text-foreground' },
    },
  ],
})

const ctSpacerPage = componentSamplePage('structural', 'spacer', {
  type: 'container',
  props: {
    className: 'flex flex-col bg-muted rounded-md p-2',
  },
  children: [
    // Sandwich the spacer between two background-raised tiles so the gap
    // it injects is visually obvious. Without a chrome-bearing neighbour
    // a spacer is invisible by design.
    {
      type: 'container',
      props: { className: 'h-10 bg-card rounded-sm' },
    },
    { type: 'spacer', props: { size: 'lg' } },
    {
      type: 'container',
      props: { className: 'h-10 bg-card rounded-sm' },
    },
  ],
})

// ── interactive ─────────────────────────────────────────────────────────────
//
// The `interactive` category groups action-affording primitives — `button`,
// `badge`, `alert`, `link`, `button-group`. The canonical default config for
// each is the bare-minimum invocation a schema author would write: a label
// and (for variant-bearing types) the `default` variant so the v1
// component-class layer (`.btn`, `.btn-*`, `.badge-*`, `.alert-*`) paints
// correctly without per-instance overrides. button-group is the only one
// that requires composition — it's a container that wraps child buttons.

const ctButtonPage = componentSamplePage('interactive', 'button', {
  type: 'container',
  props: { className: 'flex flex-wrap items-center gap-3' },
  children: [
    // Render one button per ButtonVariantSchema literal so a single snapshot
    // exercises every variant's `.btn-*` class. The renderer emits `.btn`
    // for every button, plus `.btn-<variant>` for non-default. Authors
    // typically write `label` as a top-level sibling of `variant`, which
    // matches the schema's first-class label fallback.
    { type: 'button', variant: 'default', label: 'Default' },
    { type: 'button', variant: 'secondary', label: 'Secondary' },
    { type: 'button', variant: 'destructive', label: 'Destructive' },
    { type: 'button', variant: 'outline', label: 'Outline' },
    { type: 'button', variant: 'ghost', label: 'Ghost' },
    { type: 'button', variant: 'link', label: 'Link' },
  ],
})

const ctBadgePage = componentSamplePage('interactive', 'badge', {
  type: 'container',
  props: { className: 'flex flex-wrap items-center gap-3' },
  children: [
    // One badge per BadgeVariantSchema literal. `badgeVariant` is the
    // visual-style discriminator (sibling to `variant`, which is reserved for the status-indicator
    // mode). The `content` field carries the visible label since
    // badges have no top-level `label` first-class fallback.
    { type: 'badge', badgeVariant: 'default', content: 'Default' },
    { type: 'badge', badgeVariant: 'secondary', content: 'Secondary' },
    { type: 'badge', badgeVariant: 'destructive', content: 'Destructive' },
    { type: 'badge', badgeVariant: 'outline', content: 'Outline' },
    // status-indicator mode: a colored dot + label, exercising the
    // dual-purpose `variant: 'status'` branch in the renderer. The dot
    // resolves to `--color-success-solid` via resolveStatusDotColorClass.
    {
      type: 'badge',
      variant: 'status',
      statusColor: 'green',
      status: 'Online',
    },
  ],
})

const ctAlertPage = componentSamplePage('interactive', 'alert', {
  type: 'container',
  props: { className: 'flex flex-col gap-3' },
  children: [
    // One alert per AlertVariantSchema literal so the snapshot covers every
    // role-tinted background + border combination minted by ROLE_TOKEN_BRIDGE
    // (success-bg / warning-bg / error-bg / info-bg) plus the neutral
    // `default` variant.
    { type: 'alert', alertVariant: 'default', content: 'Default alert.' },
    { type: 'alert', alertVariant: 'info', content: 'Info alert — informational notice.' },
    {
      type: 'alert',
      alertVariant: 'success',
      content: 'Success alert — operation completed.',
    },
    {
      type: 'alert',
      alertVariant: 'warning',
      content: 'Warning alert — review before proceeding.',
    },
    {
      type: 'alert',
      alertVariant: 'destructive',
      content: 'Destructive alert — action cannot be undone.',
    },
  ],
})

const ctLinkPage = componentSamplePage('interactive', 'link', {
  type: 'container',
  props: { className: 'flex flex-col gap-2' },
  children: [
    // A bare link + a link inside a sentence so the snapshot exercises both
    // the standalone `text-primary underline` token AND the inline context
    // (link nested in body text, where underline + link-color must read).
    {
      type: 'link',
      content: 'Visit Sovrium documentation',
      props: { href: '/docs' },
    },
    {
      type: 'text',
      element: 'p',
      content: 'Inline links such as the Sovrium homepage flow within text.',
      props: { className: 'text-base text-foreground' },
    },
  ],
})

const ctButtonGroupPage = componentSamplePage('interactive', 'button-group', {
  // button-group is a container — its children render via the standard
  // dispatcher. Three default-variant buttons compose into a single
  // visually-merged action bar. `label` (on the group's props envelope)
  // becomes the WAI-ARIA `aria-label` for the wrapping `<div role="group">`.
  type: 'button-group',
  props: { label: 'Edit actions' },
  children: [
    { type: 'button', variant: 'default', label: 'Save' },
    { type: 'button', variant: 'default', label: 'Cancel' },
    { type: 'button', variant: 'destructive', label: 'Delete' },
  ],
})

// ── navigation ──────────────────────────────────────────────────────────────
//
// Navigation primitives that `navigation.spec.ts` does not anchor: breadcrumb, context-menu,
// pagination.
//
// breadcrumb and pagination are pure SSR primitives — their renderers emit
// complete static markup. context-menu draws its `children` on the server —
// they are the region the menu is attached to — and the menu itself only
// surfaces on a right click (or a long press) over them after hydration, so
// the snapshot captures the wrapper chrome and that region, never the menu.

const ctBreadcrumbPage = componentSamplePage('navigation', 'breadcrumb', {
  // Canonical authoring pattern: ordered list of segments from root to current
  // page. The renderer emits `<nav aria-label="Breadcrumb"><ol>…</ol></nav>`
  // per the WAI-ARIA pattern; the last item is rendered as plain text (no
  // link), all preceding items render as anchors with the configured separator.
  type: 'breadcrumb',
  breadcrumbItems: [
    { label: 'Home', href: '/', icon: 'home' },
    { label: 'Products', href: '/products' },
    { label: 'Widgets', href: '/products/widgets' },
    { label: 'Widget Pro' },
  ],
  separator: '/',
})

const ctContextMenuPage = componentSamplePage('navigation', 'context-menu', {
  // The context menu's `children` are the region it is attached to: the
  // server draws them, and once the island mounts a right click (or a long
  // press) anywhere over them opens the menu at the pointer. The region is a
  // dashed drop-zone-like box so the wrapper snapshot reads as a sample.
  type: 'container',
  props: { className: 'flex flex-col gap-3' },
  children: [
    {
      type: 'context-menu',
      menuItems: [
        { label: 'Copy', icon: 'copy', shortcut: 'Ctrl+C' },
        { label: 'Cut', icon: 'scissors', shortcut: 'Ctrl+X' },
        { label: 'Paste', icon: 'clipboard', shortcut: 'Ctrl+V' },
        { separator: true },
        { label: 'Delete', icon: 'trash', variant: 'destructive' },
      ],
      children: [
        {
          type: 'text',
          element: 'p',
          content: 'Right-click here to open the context menu',
          props: {
            className:
              'flex h-36 items-center justify-center rounded-md border border-dashed text-sm text-muted-foreground',
          },
        },
      ],
    },
  ],
})

const ctPaginationPage = componentSamplePage('navigation', 'pagination', {
  // The pagination renderer emits a complete `<nav>` with `<button>` page
  // numbers, prev/next chrome, and ellipsis collapse logic per the
  // paginationPages() algorithm. 10 pages with current=3 + siblingCount=1
  // gives a representative shape (prev, 1, 2, [3], 4, …, 10, next) so the
  // snapshot exercises both numbered links AND ellipsis collapse.
  type: 'pagination',
  totalPages: 10,
  currentPage: 3,
  siblingCount: 1,
})

// ── overlays ────────────────────────────────────────────────────────────────
//
// Overlay primitives that `overlays.spec.ts` does not anchor in its closed form: dialog,
// hover-card, toast, tooltip.
//
// Most overlay primitives are hydration-only — their SSR output is a hidden
// (`display: none`) placeholder that the island promotes to a visible portal
// after mount. The snapshots therefore capture the SSR placeholder as-is
// (the bare wrapper chrome plus, for some primitives, a trigger anchor or
// button); this is a real, reviewable baseline because:
//   1. Any future change that adds visible SSR markup will diff against the
//      hidden baseline (a useful regression catch).
//   2. The wrapper itself paints v1 tokens (`bg-background`, `text-foreground`,
//      `border-border`), so theming-layer drift on the *surface* still
//      surfaces as a PNG diff.
// toast is the exception: its renderer emits a plain `<div>` with the
// configured content + className, so we style it as a visible notification
// inline.

const ctDialogPage = componentSamplePage('overlays', 'dialog', {
  // dialog SSR is `style={{ display: 'none' }}` — the modal only paints after
  // the island hydrates and opens. Pair it with a representative trigger
  // (default-variant button labelled "Open Dialog") + the dialog schema, so
  // the snapshot reads as a sample of the call-to-action that would surface
  // the dialog.
  //
  // The trigger NAMES the dialog (`interactions.click.modal`): a dialog nothing
  // opens mounts open on load, and an open modal leaves the page behind it
  // inert (`aria-hidden`), so the wrapper would capture an empty accessible
  // tree and a picture with the panel portaled outside it.
  type: 'container',
  props: { className: 'flex flex-col gap-3' },
  children: [
    {
      type: 'button',
      variant: 'default',
      label: 'Open Dialog',
      props: { interactions: { click: { modal: 'ct-dialog' } } },
    },
    {
      type: 'dialog',
      props: { id: 'ct-dialog' },
      title: 'Confirm action',
      description: 'Review the details below before continuing.',
    },
  ],
})

const ctHoverCardPage = componentSamplePage('overlays', 'hover-card', {
  // hover-card SSR renders the trigger as an `<a class="underline">` anchor —
  // see hoverCardSsr() in island-overlay-components.tsx. The floating card
  // only opens on hover after hydration, so the snapshot captures the
  // trigger link inline against the wrapper chrome.
  type: 'container',
  props: { className: 'flex flex-col gap-2' },
  children: [
    {
      type: 'text',
      element: 'p',
      content: 'Hover over the name to reveal more details:',
      props: { className: 'text-sm text-foreground' },
    },
    {
      type: 'hover-card',
      props: { triggerLabel: '@sovrium-team' },
    },
  ],
})

const ctToastPage = componentSamplePage('overlays', 'toast', {
  // toast is the only overlay primitive here that renders a real, visible
  // SSR surface: the renderer emits a `<div>` with the configured content and
  // className. We style it as an info-tinted notification (border + background
  // + role-tinted icon area).
  //
  // NO `children`: `toast` is deliberately absent from `CONTAINER_TYPES`
  // (`component-types/index.ts`), so the schema never injects a `children`
  // field on it — a content component carries `content`, not children. What this page shows is the
  // empty styled surface below.
  type: 'toast',
  props: {
    className:
      'flex items-start gap-3 rounded-md border border-border bg-card p-4 text-foreground shadow-sm',
    role: 'status',
    'aria-live': 'polite',
  },
})

const ctTooltipPage = componentSamplePage('overlays', 'tooltip', {
  // tooltip SSR is an empty `<span>` placeholder — the trigger is rendered
  // inline only after hydration. The snapshot therefore captures the wrapper
  // chrome and an inline-styled host element (a question-mark badge) that
  // represents how a tooltip trigger would typically be presented in
  // documentation. Like dialog/context-menu, the bare baseline still catches
  // surface-layer regressions on `bg-background` / `border-border`.
  type: 'container',
  props: { className: 'flex items-center gap-2' },
  children: [
    {
      type: 'text',
      element: 'span',
      content: 'API rate limit',
      props: { className: 'text-sm font-medium text-foreground' },
    },
    {
      type: 'container',
      props: {
        className:
          'inline-flex h-5 w-5 items-center justify-center rounded-full border border-border text-xs text-muted-foreground',
        'aria-label': 'More info',
      },
      children: [
        {
          type: 'text',
          element: 'span',
          content: '?',
          props: { className: 'leading-none' },
        },
      ],
    },
    {
      type: 'tooltip',
      tooltipContent: 'Rate limit applies per API key, not per user.',
    },
  ],
})

// ── content: audio, code-element, icon, iframe, image ───────────────────────
//
// Content primitives: audio, code-element, icon, iframe, image.
//
// Inline media (audio, image, iframe) MUST use stable inline payloads — NEVER
// reference external URLs from the snapshot fixtures. External fetches in CI
// are flaky and rotate the rendered pixel for image and audio, which would
// invalidate the PNG baselines on every run. The fixtures below use:
//   - image: a 1x1 transparent PNG inlined as `data:image/png;base64,…`. The
//     rendered `<img>` will be 1x1 by intrinsic dimensions but the canonical
//     `width`/`height` props pin it to a fixed swatch size so the snapshot is
//     a real visible chip.
//   - audio: an `about:blank`-style sentinel via `data:audio/wav;base64,…`
//     (a 44-byte silent RIFF/WAVE header). The native `controls` chrome
//     paints regardless of whether the source decodes, so the snapshot
//     captures the player UI not the waveform.
//   - iframe: `about:blank` — a built-in sentinel that always renders an
//     empty document. The wrapper border + dimensions make the iframe
//     itself the snapshot subject (no cross-origin frame contents needed).
// code-element renders its own `<pre><code>` chrome from the registry and
// needs only `content` + `props.language` to surface syntax structure.
// icon renders a Lucide SVG by `name` (`props.name`); we pick a stable
// well-known glyph (`check-circle`) that exists across Lucide versions.

/**
 * 1x1 transparent PNG (smallest valid PNG payload — 67 bytes encoded).
 * Used as the inline image fixture so no external URL is fetched. The
 * intrinsic dimensions are 1x1 but `props.width` / `props.height` pin the
 * rendered swatch to a fixed visible size.
 */
const TRANSPARENT_PNG_DATA_URI =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='

/**
 * 44-byte silent WAVE header — the smallest valid RIFF/WAVE file. The
 * native `<audio controls>` UI paints from this even though no audible
 * samples follow; that's exactly what the snapshot needs (player chrome).
 */
const SILENT_WAV_DATA_URI =
  'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA='

const ctAudioPage = componentSamplePage('content', 'audio', {
  // The `audio` schema (audioFields) only exposes `coreFields` + visibility —
  // the renderer dispatches on `elementProps` which is the spread of `props`
  // plus structural fields. `src`, `controls`, `preload`, and `aria-label`
  // are forwarded to the native `<audio>` element verbatim.
  type: 'audio',
  props: {
    src: SILENT_WAV_DATA_URI,
    controls: true,
    preload: 'metadata',
    'aria-label': 'Sample audio',
    className: 'w-full max-w-sm',
  },
})

const ctCodeElementPage = componentSamplePage('content', 'code-element', {
  // code-element schema literal is `'code'`. The text-components.tsx renderer
  // emits `<pre data-testid={dataTestId}><code className="language-X" ...>`
  // with a "Copy" affordance positioned absolutely top-right. `content` is
  // the rendered source; `props.language` flips the language attribute.
  type: 'code',
  content:
    "const greet = (name: string): string => {\n  return `Hello, ${name}!`\n}\n\nconsole.log(greet('Sovrium'))",
  props: {
    language: 'typescript',
    className: 'rounded-md bg-muted p-4 text-sm',
  },
})

const ctIconPage = componentSamplePage('content', 'icon', {
  type: 'container',
  props: { className: 'flex flex-wrap items-center gap-4' },
  children: [
    // Render a representative set of well-known Lucide glyphs at the canonical
    // default `size: 24`. Each `name` is kebab-case (kebabToPascalCase resolves
    // it to a Lucide component). The mix exercises stroke-only icons, filled
    // icons, and a coloured variant so the snapshot covers `currentColor`
    // resolution plus an explicit `color` override.
    { type: 'icon', props: { name: 'check-circle', 'aria-label': 'Success' } },
    { type: 'icon', props: { name: 'alert-triangle', 'aria-label': 'Warning' } },
    { type: 'icon', props: { name: 'info', 'aria-label': 'Information' } },
    {
      type: 'icon',
      props: {
        name: 'star',
        size: 32,
        color: 'oklch(75% 0.18 70)',
        'aria-label': 'Favourite',
      },
    },
    { type: 'icon', props: { name: 'arrow-right', size: 20, 'aria-label': 'Next' } },
  ],
})

const ctIframePage = componentSamplePage('content', 'iframe', {
  // The `iframe` schema mounts the responsive aspect-ratio module — author
  // sets dimensions via `props.width` / `props.height` (forwarded to the
  // native iframe element). We use `about:blank` so the snapshot captures
  // the iframe border + dimensions, not arbitrary external content.
  type: 'iframe',
  props: {
    src: 'about:blank',
    width: 320,
    height: 180,
    title: 'Sample embed',
    className: 'rounded-md border border-border bg-card',
  },
})

const ctImagePage = componentSamplePage('content', 'image', {
  type: 'container',
  props: { className: 'flex flex-wrap items-center gap-6' },
  children: [
    // One image per ImageVariantSchema literal so the snapshot exercises the
    // four variants (default, avatar, thumbnail, hero) and their associated
    // border-radius transforms. The inline transparent PNG renders at 1x1
    // intrinsic but `width` / `height` pin the swatch to a visible size.
    {
      type: 'image',
      props: {
        src: TRANSPARENT_PNG_DATA_URI,
        alt: 'Default image swatch',
        width: 96,
        height: 64,
        className: 'bg-card border border-border',
      },
    },
    {
      type: 'image',
      variant: 'avatar',
      props: {
        src: TRANSPARENT_PNG_DATA_URI,
        alt: 'Avatar swatch',
        className: 'bg-card border border-border',
      },
    },
    {
      type: 'image',
      variant: 'thumbnail',
      props: {
        src: TRANSPARENT_PNG_DATA_URI,
        alt: 'Thumbnail swatch',
        width: 80,
        height: 80,
        className: 'bg-card border border-border',
      },
    },
    {
      type: 'image',
      variant: 'hero',
      props: {
        src: TRANSPARENT_PNG_DATA_URI,
        alt: 'Hero swatch',
        width: 160,
        height: 60,
        className: 'bg-card border border-border',
      },
    },
  ],
})

// ── content: search-input, text, toc, video ─────────────────────────────────
//
// Content primitives: search-input, text, toc, video.
//
// Inline media (video) MUST use a stable inline payload — NEVER an external
// URL. The `<video>` chrome paints from the smallest valid MP4 sentinel even
// without decodable frames, so the snapshot captures the player chrome (not
// arbitrary frame content). search-input is an SSR `<div>` wrapping a native
// `<input type="search">`; toc is auto-generated from headings on the page,
// so the fixture co-locates a few real headings alongside the toc primitive
// so the rendered `<nav>` has real anchors to list.

/**
 * Smallest non-empty valid MP4 sentinel — 28 bytes encoded. The native
 * `<video controls>` chrome paints from this without needing decodable frames,
 * which is exactly what the snapshot needs (player UI, not content).
 * Using the `about:blank` equivalent for `<video>` would require `src=""`,
 * which throws in some browsers; this empty MP4 sentinel is safer.
 */
const EMPTY_MP4_DATA_URI = 'data:video/mp4;base64,AAAAHGZ0eXBpc29tAAACAGlzb21pc28ybXA0MQAAAAhmcmVl'

const ctSearchInputPage = componentSamplePage('content', 'search-input', {
  // A search box declares `scope: page` or `publishes`. A box that
  // publishes its query on a channel is rendered (renderSearchInput) as a
  // `<div>` wrapper containing a native `<input type="search">`.
  // `placeholder`, `id`, `className`, and `data-testid` are forwarded.
  type: 'search-input',
  publishes: { bindTo: 'docs-search', param: 'q' },
  props: {
    id: 'docs-search',
    placeholder: 'Search...',
    className:
      'flex items-center gap-2 rounded-md border border-border bg-card px-3 py-2 w-full max-w-md',
  },
})

const ctTextPage = componentSamplePage('content', 'text', {
  // `text` is the foundational typography primitive. The renderer dispatches
  // on `element` (defaults to `p`); for headings (h1..h6) it routes through
  // renderHeading. We show a representative sample: an h2, a paragraph, an
  // inline span, and a label so the snapshot exercises multiple branches of
  // the text renderer in a single sample.
  type: 'container',
  props: { className: 'flex flex-col gap-3' },
  children: [
    {
      type: 'text',
      element: 'h2',
      content: 'The quick brown fox jumps over the lazy dog',
      props: { className: 'text-2xl font-semibold text-foreground' },
    },
    {
      type: 'text',
      element: 'p',
      content:
        'Paragraph text rendered through the v1 typography scale — Geist body with theme-aware foreground tokens.',
      props: { className: 'text-base text-foreground' },
    },
    {
      type: 'text',
      element: 'span',
      content: 'inline span',
      props: { className: 'text-sm font-mono text-muted-foreground' },
    },
    {
      type: 'text',
      element: 'label',
      content: 'Email',
      required: true,
      props: { className: 'text-sm font-medium text-foreground' },
    },
  ],
})

const ctTocPage = componentSamplePage('content', 'toc', {
  // `toc` is auto-generated from heading components on the same page. The
  // page-level `resolvePageToc` pass walks the component tree, assigns
  // deterministic anchor ids to every heading, and attaches the collected
  // headings onto the toc component as a render-time field. We co-locate
  // three real headings (text type with `element: 'h2'/'h3'`) alongside the
  // toc primitive so the rendered `<nav>` lists real anchors — without the
  // headings the renderer emits an empty `<nav>` (no visible markup).
  type: 'container',
  props: { className: 'flex flex-col gap-4' },
  children: [
    {
      type: 'text',
      element: 'h2',
      content: 'Introduction',
      props: { className: 'text-xl font-semibold text-foreground' },
    },
    {
      type: 'text',
      element: 'h3',
      content: 'Background',
      props: { className: 'text-lg font-medium text-foreground' },
    },
    {
      type: 'text',
      element: 'h2',
      content: 'Implementation',
      props: { className: 'text-xl font-semibold text-foreground' },
    },
    {
      type: 'toc',
      props: { className: 'rounded-md border border-border p-3 bg-muted' },
    },
  ],
})

const ctVideoPage = componentSamplePage('content', 'video', {
  // `video` renders a native `<video controls>` via renderVideo. The renderer
  // strips non-DOM props (autoplay, tracks, aspectRatio, sources) and
  // forwards the rest to the underlying `<video>` element. The empty-MP4
  // sentinel is enough to paint the controls chrome without external fetch.
  type: 'video',
  props: {
    src: EMPTY_MP4_DATA_URI,
    controls: true,
    preload: 'metadata',
    poster: TRANSPARENT_PNG_DATA_URI,
    width: 320,
    height: 180,
    'aria-label': 'Sample video',
    className: 'rounded-md border border-border bg-card',
  },
})

// ── display (first half: empty / item) ────────────────────────────────────
//
// Both primitives below are registered in `COMPONENT_REGISTRY`:
// `empty` paints the DEC-026 dashed module, and `item` is a thin
// pass-through to `renderListItem`. The snapshot captures the SSR'd default
// surface (no client-hydrated interactivity).
const ctEmptyPage = componentSamplePage('display', 'empty', {
  // `empty` schema exposes `emptyIcon`, `emptyTitle`, `emptyDescription`
  // + action fields. The renderer paints the dashed module itself, and the copy fields reach it
  // through `empty-state-copy-builder.ts`.
  //
  // The words are therefore only in the fields: an h3 or a p child repeating them would print every
  // word twice. The icon child stays — it is the one thing here no field draws, and it keeps the
  // page showing that children still render inside the module (below the copy, which is the
  // renderer's own order).
  type: 'empty',
  emptyIcon: 'inbox',
  emptyTitle: 'No records yet',
  emptyDescription: 'Create your first record to see it appear here.',
  props: {
    className:
      'flex flex-col items-center gap-3 rounded-md border border-border bg-card p-8 text-center w-full max-w-md',
  },
  children: [
    {
      type: 'icon',
      props: {
        name: 'inbox',
        size: 40,
        'aria-label': 'Empty inbox',
        className: 'text-muted-foreground',
      },
    },
  ],
})

const ctItemPage = componentSamplePage('display', 'item', {
  // `item` IS registered (`structural-components.tsx` line 120) and
  // maps to `renderListItem`. The renderer emits an `<li>` element with
  // `content` + `renderedChildren`. We wrap it in a `<ul>` so the
  // resulting markup is semantically valid and the snapshot reads as a
  // single styled bullet row.
  type: 'container',
  element: 'main',
  props: { className: 'flex flex-col gap-2' },
  children: [
    {
      type: 'item',
      content: 'List item content',
      props: {
        className:
          'rounded-md border border-border bg-card px-3 py-2 text-sm text-foreground list-none',
      },
    },
  ],
})

// ── display: scroll-area, static-table, timeline ────────────────────────────
//
// Display primitives: scroll-area, static-table, timeline.
//
// Renderer-registration mix:
//   - `scroll-area`            → island-form renderer emits an SSR `<div>`
//     with `maxHeight` + `overflow:auto` and dangerouslySetInnerHTML for
//     children. We pass `scrollAreaHeight` + a list of placeholder lines
//     so the scrollbar is exercised.
//   - `table`           → special renderer that builds a real
//     `<table>` from `tableHeaders` + `tableRows`. We pass 2-col × 3-row
//     data inline so the snapshot reads as a real reference table.
//   - `timeline`               → structural renderer (`<div>` pass-through).
//     We compose 3 sample events as flex rows so the vertical timeline
//     shape reads in the snapshot (no client-hydrated interactivity).

const ctScrollAreaPage = componentSamplePage('display', 'scroll-area', {
  // `scroll-area` is an island; its SSR renderer (island-form-components.tsx
  // line 450) emits a `<div>` with `maxHeight` + `overflow:auto` + the
  // children HTML inlined. We pass `scrollAreaHeight: '160px'` so the
  // visible viewport is shorter than the content, exercising the scrollbar
  // chrome. The content is 20 placeholder lines so the overflow is real.
  type: 'scroll-area',
  scrollAreaHeight: '160px',
  scrollOrientation: 'vertical',
  props: {
    className:
      'w-full max-w-md rounded-md border border-border bg-card p-3 text-sm text-foreground',
  },
  children: Array.from({ length: 20 }, (_, i) => ({
    type: 'text',
    element: 'p',
    content: `Scrollable line ${i + 1}`,
    props: { className: 'py-0.5 text-sm text-foreground' },
  })),
})

const ctStaticTablePage = componentSamplePage('display', 'static-table', {
  // A `table` with no `dataSource` has a dedicated renderer
  // (`static-table-component.tsx`, reached from the `table` entry in
  // `island-data-components.tsx`) that builds a real `<table>` from
  // `tableHeaders` + `tableRows`. We
  // supply minimal 2-col × 3-row data inline. The renderer emits semantic
  // `<thead>` / `<tbody>` / `<tr>` / `<th>` / `<td>` chrome with no
  // built-in styling, so the wrapper className paints the surface tokens
  // and the rows inherit `text-foreground` via the wrapper.
  type: 'table',
  tableHeaders: ['Name', 'Status'],
  tableRows: [
    ['Alice', 'Active'],
    ['Bob', 'Pending'],
    ['Charlie', 'Inactive'],
  ],
  props: {
    className:
      'w-full max-w-md text-sm text-foreground border border-border rounded-md overflow-hidden',
  },
})

const ctTimelinePage = componentSamplePage('display', 'timeline', {
  // The structural `timeline` (children, no `dataSource`): three sample
  // events, each a title and a date. The engine draws the rail and one marker
  // per event, so the events carry no dot of their own — a hand-drawn dot here
  // would sit beside the engine's and read as two markers per event. The
  // padding leaves the left side to the engine, which reserves it for the rail.
  type: 'timeline',
  props: {
    className: 'w-full max-w-md rounded-md border border-border bg-card py-4 pr-4',
  },
  children: [
    {
      type: 'container',
      props: { className: 'flex flex-col gap-0.5' },
      children: [
        {
          type: 'text',
          element: 'p',
          content: 'Project kickoff',
          props: { className: 'text-sm font-medium text-foreground' },
        },
        {
          type: 'text',
          element: 'p',
          content: '2026-01-15',
          props: { className: 'text-xs text-muted-foreground' },
        },
      ],
    },
    {
      type: 'container',
      props: { className: 'flex flex-col gap-0.5' },
      children: [
        {
          type: 'text',
          element: 'p',
          content: 'Milestone reached',
          props: { className: 'text-sm font-medium text-foreground' },
        },
        {
          type: 'text',
          element: 'p',
          content: '2026-02-28',
          props: { className: 'text-xs text-muted-foreground' },
        },
      ],
    },
    {
      type: 'container',
      props: { className: 'flex flex-col gap-0.5' },
      children: [
        {
          type: 'text',
          element: 'p',
          content: 'Review pending',
          props: { className: 'text-sm font-medium text-foreground' },
        },
        {
          type: 'text',
          element: 'p',
          content: '2026-03-15',
          props: { className: 'text-xs text-muted-foreground' },
        },
      ],
    },
  ],
})

// ── custom ──────────────────────────────────────────────────────────────────

const ctCustomHtmlPage = componentSamplePage('custom', 'custom-html', {
  // `customHTML` accepts `content` (inline HTML string). Keep the inline
  // HTML token-driven so the snapshot exercises the same v1 token surface
  // the rest of the catalog inherits — author-supplied raw HTML must not
  // bypass v1 styling when it composes with theme utility classes.
  type: 'customHTML',
  content:
    '<div class="rounded-md border border-border bg-card p-4 text-foreground">' +
    '<p class="text-sm font-medium">Author-supplied HTML composed with v1 utility tokens.</p>' +
    '<p class="text-xs text-muted-foreground mt-1">' +
    'The CustomHTML primitive renders raw markup verbatim. When the author uses v1 ' +
    'Tailwind tokens (background-raised, border-border, foreground, foreground-muted), ' +
    'the surface inherits the theming layer just like every other primitive.' +
    '</p>' +
    '</div>',
})

// ── form-controls ───────────────────────────────────────────────────────────

const ctDatePickerPage = componentSamplePage('form-controls', 'date-picker', {
  // `date-picker` IS registered (`interactive-components.ts` line 171) and
  // hydrates as a React island (react-day-picker) on the client. The SSR
  // placeholder is a non-interactive button shaped like the trigger; the
  // closed-state baseline locks the button chrome. The schema fields
  // (`dateFormat`, `datePickerMode`, etc.) are forwarded but the calendar
  // grid only paints after hydration — out of scope for SSR snapshot.
  type: 'date-picker',
  dateFormat: 'YYYY-MM-DD',
  datePickerMode: 'single',
  props: {
    className: 'w-full max-w-sm',
    placeholder: 'Select a date',
    label: 'Date',
  },
})

const ctFieldPage = componentSamplePage('form-controls', 'field', {
  // `field` IS registered (`interactive-components.ts` line 271) and emits
  // a wrapper `<div>` with a `<label>` (htmlFor → first child id) +
  // optional description + optional error. The renderer composes
  // `fieldLabel`, `fieldDescription`, `fieldError`, and `required` from
  // schema fields. The nested input is a plain `<input>` rendered via
  // `renderInput`; the wrapper paints with v1 surface tokens.
  type: 'field',
  fieldLabel: 'Email',
  fieldDescription: 'We will never share your email address.',
  required: true,
  props: { className: 'flex flex-col gap-1 w-full max-w-sm' },
  children: [
    {
      type: 'input',
      inputType: 'email',
      props: {
        id: 'sample-field-email',
        placeholder: 'you@example.com',
        className:
          'rounded-md border border-border bg-card px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground',
      },
    },
  ],
})

const ctInputPage = componentSamplePage('form-controls', 'input', {
  // `input` IS registered (`interactive-components.ts` line 139) and emits
  // a plain `<input {...elementProps} />` via `renderInput`. The `inputType`
  // schema field is mapped through props (rendered as native `type`); the
  // wrapper class supplies the v1 surface chrome (border-border,
  // bg-card, text-foreground). No nested children — this is
  // an `<input>` leaf.
  type: 'input',
  inputType: 'text',
  props: {
    placeholder: 'Enter text...',
    defaultValue: 'Sample input value',
    className:
      'w-full max-w-sm rounded-md border border-border bg-card px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground',
  },
})

// ── form-controls, continued ────────────────────────────────────────────────

const ctRadioGroupPage = componentSamplePage('form-controls', 'radio-group', {
  // `radio-group` IS registered as a React island (`island-form-components.tsx`).
  // The SSR placeholder is a `<fieldset>` carrying two skeleton bars; the
  // hydrated radio list paints after client hydration. The schema's `options`,
  // `defaultValue`, and `orientation` are forwarded to the island via
  // data-island-props. The closed-state SSR baseline locks the placeholder
  // chrome (animate-pulse, bg-muted); any future SSR markup
  // change will diff against this baseline.
  type: 'radio-group',
  options: [
    { label: 'Option A', value: 'a' },
    { label: 'Option B', value: 'b' },
    { label: 'Option C', value: 'c' },
  ],
  defaultValue: 'a',
  orientation: 'vertical',
})

const ctSwitchPage = componentSamplePage('form-controls', 'switch', {
  // `switch` IS registered as a React island (`island-form-components.tsx`).
  // The SSR placeholder is a `<label>` with a skeleton track (h-5 w-9) and an
  // optional content/label span. The schema's `checked` field is forwarded to
  // the island via data-island-props but the SSR placeholder track is the
  // same regardless of `checked` (track is animate-pulse during hydration).
  // We default `checked: false` for the canonical off baseline.
  type: 'switch',
  checked: false,
})

const ctTextareaPage = componentSamplePage('form-controls', 'textarea', {
  // `textarea` IS registered (`interactive-components.ts` → `textarea`) and
  // emits a plain `<textarea {...elementProps}>` server-side (no island
  // wrapper). The `rows`, `maxLength`, and `autoResize` schema fields are
  // forwarded as siblings of `props`. We supply `placeholder` via `props`
  // and `rows: 4` so the snapshot reads as an empty multi-line surface
  // painted with v1 surface tokens (background-raised, border-border,
  // placeholder:text-muted-foreground).
  type: 'textarea',
  rows: 4,
  props: {
    placeholder: 'Enter long text...',
    className:
      'w-full max-w-sm rounded-md border border-border bg-card px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground',
  },
})

const ctTogglePage = componentSamplePage('form-controls', 'toggle', {
  // `toggle` IS registered as a React island (`island-form-components.tsx`).
  // The SSR placeholder is a disabled `<button>` painted with
  // `bg-muted` + `text-foreground`. The schema's `pressed`,
  // `toggleType`, and `size` are forwarded via data-island-props. We default
  // `pressed: false` for the canonical off baseline. The `content` prop
  // becomes the button label (falls back to "Toggle" if absent).
  // Note: `toggleType` on the toggle schema is `'single' | 'multiple'`
  // (shared with toggle-group) and not relevant to a single toggle button,
  // so we omit it; the SSR placeholder is `toggleType`-agnostic anyway.
  type: 'toggle',
  pressed: false,
  props: {
    content: 'Press me',
  },
})

const ctToggleGroupPage = componentSamplePage('form-controls', 'toggle-group', {
  // `toggle-group` IS registered as a React island
  // (`island-form-components.tsx`). The SSR placeholder is an inline-flex
  // bordered container holding two skeleton button rectangles (the SSR markup
  // is fixed at two placeholders regardless of `options.length`); the hydrated
  // toggle group paints after client hydration. The schema's `options`,
  // `toggleType`, `orientation`, and `size` are forwarded via
  // data-island-props. We supply three options in horizontal orientation;
  // the schema does not declare a `defaultValue` field so the canonical
  // pressed state is left to the client renderer.
  type: 'toggle-group',
  options: [
    { label: 'Left', value: 'left' },
    { label: 'Center', value: 'center' },
    { label: 'Right', value: 'right' },
  ],
  toggleType: 'single',
  orientation: 'horizontal',
})

// ── layout ──────────────────────────────────────────────────────────────────
//
// The layout category groups structural primitives that act as visible
// containers or arrangements. All four types here (`card`,
// `container`, `flex`, `grid`) ARE registered with dedicated renderers
// in `structural-components.tsx`. Each one emits a
// plain `<div>` (or a semantic HTML element for `container`'s `element`
// option) carrying `elementPropsWithSpacing`, `content`, and
// `renderedChildren`. The fixture supplies visible inner content so the
// snapshot reads as the intended primitive shape — these are structural
// primitives that would otherwise be empty boxes.

const ctCardPage = componentSamplePage('layout', 'card', {
  // `card` renders a plain `<div>` (no built-in chrome from the renderer).
  // The fixture composes a title + body inside it with v1 surface tokens
  // — `bg-card`, `border-border`, `rounded-md`, padding —
  // so the snapshot reads as a real card panel rather than an empty box.
  // The wrapping `componentSamplePage` already paints the surrounding
  // surface; this inner card sits within that wrapper as a nested
  // bordered tile.
  type: 'card',
  props: {
    className: 'flex flex-col gap-2 p-6 bg-card border border-border rounded-md shadow-sm',
  },
  children: [
    {
      type: 'text',
      element: 'h3',
      content: 'Card title',
      props: { className: 'text-base font-semibold text-foreground' },
    },
    {
      type: 'text',
      element: 'p',
      content: 'First line of card body text painted with the v1 foreground token.',
      props: { className: 'text-sm text-muted-foreground' },
    },
    {
      type: 'text',
      element: 'p',
      content: 'Second line shows the card primitive holds a vertical stack of children.',
      props: { className: 'text-sm text-muted-foreground' },
    },
  ],
})

/**
 * The `bubble` component — a chat bubble, drawn as a card with a tail.
 *
 * It has a page of its own because a bubble does NOT render like a plain card: it goes through
 * `computeBubbleClasses` rather than `computeCardClasses`, and the info-tinted surface plus the
 * asymmetric corner that suppresses the tail-side radius exist on no other card. So the assertion
 * is distinct from `APP-DESIGN-SYSTEM-COMPONENT-CARD-001` above, and this is the only one that the
 * BUBBLE chrome is painted at all.
 */
const ctCardBubblePage = componentSamplePage('layout', 'card-bubble', {
  // The bubble branch of the `card` renderer (`structural-components.tsx`)
  // emits a `<div>` whose className comes from `computeBubbleClasses` —
  // the info-tinted surface (`bg-info-bg`, `border-info-border`, `text-info-fg`)
  // with the tail-side corner squared off. It composes that with the caller's
  // className, so the wrapper's max-width still applies.
  //
  // `side` is omitted deliberately: absent still means the tail sits on the
  // SENDER's side, and a sample that always declared it would leave the default
  // unexercised.
  type: 'bubble',
  content:
    'Hi! This is a sample speech bubble — used for chat-style content with v1 info-tinted surface tokens.',
  props: {
    className: 'max-w-md',
    // Addresses the BUBBLE itself, not the sample wrapper the page builder
    // stamps `component-card-bubble` on. The spec measures the tail corner on
    // this node, and measuring the wrapper instead would read the wrapper's own
    // radius and pass against a renderer that ignored the variant entirely.
    //
    // The bubble branch forwards `data-testid` and `className` and drops every
    // other prop, so a testid is the one hook available here.
    'data-testid': 'card-bubble',
  },
})

const ctContainerPage = componentSamplePage('layout', 'container', {
  // `container` renders the HTML element named by its `element` field
  // (defaults to `div`; can be `section`, `main`, `aside`, etc.). The
  // renderer emits the chosen element with `elementPropsWithSpacing` and
  // `renderedChildren`. We use the default `div` and supply a max-width
  // constraint via Tailwind so the snapshot demonstrates the typical
  // "page-content container" use case — a centered, width-bounded surface
  // painted with v1 background + border tokens.
  type: 'container',
  props: {
    className: 'mx-auto flex max-w-md flex-col gap-3 bg-card border border-border rounded-md p-6',
  },
  children: [
    {
      type: 'text',
      element: 'h3',
      content: 'Container heading',
      props: { className: 'text-base font-semibold text-foreground' },
    },
    {
      type: 'text',
      element: 'p',
      content:
        'A container constrains its children to a maximum width and centers them. v1 surface tokens repaint this chrome per mode through the .dark cascade.',
      props: { className: 'text-sm text-muted-foreground' },
    },
  ],
})

const ctFlexPage = componentSamplePage('layout', 'flex', {
  // `flex` renders a plain `<div>` with no implicit `display: flex` from
  // the renderer (the registry just emits `<div>` per
  // `structural-components.tsx`). The Tailwind utility classes carry the
  // flex behaviour, matching how a schema author would compose a flex
  // row. Three coloured tiles (`bg-muted`) demonstrate the
  // row layout; the wrapper's `flex flex-row gap-3` makes the layout
  // visible.
  type: 'flex',
  props: {
    className: 'flex flex-row gap-3',
  },
  children: [
    {
      type: 'container',
      props: {
        className:
          'flex h-16 w-24 items-center justify-center rounded-md bg-muted text-foreground text-sm font-mono',
      },
      children: [{ type: 'text', element: 'span', content: 'A' }],
    },
    {
      type: 'container',
      props: {
        className:
          'flex h-16 w-24 items-center justify-center rounded-md bg-muted text-foreground text-sm font-mono',
      },
      children: [{ type: 'text', element: 'span', content: 'B' }],
    },
    {
      type: 'container',
      props: {
        className:
          'flex h-16 w-24 items-center justify-center rounded-md bg-muted text-foreground text-sm font-mono',
      },
      children: [{ type: 'text', element: 'span', content: 'C' }],
    },
  ],
})

const ctGridPage = componentSamplePage('layout', 'grid', {
  // `grid` renders a plain `<div>` (no implicit `display: grid` from the
  // renderer); Tailwind's `grid grid-cols-3 gap-3` carries the grid
  // behaviour. Six tiles arranged in a 3x2 grid demonstrate the layout
  // shape; each tile carries v1 surface tokens so the snapshot reads as
  // a real grid sample rather than a single column.
  type: 'grid',
  props: {
    className: 'grid grid-cols-3 gap-3',
  },
  children: [
    {
      type: 'container',
      props: {
        className:
          'flex h-14 items-center justify-center rounded-md bg-muted text-foreground text-sm font-mono',
      },
      children: [{ type: 'text', element: 'span', content: '1' }],
    },
    {
      type: 'container',
      props: {
        className:
          'flex h-14 items-center justify-center rounded-md bg-muted text-foreground text-sm font-mono',
      },
      children: [{ type: 'text', element: 'span', content: '2' }],
    },
    {
      type: 'container',
      props: {
        className:
          'flex h-14 items-center justify-center rounded-md bg-muted text-foreground text-sm font-mono',
      },
      children: [{ type: 'text', element: 'span', content: '3' }],
    },
    {
      type: 'container',
      props: {
        className:
          'flex h-14 items-center justify-center rounded-md bg-muted text-foreground text-sm font-mono',
      },
      children: [{ type: 'text', element: 'span', content: '4' }],
    },
    {
      type: 'container',
      props: {
        className:
          'flex h-14 items-center justify-center rounded-md bg-muted text-foreground text-sm font-mono',
      },
      children: [{ type: 'text', element: 'span', content: '5' }],
    },
    {
      type: 'container',
      props: {
        className:
          'flex h-14 items-center justify-center rounded-md bg-muted text-foreground text-sm font-mono',
      },
      children: [{ type: 'text', element: 'span', content: '6' }],
    },
  ],
})

// ── layout: sidebar ─────────────────────────────────────────────────────────
//
//   - `sidebar`         → structural renderer (`structural-components.tsx`)
//     emits a plain `<div>` carrying elementProps + content +
//     renderedChildren. The fixture composes a vertical nav with three
//     sample items + a branding header so the rendered surface reads as a
//     real navigation sidebar painted with v1 tokens.

const ctSidebarPage = componentSamplePage('layout', 'sidebar', {
  // `sidebar` IS registered (`structural-components.tsx` line 93) as a
  // generic `<div>` pass-through carrying elementProps + content +
  // renderedChildren. The renderer does NOT inject sidebar-specific
  // chrome — the Tailwind utility classes in the author's `className`
  // carry the visible layout. We compose a vertical nav: a branding
  // header (text element `p`) + three nav items (`link` primitives so
  // the schema's strict `Text Element` enum — which excludes `a` — is
  // honored), each painted with v1 surface tokens so the snapshot reads
  // as a real navigation sidebar.
  type: 'sidebar',
  props: {
    className: 'flex flex-col gap-1 w-56 bg-card border border-border rounded-md p-3',
  },
  children: [
    {
      type: 'text',
      element: 'p',
      content: 'Workspace',
      props: {
        className: 'text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-2 px-2',
      },
    },
    {
      type: 'link',
      content: 'Dashboard',
      props: {
        href: '/dashboard',
        className: 'rounded-md px-2 py-1.5 text-sm text-foreground no-underline hover:bg-muted',
      },
    },
    {
      type: 'link',
      content: 'Projects',
      props: {
        href: '/projects',
        className: 'rounded-md px-2 py-1.5 text-sm text-foreground no-underline hover:bg-muted',
      },
    },
    {
      type: 'link',
      content: 'Settings',
      props: {
        href: '/settings',
        className: 'rounded-md px-2 py-1.5 text-sm text-foreground no-underline hover:bg-muted',
      },
    },
  ],
})

// ── specialty ───────────────────────────────────────────────────────────────
//
// The five primitives here (`comments`, `file-upload`, `language-switcher`, `number-input`,
// `reorderable-list`) have a mix of renderer registrations:
//
//   - `comments`          → social-components renderer
//     (`social-components.tsx` line 107) emits an accessible
//     `<section data-component="comments">` keyed by the configured
//     `emptyText` copy. The interactive thread (form, list, pagination) is
//     layered on top by the comments-API island after hydration. The
//     snapshot captures the SSR empty-state surface; any future change to
//     the empty-state markup, copy, or v1 surface chrome will diff against
//     this baseline.
//   - `file-upload`       → interactive-components renderer
//     (`interactive-components.ts` line 288) emits the
//     `renderFileUpload` SSR skeleton (or `renderFileUploadIsland` when
//     `dropZone: true`). The fixture uses the canonical default
//     (no `dropZone`) so the snapshot captures the plain SSR skeleton; the
//     dropzone island marker variant is exercised separately by the
//     interactive contract spec where it lands.
//   - `language-switcher` → interactive-components renderer
//     (`interactive-components.ts` line 395) calls `renderLanguageSwitcher`
//     which reads `app.languages` from the schema context. The fixture
//     adds a minimal `languages` block at the app level (default `en` +
//     `fr`) so the renderer emits the real switcher chrome instead of the
//     "missing app.languages configuration" warning placeholder. The
//     snapshot therefore captures the rendered switcher UI; any future
//     change to the `LanguageSwitcher` markup or the v1 surface chrome
//     will diff against this baseline.
//   - `number-input`      → interactive-components renderer
//     (`interactive-components.ts` line 206) emits the
//     `renderNumberInputIsland` SSR placeholder carrying min / max / step
//     / defaultValue / showStepper. The fixture supplies the canonical
//     defaults (min 0, max 100, step 1, defaultValue 0, showStepper true)
//     so the snapshot captures the placeholder with visible stepper
//     buttons; the on-blur clamp + arrow-key behavior is exercised by the
//     hydrated island, not the SSR baseline.
//   - `reorderable-list`  → dedicated renderer
//     (`reorderable-list-component.tsx` line 177) emits a `<ul>` of
//     `<li>` rows built directly from the schema's `children` array. Each
//     row carries a `[data-drag-handle]` span so the inline keyboard
//     runtime can pick it up. The fixture composes four sample rows with
//     plain text content so the snapshot reads as a real sortable list;
//     the inline runtime script does not affect the SSR markup, so the
//     baseline captures only the `<ul>` chrome.

const ctCommentsPage = componentSamplePage('specialty', 'comments', {
  // `comments` SSR (`social-components.tsx` line 107) emits an accessible
  // `<section>` keyed by `data-component="comments"` with the configured
  // `emptyText` copy. The interactive thread is layered on top by the
  // comments-API island after hydration. The fixture supplies the
  // `table` + `recordId` props explicitly (auto-resolution is only
  // available on collection pages, which this catalog fixture is not) plus
  // a custom `emptyText` so the snapshot reads as a real comments empty
  // state rather than the bare default.
  type: 'comments',
  table: 'posts',
  recordId: 'sample-post-1',
  sort: 'newest',
  paginationStyle: 'loadMore',
  limit: 20,
  emptyText: 'No comments yet — be the first to share your thoughts.',
})

const ctFileUploadPage = componentSamplePage('specialty', 'file-upload', {
  // `file-upload` SSR (`interactive-components.ts` line 288) emits the
  // `renderFileUpload` skeleton when `dropZone` is unset / false. The
  // canonical default is the plain button variant (no dropzone) so we
  // omit `dropZone` here. `accept` and `maxFileSize` carry through to the
  // rendered surface as schema-driven hints; `props.label` becomes the
  // visible button label via the renderer's label pipeline.
  type: 'file-upload',
  accept: 'image/*,.pdf',
  maxFileSize: 10_485_760,
  props: { label: 'Upload file' },
})

const ctLanguageSwitcherPage = componentSamplePage('specialty', 'language-switcher', {
  // `language-switcher` SSR (`interactive-components.ts` line 395) reads
  // `app.languages` from the schema context; without that block the
  // renderer emits a development warning placeholder. The reference app
  // declares a minimal two-language config (English default + French) at
  // the top level so this fixture renders the real switcher chrome. The
  // default variant is `dropdown`; we keep that default so the snapshot
  // captures the canonical surface (any future change to the dropdown
  // markup or v1 surface chrome diffs against this baseline).
  type: 'language-switcher',
})

const ctNumberInputPage = componentSamplePage('specialty', 'number-input', {
  // `number-input` SSR (`interactive-components.ts` line 206) emits the
  // `renderNumberInputIsland` placeholder. The schema's top-level fields
  // (`min`, `max`, `step`, `defaultValue`, `showStepper`) flow through to
  // the island props. The canonical default starts at 0 with stepper
  // buttons visible so the snapshot captures the placeholder + stepper
  // chrome; clamp / arrow-key behavior is exercised by the hydrated
  // island, not the SSR baseline. `props.label` is translated to the
  // input's `aria-label` per the renderer's accessibility pipeline.
  type: 'number-input',
  min: 0,
  max: 100,
  step: 1,
  defaultValue: 0,
  showStepper: true,
  props: { label: 'Quantity' },
})

const ctReorderableListPage = componentSamplePage('specialty', 'reorderable-list', {
  // `reorderable-list` SSR (`reorderable-list-component.tsx` line 177)
  // emits a `<ul>` of `<li>` rows built directly from the schema's
  // `children` array, each carrying a `[data-drag-handle]` span. The
  // fixture composes four sample rows so the snapshot reads as a real
  // sortable list painted with v1 surface tokens. The inline keyboard
  // runtime appended after the `<ul>` is a `<script>` element with no
  // visible chrome, so it does not affect the screenshot bound.
  type: 'reorderable-list',
  props: {
    className: 'flex flex-col gap-2 p-3 bg-card border border-border rounded-md list-none',
  },
  reorderable: true,
  children: [
    {
      type: 'item',
      content: 'First task — research',
      props: { id: 'task-1' },
    },
    {
      type: 'item',
      content: 'Second task — draft',
      props: { id: 'task-2' },
    },
    {
      type: 'item',
      content: 'Third task — review',
      props: { id: 'task-3' },
    },
    {
      type: 'item',
      content: 'Fourth task — publish',
      props: { id: 'task-4' },
    },
  ],
})

// ── specialty: time-picker ──────────────────────────────────────────────────
//
// Renderer-registration mix:
//
//   - `time-picker`     → IS registered (`interactive-components.ts` line
//     149) and emits the `renderTimePicker` skeleton. Schema fields
//     (`timeFormat`, `minTime`, `maxTime`, `minuteStep`) are translated
//     into native `<input type="time">` attributes. The SSR snapshot
//     captures the native time-input chrome plus the optional label;
//     because the underlying control is a native HTML5 input no island
//     hydration is required.

const ctTimePickerPage = componentSamplePage('specialty', 'time-picker', {
  // `time-picker` SSR (`interactive-components.ts` line 149) emits the
  // `renderTimePicker` skeleton. The underlying control is a native
  // HTML5 `<input type="time">` so no island hydration is required —
  // the SSR snapshot already captures the final rendered chrome. The
  // schema's top-level fields (`timeFormat`, `minTime`, `maxTime`,
  // `minuteStep`) translate into the native input's attributes (step is
  // expressed in seconds = `minuteStep * 60`). `props.label` becomes
  // the visible label via the renderer's label pipeline.
  type: 'time-picker',
  timeFormat: '24h',
  minTime: '08:00',
  maxTime: '18:00',
  minuteStep: 15,
  props: {
    label: 'Meeting time',
    className: 'w-full max-w-xs',
  },
})

// ── data ────────────────────────────────────────────────────────────────────
//
// `data-table.spec.ts` and `data-views.spec.ts` anchor the `table`, `kanban`, `timeline`, and
// `calendar` islands with seeded data (theming guarantees). The pages here are the catalog contract
// for three data types: `calendar` (zero-config catalog default), `chart`, and `form`.
// Renderer-registration mix:
//
//   - `calendar` → IS registered (`island-calendar-component.tsx`) and emits
//     a 5x7 day-grid SSR skeleton with `bg-card`,
//     `border-border`, and `bg-muted` cells. The skeleton is the
//     Suspense fallback that the FullCalendar bundle replaces after
//     hydration; the snapshot captures the skeleton chrome so any future
//     change to its surface tokens or layout will diff against this
//     baseline. No real `dataSource` is required for the skeleton to paint.
//   - `chart`    → IS registered (`island-chart-component.tsx`) and emits a
//     loading skeleton with bar-graph-shaped placeholders. The skeleton is
//     the Suspense fallback that the chart bundle replaces after hydration.
//     `chartType: 'bar'` keeps the `data-chart-type` attribute deterministic
//     across runs; no real `dataSource` or series is required for the
//     skeleton to paint.
//   - `form`     → IS registered (`interactive-components.ts` line 129) and
//     emits a plain `<form>` carrying `elementProps` + `children`. Without
//     an `action` prop, `renderForm` returns a bare `<form>` with a default
//     `<button type="submit">Submit</button>` fallback when no children are
//     supplied; we provide two inline `input` children + a submit button so
//     the snapshot reads as a real form surface painted with v1 tokens.

const ctCalendarPage = componentSamplePage('data', 'calendar', {
  // `calendar` SSR (`island-calendar-component.tsx` line 36) emits a 5x7
  // day-grid skeleton with `bg-card` outer + `border-border`
  // + `bg-muted` skeleton cells. The skeleton is the Suspense
  // fallback that the FullCalendar bundle replaces after hydration. The
  // animate-pulse keyframes are paused by Playwright's `animations:
  // 'disabled'` flag on the screenshot assertion, so the rendered chrome
  // is deterministic across runs. No `dataSource` is required for the
  // skeleton to paint — the calendar reference-app fixture would need a
  // backing table only if we wanted to snapshot the hydrated calendar
  // grid (which is what `data-views.spec.ts` does).
  type: 'event-calendar',
  defaultView: 'month',
})

const ctChartPage = componentSamplePage('data', 'chart', {
  // `chart` SSR (`island-chart-component.tsx`) emits a loading skeleton
  // with bar-graph-shaped placeholders on a `bg-card`
  // surface with `border-border` chrome. The skeleton is the Suspense
  // fallback that the chart bundle replaces after hydration; the
  // animate-pulse keyframes are paused by Playwright. `chartType: 'bar'`
  // keeps the `data-chart-type` attribute deterministic across runs;
  // no real `dataSource` or series is required for the skeleton to
  // paint.
  type: 'chart',
  chartType: 'bar',
})

const ctFormPage = componentSamplePage('data', 'form', {
  // `form` SSR (`interactive-components.ts` line 129) emits a plain
  // `<form>` carrying `elementProps` + `renderedChildren`. Without an
  // `action` prop, `renderForm` returns the bare `<form>` with the
  // provided children (and a default submit button if none are
  // supplied). We compose two inline `input` children + a labelled
  // submit button so the snapshot reads as a real form surface painted
  // with v1 tokens. The bare `type: 'form'` (no `formRef`, no
  // `dataSource`) exercises the most-basic form rendering path; the
  // CRUD / automation / auth variants are covered by separate domain
  // specs.
  type: 'form',
  props: {
    className: 'flex flex-col gap-3 p-4 bg-card border border-border rounded-md',
  },
  children: [
    {
      type: 'container',
      props: { className: 'flex flex-col gap-1' },
      children: [
        {
          type: 'text',
          element: 'label',
          content: 'Email',
          props: { className: 'text-sm font-medium text-foreground' },
        },
        {
          type: 'input',
          inputType: 'email',
          props: {
            placeholder: 'you@example.com',
            className:
              'rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground',
          },
        },
      ],
    },
    {
      type: 'container',
      props: { className: 'flex flex-col gap-1' },
      children: [
        {
          type: 'text',
          element: 'label',
          content: 'Name',
          props: { className: 'text-sm font-medium text-foreground' },
        },
        {
          type: 'input',
          inputType: 'text',
          props: {
            placeholder: 'Your full name',
            className:
              'rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground',
          },
        },
      ],
    },
    {
      type: 'button',
      variant: 'default',
      label: 'Submit',
    },
  ],
})

// ────────────────────────────────────────────────────────────────────────────
// Reference app
// ────────────────────────────────────────────────────────────────────────────

/**
 * The canonical reference app for the design-system spec tier.
 *
 * Pages:
 *
 * - the foundations page;
 * - the component-types catalog: one page per component-type at
 *   `/component-types/{category}/{type}`, each rendering the type's default config so the visual
 *   regression locks the canonical v1 styling applied to it;
 * - the field-types catalog: one page per field-type at `/field-types/{category}/{type}`;
 * - the composed scenes with seeded data: scene pages at `/scenes/{category}/{name}`, wired to the
 *   data in `specs/design-system/fixtures/seed-data.ts`.
 *
 * The schema is cast to `AppEncoded` so the test fixture can type-check it
 * uniformly with every other reference schema in the project. The inner
 * ComponentNode interface is the structural type for the page composition;
 * the schema's runtime validation (Effect Schema) is the source of truth.
 */
export const designSystemReferenceApp = {
  name: 'design-system-reference',
  pages: [
    foundationsPage,
    // Component-type catalog pages (consts defined above, ct-prefixed): feedback / structural /
    // custom
    ctProgressPage,
    ctSkeletonPage,
    ctSpinnerPage,
    ctSeparatorPage,
    ctSpacerPage,
    ctCustomHtmlPage,
    // Component types — interactive
    ctButtonPage,
    ctBadgePage,
    ctAlertPage,
    ctLinkPage,
    ctButtonGroupPage,
    // Component types — navigation + overlays
    ctBreadcrumbPage,
    ctContextMenuPage,
    ctPaginationPage,
    ctDialogPage,
    ctHoverCardPage,
    ctToastPage,
    ctTooltipPage,
    // Component types — content (audio / code-element / icon / iframe / image)
    ctAudioPage,
    ctCodeElementPage,
    ctIconPage,
    ctIframePage,
    ctImagePage,
    // Component types — content (search-input / text / toc / video)
    ctSearchInputPage,
    ctTextPage,
    ctTocPage,
    ctVideoPage,
    // Component types — display (empty / item)
    ctEmptyPage,
    ctItemPage,
    // Component types — display (scroll-area / static-table / timeline)
    ctScrollAreaPage,
    ctStaticTablePage,
    ctTimelinePage,
    // Component types — form-controls (date-picker / field / input). `form-controls.spec.ts` covers
    // select / checkbox / slider separately.
    ctDatePickerPage,
    ctFieldPage,
    ctInputPage,
    // Component types — form-controls (radio-group / switch / textarea / toggle / toggle-group)
    ctRadioGroupPage,
    ctSwitchPage,
    ctTextareaPage,
    ctTogglePage,
    ctToggleGroupPage,
    // Component types — layout (card / container / flex / grid)
    ctCardPage,
    ctCardBubblePage,
    ctContainerPage,
    ctFlexPage,
    ctGridPage,
    // Component types — layout (sidebar)
    ctSidebarPage,
    // Component types — specialty (comments / file-upload / language-switcher / number-input /
    // reorderable-list)
    ctCommentsPage,
    ctFileUploadPage,
    ctLanguageSwitcherPage,
    ctNumberInputPage,
    ctReorderableListPage,
    // Component types — specialty (time-picker)
    ctTimePickerPage,
    // Component types — data (calendar / chart / form). `data-table.spec.ts` and
    // `data-views.spec.ts` anchor table / kanban / timeline / calendar with seeded data; the three
    // pages here are the catalog contract.
    ctCalendarPage,
    ctChartPage,
    ctFormPage,
    // Field types — relational: pages mounted via `buildFieldTypePage`
    relationshipPage,
    lookupPage,
    rollupPage,
    // Field types — media: file/identification field surfaces
    barcodePage,
    singleAttachmentPage,
    multipleAttachmentsPage,
    // Field types — text: textual input field surfaces
    singleLineTextPage,
    longTextPage,
    richTextPage,
    emailPage,
    urlPage,
    phoneNumberPage,
    // Field types — numeric: numeric field surfaces
    currencyPage,
    decimalPage,
    integerPage,
    percentagePage,
    progressPage,
    ratingPage,
    // Field types — date-time: date/time/duration/system-timestamp field surfaces
    datePage,
    datetimePage,
    timePage,
    durationPage,
    createdAtPage,
    updatedAtPage,
    deletedAtPage,
    // Field types — selection: boolean/single-choice/multi-choice/status field surfaces
    checkboxPage,
    singleSelectPage,
    multiSelectPage,
    statusPage,
    // Field types — user: user-reference + system-managed actor field surfaces
    userPage,
    createdByPage,
    updatedByPage,
    deletedByPage,
    // Field types — advanced: array/autonumber/button/code/color
    arrayPage,
    autonumberPage,
    buttonPage,
    codePage,
    colorPage,
    // Field types — advanced: count/formula/geolocation/json
    countPage,
    formulaPage,
    geolocationPage,
    jsonPage,
    // Field types — ai: derived AI-computed field surfaces
    aiCategorizePage,
    aiExtractPage,
    aiGeneratePage,
    aiSentimentPage,
    aiSummaryPage,
    aiTagPage,
    aiTranslatePage,
    // Scenes — forms: composed multi-field form scenes against seed data
    contactFormPage,
    settingsFormPage,
    multiStepFormPage,
    searchFilterFormPage,
    // Scenes — data: data-driven scenes against shared seed data
    populatedDataTablePage,
    calendarWithEventsPage,
    kanbanBoardPage,
    dashboardPage,
    galleryGridPage,
    timelineWithEventsPage,
    // Scenes — navigation: nav-shell scenes against the navItems dataset
    sidebarAppPage,
    headerWithSearchPage,
    breadcrumbDeepPage,
    tabNavigationPage,
    // Scenes — layouts: auth / empty / error-page / app-shell
    authLayoutPage,
    emptyPage,
    errorPagePage,
    appShellPage,
  ],
} as unknown as AppEncoded

// ────────────────────────────────────────────────────────────────────────────
// UI Kit catalog
//
// Single-page catalog mounting the prebuilt component library at `/ui-kit`. It
// is the companion to `foundationsPage` — foundations test the TOKEN layer in
// isolation; ui-kit tests "the prebuilt kit exists and looks right on one
// page." Per-family theming contracts live in
// `specs/design-system/component-types/{family}/*.spec.ts`.
//
// Architectural rules (DEC-025):
//   1. ZERO new schema primitives. Every cluster composes from existing
//      `container` / `text` / `card` / `divider` / `grid` primitives painted
//      with v1 token utility classes (matching the scene-composer approach).
//   2. Carrier prop is `props.className` — no per-instance style props.
//   3. Each cluster has a `data-testid="ui-kit-{cluster}"` container so the
//      spec can target it. Heavy/floating clusters (overlays, data) emit
//      `data-testid="ui-kit-{cluster}-{component}"` sub-containers so each
//      sub-snapshot can be captured independently.
//
// Cluster IDs map to APP-DESIGN-SYSTEM-UI-KIT-001..014 in
// `specs/design-system/ui-kit.spec.ts`.
// ────────────────────────────────────────────────────────────────────────────

const uiKitCluster = (
  testId: string,
  title: string,
  children: ReadonlyArray<ComponentNode>
): ComponentNode => ({
  type: 'container',
  props: {
    'data-testid': testId,
    // Flat layout: no card-like chrome (border/bg/padding) so the gallery does
    // not nest the demo cards inside an outer card. Section separation comes
    // from the h2 heading + the bumped bottom margin.
    className: 'flex flex-col gap-4 mb-12',
  },
  children: [
    {
      type: 'text',
      element: 'h2',
      content: title,
      props: { className: 'text-2xl font-semibold text-foreground tracking-tight mb-2' },
    },
    ...children,
  ],
})

// ─── UI Kit affordance helpers (className-painted visual primitives) ──────────
// These mirror the scene-composer helpers above but target the prebuilt-library
// "look" rather than scene compositions. Naming `uiKit*` to keep the namespace
// clean alongside the scene helpers.

/**
 * Prestyled-by-default button (DEC-026).
 *
 * The visual recipe lives in the PRODUCTION renderer (`computeButtonDefaultClasses` in
 * `src/presentation/design/button-default-classes.ts`). The fixture emits a bare `{ type: 'button'
 * }` schema node and lets the renderer apply the prestyled defaults. A schema author who writes `{
 * type: 'button', text: 'Save' }` gets the SAME design as this fixture row.
 *
 * Fixture-vocabulary → schema-vocabulary mapping:
 *   primary   → variant: 'default'
 *   secondary → variant: 'secondary'
 *   ghost     → variant: 'ghost'
 *   sm        → size:    'sm'
 *   base      → size:    'default'
 *   lg        → size:    'lg'
 */
const FIXTURE_TO_SCHEMA_VARIANT = {
  primary: 'default',
  secondary: 'secondary',
  ghost: 'ghost',
} as const
const FIXTURE_TO_SCHEMA_SIZE = { sm: 'sm', base: 'default', lg: 'lg' } as const

const uiKitButton = (
  label: string,
  variant: 'primary' | 'secondary' | 'ghost',
  size: 'sm' | 'base' | 'lg',
  state: 'default' | 'disabled' | 'loading' = 'default'
): ComponentNode => ({
  type: 'button',
  content: state === 'loading' ? `${label}…` : label,
  variant: FIXTURE_TO_SCHEMA_VARIANT[variant],
  size: FIXTURE_TO_SCHEMA_SIZE[size],
  loading: state === 'loading',
  props: state === 'disabled' ? { disabled: true } : {},
})

const uiKitInput = (
  type: string,
  value: string,
  state: 'default' | 'error' | 'disabled' | 'readonly' = 'default'
): ComponentNode => {
  // DEC-026: the production `input` renderer ships the prestyled-by-default
  // recipe (rounded border, surface fill, focus ring, state-driven coloring),
  // so this fixture emits BARE schema and lets the dispatcher compose the
  // className via `computeInputDefaultClasses`. State is communicated through
  // native HTML attributes the input schema already permits (`disabled`,
  // `readOnly`, `aria-invalid`) — see `deriveInputState` in
  // `interactive-components.ts`.
  const stateProps: Record<string, unknown> = {
    defaultValue: value,
    placeholder: `${type} (${state})`,
  }
  if (state === 'disabled') stateProps['disabled'] = true
  if (state === 'readonly') stateProps['readOnly'] = true
  if (state === 'error') stateProps['aria-invalid'] = true
  return {
    type: 'container',
    props: { className: 'flex flex-col gap-1' },
    children: [
      {
        type: 'text',
        element: 'span',
        content: `${type} (${state})`,
        props: { className: 'text-xs font-mono text-muted-foreground' },
      },
      {
        type: 'input',
        // `inputType` is the schema's HTML input-type discriminator
        // (`text` | `email` | `password` | `number` | `tel` | `url` | `search`).
        inputType: type === 'title' ? 'text' : type,
        props: stateProps,
      },
      ...(state === 'error'
        ? [
            {
              type: 'text',
              element: 'span',
              content: 'Required field',
              props: { className: 'text-xs text-destructive' },
            } as ComponentNode,
          ]
        : []),
    ],
  }
}

const uiKitSelectTrigger = (label: string, value: string, withSearch = false): ComponentNode => {
  // DEC-026: the production `select` island ships the prestyled-by-default
  // recipe (rounded surface trigger, focus ring, popup elevation, data-state
  // variants) via `select-default-classes.ts`, so this fixture emits BARE
  // schema and lets the island compose the className. `withSearch` draws a
  // `combobox`, which the same island renders on the Combobox primitives. Options shape is the platform `OptionsSchema` (label/value).
  const options = [
    { label: value, value: value.toLowerCase().replace(/\s+/g, '-') },
    { label: 'Option B', value: 'option-b' },
    { label: 'Option C', value: 'option-c' },
  ]
  return {
    type: 'container',
    props: { className: 'flex flex-col gap-1' },
    children: [
      {
        type: 'text',
        element: 'span',
        content: label,
        props: { className: 'text-xs font-mono text-muted-foreground' },
      },
      {
        type: withSearch ? 'combobox' : 'select',
        options,
        defaultValue: options[0]?.value,
        searchPlaceholder: withSearch ? 'Search…' : undefined,
        props: { 'aria-label': label },
      } as ComponentNode,
    ],
  }
}

const uiKitCheckbox = (
  label: string,
  state: 'unchecked' | 'checked' | 'indeterminate' | 'disabled'
): ComponentNode => {
  const glyph = state === 'checked' ? '☑' : state === 'indeterminate' ? '⊟' : '☐'
  const glyphClass =
    state === 'disabled'
      ? 'text-muted-foreground opacity-50 text-lg'
      : state === 'unchecked'
        ? 'text-muted-foreground text-lg'
        : 'text-primary text-lg'
  return {
    type: 'container',
    props: { className: 'flex items-center gap-2' },
    children: [
      {
        type: 'text',
        element: 'span',
        content: glyph,
        props: { className: glyphClass },
      },
      {
        type: 'text',
        element: 'span',
        content: `${label} (${state})`,
        props: { className: 'text-sm text-foreground' },
      },
    ],
  }
}

const uiKitSwitch = (label: string, on: boolean): ComponentNode =>
  // DEC-026: the production `switch` island ships the prestyled-by-default
  // track + thumb recipe (rounded full pill, primary-color fill on checked,
  // smooth thumb slide) via `toggle-default-classes.ts`, so this fixture
  // emits BARE schema and lets the island compose the className. `checked`
  // is the schema-level boolean per switch.ts.
  ({
    type: 'switch',
    checked: on,
    // `label` is read from `props` (`rawProps?.label` in the switch island
    // dispatcher); `switch.ts` declares no component-level `label`.
    props: { 'aria-label': label, label },
  }) as ComponentNode

// DEC-026: the production `slider` island ships its track + range + thumb
// recipe prestyled by default (`slider-default-classes.ts`, beside the
// island). The production schema supports only
// single-value sliders (no range axis); both rows render single-thumb
// sliders at different default values for visual variety in the snapshot.
const uiKitSlider = (label: string, defaultValue: number): ComponentNode =>
  ({
    type: 'slider',
    min: 0,
    max: 100,
    step: 1,
    defaultValue,
    showValue: true,
    // `label` is read from `props` (`rawProps?.label` in the slider island
    // dispatcher); `slider.ts` declares no component-level `label`.
    props: { 'aria-label': label, label },
  }) as ComponentNode

// DEC-026: the production `number-input` island ships prestyled by default
// as shadcn/ui's Field around one Input Group — a ghost decrement button, the
// number, a ghost increment button (`input-group-default-classes.ts`). Schema-level
// `defaultValue` is a number per number-input.ts.
const uiKitNumberInput = (label: string, value: number): ComponentNode =>
  ({
    type: 'number-input',
    defaultValue: value,
    showStepper: true,
    // `label` is read from `props` (`rawProps['label']`); `number-input.ts`
    // declares no component-level `label`.
    props: { 'aria-label': label, label },
  }) as ComponentNode

// DEC-026: the production `date-picker` island ships the prestyled-by-default
// recipe (bordered raised surface trigger, focus-visible ring, calendar popup
// chrome) via `date-default-classes.ts`, so the fixture emits BARE schema. The
// dispatcher reads `label` + `placeholder` from `props` (see
// `interactive-components.ts`), so they sit there rather than at the top level.
// The trigger collapses to "label — placeholder" via the island's
// `triggerLabel` composition so the closed state still hints at what gets
// picked.
const uiKitDatePickerClosed = (label: string, placeholder: string): ComponentNode => ({
  type: 'container',
  props: { className: 'flex flex-col gap-1' },
  children: [
    {
      type: 'text',
      element: 'span',
      content: label,
      props: { className: 'text-xs font-mono text-muted-foreground' },
    },
    {
      type: 'date-picker',
      props: { label, placeholder, 'aria-label': label },
    } as ComponentNode,
  ],
})

// Cluster builders. Each composes the prebuilt component-library shapes
// against the v1 token cascade using className-painted primitives (the same
// approach used in the scenes above).

const uiKitButtonsCluster = (): ComponentNode => {
  // Primary/secondary/ghost × sm/base/lg + 1 disabled + 1 loading row.
  const variants: ReadonlyArray<'primary' | 'secondary' | 'ghost'> = [
    'primary',
    'secondary',
    'ghost',
  ]
  const sizes: ReadonlyArray<'sm' | 'base' | 'lg'> = ['sm', 'base', 'lg']
  return uiKitCluster('ui-kit-buttons', 'Buttons', [
    {
      type: 'container',
      props: { className: 'flex flex-col gap-3' },
      children: [
        ...sizes.map((size) => ({
          type: 'container',
          props: { className: 'flex items-center gap-3' },
          children: variants.map((v) => uiKitButton(`${v} ${size}`, v, size)),
        })),
        {
          type: 'container',
          props: { className: 'flex items-center gap-3 mt-2 pt-2 border-t border-border' },
          children: [
            uiKitButton('disabled', 'primary', 'base', 'disabled'),
            uiKitButton('loading', 'primary', 'base', 'loading'),
            uiKitButton('disabled', 'secondary', 'base', 'disabled'),
            uiKitButton('disabled', 'ghost', 'base', 'disabled'),
          ],
        },
      ],
    },
  ])
}

const uiKitInputsCluster = (): ComponentNode =>
  uiKitCluster('ui-kit-inputs', 'Inputs', [
    {
      type: 'container',
      props: { className: 'grid grid-cols-2 gap-4' },
      children: [
        uiKitInput('text', 'Alex Doe'),
        uiKitInput('email', 'alex@example.com'),
        uiKitInput('number', '42'),
        uiKitInput('password', '••••••••'),
        uiKitInput('search', 'project ideas'),
        uiKitInput('text', 'invalid value', 'error'),
        uiKitInput('text', 'cannot edit', 'disabled'),
        uiKitInput('text', 'read-only', 'readonly'),
      ],
    },
  ])

const uiKitSelectsCluster = (): ComponentNode =>
  uiKitCluster('ui-kit-selects', 'Selects', [
    {
      type: 'container',
      props: { className: 'grid grid-cols-3 gap-4' },
      children: [
        uiKitSelectTrigger('select', 'Choose plan'),
        uiKitSelectTrigger('searchable-select', 'Choose tag', true),
        uiKitSelectTrigger('plain select', 'Filter status'),
      ],
    },
  ])

const uiKitTogglesCluster = (): ComponentNode =>
  uiKitCluster('ui-kit-toggles', 'Toggles', [
    {
      type: 'container',
      props: { className: 'flex flex-col gap-4' },
      children: [
        // Row 1: checkbox states (4)
        {
          type: 'container',
          props: { className: 'flex flex-wrap items-center gap-6' },
          children: [
            uiKitCheckbox('Option 1', 'unchecked'),
            uiKitCheckbox('Option 2', 'checked'),
            uiKitCheckbox('Option 3', 'indeterminate'),
            uiKitCheckbox('Option 4', 'disabled'),
          ],
        },
        // Row 2: radio group (3 items, second selected)
        {
          type: 'container',
          props: { className: 'flex items-center gap-6' },
          children: [
            {
              type: 'container',
              props: { className: 'flex items-center gap-2' },
              children: [
                {
                  type: 'text',
                  element: 'span',
                  content: '○',
                  props: { className: 'text-muted-foreground text-lg' },
                },
                {
                  type: 'text',
                  element: 'span',
                  content: 'Radio A',
                  props: { className: 'text-sm text-foreground' },
                },
              ],
            },
            {
              type: 'container',
              props: { className: 'flex items-center gap-2' },
              children: [
                {
                  type: 'text',
                  element: 'span',
                  content: '◉',
                  props: { className: 'text-primary text-lg' },
                },
                {
                  type: 'text',
                  element: 'span',
                  content: 'Radio B (selected)',
                  props: { className: 'text-sm text-foreground' },
                },
              ],
            },
            {
              type: 'container',
              props: { className: 'flex items-center gap-2' },
              children: [
                {
                  type: 'text',
                  element: 'span',
                  content: '○',
                  props: { className: 'text-muted-foreground text-lg' },
                },
                {
                  type: 'text',
                  element: 'span',
                  content: 'Radio C',
                  props: { className: 'text-sm text-foreground' },
                },
              ],
            },
          ],
        },
        // Row 3: switch (on/off)
        {
          type: 'container',
          props: { className: 'flex items-center gap-6' },
          children: [uiKitSwitch('Switch on', true), uiKitSwitch('Switch off', false)],
        },
        // Row 4: toggle + toggle-group — DEC-026: production `toggle` and
        // `toggle-group` islands ship the prestyled-by-default recipes
        // (rounded surface, focus ring, primary-subtle pressed state) via
        // `toggle-default-classes.ts`, so this fixture emits BARE schema.
        // The `toggle` defaults to pressed=true for visual variety; the
        // `toggle-group` defaults to the first item selected.
        {
          type: 'container',
          props: { className: 'flex items-center gap-6' },
          children: [
            {
              type: 'toggle',
              pressed: true,
              // The toggle island reads its label from `props.content`;
              // `toggle.ts` declares no component-level `content`.
              props: { 'aria-label': 'Toggle', content: 'Toggle' },
            } as ComponentNode,
            {
              type: 'toggle-group',
              toggleType: 'single',
              options: [
                { label: 'Left', value: 'left' },
                { label: 'Middle', value: 'middle' },
                { label: 'Right', value: 'right' },
              ],
              // `toggle-group.ts` declares no `defaultValue`; the island
              // reads it from `props`.
              props: { 'aria-label': 'Alignment', defaultValue: ['left'] },
            } as ComponentNode,
          ],
        },
      ],
    },
  ])

const uiKitNumericCluster = (): ComponentNode =>
  uiKitCluster('ui-kit-numeric', 'Numeric', [
    {
      type: 'container',
      props: { className: 'flex flex-col gap-6' },
      children: [
        uiKitSlider('slider (single — 35%)', 35),
        uiKitSlider('slider (single — 70%)', 70),
        {
          type: 'container',
          props: { className: 'flex items-center gap-6' },
          children: [uiKitNumberInput('quantity', 4), uiKitNumberInput('zoom %', 125)],
        },
      ],
    },
  ])

const uiKitDateCluster = (): ComponentNode =>
  uiKitCluster('ui-kit-date', 'Date pickers', [
    {
      type: 'container',
      props: { className: 'grid grid-cols-2 gap-4' },
      children: [
        uiKitDatePickerClosed('start date', 'Pick a start date'),
        uiKitDatePickerClosed('end date', 'Pick an end date'),
      ],
    },
  ])

// ─── Overlay sub-component renderers ─────────────────────────────────────────
// Floating components are rendered "as if open" inside their cluster so each
// captures its distinctive shape. This is intentionally static (no actual
// floating positioning) — the prebuilt library's real positioning lives in
// the per-family component-types specs.

// DEC-026: the production `dialog` island ships the prestyled-by-default
// centered-modal recipe (shadow-xl elevation, scrim backdrop, fade+scale
// enter/exit) via `overlay-default-classes.ts`, so this fixture emits BARE
// schema and lets the dispatcher route to the dialog island. The dialog
// opens by default into a portal on document.body, so the testid'd wrapper
// captures only the label — the live dialog chrome renders outside the
// cluster cell. This is the conscious trade for routing real schema; the design recipe is verified
// via the helper unit tests.
const uiKitOverlayDialog = (): ComponentNode => ({
  type: 'container',
  props: { 'data-testid': 'ui-kit-overlays-dialog', className: 'flex flex-col gap-2 mb-3' },
  children: [
    {
      type: 'text',
      element: 'span',
      content: 'dialog',
      props: { className: 'text-xs font-mono text-muted-foreground' },
    },
    {
      type: 'dialog',
      title: 'Save changes?',
      description: 'Unsaved changes will be lost if you continue without saving.',
    } as ComponentNode,
  ],
})

// DEC-026: the production `alert-dialog` island ships the prestyled-by-default
// destructive-accent variant of the dialog recipe (error-border tone signaling
// the action is non-reversible) via `overlay-default-classes.ts`. Bare-schema
// equivalent: `type: 'alert-dialog'` with `cancelLabel` and `confirmLabel`
// per the schema. Same portal-rendering caveat as the regular dialog.
const uiKitOverlayAlertDialog = (): ComponentNode => ({
  type: 'container',
  props: {
    'data-testid': 'ui-kit-overlays-alert-dialog',
    className: 'flex flex-col gap-2 mb-3',
  },
  children: [
    {
      type: 'text',
      element: 'span',
      content: 'alert-dialog',
      props: { className: 'text-xs font-mono text-muted-foreground' },
    },
    {
      type: 'alert-dialog',
      // `title`/`description` are read from `props` (`buildAlertDialogProps`);
      // only `cancelLabel`/`confirmLabel` are component-level schema fields.
      props: { title: 'Delete this record?', description: 'This action cannot be undone.' },
      cancelLabel: 'Cancel',
      confirmLabel: 'Delete',
    } as ComponentNode,
  ],
})

// DEC-026: the production `drawer` island ships the prestyled-by-default
// side-anchored slide-in recipe (`drawerSide` axis: left/right/top/bottom,
// `drawerSize` axis: sm/md/lg/full) via `overlay-default-classes.ts`. Bare
// schema: `type: 'drawer'` with optional `drawerSide` + `drawerSize`. Same
// portal caveat as dialog.
const uiKitOverlayDrawer = (): ComponentNode => ({
  type: 'container',
  props: { 'data-testid': 'ui-kit-overlays-drawer', className: 'flex flex-col gap-2 mb-3' },
  children: [
    {
      type: 'text',
      element: 'span',
      content: 'drawer (right-side)',
      props: { className: 'text-xs font-mono text-muted-foreground' },
    },
    {
      type: 'sheet',
      // `title` is read from `props`; `drawer.ts` declares only `id`,
      // `drawerSide` and `drawerSize` at the component level.
      props: { title: 'Filters' },
      drawerSide: 'right',
      drawerSize: 'md',
    } as ComponentNode,
  ],
})

// DEC-026: the production `popover` island ships the prestyled-by-default
// anchored floating recipe (w-72 panel, shadow-lg elevation, scale+fade enter
// /exit) via `overlay-default-classes.ts`. The popover renders its closed
// trigger inline (the SSR placeholder is a disabled button so the cluster
// cell shows the trigger chrome), and the popup itself portals on click.
const uiKitOverlayPopover = (): ComponentNode => ({
  type: 'container',
  props: { 'data-testid': 'ui-kit-overlays-popover', className: 'flex flex-col gap-2 mb-3' },
  children: [
    {
      type: 'text',
      element: 'span',
      content: 'popover',
      props: { className: 'text-xs font-mono text-muted-foreground' },
    },
    {
      type: 'popover',
      // `title`/`description` are read from `props`; `popover.ts` declares
      // only `floatingSide`/`floatingAlign` beside the shared field modules.
      props: {
        title: 'Quick note',
        description: 'Inline help anchored to the trigger element above.',
      },
      children: [
        {
          type: 'button',
          content: 'Open popover',
          variant: 'secondary',
          size: 'default',
        } as ComponentNode,
      ],
    } as ComponentNode,
  ],
})

// DEC-026: the production `tooltip` island ships the prestyled-by-default
// inverted-tone small label recipe (xs text, fg surface on light theme, fade
// enter/exit) via `overlay-default-classes.ts`. Trigger renders inline; popup
// portals on hover/focus.
const uiKitOverlayTooltip = (): ComponentNode => ({
  type: 'container',
  props: { 'data-testid': 'ui-kit-overlays-tooltip', className: 'flex flex-col gap-2 mb-3' },
  children: [
    {
      type: 'text',
      element: 'span',
      content: 'tooltip',
      props: { className: 'text-xs font-mono text-muted-foreground' },
    },
    {
      type: 'tooltip',
      tooltipContent: 'Helpful hint about the trigger',
      children: [
        {
          type: 'text',
          element: 'span',
          content: 'Trigger',
          props: { className: 'text-sm' },
        },
      ],
    } as ComponentNode,
  ],
})

// DEC-026: the production `dropdown-menu` island ships the prestyled-by-default
// anchored menu recipe (min-w-48 panel, py-1 padding, separator dividers,
// destructive-variant items in error palette) via `overlay-default-classes.ts`.
// Trigger button renders inline (SSR placeholder is a disabled button so the
// cluster cell shows the trigger chrome); the menu popup portals on click.
const uiKitOverlayMenu = (): ComponentNode => ({
  type: 'container',
  props: { 'data-testid': 'ui-kit-overlays-menu', className: 'flex flex-col gap-2 mb-3' },
  children: [
    {
      type: 'text',
      element: 'span',
      content: 'menu',
      props: { className: 'text-xs font-mono text-muted-foreground' },
    },
    {
      type: 'dropdown-menu',
      triggerLabel: 'Actions',
      menuItems: [
        { label: 'Open' },
        { label: 'Duplicate' },
        { label: 'Rename' },
        { separator: true },
        { label: 'Delete', variant: 'destructive' },
      ],
    } as ComponentNode,
  ],
})

const uiKitOverlaysCluster = (): ComponentNode =>
  uiKitCluster('ui-kit-overlays', 'Overlays', [
    {
      type: 'container',
      props: { className: 'grid grid-cols-2 gap-6' },
      children: [
        uiKitOverlayDialog(),
        uiKitOverlayAlertDialog(),
        uiKitOverlayDrawer(),
        uiKitOverlayPopover(),
        uiKitOverlayTooltip(),
        uiKitOverlayMenu(),
      ],
    },
  ])

// DEC-026: the production `tabs` island ships the prestyled-by-default tab
// strip recipe (muted-tone idle tabs, primary-tone underline indicator under
// the selected tab, animated transitions) via `disclosure-default-classes.ts`.
// Bare-schema form: `{ type: 'tabs', defaultTab, panels: [{ id, label, body },
// ...] }`. The strip is DATA on the parent, and `buildTabsItems` in `island-form-components.tsx`
// maps
// each entry into the island's `items` shape.
const uiKitDisclosureTabs = (): ComponentNode => ({
  type: 'container',
  props: { className: 'flex flex-col gap-2' },
  children: [
    {
      type: 'text',
      element: 'span',
      content: 'tabs',
      props: { className: 'text-xs font-mono text-muted-foreground' },
    },
    {
      type: 'tabs',
      defaultTab: 'activity',
      panels: [
        { id: 'overview', label: 'Overview', body: 'Overview content panel.' },
        {
          id: 'activity',
          label: 'Activity',
          body: 'Activity content panel — 12 events this week.',
        },
        { id: 'settings', label: 'Settings', body: 'Settings content panel.' },
      ],
    },
  ],
})

// DEC-026: the production `accordion` island ships the prestyled-by-default
// collapsible-panel recipe (rounded-lg shell, per-item dividers, bg-subtle
// highlight on hover/open, chevron icon rotating via `data-[open]:rotate-180`)
// via `disclosure-default-classes.ts`. Bare-schema form:
// `{ type: 'accordion', defaultOpen: ['<id>'], children: [{ type:
// 'container', props: { id }, content: { title, body } }, ...] }`. The
// renderer maps each child container into the island's `items` shape (see
// `buildAccordionItems` in `island-form-components.tsx`) — accordion items
// don't have a dedicated `accordion-item` schema literal; the renderer reads
// `id` from `props` and `title` + `body` from a structured `content` object.
const uiKitDisclosureAccordion = (): ComponentNode => ({
  type: 'container',
  props: { className: 'flex flex-col gap-2 mt-4' },
  children: [
    {
      type: 'text',
      element: 'span',
      content: 'accordion (item 2 expanded)',
      props: { className: 'text-xs font-mono text-muted-foreground' },
    },
    {
      type: 'accordion',
      accordionType: 'single',
      defaultOpen: ['billing'],
      children: [
        {
          type: 'container',
          props: { id: 'included' },
          content: {
            title: 'What is included?',
            body: 'All features in the standard plan, plus priority support.',
          },
        },
        {
          type: 'container',
          props: { id: 'billing' },
          content: {
            title: 'How does billing work?',
            body: 'Billing happens monthly on the day you signed up. Invoices are sent by email.',
          },
        },
        {
          type: 'container',
          props: { id: 'cancel' },
          content: {
            title: 'Can I cancel anytime?',
            body: 'Yes — cancellation takes effect at the end of the current billing cycle.',
          },
        },
      ],
    } as unknown as ComponentNode,
  ],
})

const uiKitDisclosureCluster = (): ComponentNode =>
  uiKitCluster('ui-kit-disclosure', 'Disclosure', [
    uiKitDisclosureTabs(),
    uiKitDisclosureAccordion(),
  ])

// DEC-026: the production `badge`, `alert`, and `skeleton` renderers ship
// the prestyled-by-default feedback recipes (pill chrome + variant tones for
// badge; bg-tinted + matching-border for alert; bg-subtle + animate-pulse +
// variant radius for skeleton; primary-tone fill + bg-subtle track for
// progress) via `feedback-default-classes.ts`. The fixture authors the bare
// schema form for each surface — `{ type: 'badge', content: 'New' }`,
// `{ type: 'alert', alertVariant: 'success', content: '...' }`, etc. — so
// the visual identity comes entirely from the production renderer.
const uiKitFeedbackCluster = (): ComponentNode =>
  uiKitCluster('ui-kit-feedback', 'Feedback', [
    // Badges row — four `badgeVariant` tones + a status-mode indicator
    {
      type: 'container',
      props: { className: 'flex flex-col gap-2' },
      children: [
        {
          type: 'text',
          element: 'span',
          content: 'badges',
          props: { className: 'text-xs font-mono text-muted-foreground' },
        },
        {
          type: 'container',
          props: { className: 'flex flex-wrap items-center gap-2' },
          children: [
            { type: 'badge', content: 'New' } as unknown as ComponentNode,
            {
              type: 'badge',
              badgeVariant: 'secondary',
              content: 'Active',
            } as unknown as ComponentNode,
            {
              type: 'badge',
              badgeVariant: 'outline',
              content: 'Archived',
            } as unknown as ComponentNode,
            {
              type: 'badge',
              badgeVariant: 'destructive',
              content: 'Overdue',
            } as unknown as ComponentNode,
            {
              type: 'badge',
              variant: 'status',
              status: 'Online',
              statusColor: 'green',
            } as unknown as ComponentNode,
          ],
        },
      ],
    },
    // Alerts (4 semantic variants stacked) — bare schema; production renderer
    // paints the tinted-bg / matching-fg / matching-border tone triple.
    {
      type: 'container',
      props: { className: 'flex flex-col gap-2 mt-2' },
      children: [
        {
          type: 'text',
          element: 'span',
          content: 'alerts',
          props: { className: 'text-xs font-mono text-muted-foreground' },
        },
        {
          type: 'alert',
          alertVariant: 'info',
          content: 'Informational message about a recent change.',
        } as unknown as ComponentNode,
        {
          type: 'alert',
          alertVariant: 'success',
          content: 'Your settings have been saved.',
        } as unknown as ComponentNode,
        {
          type: 'alert',
          alertVariant: 'warning',
          content: 'You are about to hit your monthly quota.',
        } as unknown as ComponentNode,
        {
          type: 'alert',
          alertVariant: 'destructive',
          content: 'Could not save: server returned a 500 response.',
        } as unknown as ComponentNode,
      ],
    },
    // Skeleton + progress + comment-count — bare-schema skeletons (3 text
    // bars) + bare-schema progress (linear, 65%) + a painted comment-count
    // span (no `comment-count` schema component in this composition).
    {
      type: 'container',
      props: { className: 'flex flex-col gap-2 mt-2' },
      children: [
        {
          type: 'text',
          element: 'span',
          content: 'skeleton + progress + comment-count',
          props: { className: 'text-xs font-mono text-muted-foreground' },
        },
        {
          type: 'container',
          props: { className: 'flex items-center gap-6' },
          children: [
            // Skeleton rows — three text-variant skeletons of varying widths
            {
              type: 'container',
              props: { className: 'flex flex-col gap-2 flex-1' },
              children: [
                {
                  type: 'skeleton',
                  skeletonHeight: '0.75rem',
                  skeletonWidth: '100%',
                } as unknown as ComponentNode,
                {
                  type: 'skeleton',
                  skeletonHeight: '0.75rem',
                  skeletonWidth: '66%',
                } as unknown as ComponentNode,
                {
                  type: 'skeleton',
                  skeletonHeight: '0.75rem',
                  skeletonWidth: '83%',
                } as unknown as ComponentNode,
              ],
            },
            // Progress — linear variant at 65% with label
            {
              type: 'container',
              props: { className: 'flex flex-col gap-1 w-40' },
              children: [
                {
                  type: 'progress',
                  progressValue: 65,
                  progressMax: 100,
                  progressVariant: 'bar',
                  size: 'default',
                  showLabel: true,
                } as unknown as ComponentNode,
              ],
            },
            // Comment-count — painted span composition (no schema component)
            {
              type: 'container',
              props: { className: 'flex items-center gap-1' },
              children: [
                {
                  type: 'text',
                  element: 'span',
                  content: '💬',
                  props: { className: 'text-muted-foreground' },
                },
                {
                  type: 'text',
                  element: 'span',
                  content: '24 comments',
                  props: { className: 'text-sm text-foreground' },
                },
              ],
            },
          ],
        },
      ],
    },
  ])

const uiKitDataTable = (): ComponentNode => ({
  type: 'container',
  props: { 'data-testid': 'ui-kit-data-table', className: 'flex flex-col gap-2 mb-3' },
  children: [
    {
      type: 'text',
      element: 'span',
      content: 'table (header + 3 rows; row 2 selected)',
      props: { className: 'text-xs font-mono text-muted-foreground' },
    },
    // DEC-026: the shell, header, row and status-pill chrome is spelled
    // inline here.
    {
      type: 'container',
      props: {
        className: 'overflow-hidden bg-card border border-border rounded-[var(--radius-md,0.5rem)]',
      },
      children: [
        {
          type: 'container',
          props: {
            className: `grid grid-cols-4 gap-2 px-2 text-xs font-medium text-left border-b border-border text-foreground overflow-hidden text-ellipsis whitespace-nowrap py-(--sv-density-row-y)`,
          },
          children: [
            { type: 'text', element: 'span', content: 'Name', props: { className: '' } },
            { type: 'text', element: 'span', content: 'Status', props: { className: '' } },
            { type: 'text', element: 'span', content: 'Owner', props: { className: '' } },
            {
              type: 'text',
              element: 'span',
              content: 'Updated',
              props: { className: 'text-right' },
            },
          ],
        },
        {
          type: 'container',
          props: {
            className: `grid grid-cols-4 gap-2 px-2 py-(--sv-density-row-y) text-sm text-[var(--foreground,oklch(0.145_0_0))] border-b border-[var(--border,oklch(0.922_0_0))]`,
          },
          children: [
            {
              type: 'text',
              element: 'span',
              content: 'Project Apollo',
              props: { className: '' },
            },
            {
              type: 'text',
              element: 'span',
              content: 'Active',
              props: {
                className:
                  'inline-flex items-center w-fit px-2 py-0.5 text-xs font-medium rounded-[var(--radius-sm,0.375rem)] bg-[var(--sv-success-bg,oklch(0.925_0_0))] text-[var(--sv-success-fg,oklch(0.45_0_0))]',
              },
            },
            {
              type: 'text',
              element: 'span',
              content: 'Alex',
              props: { className: 'text-muted-foreground' },
            },
            {
              type: 'text',
              element: 'span',
              content: '2h ago',
              props: { className: 'text-right text-muted-foreground' },
            },
          ],
        },
        {
          type: 'container',
          props: {
            className: `grid grid-cols-4 gap-2 px-2 py-(--sv-density-row-y) text-sm text-[var(--foreground,oklch(0.145_0_0))] border-b border-[var(--border,oklch(0.922_0_0))] bg-[var(--sv-primary-subtle,oklch(0.965_0_0))]`,
          },
          children: [
            {
              type: 'text',
              element: 'span',
              content: 'Project Banshee',
              props: { className: 'font-medium' },
            },
            {
              type: 'text',
              element: 'span',
              content: 'Pending',
              props: {
                className:
                  'inline-flex items-center w-fit px-2 py-0.5 text-xs font-medium rounded-[var(--radius-sm,0.375rem)] bg-[var(--sv-warning-bg,oklch(0.965_0_0))] text-[var(--sv-warning-fg,oklch(0.45_0_0))]',
              },
            },
            {
              type: 'text',
              element: 'span',
              content: 'Riley',
              props: { className: 'text-muted-foreground' },
            },
            {
              type: 'text',
              element: 'span',
              content: '1d ago',
              props: { className: 'text-right text-muted-foreground' },
            },
          ],
        },
        {
          type: 'container',
          props: {
            className: `grid grid-cols-4 gap-2 px-2 py-(--sv-density-row-y) text-sm text-[var(--foreground,oklch(0.145_0_0))]`,
          },
          children: [
            {
              type: 'text',
              element: 'span',
              content: 'Project Cobalt',
              props: { className: '' },
            },
            {
              type: 'text',
              element: 'span',
              content: 'Archived',
              props: {
                className:
                  'inline-flex items-center w-fit px-2 py-0.5 text-xs font-medium rounded-[var(--radius-sm,0.375rem)] bg-[var(--muted,oklch(0.97_0_0))] text-[var(--muted-foreground,oklch(0.556_0_0))] border border-[var(--border,oklch(0.922_0_0))]',
              },
            },
            {
              type: 'text',
              element: 'span',
              content: 'Sam',
              props: { className: 'text-muted-foreground' },
            },
            {
              type: 'text',
              element: 'span',
              content: '3d ago',
              props: { className: 'text-right text-muted-foreground' },
            },
          ],
        },
      ],
    },
  ],
})

const uiKitKanban = (): ComponentNode => ({
  type: 'container',
  props: { 'data-testid': 'ui-kit-data-kanban', className: 'flex flex-col gap-2 mb-3' },
  children: [
    {
      type: 'text',
      element: 'span',
      content: 'kanban (2 cols × 2 cards)',
      props: { className: 'text-xs font-mono text-muted-foreground' },
    },
    {
      type: 'container',
      props: { className: 'grid grid-cols-2 gap-4' },
      children: [
        {
          type: 'container',
          props: {
            // DEC-026: kanban column chrome painted via helper for var-fallback.
            className: computeKanbanColumnClasses(),
          },
          children: [
            {
              type: 'text',
              element: 'span',
              content: 'To do',
              props: {
                className:
                  'text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-1',
              },
            },
            {
              type: 'card',
              props: {
                // DEC-026: kanban card chrome painted via helper for var-fallback.
                className: computeKanbanCardClasses(),
              },
              children: [
                {
                  type: 'text',
                  element: 'span',
                  content: 'Wire login form',
                  props: { className: 'block' },
                },
                {
                  type: 'text',
                  element: 'span',
                  content: '#123 · alex',
                  props: { className: 'block text-xs text-muted-foreground mt-1' },
                },
              ],
            },
            {
              type: 'card',
              props: {
                // DEC-026: kanban card chrome painted via helper for var-fallback.
                className: computeKanbanCardClasses(),
              },
              children: [
                {
                  type: 'text',
                  element: 'span',
                  content: 'Review PR #456',
                  props: { className: 'block' },
                },
                {
                  type: 'text',
                  element: 'span',
                  content: '#456 · riley',
                  props: { className: 'block text-xs text-muted-foreground mt-1' },
                },
              ],
            },
          ],
        },
        {
          type: 'container',
          props: {
            // DEC-026: kanban column chrome painted via helper for var-fallback.
            className: computeKanbanColumnClasses(),
          },
          children: [
            {
              type: 'text',
              element: 'span',
              content: 'In progress',
              props: {
                className:
                  'text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-1',
              },
            },
            {
              type: 'card',
              props: {
                // DEC-026: kanban card chrome painted via helper for var-fallback.
                className: computeKanbanCardClasses(),
              },
              children: [
                {
                  type: 'text',
                  element: 'span',
                  content: 'Ship dark-mode toggle',
                  props: { className: 'block' },
                },
                {
                  type: 'text',
                  element: 'span',
                  content: '#789 · sam',
                  props: { className: 'block text-xs text-muted-foreground mt-1' },
                },
              ],
            },
            {
              type: 'card',
              props: {
                // DEC-026: kanban card chrome painted via helper for var-fallback.
                className: computeKanbanCardClasses(),
              },
              children: [
                {
                  type: 'text',
                  element: 'span',
                  content: 'Migrate auth schema',
                  props: { className: 'block' },
                },
                {
                  type: 'text',
                  element: 'span',
                  content: '#012 · alex',
                  props: { className: 'block text-xs text-muted-foreground mt-1' },
                },
              ],
            },
          ],
        },
      ],
    },
  ],
})

const uiKitChart = (): ComponentNode => {
  // Simple bar chart — 5 bars with varying heights painted via inline style.
  const bars = [
    { label: 'Mon', height: 40 },
    { label: 'Tue', height: 65 },
    { label: 'Wed', height: 80 },
    { label: 'Thu', height: 55 },
    { label: 'Fri', height: 90 },
  ]
  return {
    type: 'container',
    props: { 'data-testid': 'ui-kit-data-chart', className: 'flex flex-col gap-2 mb-3' },
    children: [
      {
        type: 'text',
        element: 'span',
        content: 'chart (simple bar — weekly active users)',
        props: { className: 'text-xs font-mono text-muted-foreground' },
      },
      {
        type: 'container',
        props: {
          // DEC-026: chart shell painted via helper for var-fallback. The
          // `flex items-end gap-2 h-32` composition stays raw — it's the
          // bar-chart layout, not the surface chrome.
          className: `${computeChartShellClasses()} flex items-end gap-2 h-32`,
        },
        children: bars.map((bar) => ({
          type: 'container',
          props: { className: 'flex flex-col items-center gap-1 flex-1' },
          children: [
            {
              type: 'container',
              props: {
                className: 'w-full rounded-t bg-primary',
                style: `height: ${bar.height}%`,
              },
            },
            {
              type: 'text',
              element: 'span',
              content: bar.label,
              props: { className: 'text-xs font-mono text-muted-foreground' },
            },
          ],
        })),
      },
    ],
  }
}

const uiKitDataCluster = (): ComponentNode =>
  uiKitCluster('ui-kit-data', 'Data displays', [uiKitDataTable(), uiKitKanban(), uiKitChart()])

const uiKitLayoutCluster = (): ComponentNode =>
  uiKitCluster('ui-kit-layout', 'Layout', [
    // Card — DEC-026 prestyled: bare `{ type: 'card' }` carries border + bg
    // + radius + shadow + p-4 + flex-col + gap-2 by default; no painted-span
    // recipe needed at the fixture level.
    {
      type: 'container',
      props: { className: 'flex flex-col gap-2' },
      children: [
        {
          type: 'text',
          element: 'span',
          content: 'card',
          props: { className: 'text-xs font-mono text-muted-foreground' },
        },
        {
          type: 'card',
          children: [
            {
              type: 'text',
              element: 'h3',
              content: 'Card title',
              props: { className: 'text-base font-semibold text-foreground' },
            },
            {
              type: 'text',
              element: 'p',
              content: 'Card body text — leading-relaxed, foreground-muted color.',
              props: { className: 'text-sm text-muted-foreground leading-relaxed' },
            },
          ],
        },
      ],
    },
    // Separator — DEC-026 prestyled: bare `{ type: 'separator' }` already paints
    // `border-[var(--border,…)]` as the rule color; no fixture painting
    // needed.
    {
      type: 'container',
      props: { className: 'flex flex-col gap-2 mt-3' },
      children: [
        {
          type: 'text',
          element: 'span',
          content: 'separator',
          props: { className: 'text-xs font-mono text-muted-foreground' },
        },
        { type: 'separator' },
      ],
    },
    // Grid (3 cols × 2 rows) — `grid` stays a pure pass-through (gap/col
    // count flow through props); each cell is a bare `card` overriding only
    // the inner padding + alignment for a denser snapshot.
    {
      type: 'container',
      props: { className: 'flex flex-col gap-2 mt-3' },
      children: [
        {
          type: 'text',
          element: 'span',
          content: 'grid (3 × 2)',
          props: { className: 'text-xs font-mono text-muted-foreground' },
        },
        {
          type: 'grid',
          props: { className: 'grid grid-cols-3 gap-3' },
          children: [1, 2, 3, 4, 5, 6].map((n) => ({
            type: 'card',
            props: {
              className: 'p-3 text-sm text-muted-foreground items-center justify-center',
            },
            children: [
              {
                type: 'text',
                element: 'span',
                content: `cell ${n}`,
                props: { className: '' },
              },
            ],
          })),
        },
      ],
    },
    // Container + Scroll-area
    {
      type: 'container',
      props: { className: 'flex flex-col gap-2 mt-3' },
      children: [
        {
          type: 'text',
          element: 'span',
          content: 'container (max-w-md) + scroll-area',
          props: { className: 'text-xs font-mono text-muted-foreground' },
        },
        {
          type: 'container',
          props: {
            className:
              'max-w-md rounded-md border border-border bg-background p-3 h-24 overflow-y-auto',
          },
          children: [
            {
              type: 'text',
              element: 'p',
              content:
                'A constrained-width container surface that scrolls vertically. The scrollbar styling comes from the v1 token cascade — `bg-background` body + `border-border` chrome.',
              props: { className: 'text-sm text-foreground' },
            },
            {
              type: 'text',
              element: 'p',
              content:
                'Second paragraph to push the surface taller than the 6rem height cap so the scroll affordance materialises in the snapshot.',
              props: { className: 'text-sm text-muted-foreground mt-2' },
            },
          ],
        },
      ],
    },
  ])

const uiKitFormsCluster = (): ComponentNode =>
  uiKitCluster('ui-kit-forms', 'Forms', [
    // DEC-026: the production `form` renderer ships the prestyled-by-
    // default form-card chrome (bg + border + radius + shadow + p-5 +
    // flex-col + gap-3) via `forms-default-classes.ts`, so bare
    // `{ type: 'form' }` carries the full surface chrome — no painted-span
    // `container` recipe needed at the fixture level. The `file-upload`
    // renderer's dropZone branch ALSO ships the prestyled dashed-border
    // drop-target stack via the same helper file, so bare `{ type:
    // 'file-upload', dropZone: true }` paints the centered icon + primary
    // copy + hint without fixture-level chrome.
    {
      type: 'container',
      props: { className: 'grid grid-cols-3 gap-4' },
      children: [
        // form (sign-in) — bare schema; production renderer paints the card.
        {
          type: 'form',
          children: [
            {
              type: 'text',
              element: 'h3',
              content: 'Sign in',
              props: { className: 'text-base font-semibold text-foreground' },
            },
            uiKitInput('email', 'alex@example.com'),
            uiKitInput('password', '••••••••'),
            uiKitButton('Sign in', 'primary', 'base'),
            {
              type: 'text',
              element: 'span',
              content: 'Forgot password?',
              props: { className: 'text-xs text-primary text-center' },
            },
          ],
        },
        // form (create record, 3 fields) — bare schema.
        {
          type: 'form',
          children: [
            {
              type: 'text',
              element: 'h3',
              content: 'Create record',
              props: { className: 'text-base font-semibold text-foreground' },
            },
            uiKitInput('title', 'New project'),
            uiKitSelectTrigger('priority', 'Medium'),
            {
              type: 'container',
              props: { className: 'flex flex-col gap-1' },
              children: [
                {
                  type: 'text',
                  element: 'span',
                  content: 'description',
                  props: { className: 'text-xs font-mono text-muted-foreground' },
                },
                {
                  type: 'container',
                  props: {
                    className:
                      'rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground min-h-[3.5rem]',
                  },
                  children: [
                    {
                      type: 'text',
                      element: 'span',
                      content: 'Short description of the project goals.',
                      props: { className: '' },
                    },
                  ],
                },
              ],
            },
            {
              type: 'container',
              props: { className: 'flex justify-end gap-2 mt-1' },
              children: [
                uiKitButton('Cancel', 'secondary', 'base'),
                uiKitButton('Create', 'primary', 'base'),
              ],
            },
          ],
        },
        // form (file-upload section) — outer `form` paints the card; inner
        // `file-upload` with `dropZone: true` paints the dashed dropzone via
        // `renderFileUploadIsland`. The existing-file row stays painted-span
        // because it's a fixture-only mock — the real file-row markup lives
        // inside `FileNameList` in the island, not in the server renderer
        // (see `forms-default-classes.ts` doc-comment for the rationale).
        {
          type: 'form',
          children: [
            {
              type: 'text',
              element: 'h3',
              content: 'Upload',
              props: { className: 'text-base font-semibold text-foreground' },
            },
            {
              type: 'file-upload',
              dropZone: true,
              // `label` is read from `props` (`rawProps['label']`), unlike its
              // `accept`/`dropZone`/`maxFiles` siblings.
              props: { label: 'Drop files here or click to browse' },
            },
            // Existing file row — fixture-only mock (real list shape lives in
            // `FileNameList` inside the island; not a server-renderable surface).
            {
              type: 'container',
              props: {
                className:
                  'flex items-center gap-3 rounded-md border border-border bg-background px-3 py-2',
              },
              children: [
                {
                  type: 'text',
                  element: 'span',
                  content: '📄',
                  props: { className: 'text-muted-foreground' },
                },
                {
                  type: 'container',
                  props: { className: 'flex flex-col flex-1' },
                  children: [
                    {
                      type: 'text',
                      element: 'span',
                      content: 'brief.pdf',
                      props: { className: 'text-sm text-foreground' },
                    },
                    {
                      type: 'text',
                      element: 'span',
                      content: '2.4 MB',
                      props: { className: 'text-xs text-muted-foreground' },
                    },
                  ],
                },
                {
                  type: 'text',
                  element: 'span',
                  content: '✕',
                  props: { className: 'text-muted-foreground cursor-pointer' },
                },
              ],
            },
          ],
        },
      ],
    },
  ])

// DEC-026: the production `breadcrumb` and `pagination` renderers ship the
// prestyled-by-default navigation recipes (muted-fg crumb links with chevron
// separators; bordered page-number buttons with primary-tone selected
// indicator; subtle-fg ellipsis sentinel) via `navigation-default-classes.ts`.
// The fixture authors the bare schema form — `{ type: 'breadcrumb',
// breadcrumbItems: [...] }`, `{ type: 'pagination', totalPages: N,
// currentPage: M }` — so the visual identity comes entirely from the
// production renderer. The `nav-menu` schema is already prestyled via the
// overlays-slice `overlay-default-classes.ts` (consumed by
// `nav-menu-island.tsx`). `toc` is prestyled in `navigation-default-classes.ts`
// but cannot be showcased here because the resolver pulls headings from the
// WHOLE page, which would emit a massive TOC of the /ui-kit cluster titles.
const uiKitNavigationCluster = (): ComponentNode =>
  uiKitCluster('ui-kit-navigation', 'Navigation', [
    // breadcrumb — bare schema; production renderer paints muted-fg link
    // crumbs with subtle-fg chevron separators and a strong-fg current crumb.
    {
      type: 'container',
      props: { className: 'flex flex-col gap-2' },
      children: [
        {
          type: 'text',
          element: 'span',
          content: 'breadcrumb',
          props: { className: 'text-xs font-mono text-muted-foreground' },
        },
        {
          type: 'breadcrumb',
          breadcrumbItems: [
            { label: 'Home', href: '/' },
            { label: 'Workspace', href: '/workspace' },
            { label: 'Tables', href: '/workspace/tables' },
            { label: 'Tasks' },
          ],
          separator: '›',
        } as unknown as ComponentNode,
      ],
    },
    // pagination — bare schema; production renderer paints bordered-chip
    // page-number buttons with a primary-tone selected indicator on the
    // current page and a muted-fg ellipsis between non-contiguous pages.
    {
      type: 'container',
      props: { className: 'flex flex-col gap-2 mt-3' },
      children: [
        {
          type: 'text',
          element: 'span',
          content: 'pagination',
          props: { className: 'text-xs font-mono text-muted-foreground' },
        },
        {
          type: 'pagination',
          totalPages: 12,
          currentPage: 4,
          siblingCount: 1,
        } as unknown as ComponentNode,
      ],
    },
    // search-list
    {
      type: 'container',
      props: { className: 'flex flex-col gap-2 mt-3' },
      children: [
        {
          type: 'text',
          element: 'span',
          content: 'search-list',
          props: { className: 'text-xs font-mono text-muted-foreground' },
        },
        {
          type: 'container',
          props: { className: 'rounded-md border border-border bg-background overflow-hidden' },
          children: [
            {
              type: 'container',
              props: {
                className: 'flex items-center gap-2 px-3 py-2 border-b border-border',
              },
              children: [
                {
                  type: 'text',
                  element: 'span',
                  content: '🔎',
                  props: { className: 'text-muted-foreground text-sm' },
                },
                {
                  type: 'text',
                  element: 'span',
                  content: 'Search results for "kit"',
                  props: { className: 'text-sm text-foreground' },
                },
              ],
            },
            {
              type: 'container',
              props: { className: 'divide-y divide-border' },
              children: [
                {
                  type: 'text',
                  element: 'span',
                  content: 'Design Kit · /docs/design-kit',
                  props: {
                    className: 'block px-3 py-2 text-sm text-foreground bg-muted',
                  },
                },
                {
                  type: 'text',
                  element: 'span',
                  content: 'Toolkit · /docs/toolkit',
                  props: { className: 'block px-3 py-2 text-sm text-foreground' },
                },
                {
                  type: 'text',
                  element: 'span',
                  content: 'Component Kitchen · /docs/component-kitchen',
                  props: { className: 'block px-3 py-2 text-sm text-foreground' },
                },
              ],
            },
          ],
        },
      ],
    },
    // search-input, scope: page (header input style)
    {
      type: 'container',
      props: { className: 'flex flex-col gap-2 mt-3' },
      children: [
        {
          type: 'text',
          element: 'span',
          content: 'search-input (scope: page)',
          props: { className: 'text-xs font-mono text-muted-foreground' },
        },
        {
          type: 'container',
          props: {
            className:
              'flex items-center gap-2 rounded-md border border-border bg-background px-3 py-2 max-w-md',
          },
          children: [
            {
              type: 'text',
              element: 'span',
              content: '🔎',
              props: { className: 'text-muted-foreground text-sm' },
            },
            {
              type: 'text',
              element: 'span',
              content: 'Search the docs…',
              props: { className: 'text-sm text-muted-foreground flex-1' },
            },
            {
              type: 'text',
              element: 'span',
              content: '⌘ K',
              props: {
                className:
                  'inline-flex items-center rounded border border-border bg-muted px-1.5 py-0.5 text-xs font-mono text-muted-foreground',
              },
            },
          ],
        },
      ],
    },
    // nav-menu (3 items horizontal)
    {
      type: 'container',
      props: { className: 'flex flex-col gap-2 mt-3' },
      children: [
        {
          type: 'text',
          element: 'span',
          content: 'nav-menu',
          props: { className: 'text-xs font-mono text-muted-foreground' },
        },
        {
          type: 'container',
          props: {
            className: 'flex items-center gap-1 rounded-md border border-border bg-muted p-1 w-fit',
          },
          children: [
            {
              type: 'text',
              element: 'span',
              content: 'Dashboard',
              props: {
                className:
                  'rounded px-3 py-1.5 text-sm font-medium bg-background text-foreground shadow-sm',
              },
            },
            {
              type: 'text',
              element: 'span',
              content: 'Tasks',
              props: { className: 'rounded px-3 py-1.5 text-sm text-muted-foreground' },
            },
            {
              type: 'text',
              element: 'span',
              content: 'Settings',
              props: { className: 'rounded px-3 py-1.5 text-sm text-muted-foreground' },
            },
          ],
        },
      ],
    },
  ])

const uiKitTypographyInChromeCluster = (): ComponentNode =>
  uiKitCluster('ui-kit-typography-in-chrome', 'Typography in chrome', [
    {
      type: 'container',
      props: { className: 'rounded-md border border-border bg-background p-6' },
      children: [
        {
          type: 'text',
          element: 'h1',
          content: 'The grace note in business software',
          props: { className: `${computeHeadingClasses({ level: 1 })} mb-3` },
        },
        {
          type: 'text',
          element: 'h2',
          content: 'A subtitle that sets the scene',
          props: { className: `${computeHeadingClasses({ level: 2 })} mb-2` },
        },
        {
          type: 'text',
          element: 'p',
          content:
            'Body paragraph. Body paragraph painted with `text-foreground` against `bg-background`. Long-form prose reads at a comfortable 1.6 line-height with `leading-relaxed`.',
          props: { className: `${computeBodyClasses()} mb-3 max-w-[65ch]` },
        },
        {
          type: 'text',
          element: 'h3',
          content: 'A small heading',
          props: { className: `${computeHeadingClasses({ level: 3 })} mb-2 mt-4` },
        },
        {
          type: 'text',
          element: 'p',
          content:
            'Inline code: `const tokens = await compileCSS(app)` flows naturally with the surrounding sentence.',
          props: { className: `${computeBodyClasses()} mb-3 max-w-[65ch]` },
        },
        // Code block
        {
          type: 'container',
          props: { className: `${computeCodeBlockClasses()} mb-3` },
          children: [
            {
              type: 'text',
              element: 'span',
              content: 'export const buildKit = (theme: Theme) => kit.assemble(theme)',
              props: { className: 'block' },
            },
          ],
        },
        // Blockquote
        {
          type: 'container',
          props: { className: `${computeBlockquoteClasses()} mb-3` },
          children: [
            {
              type: 'text',
              element: 'p',
              content: '"On peut être rigoureux et avoir le sens de l’accueil."',
              props: { className: computeBlockquoteEmphasisClasses() },
            },
          ],
        },
        // Unordered list
        {
          type: 'container',
          props: { className: `${computeListClasses()} mb-3` },
          children: [
            {
              type: 'text',
              element: 'span',
              content: '• First bullet — tokens cascade through @layer',
              props: { className: computeListItemClasses() },
            },
            {
              type: 'text',
              element: 'span',
              content: '• Second bullet — primitives compose into a kit',
              props: { className: computeListItemClasses() },
            },
            {
              type: 'text',
              element: 'span',
              content: '• Third bullet — every surface comes for free',
              props: { className: computeListItemClasses() },
            },
          ],
        },
        // Ordered list
        {
          type: 'container',
          props: { className: computeListClasses() },
          children: [
            {
              type: 'text',
              element: 'span',
              content: '1. Configure the schema',
              props: { className: computeListItemClasses() },
            },
            {
              type: 'text',
              element: 'span',
              content: '2. Compose the page',
              props: { className: computeListItemClasses() },
            },
            {
              type: 'text',
              element: 'span',
              content: '3. Snapshot the result',
              props: { className: computeListItemClasses() },
            },
          ],
        },
      ],
    },
  ])

const uiKitPage = {
  name: 'ui-kit',
  path: '/ui-kit',
  meta: {
    lang: 'en-US',
    title: 'Design System — UI Kit',
    description:
      'Single-page catalog of the prebuilt component library. Companion to /foundations — locks the kit shape against the canonical v1 defaults.',
  },
  components: [
    {
      type: 'container',
      element: 'main',
      props: {
        'data-testid': 'ui-kit-page',
        className: 'min-h-screen bg-background text-foreground font-sans p-8 max-w-6xl mx-auto',
      },
      children: [
        {
          type: 'text',
          element: 'h1',
          content: 'Sovrium v1 — UI Kit',
          props: { className: 'text-5xl font-bold text-foreground tracking-tight mb-2' },
        },
        {
          type: 'text',
          element: 'p',
          content:
            'The prebuilt component library. Foundations test tokens in isolation; this page locks the kit shape — every cluster captured on a single rendered surface in light and dark modes.',
          props: { className: 'text-lg text-muted-foreground mb-8 max-w-[65ch]' },
        },
        uiKitButtonsCluster(),
        uiKitInputsCluster(),
        uiKitSelectsCluster(),
        uiKitTogglesCluster(),
        uiKitNumericCluster(),
        uiKitDateCluster(),
        uiKitOverlaysCluster(),
        uiKitDisclosureCluster(),
        uiKitFeedbackCluster(),
        uiKitDataCluster(),
        uiKitLayoutCluster(),
        uiKitFormsCluster(),
        uiKitNavigationCluster(),
        uiKitTypographyInChromeCluster(),
      ],
    },
  ],
}

/**
 * The UI Kit catalog reference app.
 *
 * Mounted by `startServerWithSchema(uiKitReferenceApp)` from
 * `specs/design-system/ui-kit.spec.ts`. Separate from
 * `designSystemReferenceApp` (foundations, catalog pages and scenes) so the two
 * page sets keep their own routing namespace and can evolve independently.
 *
 * No `app.theme` override — the kit catalog is rendered against canonical v1
 * defaults so any drift surfaces in the snapshot diff.
 */
export const uiKitReferenceApp = {
  name: 'design-system-ui-kit',
  pages: [uiKitPage],
} as unknown as AppEncoded
