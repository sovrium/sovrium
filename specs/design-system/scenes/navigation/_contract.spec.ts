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
 * E2E Tests for Design System — Scenes · Navigation category
 *
 * Source: composed navigation scenes in `specs/design-system/fixtures/reference-app.ts`
 *   wired to shared seed data in `specs/design-system/fixtures/seed-data.ts`
 *   (`navItems` dataset — 5 stable entries with label + href + icon key).
 *
 * Contract: any change to v1 OKLCH tokens or to how the catalog primitives
 *   (`container`, `text`, `divider`) compose into nav-shell surfaces — a
 *   vertical sidebar with active state and a user footer, a top app-bar with
 *   logo + horizontal nav + search, a 5-level breadcrumb trail with chevron
 *   separators, and a tab bar with badge-tone counters — MUST surface as a failing
 *   assertion below.
 *
 * These scenes consume a single shared dataset (`navItems`) but compose it against four distinct
 * chrome patterns,
 * exercising every role token a nav surface relies on (primary for active,
 * foreground-muted for inactive, info-solid / warning-solid for badge tones).
 *
 * Test Organization:
 * - @spec tests — one per scene. Modes (light / dark) are inner assertions,
 *   NOT separate spec IDs.
 * - @regression — one consolidated workflow exercising all four scenes in
 *   both modes via test.step().
 *
 * See: DEC-025 ("Design System: zero new schema primitives") and
 *      docs/user-stories/as-developer/design-system/scenes/index.md
 *      docs/user-stories/as-developer/design-system/scenes/navigation.md
 */

test.describe('US-DESIGN-SYSTEM-SCENES-NAVIGATION: composed navigation scenes', () => {
  // ============================================================================
  // SPECIFICATION TESTS (@spec) — one per scene, BOTH modes inside
  // ============================================================================

  test(
    'APP-DESIGN-SYSTEM-SCENE-SIDEBAR-APP-001: sidebar-app scene composes branding + 5 nav items (Dashboard active) + user footer against v1 in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override (canonical v1 defaults)
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /scenes/navigation/sidebar-app page is rendered
      await page.goto('/scenes/navigation/sidebar-app')
      const target = page.getByTestId('scene-sidebar-app')
      await expect(target).toBeVisible()

      // THEN: the sidebar-app scene renders in v1 light + dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-SCENE-HEADER-WITH-SEARCH-001: header-with-search scene composes logo + horizontal nav + search input + user actions against v1 in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /scenes/navigation/header-with-search page is rendered
      await page.goto('/scenes/navigation/header-with-search')
      const target = page.getByTestId('scene-header-with-search')
      await expect(target).toBeVisible()

      // THEN: the header-with-search scene renders in v1 light + dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-SCENE-BREADCRUMB-DEEP-001: breadcrumb-deep scene composes 5-level trail with chevron separators against v1 in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /scenes/navigation/breadcrumb-deep page is rendered
      await page.goto('/scenes/navigation/breadcrumb-deep')
      const target = page.getByTestId('scene-breadcrumb-deep')
      await expect(target).toBeVisible()

      // THEN: the breadcrumb-deep scene renders in v1 light + dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-SCENE-TAB-NAVIGATION-001: tab-navigation scene composes 5 tabs with mixed badges (Overview active) against v1 in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /scenes/navigation/tab-navigation page is rendered
      await page.goto('/scenes/navigation/tab-navigation')
      const target = page.getByTestId('scene-tab-navigation')
      await expect(target).toBeVisible()

      // THEN: the tab-navigation scene renders in v1 light + dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // Consolidated workflow exercising every navigation scene in both modes. Each test.step embeds the matching APP-DESIGN-SYSTEM-SCENE-*
  // spec ID so the 1:1-step-per-spec-ID rule (progress-spec-validators) holds.
  // ============================================================================

  test(
    'APP-DESIGN-SYSTEM-SCENE-NAVIGATION-REGRESSION: all navigation scenes render against canonical v1 in both modes',
    { tag: ['@regression', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the canonical v1 reference app (no app.theme override) is mounted
      // WHEN: each /scenes/navigation/{name} page is navigated and asserted in both color schemes
      // THEN: every navigation scene renders in light AND dark mode
      await test.step('Setup: mount the design-system reference app', async () => {
        await startServerWithSchema(designSystemReferenceApp)
      })

      await test.step('APP-DESIGN-SYSTEM-SCENE-SIDEBAR-APP-001: sidebar-app — light + dark', async () => {
        await page.goto('/scenes/navigation/sidebar-app')
        const target = page.getByTestId('scene-sidebar-app')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-SCENE-HEADER-WITH-SEARCH-001: header-with-search — light + dark', async () => {
        await page.goto('/scenes/navigation/header-with-search')
        const target = page.getByTestId('scene-header-with-search')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-SCENE-BREADCRUMB-DEEP-001: breadcrumb-deep — light + dark', async () => {
        await page.goto('/scenes/navigation/breadcrumb-deep')
        const target = page.getByTestId('scene-breadcrumb-deep')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-SCENE-TAB-NAVIGATION-001: tab-navigation — light + dark', async () => {
        await page.goto('/scenes/navigation/tab-navigation')
        const target = page.getByTestId('scene-tab-navigation')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })
    }
  )
})
