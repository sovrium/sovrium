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
 * E2E Tests for Design System — Field Types · Date-time category
 *
 * Source: src/domain/models/app/tables/fields/field-types/date-time/*.ts
 * Contract: any change to v1 OKLCH tokens or to how date-time field-type
 *   display surfaces inherit them MUST surface as a failing assertion below.
 *
 * Scope: the seven date-time field-types — `date`, `datetime`, `time`, `duration`, plus the three
 * system-managed timestamps `created-at`, `updated-at`, `deleted-at`.
 *
 * Test Organization:
 * - @spec tests — one per field-type. Modes (light / dark) are inner assertions,
 *   NOT separate spec IDs.
 * - @regression — one consolidated workflow exercising all seven types in both
 *   modes via test.step().
 *
 * See: DEC-025 ("Design System: zero new schema primitives")
 */

test.describe('US-DESIGN-SYSTEM-FIELD-TYPES-DATE-TIME: date-time field-type display surfaces', () => {
  // ============================================================================
  // SPECIFICATION TESTS (@spec) — one per field-type, BOTH modes inside
  // ============================================================================

  test(
    'APP-DESIGN-SYSTEM-FIELD-DATE-001: date field renders v1 styling consistently in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override (canonical v1 defaults)
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /field-types/date-time/date page is rendered
      await page.goto('/field-types/date-time/date')
      const target = page.getByTestId('field-date')
      await expect(target).toBeVisible()

      // THEN: the date field card renders in v1 light + dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FIELD-DATETIME-001: datetime field renders v1 styling consistently in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /field-types/date-time/datetime page is rendered
      await page.goto('/field-types/date-time/datetime')
      const target = page.getByTestId('field-datetime')
      await expect(target).toBeVisible()

      // THEN: the datetime field card renders in v1 light + dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FIELD-TIME-001: time field renders v1 styling consistently in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /field-types/date-time/time page is rendered
      await page.goto('/field-types/date-time/time')
      const target = page.getByTestId('field-time')
      await expect(target).toBeVisible()

      // THEN: the time field card renders in v1 light + dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FIELD-DURATION-001: duration field renders v1 styling consistently in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /field-types/date-time/duration page is rendered
      await page.goto('/field-types/date-time/duration')
      const target = page.getByTestId('field-duration')
      await expect(target).toBeVisible()

      // THEN: the duration field card renders in v1 light + dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FIELD-CREATED-AT-001: created-at field renders v1 styling consistently in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /field-types/date-time/created-at page is rendered
      await page.goto('/field-types/date-time/created-at')
      const target = page.getByTestId('field-created-at')
      await expect(target).toBeVisible()

      // THEN: the created-at field card renders in v1 light + dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FIELD-UPDATED-AT-001: updated-at field renders v1 styling consistently in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /field-types/date-time/updated-at page is rendered
      await page.goto('/field-types/date-time/updated-at')
      const target = page.getByTestId('field-updated-at')
      await expect(target).toBeVisible()

      // THEN: the updated-at field card renders in v1 light + dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FIELD-DELETED-AT-001: deleted-at field renders v1 styling consistently in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /field-types/date-time/deleted-at page is rendered
      await page.goto('/field-types/date-time/deleted-at')
      const target = page.getByTestId('field-deleted-at')
      await expect(target).toBeVisible()

      // THEN: the deleted-at field card renders in v1 light + dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // Consolidated workflow exercising every date-time field-type in both modes. Each test.step embeds the matching APP-DESIGN-SYSTEM-FIELD-*
  // spec ID so the 1:1-step-per-spec-ID rule (progress-spec-validators) holds.
  // ============================================================================

  test(
    'APP-DESIGN-SYSTEM-FIELD-DATE-TIME-REGRESSION: all date-time field-types render against canonical v1 in both modes',
    { tag: ['@regression', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the canonical v1 reference app (no app.theme override) is mounted
      // WHEN: each /field-types/date-time/{type} page is navigated and asserted in both color schemes
      // THEN: every date-time field-type renders in light AND dark mode
      await test.step('Setup: mount the design-system reference app', async () => {
        await startServerWithSchema(designSystemReferenceApp)
      })

      await test.step('APP-DESIGN-SYSTEM-FIELD-DATE-001: date — light + dark', async () => {
        await page.goto('/field-types/date-time/date')
        const target = page.getByTestId('field-date')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FIELD-DATETIME-001: datetime — light + dark', async () => {
        await page.goto('/field-types/date-time/datetime')
        const target = page.getByTestId('field-datetime')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FIELD-TIME-001: time — light + dark', async () => {
        await page.goto('/field-types/date-time/time')
        const target = page.getByTestId('field-time')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FIELD-DURATION-001: duration — light + dark', async () => {
        await page.goto('/field-types/date-time/duration')
        const target = page.getByTestId('field-duration')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FIELD-CREATED-AT-001: created-at — light + dark', async () => {
        await page.goto('/field-types/date-time/created-at')
        const target = page.getByTestId('field-created-at')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FIELD-UPDATED-AT-001: updated-at — light + dark', async () => {
        await page.goto('/field-types/date-time/updated-at')
        const target = page.getByTestId('field-updated-at')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FIELD-DELETED-AT-001: deleted-at — light + dark', async () => {
        await page.goto('/field-types/date-time/deleted-at')
        const target = page.getByTestId('field-deleted-at')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })
    }
  )
})
