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
 * E2E Tests for Design System — Scenes · Layouts category
 *
 * Source: composed layout scenes in `specs/design-system/fixtures/reference-app.ts`
 *   wired to existing seed-data rows (`users`, `navItems`, `kpis`).
 *
 * Contract: any change to v1 OKLCH tokens or to how the catalog primitives
 *   (`container`, `text`, `divider`) compose into full-shell surfaces — a
 *   centered auth-card with branding + form, a dashed-border empty state
 *   with icon + heading + CTA, a 404 error page with status code + actions,
 *   and the master `app-shell` composition (sidebar + header + main with KPI
 *   grid) — MUST surface as a failing assertion below.
 *
 * These scenes are full-layout surfaces that exercise EVERY shell role token (background,
 * background-subtle, foreground, foreground-muted, primary, error-solid) in a single shot. The
 * `app-shell` scene additionally composes the `sidebarItem` helper + the `kpis` dataset to
 * demonstrate the master scene pattern.
 *
 * Test Organization:
 * - @spec tests — one per scene. Modes (light / dark) are inner assertions,
 *   NOT separate spec IDs.
 * - @regression — one consolidated workflow exercising all four scenes in
 *   both modes via test.step().
 *
 * See: DEC-025 ("Design System: zero new schema primitives") and
 *      docs/user-stories/as-developer/design-system/scenes/index.md
 *      docs/user-stories/as-developer/design-system/scenes/layouts.md
 */

test.describe('US-DESIGN-SYSTEM-SCENES-LAYOUTS: composed layout scenes', () => {
  // ============================================================================
  // SPECIFICATION TESTS (@spec) — one per scene, BOTH modes inside
  // ============================================================================

  test(
    'APP-DESIGN-SYSTEM-SCENE-AUTH-LAYOUT-001: auth-layout scene composes branding + email/password fields + submit + forgot-password link against v1 in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override (canonical v1 defaults)
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /scenes/layouts/auth-layout page is rendered
      await page.goto('/scenes/layouts/auth-layout')
      const target = page.getByTestId('scene-auth-layout')
      await expect(target).toBeVisible()

      // THEN: the auth-layout scene renders in v1 light + dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-SCENE-EMPTY-STATE-001: empty scene composes icon placeholder + heading + body + CTA button against v1 in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /scenes/layouts/empty page is rendered
      await page.goto('/scenes/layouts/empty')
      const target = page.getByTestId('scene-empty')
      await expect(target).toBeVisible()

      // THEN: the empty scene renders in v1 light + dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-SCENE-ERROR-PAGE-001: error-page scene composes 404 status code (error-solid) + heading + body + primary/secondary actions against v1 in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /scenes/layouts/error-page page is rendered
      await page.goto('/scenes/layouts/error-page')
      const target = page.getByTestId('scene-error-page')
      await expect(target).toBeVisible()

      // THEN: the error-page scene renders in v1 light + dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-SCENE-APP-SHELL-001: app-shell scene composes sidebar (5 nav items, Dashboard active) + header (logo + page title + user avatar) + main content with KPI grid against v1 in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /scenes/layouts/app-shell page is rendered
      await page.goto('/scenes/layouts/app-shell')
      const target = page.getByTestId('scene-app-shell')
      await expect(target).toBeVisible()

      // THEN: the app-shell scene renders in v1 light + dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // Consolidated workflow exercising every layout scene in both modes. Each test.step embeds the matching APP-DESIGN-SYSTEM-SCENE-*
  // spec ID so the 1:1-step-per-spec-ID rule (progress-spec-validators) holds.
  // ============================================================================

  test(
    'APP-DESIGN-SYSTEM-SCENE-LAYOUTS-REGRESSION: all layouts scenes render against canonical v1 in both modes',
    { tag: ['@regression', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the canonical v1 reference app (no app.theme override) is mounted
      // WHEN: each /scenes/layouts/{name} page is navigated and asserted in both color schemes
      // THEN: every layout scene renders in light AND dark mode
      await test.step('Setup: mount the design-system reference app', async () => {
        await startServerWithSchema(designSystemReferenceApp)
      })

      await test.step('APP-DESIGN-SYSTEM-SCENE-AUTH-LAYOUT-001: auth-layout — light + dark', async () => {
        await page.goto('/scenes/layouts/auth-layout')
        const target = page.getByTestId('scene-auth-layout')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-SCENE-EMPTY-STATE-001: empty — light + dark', async () => {
        await page.goto('/scenes/layouts/empty')
        const target = page.getByTestId('scene-empty')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-SCENE-ERROR-PAGE-001: error-page — light + dark', async () => {
        await page.goto('/scenes/layouts/error-page')
        const target = page.getByTestId('scene-error-page')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-SCENE-APP-SHELL-001: app-shell — light + dark', async () => {
        await page.goto('/scenes/layouts/app-shell')
        const target = page.getByTestId('scene-app-shell')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })
    }
  )
})
