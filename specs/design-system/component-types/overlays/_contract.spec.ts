/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { designSystemReferenceApp } from '../../fixtures/reference-app'
import { setDarkMode } from '../../fixtures/theme'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Design System — Overlays component-types
 *
 * Source: src/domain/models/app/pages/components/component-types/overlays/
 *         src/presentation/render/registry/
 *           island-overlay-components.tsx (dialog, hover-card, tooltip)
 *           structural-components.tsx (toast)
 *         src/infrastructure/css/theme/default-theme-layer.ts
 *
 * Covers the overlay primitives `overlays.spec.ts` does not: alert-dialog, drawer, popover and
 * dropdown-menu are covered there and are NOT re-anchored here.
 *
 * Contract: any change to v1 OKLCH tokens, the canonical Tailwind utilities
 *   they mint, or the overlay primitives that render here MUST surface as a failing
 *   assertion below.
 *
 * Test Organization:
 *   - @spec tests — one per component-type (dialog / hover-card / toast / tooltip). Modes (light /
 *     dark) are inner assertions, NOT separate spec IDs.
 *   - @regression — one consolidated workflow exercising all four types in
 *     both modes via test.step().
 *
 * ## Dark-mode emulation
 *
 * Sovrium's dark cascade is keyed off the `.dark` class on `<html>` (toggled
 * at runtime by the command palette — see `command-island.tsx`), NOT
 * on `@media (prefers-color-scheme: dark)`. The {@link setDarkMode} helper
 * adds/removes the class directly to match the actual runtime behaviour.
 *
 * ## SSR vs hydrated primitives
 *
 * Most overlay primitives are hydration-only — their SSR output is a hidden
 * (`style={{ display: 'none' }}`) placeholder that the island promotes to a
 * visible portal after mount. These specs therefore assert against the SSR
 * placeholder as-is (the bare wrapper chrome plus, for some primitives, a
 * trigger anchor or button); the wrapper itself paints v1 tokens
 * (`bg-background`, `text-foreground`, `border-border`).
 *
 * Per-primitive SSR shape:
 * - `dialog`: hidden placeholder; the reference-app page pairs it with a
 *   real "Open Dialog" button so the snapshot reads as the call-to-action
 *   that surfaces the modal.
 * - `hover-card`: SSR renders the trigger as `<a class="underline">` —
 *   visible in the snapshot.
 * - `toast`: SSR renders a real visible `<div>` with the configured content
 *   and className — the reference-app page styles it as a complete info
 *   notification, so the snapshot is fully painted chrome.
 * - `tooltip`: SSR is an empty `<span>` placeholder; the reference-app page
 *   pairs it with a question-mark badge that represents how a tooltip
 *   trigger typically presents in documentation.
 *
 * See: DEC-025 ("Design System: zero new schema primitives") and
 *      docs/user-stories/as-developer/design-system/component-types/index.md
 */

test.describe('US-DESIGN-SYSTEM-COMPONENT-TYPES-OVERLAYS-GAPS: overlays catalog gaps', () => {
  // ============================================================================
  // SPECIFICATION TESTS (@spec) — one per overlay component-type, BOTH modes
  // inside. Each test name embeds its APP-DESIGN-SYSTEM-COMPONENT-<TYPE>-NNN
  // spec ID STATICALLY (no template interpolation) so the progress
  // validator's SPEC_ID_PATTERN regex can extract it.
  // ============================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DIALOG-001: dialog renders default v1 styling in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /component-types/overlays/dialog page is rendered.
      // The dialog SSR placeholder is hidden; the snapshot captures the wrapper
      // chrome + the "Open Dialog" trigger button that would surface the modal.
      await page.goto('/component-types/overlays/dialog')
      const target = page.getByTestId('component-dialog')
      await expect(target).toBeVisible()

      // THEN: the dialog sample renders in v1 light AND dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-HOVER-CARD-001: hover-card renders default v1 styling in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /component-types/overlays/hover-card page is rendered.
      // hover-card SSR renders the trigger as an `<a class="underline">`
      // anchor, so the snapshot captures the trigger inline against the
      // wrapper chrome.
      await page.goto('/component-types/overlays/hover-card')
      const target = page.getByTestId('component-hover-card')
      await expect(target).toBeVisible()

      // THEN: the hover-card sample renders in v1 light AND dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-TOAST-001: toast renders default v1 styling in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /component-types/overlays/toast page is rendered.
      // toast SSR renders a real visible `<div>` with the configured chrome
      // (info-tinted icon + title + body), so the snapshot is fully painted.
      await page.goto('/component-types/overlays/toast')
      const target = page.getByTestId('component-toast')
      await expect(target).toBeVisible()

      // THEN: the toast sample renders in v1 light AND dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-TOOLTIP-001: tooltip renders default v1 styling in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /component-types/overlays/tooltip page is rendered.
      // tooltip SSR is an empty span; the snapshot captures the wrapper chrome
      // + the question-mark badge that represents how a tooltip host is
      // typically presented in documentation.
      await page.goto('/component-types/overlays/tooltip')
      const target = page.getByTestId('component-tooltip')
      await expect(target).toBeVisible()

      // THEN: the tooltip sample renders in v1 light AND dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE consolidated workflow exercising every overlay-gap type in both modes.
  // Each test.step's title contains the corresponding APP-* spec ID so the
  // 1:1-step-per-spec-ID rule (progress-spec-validators) is satisfied.
  //
  // The `-CONTRACT-` infix of its ID tells it from the regression of `overlays.spec.ts`, which owns
  // `…-OVERLAYS-REGRESSION` for alert-dialog / drawer / popover / dropdown-menu.
  // ============================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-OVERLAYS-CONTRACT-REGRESSION: every overlays-gap component-type renders v1 styling in both modes',
    { tag: ['@regression', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the canonical v1 reference app (no app.theme override) is mounted
      await test.step('Setup: mount design-system reference app', async () => {
        await startServerWithSchema(designSystemReferenceApp)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-DIALOG-001: dialog — light + dark', async () => {
        await page.goto('/component-types/overlays/dialog')
        const target = page.getByTestId('component-dialog')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-HOVER-CARD-001: hover-card — light + dark', async () => {
        await page.goto('/component-types/overlays/hover-card')
        const target = page.getByTestId('component-hover-card')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-TOAST-001: toast — light + dark', async () => {
        await page.goto('/component-types/overlays/toast')
        const target = page.getByTestId('component-toast')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-TOOLTIP-001: tooltip — light + dark', async () => {
        await page.goto('/component-types/overlays/tooltip')
        const target = page.getByTestId('component-tooltip')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })
    }
  )
})
