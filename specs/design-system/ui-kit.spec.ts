/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { uiKitReferenceApp } from './fixtures/reference-app'
import { setDarkMode } from './fixtures/theme'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * Toggle the color scheme and wait for the catalog to reach a steady state:
 * every island hydrated, and the three specimens the catalog renders OPEN
 * (dialog / alert-dialog / drawer) mounted through their body portals. Islands
 * set `data-island-ready` after React `flushSync` (see specs/fixtures/island.ts),
 * so a half-hydrated select / toggle / overlay trigger would otherwise be
 * asserted mid-mount.
 *
 * The overlay count is asserted rather than merely awaited so that adding an
 * overlay specimen to the catalog fails loudly here.
 */
const setThemeAndSettle = async (page: Page, dark: boolean): Promise<void> => {
  await setDarkMode(page, dark)
  await expect(page.locator('[data-island]:not([data-island-ready])')).toHaveCount(0)
  await expect(page.locator('[role="dialog"]:visible, [role="alertdialog"]:visible')).toHaveCount(3)
}

/**
 * E2E Tests for Design System — UI Kit Catalog
 *
 * Source: src/presentation/islands/*-island.tsx (the prebuilt component
 *   library) + src/infrastructure/css/theme/default-theme-layer.ts
 *
 * Contract: every prebuilt cluster mounts on the single `/ui-kit` catalog page
 *   in both color schemes.
 *
 * Scope: 14 of 14 prebuilt-library clusters mounted on a single
 *   `/ui-kit` page (companion to `/foundations` from
 *   `foundations.spec.ts`). Foundations test tokens in isolation; this spec
 *   tests "the kit exists and looks right on one page". Per-family theming contracts live in
 *   `specs/design-system/component-types/{family}/*.spec.ts`.
 *
 * Test Organization:
 *   - @spec tests — one per cluster (14 total), asserting the cluster mounts.
 *   - @regression — one consolidated workflow exercising all 14 clusters in
 *     both color schemes via `test.step()`.
 *
 * Sub-container anchors (overlays / data clusters): heavy or floating
 * components are asserted individually through
 * `data-testid="ui-kit-{cluster}-{component}"` sub-containers. They DO NOT get
 * their own @spec test ID — they remain inside their parent cluster's
 * APP-DESIGN-SYSTEM-UI-KIT-NNN bucket.
 *
 * ## Dark-mode emulation
 *
 * Identical to `foundations.spec.ts` — Sovrium toggles dark mode via the
 * `.dark` class on `<html>`. Playwright's
 * `page.emulateMedia({ colorScheme: 'dark' })` does NOT add the class, so the
 * {@link setDarkMode} helper toggles it directly.
 *
 * See: DEC-025 ("Design System: zero new schema primitives") and
 *      docs/user-stories/as-developer/design-system/ui-kit.md
 */

test.describe('US-DESIGN-SYSTEM-UI-KIT: v1 prebuilt component library catalog', () => {
  // ============================================================================
  // SPECIFICATION TESTS (@spec) — one per UI Kit cluster, STRUCTURE ONLY.
  // Each test name embeds its APP-DESIGN-SYSTEM-UI-KIT-NNN spec ID
  // STATICALLY (no template interpolation) so the progress validator's
  // SPEC_ID_PATTERN regex can extract it.
  // ============================================================================

  test(
    'APP-DESIGN-SYSTEM-UI-KIT-001: buttons cluster renders v1 default styling',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the UI Kit reference app with NO `app.theme` override (canonical v1 defaults)
      await startServerWithSchema(uiKitReferenceApp)
      // WHEN: the /ui-kit page is rendered
      await page.goto('/ui-kit')
      // THEN: the buttons cluster is present in the DOM
      await expect(page.getByTestId('ui-kit-buttons')).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-UI-KIT-002: inputs cluster renders v1 default styling',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the UI Kit reference app with NO `app.theme` override
      await startServerWithSchema(uiKitReferenceApp)
      // WHEN: the /ui-kit page is rendered
      await page.goto('/ui-kit')
      // THEN: the inputs cluster is present in the DOM
      await expect(page.getByTestId('ui-kit-inputs')).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-UI-KIT-003: selects cluster renders v1 default styling',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the UI Kit reference app with NO `app.theme` override
      await startServerWithSchema(uiKitReferenceApp)
      // WHEN: the /ui-kit page is rendered
      await page.goto('/ui-kit')
      // THEN: the selects cluster is present in the DOM
      await expect(page.getByTestId('ui-kit-selects')).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-UI-KIT-004: toggles cluster renders v1 default styling',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the UI Kit reference app with NO `app.theme` override
      await startServerWithSchema(uiKitReferenceApp)
      // WHEN: the /ui-kit page is rendered
      await page.goto('/ui-kit')
      // THEN: the toggles cluster is present in the DOM
      await expect(page.getByTestId('ui-kit-toggles')).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-UI-KIT-005: numeric inputs cluster renders v1 default styling',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the UI Kit reference app with NO `app.theme` override
      await startServerWithSchema(uiKitReferenceApp)
      // WHEN: the /ui-kit page is rendered
      await page.goto('/ui-kit')
      // THEN: the numeric inputs cluster is present in the DOM
      await expect(page.getByTestId('ui-kit-numeric')).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-UI-KIT-006: date pickers cluster renders v1 default styling',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the UI Kit reference app with NO `app.theme` override
      await startServerWithSchema(uiKitReferenceApp)
      // WHEN: the /ui-kit page is rendered
      await page.goto('/ui-kit')
      // THEN: the date pickers cluster is present in the DOM
      await expect(page.getByTestId('ui-kit-date')).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-UI-KIT-007: overlays cluster renders v1 default styling',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the UI Kit reference app with NO `app.theme` override
      await startServerWithSchema(uiKitReferenceApp)
      // WHEN: the /ui-kit page is rendered
      await page.goto('/ui-kit')
      // THEN: the overlays cluster is present in the DOM
      await expect(page.getByTestId('ui-kit-overlays')).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-UI-KIT-008: disclosure cluster renders v1 default styling',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the UI Kit reference app with NO `app.theme` override
      await startServerWithSchema(uiKitReferenceApp)
      // WHEN: the /ui-kit page is rendered
      await page.goto('/ui-kit')
      // THEN: the disclosure cluster is present in the DOM
      await expect(page.getByTestId('ui-kit-disclosure')).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-UI-KIT-009: feedback cluster renders v1 default styling',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the UI Kit reference app with NO `app.theme` override
      await startServerWithSchema(uiKitReferenceApp)
      // WHEN: the /ui-kit page is rendered
      await page.goto('/ui-kit')
      // THEN: the feedback cluster is present in the DOM
      await expect(page.getByTestId('ui-kit-feedback')).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-UI-KIT-010: data displays cluster renders v1 default styling',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the UI Kit reference app with NO `app.theme` override
      await startServerWithSchema(uiKitReferenceApp)
      // WHEN: the /ui-kit page is rendered
      await page.goto('/ui-kit')
      // THEN: the data displays cluster is present in the DOM
      await expect(page.getByTestId('ui-kit-data')).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-UI-KIT-011: layout cluster renders v1 default styling',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the UI Kit reference app with NO `app.theme` override
      await startServerWithSchema(uiKitReferenceApp)
      // WHEN: the /ui-kit page is rendered
      await page.goto('/ui-kit')
      // THEN: the layout cluster is present in the DOM
      await expect(page.getByTestId('ui-kit-layout')).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-UI-KIT-012: forms cluster renders v1 default styling',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the UI Kit reference app with NO `app.theme` override
      await startServerWithSchema(uiKitReferenceApp)
      // WHEN: the /ui-kit page is rendered
      await page.goto('/ui-kit')
      // THEN: the forms cluster is present in the DOM
      await expect(page.getByTestId('ui-kit-forms')).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-UI-KIT-013: navigation cluster renders v1 default styling',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the UI Kit reference app with NO `app.theme` override
      await startServerWithSchema(uiKitReferenceApp)
      // WHEN: the /ui-kit page is rendered
      await page.goto('/ui-kit')
      // THEN: the navigation cluster is present in the DOM
      await expect(page.getByTestId('ui-kit-navigation')).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-UI-KIT-014: typography-in-chrome cluster renders v1 default styling',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the UI Kit reference app with NO `app.theme` override
      await startServerWithSchema(uiKitReferenceApp)
      // WHEN: the /ui-kit page is rendered
      await page.goto('/ui-kit')
      // THEN: the typography-in-chrome cluster is present in the DOM
      await expect(page.getByTestId('ui-kit-typography-in-chrome')).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-UI-KIT-015: ui kit page renders end-to-end without cross-cluster interference',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the UI Kit reference app with NO `app.theme` override
      await startServerWithSchema(uiKitReferenceApp)
      // WHEN: the /ui-kit page is rendered
      await page.goto('/ui-kit')
      // THEN: the page root AND every cluster co-exist on a single document
      //       (no cross-cluster layout collisions, no missing clusters).
      await expect(page.getByTestId('ui-kit-page')).toBeVisible()
      for (const cluster of [
        'ui-kit-buttons',
        'ui-kit-inputs',
        'ui-kit-selects',
        'ui-kit-toggles',
        'ui-kit-numeric',
        'ui-kit-date',
        'ui-kit-overlays',
        'ui-kit-disclosure',
        'ui-kit-feedback',
        'ui-kit-data',
        'ui-kit-layout',
        'ui-kit-forms',
        'ui-kit-navigation',
        'ui-kit-typography-in-chrome',
      ] as const) {
        await expect(page.getByTestId(cluster)).toBeVisible()
      }
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE consolidated workflow exercising every cluster in both modes.
  // Each test.step's title contains the corresponding APP-* spec ID so the
  // 1:1-step-per-spec-ID rule (progress-spec-validators) is satisfied.
  //
  // Overlays (007) and data (010) clusters fan out to per-component sub-
  // container assertions inside a single test.step, so a missing floating or
  // heavy component surfaces on its own rather than inside its parent.
  // ============================================================================

  test(
    'APP-DESIGN-SYSTEM-UI-KIT-REGRESSION: UI Kit catalog renders every cluster in both modes',
    { tag: ['@regression', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the canonical v1 reference app (no app.theme override) is mounted
      // WHEN: the /ui-kit page is navigated and each cluster is asserted in both color schemes
      // THEN: every cluster mounts in light AND dark mode
      await test.step('Setup: mount /ui-kit against the canonical v1 reference app', async () => {
        await startServerWithSchema(uiKitReferenceApp)
        await page.goto('/ui-kit')
        await expect(page.getByTestId('ui-kit-page')).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-UI-KIT-001: buttons — light + dark', async () => {
        const target = page.getByTestId('ui-kit-buttons')
        await setThemeAndSettle(page, false)
        await expect(target).toBeVisible()
        await setThemeAndSettle(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-UI-KIT-002: inputs — light + dark', async () => {
        const target = page.getByTestId('ui-kit-inputs')
        await setThemeAndSettle(page, false)
        await expect(target).toBeVisible()
        await setThemeAndSettle(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-UI-KIT-003: selects — light + dark', async () => {
        const target = page.getByTestId('ui-kit-selects')
        await setThemeAndSettle(page, false)
        await expect(target).toBeVisible()
        await setThemeAndSettle(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-UI-KIT-004: toggles — light + dark', async () => {
        const target = page.getByTestId('ui-kit-toggles')
        await setThemeAndSettle(page, false)
        await expect(target).toBeVisible()
        await setThemeAndSettle(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-UI-KIT-005: numeric — light + dark', async () => {
        const target = page.getByTestId('ui-kit-numeric')
        await setThemeAndSettle(page, false)
        await expect(target).toBeVisible()
        await setThemeAndSettle(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-UI-KIT-006: date — light + dark', async () => {
        const target = page.getByTestId('ui-kit-date')
        await setThemeAndSettle(page, false)
        await expect(target).toBeVisible()
        await setThemeAndSettle(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-UI-KIT-007: overlays — light + dark (each floating sub-component)', async () => {
        // Each overlay sub-component is asserted on its own so a missing
        // floating specimen surfaces independently of its parent cluster.
        const overlaySubs = [
          'dialog',
          'alert-dialog',
          'drawer',
          'popover',
          'tooltip',
          'menu',
        ] as const
        await setThemeAndSettle(page, false)
        await expect(page.getByTestId('ui-kit-overlays')).toBeVisible()
        for (const sub of overlaySubs) {
          await expect(page.getByTestId(`ui-kit-overlays-${sub}`)).toBeAttached()
        }
        await setThemeAndSettle(page, true)
        for (const sub of overlaySubs) {
          await expect(page.getByTestId(`ui-kit-overlays-${sub}`)).toBeAttached()
        }
      })

      await test.step('APP-DESIGN-SYSTEM-UI-KIT-008: disclosure — light + dark', async () => {
        const target = page.getByTestId('ui-kit-disclosure')
        await setThemeAndSettle(page, false)
        await expect(target).toBeVisible()
        await setThemeAndSettle(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-UI-KIT-009: feedback — light + dark', async () => {
        const target = page.getByTestId('ui-kit-feedback')
        await setThemeAndSettle(page, false)
        await expect(target).toBeVisible()
        await setThemeAndSettle(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-UI-KIT-010: data — light + dark (each data sub-component)', async () => {
        const dataSubs = ['table', 'kanban', 'chart'] as const
        await setThemeAndSettle(page, false)
        await expect(page.getByTestId('ui-kit-data')).toBeVisible()
        for (const sub of dataSubs) {
          await expect(page.getByTestId(`ui-kit-data-${sub}`)).toBeAttached()
        }
        await setThemeAndSettle(page, true)
        for (const sub of dataSubs) {
          await expect(page.getByTestId(`ui-kit-data-${sub}`)).toBeAttached()
        }
      })

      await test.step('APP-DESIGN-SYSTEM-UI-KIT-011: layout — light + dark', async () => {
        const target = page.getByTestId('ui-kit-layout')
        await setThemeAndSettle(page, false)
        await expect(target).toBeVisible()
        await setThemeAndSettle(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-UI-KIT-012: forms — light + dark', async () => {
        const target = page.getByTestId('ui-kit-forms')
        await setThemeAndSettle(page, false)
        await expect(target).toBeVisible()
        await setThemeAndSettle(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-UI-KIT-013: navigation — light + dark', async () => {
        const target = page.getByTestId('ui-kit-navigation')
        await setThemeAndSettle(page, false)
        await expect(target).toBeVisible()
        await setThemeAndSettle(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-UI-KIT-014: typography-in-chrome — light + dark', async () => {
        const target = page.getByTestId('ui-kit-typography-in-chrome')
        await setThemeAndSettle(page, false)
        await expect(target).toBeVisible()
        await setThemeAndSettle(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-UI-KIT-015: full page — light + dark', async () => {
        // The page root in both schemes: all 14 clusters compose together on
        // one scrollable document. The per-cluster steps above assert each
        // cluster individually; this one asserts the document they share.
        await setThemeAndSettle(page, false)
        await expect(page.getByTestId('ui-kit-page')).toBeVisible()
        await setThemeAndSettle(page, true)
        await expect(page.getByTestId('ui-kit-page')).toBeVisible()
      })
    }
  )
})
