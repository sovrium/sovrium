/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the kanban board's SECOND grouping axis — swimlanes.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-kanban/swimlanes.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-KANBAN-SWIMLANES
 *
 * `kanbanGroupBy` places a card horizontally (which column). `swimlanes` places
 * it vertically (which lane). Declaring both turns the board from a row of
 * columns into a grid, and every card sits at the intersection of its two field
 * values.
 *
 * SWIMLANE-011 is the control: a board with no `swimlanes` key is a flat column list, so a lane
 * axis that quietly re-shapes the single-axis board fails there.
 *
 * DOM CONTRACT THIS FILE DEFINES (the lane axis mirrors the column axis):
 *   - `[data-swimlane="<value>"]`  one element per lane, keyed by lane value
 *   - a lane heading, resolvable with `getByRole('heading', { name })`
 *   - a disclosure `button` per lane carrying `aria-expanded`
 *   - `[data-swimlane="X"] [data-column="Y"]` the cell at the intersection
 *
 * These boards declare no `auth`, so table permissions are open and
 * `executeQuery` seeds directly — the same setup `data-kanban.spec.ts` uses for
 * its drag scenarios, which keeps drag PERMISSION (APP-PAGES-KANBAN-010) out of
 * a file about drag GEOMETRY.
 */

const KANBAN_MARKER = '[data-component="kanban"]'

/**
 * The two-axis board: `status` across (3 columns), `team` down (3 lanes).
 *
 * `Support` is declared on the field but seeded with no record in most tests, so
 * it is the empty-lane probe for SWIMLANE-005. Both axes are plain
 * single-selects, which keeps the colored-option path (`colored-select-group-by.
 * spec.ts`) out of this file.
 */
const twoAxisApp = {
  name: 'kanban-swimlanes-app',
  tables: [
    {
      name: 'tasks',
      fields: [
        { name: 'title', type: 'single-line-text' as const },
        {
          name: 'status',
          type: 'single-select' as const,
          options: ['Todo', 'Doing', 'Done'],
          default: 'Todo',
        },
        {
          name: 'team',
          type: 'single-select' as const,
          options: ['Platform', 'Growth', 'Support'],
          default: 'Platform',
        },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: '1',
      name: 'board',
      path: '/board',
      meta: { lang: 'en-US', title: 'Task board', description: 'Two-axis task board' },
      components: [
        {
          type: 'kanban' as const,
          dataSource: { table: 'tasks' },
          kanbanGroupBy: { field: 'status' },
          swimlanes: { field: 'team' },
          emptyColumnMessage: 'No tasks here',
          drag: {
            enabled: true,
          },
          card: {
            children: [
              {
                type: 'single-line-text' as const,
                element: 'h4' as const,
                content: '$record.title',
              },
            ],
          },
        },
      ],
    },
  ],
} as const

/** The same board with empty lanes suppressed — the `showEmpty: false` probe. */
const hiddenEmptyLanesApp = {
  ...twoAxisApp,
  name: 'kanban-swimlanes-hide-empty-app',
  pages: [
    {
      ...twoAxisApp.pages[0],
      components: [
        {
          ...twoAxisApp.pages[0].components[0],
          swimlanes: { field: 'team', showEmpty: false },
        },
      ],
    },
  ],
} as const

/** The same board opening with one lane already closed. */
const collapsedLaneApp = {
  ...twoAxisApp,
  name: 'kanban-swimlanes-collapsed-app',
  pages: [
    {
      ...twoAxisApp.pages[0],
      components: [
        {
          ...twoAxisApp.pages[0].components[0],
          swimlanes: { field: 'team', collapsed: ['Support'] },
        },
      ],
    },
  ],
} as const

/**
 * The CONTROL board: one axis only.
 *
 * Identical to `twoAxisApp` but for the absent `swimlanes` key, so any difference between the two
 * boards is the effect of one config line rather than of two whole configs.
 */
const singleAxisApp = {
  ...twoAxisApp,
  name: 'kanban-no-swimlanes-app',
  pages: [
    {
      ...twoAxisApp.pages[0],
      path: '/flat',
      components: [
        {
          type: 'kanban' as const,
          dataSource: { table: 'tasks' },
          kanbanGroupBy: { field: 'status' },
          emptyColumnMessage: 'No tasks here',
          card: {
            children: [
              {
                type: 'single-line-text' as const,
                element: 'h4' as const,
                content: '$record.title',
              },
            ],
          },
        },
      ],
    },
  ],
} as const

/**
 * ONE app carrying BOTH boards — the collapsed two-axis board at `/board` and
 * the single-axis control at `/flat` — so the @regression can walk the lane axis
 * AND re-check the control in a single boot, with no destructive re-migration
 * between them. The same shape `colored-select-group-by.spec.ts` uses.
 */
const swimlanesRegressionApp = {
  name: 'kanban-swimlanes-regression-app',
  tables: twoAxisApp.tables,
  pages: [collapsedLaneApp.pages[0], { ...singleAxisApp.pages[0], id: '2', name: 'flat-board' }],
} as const

/** Seeds covering every (status, team) pair the assertions below reach for. */
const SEED_ROWS = [
  "INSERT INTO tasks (title, status, team) VALUES ('Ship the parser', 'Todo', 'Platform')",
  "INSERT INTO tasks (title, status, team) VALUES ('Tune the cache', 'Doing', 'Platform')",
  "INSERT INTO tasks (title, status, team) VALUES ('Draft the launch post', 'Todo', 'Growth')",
  "INSERT INTO tasks (title, status, team) VALUES ('Run the webinar', 'Done', 'Growth')",
]

test.describe('US-PAGES-DATA-COMPONENTS-DATA-KANBAN-SWIMLANES: kanban swimlanes', () => {
  // ==========================================================================
  // @spec tests — the lane axis
  // ==========================================================================

  test(
    'APP-PAGES-KANBAN-SWIMLANE-001: swimlanes.field draws one lane per declared option, in the field’s own order',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a board grouped by `status` across and `team` down, with records
      // seeded in the Platform and Growth teams only
      await startServerWithSchema(twoAxisApp)
      await executeQuery(SEED_ROWS)

      // WHEN: the board loads
      await page.goto('/board')
      await expect(page.locator(KANBAN_MARKER)).toBeVisible()

      // THEN: three lanes render — one per DECLARED `team` option, including
      // `Support`, which no record uses. Their top-to-bottom order is the
      // field's option order, not first-appearance in the data (which would put
      // Platform, Growth and no Support at all).
      const lanes = page.locator(`${KANBAN_MARKER} [data-swimlane]`)
      await expect(lanes).toHaveCount(3)
      await expect(lanes.nth(0)).toHaveAttribute('data-swimlane', 'Platform')
      await expect(lanes.nth(1)).toHaveAttribute('data-swimlane', 'Growth')
      await expect(lanes.nth(2)).toHaveAttribute('data-swimlane', 'Support')
      await expect(page.getByRole('heading', { name: 'Growth' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-KANBAN-SWIMLANE-002: a card is placed by BOTH axes — its column value and its lane value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: four records spanning both axes
      await startServerWithSchema(twoAxisApp)
      await executeQuery(SEED_ROWS)

      // WHEN: the board loads
      await page.goto('/board')
      await expect(page.locator(KANBAN_MARKER)).toBeVisible()

      // THEN: each card sits in the one cell its two field values name. The
      // negative half is what makes this test about the INTERSECTION rather than
      // about either axis alone: 'Ship the parser' and 'Draft the launch post'
      // share a column, so a board that read only `status` would put both in
      // both places.
      const platformTodo = page.locator('[data-swimlane="Platform"] [data-column="Todo"]')
      const growthTodo = page.locator('[data-swimlane="Growth"] [data-column="Todo"]')
      await expect(platformTodo).toContainText('Ship the parser')
      await expect(platformTodo).not.toContainText('Draft the launch post')
      await expect(growthTodo).toContainText('Draft the launch post')
      await expect(growthTodo).not.toContainText('Ship the parser')

      // AND: the other two records land in their own cells, so no lane is a
      // catch-all that happens to hold everything.
      await expect(page.locator('[data-swimlane="Platform"] [data-column="Doing"]')).toContainText(
        'Tune the cache'
      )
      await expect(page.locator('[data-swimlane="Growth"] [data-column="Done"]')).toContainText(
        'Run the webinar'
      )
    }
  )

  test(
    'APP-PAGES-KANBAN-SWIMLANE-003: every lane draws the full column set, so the columns line up across lanes',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a board whose Platform team has no `Done` task and whose Growth
      // team has no `Doing` task — the case where a per-lane column set would
      // differ from lane to lane
      await startServerWithSchema(twoAxisApp)
      await executeQuery(SEED_ROWS)

      // WHEN: the board loads
      await page.goto('/board')
      await expect(page.locator(KANBAN_MARKER)).toBeVisible()

      // THEN: each lane renders all three columns regardless of what it holds.
      // A board is read down a column as much as along a lane, so a lane that
      // dropped its empty columns would shift every column right of the gap and
      // break the vertical read.
      for (const lane of ['Platform', 'Growth', 'Support']) {
        await expect(page.locator(`[data-swimlane="${lane}"] [data-column]`)).toHaveCount(3)
      }

      // AND: the cell that is genuinely empty says so: `emptyColumnMessage`, one level deeper.
      await expect(page.locator('[data-swimlane="Platform"] [data-column="Done"]')).toContainText(
        'No tasks here'
      )
    }
  )

  test(
    'APP-PAGES-KANBAN-SWIMLANE-004: records whose lane field is empty collect in one Uncategorized lane',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: two records with no team, alongside one that has a team
      await startServerWithSchema(twoAxisApp)
      await executeQuery([
        "INSERT INTO tasks (title, status, team) VALUES ('Ship the parser', 'Todo', 'Platform')",
        "INSERT INTO tasks (title, status, team) VALUES ('Unowned chore', 'Todo', NULL)",
        "INSERT INTO tasks (title, status, team) VALUES ('Orphan bug', 'Doing', NULL)",
      ])

      // WHEN: the board loads
      await page.goto('/board')
      await expect(page.locator(KANBAN_MARKER)).toBeVisible()

      // THEN: both team-less records appear together in a single `Uncategorized`
      // lane — the same bucket `groupRecords` already gives a column-less record,
      // so neither axis can make a record disappear off the board.
      const uncategorized = page.locator('[data-swimlane="Uncategorized"]')
      await expect(uncategorized).toHaveCount(1)
      await expect(uncategorized.locator('[data-column="Todo"]')).toContainText('Unowned chore')
      await expect(uncategorized.locator('[data-column="Doing"]')).toContainText('Orphan bug')

      // AND: the record that HAS a team is not swept into it.
      await expect(uncategorized).not.toContainText('Ship the parser')
    }
  )

  test(
    'APP-PAGES-KANBAN-SWIMLANE-005: showEmpty:false drops a declared lane holding no records',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the same four records, on a board that suppresses empty lanes
      await startServerWithSchema(hiddenEmptyLanesApp)
      await executeQuery(SEED_ROWS)

      // WHEN: the board loads
      await page.goto('/board')
      await expect(page.locator(KANBAN_MARKER)).toBeVisible()

      // THEN: only the two populated lanes draw. `Support` is still a declared
      // option — SWIMLANE-001 proves it renders by default — so its absence here
      // is `showEmpty: false` and nothing else.
      await expect(page.locator(`${KANBAN_MARKER} [data-swimlane]`)).toHaveCount(2)
      await expect(page.locator('[data-swimlane="Platform"]')).toBeVisible()
      await expect(page.locator('[data-swimlane="Growth"]')).toBeVisible()
      await expect(page.locator('[data-swimlane="Support"]')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-KANBAN-SWIMLANE-006: dragging a card into another lane writes the lane field and leaves the column field alone',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a Platform task in the Todo column
      await startServerWithSchema(twoAxisApp)
      await executeQuery(
        "INSERT INTO tasks (title, status, team) VALUES ('Ship the parser', 'Todo', 'Platform')"
      )
      await page.goto('/board')
      await expect(page.locator('[data-swimlane="Platform"] [data-card]').first()).toBeVisible()

      // WHEN: the user drags it straight down into the Growth lane, staying in
      // the Todo column. `waitForResponse` is paired with the drop because
      // Playwright's drag returns on mouseup and does not wait for the PATCH the
      // drop handler starts.
      const card = page
        .locator('[data-swimlane="Platform"] [data-column="Todo"] [data-card]')
        .first()
      const growthTodo = page.locator('[data-swimlane="Growth"] [data-column="Todo"]')
      await Promise.all([
        page.waitForResponse(
          (res) =>
            res.request().method() === 'PATCH' && /\/api\/tables\/tasks\/records\//.test(res.url())
        ),
        card.dragTo(growthTodo),
      ])

      // THEN: the LANE field is written — a lane is a field value you set by
      // moving a card, exactly as a column is — and the column field is left
      // untouched, because the drop crossed only one axis.
      const result = await executeQuery(
        "SELECT status, team FROM tasks WHERE title = 'Ship the parser'"
      )
      expect(result.rows[0].team).toBe('Growth')
      expect(result.rows[0].status).toBe('Todo')
    }
  )

  test(
    'APP-PAGES-KANBAN-SWIMLANE-007: a drop crossing both axes writes both fields',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a Platform task in the Todo column
      await startServerWithSchema(twoAxisApp)
      await executeQuery(
        "INSERT INTO tasks (title, status, team) VALUES ('Ship the parser', 'Todo', 'Platform')"
      )
      await page.goto('/board')
      await expect(page.locator('[data-swimlane="Platform"] [data-card]').first()).toBeVisible()

      // WHEN: the user drags it diagonally — into the Growth lane AND the Done
      // column in one gesture
      const card = page
        .locator('[data-swimlane="Platform"] [data-column="Todo"] [data-card]')
        .first()
      const growthDone = page.locator('[data-swimlane="Growth"] [data-column="Done"]')
      await Promise.all([
        page.waitForResponse(
          (res) =>
            res.request().method() === 'PATCH' && /\/api\/tables\/tasks\/records\//.test(res.url())
        ),
        card.dragTo(growthDone),
      ])

      // THEN: both fields are written. One drop is one move, so it is one PATCH carrying both
      // changes, not a lane write that silently discards the column change.
      const result = await executeQuery(
        "SELECT status, team FROM tasks WHERE title = 'Ship the parser'"
      )
      expect(result.rows[0].team).toBe('Growth')
      expect(result.rows[0].status).toBe('Done')
      await expect(growthDone).toContainText('Ship the parser')
    }
  )

  test(
    'APP-PAGES-KANBAN-SWIMLANE-008: each lane header is a heading with a keyboard-reachable, labelled disclosure control',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a two-axis board
      await startServerWithSchema(twoAxisApp)
      await executeQuery(SEED_ROWS)
      await page.goto('/board')
      await expect(page.locator(KANBAN_MARKER)).toBeVisible()

      // WHEN: a screen-reader or keyboard user works down the board
      const platformLane = page.locator('[data-swimlane="Platform"]')
      const toggle = platformLane.getByRole('button', { name: /Platform/i })

      // THEN: the lane announces itself by name and states whether it is open —
      // a lane whose cards are hidden with no `aria-expanded` is a section that
      // has silently vanished for anyone not looking at it.
      await expect(page.getByRole('heading', { name: 'Platform' })).toBeVisible()
      await expect(toggle).toHaveAttribute('aria-expanded', 'true')

      // AND: the control is operable from the keyboard alone, and the state it
      // reports follows what it does.
      await toggle.focus()
      await page.keyboard.press('Enter')
      await expect(toggle).toHaveAttribute('aria-expanded', 'false')
      await expect(platformLane.locator('[data-card]')).toHaveCount(0)
      await page.keyboard.press('Enter')
      await expect(toggle).toHaveAttribute('aria-expanded', 'true')
      await expect(platformLane).toContainText('Ship the parser')
    }
  )

  test(
    'APP-PAGES-KANBAN-SWIMLANE-009: a lane named in `collapsed` opens closed and can still be expanded',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a board declaring `collapsed: ['Support']`, with a Support task
      await startServerWithSchema(collapsedLaneApp)
      await executeQuery([
        ...SEED_ROWS,
        "INSERT INTO tasks (title, status, team) VALUES ('Answer the ticket', 'Doing', 'Support')",
      ])

      // WHEN: the board loads
      await page.goto('/board')
      await expect(page.locator(KANBAN_MARKER)).toBeVisible()

      // THEN: Support is present but closed — its header still reads, its cards
      // do not. `collapsed` names a starting state, so the lane is not gone the
      // way `showEmpty: false` makes one gone (SWIMLANE-005).
      const support = page.locator('[data-swimlane="Support"]')
      await expect(support).toHaveCount(1)
      await expect(page.getByRole('heading', { name: 'Support' })).toBeVisible()
      await expect(support.locator('[data-card]')).toHaveCount(0)

      // AND: the lanes not named in `collapsed` are open, so the key selects
      // rather than collapsing everything.
      await expect(page.locator('[data-swimlane="Platform"]')).toContainText('Ship the parser')

      // AND: the reader can open it — collapsing is always reversible, which is
      // why the schema has no `collapsible` flag that could contradict this.
      await support.getByRole('button', { name: /Support/i }).click()
      await expect(support).toContainText('Answer the ticket')
    }
  )

  test(
    'APP-PAGES-KANBAN-SWIMLANE-010: a card can be moved into another lane by keyboard alone (WCAG 2.2 SC 2.5.7)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a two-axis board with one Platform task. The board registers a dnd-kit
      // KeyboardSensor (`use-kanban-sensors.ts`), so a card moves across COLUMNS by keyboard; the
      // move across LANES must not be pointer-only.
      await startServerWithSchema(twoAxisApp)
      await executeQuery(
        "INSERT INTO tasks (title, status, team) VALUES ('Ship the parser', 'Todo', 'Platform')"
      )
      await page.goto('/board')
      const card = page
        .locator('[data-swimlane="Platform"] [data-column="Todo"] [data-card]')
        .first()
      await expect(card).toBeVisible()

      // WHEN: the user picks the card up from the keyboard and moves it DOWN a lane. WCAG 2.2 SC
      // 2.5.7 (Dragging Movements) requires a keyboard or single-pointer alternative for every drag
      // and names a kanban board as its worked example, so the vertical axis owes the same
      // alternative as the horizontal one.
      //
      // ─── WHY EACH KEY WAITS FOR ITS OWN ANSWER ───────────────────────────
      //
      // A reader presses a key, sees what the board did, and then presses the
      // next one. Sending all three in a burst is a DIFFERENT gesture, and the
      // difference is not cosmetic: the confirm `Space` can overtake the move
      // `ArrowDown` it follows, because dnd-kit resolves a keyboard move
      // through a render, a passive effect and the render that effect
      // schedules (see `settled-drop-target.tsx`). A drop landing inside that
      // chain reads the cell the card STARTED in, `updatesFor` then finds no
      // axis to write, and no PATCH is ever issued — the assertion below fails
      // as a 10 s `waitForResponse` timeout rather than as a wrong lane value.
      //
      // The burst puts `ArrowDown` and `Space` a couple of milliseconds apart and can lose the move
      // on a loaded machine; at a human pace between keystrokes it does not.
      //
      // Both gates are the board's own acknowledgements, not sleeps:
      // `aria-pressed` is what dnd-kit publishes (and a screen reader
      // announces) once the card is picked up, and the drop placeholder is
      // drawn by the target cell from the `over` value the move resolved to.
      // The placeholder is the whole condition: `SettledDropTarget` publishes
      // the drop target from a LAYOUT effect, so the commit that draws the
      // placeholder is the commit that publishes it. There is nothing left to
      // wait for once it is on screen.
      const growthTodo = page.locator('[data-swimlane="Growth"] [data-column="Todo"]')

      await card.focus()
      await expect(card).toBeFocused()

      await page.keyboard.press('Space')
      await expect(card).toHaveAttribute('aria-pressed', 'true')

      await page.keyboard.press('ArrowDown')
      await expect(growthTodo.locator('[data-role="kanban-placeholder"]')).toBeVisible()

      await Promise.all([
        page.waitForResponse(
          (res) =>
            res.request().method() === 'PATCH' && /\/api\/tables\/tasks\/records\//.test(res.url())
        ),
        page.keyboard.press('Space'),
      ])

      // THEN: the lane field is written, exactly as the pointer drop in
      // SWIMLANE-006 writes it — same outcome, no pointer.
      const result = await executeQuery(
        "SELECT status, team FROM tasks WHERE title = 'Ship the parser'"
      )
      expect(result.rows[0].team).toBe('Growth')
      expect(result.rows[0].status).toBe('Todo')
      await expect(page.locator('[data-swimlane="Growth"] [data-column="Todo"]')).toContainText(
        'Ship the parser'
      )
    }
  )

  // --------------------------------------------------------------------------
  // The control: a board without the lane axis.
  // --------------------------------------------------------------------------

  test(
    'APP-PAGES-KANBAN-SWIMLANE-011: a board declaring no swimlanes renders the flat column list unchanged',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the same table and the same records, on a board that differs from
      // the two-axis one by exactly one absent config line
      await startServerWithSchema(singleAxisApp)
      await executeQuery(SEED_ROWS)

      // WHEN: the board loads
      await page.goto('/flat')
      await expect(page.locator(KANBAN_MARKER)).toBeVisible()

      // THEN: three columns at the top level, no lane wrapper anywhere, and
      // cards grouped by `status` alone — a Platform task and a Growth task
      // sharing the Todo column, which is precisely what the lane axis would
      // separate.
      await expect(page.locator(`${KANBAN_MARKER} [data-swimlane]`)).toHaveCount(0)
      await expect(page.locator(`${KANBAN_MARKER} [data-column]`)).toHaveCount(3)
      const todo = page.locator(`${KANBAN_MARKER} [data-column="Todo"]`)
      await expect(todo).toContainText('Ship the parser')
      await expect(todo).toContainText('Draft the launch post')
      await expect(page.locator(`${KANBAN_MARKER} [data-column="Done"]`)).toContainText(
        'Run the webinar'
      )
    }
  )

  // ==========================================================================
  // @regression — one board, both axes, from render to drop
  // ==========================================================================

  test(
    'APP-PAGES-KANBAN-SWIMLANE-REGRESSION: a two-axis board renders its grid, places cards by both fields, and writes both on a drop',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: one app carrying the two-axis board and the single-axis control
      await startServerWithSchema(swimlanesRegressionApp)
      await executeQuery([
        ...SEED_ROWS,
        "INSERT INTO tasks (title, status, team) VALUES ('Answer the ticket', 'Doing', 'Support')",
        "INSERT INTO tasks (title, status, team) VALUES ('Unowned chore', 'Todo', NULL)",
      ])
      await page.goto('/board')
      await expect(page.locator(KANBAN_MARKER)).toBeVisible()

      await test.step('APP-PAGES-KANBAN-SWIMLANE-001: one lane per declared option, in field order', async () => {
        const lanes = page.locator(`${KANBAN_MARKER} [data-swimlane]`)
        await expect(lanes.nth(0)).toHaveAttribute('data-swimlane', 'Platform')
        await expect(lanes.nth(1)).toHaveAttribute('data-swimlane', 'Growth')
        await expect(lanes.nth(2)).toHaveAttribute('data-swimlane', 'Support')
      })

      await test.step('APP-PAGES-KANBAN-SWIMLANE-002: cards are placed by both axes', async () => {
        await expect(page.locator('[data-swimlane="Platform"] [data-column="Todo"]')).toContainText(
          'Ship the parser'
        )
        await expect(page.locator('[data-swimlane="Growth"] [data-column="Todo"]')).toContainText(
          'Draft the launch post'
        )
      })

      await test.step('APP-PAGES-KANBAN-SWIMLANE-003: every lane draws the full column set', async () => {
        await expect(page.locator('[data-swimlane="Growth"] [data-column]')).toHaveCount(3)
        await expect(page.locator('[data-swimlane="Platform"] [data-column="Done"]')).toContainText(
          'No tasks here'
        )
      })

      await test.step('APP-PAGES-KANBAN-SWIMLANE-004: a team-less record lands in Uncategorized', async () => {
        await expect(
          page.locator('[data-swimlane="Uncategorized"] [data-column="Todo"]')
        ).toContainText('Unowned chore')
      })

      await test.step('APP-PAGES-KANBAN-SWIMLANE-009: the collapsed lane opens closed, then expands', async () => {
        const support = page.locator('[data-swimlane="Support"]')
        await expect(support.locator('[data-card]')).toHaveCount(0)
        await support.getByRole('button', { name: /Support/i }).click()
        await expect(support).toContainText('Answer the ticket')
      })

      await test.step('APP-PAGES-KANBAN-SWIMLANE-008: lane headers announce their open state', async () => {
        const toggle = page
          .locator('[data-swimlane="Platform"]')
          .getByRole('button', { name: /Platform/i })
        await expect(toggle).toHaveAttribute('aria-expanded', 'true')
      })

      await test.step('APP-PAGES-KANBAN-SWIMLANE-007: a diagonal drop writes both fields', async () => {
        const card = page
          .locator('[data-swimlane="Platform"] [data-column="Todo"] [data-card]')
          .first()
        const growthDone = page.locator('[data-swimlane="Growth"] [data-column="Done"]')
        await Promise.all([
          page.waitForResponse(
            (res) =>
              res.request().method() === 'PATCH' &&
              /\/api\/tables\/tasks\/records\//.test(res.url())
          ),
          card.dragTo(growthDone),
        ])
        const result = await executeQuery(
          "SELECT status, team FROM tasks WHERE title = 'Ship the parser'"
        )
        expect(result.rows[0].team).toBe('Growth')
        expect(result.rows[0].status).toBe('Done')
      })

      await test.step('APP-PAGES-KANBAN-SWIMLANE-010: a lane move is reachable from the keyboard', async () => {
        // SC 2.5.7's alternative, exercised on the card the diagonal drop above
        // has just left in Growth/Done: picked up and moved back up a lane
        // without a pointer.
        //
        // Every keystroke waits for the board to ANSWER it before the next one
        // is sent — see the note on the @spec sibling for why a burst of three
        // keys is not the same gesture a reader makes, and what it loses.
        const moved = page
          .locator('[data-swimlane="Growth"] [data-column="Done"] [data-card]')
          .filter({ hasText: 'Ship the parser' })
        const platformDone = page.locator('[data-swimlane="Platform"] [data-column="Done"]')

        await moved.focus()
        await expect(moved).toBeFocused()

        await page.keyboard.press('Space')
        await expect(moved).toHaveAttribute('aria-pressed', 'true')

        await page.keyboard.press('ArrowUp')
        await expect(platformDone.locator('[data-role="kanban-placeholder"]')).toBeVisible()

        await Promise.all([
          page.waitForResponse(
            (res) =>
              res.request().method() === 'PATCH' &&
              /\/api\/tables\/tasks\/records\//.test(res.url())
          ),
          page.keyboard.press('Space'),
        ])
        const back = await executeQuery("SELECT team FROM tasks WHERE title = 'Ship the parser'")
        expect(back.rows[0].team).toBe('Platform')
      })

      await test.step('APP-PAGES-KANBAN-SWIMLANE-006: a lane-only drop writes the lane field and leaves the column field alone', async () => {
        // The keyboard step above left the card in Platform/Done. Dragging it
        // straight ACROSS crosses one axis only, which is what separates this
        // from the diagonal drop two steps up: there both fields had to change,
        // here the column must NOT.
        const card = page
          .locator('[data-swimlane="Platform"] [data-column="Done"] [data-card]')
          .first()
        const growthDone = page.locator('[data-swimlane="Growth"] [data-column="Done"]')
        await Promise.all([
          page.waitForResponse(
            (res) =>
              res.request().method() === 'PATCH' &&
              /\/api\/tables\/tasks\/records\//.test(res.url())
          ),
          card.dragTo(growthDone),
        ])
        const result = await executeQuery(
          "SELECT status, team FROM tasks WHERE title = 'Ship the parser'"
        )
        expect(result.rows[0].team).toBe('Growth')
        expect(result.rows[0].status, 'the drop wrote the column it never crossed').toBe('Done')
      })

      await test.step('APP-PAGES-KANBAN-SWIMLANE-011: the single-axis control board is untouched', async () => {
        // The same app's other page declares no `swimlanes`. It must be a flat column list: the
        // lane axis adds a shape, it does not change the other one.
        await page.goto('/flat')
        await expect(page.locator(`${KANBAN_MARKER} [data-swimlane]`)).toHaveCount(0)
        await expect(page.locator(`${KANBAN_MARKER} [data-column]`)).toHaveCount(3)
        await expect(page.locator(`${KANBAN_MARKER} [data-column="Todo"]`)).toContainText(
          'Draft the launch post'
        )
      })

      {
        await test.step('APP-PAGES-KANBAN-SWIMLANE-REGRESSION-2: a board suppressing empty lanes draws only the ones holding records', async () => {
          await startServerWithSchema(hiddenEmptyLanesApp, { freshDatabase: true })
          await executeQuery(SEED_ROWS)
        })

        await test.step('APP-PAGES-KANBAN-SWIMLANE-005: showEmpty:false drops a declared lane holding no records', async () => {
          await page.goto('/board')
          await expect(page.locator(KANBAN_MARKER)).toBeVisible()

          // `Support` is still a DECLARED option — `-001` proves it renders by
          // default on the same field — so its absence here is `showEmpty: false`
          // and nothing else.
          await expect(page.locator(`${KANBAN_MARKER} [data-swimlane]`)).toHaveCount(2)
          await expect(page.locator('[data-swimlane="Platform"]')).toBeVisible()
          await expect(page.locator('[data-swimlane="Growth"]')).toBeVisible()
          await expect(page.locator('[data-swimlane="Support"]')).toHaveCount(0)
        })
      }
    }
  )
})
