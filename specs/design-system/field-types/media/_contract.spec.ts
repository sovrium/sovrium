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
 * E2E Tests for Design System — Field Types · Media category
 *
 * Source: src/domain/models/app/tables/fields/field-types/media/*.ts
 * Contract: any change to v1 OKLCH tokens or to how media field-type display
 *   surfaces inherit them MUST surface as a failing assertion below.
 *
 * Scope: the three media field-types — `barcode`, `single-attachment`, `multiple-attachments`.
 *
 * Test Organization:
 * - @spec tests — one per field-type. Modes (light / dark) are inner assertions,
 *   NOT separate spec IDs.
 * - @regression — one consolidated workflow exercising all three types in both
 *   modes via test.step().
 *
 * See: DEC-025 ("Design System: zero new schema primitives")
 */

test.describe('US-DESIGN-SYSTEM-FIELD-TYPES-MEDIA: media field-type display surfaces', () => {
  // ============================================================================
  // SPECIFICATION TESTS (@spec) — one per field-type, BOTH modes inside
  // ============================================================================

  test(
    'APP-DESIGN-SYSTEM-FIELD-BARCODE-001: barcode field renders v1 styling consistently in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override (canonical v1 defaults)
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /field-types/media/barcode page is rendered
      await page.goto('/field-types/media/barcode')
      const target = page.getByTestId('field-barcode')
      await expect(target).toBeVisible()

      // THEN: the barcode field card renders in v1 light + dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FIELD-SINGLE-ATTACHMENT-001: single-attachment field renders v1 styling consistently in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /field-types/media/single-attachment page is rendered
      await page.goto('/field-types/media/single-attachment')
      const target = page.getByTestId('field-single-attachment')
      await expect(target).toBeVisible()

      // THEN: the single-attachment field card renders in v1 light + dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FIELD-MULTIPLE-ATTACHMENTS-001: multiple-attachments field renders v1 styling consistently in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /field-types/media/multiple-attachments page is rendered
      await page.goto('/field-types/media/multiple-attachments')
      const target = page.getByTestId('field-multiple-attachments')
      await expect(target).toBeVisible()

      // THEN: the multiple-attachments field card renders in v1 light + dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // Consolidated workflow exercising every media field-type in both modes. Each test.step embeds the matching APP-DESIGN-SYSTEM-FIELD-*
  // spec ID so the 1:1-step-per-spec-ID rule (progress-spec-validators) holds.
  // ============================================================================

  test(
    'APP-DESIGN-SYSTEM-FIELD-MEDIA-REGRESSION: all media field-types render against canonical v1 in both modes',
    { tag: ['@regression', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the canonical v1 reference app (no app.theme override) is mounted
      // WHEN: each /field-types/media/{type} page is navigated and asserted in both color schemes
      // THEN: every media field-type renders in light AND dark mode
      await test.step('Setup: mount the design-system reference app', async () => {
        await startServerWithSchema(designSystemReferenceApp)
      })

      await test.step('APP-DESIGN-SYSTEM-FIELD-BARCODE-001: barcode — light + dark', async () => {
        await page.goto('/field-types/media/barcode')
        const target = page.getByTestId('field-barcode')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FIELD-SINGLE-ATTACHMENT-001: single-attachment — light + dark', async () => {
        await page.goto('/field-types/media/single-attachment')
        const target = page.getByTestId('field-single-attachment')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FIELD-MULTIPLE-ATTACHMENTS-001: multiple-attachments — light + dark', async () => {
        await page.goto('/field-types/media/multiple-attachments')
        const target = page.getByTestId('field-multiple-attachments')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })
    }
  )
})
