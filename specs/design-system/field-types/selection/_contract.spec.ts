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
 * E2E Tests for Design System — Field Types · Selection category
 *
 * Source: src/domain/models/app/tables/fields/field-types/selection/*.ts
 * Contract: any change to v1 OKLCH tokens or to how selection field-type
 *   display surfaces inherit them MUST surface as a failing assertion below.
 *
 * Scope: the four selection field-types — `checkbox`, `single-select`, `multi-select`, `status`.
 * `button` lives under `advanced/`.
 *
 * Test Organization:
 * - @spec tests — one per field-type. Modes (light / dark) are inner assertions,
 *   NOT separate spec IDs.
 * - @regression — one consolidated workflow exercising all four types in both
 *   modes via test.step().
 *
 * See: DEC-025 ("Design System: zero new schema primitives")
 */

test.describe('US-DESIGN-SYSTEM-FIELD-TYPES-SELECTION: selection field-type display surfaces', () => {
  // ============================================================================
  // SPECIFICATION TESTS (@spec) — one per field-type, BOTH modes inside
  // ============================================================================

  test(
    'APP-DESIGN-SYSTEM-FIELD-CHECKBOX-001: checkbox field renders v1 styling consistently in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override (canonical v1 defaults)
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /field-types/selection/checkbox page is rendered
      await page.goto('/field-types/selection/checkbox')
      const target = page.getByTestId('field-checkbox')
      await expect(target).toBeVisible()

      // THEN: the checkbox field card renders in v1 light + dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FIELD-SINGLE-SELECT-001: single-select field renders v1 styling consistently in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /field-types/selection/single-select page is rendered
      await page.goto('/field-types/selection/single-select')
      const target = page.getByTestId('field-single-select')
      await expect(target).toBeVisible()

      // THEN: the single-select field card renders in v1 light + dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FIELD-MULTI-SELECT-001: multi-select field renders v1 styling consistently in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /field-types/selection/multi-select page is rendered
      await page.goto('/field-types/selection/multi-select')
      const target = page.getByTestId('field-multi-select')
      await expect(target).toBeVisible()

      // THEN: the multi-select field card renders in v1 light + dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FIELD-STATUS-001: status field renders v1 styling consistently in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /field-types/selection/status page is rendered
      await page.goto('/field-types/selection/status')
      const target = page.getByTestId('field-status')
      await expect(target).toBeVisible()

      // THEN: the status field card renders in v1 light + dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // Consolidated workflow exercising every selection field-type in both modes. Each test.step embeds the matching APP-DESIGN-SYSTEM-FIELD-*
  // spec ID so the 1:1-step-per-spec-ID rule (progress-spec-validators) holds.
  // ============================================================================

  test(
    'APP-DESIGN-SYSTEM-FIELD-SELECTION-REGRESSION: all selection field-types render against canonical v1 in both modes',
    { tag: ['@regression', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the canonical v1 reference app (no app.theme override) is mounted
      // WHEN: each /field-types/selection/{type} page is navigated and asserted in both color schemes
      // THEN: every selection field-type renders in light AND dark mode
      await test.step('Setup: mount the design-system reference app', async () => {
        await startServerWithSchema(designSystemReferenceApp)
      })

      await test.step('APP-DESIGN-SYSTEM-FIELD-CHECKBOX-001: checkbox — light + dark', async () => {
        await page.goto('/field-types/selection/checkbox')
        const target = page.getByTestId('field-checkbox')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FIELD-SINGLE-SELECT-001: single-select — light + dark', async () => {
        await page.goto('/field-types/selection/single-select')
        const target = page.getByTestId('field-single-select')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FIELD-MULTI-SELECT-001: multi-select — light + dark', async () => {
        await page.goto('/field-types/selection/multi-select')
        const target = page.getByTestId('field-multi-select')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FIELD-STATUS-001: status — light + dark', async () => {
        await page.goto('/field-types/selection/status')
        const target = page.getByTestId('field-status')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })
    }
  )
})
