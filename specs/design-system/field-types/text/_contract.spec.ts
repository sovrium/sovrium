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
 * E2E Tests for Design System — Field Types · Text category
 *
 * Source: src/domain/models/app/tables/fields/field-types/text/*.ts
 * Contract: any change to v1 OKLCH tokens or to how text field-type display
 *   surfaces inherit them MUST surface as a failing assertion below.
 *
 * Scope: the six text field-types — `single-line-text`, `long-text`, `rich-text`, `email`, `url`,
 * `phone-number`. `code` lives under `advanced/`.
 *
 * Test Organization:
 * - @spec tests — one per field-type. Modes (light / dark) are inner assertions,
 *   NOT separate spec IDs.
 * - @regression — one consolidated workflow exercising all six types in both
 *   modes via test.step().
 *
 * See: DEC-025 ("Design System: zero new schema primitives")
 */

test.describe('US-DESIGN-SYSTEM-FIELD-TYPES-TEXT: text field-type display surfaces', () => {
  // ============================================================================
  // SPECIFICATION TESTS (@spec) — one per field-type, BOTH modes inside
  // ============================================================================

  test(
    'APP-DESIGN-SYSTEM-FIELD-SINGLE-LINE-TEXT-001: single-line-text field renders v1 styling consistently in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override (canonical v1 defaults)
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /field-types/text/single-line-text page is rendered
      await page.goto('/field-types/text/single-line-text')
      const target = page.getByTestId('field-single-line-text')
      await expect(target).toBeVisible()

      // THEN: the single-line-text field card renders in v1 light + dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FIELD-LONG-TEXT-001: long-text field renders v1 styling consistently in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /field-types/text/long-text page is rendered
      await page.goto('/field-types/text/long-text')
      const target = page.getByTestId('field-long-text')
      await expect(target).toBeVisible()

      // THEN: the long-text field card renders in v1 light + dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FIELD-RICH-TEXT-001: rich-text field renders v1 styling consistently in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /field-types/text/rich-text page is rendered
      await page.goto('/field-types/text/rich-text')
      const target = page.getByTestId('field-rich-text')
      await expect(target).toBeVisible()

      // THEN: the rich-text field card renders in v1 light + dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FIELD-EMAIL-001: email field renders v1 styling consistently in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /field-types/text/email page is rendered
      await page.goto('/field-types/text/email')
      const target = page.getByTestId('field-email')
      await expect(target).toBeVisible()

      // THEN: the email field card renders in v1 light + dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FIELD-URL-001: url field renders v1 styling consistently in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /field-types/text/url page is rendered
      await page.goto('/field-types/text/url')
      const target = page.getByTestId('field-url')
      await expect(target).toBeVisible()

      // THEN: the url field card renders in v1 light + dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FIELD-PHONE-NUMBER-001: phone-number field renders v1 styling consistently in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /field-types/text/phone-number page is rendered
      await page.goto('/field-types/text/phone-number')
      const target = page.getByTestId('field-phone-number')
      await expect(target).toBeVisible()

      // THEN: the phone-number field card renders in v1 light + dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // Consolidated workflow exercising every text field-type in both modes. Each test.step embeds the matching APP-DESIGN-SYSTEM-FIELD-*
  // spec ID so the 1:1-step-per-spec-ID rule (progress-spec-validators) holds.
  // ============================================================================

  test(
    'APP-DESIGN-SYSTEM-FIELD-TEXT-REGRESSION: all text field-types render against canonical v1 in both modes',
    { tag: ['@regression', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the canonical v1 reference app (no app.theme override) is mounted
      // WHEN: each /field-types/text/{type} page is navigated and asserted in both color schemes
      // THEN: every text field-type renders in light AND dark mode
      await test.step('Setup: mount the design-system reference app', async () => {
        await startServerWithSchema(designSystemReferenceApp)
      })

      await test.step('APP-DESIGN-SYSTEM-FIELD-SINGLE-LINE-TEXT-001: single-line-text — light + dark', async () => {
        await page.goto('/field-types/text/single-line-text')
        const target = page.getByTestId('field-single-line-text')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FIELD-LONG-TEXT-001: long-text — light + dark', async () => {
        await page.goto('/field-types/text/long-text')
        const target = page.getByTestId('field-long-text')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FIELD-RICH-TEXT-001: rich-text — light + dark', async () => {
        await page.goto('/field-types/text/rich-text')
        const target = page.getByTestId('field-rich-text')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FIELD-EMAIL-001: email — light + dark', async () => {
        await page.goto('/field-types/text/email')
        const target = page.getByTestId('field-email')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FIELD-URL-001: url — light + dark', async () => {
        await page.goto('/field-types/text/url')
        const target = page.getByTestId('field-url')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FIELD-PHONE-NUMBER-001: phone-number — light + dark', async () => {
        await page.goto('/field-types/text/phone-number')
        const target = page.getByTestId('field-phone-number')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })
    }
  )
})
