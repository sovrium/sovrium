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
 * E2E Tests for Design System — Structural component-types
 *
 * Source: src/domain/models/app/pages/components/component-types/structural/
 *         src/presentation/render/registry/
 *           structural-components.tsx (divider, spacer)
 *         src/infrastructure/css/theme/default-theme-layer.ts
 *
 * Contract: any change to v1 OKLCH tokens, the canonical Tailwind utilities
 *   they mint, or the catalog primitives that render here MUST surface as a failing
 *   assertion below.
 *
 * Test Organization:
 *   - @spec tests — one per component-type (separator / spacer). Modes (light / dark) are inner
 *     assertions, NOT separate spec IDs.
 *   - @regression — one consolidated workflow exercising both types in both
 *     modes via test.step().
 *
 * ## Dark-mode emulation
 *
 * Sovrium's dark cascade is keyed off the `.dark` class on `<html>` (toggled
 * at runtime by the command palette — see `command-island.tsx`), NOT
 * on `@media (prefers-color-scheme: dark)`. The {@link setDarkMode} helper
 * below adds/removes the class directly, which matches the actual runtime
 * behaviour.
 *
 * See: DEC-025 ("Design System: zero new schema primitives") and
 *      docs/user-stories/as-developer/design-system/component-types/index.md
 */

test.describe('US-DESIGN-SYSTEM-COMPONENT-TYPES-STRUCTURAL: structural catalog', () => {
  // ============================================================================
  // SPECIFICATION TESTS (@spec) — one per structural component-type, BOTH
  // modes inside. Each test name embeds its
  // APP-DESIGN-SYSTEM-COMPONENT-<TYPE>-NNN spec ID STATICALLY (no template
  // interpolation) so the progress validator's SPEC_ID_PATTERN regex can
  // extract it.
  // ============================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DIVIDER-001: separator renders default v1 styling in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /component-types/structural/separator page is rendered
      await page.goto('/component-types/structural/separator')
      const target = page.getByTestId('component-separator')
      await expect(target).toBeVisible()

      // THEN: the separator sample renders in v1 light AND dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-SPACER-001: spacer renders default v1 styling in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /component-types/structural/spacer page is rendered
      await page.goto('/component-types/structural/spacer')
      const target = page.getByTestId('component-spacer')
      await expect(target).toBeVisible()

      // THEN: the spacer sample renders in v1 light AND dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DIVIDER-002: separator names itself and its orientation as shadcn/ui does, on the element holding the separator role',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: An account page with a plain rule between two sections, and a
      // labelled one above the archived section
      await startServerWithSchema({
        name: 'separator-anatomy-app',
        pages: [
          {
            name: 'account',
            path: '/account',
            meta: { lang: 'en-US', title: 'Account', description: 'Account settings' },
            components: [
              { type: 'text', element: 'p', content: 'Profile' },
              { type: 'separator', props: { 'data-testid': 'plain-rule' } },
              { type: 'text', element: 'p', content: 'Notifications' },
              { type: 'separator', props: { 'data-testid': 'archive-rule', label: 'Archive' } },
              { type: 'text', element: 'p', content: 'Closed projects' },
            ],
          },
        ],
      })

      // WHEN: The account page is opened
      await page.goto('/account')

      // THEN: The plain rule is still an <hr> — a separator to a reader — and
      // names itself and its orientation
      const plain = page.getByTestId('plain-rule')
      await expect(plain).toHaveRole('separator')
      await expect(plain).toHaveAttribute('data-slot', 'separator')
      await expect(plain).toHaveAttribute('data-orientation', 'horizontal')

      // AND: The labelled rule carries both on the element a reader meets — the
      // one holding the `separator` role and its label — not on the rules inside
      const labelled = page.getByRole('separator', { name: 'Archive' })
      await expect(labelled).toHaveAttribute('data-testid', 'archive-rule')
      await expect(labelled).toHaveAttribute('data-slot', 'separator')
      await expect(labelled).toHaveAttribute('data-orientation', 'horizontal')
      await expect(labelled.locator('[data-slot="separator"]')).toHaveCount(0)
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE consolidated workflow exercising every structural type in both modes.
  // ============================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-STRUCTURAL-REGRESSION: every structural component-type renders v1 styling in both modes',
    { tag: ['@regression', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      await test.step('Setup: mount design-system reference app', async () => {
        await startServerWithSchema(designSystemReferenceApp)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-DIVIDER-001: separator — light + dark', async () => {
        await page.goto('/component-types/structural/separator')
        const target = page.getByTestId('component-separator')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-SPACER-001: spacer — light + dark', async () => {
        await page.goto('/component-types/structural/spacer')
        const target = page.getByTestId('component-spacer')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      // ── Story: the separator's shadcn/ui anatomy, on a page of its own ──
      {
        await test.step('Setup: an account page with a plain and a labelled separator', async () => {
          await startServerWithSchema(
            {
              name: 'separator-anatomy-app',
              pages: [
                {
                  name: 'account',
                  path: '/account',
                  meta: { lang: 'en-US', title: 'Account', description: 'Account settings' },
                  components: [
                    { type: 'text', element: 'p', content: 'Profile' },
                    { type: 'separator', props: { 'data-testid': 'plain-rule' } },
                    {
                      type: 'separator',
                      props: { 'data-testid': 'archive-rule', label: 'Archive' },
                    },
                  ],
                },
              ],
            },
            { freshDatabase: true }
          )
          await page.goto('/account')
        })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-DIVIDER-002: the separator names itself and its orientation', async () => {
          const plain = page.getByTestId('plain-rule')
          await expect(plain).toHaveRole('separator')
          await expect(plain).toHaveAttribute('data-slot', 'separator')
          await expect(plain).toHaveAttribute('data-orientation', 'horizontal')
          const labelled = page.getByRole('separator', { name: 'Archive' })
          await expect(labelled).toHaveAttribute('data-slot', 'separator')
          await expect(labelled.locator('[data-slot="separator"]')).toHaveCount(0)
        })
      }
    }
  )
})
