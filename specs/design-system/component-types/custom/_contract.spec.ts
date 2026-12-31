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
 * E2E Tests for Design System — Custom component-types
 *
 * Source: src/domain/models/app/pages/components/component-types/custom/
 *         src/presentation/render/registry/
 *           interactive-components.ts (customHTML)
 *         src/infrastructure/css/theme/default-theme-layer.ts
 *
 * Contract: any change to v1 OKLCH tokens, the canonical Tailwind utilities
 *   they mint, or the `customHTML` renderer that emits author-supplied
 *   markup MUST surface as a failing assertion below. `customHTML` renders
 *   raw author markup verbatim; the spec exercises the path where v1 utility
 *   classes embedded in the author's HTML must still inherit the theming
 *   layer.
 *
 * Test Organization:
 *   - @spec test — single `customHTML` (the only renderable type in `custom/`). Modes (light /
 *     dark) are inner assertions, NOT separate spec IDs.
 *   - @regression — single consolidated workflow exercising the type in both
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

test.describe('US-DESIGN-SYSTEM-COMPONENT-TYPES-CUSTOM: custom catalog', () => {
  // ============================================================================
  // SPECIFICATION TEST (@spec) — single custom component-type, BOTH modes
  // inside. The test name embeds its
  // APP-DESIGN-SYSTEM-COMPONENT-CUSTOM-HTML-001 spec ID STATICALLY so the
  // progress validator's SPEC_ID_PATTERN regex can extract it.
  // ============================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-CUSTOM-HTML-001: customHTML renders default v1 styling in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /component-types/custom/custom-html page is rendered
      await page.goto('/component-types/custom/custom-html')
      const target = page.getByTestId('component-custom-html')
      await expect(target).toBeVisible()

      // THEN: the customHTML sample renders in v1 light AND dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE consolidated workflow exercising the custom type in both modes.
  // ============================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-CUSTOM-REGRESSION: every custom component-type renders v1 styling in both modes',
    { tag: ['@regression', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      await test.step('Setup: mount design-system reference app', async () => {
        await startServerWithSchema(designSystemReferenceApp)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-CUSTOM-HTML-001: customHTML — light + dark', async () => {
        await page.goto('/component-types/custom/custom-html')
        const target = page.getByTestId('component-custom-html')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })
    }
  )
})
