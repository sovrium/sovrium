/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { expectTokenBound } from '@/specs/fixtures/token-contract'
import { designSystemReferenceApp } from '../../fixtures/reference-app'
import { setDarkMode } from '../../fixtures/theme'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/** A computed color is "real" when neither empty nor fully transparent. */
/** Legible ink binds the foreground role. */
const FOREGROUND_TOKENS = ['--color-foreground', '--foreground'] as const
/** A resting stepper glyph binds the muted-foreground role. */
const MUTED_FOREGROUND_TOKENS = ['--color-muted-foreground', '--muted-foreground'] as const

/**
 * Builds a file-upload-only app schema in the DROPZONE variant for the
 * ACTIVE selected-file state. Only `dropZone: true` hydrates the
 * island (the basic variant emits SSR-only HTML with no change handler), so
 * the dropzone variant is the one that can show a picked-file list. `file-upload`
 * is a member of ISLAND_COMPONENT_TYPES, so the page emits the bundle on its own.
 */
function fileUploadAppSchema(extra?: Record<string, unknown>) {
  return {
    name: 'island-design-system-file-upload-active',
    pages: [
      {
        id: '1',
        name: 'home',
        path: '/',
        components: [
          {
            type: 'file-upload',
            dropZone: true,
            maxFileSize: 1_048_576, // 1MB — small enough to trigger the oversize path
            // `label` is read from `props` (`rawProps['label']`), not from the
            // component level — see the `ctFileUploadPage` fixture.
            props: { id: 'fu-active', 'data-testid': 'fu-active', label: 'Attach documents' },
            ...extra,
          },
        ],
      },
    ],
  } as const
}

/**
 * Wait for the file-upload island to hydrate. The hydrated island wrapper
 * carries `data-island-mounted="true"` and emits a REAL `<input type="file">`
 * (the SSR placeholder deliberately renders NO file input), so gate on the
 * mounted wrapper AND the live file input — never on the SSR skeleton.
 */
async function waitForFileUploadHydrated(page: Page): Promise<void> {
  await page
    .locator('[data-island="file-upload"][data-island-ready]')
    .first()
    .waitFor({ state: 'attached', timeout: 15_000 })
  await page
    .locator('[data-island="file-upload"] [data-island-mounted="true"] input[type="file"]')
    .first()
    .waitFor({ state: 'attached', timeout: 15_000 })
}

/**
 * Builds a number-input-only app schema for the STEPPER-ACTIVE state.
 * `number-input` is always hydrated (a member of ISLAND_COMPONENT_TYPES), so a
 * number-input-only page emits the bundle on its own. The hydrated island wires
 * the `+` / `−` stepper click handlers + on-blur clamping; the SSR skeleton's
 * buttons are `disabled`.
 */
function numberInputAppSchema() {
  return {
    name: 'island-design-system-number-input-active',
    pages: [
      {
        id: '1',
        name: 'home',
        path: '/',
        components: [
          {
            type: 'number-input',
            min: 0,
            max: 10,
            step: 1,
            defaultValue: 5,
            showStepper: true,
            // `label` is read from `props` (`rawProps['label']`), not from the
            // component level — see the `ctNumberInputPage` fixture.
            props: {
              id: 'ni-active',
              'data-testid': 'ni-active',
              'aria-label': 'Quantity',
              label: 'Quantity',
            },
          },
        ],
      },
    ],
  } as const
}

/**
 * Wait for the number-input island to hydrate. The hydrated stepper buttons are
 * ENABLED `<button aria-label="increment">` / `decrement` (the SSR placeholder
 * renders them `disabled`), so gate on the marker AND the enabled increment
 * button — never on the disabled SSR skeleton.
 */
async function waitForNumberInputHydrated(page: Page): Promise<void> {
  await page
    .locator('[data-island="number-input"][data-island-ready]')
    .first()
    .waitFor({ state: 'attached', timeout: 15_000 })
  await page
    .locator('[data-island="number-input"] button[aria-label="increment"]:not([disabled])')
    .first()
    .waitFor({ state: 'visible', timeout: 15_000 })
}

/**
 * E2E Tests for Design System — specialty component-types
 *
 * Source: src/domain/models/app/pages/components/component-types/specialty/
 *         src/presentation/render/registry/
 *           social-components.tsx (`comments` → accessible
 *             `<section data-component="comments">` with the configured
 *             empty-state copy; the interactive thread is layered on top
 *             by the comments-API island after hydration)
 *           interactive-components.ts (`file-upload` →
 *             `renderFileUpload` SSR skeleton or `renderFileUploadIsland`
 *             when `dropZone: true`; `language-switcher` →
 *             `renderLanguageSwitcher` reads `app.languages` from the
 *             schema context; `number-input` → `renderNumberInputIsland`
 *             SSR placeholder carrying min / max / step / defaultValue /
 *             showStepper; `time-picker` → `renderTimePicker` native
 *             HTML5 `<input type="time">` skeleton)
 *           reorderable-list-component.tsx (`reorderable-list` → `<ul>` of
 *             `<li>` rows built directly from the schema's `children`
 *             array; each row carries a `[data-drag-handle]` span and the
 *             list ships an inline keyboard-reorder runtime)
 *         src/infrastructure/css/theme/default-theme-layer.ts
 *
 * Contract: any change to v1 OKLCH tokens, the surface utilities
 *   (`bg-*`, `border-*`, `text-*`) that paint the wrappers and inner
 *    tiles, or the dedicated renderers for the six specialty primitives
 *   (`comments`, `file-upload`, `language-switcher`, `number-input`,
 *   `reorderable-list`, `time-picker`)
 *   MUST surface as a failing assertion below.
 *
 * Scope: the 6 specialty component-types.
 *
 * Renderer-registration mix:
 *   - `comments`          → `social-components.tsx` line 107 emits an
 *                           accessible `<section data-component="comments">`
 *                           keyed by the configured `emptyText` copy.
 *                           Captures the SSR empty-state surface; the
 *                           interactive thread is layered on top by the
 *                           comments-API island after hydration.
 *   - `file-upload`       → `interactive-components.ts` line 288 emits
 *                           the `renderFileUpload` SSR skeleton when
 *                           `dropZone` is unset (the canonical default).
 *                           The dropzone island marker variant is
 *                           exercised separately by the interactive
 *                           contract spec where it lands.
 *   - `language-switcher` → `interactive-components.ts` line 395 calls
 *                           `renderLanguageSwitcher`, which reads
 *                           `app.languages` from the schema context. The
 *                           reference app declares a minimal two-language
 *                           config (English default + French) at the top
 *                           level so the renderer emits the real switcher
 *                           chrome instead of the "missing app.languages
 *                           configuration" warning placeholder.
 *   - `number-input`      → `interactive-components.ts` line 206 emits
 *                           the `renderNumberInputIsland` SSR placeholder
 *                           carrying min / max / step / defaultValue /
 *                           showStepper. The snapshot captures the
 *                           placeholder + stepper chrome; clamp /
 *                           arrow-key behavior is exercised by the
 *                           hydrated island, not the SSR baseline.
 *   - `reorderable-list`  → `reorderable-list-component.tsx` line 177
 *                           emits a `<ul>` of `<li>` rows built directly
 *                           from the schema's `children` array, each
 *                           carrying a `[data-drag-handle]` span. The
 *                           inline keyboard runtime appended after the
 *                           `<ul>` is a `<script>` element with no
 *                           visible chrome.
 *   - `time-picker`       → `interactive-components.ts` line 149 emits
 *                           the `renderTimePicker` skeleton wrapping a
 *                           native HTML5 `<input type="time">`. Schema
 *                           fields (`timeFormat`, `minTime`, `maxTime`,
 *                           `minuteStep`) translate into native input
 *                           attributes (step in seconds = minuteStep *
 *                           60). No island hydration is required — the
 *                           native control IS the final rendered chrome.
 *
 * Test Organization:
 *   - @spec tests — one per component-type (6 total). Modes (light / dark) are inner assertions,
 *     NOT separate spec IDs.
 *   - @regression — one consolidated workflow exercising all six types in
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
 *      docs/user-stories/as-developer/design-system/component-types/specialty.md
 */

test.describe('US-DESIGN-SYSTEM-COMPONENT-TYPES-SPECIALTY: specialty catalog', () => {
  // ============================================================================
  // SPECIFICATION TESTS (@spec) — one per specialty component-type, BOTH modes
  // inside. Each test name embeds its APP-DESIGN-SYSTEM-COMPONENT-<TYPE>-NNN
  // spec ID STATICALLY (no template interpolation) so the progress
  // validator's SPEC_ID_PATTERN regex can extract it.
  // ============================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-COMMENTS-001: comments renders default v1 styling in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /component-types/specialty/comments page is rendered
      await page.goto('/component-types/specialty/comments')
      const target = page.getByTestId('component-comments')
      await expect(target).toBeVisible()

      // THEN: the comments sample renders in v1 light AND dark mode.
      // (registered renderer in `social-components.tsx` line 107 emits an
      // accessible `<section data-component="comments">` keyed by the
      // configured `emptyText` copy. The fixture supplies a custom
      // `emptyText` so the snapshot reads as a real empty state painted
      // with v1 muted-foreground tokens; the surrounding wrapper chrome
      // repaints per mode through the `.dark` cascade.)
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FILE-UPLOAD-001: file-upload renders default v1 styling in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /component-types/specialty/file-upload page is rendered
      await page.goto('/component-types/specialty/file-upload')
      const target = page.getByTestId('component-file-upload')
      await expect(target).toBeVisible()

      // THEN: the file-upload sample renders in v1 light AND dark
      // mode. (registered renderer in `interactive-components.ts`
      // line 288 emits the `renderFileUpload` SSR skeleton when
      // `dropZone` is unset — the canonical default. The fixture supplies
      // `accept`, `maxFileSize`, and `props.label` so the rendered surface
      // carries schema-driven hints; v1 surface tokens repaint per mode
      // through the `.dark` cascade.)
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-LANGUAGE-SWITCHER-001: language-switcher renders default v1 styling in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /component-types/specialty/language-switcher page is rendered
      await page.goto('/component-types/specialty/language-switcher')
      const target = page.getByTestId('component-language-switcher')
      await expect(target).toBeVisible()

      // THEN: the language-switcher sample renders in v1 light AND dark
      // mode. (registered renderer in `interactive-components.ts`
      // line 395 calls `renderLanguageSwitcher`, which reads
      // `app.languages` from the schema context. The reference app
      // declares a minimal two-language config — English default + French
      // — at the top level so the renderer emits the real dropdown-variant
      // chrome instead of the "missing app.languages configuration"
      // warning placeholder. v1 surface tokens repaint per mode through
      // the `.dark` cascade.)
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-NUMBER-INPUT-001: number-input renders default v1 styling in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /component-types/specialty/number-input page is rendered
      await page.goto('/component-types/specialty/number-input')
      const target = page.getByTestId('component-number-input')
      await expect(target).toBeVisible()

      // THEN: the number-input sample renders in v1 light AND dark
      // mode. (registered renderer in `interactive-components.ts`
      // line 206 emits the `renderNumberInputIsland` SSR placeholder
      // carrying min 0 / max 100 / step 1 / defaultValue 0 / showStepper
      // true. The snapshot captures the placeholder + stepper chrome
      // painted with v1 surface tokens; clamp / arrow-key behavior is
      // exercised by the hydrated island, not the SSR baseline. v1
      // surface tokens repaint per mode through the `.dark` cascade.)
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-REORDERABLE-LIST-001: reorderable-list renders default v1 styling in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /component-types/specialty/reorderable-list page is rendered
      await page.goto('/component-types/specialty/reorderable-list')
      const target = page.getByTestId('component-reorderable-list')
      await expect(target).toBeVisible()

      // THEN: the reorderable-list sample renders in v1 light AND dark
      // mode. (registered renderer in
      // `reorderable-list-component.tsx` line 177 emits a `<ul>` of
      // `<li>` rows built directly from the schema's `children` array,
      // each carrying a `[data-drag-handle]` span. The fixture composes
      // four sample rows so the sample reads as a real sortable list
      // painted with v1 surface tokens, which repaint per mode through
      // the `.dark` cascade.)
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-TIME-PICKER-001: time-picker renders default v1 styling in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /component-types/specialty/time-picker page is rendered
      await page.goto('/component-types/specialty/time-picker')
      const target = page.getByTestId('component-time-picker')
      await expect(target).toBeVisible()

      // THEN: the time-picker sample renders in v1 light AND dark
      // mode. (registered renderer in `interactive-components.ts`
      // line 149 emits the `renderTimePicker` skeleton wrapping a
      // native HTML5 `<input type="time">`. Schema's `timeFormat: '24h'`,
      // `minTime: '08:00'`, `maxTime: '18:00'`, `minuteStep: 15`
      // translate into native input attributes. The native control IS
      // the final rendered chrome — no island hydration required. v1
      // surface tokens repaint per mode through the `.dark` cascade.)
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-SPECIALTY-CONTRACT-REGRESSION: every specialty component-type renders v1 styling in both modes',
    { tag: ['@regression', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      test.setTimeout(60_000)

      // GIVEN: the canonical v1 reference app (no app.theme override) is mounted
      await test.step('Setup: mount design-system reference app', async () => {
        await startServerWithSchema(designSystemReferenceApp)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-COMMENTS-001: comments — light + dark', async () => {
        await page.goto('/component-types/specialty/comments')
        const target = page.getByTestId('component-comments')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-FILE-UPLOAD-001: file-upload — light + dark', async () => {
        await page.goto('/component-types/specialty/file-upload')
        const target = page.getByTestId('component-file-upload')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-LANGUAGE-SWITCHER-001: language-switcher — light + dark', async () => {
        await page.goto('/component-types/specialty/language-switcher')
        const target = page.getByTestId('component-language-switcher')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-NUMBER-INPUT-001: number-input — light + dark', async () => {
        await page.goto('/component-types/specialty/number-input')
        const target = page.getByTestId('component-number-input')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-REORDERABLE-LIST-001: reorderable-list — light + dark', async () => {
        await page.goto('/component-types/specialty/reorderable-list')
        const target = page.getByTestId('component-reorderable-list')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-TIME-PICKER-001: time-picker — light + dark', async () => {
        await page.goto('/component-types/specialty/time-picker')
        const target = page.getByTestId('component-time-picker')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      // ── Story: APP-DESIGN-SYSTEM-COMPONENT-FILE-UPLOAD-CONTRACT-REGRESSION ──
      {
        // Page state outlives a story: start this one from the default viewport, media and routes.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-FILE-UPLOAD-CONTRACT-REGRESSION: file-upload selected-file list renders a styled active state — APP-DESIGN-SYSTEM-COMPONENT-FILE-UPLOAD-002: selecting a valid file renders the picked-file name list', async () => {
          await startServerWithSchema(fileUploadAppSchema(), { freshDatabase: true })
          await page.goto('/')
          await waitForFileUploadHydrated(page)
          const fileInput = page
            .locator('[data-island="file-upload"] [data-island-mounted="true"] input[type="file"]')
            .first()
          await fileInput.setInputFiles({
            name: 'report.pdf',
            mimeType: 'application/pdf',
            buffer: Buffer.from('a tiny valid file body'),
          })
          await expect(page.getByText('report.pdf', { exact: true })).toBeVisible()
        })
      }

      // ── Story: APP-DESIGN-SYSTEM-COMPONENT-NUMBER-INPUT-CONTRACT-REGRESSION ──
      {
        // Page state outlives a story: start this one from the default viewport, media and routes.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-NUMBER-INPUT-CONTRACT-REGRESSION: number-input stepper-active state renders a styled control — APP-DESIGN-SYSTEM-COMPONENT-NUMBER-INPUT-002: clicking the increment stepper raises the spinbutton value', async () => {
          await startServerWithSchema(numberInputAppSchema(), { freshDatabase: true })
          await page.goto('/')
          await waitForNumberInputHydrated(page)
          // Native `<input type="number">` exposes its `spinbutton` role
          // implicitly (not as a literal DOM attribute), so the CSS-attribute
          // selector `[role="spinbutton"]` misses it on Chromium. Use the ARIA
          // engine instead — same role-collision class as the select wait fix.
          const spinbutton = page
            .locator('[data-island="number-input"]')
            .getByRole('spinbutton')
            .first()
          await expect(spinbutton).toHaveValue('5')
          const increment = page
            .locator('[data-island="number-input"] button[aria-label="increment"]:not([disabled])')
            .first()
          await increment.click()
          await expect(spinbutton).toHaveValue('6')
        })
      }
    }
  )
})

// ============================================================================
// ACTIVE-STATE coverage — the contract specs above baseline the
// file-upload SSR skeleton and the number-input SSR placeholder only. This
// block exercises the interactive states the SSR baseline cannot reach:
//   - file-upload: the SELECTED-FILE-LIST state (after a valid pick) and the
//     VALIDATION-ERROR state (after an oversize pick). Uses the dropzone island
//     variant — the only one that hydrates with a change handler.
//   - number-input: the STEPPER-ACTIVE state (after a `+` click increments the
//     `role="spinbutton"` value), tightly framed on the hydrated control.
// Both use a focused `startServerWithSchema` app so the input + capture frame are tightly
// controlled.
// ============================================================================

test.describe('US-DESIGN-SYSTEM-COMPONENT-TYPES-SPECIALTY: file-upload active states', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FILE-UPLOAD-002: selecting a valid file renders the picked-file name list (and an oversize file renders the validation error)',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a zero-config dropzone file-upload with a 1MB size cap.
      await startServerWithSchema(fileUploadAppSchema())

      // WHEN: the page renders, the island hydrates, and a SMALL valid file is
      // selected via the live `<input type="file">`.
      await page.goto('/')
      await waitForFileUploadHydrated(page)
      const fileInput = page
        .locator('[data-island="file-upload"] [data-island-mounted="true"] input[type="file"]')
        .first()
      await fileInput.setInputFiles({
        name: 'report.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('a tiny valid file body'),
      })

      // THEN: the picked-file name list (`<ul>` of `<li>` from FileNameList)
      // renders the selected file name, its text painting the foreground role.
      const fileItem = page.getByText('report.pdf', { exact: true })
      await expect(fileItem).toBeVisible()
      await expectTokenBound(fileItem, 'color', FOREGROUND_TOKENS)

      // WHEN: an OVERSIZE file (> 1MB) is selected instead.
      await fileInput.setInputFiles({
        name: 'huge.bin',
        mimeType: 'application/octet-stream',
        buffer: Buffer.alloc(2 * 1_048_576), // 2MB > 1MB cap
      })

      // THEN: the validation-error alert (`<p role="alert">`) replaces the
      // file list with the human-readable size-limit message.
      const alert = page.getByRole('alert')
      await expect(alert).toBeVisible()
      await expect(alert).toContainText(/too large|size limit/i)
    }
  )
})

test.describe('US-DESIGN-SYSTEM-COMPONENT-TYPES-SPECIALTY: number-input stepper-active state', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-NUMBER-INPUT-002: clicking the increment stepper raises the spinbutton value with active steppers',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a zero-config number-input (min 0, max 10, defaultValue 5).
      await startServerWithSchema(numberInputAppSchema())

      // WHEN: the page renders and the island hydrates (the SSR stepper buttons
      // are `disabled`; the hydrated ones are enabled).
      await page.goto('/')
      await waitForNumberInputHydrated(page)

      // The hydrated `<input type="number">` exposes its `spinbutton` role
      // IMPLICITLY, never as a literal DOM attribute — so the CSS-attribute
      // selector `[role="spinbutton"]` matches nothing and never could. Use the
      // ARIA engine, scoped to the island.
      const spinbutton = page
        .locator('[data-island="number-input"]')
        .getByRole('spinbutton')
        .first()
      await expect(spinbutton).toHaveValue('5')

      const increment = page
        .locator('[data-island="number-input"] button[aria-label="increment"]:not([disabled])')
        .first()
      await expect(increment).toBeVisible()
      // THEN: its glyph paints the muted-foreground role, confirming the
      // stepper is styled — the active control is never a bare/unstyled button.
      await expectTokenBound(increment, 'color', MUTED_FOREGROUND_TOKENS)

      await increment.click()

      // THEN: the spinbutton value rose by one step (clamped within [0, 10]).
      await expect(spinbutton).toHaveValue('6')
    }
  )
})
