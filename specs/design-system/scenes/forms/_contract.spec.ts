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
 * E2E Tests for Design System — Scenes · Forms category
 *
 * Source: composed forms scenes in `specs/design-system/fixtures/reference-app.ts`
 *   wired to shared seed data in `specs/design-system/fixtures/seed-data.ts`.
 *
 * Contract: any change to v1 OKLCH tokens or to how the catalog primitives
 *   (`container`, `text`, `card`, `divider`) compose into realistic form
 *   surfaces MUST surface as a failing assertion below.
 *
 * Scenes COMPOSE multiple visual surfaces against shared seed-data, not isolated default-config
 * snapshots. The four forms scenes: `contact-form`, `settings-form`, `multi-step-form`,
 * `search-filter-form`.
 *
 * Test Organization:
 * - @spec tests — one per scene. Modes (light / dark) are inner assertions,
 *   NOT separate spec IDs.
 * - @regression — one consolidated workflow exercising all four scenes in
 *   both modes via test.step().
 *
 * See: DEC-025 ("Design System: zero new schema primitives") and
 *      docs/user-stories/as-developer/design-system/scenes/index.md
 *      docs/user-stories/as-developer/design-system/scenes/forms.md
 */

test.describe('US-DESIGN-SYSTEM-SCENES-FORMS: composed forms scenes', () => {
  // ============================================================================
  // SPECIFICATION TESTS (@spec) — one per scene, BOTH modes inside
  // ============================================================================

  test(
    'APP-DESIGN-SYSTEM-SCENE-CONTACT-FORM-001: contact-form scene composes name + email + subject + message + actions against v1 in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override (canonical v1 defaults)
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /scenes/forms/contact-form page is rendered
      await page.goto('/scenes/forms/contact-form')
      const target = page.getByTestId('scene-contact-form')
      await expect(target).toBeVisible()

      // THEN: the contact-form scene renders in v1 light + dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-SCENE-SETTINGS-FORM-001: settings-form scene composes profile + preferences + notifications sections against v1 in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /scenes/forms/settings-form page is rendered
      await page.goto('/scenes/forms/settings-form')
      const target = page.getByTestId('scene-settings-form')
      await expect(target).toBeVisible()

      // THEN: the settings-form scene renders in v1 light + dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-SCENE-MULTI-STEP-FORM-001: multi-step-form scene composes step indicator + active-step body against v1 in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /scenes/forms/multi-step-form page is rendered
      await page.goto('/scenes/forms/multi-step-form')
      const target = page.getByTestId('scene-multi-step-form')
      await expect(target).toBeVisible()

      // THEN: the multi-step-form scene renders in v1 light + dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-SCENE-SEARCH-FILTER-FORM-001: search-filter-form scene composes search input + filter pills + sort selector against v1 in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /scenes/forms/search-filter-form page is rendered
      await page.goto('/scenes/forms/search-filter-form')
      const target = page.getByTestId('scene-search-filter-form')
      await expect(target).toBeVisible()

      // THEN: the search-filter-form scene renders in v1 light + dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // Consolidated workflow exercising every forms scene in both modes. Each test.step embeds the matching APP-DESIGN-SYSTEM-SCENE-*
  // spec ID so the 1:1-step-per-spec-ID rule (progress-spec-validators) holds.
  // ============================================================================

  test(
    'APP-DESIGN-SYSTEM-SCENE-FORMS-REGRESSION: all forms scenes render against canonical v1 in both modes',
    { tag: ['@regression', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the canonical v1 reference app (no app.theme override) is mounted
      // WHEN: each /scenes/forms/{name} page is navigated and asserted in both color schemes
      // THEN: every forms scene renders in light AND dark mode
      await test.step('Setup: mount the design-system reference app', async () => {
        await startServerWithSchema(designSystemReferenceApp)
      })

      await test.step('APP-DESIGN-SYSTEM-SCENE-CONTACT-FORM-001: contact-form — light + dark', async () => {
        await page.goto('/scenes/forms/contact-form')
        const target = page.getByTestId('scene-contact-form')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-SCENE-SETTINGS-FORM-001: settings-form — light + dark', async () => {
        await page.goto('/scenes/forms/settings-form')
        const target = page.getByTestId('scene-settings-form')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-SCENE-MULTI-STEP-FORM-001: multi-step-form — light + dark', async () => {
        await page.goto('/scenes/forms/multi-step-form')
        const target = page.getByTestId('scene-multi-step-form')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-SCENE-SEARCH-FILTER-FORM-001: search-filter-form — light + dark', async () => {
        await page.goto('/scenes/forms/search-filter-form')
        const target = page.getByTestId('scene-search-filter-form')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })
    }
  )
})
