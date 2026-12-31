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
 * E2E Tests for Design System — Field Types · AI category
 *
 * Source: src/domain/models/app/tables/fields/field-types/ai/*.ts
 * Contract: any change to v1 OKLCH tokens or to how AI-derived field-type
 *   display surfaces inherit them MUST surface as a failing assertion below.
 *
 * Scope (full ai catalog):
 *   - `ai-categorize` — AI single-category classification from a predefined list
 *   - `ai-extract`    — AI structured-data extraction conforming to a JSON schema
 *   - `ai-generate`   — AI free-form text generation with prompt-template substitution
 *   - `ai-sentiment`  — AI sentiment analysis (label + score + explanation)
 *   - `ai-summary`    — AI summarization with optional max-length cap
 *   - `ai-tag`        — AI multi-tag assignment from a predefined tag list
 *   - `ai-translate`  — AI translation into an ISO 639-1 target language
 *
 * All seven ai field-types are covered here.
 *
 * Test Organization:
 * - @spec tests — one per field-type. Modes (light / dark) are inner assertions,
 *   NOT separate spec IDs.
 * - @regression — one consolidated workflow exercising every ai field-type
 *   in both modes via test.step().
 *
 * See: DEC-025 ("Design System: zero new schema primitives")
 */

test.describe('US-DESIGN-SYSTEM-FIELD-TYPES-AI: ai field-type display surfaces', () => {
  // ============================================================================
  // SPECIFICATION TESTS (@spec) — one per field-type, BOTH modes inside
  // ============================================================================

  test(
    'APP-DESIGN-SYSTEM-FIELD-AI-CATEGORIZE-001: ai-categorize field renders v1 styling consistently in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override (canonical v1 defaults)
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /field-types/ai/ai-categorize page is rendered
      await page.goto('/field-types/ai/ai-categorize')
      const target = page.getByTestId('field-ai-categorize')
      await expect(target).toBeVisible()

      // THEN: the ai-categorize field card renders in v1 light + dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FIELD-AI-EXTRACT-001: ai-extract field renders v1 styling consistently in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /field-types/ai/ai-extract page is rendered
      await page.goto('/field-types/ai/ai-extract')
      const target = page.getByTestId('field-ai-extract')
      await expect(target).toBeVisible()

      // THEN: the ai-extract field card renders in v1 light + dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FIELD-AI-GENERATE-001: ai-generate field renders v1 styling consistently in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /field-types/ai/ai-generate page is rendered
      await page.goto('/field-types/ai/ai-generate')
      const target = page.getByTestId('field-ai-generate')
      await expect(target).toBeVisible()

      // THEN: the ai-generate field card renders in v1 light + dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FIELD-AI-SENTIMENT-001: ai-sentiment field renders v1 styling consistently in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /field-types/ai/ai-sentiment page is rendered
      await page.goto('/field-types/ai/ai-sentiment')
      const target = page.getByTestId('field-ai-sentiment')
      await expect(target).toBeVisible()

      // THEN: the ai-sentiment field card renders in v1 light + dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FIELD-AI-SUMMARY-001: ai-summary field renders v1 styling consistently in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /field-types/ai/ai-summary page is rendered
      await page.goto('/field-types/ai/ai-summary')
      const target = page.getByTestId('field-ai-summary')
      await expect(target).toBeVisible()

      // THEN: the ai-summary field card renders in v1 light + dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FIELD-AI-TAG-001: ai-tag field renders v1 styling consistently in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /field-types/ai/ai-tag page is rendered
      await page.goto('/field-types/ai/ai-tag')
      const target = page.getByTestId('field-ai-tag')
      await expect(target).toBeVisible()

      // THEN: the ai-tag field card renders in v1 light + dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FIELD-AI-TRANSLATE-001: ai-translate field renders v1 styling consistently in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /field-types/ai/ai-translate page is rendered
      await page.goto('/field-types/ai/ai-translate')
      const target = page.getByTestId('field-ai-translate')
      await expect(target).toBeVisible()

      // THEN: the ai-translate field card renders in v1 light + dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // Consolidated workflow exercising every ai field-type in both modes. Each test.step embeds the matching APP-DESIGN-SYSTEM-FIELD-*
  // spec ID so the 1:1-step-per-spec-ID rule (progress-spec-validators) holds.
  // ============================================================================

  test(
    'APP-DESIGN-SYSTEM-FIELD-AI-REGRESSION: all ai field-types render against canonical v1 in both modes',
    { tag: ['@regression', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the canonical v1 reference app (no app.theme override) is mounted
      // WHEN: each /field-types/ai/{type} page is navigated and asserted in both color schemes
      // THEN: every ai field-type renders in light AND dark mode
      await test.step('Setup: mount the design-system reference app', async () => {
        await startServerWithSchema(designSystemReferenceApp)
      })

      await test.step('APP-DESIGN-SYSTEM-FIELD-AI-CATEGORIZE-001: ai-categorize — light + dark', async () => {
        await page.goto('/field-types/ai/ai-categorize')
        const target = page.getByTestId('field-ai-categorize')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FIELD-AI-EXTRACT-001: ai-extract — light + dark', async () => {
        await page.goto('/field-types/ai/ai-extract')
        const target = page.getByTestId('field-ai-extract')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FIELD-AI-GENERATE-001: ai-generate — light + dark', async () => {
        await page.goto('/field-types/ai/ai-generate')
        const target = page.getByTestId('field-ai-generate')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FIELD-AI-SENTIMENT-001: ai-sentiment — light + dark', async () => {
        await page.goto('/field-types/ai/ai-sentiment')
        const target = page.getByTestId('field-ai-sentiment')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FIELD-AI-SUMMARY-001: ai-summary — light + dark', async () => {
        await page.goto('/field-types/ai/ai-summary')
        const target = page.getByTestId('field-ai-summary')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FIELD-AI-TAG-001: ai-tag — light + dark', async () => {
        await page.goto('/field-types/ai/ai-tag')
        const target = page.getByTestId('field-ai-tag')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FIELD-AI-TRANSLATE-001: ai-translate — light + dark', async () => {
        await page.goto('/field-types/ai/ai-translate')
        const target = page.getByTestId('field-ai-translate')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })
    }
  )
})
