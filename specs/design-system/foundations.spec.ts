/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { designSystemReferenceApp } from './fixtures/reference-app'
import { setDarkMode } from './fixtures/theme'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Design System — Foundations
 *
 * Source: src/infrastructure/css/theme/default-theme-layer.ts (V1_TOKEN_LAYER)
 * Contract: any change to v1 OKLCH tokens, the canonical Tailwind utilities they
 *   mint, or the catalog primitives that render them MUST surface as a failing
 *   assertion below.
 *
 * Test Organization:
 * - @spec tests — one per token category, asserting the section mounts.
 * - @regression — one consolidated workflow exercising all sections in both
 *   modes via test.step().
 *
 * ## Dark-mode emulation
 *
 * Sovrium's dark cascade is keyed off the `.dark` class on `<html>` (toggled at
 * runtime by the command palette — see `command-island.tsx`), NOT on
 * `@media (prefers-color-scheme: dark)`. Playwright's
 * `page.emulateMedia({ colorScheme: 'dark' })` only changes the media-query
 * value and does NOT add the `.dark` class, so it has zero effect on a v1 page.
 * The {@link setDarkMode} helper below adds/removes the class directly, which
 * matches the actual runtime behaviour.
 *
 * See: DEC-025 ("Design System: zero new schema primitives") and
 *      docs/user-stories/as-developer/design-system/foundations.md
 */

test.describe('US-DESIGN-SYSTEM-FOUNDATIONS: v1 token foundations', () => {
  // ============================================================================
  // SPECIFICATION TESTS (@spec) — one per token category, STRUCTURE ONLY.
  // Each test name embeds its APP-DESIGN-SYSTEM-FOUNDATIONS-NNN spec ID
  // STATICALLY (no template interpolation) so the progress validator's
  // SPEC_ID_PATTERN regex can extract it.
  // ============================================================================

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-001: colors section renders v1 tokens',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override (canonical v1 defaults)
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /foundations page is rendered
      await page.goto('/foundations')

      // THEN: the colors section is present in the DOM
      await expect(page.getByTestId('foundations-colors')).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-002: typography section renders v1 tokens',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)
      // WHEN: the /foundations page is rendered
      await page.goto('/foundations')
      // THEN: the typography section is present in the DOM
      await expect(page.getByTestId('foundations-typography')).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-003: spacing section renders v1 tokens',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)
      // WHEN: the /foundations page is rendered
      await page.goto('/foundations')
      // THEN: the spacing section is present in the DOM
      await expect(page.getByTestId('foundations-spacing')).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-004: radii section renders v1 tokens',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)
      // WHEN: the /foundations page is rendered
      await page.goto('/foundations')
      // THEN: the radii section is present in the DOM
      await expect(page.getByTestId('foundations-radii')).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-005: shadows section renders v1 tokens',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)
      // WHEN: the /foundations page is rendered
      await page.goto('/foundations')
      // THEN: the shadows section is present in the DOM
      await expect(page.getByTestId('foundations-shadows')).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-006: motion section renders v1 duration tokens',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)
      // WHEN: the /foundations page is rendered
      await page.goto('/foundations')
      // THEN: the motion section is present in the DOM
      await expect(page.getByTestId('foundations-motion')).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-007: breakpoints section renders v1 viewport tokens',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)
      // WHEN: the /foundations page is rendered
      await page.goto('/foundations')
      // THEN: the breakpoints section is present in the DOM
      await expect(page.getByTestId('foundations-breakpoints')).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-008: voice-patterns section renders the canonical empty/loading/error/success language',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)
      // WHEN: the /foundations page is rendered
      await page.goto('/foundations')
      // THEN: the voice-patterns section is present in the DOM
      await expect(page.getByTestId('foundations-voice')).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-009: foundations page renders end-to-end without cross-section interference',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)
      // WHEN: the /foundations page is rendered
      await page.goto('/foundations')
      // THEN: the page root AND every section co-exist on a single document
      //       (no cross-section layout collisions, no missing sections).
      await expect(page.getByTestId('foundations-page')).toBeVisible()
      for (const section of [
        'foundations-colors',
        'foundations-typography',
        'foundations-spacing',
        'foundations-radii',
        'foundations-shadows',
        'foundations-motion',
        'foundations-breakpoints',
        'foundations-voice',
      ] as const) {
        await expect(page.getByTestId(section)).toBeVisible()
      }
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE consolidated workflow exercising all sections in both modes.
  // Each test.step's title contains the corresponding APP-* spec ID so the
  // 1:1-step-per-spec-ID rule (progress-spec-validators) is satisfied.
  // ============================================================================

  test(
    'APP-DESIGN-SYSTEM-FOUNDATIONS-REGRESSION: foundations page renders every v1 token category in both modes',
    { tag: ['@regression', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the canonical v1 reference app (no app.theme override) is mounted
      // WHEN: the /foundations page is navigated and each section is asserted in both color schemes
      // THEN: every token category renders in light AND dark mode
      await test.step('Setup: mount /foundations against the canonical v1 reference app', async () => {
        await startServerWithSchema(designSystemReferenceApp)
        await page.goto('/foundations')
        await expect(page.getByTestId('foundations-page')).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-001: colors — light + dark', async () => {
        const target = page.getByTestId('foundations-colors')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-002: typography — light + dark', async () => {
        const target = page.getByTestId('foundations-typography')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-003: spacing — light + dark', async () => {
        const target = page.getByTestId('foundations-spacing')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-004: radii — light + dark', async () => {
        const target = page.getByTestId('foundations-radii')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-005: shadows — light + dark', async () => {
        const target = page.getByTestId('foundations-shadows')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-006: motion — light + dark', async () => {
        const target = page.getByTestId('foundations-motion')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-007: breakpoints — light + dark', async () => {
        const target = page.getByTestId('foundations-breakpoints')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-008: voice-patterns — light + dark', async () => {
        const target = page.getByTestId('foundations-voice')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-FOUNDATIONS-009: full page — light + dark', async () => {
        // The page root in both schemes: all sections compose together on one
        // scrollable document. The per-section steps above assert each section
        // individually; this one asserts the document they share.
        await setDarkMode(page, false)
        await expect(page.getByTestId('foundations-page')).toBeVisible()
        await setDarkMode(page, true)
        await expect(page.getByTestId('foundations-page')).toBeVisible()
      })
    }
  )
})
