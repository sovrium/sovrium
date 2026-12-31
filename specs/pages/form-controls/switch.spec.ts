/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * WCAG 1.4.11 (non-text contrast): the boundary that tells a reader "there is a
 * control here" must reach 3:1 against what sits next to it.
 */
const CONTROL_OUTLINE_CONTRAST = 3

/** One reading: an unchecked control's outline against the surface behind it. */
interface OutlineReading {
  readonly label: string
  /** WCAG 2.x contrast ratio, rounded to two decimals; 1 when no outline is drawn. */
  readonly ratio: number
  /** The computed outline colour — an inset `box-shadow` ring, else the border — or `none`. */
  readonly outline: string
  /** The composited background of the nearest ancestors behind the control. */
  readonly surface: string
  /** The control's own fill, reported for diagnosis only. */
  readonly fill: string
}

/**
 * A page carrying one of every unchecked two-state control the platform draws,
 * under `colorScheme: 'system'` so the scheme follows `prefers-color-scheme` —
 * which the no-FOUC head script turns into the `.dark` class on `<html>`, the
 * class every role variable's dark value hangs off.
 *
 * - the page `switch` component: the Base UI island track;
 * - the endpoint form's `control: switch`: a native `<input role="switch">`,
 *   because an endpoint form works before any script runs;
 * - the `checkbox` and `radio-group` islands.
 */
const uncheckedControlsApp = {
  name: 'unchecked-controls-app',
  design: { colorScheme: 'system' },
  pages: [
    {
      id: 'preferences',
      name: 'preferences',
      path: '/preferences',
      meta: { lang: 'en-US', title: 'Preferences', description: 'Notification preferences' },
      components: [
        { type: 'switch', props: { id: 'weekly-digest', label: 'Weekly digest' } },
        {
          type: 'checkbox',
          props: { id: 'product-updates', label: 'Product updates by email' },
        },
        {
          type: 'radio-group',
          props: { id: 'billing-cycle', label: 'Billing cycle' },
          options: [
            { label: 'Monthly billing', value: 'monthly' },
            { label: 'Annual billing', value: 'annual' },
          ],
          defaultValue: 'monthly',
        },
        {
          type: 'form',
          endpoint: {
            url: '/api/mock/preferences',
            method: 'POST',
            submitLabel: 'Save preferences',
          },
          fields: [{ field: 'newsletter', control: 'switch', label: 'Monthly newsletter' }],
        },
      ],
    },
  ],
} as const

/**
 * Read one unchecked control's outline against the surface behind it.
 *
 * The colours are converted by the RASTERISER, not parsed: every token here is
 * authored in oklch and Chrome serialises a computed colour in that space, so an
 * `rgb()` parse reads nothing and a contrast built on it passes in both
 * directions (the trap measured in `specs/admin/_legibility-probes.ts`). The
 * outline is composited over the surface and the surface over its own ancestors
 * until an opaque one, so a translucent ring or panel is measured as painted.
 *
 * The outline is the inset `box-shadow` ring when one is drawn (the switch
 * recipes, which cannot use a border without moving the thumb), else the border
 * when it has width; a control drawing neither has no outline and reads 1:1.
 */
const readOutline = (control: Locator, label: string): Promise<OutlineReading> =>
  control.evaluate((element: Element, name: string): OutlineReading => {
    // Playwright serialises this function into the page, so every helper lives
    // inside it; hoisting them would leave them undefined in the browser.
    /* eslint-disable unicorn/consistent-function-scoping */
    const canvas = globalThis.document.createElement('canvas')
    canvas.width = 1
    canvas.height = 1
    const context = canvas.getContext('2d', { willReadFrequently: true })
    if (!context) throw new Error('the outline probe could not obtain a 2d context')

    /** Set a fill, refusing a colour the canvas silently ignored. */
    const fill = (css: string): void => {
      context.fillStyle = '#010203'
      context.fillStyle = css
      if (context.fillStyle === '#010203' && css.replaceAll(' ', '') !== 'rgb(1,2,3)')
        throw new Error(`the outline probe could not paint '${css}'`)
    }

    const paint = (layers: readonly string[]): readonly number[] => {
      context.clearRect(0, 0, 1, 1)
      context.fillStyle = 'rgb(255, 255, 255)'
      context.fillRect(0, 0, 1, 1)
      for (const css of layers) {
        fill(css)
        context.fillRect(0, 0, 1, 1)
      }
      const data = context.getImageData(0, 0, 1, 1).data
      return [data[0] ?? 0, data[1] ?? 0, data[2] ?? 0]
    }

    const alpha = (css: string): number => {
      context.clearRect(0, 0, 1, 1)
      fill(css)
      context.fillRect(0, 0, 1, 1)
      return (context.getImageData(0, 0, 1, 1).data[3] ?? 0) / 255
    }

    const luminance = (rgb: readonly number[]): number => {
      const linear = rgb.map((channel) => {
        const unit = channel / 255
        return unit <= 0.039_28 ? unit / 12.92 : Math.pow((unit + 0.055) / 1.055, 2.4)
      })
      return 0.2126 * (linear[0] ?? 0) + 0.7152 * (linear[1] ?? 0) + 0.0722 * (linear[2] ?? 0)
    }

    /** Split a computed `box-shadow` list on its top-level commas. */
    const shadowLayers = (css: string): readonly string[] => {
      const layers: string[] = []
      let depth = 0
      let current = ''
      for (const char of css) {
        if (char === '(') depth += 1
        if (char === ')') depth -= 1
        if (char === ',' && depth === 0) {
          layers.push(current.trim())
          current = ''
        } else current += char
      }
      if (current.trim()) layers.push(current.trim())
      return layers
    }

    /** The colour of the first visible inset ring, or undefined. */
    const insetRing = (css: string): string | undefined => {
      if (!css || css === 'none') return undefined
      for (const layer of shadowLayers(css)) {
        if (!/\binset\b/.test(layer)) continue
        const colour = /^([a-z-]+\([^)]*\)|#[0-9a-f]+|[a-z]+)/i.exec(layer)?.[1]
        const lengths = [...layer.replace(colour ?? '', '').matchAll(/(-?[\d.]+)px/g)].map(
          (match) => Number(match[1])
        )
        const spread = lengths[3] ?? 0
        if (colour && spread >= 0.5 && alpha(colour) > 0.01) return colour
      }
      return undefined
    }

    const style = globalThis.getComputedStyle(element)
    const border =
      Number.parseFloat(style.borderTopWidth) >= 1 && alpha(style.borderTopColor) > 0.01
        ? style.borderTopColor
        : undefined
    const outline = insetRing(style.boxShadow) ?? border

    const surfaceLayers: string[] = []
    let canvasNote = ''
    let node: Element | null = element.parentElement
    while (node) {
      const background = globalThis.getComputedStyle(node).backgroundColor
      const opacity = alpha(background)
      if (opacity > 0.01) surfaceLayers.unshift(background)
      if (opacity >= 0.99) break
      node = node.parentElement
    }
    // Nothing opaque up to `<html>`: the reader sees the browser canvas, whose
    // colour follows the page's `color-scheme` — white in light, near-black in
    // dark. Resolve the `Canvas` system colour in place rather than assuming
    // white, which would score a dark page against a white one.
    if (surfaceLayers.length === 0 || alpha(surfaceLayers[0] ?? '') < 0.99) {
      const probe = globalThis.document.createElement('div')
      probe.style.backgroundColor = 'Canvas'
      globalThis.document.documentElement.append(probe)
      surfaceLayers.unshift(globalThis.getComputedStyle(probe).backgroundColor)
      probe.remove()
      canvasNote = ' (the browser canvas)'
    }

    const behind = luminance(paint(surfaceLayers)) + 0.05
    const ring = outline ? luminance(paint([...surfaceLayers, outline])) + 0.05 : behind
    return {
      label: name,
      ratio: Math.round((Math.max(ring, behind) / Math.min(ring, behind)) * 100) / 100,
      outline: outline ?? 'none',
      surface: `${surfaceLayers.join(' beneath ')}${canvasNote}`,
      fill: style.backgroundColor,
    }
    /* eslint-enable unicorn/consistent-function-scoping */
  }, label)

/**
 * Load `/preferences` under one colour scheme and assert every unchecked control
 * draws an outline of at least 3:1 against its surface.
 *
 * Named `expect*` so the next author reads it as an assertion. Returns the
 * readings taken so the caller can floor them: four controls, four readings.
 */
const expectUncheckedOutlinesLegible = async (
  page: Page,
  scheme: 'light' | 'dark'
): Promise<number> => {
  await page.emulateMedia({ colorScheme: scheme })
  await page.goto('/preferences')
  // The scheme reaches the tokens through the `.dark` class the head script sets
  // from `prefers-color-scheme`; a page that never got it measured light twice.
  if (scheme === 'dark') await expect(page.locator('html')).toHaveClass(/\bdark\b/)
  else await expect(page.locator('html')).not.toHaveClass(/\bdark\b/)
  // The SSR skeleton draws native inputs that the islands then replace; measure
  // the islands, never the skeleton.
  await expect(page.locator('[data-island]:not([data-island-ready="true"])')).toHaveCount(0)

  const controls: readonly (readonly [string, Locator])[] = [
    ['page switch "Weekly digest"', page.getByRole('switch', { name: 'Weekly digest' })],
    [
      'endpoint-form switch "Monthly newsletter"',
      page.getByRole('switch', { name: 'Monthly newsletter' }),
    ],
    [
      'checkbox "Product updates by email"',
      page.getByRole('checkbox', { name: 'Product updates by email' }),
    ],
    ['radio "Annual billing"', page.getByRole('radio', { name: 'Annual billing' })],
  ]
  const readings: OutlineReading[] = []
  for (const [label, control] of controls) {
    await expect(control, `${label} must be unchecked to be measured`).not.toBeChecked()
    readings.push(await readOutline(control, label))
  }

  const faint = readings.filter((reading) => reading.ratio < CONTROL_OUTLINE_CONTRAST)
  expect(
    faint,
    `${scheme} scheme: an unchecked control's outline disappears into its surface — ${faint
      .map(
        (reading) =>
          `${reading.label} at ${String(reading.ratio)}:1 (outline ${reading.outline} on ${reading.surface}; own fill ${reading.fill})`
      )
      .join('; ')}`
  ).toEqual([])
  return readings.length
}

/**
 * E2E Tests for Switch Component
 *
 */

test.describe('US-PAGES-FORM-CONTROLS-003: Switch Component', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-SWITCH-001: type: switch renders a toggle switch with accessible role',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a switch component
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'settings',
            path: '/settings',
            components: [
              {
                type: 'switch',
                props: { id: 'dark-mode', label: 'Dark mode' },
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the page
      await page.goto('/settings')

      // THEN: the switch is rendered with the "switch" ARIA role
      const toggle = page.getByRole('switch', { name: 'Dark mode' })
      await expect(toggle).toBeVisible()
      // AND: the switch is off by default
      await expect(toggle).not.toBeChecked()
    }
  )

  test(
    'APP-PAGES-SWITCH-002: checked: true renders the switch in the on position',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a switch that has checked: true
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'settings',
            path: '/settings',
            components: [
              {
                type: 'switch',
                props: { id: 'notifications', label: 'Enable notifications' },
                checked: true,
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the page
      await page.goto('/settings')

      // THEN: the switch is in the on/checked position
      await expect(page.getByRole('switch', { name: 'Enable notifications' })).toBeChecked()
    }
  )

  test(
    'APP-PAGES-SWITCH-003: clicking the switch toggles between on and off states',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with an off switch
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'settings',
            path: '/settings',
            components: [
              {
                type: 'switch',
                props: { id: 'auto-save', label: 'Auto-save' },
              },
            ],
          },
        ],
      })
      await page.goto('/settings')
      const toggle = page.getByRole('switch', { name: 'Auto-save' })
      await expect(toggle).not.toBeChecked()

      // WHEN: user clicks the switch
      await toggle.click()

      // THEN: the switch becomes on/checked
      await expect(toggle).toBeChecked()

      // WHEN: user clicks the switch again
      await toggle.click()

      // THEN: the switch returns to off/unchecked
      await expect(toggle).not.toBeChecked()
    }
  )

  test(
    'APP-PAGES-SWITCH-004: disabled switch cannot be toggled',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a disabled switch
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'settings',
            path: '/settings',
            components: [
              {
                type: 'switch',
                props: { id: 'locked', label: 'Maintenance mode', disabled: true },
                checked: true,
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the page
      await page.goto('/settings')

      // THEN: the switch is visible, checked, but disabled
      const toggle = page.getByRole('switch', { name: 'Maintenance mode' })
      await expect(toggle).toBeChecked()
      await expect(toggle).toBeDisabled()
    }
  )

  test(
    'APP-PAGES-SWITCH-005: an unchecked switch, checkbox and radio show an outline of at least 3:1 contrast against their surface, in light and dark schemes',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with an unchecked page switch, an unchecked endpoint-form
      // switch, an unchecked checkbox and an unselected radio, its colour scheme
      // following the reader's system preference
      await startServerWithSchema(uncheckedControlsApp)

      // WHEN: a reader whose system prefers the light scheme opens the page
      // THEN: every unchecked control's outline reaches 3:1 against its surface
      expect(await expectUncheckedOutlinesLegible(page, 'light')).toBe(4)

      // WHEN: a reader whose system prefers the dark scheme opens the same page
      // THEN: the same holds in dark
      expect(await expectUncheckedOutlinesLegible(page, 'dark')).toBe(4)
    }
  )

  test(
    'APP-PAGES-SWITCH-006: a switch is named by its props aria-label, and by a label pointing at its props id',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a switch named only by a translated aria-label, and a second switch
      // named only by a separate label whose `for` names the switch's id
      await startServerWithSchema({
        name: 'test-app',
        languages: {
          default: 'en',
          supported: [{ code: 'en', locale: 'en-US', label: 'English' }],
          translations: { en: { 'forms.reveal': 'Reveal answers' } },
        },
        pages: [
          {
            id: '1',
            name: 'settings',
            path: '/settings',
            components: [
              { type: 'switch', props: { 'aria-label': '$t:forms.reveal' } },
              { type: 'switch', props: { id: 'weekly-digest' } },
              { type: 'label', for: 'weekly-digest', text: 'Weekly digest' },
            ],
          },
        ],
      })

      // WHEN: user navigates to the page
      await page.goto('/settings')

      // THEN: the first switch takes its accessible name from the translated aria-label
      await expect(page.getByRole('switch', { name: 'Reveal answers' })).toBeVisible()

      // AND: the second switch takes its accessible name from the label pointing at it
      const digest = page.getByRole('switch', { name: 'Weekly digest' })
      await expect(digest).toBeVisible()

      // AND: clicking that label toggles the switch it names
      await page.getByText('Weekly digest', { exact: true }).click()
      await expect(digest).toBeChecked()
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-SWITCH-REGRESSION: user can interact with switch toggle',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'settings',
            path: '/settings',
            components: [
              { type: 'switch', props: { id: 'toggle-a', label: 'Feature A' } },
              {
                type: 'switch',
                props: { id: 'toggle-b', label: 'Feature B' },
                checked: true,
              },
              {
                type: 'switch',
                props: { id: 'toggle-c', label: 'Feature C', disabled: true },
              },
            ],
          },
        ],
      })
      await page.goto('/settings')

      await test.step('APP-PAGES-SWITCH-001: renders switch with accessible role', async () => {
        await expect(page.getByRole('switch', { name: 'Feature A' })).toBeVisible()
        await expect(page.getByRole('switch', { name: 'Feature A' })).not.toBeChecked()
      })

      await test.step('APP-PAGES-SWITCH-002: checked: true renders on state', async () => {
        await expect(page.getByRole('switch', { name: 'Feature B' })).toBeChecked()
      })

      await test.step('APP-PAGES-SWITCH-003: click toggles switch state', async () => {
        const toggle = page.getByRole('switch', { name: 'Feature A' })
        await toggle.click()
        await expect(toggle).toBeChecked()
        await toggle.click()
        await expect(toggle).not.toBeChecked()
      })

      await test.step('APP-PAGES-SWITCH-004: disabled switch is non-interactive', async () => {
        await expect(page.getByRole('switch', { name: 'Feature C' })).toBeDisabled()
      })

      {
        // A story starts on the page the test started on.
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })

        await test.step('APP-PAGES-SWITCH-REGRESSION-2: a reader can see where an unchecked switch, checkbox and radio sit, in either scheme', async () => {
          // GIVEN: consolidated configuration from the @spec test above
          await startServerWithSchema(uncheckedControlsApp, { freshDatabase: true })
        })

        await test.step('APP-PAGES-SWITCH-005: unchecked controls show a 3:1 outline in light and dark', async () => {
          expect(await expectUncheckedOutlinesLegible(page, 'light')).toBe(4)
          expect(await expectUncheckedOutlinesLegible(page, 'dark')).toBe(4)
        })
      }

      await test.step('APP-PAGES-SWITCH-006: a switch is named by its props aria-label, and by a label pointing at its props id', async () => {
        await startServerWithSchema(
          {
            name: 'test-app',
            languages: {
              default: 'en',
              supported: [{ code: 'en', locale: 'en-US', label: 'English' }],
              translations: { en: { 'forms.reveal': 'Reveal answers' } },
            },
            pages: [
              {
                id: '1',
                name: 'settings',
                path: '/settings',
                components: [
                  { type: 'switch', props: { 'aria-label': '$t:forms.reveal' } },
                  { type: 'switch', props: { id: 'weekly-digest' } },
                  { type: 'label', for: 'weekly-digest', text: 'Weekly digest' },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
        await page.goto('/settings')
        await expect(page.getByRole('switch', { name: 'Reveal answers' })).toBeVisible()
        const digest = page.getByRole('switch', { name: 'Weekly digest' })
        await expect(digest).toBeVisible()
        await page.getByText('Weekly digest', { exact: true }).click()
        await expect(digest).toBeChecked()
      })
    }
  )
})
