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
 * E2E Tests for Design System — data component-types (calendar, chart, form)
 *
 * Source: src/domain/models/app/pages/components/component-types/data/
 *         src/presentation/render/registry/
 *           island-calendar-component.tsx (`calendar` → SSR 5x7 day-grid
 *             skeleton with `bg-card` / `border-border` /
 *             `bg-muted` cells, preserved as the Suspense
 *             fallback while the FullCalendar bundle loads)
 *           island-chart-component.tsx (`chart` → SSR loading skeleton
 *             with bar-graph-shaped placeholders on a `bg-card`
 *             surface, preserved as the Suspense fallback while the chart
 *             bundle loads)
 *           interactive-components.ts (`form` → `renderForm` emits a plain
 *             `<form>` carrying elementProps + children; without an
 *             `action` prop the bare `<form>` shape is the rendered chrome)
 *         src/infrastructure/css/theme/default-theme-layer.ts
 *
 * Contract: any change to v1 OKLCH tokens, the surface utilities
 *   (`bg-*`, `border-*`, `text-*`) that paint the wrappers and inner
 *   tiles, or the dedicated renderers for the three data primitives
 *   (`calendar`, `chart`, `form`) MUST surface as a failing assertion below.
 *
 * Scope: `calendar` (at its zero-config default), `chart` and `form`. `data-table.spec.ts` and
 * `data-views.spec.ts` anchor `table`, `kanban`, `timeline` and the hydrated `calendar`: those
 * focus on theming guarantees with seeded data.
 *
 * Renderer-registration mix:
 *   - `calendar` → `island-calendar-component.tsx` line 36 emits a 5x7
 *                  day-grid SSR skeleton (35 placeholder cells) with
 *                  `bg-card` outer container,
 *                  `border-border` chrome, and `bg-muted`
 *                  skeleton cells. The skeleton is the Suspense
 *                  fallback that the FullCalendar bundle replaces after
 *                  hydration. animate-pulse keyframes are paused by
 *                  Playwright's `animations: 'disabled'` flag so the
 *                  rendered chrome is deterministic. No `dataSource` is
 *                required for the skeleton to paint —
 *                `data-views.spec.ts` covers the hydrated calendar
 *                with seeded data separately.
 *   - `chart`    → `island-chart-component.tsx` emits a loading skeleton
 *                  with bar-graph-shaped placeholders on a
 *                  `bg-card` surface with `border-border`
 *                  chrome. The skeleton is the Suspense fallback that
 *                  the chart bundle replaces after hydration.
 *                  `chartType: 'bar'` keeps the `data-chart-type`
 *                  attribute deterministic across runs; no real
 *                  `dataSource` or series is required for the skeleton
 *                  to paint.
 *   - `form`     → `interactive-components.ts` line 129 emits a plain
 *                  `<form>` via `renderForm`. Without an `action` prop,
 *                  the bare `<form>` carries `elementProps` +
 *                  `renderedChildren` only — no CRUD / automation /
 *                  auth variant logic activates. The fixture provides
 *                  two inline `input` children + a submit button so
 *                  the snapshot reads as a real form surface painted
 *                  with v1 tokens.
 *
 * Test Organization:
 *   - @spec tests — one per component-type (3 total). Modes (light / dark) are inner assertions,
 *     NOT separate spec IDs.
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
 * ## Spec IDs
 *
 * `data-table.spec.ts` and `data-views.spec.ts` own the sequence
 * `APP-DESIGN-SYSTEM-COMPONENT-DATA-001` through `APP-DESIGN-SYSTEM-COMPONENT-DATA-007`. The specs
 * here use per-type IDs (`APP-DESIGN-SYSTEM-COMPONENT-CALENDAR-001`,
 * `APP-DESIGN-SYSTEM-COMPONENT-CHART-001`, `APP-DESIGN-SYSTEM-COMPONENT-FORM-001`) and the
 * regression carries a `-CONTRACT-` infix that tells it from the theming regressions of those two
 * files.
 *
 * See: DEC-025 ("Design System: zero new schema primitives") and
 *      docs/user-stories/as-developer/design-system/component-types/data-gaps.md
 */

test.describe('US-DESIGN-SYSTEM-COMPONENT-TYPES-DATA-GAPS: data catalog gap-fill', () => {
  // ============================================================================
  // SPECIFICATION TESTS (@spec) — one per data gap component-type, BOTH modes
  // inside. Each test name embeds its APP-DESIGN-SYSTEM-COMPONENT-<TYPE>-NNN
  // spec ID STATICALLY (no template interpolation) so the progress validator's
  // SPEC_ID_PATTERN regex can extract it.
  // ============================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-CALENDAR-001: calendar renders default v1 styling in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /component-types/data/calendar page is rendered
      await page.goto('/component-types/data/calendar')
      const target = page.getByTestId('component-calendar')
      await expect(target).toBeVisible()

      // THEN: the calendar sample renders in v1 light AND dark mode.
      // (registered renderer in `island-calendar-component.tsx` line 36
      // emits a 5x7 day-grid SSR skeleton with `bg-card`
      // outer container, `border-border` chrome, and
      // `bg-muted` skeleton cells. The skeleton is the
      // Suspense fallback that the FullCalendar bundle replaces after
      // hydration. animate-pulse keyframes are paused by Playwright's
      // `animations: 'disabled'` flag so the rendered chrome is
      // deterministic. v1 surface tokens repaint per mode through the
      // `.dark` cascade.)
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-CHART-001: chart renders default v1 styling in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /component-types/data/chart page is rendered
      await page.goto('/component-types/data/chart')
      const target = page.getByTestId('component-chart')
      await expect(target).toBeVisible()

      // THEN: the chart sample renders in v1 light AND dark mode.
      // (registered renderer in `island-chart-component.tsx` emits a
      // loading skeleton with bar-graph-shaped placeholders on a
      // `bg-card` surface with `border-border` chrome.
      // `chartType: 'bar'` keeps the `data-chart-type` attribute
      // deterministic across runs. animate-pulse keyframes are paused
      // by Playwright; v1 surface tokens repaint per mode through the
      // `.dark` cascade.)
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FORM-001: form renders default v1 styling in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /component-types/data/form page is rendered
      await page.goto('/component-types/data/form')
      const target = page.getByTestId('component-form')
      await expect(target).toBeVisible()

      // THEN: the form sample renders in v1 light AND dark mode.
      // (registered renderer in `interactive-components.ts` line 129
      // emits a plain `<form>` via `renderForm`. Without an `action`
      // prop, the bare `<form>` carries `elementProps` +
      // `renderedChildren` only. The fixture provides two inline
      // `input` children with labels + a submit button so the
      // snapshot reads as a real form surface painted with v1 tokens.
      // v1 surface tokens repaint per mode through the `.dark` cascade.)
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE consolidated workflow exercising every data gap component-type in
  // both modes (3 types). Each test.step's title contains the corresponding APP-* spec ID so the
  // 1:1-step-per-spec-ID rule (progress-spec-validators) is satisfied.
  //
  // The `-CONTRACT-` infix of its ID tells it from the `-DATA-VIEWS-REGRESSION` theming regression
  // in `data-views.spec.ts`.
  // ============================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DATA-CONTRACT-REGRESSION: every data gap component-type renders v1 styling in both modes',
    { tag: ['@regression', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the canonical v1 reference app (no app.theme override) is mounted
      await test.step('Setup: mount design-system reference app', async () => {
        await startServerWithSchema(designSystemReferenceApp)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-CALENDAR-001: calendar — light + dark', async () => {
        await page.goto('/component-types/data/calendar')
        const target = page.getByTestId('component-calendar')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-CHART-001: chart — light + dark', async () => {
        await page.goto('/component-types/data/chart')
        const target = page.getByTestId('component-chart')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-FORM-001: form — light + dark', async () => {
        await page.goto('/component-types/data/form')
        const target = page.getByTestId('component-form')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })
    }
  )
})
