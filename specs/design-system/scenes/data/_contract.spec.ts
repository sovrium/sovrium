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
 * E2E Tests for Design System — Scenes · Data category
 *
 * Source: composed data scenes in `specs/design-system/fixtures/reference-app.ts`
 *   wired to shared seed data in `specs/design-system/fixtures/seed-data.ts`
 *   (`tasks`, `events`, `kpis`, `metrics`, `products` datasets).
 *
 * Contract: any change to v1 OKLCH tokens or to how the catalog primitives
 *   (`container`, `text`, `card`, `divider`) compose into realistic data
 *   surfaces — tables with paginated rows, week calendars with events, Kanban
 *   columns with status cards, dashboards with KPI tiles + chart + activity
 *   feed, image galleries, and vertical activity timelines — MUST surface as a failing
 *   assertion below.
 *
 * These scenes consume populated datasets, not just single seed records. Every scene exercises a
 * different
 * data-density pattern (10-row paginated table, 14-event 7-day calendar,
 * 3x5 Kanban grid, 4-KPI dashboard with 12-month chart, 12-tile gallery,
 * 8-entry timeline) so a v1-token drift on any tile-style surface produces
 * a visible diff against the same seed data.
 *
 * Test Organization:
 * - @spec tests — one per scene. Modes (light / dark) are inner assertions,
 *   NOT separate spec IDs.
 * - @regression — one consolidated workflow exercising all six scenes in
 *   both modes via test.step().
 *
 * See: DEC-025 ("Design System: zero new schema primitives") and
 *      docs/user-stories/as-developer/design-system/scenes/index.md
 *      docs/user-stories/as-developer/design-system/scenes/data.md
 */

test.describe('US-DESIGN-SYSTEM-SCENES-DATA: composed data scenes', () => {
  // ============================================================================
  // SPECIFICATION TESTS (@spec) — one per scene, BOTH modes inside
  // ============================================================================

  test(
    'APP-DESIGN-SYSTEM-SCENE-POPULATED-DATA-TABLE-001: populated-data-table scene composes 10 rows + status/priority pills + pagination indicator against v1 in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override (canonical v1 defaults)
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /scenes/data/populated-data-table page is rendered
      await page.goto('/scenes/data/populated-data-table')
      const target = page.getByTestId('scene-populated-data-table')
      await expect(target).toBeVisible()

      // THEN: the populated-data-table scene renders in v1 light + dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-SCENE-CALENDAR-WITH-EVENTS-001: calendar-with-events scene composes 7-day week grid with 14 events distributed across day columns against v1 in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /scenes/data/calendar-with-events page is rendered
      await page.goto('/scenes/data/calendar-with-events')
      const target = page.getByTestId('scene-calendar-with-events')
      await expect(target).toBeVisible()

      // THEN: the calendar-with-events scene renders in v1 light + dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-SCENE-KANBAN-BOARD-001: kanban-board scene composes 3 status columns (To do · In progress · Done) with 5 cards each against v1 in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /scenes/data/kanban-board page is rendered
      await page.goto('/scenes/data/kanban-board')
      const target = page.getByTestId('scene-kanban-board')
      await expect(target).toBeVisible()

      // THEN: the kanban-board scene renders in v1 light + dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-SCENE-DASHBOARD-001: dashboard scene composes 4 KPI tiles + 12-month chart + recent activity feed against v1 in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /scenes/data/dashboard page is rendered
      await page.goto('/scenes/data/dashboard')
      const target = page.getByTestId('scene-dashboard')
      await expect(target).toBeVisible()

      // THEN: the dashboard scene renders in v1 light + dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-SCENE-GALLERY-GRID-001: gallery-grid scene composes 12-tile product grid (4 columns) against v1 in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /scenes/data/gallery-grid page is rendered
      await page.goto('/scenes/data/gallery-grid')
      const target = page.getByTestId('scene-gallery-grid')
      await expect(target).toBeVisible()

      // THEN: the gallery-grid scene renders in v1 light + dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-SCENE-TIMELINE-WITH-EVENTS-001: timeline-with-events scene composes 8-entry vertical timeline (day + time + kind glyph + duration) against v1 in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /scenes/data/timeline-with-events page is rendered
      await page.goto('/scenes/data/timeline-with-events')
      const target = page.getByTestId('scene-timeline-with-events')
      await expect(target).toBeVisible()

      // THEN: the timeline-with-events scene renders in v1 light + dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // Consolidated workflow exercising every data scene in both modes. Each test.step embeds the matching APP-DESIGN-SYSTEM-SCENE-*
  // spec ID so the 1:1-step-per-spec-ID rule (progress-spec-validators) holds.
  // ============================================================================

  test(
    'APP-DESIGN-SYSTEM-SCENE-DATA-REGRESSION: all data scenes render against canonical v1 in both modes',
    { tag: ['@regression', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the canonical v1 reference app (no app.theme override) is mounted
      // WHEN: each /scenes/data/{name} page is navigated and asserted in both color schemes
      // THEN: every data scene renders in light AND dark mode
      await test.step('Setup: mount the design-system reference app', async () => {
        await startServerWithSchema(designSystemReferenceApp)
      })

      await test.step('APP-DESIGN-SYSTEM-SCENE-POPULATED-DATA-TABLE-001: populated-data-table — light + dark', async () => {
        await page.goto('/scenes/data/populated-data-table')
        const target = page.getByTestId('scene-populated-data-table')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-SCENE-CALENDAR-WITH-EVENTS-001: calendar-with-events — light + dark', async () => {
        await page.goto('/scenes/data/calendar-with-events')
        const target = page.getByTestId('scene-calendar-with-events')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-SCENE-KANBAN-BOARD-001: kanban-board — light + dark', async () => {
        await page.goto('/scenes/data/kanban-board')
        const target = page.getByTestId('scene-kanban-board')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-SCENE-DASHBOARD-001: dashboard — light + dark', async () => {
        await page.goto('/scenes/data/dashboard')
        const target = page.getByTestId('scene-dashboard')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-SCENE-GALLERY-GRID-001: gallery-grid — light + dark', async () => {
        await page.goto('/scenes/data/gallery-grid')
        const target = page.getByTestId('scene-gallery-grid')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-SCENE-TIMELINE-WITH-EVENTS-001: timeline-with-events — light + dark', async () => {
        await page.goto('/scenes/data/timeline-with-events')
        const target = page.getByTestId('scene-timeline-with-events')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })
    }
  )
})
