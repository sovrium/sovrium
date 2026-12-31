/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, createTempConfigFile, cleanupTempConfigFile } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the default theme's text-token contrast (WCAG AA)
 *
 * User Story: US-THEMING-THEME-TOKEN-CONTRAST
 * Source: src/infrastructure/css/theme/default-theme-layer.ts (--sv-fg-subtle)
 *
 * `text-foreground-subtle` is a TEXT token, so it MUST meet the WCAG 2.x AA
 * contrast threshold (4.5:1 for small text) against the page background in
 * BOTH light and dark mode. These specs render a page on the DEFAULT theme
 * (no custom `theme` block), measure the real browser-computed contrast ratio,
 * and assert it clears 4.5:1.
 *
 * Measurement approach: read the computed
 * `color` (subtle-fg) and `background-color` (page background), paint each on a
 * 1x1 canvas so the browser resolves oklch()/color() into sRGB bytes, then
 * compute the WCAG relative-luminance contrast ratio. This is colour-format
 * agnostic and reflects exactly what a sighted user perceives.
 *
 * The same measurement covers the colour pairs an automated page scan cannot
 * isolate reliably (APP-THEME-CONTRAST-003..012): `muted-foreground` text on
 * the `background`, `muted` and `card` surfaces (4.5:1), the placeholder of a
 * rendered text input (4.5:1), and that input's border against the page
 * (3:1 — WCAG 1.4.11 non-text contrast, RGAA criterion 3.3). Each pair is
 * read in light and in dark. Translucent tokens (the dark border and input
 * fill are alpha colours) are composited over what lies beneath them, so the
 * ratio is the one a sighted user sees.
 *
 * The destructive colour (APP-THEME-CONTRAST-014..017) is measured the way the
 * destructive button, badge, menu item and error notice draw it: a
 * `text-destructive` label on a translucent tint of `destructive` (10% in
 * light, 20% in dark), composited over the page or a muted panel, plus the
 * label of a solid destructive fill. Each must clear 4.5:1.
 *
 * The focus ring and the status tones (APP-THEME-CONTRAST-024..030): a ring is a boundary, so it
 * is held to 3:1; badge text and subtle text are small text,
 * held to 4.5:1. Colours an app declares itself are the app's (`-031`).
 */

const AA_SMALL_TEXT_RATIO = 4.5

/** WCAG 1.4.11 / RGAA 3.3: the boundary of a form control against what surrounds it. */
const NON_TEXT_UI_RATIO = 3

// A page on the DEFAULT theme (no `theme` block) with a background element that
// uses `bg-background` and a nested subtle-text element using
// `text-foreground-subtle`. The extra marker classes (`contrast-bg` /
// `contrast-fg`) are DOM hooks only — they are not Tailwind utilities and carry
// no styles. `bg-background` and `text-foreground-subtle` are both safelisted in
// default-theme-layer.ts, so they are always emitted and resolve to their token
// values.
const CONTRAST_APP = {
  name: 'theme-token-contrast',
  pages: [
    {
      id: '1',
      name: 'home',
      path: '/',
      components: [
        // A run history's status filter, a native select resting on its empty
        // « All statuses » choice, over the page (APP-THEME-CONTRAST-032, -033).
        {
          type: 'container',
          props: { className: 'bg-background pair-select-page p-8' },
          children: [
            {
              type: 'native-select',
              props: { id: 'contrast-status-filter', label: 'Filter by status' },
              options: [
                { label: 'All statuses', value: '' },
                { label: 'Failed', value: 'failed' },
              ],
            },
          ],
        },
        {
          type: 'container',
          props: { className: 'bg-background contrast-bg p-8' },
          children: [
            {
              type: 'text',
              element: 'p',
              props: { className: 'text-foreground-subtle contrast-fg text-sm' },
              content: 'Subtle helper text — last synced 3 days ago',
            },
          ],
        },
        // Muted text on the three surfaces it is drawn on. `pair-*` classes are hooks only.
        {
          type: 'container',
          props: { className: 'bg-background pair-on-background p-8' },
          children: [
            {
              type: 'text',
              element: 'p',
              props: { className: 'text-muted-foreground pair-muted-text-on-background text-sm' },
              content: 'Updated 3 days ago by Aisha Nwosu',
            },
          ],
        },
        {
          type: 'container',
          props: { className: 'bg-muted pair-on-muted p-8' },
          children: [
            {
              type: 'text',
              element: 'p',
              props: { className: 'text-muted-foreground pair-muted-text-on-muted text-sm' },
              content: '12 open tickets, 3 waiting on the customer',
            },
          ],
        },
        {
          type: 'container',
          props: { className: 'bg-card pair-on-card p-8' },
          children: [
            {
              type: 'text',
              element: 'p',
              props: { className: 'text-muted-foreground pair-muted-text-on-card text-sm' },
              content: 'Invoice INV-0142 is due on 30 October',
            },
          ],
        },
        // A destructive label on its tint, as the destructive button, badge and
        // error notice draw it, over the page and over a muted panel.
        {
          type: 'container',
          props: { className: 'bg-background pair-destructive-page p-8' },
          children: [
            {
              type: 'container',
              props: {
                className: 'bg-destructive/10 dark:bg-destructive/20 pair-destructive-tint p-4',
              },
              children: [
                {
                  type: 'text',
                  element: 'p',
                  props: { className: 'text-destructive pair-destructive-text-on-tint text-sm' },
                  content: 'Delete invoice INV-0142',
                },
              ],
            },
          ],
        },
        {
          type: 'container',
          props: { className: 'bg-muted pair-destructive-muted p-8' },
          children: [
            {
              type: 'container',
              props: {
                className:
                  'bg-destructive/10 dark:bg-destructive/20 pair-destructive-tint-on-muted p-4',
              },
              children: [
                {
                  type: 'text',
                  element: 'p',
                  props: {
                    className: 'text-destructive pair-destructive-text-on-muted-tint text-sm',
                  },
                  content: 'Payment failed — card declined',
                },
              ],
            },
          ],
        },
        // The label of a solid destructive fill.
        {
          type: 'container',
          props: { className: 'bg-destructive pair-destructive-solid p-4' },
          children: [
            {
              type: 'text',
              element: 'p',
              props: {
                className: 'text-destructive-foreground pair-destructive-solid-label text-sm',
              },
              content: 'Remove member',
            },
          ],
        },
        // The focus ring token, painted as a swatch so the opaque colour itself
        // is measured, and the sidebar's own. `pair-*` classes are hooks only.
        {
          type: 'container',
          props: { className: 'bg-background pair-ring-page p-8' },
          children: [
            { type: 'container', props: { className: 'bg-ring pair-ring size-4' } },
            { type: 'container', props: { className: 'bg-sidebar-ring pair-sidebar-ring size-4' } },
          ],
        },
        // Subtle text on the card surface, where the console's labels sit.
        {
          type: 'container',
          props: { className: 'bg-card pair-subtle-on-card p-8' },
          children: [
            {
              type: 'text',
              element: 'p',
              props: { className: 'text-foreground-subtle pair-subtle-text-on-card text-xs' },
              content: 'Base URL',
            },
          ],
        },
        // The four status badge tones, as a reader meets them on a record.
        {
          type: 'container',
          props: { className: 'bg-background pair-badge-page p-8' },
          children: [
            {
              type: 'badge',
              badgeVariant: 'success',
              content: 'Active',
              props: { className: 'pair-badge-success' },
            },
            {
              type: 'badge',
              badgeVariant: 'warning',
              content: 'Expiring soon',
              props: { className: 'pair-badge-warning' },
            },
            {
              type: 'badge',
              badgeVariant: 'destructive',
              content: 'Failed',
              props: { className: 'pair-badge-destructive' },
            },
            {
              type: 'badge',
              badgeVariant: 'info',
              content: 'Queued',
              props: { className: 'pair-badge-info' },
            },
          ],
        },
        // A rendered text input with a placeholder, on the page background.
        {
          type: 'container',
          props: { className: 'bg-background pair-field p-8' },
          children: [
            {
              type: 'input',
              props: { type: 'email', name: 'contrast-email', placeholder: 'name@company.example' },
            },
          ],
        },
      ],
    },
  ],
} as const

interface ContrastReading {
  readonly ratio: number
  readonly fg: string
  readonly bg: string
  readonly fgRgb: readonly [number, number, number]
  readonly bgRgb: readonly [number, number, number]
}

/**
 * Reads the real, browser-computed contrast ratio between the subtle-foreground
 * text (`.contrast-fg`) and the page background (`.contrast-bg`).
 */
async function measureSubtleContrast(page: Page): Promise<ContrastReading> {
  return page.evaluate(() => {
    // Paint a CSS colour string on a 1x1 canvas and read back the sRGB bytes.
    // Modern Chromium (Playwright's engine) parses oklch()/color() as canvas
    // fillStyle, so this resolves ANY computed colour format into sRGB.
    const toSrgb = (colorStr: string): [number, number, number] => {
      const canvas = document.createElement('canvas')
      canvas.width = 1
      canvas.height = 1
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('2d canvas context unavailable')
      ctx.fillStyle = 'rgb(1, 2, 3)' // sentinel — overwritten if colorStr parses
      ctx.fillStyle = colorStr
      ctx.fillRect(0, 0, 1, 1)
      const data = ctx.getImageData(0, 0, 1, 1).data
      return [data[0] ?? 0, data[1] ?? 0, data[2] ?? 0]
    }

    // WCAG 2.x relative luminance (sRGB, 0.03928 linearisation threshold). The
    // helpers below run in the browser via page.evaluate, so they must stay inside
    // the serialised callback (the consistent-function-scoping rule can't see that).
    // eslint-disable-next-line unicorn/consistent-function-scoping
    const relativeLuminance = ([r, g, b]: [number, number, number]): number => {
      // eslint-disable-next-line unicorn/consistent-function-scoping
      const channel = (v: number): number => {
        const s = v / 255
        // eslint-disable-next-line unicorn/numeric-separators-style -- WCAG constant
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
      }
      return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
    }

    const fgEl = document.querySelector('.contrast-fg')
    const bgEl = document.querySelector('.contrast-bg')
    if (!fgEl || !bgEl) throw new Error('contrast sample elements not found')

    const fg = getComputedStyle(fgEl).color
    const bg = getComputedStyle(bgEl).backgroundColor
    const fgRgb = toSrgb(fg)
    const bgRgb = toSrgb(bg)

    const l1 = relativeLuminance(fgRgb)
    const l2 = relativeLuminance(bgRgb)
    const [lighter, darker] = l1 >= l2 ? [l1, l2] : [l2, l1]
    const ratio = (lighter + 0.05) / (darker + 0.05)

    return { ratio, fg, bg, fgRgb, bgRgb }
  })
}

/**
 * One colour pair to measure: the foreground (a text colour, a placeholder or a
 * border) and the stack of surfaces beneath it, bottom first. Every layer's
 * `background-color` is painted in order, so a translucent layer composites
 * over the one under it exactly as the browser draws it.
 */
interface PairProbe {
  readonly label: string
  readonly fg: string
  readonly property: 'color' | 'border-top-color' | 'background-color'
  readonly pseudo?: '::placeholder'
  readonly layers: readonly string[]
}

const FIELD = 'input[name="contrast-email"]'

const MUTED_ON_BACKGROUND: PairProbe = {
  label: 'text-muted-foreground on bg-background',
  fg: '.pair-muted-text-on-background',
  property: 'color',
  layers: ['.pair-on-background'],
}
const MUTED_ON_MUTED: PairProbe = {
  label: 'text-muted-foreground on bg-muted',
  fg: '.pair-muted-text-on-muted',
  property: 'color',
  layers: ['.pair-on-background', '.pair-on-muted'],
}
const MUTED_ON_CARD: PairProbe = {
  label: 'text-muted-foreground on bg-card',
  fg: '.pair-muted-text-on-card',
  property: 'color',
  layers: ['.pair-on-background', '.pair-on-card'],
}
const PLACEHOLDER: PairProbe = {
  label: 'input placeholder on the input',
  fg: FIELD,
  property: 'color',
  pseudo: '::placeholder',
  layers: ['.pair-field', FIELD],
}
const INPUT_BORDER: PairProbe = {
  label: 'input border on bg-background',
  fg: FIELD,
  property: 'border-top-color',
  layers: ['.pair-field'],
}

const DESTRUCTIVE_ON_TINT: PairProbe = {
  label: 'text-destructive on its destructive tint over bg-background',
  fg: '.pair-destructive-text-on-tint',
  property: 'color',
  layers: ['.pair-destructive-page', '.pair-destructive-tint'],
}
const DESTRUCTIVE_ON_MUTED_TINT: PairProbe = {
  label: 'text-destructive on its destructive tint over bg-muted',
  fg: '.pair-destructive-text-on-muted-tint',
  property: 'color',
  layers: ['.pair-destructive-page', '.pair-destructive-muted', '.pair-destructive-tint-on-muted'],
}
const DESTRUCTIVE_SOLID_LABEL: PairProbe = {
  label: 'text-destructive-foreground on bg-destructive',
  fg: '.pair-destructive-solid-label',
  property: 'color',
  layers: ['.pair-destructive-page', '.pair-destructive-solid'],
}

const RING_SWATCH: PairProbe = {
  label: 'the ring token on bg-background',
  fg: '.pair-ring',
  property: 'background-color',
  layers: ['.pair-ring-page'],
}
const SIDEBAR_RING_SWATCH: PairProbe = {
  label: 'the sidebar ring token on bg-background',
  fg: '.pair-sidebar-ring',
  property: 'background-color',
  layers: ['.pair-ring-page'],
}
const FOCUSED_INPUT_BORDER: PairProbe = {
  label: 'the border of a focused input on bg-background',
  fg: FIELD,
  property: 'border-top-color',
  layers: ['.pair-field'],
}
const SUBTLE_ON_CARD: PairProbe = {
  label: 'text-foreground-subtle on bg-card',
  fg: '.pair-subtle-text-on-card',
  property: 'color',
  layers: ['.pair-on-background', '.pair-subtle-on-card'],
}

const SELECT_EMPTY_VALUE: PairProbe = {
  label: 'a native select resting on its empty choice, on its own fill over bg-background',
  fg: '#contrast-status-filter',
  property: 'color',
  layers: ['.pair-select-page', '#contrast-status-filter'],
}

/** A status badge's text on its own fill, composited over the page. */
const badgeProbe = (tone: 'success' | 'warning' | 'destructive' | 'info'): PairProbe => ({
  label: `the ${tone} badge text on its fill`,
  fg: `.pair-badge-${tone}`,
  property: 'color',
  layers: ['.pair-badge-page', `.pair-badge-${tone}`],
})

const STATUS_TONES = ['success', 'warning', 'destructive', 'info'] as const

/** Measure one pair's WCAG contrast ratio, compositing every layer through a canvas. */
async function measurePair(page: Page, probe: PairProbe): Promise<ContrastReading> {
  return page.evaluate((spec) => {
    const canvas = document.createElement('canvas')
    canvas.width = 1
    canvas.height = 1
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('2d canvas context unavailable')

    // Paint each colour over the last on a fresh pixel and read back the sRGB bytes.
    const paint = (colors: readonly string[]): [number, number, number] => {
      ctx.clearRect(0, 0, 1, 1)
      for (const color of colors) {
        ctx.fillStyle = 'rgba(0, 0, 0, 0)'
        ctx.fillStyle = color
        ctx.fillRect(0, 0, 1, 1)
      }
      const data = ctx.getImageData(0, 0, 1, 1).data
      return [data[0] ?? 0, data[1] ?? 0, data[2] ?? 0]
    }

    // eslint-disable-next-line unicorn/consistent-function-scoping -- runs in the browser
    const relativeLuminance = ([r, g, b]: [number, number, number]): number => {
      // eslint-disable-next-line unicorn/consistent-function-scoping -- runs in the browser
      const channel = (v: number): number => {
        const c = v / 255
        // eslint-disable-next-line unicorn/numeric-separators-style -- WCAG constant
        return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
      }
      return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
    }

    const fgEl = document.querySelector(spec.fg)
    if (!fgEl) throw new Error(`no element matches ${spec.fg}`)
    const layers = spec.layers.map((selector) => {
      const el = document.querySelector(selector)
      if (!el) throw new Error(`no element matches ${selector}`)
      return getComputedStyle(el).backgroundColor
    })
    const fg = getComputedStyle(fgEl, spec.pseudo ?? null).getPropertyValue(spec.property)
    const bg = layers.join(' under ')
    const bgRgb = paint(layers)
    const fgRgb = paint([...layers, fg])

    const l1 = relativeLuminance(fgRgb)
    const l2 = relativeLuminance(bgRgb)
    const [lighter, darker] = l1 >= l2 ? [l1, l2] : [l2, l1]
    return { ratio: (lighter + 0.05) / (darker + 0.05), fg, bg, fgRgb, bgRgb }
  }, probe)
}

/** Assert a pair clears `threshold`, naming the pair, the mode and the colours when it does not. */
function expectPairClears(
  reading: ContrastReading,
  probe: PairProbe,
  mode: 'LIGHT' | 'DARK',
  threshold: number
): void {
  // The measured ratio is recorded on every run, green or red, so a token change can be read back.
  test.info().annotations.push({
    type: 'contrast',
    description: `${probe.label} (${mode}): ${reading.ratio.toFixed(2)}:1, fg ${reading.fg} / bg ${reading.bg}`,
  })
  expect(
    reading.ratio,
    `${probe.label} must reach ${threshold}:1 in ${mode} mode — measured ` +
      `${reading.ratio.toFixed(2)}:1 (fg ${reading.fg} rgb(${reading.fgRgb.join(', ')}) / ` +
      `bg ${reading.bg} rgb(${reading.bgRgb.join(', ')}))`
  ).toBeGreaterThanOrEqual(threshold)
}

/** Open the page in the requested mode: dark is the `.dark` class the scheme toggle sets. */
async function openInMode(page: Page, mode: 'LIGHT' | 'DARK'): Promise<void> {
  await page.goto('/')
  if (mode === 'DARK') {
    await page.evaluate(() => document.documentElement.classList.add('dark'))
  }
}

/**
 * What a rendered text input paints in the current mode, next to the dark
 * `--input` token it is meant to wear. The token is resolved on a probe element
 * placed beside the input, so both values are computed in the same cascade.
 * APP-THEME-CONTRAST-013: in dark mode the input wears the dark `--input` value and a visible
 * fill. The reading waits for the field's colour transitions to finish, so it measures what a
 * reader sees once the switch has settled.
 */
async function readInputAgainstToken(page: Page): Promise<{
  readonly border: string
  readonly fill: string
  readonly inputToken: string
}> {
  return page.evaluate(async (selector) => {
    const field = document.querySelector(selector)
    if (!field?.parentElement) throw new Error(`no element matches ${selector}`)
    // The input carries `transition-colors`: switching to dark starts a colour
    // transition, so read the value it settles on, not the transition's start.
    await Promise.all(field.getAnimations().map((animation) => animation.finished))
    const probe = document.createElement('div')
    probe.style.borderTop = '1px solid var(--input)'
    field.parentElement.append(probe)
    const inputToken = getComputedStyle(probe).borderTopColor
    probe.remove()
    const style = getComputedStyle(field)
    return { border: style.borderTopColor, fill: style.backgroundColor, inputToken }
  }, FIELD)
}

/** The computed value of a fully transparent paint. */
// ─── A declared base colour and the ink the platform derives for it ─────────
//
// An app that declares `accent` (or `primary`) and not its `-foreground`
// companion gets one derived: white when white reaches 3:1 against the base,
// else the near-black `#09090b`. The derived ink lands on BOTH variables a
// component reads — the Tailwind utility channel (`--color-accent-foreground`)
// and the shadcn variable (`--accent-foreground`) — so the two never disagree.

/** An app declaring only `colors`, with one chip painted `bg-<role> text-<role>-foreground`. */
const declaredInkApp = (role: 'accent' | 'primary', colors: Readonly<Record<string, string>>) => ({
  name: `declared-${role}-ink`,
  design: { colors },
  pages: [
    {
      id: '1',
      name: 'home',
      path: '/',
      components: [
        {
          type: 'container',
          props: { className: `bg-${role} text-${role}-foreground ink-chip p-4` },
          children: [
            {
              type: 'text',
              element: 'p',
              props: { className: 'text-sm' },
              content: 'Quote DV-2026-0124 is waiting for the client signature',
            },
          ],
        },
      ],
    },
  ],
})

/** sRGB bytes of a CSS colour or of `var(--name)` resolved on `:root`. */
async function rootInks(page: Page, role: 'accent' | 'primary') {
  return page.evaluate((r) => {
    const canvas = document.createElement('canvas')
    canvas.width = 1
    canvas.height = 1
    const context = canvas.getContext('2d')!
    const bytes = (paint: string): readonly number[] => {
      context.clearRect(0, 0, 1, 1)
      context.fillStyle = paint
      context.fillRect(0, 0, 1, 1)
      return [...context.getImageData(0, 0, 1, 1).data.slice(0, 3)]
    }
    const probe = document.createElement('span')
    document.documentElement.appendChild(probe)
    const resolve = (name: string): readonly number[] => {
      probe.style.color = `var(${name})`
      return bytes(getComputedStyle(probe).color)
    }
    const chip = document.querySelector<HTMLElement>('.ink-chip')!
    const result = {
      base: resolve(`--color-${r}`),
      shadcnInk: resolve(`--${r}-foreground`),
      utilityInk: resolve(`--color-${r}-foreground`),
      chipInk: bytes(getComputedStyle(chip).color),
      chipFill: bytes(getComputedStyle(chip).backgroundColor),
    }
    probe.remove()
    return result
  }, role)
}

/** WCAG 2.x relative luminance of an sRGB byte triple. */
function luminanceOf(rgb: readonly number[]): number {
  const [red, green, blue] = rgb.map((byte) => {
    const channel = byte / 255
    return channel <= 0.040_45 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!
}

/** WCAG 2.x contrast ratio of two sRGB byte triples. */
function contrastOf(a: readonly number[], b: readonly number[]): number {
  const [light, dark] = [luminanceOf(a), luminanceOf(b)].sort((x, y) => y - x)
  return (light! + 0.05) / (dark! + 0.05)
}

const TRANSPARENT = 'rgba(0, 0, 0, 0)'

// ─── An added line of a diff code block ─────────────────────────────────────
//
// A `diff` block draws each `+` line on a tint of the code's own ink, so the
// highlighted tokens on that line sit on the tint, the block's ground, the
// card and the page, stacked. A tint that darkens the ground too far pulls the
// green of an inserted line under 4.5:1 even though the same green clears it
// on the bare block.

/** An app on the default theme showing a two-line change as a diff. */
const DIFF_APP = {
  name: 'diff-contrast',
  pages: [
    {
      id: '1',
      name: 'home',
      path: '/',
      components: [
        {
          type: 'code' as const,
          props: { language: 'diff' },
          filename: 'badge-form.yaml',
          content:
            ' fields:\n-  - { column: name, label: Name }\n+  - { column: name, label: Your name, required: true }\n+  - { column: company, label: Company }',
        },
      ],
    },
  ],
}

/** One token of an added line, with the ratio its ink reaches on the stacked ground beneath it. */
interface AddedTokenReading {
  readonly text: string
  readonly ratio: number
  readonly ink: readonly number[]
  readonly ground: readonly number[]
}

/**
 * Every highlighted token on the added lines, measured against what lies under
 * it: the page, every painted ancestor up to the token, then the token's ink,
 * composited through a canvas so translucent layers resolve as a reader sees them.
 */
async function measureAddedLineTokens(page: Page): Promise<readonly AddedTokenReading[]> {
  return page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 1
    canvas.height = 1
    const context = canvas.getContext('2d')
    if (!context) throw new Error('2d canvas context unavailable')
    const paint = (layers: readonly string[]): number[] => {
      context.clearRect(0, 0, 1, 1)
      for (const layer of layers) {
        context.fillStyle = 'rgba(0, 0, 0, 0)'
        context.fillStyle = layer
        context.fillRect(0, 0, 1, 1)
      }
      return [...context.getImageData(0, 0, 1, 1).data.slice(0, 3)]
    }
    // eslint-disable-next-line unicorn/consistent-function-scoping -- runs in the browser
    const luminance = (rgb: readonly number[]): number => {
      const [r, g, b] = rgb.map((byte) => {
        const c = byte / 255
        return c <= 0.040_45 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
      })
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
    }
    // eslint-disable-next-line unicorn/consistent-function-scoping -- runs in the browser
    const groundsUnder = (element: Element): string[] => {
      const chain: Element[] = []
      for (let node: Element | null = element; node !== null; node = node.parentElement) {
        chain.unshift(node)
      }
      return ['rgb(255, 255, 255)', ...chain.map((node) => getComputedStyle(node).backgroundColor)]
    }
    const lines = [
      ...document.querySelectorAll('[data-slot="code-block-line"][data-variant="added"]'),
    ]
    if (lines.length === 0) throw new Error('the diff drew no added line')
    return lines.flatMap((line) => {
      const content = line.querySelector('[data-slot="code-block-line-content"]')
      if (content === null) throw new Error('an added line lost its content part')
      const tokens = [...content.querySelectorAll('span')].filter(
        (span) => span.children.length === 0 && (span.textContent ?? '').trim() !== ''
      )
      const inked = tokens.length > 0 ? tokens : [content]
      return inked.map((token) => {
        const grounds = groundsUnder(token)
        const ground = paint(grounds)
        const ink = paint([...grounds, getComputedStyle(token).color])
        const [light, dark] = [luminance(ink), luminance(ground)].sort((x, y) => y - x)
        return {
          text: token.textContent ?? '',
          ratio: (light! + 0.05) / (dark! + 0.05),
          ink,
          ground,
        }
      })
    })
  })
}

/** Assert every added-line token clears AA, naming the weakest one when it does not. */
function expectAddedTokensClear(
  readings: readonly AddedTokenReading[],
  mode: 'LIGHT' | 'DARK'
): void {
  expect(readings.length, 'the added lines carry highlighted tokens').toBeGreaterThan(0)
  const weakest = [...readings].sort((a, b) => a.ratio - b.ratio)[0]!
  test.info().annotations.push({
    type: 'contrast',
    description: `added diff line, weakest token "${weakest.text}" (${mode}): ${weakest.ratio.toFixed(2)}:1`,
  })
  expect(
    weakest.ratio,
    `the token "${weakest.text}" on an added line must reach ${AA_SMALL_TEXT_RATIO}:1 in ${mode} mode — ` +
      `measured ${weakest.ratio.toFixed(2)}:1 (ink rgb(${weakest.ink.join(', ')}) / ` +
      `ground rgb(${weakest.ground.join(', ')}))`
  ).toBeGreaterThanOrEqual(AA_SMALL_TEXT_RATIO)
}

test.describe('US-THEMING-THEME-TOKEN-CONTRAST: default subtle-foreground contrast', () => {
  // ============================================================================
  // SPECIFICATION TESTS (@spec)
  // ============================================================================

  test(
    'APP-THEME-CONTRAST-001: text-foreground-subtle meets WCAG AA on bg-background in light mode',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page on the default theme in light mode
      await startServerWithSchema(CONTRAST_APP)
      await page.goto('/')

      // WHEN: the real contrast between subtle text and the page background is measured
      const light = await measureSubtleContrast(page)

      // THEN: it clears the WCAG AA small-text threshold (4.5:1)
      expect(
        light.ratio,
        `text-foreground-subtle (${light.fg}) on bg-background (${light.bg}) must meet ` +
          `WCAG AA (>= ${AA_SMALL_TEXT_RATIO}:1) in LIGHT mode — measured ${light.ratio.toFixed(2)}:1`
      ).toBeGreaterThanOrEqual(AA_SMALL_TEXT_RATIO)
    }
  )

  test(
    'APP-THEME-CONTRAST-002: text-foreground-subtle meets WCAG AA on bg-background in dark mode',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page on the default theme switched to dark mode
      await startServerWithSchema(CONTRAST_APP)
      await page.goto('/')
      await page.evaluate(() => document.documentElement.classList.add('dark'))

      // WHEN: the real contrast between subtle text and the page background is measured
      const dark = await measureSubtleContrast(page)

      // THEN: it clears the WCAG AA small-text threshold (4.5:1)
      expect(
        dark.ratio,
        `text-foreground-subtle (${dark.fg}) on bg-background (${dark.bg}) must meet ` +
          `WCAG AA (>= ${AA_SMALL_TEXT_RATIO}:1) in DARK mode — measured ${dark.ratio.toFixed(2)}:1`
      ).toBeGreaterThanOrEqual(AA_SMALL_TEXT_RATIO)
    }
  )

  test(
    'APP-THEME-CONTRAST-003: text-muted-foreground meets WCAG AA on bg-background in light mode',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: muted helper text on the page background, on the default theme in light mode
      await startServerWithSchema(CONTRAST_APP)
      await openInMode(page, 'LIGHT')

      // WHEN: the real contrast of muted text on the page is measured
      const reading = await measurePair(page, MUTED_ON_BACKGROUND)

      // THEN: it clears 4.5:1
      expectPairClears(reading, MUTED_ON_BACKGROUND, 'LIGHT', AA_SMALL_TEXT_RATIO)
    }
  )

  test(
    'APP-THEME-CONTRAST-004: text-muted-foreground meets WCAG AA on bg-background in dark mode',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: muted helper text on the page background, on the default theme in dark mode
      await startServerWithSchema(CONTRAST_APP)
      await openInMode(page, 'DARK')

      // WHEN: the real contrast of muted text on the page is measured
      const reading = await measurePair(page, MUTED_ON_BACKGROUND)

      // THEN: it clears 4.5:1
      expectPairClears(reading, MUTED_ON_BACKGROUND, 'DARK', AA_SMALL_TEXT_RATIO)
    }
  )

  test(
    'APP-THEME-CONTRAST-005: text-muted-foreground meets WCAG AA on bg-muted in light mode',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: muted text on a muted panel, on the default theme in light mode
      await startServerWithSchema(CONTRAST_APP)
      await openInMode(page, 'LIGHT')

      // WHEN: the real contrast of muted text on a muted panel is measured
      const reading = await measurePair(page, MUTED_ON_MUTED)

      // THEN: it clears 4.5:1
      expectPairClears(reading, MUTED_ON_MUTED, 'LIGHT', AA_SMALL_TEXT_RATIO)
    }
  )

  test(
    'APP-THEME-CONTRAST-006: text-muted-foreground meets WCAG AA on bg-muted in dark mode',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: muted text on a muted panel, on the default theme in dark mode
      await startServerWithSchema(CONTRAST_APP)
      await openInMode(page, 'DARK')

      // WHEN: the real contrast of muted text on a muted panel is measured
      const reading = await measurePair(page, MUTED_ON_MUTED)

      // THEN: it clears 4.5:1
      expectPairClears(reading, MUTED_ON_MUTED, 'DARK', AA_SMALL_TEXT_RATIO)
    }
  )

  test(
    'APP-THEME-CONTRAST-007: text-muted-foreground meets WCAG AA on bg-card in light mode',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: muted text on a card, on the default theme in light mode
      await startServerWithSchema(CONTRAST_APP)
      await openInMode(page, 'LIGHT')

      // WHEN: the real contrast of muted text on a card is measured
      const reading = await measurePair(page, MUTED_ON_CARD)

      // THEN: it clears 4.5:1
      expectPairClears(reading, MUTED_ON_CARD, 'LIGHT', AA_SMALL_TEXT_RATIO)
    }
  )

  test(
    'APP-THEME-CONTRAST-008: text-muted-foreground meets WCAG AA on bg-card in dark mode',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: muted text on a card, on the default theme in dark mode
      await startServerWithSchema(CONTRAST_APP)
      await openInMode(page, 'DARK')

      // WHEN: the real contrast of muted text on a card is measured
      const reading = await measurePair(page, MUTED_ON_CARD)

      // THEN: it clears 4.5:1
      expectPairClears(reading, MUTED_ON_CARD, 'DARK', AA_SMALL_TEXT_RATIO)
    }
  )

  test(
    'APP-THEME-CONTRAST-009: an input placeholder meets WCAG AA against the input in light mode',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a text input showing its placeholder, on the default theme in light mode
      await startServerWithSchema(CONTRAST_APP)
      await openInMode(page, 'LIGHT')

      // WHEN: the real contrast of the placeholder is measured
      const reading = await measurePair(page, PLACEHOLDER)

      // THEN: it clears 4.5:1
      expectPairClears(reading, PLACEHOLDER, 'LIGHT', AA_SMALL_TEXT_RATIO)
    }
  )

  test(
    'APP-THEME-CONTRAST-010: an input placeholder meets WCAG AA against the input in dark mode',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a text input showing its placeholder, on the default theme in dark mode
      await startServerWithSchema(CONTRAST_APP)
      await openInMode(page, 'DARK')

      // WHEN: the real contrast of the placeholder is measured
      const reading = await measurePair(page, PLACEHOLDER)

      // THEN: it clears 4.5:1
      expectPairClears(reading, PLACEHOLDER, 'DARK', AA_SMALL_TEXT_RATIO)
    }
  )

  test(
    'APP-THEME-CONTRAST-011: an input border reaches 3:1 against the page background in light mode',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a text input on the page background, on the default theme in light mode
      await startServerWithSchema(CONTRAST_APP)
      await openInMode(page, 'LIGHT')

      // WHEN: the real contrast of the input border is measured
      const reading = await measurePair(page, INPUT_BORDER)

      // THEN: it clears 3:1
      expectPairClears(reading, INPUT_BORDER, 'LIGHT', NON_TEXT_UI_RATIO)
    }
  )

  test(
    'APP-THEME-CONTRAST-012: an input border reaches 3:1 against the page background in dark mode',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a text input on the page background, on the default theme in dark mode
      await startServerWithSchema(CONTRAST_APP)
      await openInMode(page, 'DARK')

      // WHEN: the real contrast of the input border is measured
      const reading = await measurePair(page, INPUT_BORDER)

      // THEN: it clears 3:1
      expectPairClears(reading, INPUT_BORDER, 'DARK', NON_TEXT_UI_RATIO)
    }
  )

  test(
    'APP-THEME-CONTRAST-013: in dark mode a text input wears the dark input token for its border and fill',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a text input on the default theme, with the page switched to dark mode
      await startServerWithSchema(CONTRAST_APP)
      await openInMode(page, 'DARK')

      // WHEN: the input's painted border and fill are read beside the dark `--input` token
      const reading = await readInputAgainstToken(page)

      // THEN: the border is the dark `--input` value, not the light one
      expect(reading.border, `border ${reading.border} vs dark --input ${reading.inputToken}`).toBe(
        reading.inputToken
      )
      // AND: the field has a visible fill rather than a transparent one
      expect(reading.fill, 'the dark input fill must not resolve to transparent').not.toBe(
        TRANSPARENT
      )
    }
  )

  test(
    'APP-THEME-CONTRAST-014: a destructive label meets WCAG AA on its tint over bg-background in light mode',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a destructive label on its 10% tint over the page, on the default theme in light mode
      await startServerWithSchema(CONTRAST_APP)
      await openInMode(page, 'LIGHT')

      // WHEN: the real contrast of the label on the composited tint is measured
      const reading = await measurePair(page, DESTRUCTIVE_ON_TINT)

      // THEN: it clears 4.5:1
      expectPairClears(reading, DESTRUCTIVE_ON_TINT, 'LIGHT', AA_SMALL_TEXT_RATIO)
    }
  )

  test(
    'APP-THEME-CONTRAST-015: a destructive label meets WCAG AA on its tint over bg-muted in light mode',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a destructive label on its 10% tint over a muted panel, on the default theme in light mode
      await startServerWithSchema(CONTRAST_APP)
      await openInMode(page, 'LIGHT')

      // WHEN: the real contrast of the label on the composited tint is measured
      const reading = await measurePair(page, DESTRUCTIVE_ON_MUTED_TINT)

      // THEN: it clears 4.5:1
      expectPairClears(reading, DESTRUCTIVE_ON_MUTED_TINT, 'LIGHT', AA_SMALL_TEXT_RATIO)
    }
  )

  test(
    'APP-THEME-CONTRAST-016: the label of a solid destructive fill meets WCAG AA in light mode',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a label on a solid destructive fill, on the default theme in light mode
      await startServerWithSchema(CONTRAST_APP)
      await openInMode(page, 'LIGHT')

      // WHEN: the real contrast of the label on the fill is measured
      const reading = await measurePair(page, DESTRUCTIVE_SOLID_LABEL)

      // THEN: it clears 4.5:1
      expectPairClears(reading, DESTRUCTIVE_SOLID_LABEL, 'LIGHT', AA_SMALL_TEXT_RATIO)
    }
  )

  test(
    'APP-THEME-CONTRAST-017: a destructive label meets WCAG AA on its tint over bg-background in dark mode',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a destructive label on its 20% tint over the page, on the default theme in dark mode
      await startServerWithSchema(CONTRAST_APP)
      await openInMode(page, 'DARK')

      // WHEN: the real contrast of the label on the composited tint is measured
      const reading = await measurePair(page, DESTRUCTIVE_ON_TINT)

      // THEN: it clears 4.5:1
      expectPairClears(reading, DESTRUCTIVE_ON_TINT, 'DARK', AA_SMALL_TEXT_RATIO)
    }
  )

  test(
    'APP-THEME-CONTRAST-018: a light accent declared without its foreground gets a dark ink on both variables, reading at 4.5:1',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an app whose accent is a cream, and which declares no
      // `accent-foreground`
      await startServerWithSchema(declaredInkApp('accent', { accent: '#f3ead8' }))

      // WHEN: a chip painted `bg-accent text-accent-foreground` renders
      await openInMode(page, 'LIGHT')
      await expect(page.locator('.ink-chip')).toBeVisible()
      const inks = await rootInks(page, 'accent')

      // THEN: the chip's ground is the declared cream
      expect(inks.chipFill).toEqual([0xf3, 0xea, 0xd8])

      // AND: the shadcn variable and the utility variable carry the SAME ink —
      // a component reading either one paints the same colour
      expect(inks.shadcnInk, '--accent-foreground vs --color-accent-foreground').toEqual(
        inks.utilityInk
      )

      // AND: that ink reads at 4.5:1 on the cream — white on cream does not
      // (about 1.2:1), so the ink is the dark one
      expect(contrastOf(inks.utilityInk, inks.base)).toBeGreaterThanOrEqual(AA_SMALL_TEXT_RATIO)
      expect(inks.utilityInk).toEqual([0x09, 0x09, 0x0b])

      // AND: the chip's own text paints it
      expect(inks.chipInk).toEqual(inks.utilityInk)
      expect(contrastOf(inks.chipInk, inks.chipFill)).toBeGreaterThanOrEqual(AA_SMALL_TEXT_RATIO)
    }
  )

  test(
    'APP-THEME-CONTRAST-019: a mid-blue primary declared alone keeps a white foreground on both variables',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an app declaring only its primary, a mid blue against which
      // white reaches 3:1
      await startServerWithSchema(declaredInkApp('primary', { primary: '#3b82f6' }))

      // WHEN: a chip painted `bg-primary text-primary-foreground` renders
      await openInMode(page, 'LIGHT')
      await expect(page.locator('.ink-chip')).toBeVisible()
      const inks = await rootInks(page, 'primary')

      // THEN: the ground is the declared blue
      expect(inks.chipFill).toEqual([0x3b, 0x82, 0xf6])

      // AND: both variables carry white — a mid-tone base keeps the white ink
      // rather than flipping to the dark one
      expect(inks.utilityInk).toEqual([255, 255, 255])
      expect(inks.shadcnInk).toEqual([255, 255, 255])
      expect(contrastOf(inks.utilityInk, inks.base)).toBeGreaterThanOrEqual(3)

      // AND: the chip's text paints it
      expect(inks.chipInk).toEqual([255, 255, 255])
    }
  )

  // A subtle ink derived from the app's own palette (`-023`): `foreground-subtle` is derived from
  // the declared `background` and `muted-foreground`, and an app declaring no palette keeps the
  // engine's own subtle ink. The grounds below are ones a fixed subtle grey misses.

  test(
    'APP-THEME-CONTRAST-023: an app declaring its own background keeps text-foreground-subtle at 4.5:1 on it in light and in dark',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN (control): the default theme, declaring no palette
      await startServerWithSchema(CONTRAST_APP)

      // WHEN: the subtle helper text renders in light and in dark
      await openInMode(page, 'LIGHT')
      await expect(page.locator('.contrast-fg')).toBeVisible()
      const defaultLight = await measureSubtleContrast(page)
      await openInMode(page, 'DARK')
      await expect(page.locator('.contrast-fg')).toBeVisible()
      const defaultDark = await measureSubtleContrast(page)

      // THEN: it keeps the engine's own subtle ink
      expect(defaultLight.fg).toBe('oklch(0.54 0 0)')
      expect(defaultDark.fg).toBe('oklch(0.61 0 0)')

      // GIVEN: an app on a warm stone ground (#e6e1da) and a warm brown-black in
      // dark (#2a2523), declaring its muted ink but no subtle one
      await startServerWithSchema(
        {
          ...CONTRAST_APP,
          name: 'declared-ground-subtle-ink',
          design: {
            colors: { background: '#e6e1da', 'muted-foreground': '#57504b' },
            darkColors: { background: '#2a2523', 'muted-foreground': '#b5aca5' },
          },
        },
        { freshDatabase: true }
      )

      // WHEN: the subtle helper text renders in light mode
      await openInMode(page, 'LIGHT')
      await expect(page.locator('.contrast-fg')).toBeVisible()
      const light = await measureSubtleContrast(page)
      const mutedLight = await measurePair(page, MUTED_ON_BACKGROUND)

      // THEN: it sits on the declared ground and reads at 4.5:1 or more
      expect(light.bgRgb).toEqual([0xe6, 0xe1, 0xda])
      expect(light.ratio).toBeGreaterThanOrEqual(AA_SMALL_TEXT_RATIO)

      // AND: it stays the quieter ink, no louder than the declared muted one
      expect(light.ratio).toBeLessThanOrEqual(mutedLight.ratio)

      // WHEN: the same text renders in dark mode
      await openInMode(page, 'DARK')
      await expect(page.locator('.contrast-fg')).toBeVisible()
      const dark = await measureSubtleContrast(page)
      const mutedDark = await measurePair(page, MUTED_ON_BACKGROUND)

      // THEN: it sits on the declared dark ground and still reads at 4.5:1
      expect(dark.bgRgb).toEqual([0x2a, 0x25, 0x23])
      expect(dark.ratio).toBeGreaterThanOrEqual(AA_SMALL_TEXT_RATIO)

      // AND: it stays no louder than the declared muted ink there either
      expect(dark.ratio).toBeLessThanOrEqual(mutedDark.ratio)
    }
  )

  // ============================================================================
  test(
    'APP-THEME-CONTRAST-021: every token on an added diff line meets WCAG AA on its tint in light mode',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page on the default theme showing a config change as a diff
      await startServerWithSchema(DIFF_APP)

      // WHEN: a reader opens it in light mode
      await openInMode(page, 'LIGHT')
      await expect(page.locator('[data-slot="code-block-line"][data-variant="added"]')).toHaveCount(
        2
      )

      // THEN: every highlighted token on the two added lines reads at 4.5:1 on
      // the line's tint stacked over the block, the card and the page
      expectAddedTokensClear(await measureAddedLineTokens(page), 'LIGHT')
    }
  )

  test(
    'APP-THEME-CONTRAST-022: every token on an added diff line meets WCAG AA on its tint in dark mode',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the same diff on the default theme
      await startServerWithSchema(DIFF_APP)

      // WHEN: a reader opens it in dark mode
      await openInMode(page, 'DARK')
      await expect(page.locator('[data-slot="code-block-line"][data-variant="added"]')).toHaveCount(
        2
      )

      // THEN: the added lines keep 4.5:1 there too, so a lighter light-mode tint
      // is not bought by washing out the dark one
      expectAddedTokensClear(await measureAddedLineTokens(page), 'DARK')
    }
  )

  // REGRESSION TEST (@regression)
  // ============================================================================

  // ── The focus ring and the status tones (APP-THEME-CONTRAST-024..031) ──────
  //
  // The default theme's `--ring`, status text and dark subtle text reach these floors. `-031` is
  // the guard: a ring an app declares is the app's own.

  test(
    'APP-THEME-CONTRAST-024: the focus ring token reaches 3:1 against the page background in light mode',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page on the default theme, with the ring token drawn as a swatch
      await startServerWithSchema(CONTRAST_APP)

      // WHEN: the page renders in light mode
      await openInMode(page, 'LIGHT')

      // THEN: the opaque ring colour clears the 3:1 a focus indicator needs
      expectPairClears(
        await measurePair(page, RING_SWATCH),
        RING_SWATCH,
        'LIGHT',
        NON_TEXT_UI_RATIO
      )
    }
  )

  test(
    'APP-THEME-CONTRAST-025: the focus ring token reaches 3:1 against the page background in dark mode',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page on the default theme, with the ring token drawn as a swatch
      await startServerWithSchema(CONTRAST_APP)

      // WHEN: the page renders in dark mode
      await openInMode(page, 'DARK')

      // THEN: the opaque ring colour clears 3:1 on the dark ground
      expectPairClears(await measurePair(page, RING_SWATCH), RING_SWATCH, 'DARK', NON_TEXT_UI_RATIO)
    }
  )

  test(
    'APP-THEME-CONTRAST-026: the sidebar ring token reaches 3:1 against the page background in light and dark mode',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page on the default theme, with the sidebar ring drawn as a swatch
      await startServerWithSchema(CONTRAST_APP)

      // WHEN: the page renders in light mode
      await openInMode(page, 'LIGHT')

      // THEN: the sidebar ring clears 3:1
      expectPairClears(
        await measurePair(page, SIDEBAR_RING_SWATCH),
        SIDEBAR_RING_SWATCH,
        'LIGHT',
        NON_TEXT_UI_RATIO
      )

      // WHEN: the same page renders in dark mode
      await openInMode(page, 'DARK')

      // THEN: it clears 3:1 there too
      expectPairClears(
        await measurePair(page, SIDEBAR_RING_SWATCH),
        SIDEBAR_RING_SWATCH,
        'DARK',
        NON_TEXT_UI_RATIO
      )
    }
  )

  test(
    'APP-THEME-CONTRAST-027: an input focused from the keyboard draws a border that reaches 3:1 in light and dark mode',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a form field on the default theme
      await startServerWithSchema(CONTRAST_APP)

      for (const mode of ['LIGHT', 'DARK'] as const) {
        // WHEN: the field takes focus
        await openInMode(page, mode)
        await page.locator(FIELD).focus()
        await expect(page.locator(FIELD)).toBeFocused()
        // The field eases its colours, so the reading waits for it to settle.
        await page
          .locator(FIELD)
          .evaluate((element) =>
            Promise.all(element.getAnimations().map((animation) => animation.finished))
          )

        // THEN: the border the reader sees marks where the focus is, at 3:1
        expectPairClears(
          await measurePair(page, FOCUSED_INPUT_BORDER),
          FOCUSED_INPUT_BORDER,
          mode,
          NON_TEXT_UI_RATIO
        )
      }
    }
  )

  test(
    'APP-THEME-CONTRAST-028: every status badge tone reaches 4.5:1 on its fill in light mode',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a success, a warning, a destructive and an info badge on the default theme
      await startServerWithSchema(CONTRAST_APP)

      // WHEN: the page renders in light mode
      await openInMode(page, 'LIGHT')

      // THEN: each badge's small text clears AA on its own fill
      for (const tone of STATUS_TONES) {
        const probe = badgeProbe(tone)
        expectPairClears(await measurePair(page, probe), probe, 'LIGHT', AA_SMALL_TEXT_RATIO)
      }
    }
  )

  test(
    'APP-THEME-CONTRAST-029: every status badge tone reaches 4.5:1 on its fill in dark mode',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a success, a warning, a destructive and an info badge on the default theme
      await startServerWithSchema(CONTRAST_APP)

      // WHEN: the page renders in dark mode
      await openInMode(page, 'DARK')
      // The badges ease their colours, so the reading waits for them to settle.
      await page
        .locator('.pair-badge-page')
        .evaluate((element) =>
          Promise.all(
            element.getAnimations({ subtree: true }).map((animation) => animation.finished)
          )
        )

      // THEN: each badge's small text clears AA on its own fill
      for (const tone of STATUS_TONES) {
        const probe = badgeProbe(tone)
        expectPairClears(await measurePair(page, probe), probe, 'DARK', AA_SMALL_TEXT_RATIO)
      }
    }
  )

  test(
    'APP-THEME-CONTRAST-030: text-foreground-subtle meets WCAG AA on bg-card in dark mode',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a small label in the subtle ink on a card
      await startServerWithSchema(CONTRAST_APP)

      // WHEN: the page renders in dark mode
      await openInMode(page, 'DARK')

      // THEN: the label clears AA on the card, which is lighter than the page
      expectPairClears(
        await measurePair(page, SUBTLE_ON_CARD),
        SUBTLE_ON_CARD,
        'DARK',
        AA_SMALL_TEXT_RATIO
      )
    }
  )

  test(
    'APP-THEME-CONTRAST-031: an app declaring its own ring colour keeps it, however low its contrast',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an app declaring a pale ring the default theme would never ship
      await startServerWithSchema({
        name: 'declared-ring',
        design: { colors: { ring: '#fde68a' } },
        pages: [
          {
            id: '1',
            name: 'home',
            path: '/',
            components: [
              { type: 'container', props: { className: 'bg-ring declared-ring size-4' } },
            ],
          },
        ],
      })

      // WHEN: the page renders
      await page.goto('/')

      // THEN: the ring is the declared colour, untouched by any contrast floor
      await expect(page.locator('.declared-ring')).toHaveCSS(
        'background-color',
        'rgb(253, 230, 138)'
      )
    }
  )

  test(
    'APP-THEME-CONTRAST-032: a native select resting on its empty choice reads at WCAG AA on its own fill in light mode',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a status filter showing « All statuses », its empty choice, on
      // the default theme in light mode
      await startServerWithSchema(CONTRAST_APP)
      await openInMode(page, 'LIGHT')

      // WHEN: the real contrast of the words it shows is measured
      const reading = await measurePair(page, SELECT_EMPTY_VALUE)

      // THEN: they clear 4.5:1, since they name the choice in force
      expectPairClears(reading, SELECT_EMPTY_VALUE, 'LIGHT', AA_SMALL_TEXT_RATIO)
    }
  )

  test(
    'APP-THEME-CONTRAST-033: a native select resting on its empty choice reads at WCAG AA on its own fill in dark mode',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the same status filter, on the default theme in dark mode, read
      // once its colour transitions into the dark scheme have finished
      await startServerWithSchema(CONTRAST_APP)
      await openInMode(page, 'DARK')
      await page.evaluate(() =>
        Promise.all(document.getAnimations().map((animation) => animation.finished))
      )

      // WHEN: the real contrast of the words it shows is measured
      const reading = await measurePair(page, SELECT_EMPTY_VALUE)

      // THEN: they clear 4.5:1
      expectPairClears(reading, SELECT_EMPTY_VALUE, 'DARK', AA_SMALL_TEXT_RATIO)
    }
  )

  test(
    'APP-THEME-CONTRAST-REGRESSION: default subtle-foreground token meets WCAG AA in both light and dark',
    { tag: ['@regression', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      await startServerWithSchema(CONTRAST_APP)

      await test.step('APP-THEME-CONTRAST-001: subtle text clears AA in light mode', async () => {
        await page.goto('/')
        const light = await measureSubtleContrast(page)
        expect(
          light.ratio,
          `LIGHT mode measured ${light.ratio.toFixed(2)}:1 (fg ${light.fg} / bg ${light.bg})`
        ).toBeGreaterThanOrEqual(AA_SMALL_TEXT_RATIO)
      })

      await test.step('APP-THEME-CONTRAST-002: subtle text clears AA in dark mode', async () => {
        await page.evaluate(() => document.documentElement.classList.add('dark'))
        const dark = await measureSubtleContrast(page)
        expect(
          dark.ratio,
          `DARK mode measured ${dark.ratio.toFixed(2)}:1 (fg ${dark.fg} / bg ${dark.bg})`
        ).toBeGreaterThanOrEqual(AA_SMALL_TEXT_RATIO)
      })

      await test.step('APP-THEME-CONTRAST-003: text-muted-foreground meets WCAG AA on bg-background in light mode', async () => {
        await openInMode(page, 'LIGHT')
        expectPairClears(
          await measurePair(page, MUTED_ON_BACKGROUND),
          MUTED_ON_BACKGROUND,
          'LIGHT',
          AA_SMALL_TEXT_RATIO
        )
      })

      await test.step('APP-THEME-CONTRAST-004: text-muted-foreground meets WCAG AA on bg-background in dark mode', async () => {
        await openInMode(page, 'DARK')
        expectPairClears(
          await measurePair(page, MUTED_ON_BACKGROUND),
          MUTED_ON_BACKGROUND,
          'DARK',
          AA_SMALL_TEXT_RATIO
        )
      })

      await test.step('APP-THEME-CONTRAST-005: text-muted-foreground meets WCAG AA on bg-muted in light mode', async () => {
        await openInMode(page, 'LIGHT')
        expectPairClears(
          await measurePair(page, MUTED_ON_MUTED),
          MUTED_ON_MUTED,
          'LIGHT',
          AA_SMALL_TEXT_RATIO
        )
      })

      await test.step('APP-THEME-CONTRAST-006: text-muted-foreground meets WCAG AA on bg-muted in dark mode', async () => {
        await openInMode(page, 'DARK')
        expectPairClears(
          await measurePair(page, MUTED_ON_MUTED),
          MUTED_ON_MUTED,
          'DARK',
          AA_SMALL_TEXT_RATIO
        )
      })

      await test.step('APP-THEME-CONTRAST-007: text-muted-foreground meets WCAG AA on bg-card in light mode', async () => {
        await openInMode(page, 'LIGHT')
        expectPairClears(
          await measurePair(page, MUTED_ON_CARD),
          MUTED_ON_CARD,
          'LIGHT',
          AA_SMALL_TEXT_RATIO
        )
      })

      await test.step('APP-THEME-CONTRAST-008: text-muted-foreground meets WCAG AA on bg-card in dark mode', async () => {
        await openInMode(page, 'DARK')
        expectPairClears(
          await measurePair(page, MUTED_ON_CARD),
          MUTED_ON_CARD,
          'DARK',
          AA_SMALL_TEXT_RATIO
        )
      })

      await test.step('APP-THEME-CONTRAST-009: an input placeholder meets WCAG AA against the input in light mode', async () => {
        await openInMode(page, 'LIGHT')
        expectPairClears(
          await measurePair(page, PLACEHOLDER),
          PLACEHOLDER,
          'LIGHT',
          AA_SMALL_TEXT_RATIO
        )
      })

      await test.step('APP-THEME-CONTRAST-010: an input placeholder meets WCAG AA against the input in dark mode', async () => {
        await openInMode(page, 'DARK')
        expectPairClears(
          await measurePair(page, PLACEHOLDER),
          PLACEHOLDER,
          'DARK',
          AA_SMALL_TEXT_RATIO
        )
      })

      await test.step('APP-THEME-CONTRAST-011: an input border reaches 3:1 against the page background in light mode', async () => {
        await openInMode(page, 'LIGHT')
        expectPairClears(
          await measurePair(page, INPUT_BORDER),
          INPUT_BORDER,
          'LIGHT',
          NON_TEXT_UI_RATIO
        )
      })

      await test.step('APP-THEME-CONTRAST-012: an input border reaches 3:1 against the page background in dark mode', async () => {
        await openInMode(page, 'DARK')
        expectPairClears(
          await measurePair(page, INPUT_BORDER),
          INPUT_BORDER,
          'DARK',
          NON_TEXT_UI_RATIO
        )
      })

      await test.step('APP-THEME-CONTRAST-013: in dark mode a text input wears the dark input token for its border and fill', async () => {
        await openInMode(page, 'DARK')
        const reading = await readInputAgainstToken(page)
        expect(reading.border).toBe(reading.inputToken)
        expect(reading.fill).not.toBe(TRANSPARENT)
      })

      await test.step('APP-THEME-CONTRAST-014: a destructive label meets WCAG AA on its tint over bg-background in light mode', async () => {
        await openInMode(page, 'LIGHT')
        expectPairClears(
          await measurePair(page, DESTRUCTIVE_ON_TINT),
          DESTRUCTIVE_ON_TINT,
          'LIGHT',
          AA_SMALL_TEXT_RATIO
        )
      })

      await test.step('APP-THEME-CONTRAST-015: a destructive label meets WCAG AA on its tint over bg-muted in light mode', async () => {
        await openInMode(page, 'LIGHT')
        expectPairClears(
          await measurePair(page, DESTRUCTIVE_ON_MUTED_TINT),
          DESTRUCTIVE_ON_MUTED_TINT,
          'LIGHT',
          AA_SMALL_TEXT_RATIO
        )
      })

      await test.step('APP-THEME-CONTRAST-016: the label of a solid destructive fill meets WCAG AA in light mode', async () => {
        await openInMode(page, 'LIGHT')
        expectPairClears(
          await measurePair(page, DESTRUCTIVE_SOLID_LABEL),
          DESTRUCTIVE_SOLID_LABEL,
          'LIGHT',
          AA_SMALL_TEXT_RATIO
        )
      })

      await test.step('APP-THEME-CONTRAST-017: a destructive label meets WCAG AA on its tint over bg-background in dark mode', async () => {
        await openInMode(page, 'DARK')
        expectPairClears(
          await measurePair(page, DESTRUCTIVE_ON_TINT),
          DESTRUCTIVE_ON_TINT,
          'DARK',
          AA_SMALL_TEXT_RATIO
        )
      })

      await test.step('APP-THEME-CONTRAST-032: a native select resting on its empty choice clears AA in light mode', async () => {
        await openInMode(page, 'LIGHT')
        expectPairClears(
          await measurePair(page, SELECT_EMPTY_VALUE),
          SELECT_EMPTY_VALUE,
          'LIGHT',
          AA_SMALL_TEXT_RATIO
        )
      })

      await test.step('APP-THEME-CONTRAST-033: a native select resting on its empty choice clears AA in dark mode', async () => {
        await openInMode(page, 'DARK')
        await page.evaluate(() =>
          Promise.all(document.getAnimations().map((animation) => animation.finished))
        )
        expectPairClears(
          await measurePair(page, SELECT_EMPTY_VALUE),
          SELECT_EMPTY_VALUE,
          'DARK',
          AA_SMALL_TEXT_RATIO
        )
      })

      await test.step('APP-THEME-CONTRAST-018: a light accent declared without its foreground gets a dark ink on both variables, reading at 4.5:1', async () => {
        // GIVEN: an app whose accent is a cream, and which declares no
        // `accent-foreground`
        await startServerWithSchema(declaredInkApp('accent', { accent: '#f3ead8' }), {
          freshDatabase: true,
        })

        // WHEN: a chip painted `bg-accent text-accent-foreground` renders
        await openInMode(page, 'LIGHT')
        await expect(page.locator('.ink-chip')).toBeVisible()
        const inks = await rootInks(page, 'accent')

        // THEN: the chip's ground is the declared cream
        expect(inks.chipFill).toEqual([0xf3, 0xea, 0xd8])

        // AND: the shadcn variable and the utility variable carry the SAME ink —
        // a component reading either one paints the same colour
        expect(inks.shadcnInk, '--accent-foreground vs --color-accent-foreground').toEqual(
          inks.utilityInk
        )

        // AND: that ink reads at 4.5:1 on the cream — white on cream does not
        // (about 1.2:1), so the ink is the dark one
        expect(contrastOf(inks.utilityInk, inks.base)).toBeGreaterThanOrEqual(AA_SMALL_TEXT_RATIO)
        expect(inks.utilityInk).toEqual([0x09, 0x09, 0x0b])

        // AND: the chip's own text paints it
        expect(inks.chipInk).toEqual(inks.utilityInk)
        expect(contrastOf(inks.chipInk, inks.chipFill)).toBeGreaterThanOrEqual(AA_SMALL_TEXT_RATIO)
      })

      await test.step('APP-THEME-CONTRAST-019: a mid-blue primary declared alone keeps a white foreground on both variables', async () => {
        // GIVEN: an app declaring only its primary, a mid blue against which
        // white reaches 3:1
        await startServerWithSchema(declaredInkApp('primary', { primary: '#3b82f6' }), {
          freshDatabase: true,
        })

        // WHEN: a chip painted `bg-primary text-primary-foreground` renders
        await openInMode(page, 'LIGHT')
        await expect(page.locator('.ink-chip')).toBeVisible()
        const inks = await rootInks(page, 'primary')

        // THEN: the ground is the declared blue
        expect(inks.chipFill).toEqual([0x3b, 0x82, 0xf6])

        // AND: both variables carry white — a mid-tone base keeps the white ink
        // rather than flipping to the dark one
        expect(inks.utilityInk).toEqual([255, 255, 255])
        expect(inks.shadcnInk).toEqual([255, 255, 255])
        expect(contrastOf(inks.utilityInk, inks.base)).toBeGreaterThanOrEqual(3)

        // AND: the chip's text paints it
        expect(inks.chipInk).toEqual([255, 255, 255])
      })

      await test.step('APP-THEME-CONTRAST-020: a form text input draws its resting border with the declared input token and reaches 3:1', async () => {
        await startServerWithSchema(DECLARED_INPUT_FORM_APP, { freshDatabase: true })
        await openInMode(page, 'LIGHT')
        await expect(page.locator('input[name="email"]')).toBeVisible()
        const reading = await readFormInputBorder(page)
        expect(reading.inputToken).toEqual([0x8e, 0x88, 0x83])
        expect(reading.border).toEqual(reading.inputToken)
        expect(contrastOf(reading.border, reading.ground)).toBeGreaterThanOrEqual(3)
      })

      await test.step('APP-THEME-CONTRAST-021: every token on an added diff line meets WCAG AA on its tint in light mode', async () => {
        // GIVEN: a diff on the default theme, opened in light mode
        await startServerWithSchema(DIFF_APP, { freshDatabase: true })
        await openInMode(page, 'LIGHT')
        await expect(
          page.locator('[data-slot="code-block-line"][data-variant="added"]')
        ).toHaveCount(2)

        // THEN: every token on the added lines reads at 4.5:1 on its stacked tint
        expectAddedTokensClear(await measureAddedLineTokens(page), 'LIGHT')
      })

      await test.step('APP-THEME-CONTRAST-022: every token on an added diff line meets WCAG AA on its tint in dark mode', async () => {
        // GIVEN: the same diff, opened in dark mode
        await openInMode(page, 'DARK')
        await expect(
          page.locator('[data-slot="code-block-line"][data-variant="added"]')
        ).toHaveCount(2)

        // THEN: every token on the added lines reads at 4.5:1 on its stacked tint
        expectAddedTokensClear(await measureAddedLineTokens(page), 'DARK')
      })

      await test.step('APP-THEME-CONTRAST-025: the focus ring token reaches 3:1 in dark mode', async () => {
        await startServerWithSchema(CONTRAST_APP, { freshDatabase: true })
        await openInMode(page, 'DARK')
        expectPairClears(
          await measurePair(page, RING_SWATCH),
          RING_SWATCH,
          'DARK',
          NON_TEXT_UI_RATIO
        )
      })

      await test.step('APP-THEME-CONTRAST-024: the focus ring token reaches 3:1 in light mode', async () => {
        await openInMode(page, 'LIGHT')
        expectPairClears(
          await measurePair(page, RING_SWATCH),
          RING_SWATCH,
          'LIGHT',
          NON_TEXT_UI_RATIO
        )
      })

      await test.step('APP-THEME-CONTRAST-026: the sidebar ring token reaches 3:1 in light and dark mode', async () => {
        for (const mode of ['LIGHT', 'DARK'] as const) {
          await openInMode(page, mode)
          expectPairClears(
            await measurePair(page, SIDEBAR_RING_SWATCH),
            SIDEBAR_RING_SWATCH,
            mode,
            NON_TEXT_UI_RATIO
          )
        }
      })

      await test.step('APP-THEME-CONTRAST-027: a keyboard-focused input draws a border that reaches 3:1 in light and dark mode', async () => {
        for (const mode of ['LIGHT', 'DARK'] as const) {
          await openInMode(page, mode)
          await page.locator(FIELD).focus()
          await expect(page.locator(FIELD)).toBeFocused()
          await page
            .locator(FIELD)
            .evaluate((element) =>
              Promise.all(element.getAnimations().map((animation) => animation.finished))
            )
          expectPairClears(
            await measurePair(page, FOCUSED_INPUT_BORDER),
            FOCUSED_INPUT_BORDER,
            mode,
            NON_TEXT_UI_RATIO
          )
        }
      })

      await test.step('APP-THEME-CONTRAST-028: every status badge tone reaches 4.5:1 on its fill in light mode', async () => {
        await openInMode(page, 'LIGHT')
        for (const tone of STATUS_TONES) {
          const probe = badgeProbe(tone)
          expectPairClears(await measurePair(page, probe), probe, 'LIGHT', AA_SMALL_TEXT_RATIO)
        }
      })

      await test.step('APP-THEME-CONTRAST-029: every status badge tone reaches 4.5:1 on its fill in dark mode', async () => {
        await openInMode(page, 'DARK')
        await page
          .locator('.pair-badge-page')
          .evaluate((element) =>
            Promise.all(
              element.getAnimations({ subtree: true }).map((animation) => animation.finished)
            )
          )
        for (const tone of STATUS_TONES) {
          const probe = badgeProbe(tone)
          expectPairClears(await measurePair(page, probe), probe, 'DARK', AA_SMALL_TEXT_RATIO)
        }
      })

      await test.step('APP-THEME-CONTRAST-030: text-foreground-subtle meets WCAG AA on bg-card in dark mode', async () => {
        await openInMode(page, 'DARK')
        expectPairClears(
          await measurePair(page, SUBTLE_ON_CARD),
          SUBTLE_ON_CARD,
          'DARK',
          AA_SMALL_TEXT_RATIO
        )
      })

      await test.step('APP-THEME-CONTRAST-023: an app declaring its own background keeps text-foreground-subtle at 4.5:1 on it in light and in dark', async () => {
        // GIVEN (control): the default theme of the boot above keeps its own subtle ink
        await openInMode(page, 'LIGHT')
        await expect(page.locator('.contrast-fg')).toBeVisible()
        expect((await measureSubtleContrast(page)).fg).toBe('oklch(0.54 0 0)')
        await openInMode(page, 'DARK')
        await expect(page.locator('.contrast-fg')).toBeVisible()
        expect((await measureSubtleContrast(page)).fg).toBe('oklch(0.61 0 0)')

        // GIVEN: a warm stone ground and a warm brown-black in dark, each with its muted ink
        await startServerWithSchema(
          {
            ...CONTRAST_APP,
            name: 'declared-ground-subtle-ink',
            design: {
              colors: { background: '#e6e1da', 'muted-foreground': '#57504b' },
              darkColors: { background: '#2a2523', 'muted-foreground': '#b5aca5' },
            },
          },
          { freshDatabase: true }
        )

        // THEN: in each scheme the subtle ink reads at 4.5:1 on the declared
        // ground and no louder than the declared muted ink
        for (const [mode, ground] of [
          ['LIGHT', [0xe6, 0xe1, 0xda]],
          ['DARK', [0x2a, 0x25, 0x23]],
        ] as const) {
          await openInMode(page, mode)
          await expect(page.locator('.contrast-fg')).toBeVisible()
          const subtle = await measureSubtleContrast(page)
          const muted = await measurePair(page, MUTED_ON_BACKGROUND)
          expect(subtle.bgRgb, mode).toEqual(ground)
          expect(subtle.ratio, mode).toBeGreaterThanOrEqual(AA_SMALL_TEXT_RATIO)
          expect(subtle.ratio, mode).toBeLessThanOrEqual(muted.ratio)
        }
      })

      await test.step('APP-THEME-CONTRAST-031: an app declaring its own ring colour keeps it', async () => {
        await startServerWithSchema(
          {
            name: 'declared-ring',
            design: { colors: { ring: '#fde68a' } },
            pages: [
              {
                id: '1',
                name: 'home',
                path: '/',
                components: [
                  { type: 'container', props: { className: 'bg-ring declared-ring size-4' } },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        await page.goto('/')
        await expect(page.locator('.declared-ring')).toHaveCSS(
          'background-color',
          'rgb(253, 230, 138)'
        )
      })

      // The validate steps run the CLI on a config file of their own: no server.
      await test.step('APP-THEME-CONTRAST-034: validate warns, and still passes, on a declared muted ink under 4.5:1', async () => {
        const result = await validateDesign({
          colors: { background: '#e6e1da', 'muted-foreground': '#8a827c' },
        })
        expect(result.exitCode).toBe(0)
        expect(result.stdout).toContain('Valid configuration: muted-contrast-app')
        expect(mutedWarnings(result.stderr)).toEqual([
          'Warning: design.colors.muted-foreground (#8a827c) reads 2.90:1 on the background #e6e1da, under the 4.5:1 WCAG AA asks of body text. Darken it, or lighten the background.',
        ])
      })

      await test.step('APP-THEME-CONTRAST-035: validate names design.darkColors.muted-foreground when only the dark pair misses', async () => {
        const result = await validateDesign({
          colors: { background: '#e6e1da', 'muted-foreground': '#5b5550' },
          darkColors: { background: '#1c1a19', 'muted-foreground': '#5e5955' },
        })
        expect(result.exitCode).toBe(0)
        expect(mutedWarnings(result.stderr)).toEqual([
          'Warning: design.darkColors.muted-foreground (#5e5955) reads 2.50:1 on the background #1c1a19, under the 4.5:1 WCAG AA asks of body text. Lighten it, or darken the background.',
        ])
      })

      await test.step('APP-THEME-CONTRAST-036: validate says nothing on a readable pair or a palette declaring neither colour', async () => {
        const readable = await validateDesign({
          colors: { background: '#e6e1da', 'muted-foreground': '#5b5550' },
        })
        const brandOnly = await validateDesign({ colors: { primary: '#2f5a2a' } })
        expect(readable.exitCode).toBe(0)
        expect(mutedWarnings(readable.stderr)).toEqual([])
        expect(brandOnly.exitCode).toBe(0)
        expect(mutedWarnings(brandOnly.stderr)).toEqual([])
      })

      await test.step('APP-THEME-CONTRAST-037: validate warns when a declared background leaves the default muted text under 4.5:1', async () => {
        const result = await validateDesign({ colors: { background: '#d9d2c8' } })
        expect(result.exitCode).toBe(0)
        expect(mutedWarnings(result.stderr)).toEqual([
          'Warning: design.colors.background (#d9d2c8) leaves the default muted text (oklch(0.52 0 0)) at 3.67:1, under the 4.5:1 WCAG AA asks of body text. Declare a darker design.colors.muted-foreground.',
        ])
      })
    }
  )
})

// ─── A form's text input wears the declared input token ─────────────────────
//
// A form's text input draws its resting border with the declared `input` token, not with `border`:
// a border a submitter cannot see is a field she cannot find.

/** A studio app whose border is a light hairline and whose input token is a darker grey. */
const DECLARED_INPUT_FORM_APP = {
  name: 'declared-input-form',
  design: { colors: { background: '#fbfaf8', border: '#e3dfdb', input: '#8e8883' } },
  tables: [
    {
      id: 1,
      name: 'subscribers',
      fields: [{ id: 1, name: 'email', type: 'email' as const, required: true }],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  forms: [
    {
      id: 1,
      name: 'join',
      title: 'Get the journal',
      submitTo: { table: 'subscribers' },
      fields: [{ kind: 'table-field' as const, column: 'email', label: 'Email', required: true }],
    },
  ],
  pages: [{ name: 'home', path: '/', components: [{ type: 'form' as const, formRef: 'join' }] }],
}

/** sRGB bytes of the form's email border at rest, of the page ground, and of the declared tokens. */
async function readFormInputBorder(page: Page) {
  return page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 1
    canvas.height = 1
    const context = canvas.getContext('2d')!
    const bytes = (paint: string): readonly number[] => {
      context.clearRect(0, 0, 1, 1)
      context.fillStyle = paint
      context.fillRect(0, 0, 1, 1)
      return [...context.getImageData(0, 0, 1, 1).data.slice(0, 3)]
    }
    const probe = document.createElement('span')
    document.body.appendChild(probe)
    const token = (name: string): readonly number[] => {
      probe.style.color = `var(${name})`
      return bytes(getComputedStyle(probe).color)
    }
    const field = document.querySelector<HTMLElement>('input[name="email"]')!
    const result = {
      border: bytes(getComputedStyle(field).borderTopColor),
      ground: bytes(getComputedStyle(document.body).backgroundColor),
      inputToken: token('--color-input'),
      borderToken: token('--color-border'),
    }
    probe.remove()
    return result
  })
}

test.describe('US-THEMING-THEME-TOKEN-CONTRAST: a form input wears the input token', () => {
  test(
    'APP-THEME-CONTRAST-020: a form text input draws its resting border with the declared input token and reaches 3:1 against the page background',
    { tag: ['@spec', '@domain:theming'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an app declaring a light hairline `border` and a darker `input`, with a form on its home page
      await startServerWithSchema(DECLARED_INPUT_FORM_APP)

      // WHEN: the form's email input is read at rest, in light mode
      await openInMode(page, 'LIGHT')
      await expect(page.locator('input[name="email"]')).toBeVisible()
      const reading = await readFormInputBorder(page)

      // THEN (control): the two tokens are the declared, different greys
      expect(reading.borderToken).toEqual([0xe3, 0xdf, 0xdb])
      expect(reading.inputToken).toEqual([0x8e, 0x88, 0x83])

      // AND: the input's border is the input token, not the border token
      expect(reading.border).toEqual(reading.inputToken)

      // AND: it reaches 3:1 against the page background
      expect(contrastOf(reading.border, reading.ground)).toBeGreaterThanOrEqual(3)
    }
  )
})

/**
 * `sovrium validate` warns when an app's muted text reads under 4.5:1 on its
 * background (DEC-1423). The warning is about the pair a reader actually sees:
 * the scheme's muted ink on the scheme's page background, each one declared or,
 * when only the other is declared, the platform's own. It never refuses the
 * config and never changes the exit code; an app that declares neither colour
 * in a scheme hears nothing about that scheme.
 *
 * The ratios below are WCAG 2.x contrast, rounded DOWN to two decimals so a
 * pair just under the line never prints « 4.50:1 »: #8a827c on #e6e1da is
 * 2.9017, #5e5955 on #1c1a19 is 2.5067, the platform muted ink
 * oklch(0.52 0 0) on #d9d2c8 is 3.6732, and #5b5550 on #e6e1da is 5.6457.
 */
const validateDesign = async (design: Record<string, unknown>) => {
  const configPath = await createTempConfigFile(
    JSON.stringify({ name: 'muted-contrast-app', design }),
    'json'
  )
  try {
    return await captureCliCommand('validate', [configPath])
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

/** The `Warning:` lines a validate run printed that speak about muted text. */
const mutedWarnings = (stderr: string): readonly string[] =>
  stderr.split('\n').filter((line) => line.startsWith('Warning:') && line.includes('muted'))

test.describe('US-THEMING-THEME-TOKEN-CONTRAST: validate warns on muted text under 4.5:1', () => {
  test(
    'APP-THEME-CONTRAST-034: validate warns, and still passes, when the declared muted text reads under 4.5:1 on the declared background',
    { tag: ['@spec', '@domain:theming'] },
    async () => {
      // GIVEN: a warm stone page whose declared muted ink is too pale for it
      const design = { colors: { background: '#e6e1da', 'muted-foreground': '#8a827c' } }

      // WHEN: the author validates the config
      const result = await validateDesign(design)

      // THEN: the config is valid — a warning is not a refusal
      expect(result.exitCode).toBe(0)
      expect(result.stdout).toContain('Valid configuration: muted-contrast-app')

      // AND: one warning names the key, both colours, the measured ratio, the
      // 4.5:1 line, and which way to move the colour
      expect(mutedWarnings(result.stderr)).toEqual([
        'Warning: design.colors.muted-foreground (#8a827c) reads 2.90:1 on the background #e6e1da, under the 4.5:1 WCAG AA asks of body text. Darken it, or lighten the background.',
      ])
    }
  )

  test(
    'APP-THEME-CONTRAST-035: validate names design.darkColors.muted-foreground when only the dark muted text reads under 4.5:1',
    { tag: ['@spec', '@domain:theming'] },
    async () => {
      // GIVEN: a light pair that reads well, and a dark pair whose muted ink
      // sinks into its near-black page
      const design = {
        colors: { background: '#e6e1da', 'muted-foreground': '#5b5550' },
        darkColors: { background: '#1c1a19', 'muted-foreground': '#5e5955' },
      }

      // WHEN: the author validates the config
      const result = await validateDesign(design)

      // THEN: the config passes, and the one warning is about the dark scheme,
      // telling the author to lighten the ink on a dark page
      expect(result.exitCode).toBe(0)
      expect(mutedWarnings(result.stderr)).toEqual([
        'Warning: design.darkColors.muted-foreground (#5e5955) reads 2.50:1 on the background #1c1a19, under the 4.5:1 WCAG AA asks of body text. Lighten it, or darken the background.',
      ])
    }
  )

  test(
    'APP-THEME-CONTRAST-036: validate says nothing about muted text that reads at 4.5:1 or more, nor about a scheme that declares neither colour',
    { tag: ['@spec', '@domain:theming'] },
    async () => {
      // GIVEN: a declared pair reading at 5.64:1, and an app that declares a
      // brand colour but neither its background nor its muted ink
      const readable = { colors: { background: '#e6e1da', 'muted-foreground': '#5b5550' } }
      const brandOnly = { colors: { primary: '#2f5a2a' } }

      // WHEN: the author validates each config
      const readableResult = await validateDesign(readable)
      const brandOnlyResult = await validateDesign(brandOnly)

      // THEN: both pass and neither prints a muted-text warning
      expect(readableResult.exitCode).toBe(0)
      expect(mutedWarnings(readableResult.stderr)).toEqual([])
      expect(brandOnlyResult.exitCode).toBe(0)
      expect(mutedWarnings(brandOnlyResult.stderr)).toEqual([])

      // AND (positive control): the same reader does see the warning once the
      // muted ink is the pale one, so the silence above is about the colours
      const pale = await validateDesign({
        colors: { background: '#e6e1da', 'muted-foreground': '#8a827c' },
      })
      expect(mutedWarnings(pale.stderr)).toHaveLength(1)
    }
  )

  test(
    'APP-THEME-CONTRAST-037: validate warns when a declared background leaves the default muted text under 4.5:1, and names the colour to declare',
    { tag: ['@spec', '@domain:theming'] },
    async () => {
      // GIVEN: a page darkened to #d9d2c8 and no muted ink of the app's own,
      // so muted text keeps the platform's oklch(0.52 0 0)
      const design = { colors: { background: '#d9d2c8' } }

      // WHEN: the author validates the config
      const result = await validateDesign(design)

      // THEN: the config passes, and the warning names the background the
      // author declared and the muted colour they could declare to fix it
      expect(result.exitCode).toBe(0)
      expect(mutedWarnings(result.stderr)).toEqual([
        'Warning: design.colors.background (#d9d2c8) leaves the default muted text (oklch(0.52 0 0)) at 3.67:1, under the 4.5:1 WCAG AA asks of body text. Declare a darker design.colors.muted-foreground.',
      ])
    }
  )
})
