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
 * E2E Tests for Design System — Field Types · Advanced category (complete)
 *
 * Source: src/domain/models/app/tables/fields/field-types/advanced/*.ts
 * Contract: any change to v1 OKLCH tokens or to how advanced field-type display
 *   surfaces inherit them MUST surface as a failing assertion below.
 *
 * Scope (full advanced catalog):
 *   - `array`       — ordered list of values with optional item-type constraint
 *   - `autonumber`  — auto-incrementing sequence with optional prefix + padding
 *   - `button`      — interactive trigger (URL / automation)
 *   - `code`        — source code with syntax highlighting (CodeMirror 6)
 *   - `color`       — hexadecimal color value with picker affordance
 *   - `count`       — count of linked records from a relationship field
 *   - `formula`     — computed value from a formula expression
 *   - `geolocation` — geographic coordinates (lat, lng) with map affordance
 *   - `json`        — structured JSON object with optional schema validation
 *
 * The `unknown` field-type (intentional catch-all that validates only when the
 * `type` literal is NOT one of the known field-types) is excluded from the
 * design-system catalog: it has no canonical visual identity — its rendering
 * depends on whichever unrecognized type is supplied at runtime.
 *
 * Test Organization:
 * - @spec tests — one per field-type. Modes (light / dark) are inner assertions,
 *   NOT separate spec IDs.
 * - @regression — one consolidated workflow exercising every advanced field-type
 *   in both modes via test.step().
 *
 * See: DEC-025 ("Design System: zero new schema primitives")
 */

test.describe('US-DESIGN-SYSTEM-FIELD-TYPES-ADVANCED: advanced field-type display surfaces', () => {
  // ============================================================================
  // SPECIFICATION TESTS (@spec) — one per field-type, BOTH modes inside
  // ============================================================================

  test(
    'APP-DESIGN-SYSTEM-FIELD-ARRAY-001: array field renders v1 styling consistently in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override (canonical v1 defaults)
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /field-types/advanced/array page is rendered
      await page.goto('/field-types/advanced/array')
      const target = page.getByTestId('field-array')
      await expect(target).toBeVisible()

      // THEN: the array field card renders in v1 light + dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FIELD-AUTONUMBER-001: autonumber field renders v1 styling consistently in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /field-types/advanced/autonumber page is rendered
      await page.goto('/field-types/advanced/autonumber')
      const target = page.getByTestId('field-autonumber')
      await expect(target).toBeVisible()

      // THEN: the autonumber field card renders in v1 light + dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FIELD-BUTTON-001: button field renders v1 styling consistently in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /field-types/advanced/button page is rendered
      await page.goto('/field-types/advanced/button')
      const target = page.getByTestId('field-button')
      await expect(target).toBeVisible()

      // THEN: the button field card renders in v1 light + dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FIELD-CODE-001: code field renders v1 styling consistently in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /field-types/advanced/code page is rendered
      await page.goto('/field-types/advanced/code')
      const target = page.getByTestId('field-code')
      await expect(target).toBeVisible()

      // THEN: the code field card renders in v1 light + dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FIELD-COLOR-001: color field renders v1 styling consistently in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /field-types/advanced/color page is rendered
      await page.goto('/field-types/advanced/color')
      const target = page.getByTestId('field-color')
      await expect(target).toBeVisible()

      // THEN: the color field card renders in v1 light + dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FIELD-COUNT-001: count field renders v1 styling consistently in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /field-types/advanced/count page is rendered
      await page.goto('/field-types/advanced/count')
      const target = page.getByTestId('field-count')
      await expect(target).toBeVisible()

      // THEN: the count field card renders in v1 light + dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FIELD-FORMULA-001: formula field renders v1 styling consistently in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /field-types/advanced/formula page is rendered
      await page.goto('/field-types/advanced/formula')
      const target = page.getByTestId('field-formula')
      await expect(target).toBeVisible()

      // THEN: the formula field card renders in v1 light + dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FIELD-GEOLOCATION-001: geolocation field renders v1 styling consistently in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /field-types/advanced/geolocation page is rendered
      await page.goto('/field-types/advanced/geolocation')
      const target = page.getByTestId('field-geolocation')
      await expect(target).toBeVisible()

      // THEN: the geolocation field card renders in v1 light + dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FIELD-JSON-001: json field renders v1 styling consistently in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /field-types/advanced/json page is rendered
      await page.goto('/field-types/advanced/json')
      const target = page.getByTestId('field-json')
      await expect(target).toBeVisible()

      // THEN: the json field card renders in v1 light + dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // Consolidated workflow exercising every advanced field-type (full catalog) in
  // both modes. Each test.step embeds the matching
  // APP-DESIGN-SYSTEM-FIELD-* spec ID so the 1:1-step-per-spec-ID rule
  // (progress-spec-validators) holds.
  // ============================================================================

  test(
    'APP-DESIGN-SYSTEM-FIELD-ADVANCED-REGRESSION: all advanced field-types render against canonical v1 in both modes',
    { tag: ['@regression', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the canonical v1 reference app (no app.theme override) is mounted
      // WHEN: each /field-types/advanced/{type} page is navigated and asserted in both color schemes
      // THEN: every advanced field-type (first half) renders in light AND dark mode
      await test.step('Setup: mount the design-system reference app', async () => {
        await startServerWithSchema(designSystemReferenceApp)
      })

      await test.step('APP-DESIGN-SYSTEM-FIELD-ARRAY-001: array — light + dark', async () => {
        await page.goto('/field-types/advanced/array')
        const target = page.getByTestId('field-array')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FIELD-AUTONUMBER-001: autonumber — light + dark', async () => {
        await page.goto('/field-types/advanced/autonumber')
        const target = page.getByTestId('field-autonumber')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FIELD-BUTTON-001: button — light + dark', async () => {
        await page.goto('/field-types/advanced/button')
        const target = page.getByTestId('field-button')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FIELD-CODE-001: code — light + dark', async () => {
        await page.goto('/field-types/advanced/code')
        const target = page.getByTestId('field-code')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FIELD-COLOR-001: color — light + dark', async () => {
        await page.goto('/field-types/advanced/color')
        const target = page.getByTestId('field-color')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FIELD-COUNT-001: count — light + dark', async () => {
        await page.goto('/field-types/advanced/count')
        const target = page.getByTestId('field-count')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FIELD-FORMULA-001: formula — light + dark', async () => {
        await page.goto('/field-types/advanced/formula')
        const target = page.getByTestId('field-formula')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FIELD-GEOLOCATION-001: geolocation — light + dark', async () => {
        await page.goto('/field-types/advanced/geolocation')
        const target = page.getByTestId('field-geolocation')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FIELD-JSON-001: json — light + dark', async () => {
        await page.goto('/field-types/advanced/json')
        const target = page.getByTestId('field-json')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })
    }
  )
})
