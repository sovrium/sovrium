/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, emptyAppTables } from '@/specs/fixtures'
import {
  expectBoxShadowDrawn,
  expectTokenBound,
  expectTokenValue,
} from '@/specs/fixtures/token-contract'
import type { Locator } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Design-System Theming Guarantees — Data Views (Kanban)
 *
 * Source: src/presentation/islands/kanban/kanban-board.tsx
 *         src/presentation/islands/kanban/kanban-column.tsx
 *         src/presentation/islands/kanban/kanban-card-view.tsx
 *         src/infrastructure/css/theme/default-theme-layer.ts
 *
 * These lock the cross-cutting styling guarantees for the prebuilt data-view islands (kanban,
 * timeline, calendar):
 *
 *  - ISLAND-DEFAULTS  zero-config renders styled, non-transparent column + card
 *  - ISLAND-RETHEME   an author colour reaches the migrated chrome
 *
 * Kanban hydrates standalone (`kanban` is in ISLAND_COMPONENT_TYPES), so the
 * asserted column/card are the client-rendered React island, not the SSR
 * skeleton. The column is [data-column] (`data-slot="kanban-column"`), a well
 * on the muted surface; the card is [data-card] (`data-slot="card"`), drawn on
 * the card ground and edged by a ring rather than a border.
 */

/**
 * Colour roles, `--color-*` theme variable first and the shadcn variable as fallback
 * (`specs/fixtures/token-contract.ts`).
 */
const CARD = ['--color-card', '--card'] as const

/** The width of an element's top border, read from its box rather than its style. */
const topRuleWidth = (locator: Locator): Promise<number> =>
  locator.evaluate((element) => (element as HTMLElement).clientTop)

/** Builds a Kanban app schema; `design` is spread in when provided. */
function kanbanAppSchema(design?: Record<string, unknown>) {
  return {
    name: 'island-theming-kanban',
    ...(design ? { design } : {}),
    tables: [
      {
        name: 'tasks',
        fields: [
          { name: 'title', type: 'single-line-text' },
          { name: 'status', type: 'single-select', options: ['todo', 'in-progress', 'done'] },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    pages: [
      {
        id: '1',
        name: 'board',
        path: '/',
        components: [
          {
            type: 'kanban',
            dataSource: { table: 'tasks' },
            kanbanGroupBy: { field: 'status' },
            emptyColumnMessage: 'No tasks in this column',
          },
        ],
      },
    ],
  } as const
}

const SEED_TASKS = [
  "INSERT INTO tasks (title, status) VALUES ('Design spec', 'todo')",
  "INSERT INTO tasks (title, status) VALUES ('Build feature', 'in-progress')",
  "INSERT INTO tasks (title, status) VALUES ('Ship release', 'done')",
]

/**
 * Builds a record-bound `timeline` app schema; `design` is spread in when provided.
 *
 * `timeline` is a member of ISLAND_COMPONENT_TYPES, so a timeline-only page
 * emits the hydration bundle on its own. The timeline view wrapper
 * (`[data-component="data-timeline"]`, `data-slot="timeline"`) is drawn on the
 * card surface, edged by a ring, so DEFAULTS proves it paints the card role and
 * RETHEME proves an author `card` colour reaches it. Timeline field config
 * lives inside `props`.
 */
function timelineAppSchema(design?: Record<string, unknown>) {
  return {
    name: 'island-theming-timeline',
    ...(design ? { design } : {}),
    tables: [
      {
        // Distinct id + namespaced name: this regression boots the kanban app
        // and the timeline app against one shared CI database; table-rename
        // detection matches by id, so a distinct id prevents a false
        // `tasks → timeline_projects` rename + destructive-drop abort.
        id: 7,
        name: 'timeline_projects',
        fields: [
          { name: 'name', type: 'single-line-text' },
          { name: 'start_date', type: 'date' },
          { name: 'end_date', type: 'date' },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    pages: [
      {
        id: '1',
        name: 'timeline',
        path: '/',
        components: [
          {
            type: 'timeline',
            dataSource: { table: 'timeline_projects' },
            props: {
              startField: 'start_date',
              endField: 'end_date',
              labelField: 'name',
              defaultZoom: 'month',
            },
          },
        ],
      },
    ],
  } as const
}

const SEED_TIMELINE = [
  "INSERT INTO timeline_projects (name, \"start_date\", \"end_date\") VALUES ('Website Redesign', '2026-04-01', '2026-04-21')",
  "INSERT INTO timeline_projects (name, \"start_date\", \"end_date\") VALUES ('API Migration', '2026-04-07', '2026-04-28')",
]

/**
 * Builds a calendar app schema; `design` is spread in when provided.
 *
 * `calendar` is a member of ISLAND_COMPONENT_TYPES, so a calendar-only page
 * emits the hydration bundle on its own. The calendar wrapper carries
 * `[data-component="event-calendar"]`. Calendar field config (`dateField`, etc.) lives
 * at the component top level (siblings of `props`).
 *
 * No-recolor rationale: the calendar island renders FullCalendar, which is
 * themed via `--fc-*` CSS variables, NOT Sovrium design-system role tokens
 * (`bg-primary` / `border-border`). There is therefore no Sovrium token whose
 * recolor we can assert with an exact rgb — so the calendar specs assert the
 * shell mounts, with no recolor assertion (see the calendar describe block).
 */
function calendarAppSchema(design?: Record<string, unknown>) {
  return {
    name: 'island-theming-calendar',
    ...(design ? { design } : {}),
    tables: [
      {
        // Distinct id + namespaced name: this regression boots multiple data-view
        // apps against one shared CI database; table-rename detection matches by
        // id, so a distinct id prevents a false rename + destructive-drop abort.
        id: 9,
        name: 'calendar_events',
        fields: [
          { name: 'title', type: 'single-line-text' },
          { name: 'start_date', type: 'date' },
          { name: 'end_date', type: 'date' },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    pages: [
      {
        id: '1',
        name: 'calendar',
        path: '/',
        components: [
          {
            type: 'event-calendar',
            dataSource: { table: 'calendar_events' },
            dateField: 'start_date',
            endDateField: 'end_date',
            labelField: 'title',
            defaultView: 'month',
          },
        ],
      },
    ],
  } as const
}

const SEED_CALENDAR = [
  "INSERT INTO calendar_events (title, \"start_date\", \"end_date\") VALUES ('Team Standup', '2026-04-06', '2026-04-06')",
  "INSERT INTO calendar_events (title, \"start_date\", \"end_date\") VALUES ('Sprint Review', '2026-04-17', '2026-04-17')",
]

test.describe('US-THEMING-ISLANDS-DATA-VIEWS: Data Views (Kanban) Theming Guarantees', () => {
  // ==========================================================================
  // CONTRACT — ISLAND-DEFAULTS: zero-config renders styled column + card.
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DATA-004: zero-config kanban draws each card on the card ground, edged by a ring rather than a border',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an app with NO design tokens set at all — pure zero-config
      await startServerWithSchema(kanbanAppSchema())
      await executeQuery(SEED_TASKS)

      // WHEN: the board renders the kanban island
      await page.goto('/')
      const board = page.locator('[data-component="kanban"]')
      await expect(board).toBeVisible()

      const column = page.locator('[data-column]').first()
      await expect(column).toBeVisible()

      const card = page.locator('[data-card]').first()
      await expect(card).toBeVisible()
      await expect(card).toContainText('Design spec')

      // Gate computed-style reads on island hydration. `toBeVisible()` only waits
      // for DOM attachment, not for the React mount that resolves CSS variables;
      // `island-client.tsx` sets `data-island-ready="true"` after the lazy chunk
      // resolves + Component commits (see DEFAULTS-007 below for full rationale).
      await page.locator('[data-island="kanban"][data-island-ready]').waitFor({ timeout: 15_000 })

      // THEN: the column is the board's column well, and the card a Card
      await expect(column).toHaveAttribute('data-slot', 'kanban-column')
      await expect(card).toHaveAttribute('data-slot', 'card')

      // AND: the card is painted on the card ground
      await expectTokenBound(card, 'background-color', CARD, { timeout: 15_000 })

      // AND: its edge is a ring, as shadcn/ui's Card draws it, not a border
      await expectBoxShadowDrawn(card, true)
      expect(await topRuleWidth(card)).toBe(0)
    }
  )

  // ==========================================================================
  // CONTRACT — ISLAND-RETHEME: an author border token reaches the card chrome.
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DATA-006: an author card colour recolors the kanban card surface',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a theme with an explicit author `card` colour
      await startServerWithSchema(
        kanbanAppSchema({ colors: { primary: '#7c3aed', card: '#fdf4ff' } })
      )
      await executeQuery(SEED_TASKS)

      // WHEN: the board renders the kanban island
      await page.goto('/')
      const card = page.locator('[data-card]').first()
      await expect(card).toBeVisible()
      // Gate on hydration before reading computed styles (see DEFAULTS-007 below).
      await page.locator('[data-island="kanban"][data-island-ready]').waitFor({ timeout: 15_000 })

      // THEN: the author card colour reached the card role on the card, and
      // the card paints that role as its ground
      await expectTokenValue(card, CARD, '#fdf4ff')
      await expectTokenBound(card, 'background-color', CARD)
    }
  )
})

// ============================================================================
// Timeline
//
// The timeline view wrapper `[data-component="data-timeline"]`, named
// `data-slot="timeline"`, is drawn on shadcn/ui's card surface: the card
// ground, edged by a ring rather than a border. DEFAULTS proves zero-config
// paints the card role and draws the ring; RETHEME proves an author `card`
// colour reaches the surface.
// `timeline` is in ISLAND_COMPONENT_TYPES, so the asserted wrapper is the
// client-rendered React island, not the SSR skeleton.
//
// The two markers below deliberately disagree. `data-island` carries the registry key, so the
// hydration gate reads `[data-island="timeline"]`; the SURFACE is spelled `data-timeline`, so the
// chrome assertions read `[data-component="data-timeline"]`. Aligning them would repoint the chrome
// assertion at an element that carries none of the classes under test.
// ============================================================================

test.describe('US-THEMING-ISLANDS-DATA-VIEWS: Data Views (Timeline) Theming Guarantees', () => {
  // ==========================================================================
  // CONTRACT — ISLAND-DEFAULTS: zero-config renders a styled timeline surface.
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DATA-005: zero-config timeline renders on the card surface, edged by a faint ring rather than a border',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an app with NO design tokens set at all — pure zero-config
      await startServerWithSchema(timelineAppSchema())
      await executeQuery(SEED_TIMELINE)

      // WHEN: the page renders the timeline island
      await page.goto('/')
      const timeline = page.locator('[data-component="data-timeline"]')
      await expect(timeline).toBeVisible()
      // Gate computed-style reads on island hydration. `toBeVisible()` only waits
      // for DOM attachment, not for the React mount that resolves CSS variables;
      // `island-client.tsx` sets `data-island-ready="true"` after mount.
      await page.locator('[data-island="timeline"][data-island-ready]').waitFor({ timeout: 15_000 })

      // THEN: the wrapper is the timeline part, painted on the card ground
      await expect(timeline).toHaveAttribute('data-slot', 'timeline')
      await expectTokenBound(timeline, 'background-color', CARD, { timeout: 15_000 })

      // AND: its edge is a ring, as shadcn/ui's Card draws it, not a border
      await expectBoxShadowDrawn(timeline, true)
      expect(await topRuleWidth(timeline)).toBe(0)
    }
  )

  // ==========================================================================
  // CONTRACT — ISLAND-RETHEME: an author card colour reaches the timeline surface.
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DATA-007: an author card colour recolors the timeline surface',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a theme with an explicit author `card` colour
      await startServerWithSchema(
        timelineAppSchema({ colors: { primary: '#7c3aed', card: '#f5f3ff' } })
      )
      await executeQuery(SEED_TIMELINE)

      // WHEN: the page renders the timeline island
      await page.goto('/')
      const timeline = page.locator('[data-slot="timeline"]')
      await expect(timeline).toBeVisible()
      // Gate on hydration before reading computed styles (see DATA-005 above).
      await page.locator('[data-island="timeline"][data-island-ready]').waitFor({ timeout: 15_000 })

      // THEN: the author card colour reached the card role on the timeline, and
      // the timeline paints that role as its ground
      await expectTokenValue(timeline, CARD, '#f5f3ff')
      await expectTokenBound(timeline, 'background-color', CARD)
    }
  )
})

// ============================================================================
// Calendar
//
// NO RECOLOR ASSERTION: the calendar island renders FullCalendar, themed via
// `--fc-*` CSS variables rather than Sovrium design-system role tokens
// (`bg-primary` / `border-border`). There is therefore no Sovrium token whose
// recolor resolves to a single author hex, so these specs assert the styled
// FullCalendar shell mounts — unlike kanban / timeline, whose chrome carries
// `border-border`. `calendar` is in
// ISLAND_COMPONENT_TYPES, so the asserted wrapper is the client-rendered React
// island, not the SSR skeleton.
// ============================================================================

test.describe('US-THEMING-ISLANDS-DATA-VIEWS: Data Views (Calendar) Theming Guarantees', () => {
  // ==========================================================================
  // CONTRACT — ISLAND-DEFAULTS: zero-config renders a styled FullCalendar shell.
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DATA-003: zero-config calendar renders a styled FullCalendar shell',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an app with NO design tokens set at all — pure zero-config
      await startServerWithSchema(calendarAppSchema())
      await executeQuery(SEED_CALENDAR)

      // WHEN: the page renders the calendar island. The hydrated FullCalendar
      // view wrapper is `[data-component="event-calendar"][data-view]` (the island
      // marker also carries `data-component="event-calendar"`, so scope to `[data-view]`
      // — only the hydrated inner view carries it).
      await page.goto('/')
      const calendar = page.locator('[data-component="event-calendar"][data-view]')
      await expect(calendar).toBeVisible()

      // THEN: the hydrated FullCalendar shell renders — the grid root (`.fc`) only
      // exists once the island hydrates and FullCalendar mounts, so waiting for it
      // confirms a real, styled render. (FullCalendar is themed via `--fc-*`
      // variables, not Sovrium role tokens, so there is no recolor assertion.)
      await calendar.locator('.fc').first().waitFor({ state: 'visible', timeout: 15_000 })
    }
  )
})

// ============================================================================
// @regression — combined kanban (data-views) theming workflow.
// Consolidates every @spec contract in this file as a test.step() section.
// ============================================================================

test.describe('US-THEMING-ISLANDS-DATA-VIEWS: Data Views Theming Regression', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DATA-VIEWS-REGRESSION: zero-config and author-token kanban surfaces stay styled',
    { tag: ['@regression', '@domain:theme'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      await test.step('APP-DESIGN-SYSTEM-COMPONENT-DATA-004: zero-config kanban draws each card on the card ground, edged by a ring', async () => {
        await startServerWithSchema(kanbanAppSchema())
        await executeQuery(SEED_TASKS)
        await page.goto('/')
        const column = page.locator('[data-column]').first()
        const card = page.locator('[data-card]').first()
        await expect(column).toBeVisible()
        await expect(card).toBeVisible()
        // Gate on hydration before reading computed styles (see DEFAULTS-007 @spec above).
        await page.locator('[data-island="kanban"][data-island-ready]').waitFor({ timeout: 15_000 })
        await expect(column).toHaveAttribute('data-slot', 'kanban-column')
        await expectTokenBound(card, 'background-color', CARD, { timeout: 15_000 })
        await expectBoxShadowDrawn(card, true, { timeout: 15_000 })
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-DATA-006: an author card colour recolors the kanban card surface', async () => {
        await emptyAppTables(executeQuery)
        await startServerWithSchema(
          kanbanAppSchema({ colors: { primary: '#7c3aed', card: '#fdf4ff' } })
        )
        await executeQuery(SEED_TASKS)
        await page.goto('/')
        const card = page.locator('[data-card]').first()
        await expect(card).toBeVisible()
        // Gate on hydration before reading computed styles (see DEFAULTS-007 @spec above).
        await page.locator('[data-island="kanban"][data-island-ready]').waitFor({ timeout: 15_000 })
        await expectTokenValue(card, CARD, '#fdf4ff', { timeout: 15_000 })
        await expectTokenBound(card, 'background-color', CARD, { timeout: 15_000 })
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-DATA-005: zero-config timeline renders on the card surface, edged by a ring', async () => {
        await emptyAppTables(executeQuery)
        await startServerWithSchema(timelineAppSchema())
        await executeQuery(SEED_TIMELINE)
        await page.goto('/')
        const timeline = page.locator('[data-component="data-timeline"]')
        await expect(timeline).toBeVisible()
        await expect(timeline).toHaveAttribute('data-slot', 'timeline')
        // Polled on the exact element asserted (inside the helper), not gated on
        // the outer host's ready signal, which can fire before the inner
        // element's styles are recalculated.
        await expectTokenBound(timeline, 'background-color', CARD, { timeout: 15_000 })
        await expectBoxShadowDrawn(timeline, true, { timeout: 15_000 })
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-DATA-007: an author card colour recolors the timeline surface', async () => {
        await emptyAppTables(executeQuery)
        await startServerWithSchema(
          timelineAppSchema({ colors: { primary: '#7c3aed', card: '#f5f3ff' } })
        )
        await executeQuery(SEED_TIMELINE)
        await page.goto('/')
        const timeline = page.locator('[data-slot="timeline"]')
        await expect(timeline).toBeVisible()
        await expectTokenValue(timeline, CARD, '#f5f3ff', { timeout: 15_000 })
        await expectTokenBound(timeline, 'background-color', CARD, { timeout: 15_000 })
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-DATA-003: zero-config calendar renders a styled FullCalendar shell', async () => {
        await emptyAppTables(executeQuery)
        await startServerWithSchema(calendarAppSchema())
        await executeQuery(SEED_CALENDAR)
        await page.goto('/')
        const calendar = page.locator('[data-component="event-calendar"][data-view]')
        await expect(calendar).toBeVisible()
        await calendar.locator('.fc').first().waitFor({ state: 'visible', timeout: 15_000 })
      })
    }
  )
})
