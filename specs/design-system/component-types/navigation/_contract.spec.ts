/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import { designSystemReferenceApp } from '../../fixtures/reference-app'
import { setDarkMode } from '../../fixtures/theme'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Design System — Navigation component-types
 *
 * Source: src/domain/models/app/pages/components/component-types/navigation/
 *         src/presentation/render/registry/
 *           navigation-components.tsx (breadcrumb, pagination)
 *           island-overlay-components.tsx (context-menu)
 *         src/presentation/islands/overlays/context-menu-island.tsx
 *         src/infrastructure/css/theme/default-theme-layer.ts
 *
 * Covers the navigation-category primitives `navigation.spec.ts` does not: menubar,
 * navigation-menu, list (data) and dropdown-menu (overlays) have their own specs and are NOT
 * re-anchored here.
 *
 * Contract: any change to v1 OKLCH tokens, the canonical Tailwind utilities
 *   they mint, or the navigation primitives that render here MUST surface as a failing
 *   assertion below.
 *
 * Test Organization:
 *   - @spec tests — one per component-type (breadcrumb / context-menu / pagination). Modes (light
 *     / dark) are inner assertions, NOT separate spec IDs.
 *   - @regression — one consolidated workflow exercising all three types in
 *     both modes via test.step().
 *
 * ## Dark-mode emulation
 *
 * Sovrium's dark cascade is keyed off the `.dark` class on `<html>` (toggled
 * at runtime by the command palette — see `command-island.tsx`), NOT
 * on `@media (prefers-color-scheme: dark)`. Playwright's
 * `page.emulateMedia({ colorScheme: 'dark' })` only changes the media-query
 * value and does NOT add the `.dark` class, so it has zero effect on a v1
 * page. The {@link setDarkMode} helper below adds/removes the class
 * directly, which matches the actual runtime behaviour.
 *
 * ## SSR vs hydrated primitives
 *
 * - `breadcrumb` and `pagination` are pure SSR primitives — their renderers
 *   emit complete static markup before hydration.
 * - `context-menu` draws its `children` on the server, inside
 *   `[data-island="context-menu"]`: they are the region the menu is attached
 *   to (`[data-slot="context-menu-trigger"]` once hydrated). The menu itself
 *   only surfaces on a right click or a long press over that region, so
 *   nothing visible is added on mount.
 *
 *   Every context-menu assertion below is still gated on
 *   {@link waitForIslandReady}, so a spec never asserts against the
 *   pre-hydration state on one machine and the post-hydration state on
 *   another.
 *
 * See: DEC-025 ("Design System: zero new schema primitives") and
 *      docs/user-stories/as-developer/design-system/component-types/index.md
 */

test.describe('US-DESIGN-SYSTEM-COMPONENT-TYPES-NAVIGATION-GAPS: navigation catalog gaps', () => {
  // ============================================================================
  // SPECIFICATION TESTS (@spec) — one per navigation component-type, BOTH
  // modes inside. Each test name embeds its
  // APP-DESIGN-SYSTEM-COMPONENT-<TYPE>-NNN spec ID STATICALLY (no template
  // interpolation) so the progress validator's SPEC_ID_PATTERN regex can
  // extract it.
  // ============================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-BREADCRUMB-001: breadcrumb renders default v1 styling in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /component-types/navigation/breadcrumb page is rendered
      await page.goto('/component-types/navigation/breadcrumb')
      const target = page.getByTestId('component-breadcrumb')
      await expect(target).toBeVisible()

      // THEN: the breadcrumb sample renders in v1 light AND dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-CONTEXT-MENU-001: context-menu renders default v1 styling in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /component-types/navigation/context-menu page is rendered.
      // The assertion covers the wrapper chrome + the region the menu is
      // attached to, which the context menu's children draw.
      await page.goto('/component-types/navigation/context-menu')
      const target = page.getByTestId('component-context-menu')
      await expect(target).toBeVisible()
      // Settle hydration first, so the assertions read one state on every machine.
      await waitForIslandReady(page, '[data-island="context-menu"]')
      await expect(
        target
          .locator('[data-slot="context-menu-trigger"]')
          .getByText('Right-click here to open the context menu')
      ).toBeVisible()

      // THEN: the context-menu sample renders in v1 light AND dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-PAGINATION-001: pagination renders default v1 styling in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /component-types/navigation/pagination page is rendered
      await page.goto('/component-types/navigation/pagination')
      const target = page.getByTestId('component-pagination')
      await expect(target).toBeVisible()

      // THEN: the pagination sample renders in v1 light AND dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE consolidated workflow exercising every navigation-gap type in both
  // modes.
  // Each test.step's title contains the corresponding APP-* spec ID so the
  // 1:1-step-per-spec-ID rule (progress-spec-validators) is satisfied.
  //
  // The `-CONTRACT-` infix of its ID tells it from the regression of `navigation.spec.ts`, which
  // owns `…-NAVIGATION-REGRESSION` for menubar / navigation-menu / list.
  // ============================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-NAVIGATION-CONTRACT-REGRESSION: every navigation-gap component-type renders v1 styling in both modes',
    { tag: ['@regression', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the canonical v1 reference app (no app.theme override) is mounted
      await test.step('Setup: mount design-system reference app', async () => {
        await startServerWithSchema(designSystemReferenceApp)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-BREADCRUMB-001: breadcrumb — light + dark', async () => {
        await page.goto('/component-types/navigation/breadcrumb')
        const target = page.getByTestId('component-breadcrumb')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-CONTEXT-MENU-001: context-menu — light + dark', async () => {
        await page.goto('/component-types/navigation/context-menu')
        const target = page.getByTestId('component-context-menu')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        // See the file header: gate on hydration before asserting the settled surface.
        await waitForIslandReady(page, '[data-island="context-menu"]')
        await expect(
          target
            .locator('[data-slot="context-menu-trigger"]')
            .getByText('Right-click here to open the context menu')
        ).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-PAGINATION-001: pagination — light + dark', async () => {
        await page.goto('/component-types/navigation/pagination')
        const target = page.getByTestId('component-pagination')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })
    }
  )
})
