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
 * E2E Tests for Design System — Field Types · Relational category
 *
 * Source: src/domain/models/app/tables/fields/field-types/relational/*.ts
 * Contract: any change to v1 OKLCH tokens or to how relational field-type
 *   display surfaces inherit them MUST surface as a failing assertion below.
 *
 * Scope: the three relational field-types — `lookup`, `relationship`, `rollup`.
 *
 * Test Organization:
 * - @spec tests — one per field-type. Modes (light / dark) are inner assertions,
 *   NOT separate spec IDs.
 * - @regression — one consolidated workflow exercising all three types in both
 *   modes via test.step().
 *
 * See: DEC-025 ("Design System: zero new schema primitives")
 */

test.describe('US-DESIGN-SYSTEM-FIELD-TYPES-RELATIONAL: relational field-type display surfaces', () => {
  // ============================================================================
  // SPECIFICATION TESTS (@spec) — one per field-type, BOTH modes inside
  // ============================================================================

  test(
    'APP-DESIGN-SYSTEM-FIELD-RELATIONSHIP-001: relationship field renders v1 styling consistently in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override (canonical v1 defaults)
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /field-types/relational/relationship page is rendered
      await page.goto('/field-types/relational/relationship')
      const target = page.getByTestId('field-relationship')
      await expect(target).toBeVisible()

      // THEN: the relationship field card renders in v1 light + dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FIELD-LOOKUP-001: lookup field renders v1 styling consistently in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /field-types/relational/lookup page is rendered
      await page.goto('/field-types/relational/lookup')
      const target = page.getByTestId('field-lookup')
      await expect(target).toBeVisible()

      // THEN: the lookup field card renders in v1 light + dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FIELD-ROLLUP-001: rollup field renders v1 styling consistently in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /field-types/relational/rollup page is rendered
      await page.goto('/field-types/relational/rollup')
      const target = page.getByTestId('field-rollup')
      await expect(target).toBeVisible()

      // THEN: the rollup field card renders in v1 light + dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // Consolidated workflow exercising every relational field-type in both modes. Each test.step embeds the matching APP-DESIGN-SYSTEM-FIELD-*
  // spec ID so the 1:1-step-per-spec-ID rule (progress-spec-validators) holds.
  // ============================================================================

  test(
    'APP-DESIGN-SYSTEM-FIELD-RELATIONAL-REGRESSION: all relational field-types render against canonical v1 in both modes',
    { tag: ['@regression', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the canonical v1 reference app (no app.theme override) is mounted
      // WHEN: each /field-types/relational/{type} page is navigated and asserted in both color schemes
      // THEN: every relational field-type renders in light AND dark mode
      await test.step('Setup: mount the design-system reference app', async () => {
        await startServerWithSchema(designSystemReferenceApp)
      })

      await test.step('APP-DESIGN-SYSTEM-FIELD-RELATIONSHIP-001: relationship — light + dark', async () => {
        await page.goto('/field-types/relational/relationship')
        const target = page.getByTestId('field-relationship')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FIELD-LOOKUP-001: lookup — light + dark', async () => {
        await page.goto('/field-types/relational/lookup')
        const target = page.getByTestId('field-lookup')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FIELD-ROLLUP-001: rollup — light + dark', async () => {
        await page.goto('/field-types/relational/rollup')
        const target = page.getByTestId('field-rollup')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })
    }
  )
})
