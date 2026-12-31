/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import AxeBuilder from '@axe-core/playwright'
import { test, expect } from '@/specs/fixtures'
import { setDarkMode } from '../../../design-system/fixtures/theme'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for author-declared **option colours**, across the four surfaces
 * that render one:
 *
 *   -001..-006  the three selection field types as chips in a grid cell
 *   -007..-013  the record views coloured by `colorField` — kanban, calendar,
 *               timeline
 *   -014..-020  whole grid rows, via `rowColorField`
 *   -021..-023  the chip's TEXT: the option label (a `$t:` key translated),
 *               never the stored value
 *   -024..-031  every cell of a FILLED row stays readable on the fill, in
 *               light and dark mode, whatever its field type
 *
 * They are one contract, which is why they share a story: a select/status/multi-select option chip
 * in a grid cell, a kanban column keyed by its grouping field, and a calendar or timeline item
 * coloured by a field (`colorField`) all paint record data, and the derive-and-pair rule below is
 * platform behaviour that cannot differ per component.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-table.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-TABLE-OPTION-COLORS
 *
 * Governing decision: ADR-024 A7 — record data may carry colour, chrome stays
 * monochrome. A status/select option's hue is the APP AUTHOR's datum, not platform
 * ornament, so it is outside the monochrome rule's jurisdiction.
 *
 * What these specs lock:
 *  - The declared hex is PAINTED, and distinct declarations render distinctly.
 *  - **Derive, don't clamp**: the hex renders AS DECLARED; the platform
 *    computes its companions — a foreground meeting WCAG AA 4.5:1 against that
 *    fill, plus a border so a pale chip stays delimited against a pale surface.
 *    We never clamp or reject a valid hex.
 *  - **The hex is a fill, never text**: `design.darkColors` gives
 *    design tokens a dark value, never an option, so one hex must survive BOTH surfaces. A
 *    hue used as text is unreadable in one mode; used as fill with a derived
 *    foreground it is self-contained in both.
 *  - **The default is monochrome**: an option declaring NO colour is drawn in the neutral tone.
 *    Colour is an opt-in.
 *
 * Assertions read COMPUTED STYLES, never class names. A class-name assertion passes against a
 * stylesheet that never applies, and markup can carry a colour attribute while every chip paints
 * the same neutral fill.
 *
 * Four tiers: the CHIP specs (-001..-006), the RECORD-VIEW specs (-007..-013), the ROW specs
 * (-014..-020) and the INK specs of a filled row (-024..-033).
 *
 * Single-dialect (postgres default): chip painting is a client-side render concern
 * and is dialect-agnostic.
 */

// ---------------------------------------------------------------------------
// Contrast helper — WCAG 2.x relative luminance, computed in the browser from
// RESOLVED styles so the assertion survives any stylesheet/token indirection.
// ---------------------------------------------------------------------------

interface ChipStyle {
  readonly background: readonly [number, number, number]
  readonly foreground: readonly [number, number, number]
  readonly borderColor: readonly [number, number, number]
  readonly borderWidth: number
  readonly contrast: number
}

/**
 * Resolve a chip's painted background, foreground, border and the WCAG contrast
 * ratio between fill and text. Runs in-page against the computed style, so it
 * reports what the user actually sees rather than what a class implies. The
 * element is the deepest one inside a cell whose whole text is the chip's,
 * whatever its tag, so the read follows the chip through an anatomy port.
 */
const readChipStyle = (page: Page, text: string): Promise<ChipStyle> =>
  page.evaluate((chipText: string) => {
    // Resolve ANY CSS colour syntax to true sRGB via a 1x1 canvas. Regex-parsing
    // the computed string is NOT safe here: the design system's neutral fill
    // resolves to `oklch(0.965 0 0)`, whose three components would be read as
    // r=0.965 g=0 b=0 and silently produce a bogus contrast ratio. Letting the
    // browser do the conversion keeps the assertion honest whatever syntax the
    // implementation ends up emitting (hex, rgb, oklch, colour-mix, a token…).
    const parse = (value: string): [number, number, number] => {
      const canvas = document.createElement('canvas')
      canvas.width = 1
      canvas.height = 1
      const ctx = canvas.getContext('2d')
      if (!ctx) return [0, 0, 0]
      // Baseline first, so an unparseable value resolves to black rather than
      // silently inheriting whatever was set before.
      ctx.fillStyle = '#000000'
      ctx.fillStyle = value
      ctx.fillRect(0, 0, 1, 1)
      const [r = 0, g = 0, b = 0] = ctx.getImageData(0, 0, 1, 1).data
      return [r, g, b]
    }
    // WCAG 2.x sRGB → linear-light transfer, then the standard luma weights.
    const LINEAR_THRESHOLD = 0.039_28
    const channel = (c: number): number => {
      const s = c / 255
      return s <= LINEAR_THRESHOLD ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
    }
    const luminance = ([r, g, b]: [number, number, number]): number =>
      0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)

    const el = Array.from(document.querySelectorAll('td *, td'))
      .reverse()
      .find((node) => node.textContent?.trim() === chipText)
    if (!el) throw new Error(`No cell element found rendering the text "${chipText}"`)

    const style = window.getComputedStyle(el)
    const background = parse(style.backgroundColor)
    const foreground = parse(style.color)
    const borderColor = parse(style.borderTopColor)
    const l1 = luminance(background)
    const l2 = luminance(foreground)
    const contrast = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)

    return {
      background,
      foreground,
      borderColor,
      borderWidth: parseFloat(style.borderTopWidth) || 0,
      contrast,
    }
  }, text)

/** `#RRGGBB` → the `[r, g, b]` triple the browser computes for it. */
const rgbOf = (hex: string): readonly [number, number, number] => [
  parseInt(hex.slice(1, 3), 16),
  parseInt(hex.slice(3, 5), 16),
  parseInt(hex.slice(5, 7), 16),
]

// ---------------------------------------------------------------------------
// Fixture — five distinct status hues, plus a coloured single-select, a coloured multi-select, and
// an UNCOLOURED status field as the default control.
// ---------------------------------------------------------------------------

const ORDER_STATUS = {
  pending: '#6B7280',
  confirmed: '#2563EB',
  packing: '#F59E0B',
  shipped: '#16A34A',
  cancelled: '#DC2626',
} as const

/** Deliberately extreme: a very pale fill and a very dark fill, so the derived
 *  foreground must move in BOTH directions to satisfy AA. */
const PRIORITY = { low: '#FDE68A', high: '#1E3A8A' } as const

const optionColorsApp = {
  name: 'data-table-option-colors-app',
  tables: [
    {
      name: 'orders',
      fields: [
        { name: 'reference', type: 'single-line-text' },
        {
          name: 'order_status',
          type: 'status',
          options: [
            { value: 'pending', color: ORDER_STATUS.pending },
            { value: 'confirmed', color: ORDER_STATUS.confirmed },
            { value: 'packing', color: ORDER_STATUS.packing },
            { value: 'shipped', color: ORDER_STATUS.shipped },
            { value: 'cancelled', color: ORDER_STATUS.cancelled },
          ],
        },
        {
          name: 'priority',
          type: 'single-select',
          options: [
            { value: 'low', color: PRIORITY.low },
            { value: 'high', color: PRIORITY.high },
          ],
        },
        {
          name: 'tags',
          type: 'multi-select',
          options: [
            { value: 'fragile', color: '#7C3AED' },
            { value: 'express', color: '#0EA5E9' },
          ],
        },
        // Default control: NO colour declared on any option.
        {
          name: 'fulfilment',
          type: 'status',
          options: [{ value: 'queued' }, { value: 'done' }],
        },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'orders',
      name: 'orders',
      path: '/orders',
      meta: { lang: 'en-US', title: 'Orders', description: 'Order directory' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'orders' },
          columns: [
            { field: 'reference', label: 'Reference' },
            { field: 'order_status', label: 'Status' },
            { field: 'priority', label: 'Priority' },
            { field: 'tags', label: 'Tags' },
            { field: 'fulfilment', label: 'Fulfilment' },
          ],
        },
      ],
    },
  ],
} as const

const ORDER_ROWS = [
  `INSERT INTO orders (reference, order_status, priority, tags, fulfilment)
   VALUES ('ORD-1', 'pending', 'low', ARRAY['fragile'], 'queued')`,
  `INSERT INTO orders (reference, order_status, priority, tags, fulfilment)
   VALUES ('ORD-2', 'confirmed', 'high', ARRAY['express'], 'done')`,
  `INSERT INTO orders (reference, order_status, priority, tags, fulfilment)
   VALUES ('ORD-3', 'packing', 'low', ARRAY['fragile','express'], 'queued')`,
  `INSERT INTO orders (reference, order_status, priority, tags, fulfilment)
   VALUES ('ORD-4', 'shipped', 'high', ARRAY['express'], 'done')`,
  `INSERT INTO orders (reference, order_status, priority, tags, fulfilment)
   VALUES ('ORD-5', 'cancelled', 'low', ARRAY['fragile'], 'queued')`,
]

const gridReady = async (page: Page): Promise<void> => {
  await page.goto('/orders')
  await expect(page.getByRole('table')).toBeVisible()
  // The chips live in a hydrated island; wait for the last row so the client
  // renderer has definitely replaced the SSR skeleton before styles are read.
  await expect(page.getByRole('row').filter({ hasText: 'ORD-5' })).toBeVisible()
}

// ===========================================================================
// RECORD VIEWS — the same declared-colour contract on kanban / calendar /
// timeline, where a record is coloured by `colorField`.
//
// A `colorField` is record data like a chip, so the SAME derive-and-pair contract applies: a card,
// an event and a bar paint the option's declared hue.
//
// A value whose options declare no colour is drawn by each surface in its own way: the calendar and
// the timeline from a palette, and the kanban card in one plain surface (-011, -013).
// A value's colour never depends on which other records are on screen (-012).
//
// An attribute such as `data-color` can name the value while the surface paints one colour, or
// none, so these specs read the RESOLVED PIXEL instead.
// ===========================================================================

/** Declared `stage` hues. `discovery` and `build` are deliberate extremes — a
 *  very pale fill and a very dark one — so a single fixed foreground cannot
 *  satisfy both and derivation is the only way to pass -010. */
const STAGE = {
  discovery: '#FDE68A',
  build: '#1E3A8A',
  launch: '#16A34A',
} as const

/** Which project carries which stage — the text each record is found by. */
const PROJECT_OF_STAGE = {
  discovery: 'Discovery Sprint',
  build: 'Build Phase',
  launch: 'Launch Week',
} as const

interface PaintedStyle {
  readonly background: readonly [number, number, number]
  readonly foreground: readonly [number, number, number]
  readonly contrast: number
}

/**
 * Resolve the painted background, foreground and fill/text contrast of the
 * element matching `selector` whose text contains `text`.
 *
 * A selector-addressed sibling of {@link readChipStyle} (which searches grid
 * `<td>`s by exact text). The colour maths is repeated rather than shared
 * because the function body is serialised into the page by `page.evaluate`
 * and cannot close over module scope. The 1x1 canvas is load-bearing for the
 * same reason it is there: design-system fills resolve to `oklch(...)`, which
 * a regex would misread as an rgb triple and turn into a silently bogus
 * contrast ratio — a false PASS on an accessibility assertion.
 */
const readPaintedStyle = (page: Page, selector: string, text: string): Promise<PaintedStyle> =>
  page.evaluate(
    ({ sel, needle }: { sel: string; needle: string }) => {
      const parse = (value: string): [number, number, number] => {
        const canvas = document.createElement('canvas')
        canvas.width = 1
        canvas.height = 1
        const ctx = canvas.getContext('2d')
        if (!ctx) return [0, 0, 0]
        ctx.fillStyle = '#000000'
        ctx.fillStyle = value
        ctx.fillRect(0, 0, 1, 1)
        const [r = 0, g = 0, b = 0] = ctx.getImageData(0, 0, 1, 1).data
        return [r, g, b]
      }
      const LINEAR_THRESHOLD = 0.039_28
      const channel = (c: number): number => {
        const s = c / 255
        return s <= LINEAR_THRESHOLD ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
      }
      const luminance = ([r, g, b]: [number, number, number]): number =>
        0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)

      const el = Array.from(document.querySelectorAll(sel)).find((node) =>
        node.textContent?.includes(needle)
      )
      if (!el) throw new Error(`No element matching "${sel}" contains the text "${needle}"`)

      const style = window.getComputedStyle(el)
      const background = parse(style.backgroundColor)
      const foreground = parse(style.color)
      const l1 = luminance(background)
      const l2 = luminance(foreground)

      return {
        background,
        foreground,
        contrast: (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05),
      }
    },
    { sel: selector, needle: text }
  )

const KANBAN_CARD = '[data-card]'
const CALENDAR_EVENT = '[data-component="event-calendar"] .fc-event'
const TIMELINE_BAR = '[data-testid="timeline-bar"]'

/**
 * One table feeding all three record views.
 *
 * `stage` declares option colours and is the `colorField` on every surface. `phase` deliberately
 * declares NONE — it is the undeclared-colour control, and the board groups by it so that grouping
 * never borrows the colour being asserted: `kanbanColumnColors` already paints coloured-groupBy
 * column headers, which would otherwise confound the card assertion.
 */
const recordColorApp = {
  name: 'record-views-option-colors-app',
  tables: [
    {
      name: 'projects',
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'start_date', type: 'date' },
        { name: 'end_date', type: 'date' },
        { name: 'event_at', type: 'datetime' },
        {
          name: 'stage',
          type: 'status',
          options: [
            { value: 'discovery', color: STAGE.discovery },
            { value: 'build', color: STAGE.build },
            { value: 'launch', color: STAGE.launch },
          ],
        },
        // Default control: NO colour declared on any option.
        {
          name: 'phase',
          type: 'status',
          options: [{ value: 'alpha' }, { value: 'beta' }],
        },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'board',
      name: 'board',
      path: '/board',
      meta: { lang: 'en-US', title: 'Board', description: 'Project board' },
      components: [
        {
          type: 'kanban',
          dataSource: { table: 'projects' },
          kanbanGroupBy: { field: 'phase' },
          card: {
            children: [{ type: 'text', element: 'h2', content: '$record.name' }],
            colorField: 'stage',
          },
        },
      ],
    },
    {
      id: 'calendar',
      name: 'calendar',
      path: '/calendar',
      meta: { lang: 'en-US', title: 'Calendar', description: 'Project calendar' },
      components: [
        {
          type: 'event-calendar',
          dataSource: { table: 'projects' },
          dateField: 'event_at',
          defaultView: 'month',
          labelField: 'name',
          // Top-level `colorField` is the spelling the island actually reads
          // (`type-specific-props-builder.ts` forwards `component.colorField`);
          // `calendarEvent.colorField` is forwarded as part of the
          // `calendarEvent` object and never reaches the mapper.
          colorField: 'stage',
        },
      ],
    },
    {
      id: 'timeline',
      name: 'timeline',
      path: '/timeline',
      meta: { lang: 'en-US', title: 'Timeline', description: 'Project timeline' },
      components: [
        {
          type: 'timeline',
          dataSource: { table: 'projects' },
          props: {
            startField: 'start_date',
            endField: 'end_date',
            labelField: 'name',
            colorField: 'stage',
          },
        },
      ],
    },
    {
      // Same board, coloured by the UNCOLOURED field — the kanban half of what -013 pins. Grouped
      // by the same field, which carries no colours either, so no column-header accent can supply a
      // hue.
      id: 'board-plain',
      name: 'board-plain',
      path: '/board-plain',
      meta: { lang: 'en-US', title: 'Board plain', description: 'Uncoloured board' },
      components: [
        {
          type: 'kanban',
          dataSource: { table: 'projects' },
          kanbanGroupBy: { field: 'phase' },
          card: {
            children: [{ type: 'text', element: 'h2', content: '$record.name' }],
            colorField: 'phase',
          },
        },
      ],
    },
    {
      // Same timeline, coloured by the UNCOLOURED field — the control surface.
      id: 'timeline-plain',
      name: 'timeline-plain',
      path: '/timeline-plain',
      meta: { lang: 'en-US', title: 'Timeline plain', description: 'Uncoloured timeline' },
      components: [
        {
          type: 'timeline',
          dataSource: { table: 'projects' },
          props: {
            startField: 'start_date',
            endField: 'end_date',
            labelField: 'name',
            colorField: 'phase',
          },
        },
      ],
    },
  ],
} as const

/**
 * Insertion order matters: `discovery` first / `build` second
 * is what -012 perturbs.
 */
const PROJECT_ROWS = [
  `INSERT INTO projects (name, start_date, end_date, event_at, stage, phase)
   VALUES ('Discovery Sprint', '2026-04-01', '2026-04-10', CURRENT_DATE + INTERVAL '10 hours', 'discovery', 'alpha')`,
  `INSERT INTO projects (name, start_date, end_date, event_at, stage, phase)
   VALUES ('Build Phase', '2026-04-11', '2026-04-20', CURRENT_DATE + INTERVAL '12 hours', 'build', 'beta')`,
  `INSERT INTO projects (name, start_date, end_date, event_at, stage, phase)
   VALUES ('Launch Week', '2026-04-21', '2026-04-30', CURRENT_DATE + INTERVAL '14 hours', 'launch', 'alpha')`,
]

const boardReady = async (page: Page): Promise<void> => {
  await page.goto('/board')
  await expect(page.locator(KANBAN_CARD).filter({ hasText: 'Launch Week' })).toBeVisible()
}

const calendarReady = async (page: Page): Promise<void> => {
  await page.goto('/calendar')
  await expect(page.locator(CALENDAR_EVENT)).toHaveCount(3)
}

const boardPlainReady = async (page: Page): Promise<void> => {
  await page.goto('/board-plain')
  await expect(page.locator(KANBAN_CARD).filter({ hasText: 'Launch Week' })).toBeVisible()
}

const timelineReady = async (page: Page, path = '/timeline'): Promise<void> => {
  await page.goto(path)
  await expect(page.locator(TIMELINE_BAR)).toHaveCount(3)
}

// ==========================================================================
// GRID ROWS — `rowColorField` (-014..-020).
//
// The fourth surface in the `colorField` family, and the only one where the
// author's fill lands on a surface the PLATFORM also draws on: a card, an
// event and a bar each own their whole box, but a grid row is also where
// striping, hover and selection are painted.
//
// Row selection is CHROME, so an author's datum must not silently erase it. On a row that carries a
// fill — and only on such a row — selection and hover move to a non-fill channel, striping is
// suppressed, and the fill gets a derived AA foreground. Every other row keeps the plain grid's
// striping, hover and selection; -020 is the control that holds that still.
//
// On an unfilled row, striping, hover and selection are all a plain background on the `<tr>`, and a
// selection drawn that way moves the fill by only a few levels.
//
// A fill leaves them no such channel, so a selected filled row carries a visible mark of its own
// (-017): an inset ring in the fill's derived foreground.
// ==========================================================================

/** Pale and dark declared severities, so one fixed foreground cannot serve both. */
const SEVERITY = { minor: '#FDE68A', major: '#1E3A8A' } as const

interface RowPaint {
  /** What the user SEES at this row: the row's own background composited over
   *  its ancestors, so a translucent fill is reported as it renders. */
  readonly fill: readonly [number, number, number]
  /** The row's own `background-color`, alpha included — the fill CHANNEL. */
  readonly ownAlpha: number
  /** Colour of the element actually holding the row's label text. */
  readonly foreground: readonly [number, number, number]
  /** WCAG 2.x ratio between `foreground` and `fill`. */
  readonly contrast: number
  /** Stable signature of every NON-fill paint on the row and its cells. */
  readonly cue: string
  /** The distinct visible colours making up `cue`, for contrast checks. */
  readonly cueColors: readonly (readonly [number, number, number])[]
  readonly ariaSelected: string | null
}

/**
 * Read everything about how one grid row is PAINTED.
 *
 * Deliberately implementation-agnostic in two ways, because the point of
 * these specs is to survive whichever way the rule is implemented:
 *
 *  - the fill is COMPOSITED up the ancestor chain starting from a data cell,
 *    so it reports the same value whether the hue is applied to the `<tr>` or
 *    to each `<td>`, and reports what a translucent fill actually looks like
 *    rather than its declared rgba;
 *  - the cue signature spans the `<tr>` AND its cells and covers box-shadow,
 *    outline and all four borders — the complete set of channels that can
 *    mark a row WITHOUT touching its fill. It names no single one, so a ring,
 *    an inset shadow and a left border all satisfy it equally.
 *
 * The colour maths is repeated from {@link readChipStyle} rather than shared
 * because the body is serialised into the page and cannot close over module
 * scope. The 1x1 canvas is load-bearing: design-system fills resolve to
 * `oklch(...)`, which a regex would misread as an rgb triple.
 */
const readRowPaint = (page: Page, rowText: string): Promise<RowPaint> =>
  page.evaluate((needle: string) => {
    const parse = (value: string): [number, number, number, number] => {
      const canvas = document.createElement('canvas')
      canvas.width = 1
      canvas.height = 1
      const ctx = canvas.getContext('2d')
      if (!ctx) return [0, 0, 0, 0]
      ctx.clearRect(0, 0, 1, 1)
      ctx.fillStyle = value
      ctx.fillRect(0, 0, 1, 1)
      const [r = 0, g = 0, b = 0, a = 0] = ctx.getImageData(0, 0, 1, 1).data
      return [r, g, b, a / 255]
    }
    const LINEAR_THRESHOLD = 0.039_28
    const channel = (c: number): number => {
      const s = c / 255
      return s <= LINEAR_THRESHOLD ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
    }
    const luminance = ([r, g, b]: [number, number, number]): number =>
      0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
    const ratio = (a: [number, number, number], b: [number, number, number]): number => {
      const l1 = luminance(a)
      const l2 = luminance(b)
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
    }

    const row = Array.from(document.querySelectorAll('tr')).find((n) =>
      n.textContent?.includes(needle)
    )
    if (!row) throw new Error(`No row contains the text "${needle}"`)
    const labelCell = Array.from(row.querySelectorAll('td')).find((n) =>
      n.textContent?.includes(needle)
    )
    if (!labelCell) throw new Error(`No cell in the row for "${needle}" holds its label`)

    // Composite every background from the label cell up to the first opaque
    // ancestor — the colour a human actually sees at that row.
    const stack: [number, number, number, number][] = []
    let node: Element | null = labelCell
    while (node) {
      const layer = parse(window.getComputedStyle(node).backgroundColor)
      if (layer[3] > 0) stack.push(layer)
      if (layer[3] >= 1) break
      node = node.parentElement
    }
    const composited = stack.reduceRight<[number, number, number]>(
      (under, over) => [
        over[0] * over[3] + under[0] * (1 - over[3]),
        over[1] * over[3] + under[1] * (1 - over[3]),
        over[2] * over[3] + under[2] * (1 - over[3]),
      ],
      [255, 255, 255]
    )
    const fill: [number, number, number] = [
      Math.round(composited[0]),
      Math.round(composited[1]),
      Math.round(composited[2]),
    ]

    // The deepest element still holding the label carries the text colour a
    // reader sees, whether or not the renderer wraps the value in a span.
    const textHost =
      Array.from(labelCell.querySelectorAll('*')).findLast((n) =>
        n.textContent?.includes(needle)
      ) ?? labelCell
    const foreground = parse(window.getComputedStyle(textHost).color)

    // Every non-fill paint channel on the row and its cells. `box-shadow`
    // serialises colour-first (`rgb(0, 0, 0) 0px 0px 0px 2px inset`), so the
    // leading token up to the first length is its colour.
    const cueParts: string[] = []
    const cueColors: [number, number, number][] = []
    for (const el of [row, ...Array.from(row.children)]) {
      const s = window.getComputedStyle(el)
      const shadow = s.boxShadow
      if (shadow && shadow !== 'none') {
        cueParts.push(`shadow:${shadow}`)
        const leading = /^(.*?)\s-?[\d.]+px/.exec(shadow)?.[1]
        if (leading) {
          const c = parse(leading)
          if (c[3] > 0) cueColors.push([c[0], c[1], c[2]])
        }
      }
      const outlineWidth = parseFloat(s.outlineWidth) || 0
      if (s.outlineStyle !== 'none' && outlineWidth > 0) {
        cueParts.push(`outline:${s.outlineStyle} ${s.outlineWidth} ${s.outlineColor}`)
        const c = parse(s.outlineColor)
        if (c[3] > 0) cueColors.push([c[0], c[1], c[2]])
      }
      for (const side of ['Top', 'Right', 'Bottom', 'Left'] as const) {
        const width =
          parseFloat(s.getPropertyValue(`border-${side.toLowerCase()}-width`) || '0') || 0
        const color = s.getPropertyValue(`border-${side.toLowerCase()}-color`)
        if (width > 0) {
          cueParts.push(`border${side}:${width}px ${color}`)
          const c = parse(color)
          if (c[3] > 0) cueColors.push([c[0], c[1], c[2]])
        }
      }
    }

    return {
      fill,
      ownAlpha: parse(window.getComputedStyle(row).backgroundColor)[3],
      foreground: [foreground[0], foreground[1], foreground[2]] as [number, number, number],
      contrast: ratio(fill, [foreground[0], foreground[1], foreground[2]]),
      cue: cueParts.join(' | '),
      cueColors,
      ariaSelected: row.getAttribute('aria-selected'),
    }
  }, rowText)

/** WCAG 2.x contrast between two sRGB triples — the spec-side mirror of the
 *  in-page maths, for assertions that compare a cue colour to a fill. */
const contrastOf = (
  a: readonly [number, number, number],
  b: readonly [number, number, number]
): number => {
  const channel = (c: number): number => {
    const s = c / 255
    return s <= 0.039_28 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
  }
  const lum = (c: readonly [number, number, number]): number =>
    0.2126 * channel(c[0]) + 0.7152 * channel(c[1]) + 0.0722 * channel(c[2])
  const [l1, l2] = [lum(a), lum(b)]
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}

/**
 * One table feeding three grids: coloured, uncoloured, and none-declared.
 *
 * `severity` declares two deliberately extreme hues; `queue` declares none
 * and is the "named field carries no colour" control. Row order is pinned by
 * an explicit sort so stripe parity is deterministic — the whole of -019
 * depends on knowing which rows are odd.
 */
const rowColorApp = {
  name: 'data-table-row-color-app',
  tables: [
    {
      name: 'tickets',
      fields: [
        { name: 'subject', type: 'single-line-text' },
        {
          name: 'severity',
          type: 'status',
          options: [
            { value: 'minor', color: SEVERITY.minor },
            { value: 'major', color: SEVERITY.major },
          ],
        },
        // Control: an options field declaring NO colour at all.
        { name: 'queue', type: 'status', options: [{ value: 'triage' }, { value: 'done' }] },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'tickets',
      name: 'tickets',
      path: '/tickets',
      meta: { lang: 'en-US', title: 'Tickets', description: 'Ticket queue' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'tickets', sort: [{ field: 'subject', direction: 'asc' }] },
          striped: true,
          selection: { mode: 'multiple' },
          rowColorField: 'severity',
          columns: [
            { field: 'subject', label: 'Subject' },
            { field: 'queue', label: 'Queue' },
          ],
        },
      ],
    },
    {
      // `rowColorField` names a field whose options declare no colour.
      id: 'tickets-uncoloured',
      name: 'tickets-uncoloured',
      path: '/tickets-uncoloured',
      meta: { lang: 'en-US', title: 'Uncoloured', description: 'Uncoloured tickets' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'tickets', sort: [{ field: 'subject', direction: 'asc' }] },
          striped: true,
          selection: { mode: 'multiple' },
          rowColorField: 'queue',
          columns: [{ field: 'subject', label: 'Subject' }],
        },
      ],
    },
    {
      // No `rowColorField` at all — the plain grid. -020.
      id: 'tickets-plain',
      name: 'tickets-plain',
      path: '/tickets-plain',
      meta: { lang: 'en-US', title: 'Plain', description: 'Plain tickets' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'tickets', sort: [{ field: 'subject', direction: 'asc' }] },
          striped: true,
          selection: { mode: 'multiple' },
          columns: [{ field: 'subject', label: 'Subject' }],
        },
      ],
    },
  ],
} as const

/**
 * Row order is pinned by `subject` ASC, so stripe parity is fixed:
 *   T-1 even  minor   T-2 odd   minor  <- same hue, opposite parity (-019)
 *   T-3 even  major
 *   T-4 odd   (none)  T-5 even  (none) <- unfilled pair, still striped (-019)
 */
const TICKET_ROWS = [
  `INSERT INTO tickets (subject, severity, queue) VALUES ('T-1', 'minor', 'triage')`,
  `INSERT INTO tickets (subject, severity, queue) VALUES ('T-2', 'minor', 'done')`,
  `INSERT INTO tickets (subject, severity, queue) VALUES ('T-3', 'major', 'triage')`,
  `INSERT INTO tickets (subject, severity, queue) VALUES ('T-4', NULL, 'done')`,
  `INSERT INTO tickets (subject, severity, queue) VALUES ('T-5', NULL, 'triage')`,
]

const ticketsReady = async (page: Page, path = '/tickets'): Promise<void> => {
  await page.goto(path)
  await expect(page.getByRole('table')).toBeVisible()
  // Wait for the last row so the hydrated island has definitely replaced the
  // SSR skeleton before any style is read.
  await expect(page.getByRole('row').filter({ hasText: 'T-5' })).toBeVisible()
}

// ===========================================================================
// OPTION LABELS — the chip shows the option's `label`, in its colour.
//
// The fixtures above declare `{ value, color }` with no `label`, so the chip text and the stored
// value coincide and nothing could tell them apart. A real app writes the label a reader should see
// — `{ value: draft, label: Brouillon }`, or a `$t:` key — and the grid shows it as the record
// drawer and a `formRef` form do. -021..-023 pin the label, resolved in the page language, drawn in
// the option's colour, and the stored value never printed beside it.
// ===========================================================================

/** Declared option hues for the label fixtures. */
const POST_STATUS = { draft: '#C9CED7', published: '#92AA58' } as const
const CATEGORY = { 'coding-club': '#7C3AED', actualites: '#0EA5E9' } as const
const INVOICE_STATUS = { paid: '#10B981', overdue: '#DC2626' } as const

const optionLabelsApp = {
  name: 'data-table-option-labels-app',
  languages: {
    default: 'fr',
    fallback: 'en',
    supported: [
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
      { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
    ],
    translations: {
      fr: { 'portal.status.paid': 'Payée', 'portal.status.overdue': 'En retard' },
      en: { 'portal.status.paid': 'Paid', 'portal.status.overdue': 'Overdue' },
    },
  },
  tables: [
    {
      name: 'posts',
      fields: [
        { name: 'title', type: 'single-line-text' },
        {
          name: 'status',
          type: 'single-select',
          options: [
            { value: 'draft', label: 'Brouillon', color: POST_STATUS.draft },
            { value: 'published', label: 'Publié', color: POST_STATUS.published },
          ],
        },
        {
          name: 'categories',
          type: 'multi-select',
          options: [
            { value: 'coding-club', label: 'Coding Club', color: CATEGORY['coding-club'] },
            { value: 'actualites', label: 'Actualités', color: CATEGORY.actualites },
          ],
        },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
    {
      name: 'invoices',
      fields: [
        { name: 'reference', type: 'single-line-text' },
        {
          name: 'status',
          type: 'single-select',
          options: [
            { value: 'paid', label: '$t:portal.status.paid', color: INVOICE_STATUS.paid },
            { value: 'overdue', label: '$t:portal.status.overdue', color: INVOICE_STATUS.overdue },
          ],
        },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'articles',
      name: 'articles',
      path: '/articles',
      meta: { lang: 'fr-FR', title: 'Articles', description: 'Articles du club' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'posts', sort: [{ field: 'title', direction: 'asc' }] },
          columns: [
            { field: 'title', label: 'Titre' },
            { field: 'status', label: 'Statut' },
            { field: 'categories', label: 'Catégories' },
          ],
        },
      ],
    },
    {
      id: 'factures',
      name: 'factures',
      path: '/factures',
      meta: { lang: 'fr-FR', title: 'Factures', description: 'Portail de facturation' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'invoices', sort: [{ field: 'reference', direction: 'asc' }] },
          columns: [
            { field: 'reference', label: 'Référence' },
            { field: 'status', label: 'Statut' },
          ],
        },
      ],
    },
  ],
} as const

const POST_ROWS = [
  `INSERT INTO posts (title, status, categories)
   VALUES ('Atelier robotique', 'draft', ARRAY['coding-club'])`,
  `INSERT INTO posts (title, status, categories)
   VALUES ('Portes ouvertes', 'published', ARRAY['actualites','coding-club'])`,
]

const INVOICE_ROWS = [
  "INSERT INTO invoices (reference, status) VALUES ('FAC-2026-014', 'paid')",
  "INSERT INTO invoices (reference, status) VALUES ('FAC-2026-015', 'overdue')",
]

/** The grid row a reader finds by its first column's text. */
const gridRow = (page: Page, text: string) =>
  page.locator('tbody tr[data-row-id]').filter({ hasText: text })

/**
 * The chip of a row whose whole text is exactly `text`: the smallest element
 * holding that text, whatever its tag, so its own fill is read rather than the
 * cell wrapper's.
 */
const chipIn = (page: Page, rowText: string, text: string) =>
  gridRow(page, rowText).getByText(text, { exact: true })

/**
 * `#RRGGBB` as the browser serialises a computed colour, `rgb(r, g, b)`. The
 * colour is the option's own, authored in the app config, so it is read as a
 * value: no token stands between the author and the chip.
 */
const cssRgb = (hex: string): string => `rgb(${rgbOf(hex).join(', ')})`

const labelsGridReady = async (page: Page, path: string, lastRow: string): Promise<void> => {
  await page.goto(path)
  await expect(page.getByRole('table')).toBeVisible()
  await expect(gridRow(page, lastRow)).toBeVisible()
}

// ===========================================================================
// THE INK OF A FILLED ROW — every cell readable on the fill (-024..-031).
//
// -015 proves the ROW derives a legible foreground: the row's `color` is the fill's derived black
// or white, and a cell that simply inherits it reads at 4.58:1 or better on any hex. These specs
// look at the cells that carry a colour of their own: the row number, the empty value dash, a
// colour field's hex, a link, a formula or a duration, a checkbox glyph, the rating stars and the
// expand toggle.
//
// A theme colour (`text-foreground`, `text-muted-foreground`, `text-input`) flips with the mode
// while the fill does not: the declared hex is the author's whole vocabulary and paints the same in
// both modes. `text-foreground` is near-black on a dark fill in light mode and near-white on a pale
// fill in dark mode, so on a filled row each of those cells takes the row's ink instead.
//
// Chips, pills and avatars draw their OWN surface — the option's fill and its derived foreground, a
// relationship pill on `bg-card`, a user chip — and read on it at 4.5:1 or better. They keep that
// surface; -029 guards it.
//
// Contrast is read from computed styles against the background each glyph is
// actually drawn on (composited up the ancestors), so a cell measures the
// fill and a chip measures itself, whatever the markup.
// ===========================================================================

/** A pale stage colour and a dark custom hex: the ink must flip. */
const STAGE_FILL = { Lead: '#e0f2fe', Won: '#1e3a8a' } as const

const PALE_DEAL = 'Le Verger — shelf range'
const DARK_DEAL = 'Copper Kettle — renewal'
const PLAIN_DEAL = 'Café Marmotte — two-week trial'

const dealsColumns = [
  { field: 'name', label: 'Deal' },
  { field: 'stage', label: 'Stage' },
  { field: 'company', label: 'Company' },
  { field: 'amount', label: 'Amount' },
  { field: 'weighted', label: 'Weighted' },
  { field: 'owner', label: 'Owner' },
  { field: 'signed', label: 'Signed' },
  { field: 'website', label: 'Website' },
  { field: 'contact_email', label: 'Email' },
  { field: 'contact_phone', label: 'Phone' },
  { field: 'fit', label: 'Fit' },
  { field: 'call_length', label: 'Call' },
  { field: 'brand_colour', label: 'Brand colour' },
  { field: 'next_step', label: 'Next step' },
] as const

const filledInkApp = {
  name: 'data-table-filled-row-ink-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'companies',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
    {
      id: 2,
      name: 'deals',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'stage',
          type: 'single-select' as const,
          options: [
            { value: 'Lead', color: STAGE_FILL.Lead },
            { value: 'Won', color: STAGE_FILL.Won },
          ],
        },
        {
          id: 3,
          name: 'company',
          type: 'relationship' as const,
          relatedTable: 'companies',
          relationType: 'many-to-one' as const,
          displayField: 'title',
        },
        { id: 4, name: 'amount', type: 'currency' as const, currency: 'EUR' },
        {
          id: 5,
          name: 'weighted',
          type: 'formula' as const,
          formula: 'amount * 1.2',
          resultType: 'number',
        },
        { id: 6, name: 'owner', type: 'user' as const },
        { id: 7, name: 'signed', type: 'checkbox' as const },
        { id: 8, name: 'website', type: 'url' as const },
        { id: 9, name: 'contact_email', type: 'email' as const },
        { id: 10, name: 'contact_phone', type: 'phone-number' as const },
        { id: 11, name: 'fit', type: 'rating' as const, max: 5 },
        { id: 12, name: 'call_length', type: 'duration' as const },
        { id: 13, name: 'brand_colour', type: 'color' as const },
        { id: 14, name: 'next_step', type: 'single-line-text' as const },
        { id: 15, name: 'notes', type: 'long-text' as const },
      ],
      // Read-only: a checkbox draws its tick or cross as text and a rating its
      // stars, rather than the editable controls an updatable grid draws
      permissions: { read: 'all' } as const,
    },
  ],
  pages: [
    {
      id: 'deals',
      name: 'deals',
      path: '/deals',
      meta: { lang: 'en-US', title: 'Deals', description: 'Every deal by stage' },
      components: [
        {
          type: 'table' as const,
          showRowNumbers: true,
          rowColorField: 'stage',
          rowExpand: { placement: 'inline' as const, fields: ['notes'] },
          dataSource: { table: 'deals', sort: [{ field: 'name', direction: 'desc' as const }] },
          columns: dealsColumns,
        },
      ],
    },
    {
      // The same grid declaring no `rowColorField`: what an unfilled row draws.
      id: 'deals-plain',
      name: 'deals-plain',
      path: '/deals-plain',
      meta: { lang: 'en-US', title: 'Deals', description: 'Every deal' },
      components: [
        {
          type: 'table' as const,
          showRowNumbers: true,
          rowExpand: { placement: 'inline' as const, fields: ['notes'] },
          dataSource: { table: 'deals', sort: [{ field: 'name', direction: 'desc' as const }] },
          columns: dealsColumns,
        },
      ],
    },
    {
      // The same fill, with the stage drawn as an outlined chip and two values
      // shown through a column `format` (-032, -033).
      id: 'deals-outlined',
      name: 'deals-outlined',
      path: '/deals-outlined',
      meta: { lang: 'en-US', title: 'Deals', description: 'Every deal by stage, outlined' },
      components: [
        {
          type: 'table' as const,
          showRowNumbers: true,
          rowColorField: 'stage',
          dataSource: { table: 'deals', sort: [{ field: 'name', direction: 'desc' as const }] },
          columns: [
            { field: 'name', label: 'Deal' },
            { field: 'stage', label: 'Stage', badgeForm: 'outline-dot' as const },
            { field: 'owner', label: 'Owner' },
            { field: 'weighted', label: 'Weighted', format: 'currency' as const },
            { field: 'call_length', label: 'Call', format: 'duration' as const },
          ],
        },
      ],
    },
  ],
}

/**
 * The row-colour grid and the deals grid in one app, so the regression serves
 * the ink criteria from the boot that already serves -014..-020.
 */
const rowColorAndInkApp = {
  ...filledInkApp,
  name: rowColorApp.name,
  tables: [...filledInkApp.tables, { ...rowColorApp.tables[0], id: 3 }],
  pages: [...rowColorApp.pages, ...filledInkApp.pages],
}

/**
 * Three deals: one on the pale fill, one on the dark fill, one with no stage
 * and so no fill. The two filled deals leave `next_step` empty, so each draws
 * the empty-value dash on its fill; the pale one is signed (✓), the dark one
 * not (✗), so both checkbox glyphs are drawn on a fill.
 */
const filledInkRows = (ownerId: string): string[] => [
  "INSERT INTO companies (id, title) VALUES (1, 'Le Verger'), (2, 'Copper Kettle'), (3, 'Café Marmotte')",
  `INSERT INTO deals (name, stage, company, amount, owner, signed, website, contact_email, contact_phone, fit, call_length, brand_colour, next_step, notes) VALUES
   ('${PALE_DEAL}', 'Lead', 1, 1200, '${ownerId}', true, 'https://le-verger.example', 'achats@le-verger.example', '+33 4 65 71 34 56', 3, 1800, '#2f6f3e', NULL, 'Wants a tasting first'),
   ('${DARK_DEAL}', 'Won', 2, 900, '${ownerId}', false, 'https://copper-kettle.example', 'orders@copper-kettle.example', '+44 20 7946 0123', 4, 2700, '#b45309', NULL, 'Renewed for a year'),
   ('${PLAIN_DEAL}', NULL, 3, 450, '${ownerId}', true, 'https://cafe-marmotte.example', 'bonjour@cafe-marmotte.example', '+33 4 65 71 12 22', 2, 900, '#7c3aed', 'Send the price list', 'Two weeks of bread')`,
]

/** Boot the app, sign a seller in (the `user` cell needs one), seed, and wait for the grid. */
const filledInkReady = async (
  page: Page,
  startServerWithSchema: (schema: typeof filledInkApp) => Promise<unknown>,
  createAuthenticatedUser: (data: {
    email: string
    password: string
    name: string
  }) => Promise<{ readonly user: { readonly id: string } }>,
  executeQuery: (sql: string[]) => Promise<unknown>
): Promise<void> => {
  await startServerWithSchema(filledInkApp)
  const { user } = await createAuthenticatedUser({
    email: 'camille@fernhill.example',
    password: 'SecurePass123!',
    name: 'Camille Martin',
  })
  await executeQuery(filledInkRows(user.id))
  await openFilledInkGrid(page, '/deals')
}

const openFilledInkGrid = async (page: Page, path: string): Promise<void> => {
  await page.goto(path)
  await expect(page.locator('tbody [data-row-number]')).toHaveCount(3)
  await expect(gridRow(page, PLAIN_DEAL)).toContainText('Camille Martin')
}

/** One glyph drawn in a cell: a run of text or an icon, with its contrast. */
interface Ink {
  readonly kind: 'text' | 'mark'
  readonly text: string
  /** WCAG 2.x ratio against the background it is actually drawn on. */
  readonly contrast: number
  /** That background, composited up the ancestors. */
  readonly background: readonly [number, number, number]
  /** Its own colour (text) or its painted stroke/fill (mark). */
  readonly color: readonly [number, number, number]
  readonly underlined: boolean
}

/**
 * Every VISIBLE glyph inside `selector` within the row holding `rowText`:
 * each run of text, and each icon (`svg`) painting a stroke or a fill. Hidden
 * glyphs (an unchecked box's invisible tick, screen-reader-only text) are
 * skipped, since nobody sees them. Same colour maths as {@link readRowPaint}:
 * a 1x1 canvas resolves any CSS colour syntax, oklch included.
 */
const readInk = (page: Page, rowText: string, selector: string): Promise<readonly Ink[]> =>
  page.evaluate(
    ({ needle, scope }) => {
      const parse = (value: string): [number, number, number, number] => {
        const canvas = document.createElement('canvas')
        canvas.width = 1
        canvas.height = 1
        const ctx = canvas.getContext('2d')
        if (!ctx) return [0, 0, 0, 0]
        ctx.clearRect(0, 0, 1, 1)
        ctx.fillStyle = value
        ctx.fillRect(0, 0, 1, 1)
        const [r = 0, g = 0, b = 0, a = 0] = ctx.getImageData(0, 0, 1, 1).data
        return [r, g, b, a / 255]
      }
      const LINEAR_THRESHOLD = 0.039_28
      const channel = (c: number): number => {
        const s = c / 255
        return s <= LINEAR_THRESHOLD ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
      }
      const luminance = (c: readonly number[]): number =>
        0.2126 * channel(c[0] ?? 0) + 0.7152 * channel(c[1] ?? 0) + 0.0722 * channel(c[2] ?? 0)
      const ratio = (a: readonly number[], b: readonly number[]): number => {
        const [l1, l2] = [luminance(a), luminance(b)]
        return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
      }
      const backgroundOf = (el: Element): [number, number, number] => {
        const layers: [number, number, number, number][] = []
        let node: Element | null = el
        while (node) {
          const layer = parse(window.getComputedStyle(node).backgroundColor)
          if (layer[3] > 0) layers.push(layer)
          if (layer[3] >= 1) break
          node = node.parentElement
        }
        const out = layers.reduceRight<[number, number, number]>(
          (under, over) => [
            over[0] * over[3] + under[0] * (1 - over[3]),
            over[1] * over[3] + under[1] * (1 - over[3]),
            over[2] * over[3] + under[2] * (1 - over[3]),
          ],
          [255, 255, 255]
        )
        return [Math.round(out[0]), Math.round(out[1]), Math.round(out[2])]
      }
      // The body is serialised into the page, so every helper lives inside it.
      const view = document.defaultView ?? window
      const styleOf = (el: Element): CSSStyleDeclaration => view.getComputedStyle(el)
      const visible = (el: Element): boolean => {
        const style = styleOf(el)
        const box = el.getBoundingClientRect()
        return (
          style.visibility === 'visible' && style.opacity !== '0' && box.width > 1 && box.height > 1
        )
      }
      const underlinedUp = (el: Element | null): boolean => {
        for (let n = el; n; n = n.parentElement) {
          if (styleOf(n).textDecorationLine.includes('underline')) return true
          if (n.tagName === 'TD') return false
        }
        return false
      }

      const row = Array.from(document.querySelectorAll('tbody tr')).find((n) =>
        n.textContent?.includes(needle)
      )
      if (!row) throw new Error(`No row contains the text "${needle}"`)
      const roots = Array.from(row.querySelectorAll(scope))
      if (roots.length === 0) throw new Error(`No "${scope}" in the row for "${needle}"`)

      const inks: Ink[] = []
      for (const root of roots) {
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const text = node.textContent?.trim() ?? ''
          const host = node.parentElement
          if (text === '' || !host || !visible(host)) continue
          const color = parse(window.getComputedStyle(host).color)
          const background = backgroundOf(host)
          inks.push({
            kind: 'text',
            text,
            contrast: ratio(color, background),
            background,
            color: [color[0], color[1], color[2]],
            underlined: underlinedUp(host),
          })
        }
        const icons = root.tagName.toLowerCase() === 'svg' ? [root] : []
        for (const svg of [...icons, ...Array.from(root.querySelectorAll('svg'))]) {
          if (!visible(svg)) continue
          const style = window.getComputedStyle(svg)
          const painted = [style.fill, style.stroke]
            .filter((v) => v !== '' && v !== 'none' && !v.startsWith('url'))
            .map(parse)
            .filter((c) => c[3] > 0)
          const background = backgroundOf(svg)
          for (const color of painted) {
            inks.push({
              kind: 'mark',
              text: svg.getAttribute('class') ?? 'svg',
              contrast: ratio(color, background),
              background,
              color: [color[0], color[1], color[2]],
              underlined: false,
            })
          }
        }
      }
      return inks
    },
    { needle: rowText, scope: selector }
  )

/** A data cell of the grid, by the field it renders. */
const cellOf = (field: string): string => `td[data-field="${field}"]`

/** Both modes; the fill is the same hex in each, the theme flips. */
const MODES = [
  { name: 'light', dark: false },
  { name: 'dark', dark: true },
] as const

/** Each filled deal with the fill it carries. */
const FILLED = [
  { deal: PALE_DEAL, fill: STAGE_FILL.Lead },
  { deal: DARK_DEAL, fill: STAGE_FILL.Won },
] as const

/**
 * Every glyph of `selector`, on each filled row, in each mode, meets `floor`
 * against the fill it is drawn on. Returns how many glyphs were read so the
 * caller can assert the probe found something to measure.
 */
const expectInkOnFills = async (
  page: Page,
  selector: string,
  floor: { readonly text: number; readonly mark: number }
): Promise<number> => {
  let read = 0
  for (const mode of MODES) {
    await setDarkMode(page, mode.dark)
    for (const { deal, fill } of FILLED) {
      const inks = await readInk(page, deal, selector)
      for (const ink of inks) {
        read += 1
        // The glyph sits on the row's fill, not on a surface of its own
        expect(ink.background, `${selector} "${ink.text}" on ${deal}, ${mode.name}`).toEqual(
          rgbOf(fill)
        )
        expect(
          ink.contrast,
          `${selector} ${ink.kind} "${ink.text}" on ${fill}, ${mode.name} mode`
        ).toBeGreaterThanOrEqual(ink.kind === 'text' ? floor.text : floor.mark)
      }
    }
  }
  await setDarkMode(page, false)
  return read
}

/** WCAG 1.4.3 for text, 1.4.11 for a meaningful non-text mark. */
const AA = { text: 4.5, mark: 3 } as const

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-OPTION-COLORS: option colors', () => {
  test(
    'APP-PAGES-DATATABLE-OPTIONCOLORS-001: five distinctly-coloured status options paint five distinct fills',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a status field declaring five distinct option colours
      await startServerWithSchema(optionColorsApp)
      await executeQuery(ORDER_ROWS)

      // WHEN: the grid renders
      await gridReady(page)

      // THEN: each chip paints ITS OWN declared hex.
      const painted: string[] = []
      for (const [value, hex] of Object.entries(ORDER_STATUS)) {
        const chip = await readChipStyle(page, value)
        expect(chip.background, `status option "${value}" should paint ${hex}`).toEqual(rgbOf(hex))
        painted.push(chip.background.join(','))
      }

      // ...and the five fills are genuinely distinct, not one colour five times.
      expect(new Set(painted).size).toBe(5)
    }
  )

  test(
    'APP-PAGES-DATATABLE-OPTIONCOLORS-002: a single-select option colour paints its chip fill',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a single-select declaring per-option colours
      await startServerWithSchema(optionColorsApp)
      await executeQuery(ORDER_ROWS)

      // WHEN: the grid renders
      await gridReady(page)

      // THEN: the declared hue is painted as the chip fill.
      const low = await readChipStyle(page, 'low')
      const high = await readChipStyle(page, 'high')
      expect(low.background).toEqual(rgbOf(PRIORITY.low))
      expect(high.background).toEqual(rgbOf(PRIORITY.high))
    }
  )

  test(
    'APP-PAGES-DATATABLE-OPTIONCOLORS-003: each multi-select chip paints its own option colour',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a multi-select whose two options declare different colours, and a
      // row (ORD-3) carrying BOTH values at once
      await startServerWithSchema(optionColorsApp)
      await executeQuery(ORDER_ROWS)

      // WHEN: the grid renders
      await gridReady(page)

      // THEN: the two chips in the same cell paint their OWN colours — the colour
      // is per-option, not per-column.
      const fragile = await readChipStyle(page, 'fragile')
      const express = await readChipStyle(page, 'express')
      expect(fragile.background).toEqual(rgbOf('#7C3AED'))
      expect(express.background).toEqual(rgbOf('#0EA5E9'))
      expect(fragile.background).not.toEqual(express.background)
    }
  )

  test(
    'APP-PAGES-DATATABLE-OPTIONCOLORS-004: the platform derives an AA foreground and a delimiting border rather than clamping the declared hue',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: two deliberately extreme fills — a very pale yellow and a very dark
      // navy — so a single fixed foreground CANNOT satisfy both
      await startServerWithSchema(optionColorsApp)
      await executeQuery(ORDER_ROWS)

      // WHEN: the grid renders
      await gridReady(page)
      const pale = await readChipStyle(page, 'low')
      const dark = await readChipStyle(page, 'high')

      // THEN: the declared hue is rendered AS DECLARED — never clamped, never
      // substituted. Clamping would be prescription about someone else's data.
      expect(pale.background).toEqual(rgbOf(PRIORITY.low))
      expect(dark.background).toEqual(rgbOf(PRIORITY.high))

      // ...and the DERIVED foreground meets WCAG AA against each fill. The app's
      // end users never consented to an unreadable chip, so the platform owes
      // them the half of the pair it owns.
      expect(pale.contrast, 'pale fill needs a dark derived foreground').toBeGreaterThanOrEqual(4.5)
      expect(dark.contrast, 'dark fill needs a light derived foreground').toBeGreaterThanOrEqual(
        4.5
      )

      // ...the foregrounds genuinely differ — proof the value was DERIVED per fill
      // and not a single hardcoded colour that happens to pass one case.
      expect(pale.foreground).not.toEqual(dark.foreground)

      // ...and a pale chip carries a border so it stays delimited against a pale
      // page surface rather than bleeding into it.
      expect(pale.borderWidth).toBeGreaterThan(0)
      expect(pale.borderColor).not.toEqual(pale.background)
    }
  )

  test(
    'APP-PAGES-DATATABLE-OPTIONCOLORS-005: the declared hex is a fill and never the text colour, on both light and dark surfaces',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a coloured status field
      await startServerWithSchema(optionColorsApp)
      await executeQuery(ORDER_ROWS)
      await gridReady(page)

      // WHEN: the chip is inspected on the light surface
      await setDarkMode(page, false)
      const light = await readChipStyle(page, 'cancelled')

      // THEN: the hue is the FILL, and the text is something else entirely.
      // `design.darkColors` reaches design tokens, never an option, so one hex serves both;
      // a hue used as text would be unreadable in one of the two modes.
      expect(light.background).toEqual(rgbOf(ORDER_STATUS.cancelled))
      expect(light.foreground).not.toEqual(rgbOf(ORDER_STATUS.cancelled))
      expect(light.contrast).toBeGreaterThanOrEqual(4.5)

      // WHEN: the same chip is inspected on the dark surface
      await setDarkMode(page, true)
      const dark = await readChipStyle(page, 'cancelled')

      // THEN: the SAME declared fill survives the mode switch, still legible.
      expect(dark.background).toEqual(rgbOf(ORDER_STATUS.cancelled))
      expect(dark.foreground).not.toEqual(rgbOf(ORDER_STATUS.cancelled))
      expect(dark.contrast).toBeGreaterThanOrEqual(4.5)
    }
  )

  test(
    'APP-PAGES-DATATABLE-OPTIONCOLORS-006: an option declaring no colour is not repainted',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a status field whose options declare NO colour at all, alongside a
      // coloured one in the same grid
      await startServerWithSchema(optionColorsApp)
      await executeQuery(ORDER_ROWS)

      // WHEN: the grid renders
      await gridReady(page)

      // THEN: uncoloured options share ONE neutral fill — the opt-in never
      // invents a hue for an author who did not ask for one.
      const queued = await readChipStyle(page, 'queued')
      const done = await readChipStyle(page, 'done')
      expect(queued.background).toEqual(done.background)

      // ...and that neutral fill is none of the declared hues, proving the two
      // paths stay separate rather than the uncoloured chip borrowing a colour.
      for (const hex of Object.values(ORDER_STATUS)) {
        expect(queued.background).not.toEqual(rgbOf(hex))
      }

      // ...while the coloured field in the SAME grid does paint. Without this
      // pairing the test would pass on a build that paints nothing at all.
      const shipped = await readChipStyle(page, 'shipped')
      expect(shipped.background).toEqual(rgbOf(ORDER_STATUS.shipped))
    }
  )

  // ==========================================================================
  // RECORD VIEWS — `colorField` on kanban / calendar / timeline (-007..-012).
  // ==========================================================================

  test(
    'APP-PAGES-DATATABLE-OPTIONCOLORS-007: a kanban card paints the declared option colour of its colorField value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a board whose cards are coloured by a status field declaring
      // three distinct hues, grouped by an UNCOLOURED field so the column
      // headers cannot supply the colour under test
      await startServerWithSchema(recordColorApp)
      await executeQuery(PROJECT_ROWS)

      // WHEN: the board renders
      await boardReady(page)

      // THEN: each card paints the hex ITS OWN stage declared.
      const painted: string[] = []
      for (const [stage, hex] of Object.entries(STAGE)) {
        const project = PROJECT_OF_STAGE[stage as keyof typeof PROJECT_OF_STAGE]
        const card = await readPaintedStyle(page, KANBAN_CARD, project)
        expect(card.background, `card "${project}" (stage ${stage}) should paint ${hex}`).toEqual(
          rgbOf(hex)
        )
        painted.push(card.background.join(','))
      }

      // ...and the three fills are genuinely distinct — proof the colour is
      // resolved per value rather than one colour applied board-wide.
      expect(new Set(painted).size).toBe(3)
    }
  )

  test(
    'APP-PAGES-DATATABLE-OPTIONCOLORS-008: a calendar event paints the declared option colour of its colorField value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a calendar whose events are coloured by the same status field
      await startServerWithSchema(recordColorApp)
      await executeQuery(PROJECT_ROWS)

      // WHEN: the calendar renders
      await calendarReady(page)

      // THEN: each event paints its declared hex, never a colour derived from the value's STRING.
      for (const [stage, hex] of Object.entries(STAGE)) {
        const project = PROJECT_OF_STAGE[stage as keyof typeof PROJECT_OF_STAGE]
        const event = await readPaintedStyle(page, CALENDAR_EVENT, project)
        expect(event.background, `event "${project}" (stage ${stage}) should paint ${hex}`).toEqual(
          rgbOf(hex)
        )
      }
    }
  )

  test(
    'APP-PAGES-DATATABLE-OPTIONCOLORS-009: a timeline bar paints the declared option colour of its colorField value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a timeline whose bars are coloured by the same status field
      await startServerWithSchema(recordColorApp)
      await executeQuery(PROJECT_ROWS)

      // WHEN: the timeline renders
      await timelineReady(page)

      // THEN: each bar paints its declared hex, never one that encodes the record set.
      for (const [stage, hex] of Object.entries(STAGE)) {
        const project = PROJECT_OF_STAGE[stage as keyof typeof PROJECT_OF_STAGE]
        const bar = await readPaintedStyle(page, TIMELINE_BAR, project)
        expect(bar.background, `bar "${project}" (stage ${stage}) should paint ${hex}`).toEqual(
          rgbOf(hex)
        )
      }
    }
  )

  test(
    'APP-PAGES-DATATABLE-OPTIONCOLORS-010: record views derive an AA foreground against the declared fill rather than assuming one',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: two deliberately extreme declared fills — pale `#FDE68A` and
      // dark `#1E3A8A` — so no single fixed text colour can satisfy both
      await startServerWithSchema(recordColorApp)
      await executeQuery(PROJECT_ROWS)

      // WHEN: each of the three record views renders the pale record and the
      // dark one side by side
      const surfaces = [
        { label: 'kanban card', selector: KANBAN_CARD, ready: boardReady },
        { label: 'calendar event', selector: CALENDAR_EVENT, ready: calendarReady },
        { label: 'timeline bar', selector: TIMELINE_BAR, ready: timelineReady },
      ]

      // THEN: on every surface the label meets WCAG AA against the fill it sits on, and the two
      // foregrounds DIFFER — which is what separates a derived value from a hardcoded one that
      // happens to pass a single case.
      for (const { label, selector, ready } of surfaces) {
        await ready(page)
        const pale = await readPaintedStyle(page, selector, PROJECT_OF_STAGE.discovery)
        const dark = await readPaintedStyle(page, selector, PROJECT_OF_STAGE.build)

        // The author's hue renders AS DECLARED — never clamped, never substituted: the platform
        // derives, it does not clamp.
        expect(pale.background, `${label}: pale fill must render as declared`).toEqual(
          rgbOf(STAGE.discovery)
        )
        expect(dark.background, `${label}: dark fill must render as declared`).toEqual(
          rgbOf(STAGE.build)
        )

        // ...and the platform supplies the half of the pair it owns.
        expect(
          pale.contrast,
          `${label}: pale fill needs a dark derived label`
        ).toBeGreaterThanOrEqual(4.5)
        expect(
          dark.contrast,
          `${label}: dark fill needs a light derived label`
        ).toBeGreaterThanOrEqual(4.5)
        expect(pale.foreground, `${label}: foreground must be derived per fill`).not.toEqual(
          dark.foreground
        )
      }
    }
  )

  test(
    'APP-PAGES-DATATABLE-OPTIONCOLORS-011: a colorField whose options declare no colour still colours distinct values distinctly',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the SAME timeline bound to `phase`, whose options declare no colour at all
      await startServerWithSchema(recordColorApp)
      await executeQuery(PROJECT_ROWS)

      // WHEN: the uncoloured timeline renders
      await timelineReady(page, '/timeline-plain')

      // THEN: the fallback palette colours it — distinct values get distinct colours. Honouring
      // declarations must not blank the path for authors who declared nothing, so this is the guard
      // against making undeclared values render flat.
      const alpha = await readPaintedStyle(page, TIMELINE_BAR, PROJECT_OF_STAGE.discovery)
      const beta = await readPaintedStyle(page, TIMELINE_BAR, PROJECT_OF_STAGE.build)
      expect(alpha.background, 'undeclared values still get a fallback colour').not.toEqual(
        beta.background
      )

      // ...and no declared hue leaks onto a field that declared none — the two
      // paths stay separate rather than the fallback borrowing from `stage`.
      for (const hex of Object.values(STAGE)) {
        expect(alpha.background).not.toEqual(rgbOf(hex))
        expect(beta.background).not.toEqual(rgbOf(hex))
      }

      // ...while the DECLARED timeline in the same app does paint. Without
      // this pairing the test would pass on a build that honours nothing.
      await timelineReady(page, '/timeline')
      const declared = await readPaintedStyle(page, TIMELINE_BAR, PROJECT_OF_STAGE.launch)
      expect(declared.background).toEqual(rgbOf(STAGE.launch))
    }
  )

  test(
    'APP-PAGES-DATATABLE-OPTIONCOLORS-012: a value keeps the same colour when the record set around it changes',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a timeline where `discovery` appears before `build`
      await startServerWithSchema(recordColorApp)
      await executeQuery(PROJECT_ROWS)
      await timelineReady(page)

      // WHEN: the colour of `build` is recorded...
      const before = await readPaintedStyle(page, TIMELINE_BAR, PROJECT_OF_STAGE.build)
      expect(before.background, 'build must paint its declared hue').toEqual(rgbOf(STAGE.build))

      // ...and the record that preceded it is removed, so `build` becomes the
      // FIRST distinct value in the set
      await executeQuery(`DELETE FROM projects WHERE name = '${PROJECT_OF_STAGE.discovery}'`)
      await page.goto('/timeline')
      await expect(page.locator(TIMELINE_BAR)).toHaveCount(2)

      // THEN: its colour is unchanged. A colour must be a function of the author's declaration, not
      // of what else happens to be on screen: a record must not change colour because a DIFFERENT
      // record was deleted.
      const after = await readPaintedStyle(page, TIMELINE_BAR, PROJECT_OF_STAGE.build)
      expect(after.background, 'colour must not depend on the surrounding record set').toEqual(
        before.background
      )
      expect(after.background).toEqual(rgbOf(STAGE.build))
    }
  )

  test(
    'APP-PAGES-DATATABLE-OPTIONCOLORS-013: a kanban card stays monochrome for an uncoloured colorField while calendar and timeline fall back to their palette',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: two surfaces coloured by the SAME uncoloured field (`phase`) —
      // a board and a timeline — plus their declared-colour siblings
      await startServerWithSchema(recordColorApp)
      await executeQuery(PROJECT_ROWS)

      // WHEN: the board coloured by the uncoloured field renders
      await boardPlainReady(page)
      const alphaCard = await readPaintedStyle(page, KANBAN_CARD, PROJECT_OF_STAGE.discovery)
      const betaCard = await readPaintedStyle(page, KANBAN_CARD, PROJECT_OF_STAGE.build)

      // THEN: both cards paint the SAME surface. `phase` declares 'alpha' and 'beta' with no
      // colour, and a kanban card never invents a hue for an undeclared value. The difference
      // between the two surfaces is a RULE, not an oversight.
      expect(
        alphaCard.background,
        'an uncoloured colorField must not invent a per-value hue on a card'
      ).toEqual(betaCard.background)

      // WHEN: the timeline coloured by the SAME uncoloured field renders
      await timelineReady(page, '/timeline-plain')
      const alphaBar = await readPaintedStyle(page, TIMELINE_BAR, PROJECT_OF_STAGE.discovery)
      const betaBar = await readPaintedStyle(page, TIMELINE_BAR, PROJECT_OF_STAGE.build)

      // THEN: the bars DO differ: a timeline paints a hue per value from its palette. The two
      // halves of this assertion are the whole contract — a build that hands kanban a palette fails
      // the first, one that strips the timeline's fails the second.
      expect(
        alphaBar.background,
        'a surface that already painted a hue per value keeps doing so'
      ).not.toEqual(betaBar.background)

      // ...and the declared side still paints on the very surface that stays
      // monochrome when nothing is declared, so this cannot pass on a build
      // where kanban simply ignores colour altogether.
      await boardReady(page)
      const declaredCard = await readPaintedStyle(page, KANBAN_CARD, PROJECT_OF_STAGE.launch)
      expect(declaredCard.background).toEqual(rgbOf(STAGE.launch))
    }
  )

  test(
    'APP-PAGES-DATATABLE-OPTIONCOLORS-014: rowColorField fills each row with the declared option colour of its own value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a grid whose rows are coloured by a status field declaring two
      // distinct hues, with one row carrying no value at all
      await startServerWithSchema(rowColorApp)
      await executeQuery(TICKET_ROWS)

      // WHEN: the grid renders
      await ticketsReady(page)

      // THEN: each row paints the hex ITS OWN severity declared.
      const minor = await readRowPaint(page, 'T-1')
      const major = await readRowPaint(page, 'T-3')
      expect(minor.fill, "row T-1 (minor) should paint its declared '#FDE68A'").toEqual(
        rgbOf(SEVERITY.minor)
      )
      expect(major.fill, "row T-3 (major) should paint its declared '#1E3A8A'").toEqual(
        rgbOf(SEVERITY.major)
      )

      // ...the two fills are genuinely distinct, so this cannot pass on a build
      // that paints one colour for every row.
      expect(minor.fill).not.toEqual(major.fill)

      // ...and a row whose value is empty carries no fill at all. The colour is
      // a function of the VALUE, so no value means no colour — not a default.
      const empty = await readRowPaint(page, 'T-4')
      expect(empty.fill, 'an empty-valued row must not borrow a declared hue').not.toEqual(
        rgbOf(SEVERITY.minor)
      )
      expect(empty.fill).not.toEqual(rgbOf(SEVERITY.major))
    }
  )

  test(
    'APP-PAGES-DATATABLE-OPTIONCOLORS-015: a filled row derives an AA foreground against the declared fill rather than assuming one',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: two deliberately extreme declared fills — pale '#FDE68A' and
      // dark '#1E3A8A' — so no single fixed text colour can satisfy both
      await startServerWithSchema(rowColorApp)
      await executeQuery(TICKET_ROWS)

      // WHEN: the grid renders
      await ticketsReady(page)
      const pale = await readRowPaint(page, 'T-1')
      const dark = await readRowPaint(page, 'T-3')

      // THEN: the author's hue renders AS DECLARED — never clamped, never substituted, as on every
      // other surface.
      expect(pale.fill).toEqual(rgbOf(SEVERITY.minor))
      expect(dark.fill).toEqual(rgbOf(SEVERITY.major))

      // ...and the row's own text meets WCAG AA against the fill it now sits
      // on. A grid row's default foreground is tuned for the near-white table
      // surface; left alone it is unreadable on '#1E3A8A'.
      expect(pale.contrast, 'pale fill needs a dark derived foreground').toBeGreaterThanOrEqual(4.5)
      expect(dark.contrast, 'dark fill needs a light derived foreground').toBeGreaterThanOrEqual(
        4.5
      )

      // ...the two foregrounds genuinely differ, which is what separates a
      // derived value from a hardcoded one that happens to pass a single case.
      expect(pale.foreground, 'the foreground must be derived per fill').not.toEqual(
        dark.foreground
      )
    }
  )

  test(
    'APP-PAGES-DATATABLE-OPTIONCOLORS-016: a rowColorField whose options declare no colour fills nothing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the SAME grid bound to `queue`, whose options declare no colour
      await startServerWithSchema(rowColorApp)
      await executeQuery(TICKET_ROWS)

      // WHEN: that grid renders
      await ticketsReady(page, '/tickets-uncoloured')
      const triage = await readRowPaint(page, 'T-1')
      const done = await readRowPaint(page, 'T-2')

      // THEN: the two values paint the same thing — the grid invents no hue. Unlike the calendar
      // and the timeline, a table has no fallback palette: it would be inventing appearance no
      // author asked for. That is the same rule -013 pins on the kanban card, applied to the fourth
      // surface.
      //
      // (These two rows sit at opposite stripe parities, so they can only be
      // equal if striping is ALSO left alone here — which is the point: an
      // unfilled row is untouched by this feature.)
      expect(triage.fill, 'an uncoloured rowColorField must not invent a hue').not.toEqual(
        rgbOf(SEVERITY.minor)
      )
      expect(triage.fill).not.toEqual(rgbOf(SEVERITY.major))
      expect(done.fill).not.toEqual(rgbOf(SEVERITY.minor))
      expect(done.fill).not.toEqual(rgbOf(SEVERITY.major))

      // ...while the DECLARED grid in the same app does fill. Without this
      // pairing the test would pass on a build where nothing paints at all.
      await ticketsReady(page)
      expect((await readRowPaint(page, 'T-1')).fill).toEqual(rgbOf(SEVERITY.minor))
    }
  )

  test(
    'APP-PAGES-DATATABLE-OPTIONCOLORS-017: a selected filled row keeps the author fill, carries a visible non-fill selection mark, and is still announced as selected',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a coloured, selectable grid where T-1 and T-2 carry the SAME
      // declared severity — so an identically-filled unselected neighbour is
      // available as the comparison
      await startServerWithSchema(rowColorApp)
      await executeQuery(TICKET_ROWS)
      await ticketsReady(page)

      const before = await readRowPaint(page, 'T-1')
      expect(before.fill, 'precondition: T-1 carries the author fill').toEqual(
        rgbOf(SEVERITY.minor)
      )
      expect(before.ariaSelected).toBeNull()

      // WHEN: that row is selected
      await page.getByRole('checkbox', { name: 'Select row 1' }).check()
      const after = await readRowPaint(page, 'T-1')

      // THEN: the author's datum survives. Selection is CHROME and chrome must not overwrite the
      // app author's colour.
      expect(after.fill, 'selection must not repaint over the author fill').toEqual(
        rgbOf(SEVERITY.minor)
      )

      // ...the row still ANNOUNCES as selected, and its checkbox still reflects
      // it — the accessible half of the cue.
      expect(after.ariaSelected).toBe('true')
      await expect(page.getByRole('checkbox', { name: 'Select row 1' })).toBeChecked()

      // ...and the row now carries a VISIBLE mark it did not carry before. This
      // is the assertion that matters: `aria-selected` survives whatever we do,
      // so the risk being guarded is a selection that is announced but cannot
      // be SEEN. The signature spans box-shadow, outline and every border on
      // the row and its cells, so a ring, an inset shadow and a left border all
      // satisfy it — but a build that only ticks the checkbox does not.
      expect(after.cue, 'a selected row must carry a visible non-fill mark').not.toBe(before.cue)

      // ...and that mark is legible against the author's hue, whatever hue the
      // author picked — 3:1 is the WCAG floor for a non-text indicator. A cue
      // derived from the platform's own palette rather than from the fill fails
      // here the moment an author declares a colour close to it.
      const introduced = after.cueColors.filter(
        (c) => !before.cueColors.some((b) => b[0] === c[0] && b[1] === c[1] && b[2] === c[2])
      )
      expect(introduced.length, 'the selection mark must have a colour of its own').toBeGreaterThan(
        0
      )
      expect(
        Math.max(...introduced.map((c) => contrastOf(c, rgbOf(SEVERITY.minor)))),
        'the selection mark must stay legible over the declared fill'
      ).toBeGreaterThanOrEqual(3)

      // ...while its identically-coloured NEIGHBOUR is untouched, so the mark
      // is per-row and not a grid-wide repaint.
      const neighbour = await readRowPaint(page, 'T-2')
      expect(neighbour.fill).toEqual(rgbOf(SEVERITY.minor))
      expect(neighbour.ariaSelected).toBeNull()
      expect(neighbour.cue).toBe(before.cue)
    }
  )

  test(
    'APP-PAGES-DATATABLE-OPTIONCOLORS-018: hovering a filled row gives feedback without erasing the author fill',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a coloured grid whose dark row is the sharpest case — the plain grid's near-white
      // hover would replace '#1E3A8A' outright
      await startServerWithSchema(rowColorApp)
      await executeQuery(TICKET_ROWS)
      await ticketsReady(page)

      const idle = await readRowPaint(page, 'T-3')
      expect(idle.fill, 'precondition: T-3 carries the dark author fill').toEqual(
        rgbOf(SEVERITY.major)
      )

      // WHEN: the pointer rests on that row
      await page.getByRole('row').filter({ hasText: 'T-3' }).hover()
      // Settle the colour transition (`transition-colors` on the row) so the
      // read is the resting state rather than a frame mid-animation.
      await page.waitForTimeout(400)
      const hovered = await readRowPaint(page, 'T-3')

      // THEN: the author's fill is still there. Hover is chrome too: the declared hue must not
      // vanish whenever the pointer crosses the row.
      expect(hovered.fill, 'hover must not repaint over the author fill').toEqual(
        rgbOf(SEVERITY.major)
      )

      // ...and hover still gives feedback, moved to the non-fill channel. A row
      // that responds to nothing is a regression of its own.
      expect(hovered.cue, 'a hovered row must still show it is hovered').not.toBe(idle.cue)
    }
  )

  test(
    'APP-PAGES-DATATABLE-OPTIONCOLORS-019: striping is suppressed on filled rows only, leaving unfilled rows in the same grid striped',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a striped grid holding two rows of the SAME severity at opposite
      // stripe parities (T-1 even, T-2 odd) and two rows with NO severity, also
      // at opposite parities (T-4 odd, T-5 even)
      await startServerWithSchema(rowColorApp)
      await executeQuery(TICKET_ROWS)

      // WHEN: the grid renders
      await ticketsReady(page)

      // THEN: the two filled rows paint the SAME fill despite their parities.
      // Striping is a second fill, and two competing fills on one row are
      // unreadable — so on a filled row the author's colour is the only one.
      const evenFilled = await readRowPaint(page, 'T-1')
      const oddFilled = await readRowPaint(page, 'T-2')
      expect(
        oddFilled.fill,
        'the same declared value must paint identically at either stripe parity'
      ).toEqual(evenFilled.fill)
      expect(oddFilled.fill).toEqual(rgbOf(SEVERITY.minor))

      // ...while the UNFILLED rows in the very same grid still stripe. This is
      // the scoping made visible: the rule is per-row, not per-grid, so
      // declaring `rowColorField` does not silently disable `striped` for the
      // rows it does not colour.
      const oddPlain = await readRowPaint(page, 'T-4')
      const evenPlain = await readRowPaint(page, 'T-5')
      expect(
        oddPlain.fill,
        'an unfilled row keeps its stripe — suppression is scoped to filled rows'
      ).not.toEqual(evenPlain.fill)
    }
  )

  test(
    'APP-PAGES-DATATABLE-OPTIONCOLORS-020: a grid declaring no rowColorField keeps the default striping, hover and selection',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a striped, selectable grid that declares NO `rowColorField`
      await startServerWithSchema(rowColorApp)
      await executeQuery(TICKET_ROWS)

      // WHEN: it renders
      await ticketsReady(page, '/tickets-plain')

      // THEN: zebra striping is untouched — adjacent rows still differ.
      const even = await readRowPaint(page, 'T-1')
      const odd = await readRowPaint(page, 'T-2')
      expect(odd.fill, 'striping must be unchanged where nothing is filled').not.toEqual(even.fill)

      // ...selection still paints on the FILL channel for these rows. The row's own background is
      // transparent when idle and painted once selected; this assertion fails if the filled-row
      // rule leaks past the rows it is scoped to.
      expect(even.ownAlpha, 'precondition: an idle unfilled row paints no fill of its own').toBe(0)
      await page.getByRole('checkbox', { name: 'Select row 1' }).check()
      // Settle the colour transition, exactly as the hover read below does. On
      // THIS grid selection paints on the fill channel, and `transition-colors`
      // interpolates that background from transparent — so an immediate read can
      // legitimately sample alpha 0 mid-animation and fail its own precondition.
      await page.waitForTimeout(400)
      const selected = await readRowPaint(page, 'T-1')
      expect(selected.ownAlpha, 'selection must still use the fill channel here').toBeGreaterThan(0)
      expect(selected.ariaSelected).toBe('true')

      // ...and hover still paints on the fill channel too.
      await page.getByRole('row').filter({ hasText: 'T-5' }).hover()
      await page.waitForTimeout(400)
      const hovered = await readRowPaint(page, 'T-5')
      expect(hovered.fill, 'hover must still tint an unfilled row').not.toEqual(even.fill)

      // ...while the grid that DOES declare `rowColorField`, in the same app, paints its declared
      // hue. Without this pairing the whole test would pass on a build that ignores the key.
      await ticketsReady(page)
      expect((await readRowPaint(page, 'T-1')).fill).toEqual(rgbOf(SEVERITY.minor))
    }
  )

  test(
    'APP-PAGES-DATATABLE-OPTIONCOLORS-021: a single-select cell shows the option label, not the stored value, drawn in the option colour',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: posts whose status options declare a label and a colour — draft
      // is "Brouillon", published is "Publié"
      await startServerWithSchema(optionLabelsApp)
      for (const statement of POST_ROWS) await executeQuery(statement)

      // WHEN: the articles grid renders
      await labelsGridReady(page, '/articles', 'Portes ouvertes')

      // THEN: each status chip reads its label, painted in its own colour
      const brouillon = chipIn(page, 'Atelier robotique', 'Brouillon')
      await expect(brouillon).toBeVisible()
      await expect(brouillon).toHaveCSS('background-color', cssRgb(POST_STATUS.draft))
      const publie = chipIn(page, 'Portes ouvertes', 'Publié')
      await expect(publie).toBeVisible()
      await expect(publie).toHaveCSS('background-color', cssRgb(POST_STATUS.published))

      // AND: the stored values are printed nowhere in the grid
      const table = page.getByRole('table')
      await expect(table).not.toContainText('draft')
      await expect(table).not.toContainText('published')
    }
  )

  test(
    'APP-PAGES-DATATABLE-OPTIONCOLORS-022: each multi-select chip shows its option label, not the stored value, in that option colour',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a post filed under two categories whose options declare labels
      // ("Coding Club", "Actualités") and colours
      await startServerWithSchema(optionLabelsApp)
      for (const statement of POST_ROWS) await executeQuery(statement)

      // WHEN: the articles grid renders
      await labelsGridReady(page, '/articles', 'Portes ouvertes')

      // THEN: the cell holds one chip per category, each reading its label in its colour
      const club = chipIn(page, 'Portes ouvertes', 'Coding Club')
      const news = chipIn(page, 'Portes ouvertes', 'Actualités')
      await expect(club).toBeVisible()
      await expect(news).toBeVisible()
      await expect(club).toHaveCSS('background-color', cssRgb(CATEGORY['coding-club']))
      await expect(news).toHaveCSS('background-color', cssRgb(CATEGORY.actualites))

      // AND: the stored slugs are printed nowhere in the grid
      const table = page.getByRole('table')
      await expect(table).not.toContainText('coding-club')
      await expect(table).not.toContainText('actualites')
    }
  )

  test(
    'APP-PAGES-DATATABLE-OPTIONCOLORS-023: an option label written as a $t: key is shown translated into the page language, in the option colour',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: invoices whose status labels are translation keys, and a French page
      await startServerWithSchema(optionLabelsApp)
      for (const statement of INVOICE_ROWS) await executeQuery(statement)

      // WHEN: the invoices grid renders
      await labelsGridReady(page, '/factures', 'FAC-2026-015')

      // THEN: each chip reads the French translation of its key, in its colour
      const payee = chipIn(page, 'FAC-2026-014', 'Payée')
      const retard = chipIn(page, 'FAC-2026-015', 'En retard')
      await expect(payee).toBeVisible()
      await expect(retard).toBeVisible()
      await expect(payee).toHaveCSS('background-color', cssRgb(INVOICE_STATUS.paid))
      await expect(retard).toHaveCSS('background-color', cssRgb(INVOICE_STATUS.overdue))

      // AND: neither the stored value, the raw key, nor the English text is shown
      const table = page.getByRole('table')
      await expect(table).not.toContainText('paid')
      await expect(table).not.toContainText('overdue')
      await expect(table).not.toContainText('portal.status')
      await expect(table).not.toContainText('Overdue')
    }
  )

  // ==========================================================================
  // THE INK OF A FILLED ROW (-024..-031): see the banner above `filledInkApp`
  // for what each criterion measures. Each is a step of the regression below,
  // served by its row-colour boot.
  // ==========================================================================

  test(
    'APP-PAGES-DATATABLE-OPTIONCOLORS-024: the row number of a filled row reads at 4.5:1 or better against the fill, in light and dark mode',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: a grid with row numbers, its rows filled by their stage — one
      // pale stage colour and one dark custom hex — and a row with no stage
      await filledInkReady(page, startServerWithSchema, createAuthenticatedUser, executeQuery)

      // WHEN: each filled row's number is read on its fill, in light then dark mode
      const read = await expectInkOnFills(page, '[data-row-number]', AA)

      // THEN: every number read reached 4.5:1 (asserted per glyph above). Two rows in two modes
      // were measured.
      expect(read).toBe(4)
    }
  )

  test(
    'APP-PAGES-DATATABLE-OPTIONCOLORS-025: an empty value and a colour field written in a quiet tone stay readable on a filled row',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: two filled deals whose next step is empty, each with a brand colour
      await filledInkReady(page, startServerWithSchema, createAuthenticatedUser, executeQuery)

      // WHEN: the empty-value dash and the colour's hex are read on each fill, in both modes
      const read = await expectInkOnFills(
        page,
        `${cellOf('next_step')}, ${cellOf('brand_colour')}`,
        AA
      )

      // THEN: each reads at 4.5:1 or better, and the dash really was drawn
      // (two cells, two rows, two modes)
      expect(read).toBe(8)
      await expect(gridRow(page, PALE_DEAL).locator(cellOf('next_step'))).toHaveText('—')
    }
  )

  test(
    'APP-PAGES-DATATABLE-OPTIONCOLORS-026: a link in a filled row (url, email, phone) reads at 4.5:1 against the fill and stays underlined',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: filled deals with a website, an email and a phone number
      await filledInkReady(page, startServerWithSchema, createAuthenticatedUser, executeQuery)
      const links = ['website', 'contact_email', 'contact_phone'].map(cellOf).join(', ')

      // WHEN: each link is read on its fill, in both modes
      const read = await expectInkOnFills(page, links, AA)

      // THEN: each reads at 4.5:1 or better: three links, two rows, two modes
      expect(read).toBe(12)

      // AND: the underline still marks each as a link, so the colour is not the
      // only thing telling it apart from plain text (WCAG 1.4.1)
      for (const { deal } of FILLED) {
        const inks = await readInk(page, deal, links)
        expect(inks).toHaveLength(3)
        expect(inks.every((ink) => ink.underlined)).toBe(true)
      }
    }
  )

  test(
    'APP-PAGES-DATATABLE-OPTIONCOLORS-027: a formula and a duration in a filled row read at 4.5:1 against the fill, in light and dark mode',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: filled deals with a weighted amount (a formula) and a call length (a duration)
      await filledInkReady(page, startServerWithSchema, createAuthenticatedUser, executeQuery)

      // WHEN: both values are read on each fill, in both modes
      const read = await expectInkOnFills(
        page,
        `${cellOf('weighted')}, ${cellOf('call_length')}`,
        AA
      )

      // THEN: each reads at 4.5:1 or better
      expect(read).toBe(8)
      await expect(gridRow(page, PALE_DEAL).locator(cellOf('weighted'))).toHaveText(/^1[,\s]?440/)
    }
  )

  test(
    'APP-PAGES-DATATABLE-OPTIONCOLORS-028: the marks drawn in a filled row (checkbox tick and cross, rating stars, the expand toggle) stand out from the fill',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: a signed pale deal and an unsigned dark one, each rated, in a grid
      // that expands a row in place
      await filledInkReady(page, startServerWithSchema, createAuthenticatedUser, executeQuery)

      // WHEN: the checkbox glyph is read on each fill, in both modes
      const glyphs = await expectInkOnFills(page, cellOf('signed'), AA)

      // THEN: the tick and the cross are text and read at 4.5:1 or better
      expect(glyphs).toBe(4)
      await expect(gridRow(page, PALE_DEAL).locator(cellOf('signed'))).toHaveText('✓')
      await expect(gridRow(page, DARK_DEAL).locator(cellOf('signed'))).toHaveText('✗')

      // WHEN: the rating's stars, filled and empty, and the expand toggle are read
      const marks = await expectInkOnFills(page, `${cellOf('fit')}, button[aria-expanded]`, AA)

      // THEN: each mark reaches 3:1 against the fill (WCAG 1.4.11): five stars
      // and one toggle per row, at least one painted colour each
      expect(marks).toBeGreaterThanOrEqual(2 * 2 * 6)
      await expect(gridRow(page, DARK_DEAL).locator('button[aria-expanded]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATATABLE-OPTIONCOLORS-029: a chip, a linked record and a user in a filled row keep their own surface and read at 4.5:1 on it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: filled deals showing their stage chip, their company and their seller
      await filledInkReady(page, startServerWithSchema, createAuthenticatedUser, executeQuery)

      for (const mode of MODES) {
        // WHEN: the three cells are read on each filled row
        await setDarkMode(page, mode.dark)
        for (const { deal, fill } of FILLED) {
          const stage = await readInk(page, deal, cellOf('stage'))
          const drawnOnTheirOwn = [
            ...(await readInk(page, deal, cellOf('company'))),
            ...(await readInk(page, deal, cellOf('owner'))),
          ].filter((ink) => ink.kind === 'text')

          // THEN: every text in them reads at 4.5:1 against the surface it sits on
          for (const ink of [...stage, ...drawnOnTheirOwn]) {
            expect(
              ink.contrast,
              `"${ink.text}" on ${deal}, ${mode.name} mode`
            ).toBeGreaterThanOrEqual(4.5)
          }

          // AND: the company and the seller sit on their own pill, not on the row's fill, so the
          // row's ink is not painted into them
          expect(drawnOnTheirOwn.length).toBeGreaterThanOrEqual(2)
          expect(drawnOnTheirOwn.map((ink) => ink.text)).toContain('Camille Martin')
          for (const ink of drawnOnTheirOwn) {
            expect(ink.background, `"${ink.text}" keeps its own surface`).not.toEqual(rgbOf(fill))
          }

          // AND: the stage chip is the option's own fill with its derived ink
          expect(stage.map((ink) => ink.background)).toContainEqual(rgbOf(fill))
        }
      }
    }
  )

  test(
    'APP-PAGES-DATATABLE-OPTIONCOLORS-030: a row with no fill in a coloured grid draws exactly what the same row draws in a grid declaring no rowColorField',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the deal with no stage, shown by a coloured grid and by the same grid without colours
      await filledInkReady(page, startServerWithSchema, createAuthenticatedUser, executeQuery)
      const cells = [
        '[data-row-number]',
        ...['weighted', 'website', 'signed', 'fit', 'brand_colour', 'next_step'].map(cellOf),
        'button[aria-expanded]',
      ].join(', ')

      for (const mode of MODES) {
        // WHEN: its cells are read in both grids, in the same mode
        await openFilledInkGrid(page, '/deals')
        await setDarkMode(page, mode.dark)
        const coloured = await readInk(page, PLAIN_DEAL, cells)
        await openFilledInkGrid(page, '/deals-plain')
        await setDarkMode(page, mode.dark)
        const plain = await readInk(page, PLAIN_DEAL, cells)

        // THEN: every glyph keeps the theme's colour on the theme's surface: the row's ink touches
        // filled rows only
        expect(coloured.length).toBeGreaterThan(8)
        expect(
          coloured.map((ink) => [ink.text, ink.color, ink.background]),
          `${mode.name} mode`
        ).toEqual(plain.map((ink) => [ink.text, ink.color, ink.background]))
      }
    }
  )

  test(
    'APP-PAGES-DATATABLE-OPTIONCOLORS-031: an accessibility scan of a filled grid finds no colour-contrast violation, in light and dark mode',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the filled grid, with every kind of cell measured above
      await filledInkReady(page, startServerWithSchema, createAuthenticatedUser, executeQuery)

      for (const mode of MODES) {
        // WHEN: the grid is scanned with the WCAG 2.1 AA colour-contrast rule
        await setDarkMode(page, mode.dark)
        const results = await new AxeBuilder({ page })
          .include('table')
          .withRules(['color-contrast'])
          .analyze()

        // THEN: no node of the grid is reported
        expect(
          results.violations.flatMap((v) => v.nodes.map((n) => n.target.join(' '))),
          `${mode.name} mode`
        ).toEqual([])
      }
    }
  )

  // -032 and -033 complete -024..-031: what a chip with NO surface of its own draws (`badgeForm:
  // outline-dot`), and what a value shown through a column `format` draws. Both sit on the fill, so
  // both take the row's ink.

  test(
    'APP-PAGES-DATATABLE-OPTIONCOLORS-032: an outlined chip in a filled row, having no surface of its own, draws its label in the row colour and reads at 4.5:1 against the fill',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: a grid filled by stage whose stage column draws an outlined chip
      // with a leading dot (`badgeForm: outline-dot`), one deal on a pale fill
      // and one on a dark fill
      await filledInkReady(page, startServerWithSchema, createAuthenticatedUser, executeQuery)
      await openFilledInkGrid(page, '/deals-outlined')

      // WHEN: each stage label is read on its fill, in light then dark mode
      const read = await expectInkOnFills(page, cellOf('stage'), AA)

      // THEN: each label sits on the row's fill, not on a chip surface, and reads at 4.5:1 or
      // better on it (asserted per glyph above). One label, two rows, two modes.
      expect(read).toBe(4)
      await expect(gridRow(page, PALE_DEAL).locator(cellOf('stage'))).toHaveText('Lead')
      await expect(gridRow(page, DARK_DEAL).locator(cellOf('stage'))).toHaveText('Won')
    }
  )

  test(
    'APP-PAGES-DATATABLE-OPTIONCOLORS-033: a value shown through a column format (currency, duration) in a filled row reads at 4.5:1 against the fill, in light and dark mode',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: a filled grid showing the weighted amount with `format: currency`
      // and the call length with `format: duration`
      await filledInkReady(page, startServerWithSchema, createAuthenticatedUser, executeQuery)
      await openFilledInkGrid(page, '/deals-outlined')

      // WHEN: both readouts are read on each fill, in both modes
      const read = await expectInkOnFills(
        page,
        `${cellOf('weighted')}, ${cellOf('call_length')}`,
        AA
      )

      // THEN: each takes the row's ink and reads at 4.5:1 or better; and the format really applied
      // (a currency readout of 1,200 x 1.2, not the bare 1440)
      expect(read).toBeGreaterThanOrEqual(8)
      await expect(gridRow(page, PALE_DEAL).locator(cellOf('weighted'))).toHaveText(/\$1,440\.00/)
    }
  )

  test(
    'APP-PAGES-DATATABLE-OPTIONCOLORS-034: should colour the options of a calendar’s and a timeline’s colorField that declare no colour with the app’s `chart-1`, `chart-2`, … by their place in the option list, a declared option keeping its own',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a dispatch app whose design declares its chart series, and whose
      // delivery stage has five options, only `shipped` declaring a colour
      const CHART = ['#1D4ED8', '#B91C1C', '#047857', '#7C3AED', '#B45309'] as const
      const SHIPPED = '#0F766E'
      await startServerWithSchema({
        name: 'dispatch',
        design: {
          colors: {
            'chart-1': CHART[0],
            'chart-2': CHART[1],
            'chart-3': CHART[2],
            'chart-4': CHART[3],
            'chart-5': CHART[4],
          },
        },
        tables: [
          {
            name: 'deliveries',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'start_date', type: 'date' },
              { name: 'end_date', type: 'date' },
              { name: 'event_at', type: 'datetime' },
              {
                name: 'stage',
                type: 'status',
                options: [
                  { value: 'queued' },
                  { value: 'packed' },
                  { value: 'shipped', color: SHIPPED },
                  { value: 'delayed' },
                  { value: 'returned' },
                ],
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'calendar',
            path: '/calendar',
            meta: { lang: 'en-US', title: 'Calendar', description: 'Delivery calendar' },
            components: [
              {
                type: 'event-calendar',
                dataSource: { table: 'deliveries' },
                dateField: 'event_at',
                defaultView: 'month',
                labelField: 'name',
                colorField: 'stage',
              },
            ],
          },
          {
            name: 'timeline',
            path: '/timeline',
            meta: { lang: 'en-US', title: 'Timeline', description: 'Delivery timeline' },
            components: [
              {
                type: 'timeline',
                dataSource: { table: 'deliveries' },
                props: {
                  startField: 'start_date',
                  endField: 'end_date',
                  labelField: 'name',
                  colorField: 'stage',
                },
              },
            ],
          },
        ],
      })
      const DELIVERY_OF_STAGE = {
        queued: 'Harbour Café, 40 crates',
        packed: 'Nordic Bakery, 12 crates',
        shipped: 'Lindqvist Hotel, 75 crates',
        delayed: 'Le Verger, 8 crates',
        returned: 'Copper Kettle, 3 crates',
      } as const
      const stages = Object.keys(DELIVERY_OF_STAGE) as (keyof typeof DELIVERY_OF_STAGE)[]
      for (const [index, stage] of stages.entries()) {
        await executeQuery(
          `INSERT INTO deliveries (name, start_date, end_date, event_at, stage)
           VALUES ('${DELIVERY_OF_STAGE[stage]}', '2026-04-0${index + 1}', '2026-04-1${index}',
                   CURRENT_DATE + INTERVAL '${9 + index} hours', '${stage}')`
        )
      }
      const expected = {
        queued: CHART[0],
        packed: CHART[1],
        shipped: SHIPPED,
        delayed: CHART[3],
        returned: CHART[4],
      } as const

      for (const [path, selector] of [
        ['/calendar', CALENDAR_EVENT],
        ['/timeline', TIMELINE_BAR],
      ] as const) {
        // WHEN: the dispatcher opens the view
        await page.goto(path)
        await expect(page.locator(selector)).toHaveCount(5)

        // THEN: each uncoloured option paints the chart colour of its place in
        // the option list, the declared one its own, all five distinct, each
        // label readable on its fill
        const painted: string[] = []
        for (const stage of stages) {
          const style = await readPaintedStyle(page, selector, DELIVERY_OF_STAGE[stage])
          expect(style.background, `${path}: ${stage}`).toEqual(rgbOf(expected[stage]))
          expect(style.contrast, `${path}: ${stage} label`).toBeGreaterThanOrEqual(4.5)
          painted.push(style.background.join(','))
        }
        expect(new Set(painted).size, `${path}: five distinct fills`).toBe(5)
      }
    }
  )

  test(
    'APP-PAGES-DATATABLE-OPTIONCOLORS-035: should send no option of a calendar’s or a timeline’s colorField to a reader who may not read that field, drawing their events and bars in one neutral colour',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: an HR desk whose case review stage only an admin may read,
      // coloured on a calendar and a timeline every member can open
      await startServerWithSchema({
        name: 'hr-desk',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
        tables: [
          {
            name: 'cases',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'start_date', type: 'date' },
              { name: 'end_date', type: 'date' },
              { name: 'event_at', type: 'datetime' },
              {
                name: 'review_stage',
                type: 'status',
                options: [
                  { value: 'misconduct-inquiry' },
                  { value: 'final-warning', color: '#B91C1C' },
                  { value: 'dismissal-hearing' },
                ],
              },
            ],
            permissions: {
              read: 'authenticated',
              fields: [{ field: 'review_stage', read: ['admin'] }],
            },
          },
        ],
        pages: [
          {
            name: 'calendar',
            path: '/calendar',
            meta: { lang: 'en-US', title: 'Calendar', description: 'Case calendar' },
            components: [
              {
                type: 'event-calendar',
                dataSource: { table: 'cases' },
                dateField: 'event_at',
                defaultView: 'month',
                labelField: 'name',
                colorField: 'review_stage',
              },
            ],
          },
          {
            name: 'timeline',
            path: '/timeline',
            meta: { lang: 'en-US', title: 'Timeline', description: 'Case timeline' },
            components: [
              {
                type: 'timeline',
                dataSource: { table: 'cases' },
                props: {
                  startField: 'start_date',
                  endField: 'end_date',
                  labelField: 'name',
                  colorField: 'review_stage',
                },
              },
            ],
          },
        ],
      })
      const CASES = [
        ['Case 114', 'misconduct-inquiry'],
        ['Case 115', 'final-warning'],
        ['Case 116', 'dismissal-hearing'],
      ] as const
      for (const [index, [name, stage]] of CASES.entries()) {
        await executeQuery(
          `INSERT INTO cases (name, start_date, end_date, event_at, review_stage)
           VALUES ('${name}', '2026-04-0${index + 1}', '2026-04-1${index}',
                   CURRENT_DATE + INTERVAL '${9 + index} hours', '${stage}')`
        )
      }
      const OPTION_NAMES = ['misconduct-inquiry', 'final-warning', 'dismissal-hearing']

      // WHEN: a member, who may not read the review stage, opens each view
      await createAuthenticatedMember({ email: 'member@example.com' })
      for (const [path, selector] of [
        ['/calendar', CALENDAR_EVENT],
        ['/timeline', TIMELINE_BAR],
      ] as const) {
        const served = await (await page.request.get(path)).text()
        await page.goto(path)
        await expect(page.locator(selector)).toHaveCount(3)

        // THEN: no option of the field reaches the page, served or mounted
        for (const option of OPTION_NAMES) {
          expect(served, `${path}: ${option} served`).not.toContain(option)
          expect(await page.content(), `${path}: ${option} mounted`).not.toContain(option)
        }

        // AND: every case is drawn in one neutral colour, none in the declared red
        const fills = new Set<string>()
        for (const [name] of CASES) {
          const style = await readPaintedStyle(page, selector, name)
          expect(style.background, `${path}: ${name}`).not.toEqual(rgbOf('#B91C1C'))
          fills.add(style.background.join(','))
        }
        expect(fills.size, `${path}: one neutral colour`).toBe(1)
      }

      // WHEN: an admin, who may read the review stage, opens the calendar
      await page.context().clearCookies()
      await createAuthenticatedAdmin({ email: 'admin@example.com' })
      await page.goto('/calendar')
      await expect(page.locator(CALENDAR_EVENT)).toHaveCount(3)

      // THEN: the stage's options reach her page and colour the cases as
      // declared: the control that the absence above was the permission, not
      // a calendar that colours nothing
      expect(await (await page.request.get('/calendar')).text()).toContain('misconduct-inquiry')
      const warned = await readPaintedStyle(page, CALENDAR_EVENT, 'Case 115')
      expect(warned.background).toEqual(rgbOf('#B91C1C'))
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — one optimized workflow over the same grid.
  // Single-dialect (postgres): chip painting is a client-side render concern.
  // ==========================================================================
  test(
    'APP-PAGES-DATATABLE-OPTIONCOLORS-REGRESSION: declared option colours paint as fills across all three selection types, with derived AA foregrounds, on both surfaces, leaving uncoloured options untouched',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedUser,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      await startServerWithSchema(optionColorsApp)
      await executeQuery(ORDER_ROWS)
      await gridReady(page)

      await test.step('APP-PAGES-DATATABLE-OPTIONCOLORS-001: five status options paint five distinct fills', async () => {
        const painted: string[] = []
        for (const [value, hex] of Object.entries(ORDER_STATUS)) {
          const chip = await readChipStyle(page, value)
          expect(chip.background).toEqual(rgbOf(hex))
          painted.push(chip.background.join(','))
        }
        expect(new Set(painted).size).toBe(5)
      })

      await test.step('APP-PAGES-DATATABLE-OPTIONCOLORS-002: a single-select option colour paints its chip fill', async () => {
        expect((await readChipStyle(page, 'low')).background).toEqual(rgbOf(PRIORITY.low))
        expect((await readChipStyle(page, 'high')).background).toEqual(rgbOf(PRIORITY.high))
      })

      await test.step('APP-PAGES-DATATABLE-OPTIONCOLORS-003: each multi-select chip paints its own option colour', async () => {
        const fragile = await readChipStyle(page, 'fragile')
        const express = await readChipStyle(page, 'express')
        expect(fragile.background).toEqual(rgbOf('#7C3AED'))
        expect(express.background).toEqual(rgbOf('#0EA5E9'))
      })

      await test.step('APP-PAGES-DATATABLE-OPTIONCOLORS-004: the platform derives an AA foreground and a delimiting border', async () => {
        const pale = await readChipStyle(page, 'low')
        const dark = await readChipStyle(page, 'high')
        expect(pale.contrast).toBeGreaterThanOrEqual(4.5)
        expect(dark.contrast).toBeGreaterThanOrEqual(4.5)
        expect(pale.foreground).not.toEqual(dark.foreground)
        expect(pale.borderWidth).toBeGreaterThan(0)
        expect(pale.borderColor).not.toEqual(pale.background)
      })

      await test.step('APP-PAGES-DATATABLE-OPTIONCOLORS-005: the declared hex is a fill, never text, on both surfaces', async () => {
        await setDarkMode(page, false)
        const light = await readChipStyle(page, 'cancelled')
        expect(light.background).toEqual(rgbOf(ORDER_STATUS.cancelled))
        expect(light.foreground).not.toEqual(rgbOf(ORDER_STATUS.cancelled))

        await setDarkMode(page, true)
        const dark = await readChipStyle(page, 'cancelled')
        expect(dark.background).toEqual(rgbOf(ORDER_STATUS.cancelled))
        expect(dark.contrast).toBeGreaterThanOrEqual(4.5)
        await setDarkMode(page, false)
      })

      await test.step('APP-PAGES-DATATABLE-OPTIONCOLORS-006: an option declaring no colour is not repainted', async () => {
        const queued = await readChipStyle(page, 'queued')
        const done = await readChipStyle(page, 'done')
        expect(queued.background).toEqual(done.background)
        expect((await readChipStyle(page, 'shipped')).background).toEqual(
          rgbOf(ORDER_STATUS.shipped)
        )
      })

      {
        await test.step('APP-PAGES-DATATABLE-OPTIONCOLORS-REGRESSION-2: colorField resolves declared option colours with derived AA foregrounds across kanban, calendar and timeline, leaving undeclared fields on the existing palette', async () => {
          await startServerWithSchema(recordColorApp, { freshDatabase: true })
          await executeQuery(PROJECT_ROWS)
        })

        await test.step('APP-PAGES-DATATABLE-OPTIONCOLORS-007: a kanban card paints its declared option colour', async () => {
          await boardReady(page)
          for (const [stage, hex] of Object.entries(STAGE)) {
            const project = PROJECT_OF_STAGE[stage as keyof typeof PROJECT_OF_STAGE]
            expect((await readPaintedStyle(page, KANBAN_CARD, project)).background).toEqual(
              rgbOf(hex)
            )
          }
        })

        await test.step('APP-PAGES-DATATABLE-OPTIONCOLORS-008: a calendar event paints its declared option colour', async () => {
          await calendarReady(page)
          for (const [stage, hex] of Object.entries(STAGE)) {
            const project = PROJECT_OF_STAGE[stage as keyof typeof PROJECT_OF_STAGE]
            expect((await readPaintedStyle(page, CALENDAR_EVENT, project)).background).toEqual(
              rgbOf(hex)
            )
          }
        })

        await test.step('APP-PAGES-DATATABLE-OPTIONCOLORS-009: a timeline bar paints its declared option colour', async () => {
          await timelineReady(page)
          for (const [stage, hex] of Object.entries(STAGE)) {
            const project = PROJECT_OF_STAGE[stage as keyof typeof PROJECT_OF_STAGE]
            expect((await readPaintedStyle(page, TIMELINE_BAR, project)).background).toEqual(
              rgbOf(hex)
            )
          }
        })

        await test.step('APP-PAGES-DATATABLE-OPTIONCOLORS-010: each surface derives an AA foreground against the declared fill', async () => {
          for (const { selector, ready } of [
            { selector: KANBAN_CARD, ready: boardReady },
            { selector: CALENDAR_EVENT, ready: calendarReady },
            { selector: TIMELINE_BAR, ready: timelineReady },
          ]) {
            await ready(page)
            const pale = await readPaintedStyle(page, selector, PROJECT_OF_STAGE.discovery)
            const dark = await readPaintedStyle(page, selector, PROJECT_OF_STAGE.build)
            expect(pale.contrast).toBeGreaterThanOrEqual(4.5)
            expect(dark.contrast).toBeGreaterThanOrEqual(4.5)
            expect(pale.foreground).not.toEqual(dark.foreground)
          }
        })

        await test.step('APP-PAGES-DATATABLE-OPTIONCOLORS-011: a field declaring no option colours keeps the existing palette', async () => {
          await timelineReady(page, '/timeline-plain')
          const alpha = await readPaintedStyle(page, TIMELINE_BAR, PROJECT_OF_STAGE.discovery)
          const beta = await readPaintedStyle(page, TIMELINE_BAR, PROJECT_OF_STAGE.build)
          expect(alpha.background).not.toEqual(beta.background)
          for (const hex of Object.values(STAGE)) {
            expect(alpha.background).not.toEqual(rgbOf(hex))
          }
        })

        await test.step('APP-PAGES-DATATABLE-OPTIONCOLORS-013: kanban stays monochrome for an uncoloured colorField while timeline falls back', async () => {
          await boardPlainReady(page)
          const alphaCard = await readPaintedStyle(page, KANBAN_CARD, PROJECT_OF_STAGE.discovery)
          const betaCard = await readPaintedStyle(page, KANBAN_CARD, PROJECT_OF_STAGE.build)
          expect(alphaCard.background).toEqual(betaCard.background)

          await timelineReady(page, '/timeline-plain')
          const alphaBar = await readPaintedStyle(page, TIMELINE_BAR, PROJECT_OF_STAGE.discovery)
          const betaBar = await readPaintedStyle(page, TIMELINE_BAR, PROJECT_OF_STAGE.build)
          expect(alphaBar.background).not.toEqual(betaBar.background)
        })

        await test.step('APP-PAGES-DATATABLE-OPTIONCOLORS-012: a value keeps its colour when the record set changes', async () => {
          await timelineReady(page)
          const before = await readPaintedStyle(page, TIMELINE_BAR, PROJECT_OF_STAGE.build)
          await executeQuery(`DELETE FROM projects WHERE name = '${PROJECT_OF_STAGE.discovery}'`)
          await page.goto('/timeline')
          await expect(page.locator(TIMELINE_BAR)).toHaveCount(2)
          const after = await readPaintedStyle(page, TIMELINE_BAR, PROJECT_OF_STAGE.build)
          expect(after.background).toEqual(before.background)
          expect(after.background).toEqual(rgbOf(STAGE.build))
        })
      }

      {
        await test.step('APP-PAGES-DATATABLE-OPTIONCOLORS-REGRESSION-3: rowColorField fills grid rows with declared option colours and derived AA foregrounds, moves selection and hover off the fill, and suppresses striping on filled rows only', async () => {
          await startServerWithSchema(rowColorAndInkApp, { freshDatabase: true })
          await executeQuery(TICKET_ROWS)
        })

        await test.step('APP-PAGES-DATATABLE-OPTIONCOLORS-014: each row fills with its own declared option colour', async () => {
          await ticketsReady(page)
          expect((await readRowPaint(page, 'T-1')).fill).toEqual(rgbOf(SEVERITY.minor))
          expect((await readRowPaint(page, 'T-3')).fill).toEqual(rgbOf(SEVERITY.major))
          const empty = await readRowPaint(page, 'T-4')
          expect(empty.fill).not.toEqual(rgbOf(SEVERITY.minor))
          expect(empty.fill).not.toEqual(rgbOf(SEVERITY.major))
        })

        await test.step('APP-PAGES-DATATABLE-OPTIONCOLORS-015: a filled row derives an AA foreground against its fill', async () => {
          const pale = await readRowPaint(page, 'T-1')
          const dark = await readRowPaint(page, 'T-3')
          expect(pale.contrast).toBeGreaterThanOrEqual(4.5)
          expect(dark.contrast).toBeGreaterThanOrEqual(4.5)
          expect(pale.foreground).not.toEqual(dark.foreground)
        })

        await test.step('APP-PAGES-DATATABLE-OPTIONCOLORS-019: striping is suppressed on filled rows only', async () => {
          const evenFilled = await readRowPaint(page, 'T-1')
          const oddFilled = await readRowPaint(page, 'T-2')
          expect(oddFilled.fill).toEqual(evenFilled.fill)
          const oddPlain = await readRowPaint(page, 'T-4')
          const evenPlain = await readRowPaint(page, 'T-5')
          expect(oddPlain.fill).not.toEqual(evenPlain.fill)
        })

        await test.step('APP-PAGES-DATATABLE-OPTIONCOLORS-017: a selected filled row keeps its fill, is marked, and stays announced', async () => {
          const before = await readRowPaint(page, 'T-1')
          await page.getByRole('checkbox', { name: 'Select row 1' }).check()
          const after = await readRowPaint(page, 'T-1')
          expect(after.fill).toEqual(rgbOf(SEVERITY.minor))
          expect(after.ariaSelected).toBe('true')
          await expect(page.getByRole('checkbox', { name: 'Select row 1' })).toBeChecked()
          expect(after.cue).not.toBe(before.cue)
          const introduced = after.cueColors.filter(
            (c) => !before.cueColors.some((b) => b[0] === c[0] && b[1] === c[1] && b[2] === c[2])
          )
          expect(
            Math.max(...introduced.map((c) => contrastOf(c, rgbOf(SEVERITY.minor))))
          ).toBeGreaterThanOrEqual(3)
          await page.getByRole('checkbox', { name: 'Select row 1' }).uncheck()
        })

        await test.step('APP-PAGES-DATATABLE-OPTIONCOLORS-018: hover gives feedback without erasing the fill', async () => {
          const idle = await readRowPaint(page, 'T-3')
          await page.getByRole('row').filter({ hasText: 'T-3' }).hover()
          await page.waitForTimeout(400)
          const hovered = await readRowPaint(page, 'T-3')
          expect(hovered.fill).toEqual(rgbOf(SEVERITY.major))
          expect(hovered.cue).not.toBe(idle.cue)
        })

        await test.step('APP-PAGES-DATATABLE-OPTIONCOLORS-016: an uncoloured rowColorField fills nothing', async () => {
          await ticketsReady(page, '/tickets-uncoloured')
          const triage = await readRowPaint(page, 'T-1')
          expect(triage.fill).not.toEqual(rgbOf(SEVERITY.minor))
          expect(triage.fill).not.toEqual(rgbOf(SEVERITY.major))
        })

        await test.step('APP-PAGES-DATATABLE-OPTIONCOLORS-020: a grid declaring no rowColorField is unchanged', async () => {
          await ticketsReady(page, '/tickets-plain')
          const even = await readRowPaint(page, 'T-1')
          const odd = await readRowPaint(page, 'T-2')
          expect(odd.fill).not.toEqual(even.fill)
          expect(even.ownAlpha).toBe(0)
          await page.getByRole('checkbox', { name: 'Select row 1' }).check()
          // Settle `transition-colors`: selection paints on the fill channel here,
          // so an immediate read can sample alpha 0 mid-animation.
          await page.waitForTimeout(400)
          expect((await readRowPaint(page, 'T-1')).ownAlpha).toBeGreaterThan(0)
        })

        await test.step('APP-PAGES-DATATABLE-OPTIONCOLORS-024: the row number of a filled row reads at 4.5:1 or better against the fill', async () => {
          const { user } = await createAuthenticatedUser({
            email: 'camille@fernhill.example',
            password: 'SecurePass123!',
            name: 'Camille Martin',
          })
          await executeQuery(filledInkRows(user.id))
          await openFilledInkGrid(page, '/deals')
          expect(await expectInkOnFills(page, '[data-row-number]', AA)).toBe(4)
        })

        await test.step('APP-PAGES-DATATABLE-OPTIONCOLORS-025: an empty value and a colour field stay readable on a filled row', async () => {
          const quiet = `${cellOf('next_step')}, ${cellOf('brand_colour')}`
          expect(await expectInkOnFills(page, quiet, AA)).toBe(8)
          await expect(gridRow(page, PALE_DEAL).locator(cellOf('next_step'))).toHaveText('—')
        })

        await test.step('APP-PAGES-DATATABLE-OPTIONCOLORS-026: a link in a filled row reads at 4.5:1 and stays underlined', async () => {
          const links = ['website', 'contact_email', 'contact_phone'].map(cellOf).join(', ')
          expect(await expectInkOnFills(page, links, AA)).toBe(12)
          for (const { deal } of FILLED) {
            const inks = await readInk(page, deal, links)
            expect(inks).toHaveLength(3)
            expect(inks.every((ink) => ink.underlined)).toBe(true)
          }
        })

        await test.step('APP-PAGES-DATATABLE-OPTIONCOLORS-027: a formula and a duration in a filled row read at 4.5:1', async () => {
          const computed = `${cellOf('weighted')}, ${cellOf('call_length')}`
          expect(await expectInkOnFills(page, computed, AA)).toBe(8)
          await expect(gridRow(page, PALE_DEAL).locator(cellOf('weighted'))).toHaveText(
            /^1[,\s]?440/
          )
        })

        await test.step('APP-PAGES-DATATABLE-OPTIONCOLORS-028: the marks drawn in a filled row stand out from the fill', async () => {
          expect(await expectInkOnFills(page, cellOf('signed'), AA)).toBe(4)
          await expect(gridRow(page, PALE_DEAL).locator(cellOf('signed'))).toHaveText('✓')
          await expect(gridRow(page, DARK_DEAL).locator(cellOf('signed'))).toHaveText('✗')
          const marks = await expectInkOnFills(page, `${cellOf('fit')}, button[aria-expanded]`, AA)
          expect(marks).toBeGreaterThanOrEqual(2 * 2 * 6)
        })

        await test.step('APP-PAGES-DATATABLE-OPTIONCOLORS-029: a chip, a linked record and a user keep their own surface', async () => {
          for (const mode of MODES) {
            await setDarkMode(page, mode.dark)
            for (const { deal, fill } of FILLED) {
              const stage = await readInk(page, deal, cellOf('stage'))
              const ownSurface = [
                ...(await readInk(page, deal, cellOf('company'))),
                ...(await readInk(page, deal, cellOf('owner'))),
              ].filter((ink) => ink.kind === 'text')
              for (const ink of [...stage, ...ownSurface]) {
                expect(ink.contrast, `"${ink.text}", ${mode.name}`).toBeGreaterThanOrEqual(4.5)
              }
              expect(ownSurface.map((ink) => ink.text)).toContain('Camille Martin')
              for (const ink of ownSurface) expect(ink.background).not.toEqual(rgbOf(fill))
              expect(stage.map((ink) => ink.background)).toContainEqual(rgbOf(fill))
            }
          }
        })

        await test.step('APP-PAGES-DATATABLE-OPTIONCOLORS-030: a row with no fill draws what the uncoloured grid draws', async () => {
          const cells = [
            '[data-row-number]',
            ...['weighted', 'website', 'signed', 'fit', 'brand_colour', 'next_step'].map(cellOf),
            'button[aria-expanded]',
          ].join(', ')
          for (const mode of MODES) {
            await openFilledInkGrid(page, '/deals')
            await setDarkMode(page, mode.dark)
            const coloured = await readInk(page, PLAIN_DEAL, cells)
            await openFilledInkGrid(page, '/deals-plain')
            await setDarkMode(page, mode.dark)
            const plain = await readInk(page, PLAIN_DEAL, cells)
            expect(coloured.length).toBeGreaterThan(8)
            expect(coloured.map((ink) => [ink.text, ink.color, ink.background])).toEqual(
              plain.map((ink) => [ink.text, ink.color, ink.background])
            )
          }
        })

        await test.step('APP-PAGES-DATATABLE-OPTIONCOLORS-031: an accessibility scan of a filled grid finds no contrast violation', async () => {
          await openFilledInkGrid(page, '/deals')
          for (const mode of MODES) {
            await setDarkMode(page, mode.dark)
            const results = await new AxeBuilder({ page })
              .include('table')
              .withRules(['color-contrast'])
              .analyze()
            expect(
              results.violations.flatMap((v) => v.nodes.map((n) => n.target.join(' '))),
              `${mode.name} mode`
            ).toEqual([])
          }
          await setDarkMode(page, false)
        })

        await test.step('APP-PAGES-DATATABLE-OPTIONCOLORS-032: an outlined chip in a filled row draws its label in the row colour', async () => {
          await openFilledInkGrid(page, '/deals-outlined')
          expect(await expectInkOnFills(page, cellOf('stage'), AA)).toBe(4)
          await expect(gridRow(page, PALE_DEAL).locator(cellOf('stage'))).toHaveText('Lead')
          await expect(gridRow(page, DARK_DEAL).locator(cellOf('stage'))).toHaveText('Won')
          await setDarkMode(page, false)
        })

        await test.step('APP-PAGES-DATATABLE-OPTIONCOLORS-033: a value shown through a column format reads at 4.5:1 on a filled row', async () => {
          const formatted = `${cellOf('weighted')}, ${cellOf('call_length')}`
          expect(await expectInkOnFills(page, formatted, AA)).toBeGreaterThanOrEqual(8)
          await expect(gridRow(page, PALE_DEAL).locator(cellOf('weighted'))).toHaveText(
            /\$1,440\.00/
          )
          await setDarkMode(page, false)
        })
      }

      {
        await test.step('APP-PAGES-DATATABLE-OPTIONCOLORS-REGRESSION-4: a reader sees every option chip by its label, translated, in its colour, and never the stored value', async () => {
          await startServerWithSchema(optionLabelsApp, { freshDatabase: true })
          for (const statement of [...POST_ROWS, ...INVOICE_ROWS]) await executeQuery(statement)
        })

        await test.step('APP-PAGES-DATATABLE-OPTIONCOLORS-021: a single-select cell shows the option label in the option colour', async () => {
          await labelsGridReady(page, '/articles', 'Portes ouvertes')
          await expect(chipIn(page, 'Portes ouvertes', 'Publié')).toHaveCSS(
            'background-color',
            cssRgb(POST_STATUS.published)
          )
          await expect(page.getByRole('table')).not.toContainText('published')
        })

        await test.step('APP-PAGES-DATATABLE-OPTIONCOLORS-022: each multi-select chip shows its option label in that option colour', async () => {
          await expect(chipIn(page, 'Portes ouvertes', 'Coding Club')).toHaveCSS(
            'background-color',
            cssRgb(CATEGORY['coding-club'])
          )
          await expect(page.getByRole('table')).not.toContainText('coding-club')
        })

        await test.step('APP-PAGES-DATATABLE-OPTIONCOLORS-023: a $t: option label is shown translated, in the option colour', async () => {
          await labelsGridReady(page, '/factures', 'FAC-2026-015')
          await expect(chipIn(page, 'FAC-2026-014', 'Payée')).toHaveCSS(
            'background-color',
            cssRgb(INVOICE_STATUS.paid)
          )
          await expect(page.getByRole('table')).not.toContainText('portal.status')
        })
      }

      await test.step('APP-PAGES-DATATABLE-OPTIONCOLORS-034: a calendar’s and a timeline’s uncoloured options take the chart colour of their place, a declared one its own', async () => {
        const CHART = ['#1D4ED8', '#B91C1C', '#047857', '#7C3AED', '#B45309'] as const
        const SHIPPED = '#0F766E'
        const DELIVERY_OF_STAGE = {
          queued: 'Harbour Café, 40 crates',
          packed: 'Nordic Bakery, 12 crates',
          shipped: 'Lindqvist Hotel, 75 crates',
          delayed: 'Le Verger, 8 crates',
          returned: 'Copper Kettle, 3 crates',
        } as const
        const stages = Object.keys(DELIVERY_OF_STAGE) as (keyof typeof DELIVERY_OF_STAGE)[]
        await startServerWithSchema(
          {
            name: 'dispatch',
            design: {
              colors: Object.fromEntries(CHART.map((hex, index) => [`chart-${index + 1}`, hex])),
            },
            tables: [
              {
                name: 'deliveries',
                fields: [
                  { name: 'name', type: 'single-line-text' },
                  { name: 'start_date', type: 'date' },
                  { name: 'end_date', type: 'date' },
                  { name: 'event_at', type: 'datetime' },
                  {
                    name: 'stage',
                    type: 'status',
                    options: stages.map((value) =>
                      value === 'shipped' ? { value, color: SHIPPED } : { value }
                    ),
                  },
                ],
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              },
            ],
            pages: [
              {
                name: 'calendar',
                path: '/calendar',
                meta: { lang: 'en-US', title: 'Calendar', description: 'Delivery calendar' },
                components: [
                  {
                    type: 'event-calendar',
                    dataSource: { table: 'deliveries' },
                    dateField: 'event_at',
                    defaultView: 'month',
                    labelField: 'name',
                    colorField: 'stage',
                  },
                ],
              },
              {
                name: 'timeline',
                path: '/timeline',
                meta: { lang: 'en-US', title: 'Timeline', description: 'Delivery timeline' },
                components: [
                  {
                    type: 'timeline',
                    dataSource: { table: 'deliveries' },
                    props: {
                      startField: 'start_date',
                      endField: 'end_date',
                      labelField: 'name',
                      colorField: 'stage',
                    },
                  },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        for (const [index, stage] of stages.entries()) {
          await executeQuery(
            `INSERT INTO deliveries (name, start_date, end_date, event_at, stage)
             VALUES ('${DELIVERY_OF_STAGE[stage]}', '2026-04-0${index + 1}', '2026-04-1${index}',
                     CURRENT_DATE + INTERVAL '${9 + index} hours', '${stage}')`
          )
        }
        const expected = {
          queued: CHART[0],
          packed: CHART[1],
          shipped: SHIPPED,
          delayed: CHART[3],
          returned: CHART[4],
        }
        for (const [path, selector] of [
          ['/calendar', CALENDAR_EVENT],
          ['/timeline', TIMELINE_BAR],
        ] as const) {
          await page.goto(path)
          await expect(page.locator(selector)).toHaveCount(5)
          const painted: string[] = []
          for (const stage of stages) {
            const style = await readPaintedStyle(page, selector, DELIVERY_OF_STAGE[stage])
            expect(style.background, `${path}: ${stage}`).toEqual(rgbOf(expected[stage]))
            expect(style.contrast, `${path}: ${stage} label`).toBeGreaterThanOrEqual(4.5)
            painted.push(style.background.join(','))
          }
          expect(new Set(painted).size, `${path}: five distinct fills`).toBe(5)
        }
      })

      await test.step('APP-PAGES-DATATABLE-OPTIONCOLORS-035: a reader who may not read the colorField gets none of its options, and one neutral colour', async () => {
        await startServerWithSchema(
          {
            name: 'hr-desk',
            auth: { strategies: [{ type: 'emailAndPassword' as const }] },
            tables: [
              {
                name: 'cases',
                fields: [
                  { name: 'name', type: 'single-line-text' },
                  { name: 'start_date', type: 'date' },
                  { name: 'end_date', type: 'date' },
                  { name: 'event_at', type: 'datetime' },
                  {
                    name: 'review_stage',
                    type: 'status',
                    options: [
                      { value: 'misconduct-inquiry' },
                      { value: 'final-warning', color: '#B91C1C' },
                      { value: 'dismissal-hearing' },
                    ],
                  },
                ],
                permissions: {
                  read: 'authenticated',
                  fields: [{ field: 'review_stage', read: ['admin'] }],
                },
              },
            ],
            pages: [
              {
                name: 'calendar',
                path: '/calendar',
                meta: { lang: 'en-US', title: 'Calendar', description: 'Case calendar' },
                components: [
                  {
                    type: 'event-calendar',
                    dataSource: { table: 'cases' },
                    dateField: 'event_at',
                    defaultView: 'month',
                    labelField: 'name',
                    colorField: 'review_stage',
                  },
                ],
              },
              {
                name: 'timeline',
                path: '/timeline',
                meta: { lang: 'en-US', title: 'Timeline', description: 'Case timeline' },
                components: [
                  {
                    type: 'timeline',
                    dataSource: { table: 'cases' },
                    props: {
                      startField: 'start_date',
                      endField: 'end_date',
                      labelField: 'name',
                      colorField: 'review_stage',
                    },
                  },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        const CASES = [
          ['Case 114', 'misconduct-inquiry'],
          ['Case 115', 'final-warning'],
          ['Case 116', 'dismissal-hearing'],
        ] as const
        for (const [index, [name, stage]] of CASES.entries()) {
          await executeQuery(
            `INSERT INTO cases (name, start_date, end_date, event_at, review_stage)
             VALUES ('${name}', '2026-04-0${index + 1}', '2026-04-1${index}',
                     CURRENT_DATE + INTERVAL '${9 + index} hours', '${stage}')`
          )
        }
        const OPTION_NAMES = ['misconduct-inquiry', 'final-warning', 'dismissal-hearing']

        await createAuthenticatedMember({ email: 'member@example.com' })
        for (const [path, selector] of [
          ['/calendar', CALENDAR_EVENT],
          ['/timeline', TIMELINE_BAR],
        ] as const) {
          const served = await (await page.request.get(path)).text()
          await page.goto(path)
          await expect(page.locator(selector)).toHaveCount(3)

          for (const option of OPTION_NAMES) {
            expect(served, `${path}: ${option} served`).not.toContain(option)
            expect(await page.content(), `${path}: ${option} mounted`).not.toContain(option)
          }

          const fills = new Set<string>()
          for (const [name] of CASES) {
            const style = await readPaintedStyle(page, selector, name)
            expect(style.background, `${path}: ${name}`).not.toEqual(rgbOf('#B91C1C'))
            fills.add(style.background.join(','))
          }
          expect(fills.size, `${path}: one neutral colour`).toBe(1)
        }

        await page.context().clearCookies()
        await createAuthenticatedAdmin({ email: 'admin@example.com' })
        await page.goto('/calendar')
        await expect(page.locator(CALENDAR_EVENT)).toHaveCount(3)

        expect(await (await page.request.get('/calendar')).text()).toContain('misconduct-inquiry')
        const warned = await readPaintedStyle(page, CALENDAR_EVENT, 'Case 115')
        expect(warned.background).toEqual(rgbOf('#B91C1C'))
      })
    }
  )
})
