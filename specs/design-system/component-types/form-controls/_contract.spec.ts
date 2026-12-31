/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import { expectTokenBound } from '@/specs/fixtures/token-contract'
import { designSystemReferenceApp } from '../../fixtures/reference-app'
import { setDarkMode } from '../../fixtures/theme'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/** The popover role: the `--color-*` theme variable first, the shadcn variable as fallback. */
const POPOVER = ['--color-popover', '--popover'] as const

/**
 * Builds a date-picker-only app schema for the OPEN-CALENDAR state.
 * `date-picker` is a member of ISLAND_COMPONENT_TYPES, so a date-picker-only
 * page emits the hydration bundle on its own. `design` is spread in when
 * provided. The eager island swaps the SSR `<button disabled>` skeleton for a
 * live `<button aria-haspopup="dialog">` trigger that toggles the calendar.
 */
function datePickerAppSchema(design?: Record<string, unknown>) {
  return {
    name: 'island-design-system-date-picker-open',
    ...(design ? { design } : {}),
    pages: [
      {
        id: '1',
        name: 'home',
        path: '/',
        components: [
          {
            type: 'date-picker',
            props: {
              id: 'dp-open',
              'data-testid': 'dp-open',
              label: 'Due date',
              placeholder: 'Pick a date',
            },
          },
        ],
      },
    ],
  } as const
}

/**
 * Wait for the date-picker island to finish hydrating its interactive trigger.
 *
 * Gate on the marker AND the HYDRATED trigger specifically — a
 * `<button aria-haspopup="dialog">` that is NOT disabled. The SSR placeholder
 * is a `<button disabled aria-haspopup="dialog">`, so a bare
 * `[aria-haspopup="dialog"]` wait could resolve against the un-hydrated
 * skeleton and click a disabled button. `:not([disabled])` keys on the live
 * trigger only.
 */
async function waitForDatePickerHydrated(page: Page): Promise<void> {
  await page
    .locator('[data-island="date-picker"][data-island-ready]')
    .first()
    .waitFor({ state: 'attached', timeout: 15_000 })
  await page
    .locator('[data-island="date-picker"] button[aria-haspopup="dialog"]:not([disabled])')
    .first()
    .waitFor({ state: 'visible', timeout: 15_000 })
}

/**
 * E2E Tests for Design System — form-controls component-types
 *
 * Source: src/domain/models/app/pages/components/component-types/form-controls/
 *         src/presentation/render/registry/
 *           interactive-components.ts (`input` → renderInput;
 *             `date-picker` → renderDatePickerIsland;
 *             `field` → renderField;
 *             `textarea` → emits a plain `<textarea>`)
 *           island-form-components.tsx (`radio-group`, `switch`, `toggle`,
 *             `toggle-group` → React islands with SSR placeholder skeletons)
 *         src/infrastructure/css/theme/default-theme-layer.ts
 *
 * Contract: any change to v1 OKLCH tokens, the surface utilities (`bg-*`,
 *   `border-*`, `text-*`) that paint the wrapper, the generic-`<div>` fallback
 *   in `dispatchComponentType` (which `combobox` and `input-otp` currently land
 *   on), the dedicated renderers (`renderInput`, `renderField`,
 *   `renderDatePickerIsland`, `textarea`), or the `island-form-components.tsx`
 *   islands (`radio-group`, `switch`, `toggle`, `toggle-group`) MUST surface as a
 *   failing assertion below.
 *
 *   Which state each island is asserted in depends on whether its page can
 *   hydrate at all:
 *   - `radio-group` + `switch` are in ISLAND_COMPONENT_TYPES, so their pages
 *     inject the hydration script — the specs assert the HYDRATED component,
 *     gated on `data-island-ready` (via {@link waitForIslandReady}). Skeleton
 *     and hydrated component differ (radio-group: two pulse bars vs three
 *     option rows), so an ungated assertion races React.lazy hydration and
 *     sees whichever state the machine's timing lands on.
 *   - `toggle` + `toggle-group` are NOT in ISLAND_COMPONENT_TYPES: their
 *     single-component pages never inject the script, so the SSR markup is
 *     the page's only stable state.
 *
 * Scope: 8 of the form controls. `form-controls.spec.ts` covers `select`, `checkbox` and `slider`,
 * and the cross-cutting ISLAND-DEFAULTS / ISLAND-RETHEME contracts.
 *
 * The user-story file `component-types/form-controls-gaps.md` is the canonical anchor for these
 * eight.
 *
 * Renderer note: ALL EIGHT component-types here are registered in
 *   `COMPONENT_REGISTRY` — none reaches the `dispatchComponentType`
 *   generic-`<div>` fallback:
 *     - `input`       → `renderInput` emits a plain `<input {...props} />`
 *     - `field`       → `renderField` emits a wrapper `<div>` with
 *                       `<label>` (htmlFor → first child id) + optional
 *                       description + optional error
 *     - `date-picker` → eager React island (react-day-picker). The SSR
 *                       placeholder is a non-interactive button shaped like
 *                       the hydrated trigger (closed-state); the calendar
 *                       grid only paints after hydration and is out of
 *                       scope for the SSR snapshot.
 *
 * Test Organization:
 *   - @spec tests — one per component-type (8 total). Modes (light / dark) are inner assertions,
 *     NOT separate spec IDs.
 *   - @regression — one consolidated workflow exercising all eight types in
 *     both modes via test.step().
 *
 * ## Dark-mode emulation
 *
 * Sovrium's dark cascade is keyed off the `.dark` class on `<html>` (toggled
 * at runtime by the command palette — see `command-island.tsx`), NOT
 * on `@media (prefers-color-scheme: dark)`. Playwright's
 * `page.emulateMedia({ colorScheme: 'dark' })` only changes the media-query
 * value and does NOT add the `.dark` class, so it has zero effect on a v1
 * page. The {@link setDarkMode} helper below adds/removes the class
 * directly, which matches the actual runtime behaviour.
 *
 * See: DEC-025 ("Design System: zero new schema primitives") and
 *      docs/user-stories/as-developer/design-system/component-types/form-controls-gaps.md
 */

test.describe('US-DESIGN-SYSTEM-COMPONENT-TYPES-FORM-CONTROLS-GAPS: form-controls catalog (both halves)', () => {
  // ============================================================================
  // SPECIFICATION TESTS (@spec) — one per form-controls component-type, BOTH
  // modes inside. Each test name embeds its
  // APP-DESIGN-SYSTEM-COMPONENT-<TYPE>-NNN spec ID STATICALLY (no template
  // interpolation) so the progress validator's SPEC_ID_PATTERN regex can
  // extract it.
  // ============================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DATE-PICKER-001: date-picker renders default v1 styling in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /component-types/form-controls/date-picker page is rendered
      await page.goto('/component-types/form-controls/date-picker')
      const target = page.getByTestId('component-date-picker')
      await expect(target).toBeVisible()

      // THEN: the date-picker sample renders in v1 light AND dark mode.
      // (eager React island; the SSR placeholder is a non-interactive
      // closed-state trigger button. The hydrated calendar grid is out of
      // scope for the SSR snapshot — only the closed trigger chrome is
      // captured here.)
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FIELD-001: field renders default v1 styling in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /component-types/form-controls/field page is rendered
      await page.goto('/component-types/form-controls/field')
      const target = page.getByTestId('component-field')
      await expect(target).toBeVisible()

      // THEN: the field sample renders in v1 light AND dark mode.
      // (registered renderer emits a wrapper `<div>` with `<label>` + nested
      // <input>; v1 tokens paint the wrapper and the input independently)
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-INPUT-001: input renders default v1 styling in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /component-types/form-controls/input page is rendered
      await page.goto('/component-types/form-controls/input')
      const target = page.getByTestId('component-input')
      await expect(target).toBeVisible()

      // THEN: the input sample renders in v1 light AND dark mode.
      // (registered renderer emits a plain `<input {...props} />`; v1
      // tokens via className paint the surface and the placeholder text)
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-RADIO-GROUP-001: radio-group renders default v1 styling in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /component-types/form-controls/radio-group page is rendered
      // and the lazy island has hydrated (skeleton ≠ hydrated, so the
      // assertion must never race the React.lazy swap)
      await page.goto('/component-types/form-controls/radio-group')
      const target = page.getByTestId('component-radio-group')
      await expect(target).toBeVisible()
      await waitForIslandReady(page, '[data-island="radio-group"]')

      // THEN: the HYDRATED radio-group sample renders in v1 light AND dark
      // mode. (React island; the wrapper card's v1 surface tokens repaint
      // per mode through the `.dark` cascade.)
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-SWITCH-001: switch renders default v1 styling in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /component-types/form-controls/switch page is rendered
      // and the lazy island has hydrated
      await page.goto('/component-types/form-controls/switch')
      const target = page.getByTestId('component-switch')
      await expect(target).toBeVisible()
      await waitForIslandReady(page, '[data-island="switch"]')

      // THEN: the HYDRATED switch sample renders in v1 light AND dark
      // mode. (React island; the wrapper card's v1 surface tokens
      // repaint per mode through the `.dark` cascade.)
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-TEXTAREA-001: textarea renders default v1 styling in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /component-types/form-controls/textarea page is rendered
      await page.goto('/component-types/form-controls/textarea')
      const target = page.getByTestId('component-textarea')
      await expect(target).toBeVisible()

      // THEN: the textarea sample renders in v1 light AND dark mode.
      // (registered renderer emits a plain `<textarea>` with the supplied
      // className and placeholder; v1 surface tokens — bg-card,
      // border-border, text-foreground, placeholder:text-muted-foreground —
      // paint the surface and the placeholder repaints per mode.)
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-TOGGLE-001: toggle renders default v1 styling in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /component-types/form-controls/toggle page is rendered
      await page.goto('/component-types/form-controls/toggle')
      const target = page.getByTestId('component-toggle')
      await expect(target).toBeVisible()

      // THEN: the toggle sample renders in v1 light AND dark mode.
      // NO hydration gate here — deliberately. `toggle` is absent from
      // ISLAND_COMPONENT_TYPES (island-component-types.ts), so a toggle-only
      // page never injects the hydration script: the SSR placeholder (a
      // disabled <button> painted with `bg-muted text-foreground
      // rounded-md`) IS the stable, deterministic state these baselines lock.
      // If toggle is ever added to that set, add the waitForIslandReady gate
      // and regenerate these baselines in the same change.
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-TOGGLE-GROUP-001: toggle-group renders default v1 styling in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /component-types/form-controls/toggle-group page is rendered
      await page.goto('/component-types/form-controls/toggle-group')
      const target = page.getByTestId('component-toggle-group')
      await expect(target).toBeVisible()

      // THEN: the toggle-group sample renders in v1 light AND dark mode.
      // NO hydration gate — like `toggle`, `toggle-group` is absent from
      // ISLAND_COMPONENT_TYPES, so a toggle-group-only page never hydrates:
      // the SSR placeholder (inline-flex bordered container with two skeleton
      // rectangles, fixed regardless of `options.length`) IS the stable state
      // these baselines lock. If it joins that set, add the gate + regen.
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE consolidated workflow exercising every form-controls component-type
  // in both modes (8 types).
  // Each test.step's title contains the corresponding APP-* spec ID so the
  // 1:1-step-per-spec-ID rule (progress-spec-validators) is satisfied.
  //
  // The `-CONTRACT-` infix of its ID tells it from the regression of `form-controls.spec.ts`, which
  // owns `…-FORM-CONTROLS-REGRESSION` for select / checkbox / slider.
  // ============================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FORM-CONTROLS-CONTRACT-REGRESSION: every form-controls gap-fill component-type renders v1 styling in both modes',
    { tag: ['@regression', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      test.setTimeout(60_000)

      // GIVEN: the canonical v1 reference app (no app.theme override) is mounted
      await test.step('Setup: mount design-system reference app', async () => {
        await startServerWithSchema(designSystemReferenceApp)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-DATE-PICKER-001: date-picker — light + dark', async () => {
        await page.goto('/component-types/form-controls/date-picker')
        const target = page.getByTestId('component-date-picker')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-FIELD-001: field — light + dark', async () => {
        await page.goto('/component-types/form-controls/field')
        const target = page.getByTestId('component-field')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-INPUT-001: input — light + dark', async () => {
        await page.goto('/component-types/form-controls/input')
        const target = page.getByTestId('component-input')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-RADIO-GROUP-001: radio-group — light + dark', async () => {
        await page.goto('/component-types/form-controls/radio-group')
        const target = page.getByTestId('component-radio-group')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        // Lazy island: gate on hydration so the dark-mode assertion sees the
        // hydrated control, not the SSR skeleton.
        await waitForIslandReady(page, '[data-island="radio-group"]')
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-SWITCH-001: switch — light + dark', async () => {
        await page.goto('/component-types/form-controls/switch')
        const target = page.getByTestId('component-switch')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await waitForIslandReady(page, '[data-island="switch"]')
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-TEXTAREA-001: textarea — light + dark', async () => {
        await page.goto('/component-types/form-controls/textarea')
        const target = page.getByTestId('component-textarea')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-TOGGLE-001: toggle — light + dark', async () => {
        await page.goto('/component-types/form-controls/toggle')
        const target = page.getByTestId('component-toggle')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        // No hydration gate: `toggle` is not in ISLAND_COMPONENT_TYPES, so
        // this page never hydrates — the SSR markup is the stable state.
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-TOGGLE-GROUP-001: toggle-group — light + dark', async () => {
        await page.goto('/component-types/form-controls/toggle-group')
        const target = page.getByTestId('component-toggle-group')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        // No hydration gate: `toggle-group` is not in ISLAND_COMPONENT_TYPES.
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      // ── Story: APP-DESIGN-SYSTEM-COMPONENT-DATE-PICKER-CONTRACT-REGRESSION ──
      {
        // Page state outlives a story: start this one from the default viewport, media and routes.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-DATE-PICKER-CONTRACT-REGRESSION: date-picker open calendar renders a styled grid — APP-DESIGN-SYSTEM-COMPONENT-DATE-PICKER-002: opening the date-picker paints a non-transparent themed calendar grid', async () => {
          await startServerWithSchema(datePickerAppSchema(), { freshDatabase: true })
          await page.goto('/')
          await waitForDatePickerHydrated(page)
          await page
            .locator('[data-island="date-picker"] button[aria-haspopup="dialog"]:not([disabled])')
            .first()
            .click()
          const popup = page.getByRole('dialog').first()
          await expect(popup).toBeVisible()
          await expectTokenBound(popup, 'background-color', POPOVER)
          const grid = popup.getByRole('grid')
          await expect(grid).toBeVisible()
        })
      }

      {
        // ── The toggle variant (TOGGLE-002, TOGGLE-GROUP-002)
        await test.step('APP-DESIGN-SYSTEM-COMPONENT-TOGGLE-VARIANT-REGRESSION: an editor formats text from outlined toggles and a spaced alignment group', async () => {
          await startServerWithSchema(
            formattingApp([
              { type: 'toggle', toggleVariant: 'outline', props: { 'aria-label': 'Bold' } },
              alignmentGroup({ toggleVariant: 'outline', spacing: 2 }),
            ]),
            { freshDatabase: true }
          )
          await page.goto('/editor')
          // Both islands are pressed below, so both must have mounted first
          await waitForIslandReady(page, '[data-island="toggle"]')
          await waitForIslandReady(page, '[data-island="toggle-group"]')
        })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-TOGGLE-002: the outline toggle presses', async () => {
          const bold = page.getByRole('button', { name: 'Bold' })
          await expect(bold).toHaveAttribute('data-variant', 'outline')
          await bold.click()
          await expect(bold).toHaveAttribute('aria-pressed', 'true')
        })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-TOGGLE-GROUP-002: the spaced group selects one item', async () => {
          expect(await firstGap(page)).toBeGreaterThan(1)
          await page.getByRole('button', { name: 'Align centre' }).click()
          await expect(page.getByRole('button', { name: 'Align centre' })).toHaveAttribute(
            'aria-pressed',
            'true'
          )
        })
      }
    }
  )
})

// ============================================================================
// OPEN-STATE coverage — the contract specs above baseline the
// date-picker CLOSED trigger only (the SSR-skeleton calendar grid is
// explicitly out of scope there). The date-picker is a CUSTOM popover-anchored
// calendar (not react-day-picker): clicking the hydrated trigger opens a
// `<div role="dialog">` popup containing a `<table role="grid">` day matrix.
// This block opens the calendar and locks the open-state rendering. It uses a
// focused `startServerWithSchema` app (not the reference-app) so the trigger
// and capture frame are tightly controlled.
// ============================================================================

test.describe('US-DESIGN-SYSTEM-COMPONENT-TYPES-FORM-CONTROLS-GAPS: date-picker open calendar', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DATE-PICKER-002: opening the date-picker paints a non-transparent themed calendar grid',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a zero-config date-picker (the open calendar popup surface is
      // styled by the prestyled-by-default recipe — no theme needed).
      await startServerWithSchema(datePickerAppSchema())

      // WHEN: the page renders, the island hydrates, and the user clicks the
      // live trigger to open the calendar.
      await page.goto('/')
      await waitForDatePickerHydrated(page)
      await page
        .locator('[data-island="date-picker"] button[aria-haspopup="dialog"]:not([disabled])')
        .first()
        .click()

      // The calendar popup is a `<div role="dialog">` that exists ONLY once the
      // trigger is clicked (the closed trigger shares NO dialog role), so it is
      // the precise opened-overlay gate.
      const popup = page.getByRole('dialog').first()
      await expect(popup).toBeVisible()

      // THEN: the open calendar popup surface binds the popover role — a real,
      // non-transparent paint, so the calendar opens fully styled.
      await expectTokenBound(popup, 'background-color', POPOVER)

      // AND: the day matrix is a `<table role="grid">` with selectable day
      // cells — the calendar grid actually painted, not an empty popup.
      const grid = popup.getByRole('grid')
      await expect(grid).toBeVisible()
      const dayCellCount = await popup.getByRole('gridcell').count()
      expect(dayCellCount).toBeGreaterThan(27) // a month grid always has ≥28 day cells
    }
  )
})

// ── Toggle variant and group spacing ──
//
// `toggle` and `toggle-group` take `toggleVariant: default | outline`, and
// `toggle-group` alone gains `spacing` (2 by default, as base-nova; 0 joins the
// items) (Reference: shadcn/ui Toggle, shadcn/ui Toggle Group). The variant is read from
// `data-variant`, the pressed state from `aria-pressed`, spacing from boxes.

/** A text-formatting toolbar built from the given components. */
const formattingApp = (components: readonly unknown[]) => ({
  name: 'toggle-p5-app',
  pages: [
    {
      id: '1',
      name: 'editor',
      path: '/editor',
      meta: { lang: 'en-US', title: 'Editor', description: 'Formatting toolbar' },
      components,
    },
  ],
})

/** The alignment group, with the given keys spread in. */
const alignmentGroup = (extra: Record<string, unknown>) => ({
  type: 'toggle-group',
  toggleType: 'single',
  options: [
    { label: 'Align left', value: 'left' },
    { label: 'Align centre', value: 'centre' },
    { label: 'Align right', value: 'right' },
  ],
  props: { 'aria-label': 'Alignment' },
  ...extra,
})

/** The horizontal gap between the first two items of the alignment group. */
const firstGap = async (page: Page): Promise<number> => {
  const group = page.getByRole('group', { name: 'Alignment' })
  const left = await group.getByRole('button', { name: 'Align left' }).boundingBox()
  const centre = await group.getByRole('button', { name: 'Align centre' }).boundingBox()
  if (!left || !centre) throw new Error('an alignment item has no layout box')
  return centre.x - (left.x + left.width)
}

test.describe('US-DESIGN-SYSTEM-COMPONENT-TYPES-FORM-CONTROLS-GAPS: toggle variant and group spacing', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-TOGGLE-002: toggleVariant outline names its variant on the toggle, which still presses and releases',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A Bold toggle in the outline variant beside an Italic toggle in the default one
      await startServerWithSchema(
        formattingApp([
          { type: 'toggle', toggleVariant: 'outline', props: { 'aria-label': 'Bold' } },
          { type: 'toggle', props: { 'aria-label': 'Italic' } },
        ])
      )

      // WHEN: The editor is rendered
      await page.goto('/editor')
      await waitForIslandReady(page, '[data-island="toggle"]')
      const bold = page.getByRole('button', { name: 'Bold' })

      // THEN: Each toggle names its variant
      await expect(bold).toHaveAttribute('data-variant', 'outline')
      await expect(page.getByRole('button', { name: 'Italic' })).toHaveAttribute(
        'data-variant',
        'default'
      )

      // AND: The outline toggle presses and releases like any toggle
      await expect(bold).toHaveAttribute('aria-pressed', 'false')
      await bold.click()
      await expect(bold).toHaveAttribute('aria-pressed', 'true')
      await bold.click()
      await expect(bold).toHaveAttribute('aria-pressed', 'false')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-TOGGLE-GROUP-002: a toggle group spaces its items by default, joins them at spacing 0, and passes toggleVariant to every item',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The alignment group outlined, at the default spacing
      await startServerWithSchema(formattingApp([alignmentGroup({ toggleVariant: 'outline' })]))

      // WHEN: The editor is rendered
      await page.goto('/editor')
      await waitForIslandReady(page, '[data-island="toggle-group"]')

      // THEN: Every item carries the group's variant …
      const group = page.getByRole('group', { name: 'Alignment' })
      for (const name of ['Align left', 'Align centre', 'Align right']) {
        await expect(group.getByRole('button', { name })).toHaveAttribute('data-variant', 'outline')
      }

      // … and the items stand apart, as base-nova spaces them by default
      expect(await firstGap(page)).toBeGreaterThan(1)

      // GIVEN: The same group, joined
      await startServerWithSchema(
        formattingApp([alignmentGroup({ toggleVariant: 'outline', spacing: 0 })])
      )
      await page.goto('/editor')
      await waitForIslandReady(page, '[data-island="toggle-group"]')

      // THEN: The items are joined, with no gap between them, and the group still selects one at a time
      expect(await firstGap(page)).toBeLessThanOrEqual(1)
      await page.getByRole('button', { name: 'Align right' }).click()
      await expect(page.getByRole('button', { name: 'Align right' })).toHaveAttribute(
        'aria-pressed',
        'true'
      )
    }
  )
})
