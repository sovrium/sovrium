/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Auto-Save: Kanban & Calendar Auto-Save
 *
 * Source: docs/user-stories/as-developer/pages/interactivity/auto-save.md
 * User Story: US-PAGES-INTERACTIVITY-AUTO-SAVE-006
 */

/**
 * Drag a kanban card into a column and release it only once the board has said
 * where it is about to land.
 *
 * ─── WHY `dragTo` IS NOT THE GESTURE ───────────────────────────────────────
 *
 * `locator.dragTo()` sends mousedown, ONE mousemove and mouseup back to back,
 * with nothing between them but Playwright's own actionability checks — which
 * inspect the DOM and never wait on React. dnd-kit resolves a pointer move
 * through its sensor, a state update and the render that update schedules, so a
 * mouseup arriving inside that chain ends the drag with `over` still unresolved.
 * `onDragEnd` then has no destination column, computes no field change, and
 * discards the drop in silence — the step fails later, as a five-second poll
 * that never sees the new status, rather than as a wrong value.
 *
 * The gate is the board's OWN acknowledgement: the target cell draws
 * `[data-role="kanban-placeholder"]` from the very `over` value the drop will
 * read (`kanban-cell.tsx`), and the source cell deliberately draws none while it
 * still holds the dragged card — so the placeholder appearing under the target
 * column IS "dnd-kit has resolved this drop". It is also what a reader waits
 * for: nobody releases the mouse before the slot opens.
 *
 * On a slow page `dragTo` loses most first drops, since Playwright's input pacing is unaffected
 * while the render chain is not; the gated gesture below loses none.
 */
async function dragCardInto(page: Page, card: Locator, column: Locator): Promise<void> {
  const from = await card.boundingBox()
  const to = await column.boundingBox()
  if (!from || !to)
    throw new Error('kanban drag needs both the card and the target column laid out')

  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  // Several moves rather than one: the first crosses any activation distance,
  // and the last settles on the target so `over` resolves to it.
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 })
  await expect(column.locator('[data-role="kanban-placeholder"]')).toBeAttached()
  await page.mouse.up()
}

test.describe('US-PAGES-INTERACTIVITY-AUTO-SAVE-006: Kanban & Calendar Auto-Save', () => {
  // SPECIFICATION TESTS (@spec)
  //
  // `autoSave` does NOT govern drag persistence. Neither the kanban nor the calendar island reads
  // it, for three reasons, in order of weight:
  //
  // 1. The vocabulary does not extend. `saveMode` is defined in the schema as `auto` = "debounced
  //   after each keystroke", `onBlur` = "when the field loses focus", `manual` = "explicit save
  //   button". None of the three has a meaning for a drag: there is no keystroke, no focused field
  //   to blur, and a save delay would mean "drag it back within 500ms and it won't count".
  //
  // 2. Comparable products persist a board or calendar drag immediately and unconditionally; none
  //   exposes a save mode over it and none treats a drag as a draft. Where users do ask to stop
  //   accidental drags, they ask for a read-only permission, not a save mode.
  //
  // 3. A gate would stop a calendar with a `dataSource.table` and a `dateField` from saving
  //   reschedules until its author added an `autoSave` block, with no error.
  //
  // So: `autoSave` governs FIELD-LEVEL editing (inline table cells and crud-form fields), which is
  // what its three modes describe. Drag persistence is unconditional, and the two islands are
  // aligned on one rule: a drop persists when the component is bound to a table and a target field
  // (`kanbanGroupBy.field` / `dateField`). For a board, `drag.persistAction` is an OVERRIDE (custom
  // table, success/error toasts), not the enabler.
  //
  // Every test here performs a real drag: asserting that the card or the event rendered and that
  // the seeded row is unchanged would hold whether or not drag-to-save works at all.

  // A kanban drop with no `persistAction` is written to the row.
  //
  // Deliberately configured with NO `autoSave` block: per the header, drag persistence does not
  // depend on one.
  test(
    'APP-AUTOSAVE-029: kanban persists a drag-drop without an explicit persistAction',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a board bound to `tasks` and grouped by `status`, with drag
      // enabled and NOTHING else — no persistAction, no autoSave. `status` is a
      // single-select so both columns exist even while only "todo" has a card;
      // otherwise there is nowhere to drop.
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'tasks',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'status', type: 'single-select', options: ['todo', 'done'] },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'Board',
            path: '/board',
            components: [
              {
                type: 'kanban',
                dataSource: { table: 'tasks' },
                kanbanGroupBy: { field: 'status' },
                card: {
                  children: [{ type: 'text', content: '$record.title' }],
                },
                drag: { enabled: true },
              },
            ],
          },
        ],
      })
      await executeQuery("INSERT INTO tasks (title, status) VALUES ('Fix bug', 'todo')")
      await page.goto('/board')

      // CONTROL: the card starts in "todo" and BOTH columns are on screen. A
      // drop assertion is meaningless if the target column never rendered — the
      // drag would be a no-op and the row would sit at its seeded value for a
      // reason that has nothing to do with persistence.
      await expect(page.locator('[data-column="todo"] [data-card]')).toHaveCount(1)
      await expect(page.locator('[data-column="done"]')).toBeVisible()
      await expect(page.getByText('Fix bug')).toBeVisible()

      // WHEN: the user drags the card into the "done" column
      await dragCardInto(
        page,
        page.locator('[data-column="todo"] [data-card]').first(),
        page.locator('[data-column="done"]')
      )

      // THEN: the move is written to the row. Polled rather than read once:
      // the drag returns when the synthetic mouseup is dispatched and does not
      // wait for the PATCH the drop handler starts.
      await expect
        .poll(
          async () =>
            (await executeQuery("SELECT status FROM tasks WHERE title = 'Fix bug'")).rows[0].status,
          { timeout: 5000 }
        )
        .toBe('done')

      // AND: the card is where the user put it, so a reload will not surprise
      // them. The database assertion alone would pass against an implementation
      // that saved but rendered the card back in its old column.
      await expect(page.locator('[data-column="done"] [data-card]')).toHaveCount(1)
      await expect(page.locator('[data-column="todo"] [data-card]')).toHaveCount(0)
    }
  )

  // Where -029 asks whether a drop persists at all, this asks WHICH value it writes.
  //
  // Three columns, not two, and the card skips the middle one. With only two
  // columns "not the seeded value" and "the target value" are the same
  // assertion, so an implementation that wrote any other column — the next one,
  // the first one, a hardcoded default — would pass. Dragging `low` → `high`
  // past `medium` makes those three outcomes distinguishable.
  test(
    'APP-AUTOSAVE-030: a kanban drop writes the target column value to the groupBy field',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a board grouped by `priority` with three columns and one card in
      // the leftmost
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'tasks',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'priority', type: 'single-select', options: ['low', 'medium', 'high'] },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'Board',
            path: '/board',
            components: [
              {
                type: 'kanban',
                dataSource: { table: 'tasks' },
                kanbanGroupBy: { field: 'priority' },
                card: {
                  children: [{ type: 'text', content: '$record.title' }],
                },
                drag: { enabled: true },
              },
            ],
          },
        ],
      })
      await executeQuery("INSERT INTO tasks (title, priority) VALUES ('Task A', 'low')")
      await page.goto('/board')

      // CONTROL: all three columns rendered and the card starts in `low`.
      await expect(page.locator('[data-column="low"] [data-card]')).toHaveCount(1)
      await expect(page.locator('[data-column="medium"]')).toBeVisible()
      await expect(page.locator('[data-column="high"]')).toBeVisible()

      // WHEN: the user drags the card past `medium` into `high`
      await dragCardInto(
        page,
        page.locator('[data-column="low"] [data-card]').first(),
        page.locator('[data-column="high"]')
      )

      // THEN: the groupBy field holds the value of the column it was dropped
      // ON — not merely a value different from the one it started with.
      await expect
        .poll(
          async () =>
            (await executeQuery("SELECT priority FROM tasks WHERE title = 'Task A'")).rows[0]
              .priority,
          { timeout: 5000 }
        )
        .toBe('high')

      // AND: nothing landed in the column it was dragged over on the way.
      await expect(page.locator('[data-column="medium"] [data-card]')).toHaveCount(0)
      await expect(page.locator('[data-column="high"] [data-card]')).toHaveCount(1)
    }
  )

  // `buildEventDropHandler` wires `eventDrop` → `persistEventDrop` for every calendar bound to a
  // table and a `dateField`.
  //
  // Configured WITHOUT `autoSave` on purpose. Per the header decision that is
  // the supported shape, and pinning it here is what stops a later change from
  // gating this drag on a save mode and silently breaking every calendar
  // already relying on it.
  test(
    'APP-AUTOSAVE-031: calendar persists an event date change after a drag',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a month calendar bound to `events` with an event on the 15th.
      // The 15th and the 20th of the current month are always both inside a
      // rendered month grid, so the drop target never falls off the view.
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'events',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'start_date', type: 'date' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'Calendar',
            path: '/calendar',
            components: [
              {
                type: 'event-calendar',
                dataSource: { table: 'events' },
                dateField: 'start_date',
                labelField: 'title',
                defaultView: 'month',
              },
            ],
          },
        ],
      })

      const now = new Date()
      const dayOfThisMonth = (day: number) =>
        `${String(now.getFullYear())}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
      const seededDay = dayOfThisMonth(15)
      const targetDay = dayOfThisMonth(20)
      const storedDay = async () => {
        const result = await executeQuery("SELECT start_date FROM events WHERE title = 'Meeting'")
        return new Date(result.rows[0].start_date as string).toISOString().split('T')[0]
      }

      await executeQuery(
        `INSERT INTO events (title, start_date) VALUES ('Meeting', '${seededDay}')`
      )
      await page.goto('/calendar')

      // CONTROL: the event rendered, the target cell exists, and the row really
      // starts on the 15th. Without the last one a passing result could mean
      // the fixture happened to seed the 20th.
      await expect(page.getByText('Meeting')).toBeVisible()
      await expect(
        page.locator(`[data-component="event-calendar"] [data-date="${targetDay}"]`)
      ).toBeVisible()
      expect(await storedDay()).toBe(seededDay)

      // WHEN: the user drags the event onto the 20th
      await page
        .getByText('Meeting')
        .dragTo(page.locator(`[data-component="event-calendar"] [data-date="${targetDay}"]`))

      // THEN: the new date is written to the row's dateField
      await expect.poll(storedDay, { timeout: 5000 }).toBe(targetDay)
    }
  )

  // A board that never attempts the save cannot revert one.
  //
  // The attempt assertion below is the control that makes the rest mean
  // something: "the card is back in `todo` and the row still says `todo`" is trivially true of a
  // board that ignored the drop entirely. Only pairing it with "a save WAS attempted and failed"
  // distinguishes a revert from a no-op.
  test(
    'APP-AUTOSAVE-032: a failed save on kanban returns the card to its original column',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a board whose save the server will reject
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'tasks',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'status', type: 'single-select', options: ['todo', 'done'] },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'Board',
            path: '/board',
            components: [
              {
                type: 'kanban',
                dataSource: { table: 'tasks' },
                kanbanGroupBy: { field: 'status' },
                card: {
                  children: [{ type: 'text', content: '$record.title' }],
                },
                drag: { enabled: true },
              },
            ],
          },
        ],
      })
      await executeQuery("INSERT INTO tasks (title, status) VALUES ('Fix bug', 'todo')")

      let patchAttempts = 0
      await page.route(/\/api\/tables\/tasks\/records\//, async (route) => {
        if (route.request().method() !== 'PATCH') {
          await route.fallback()
          return
        }
        patchAttempts += 1
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'injected failure' }),
        })
      })

      await page.goto('/board')
      await expect(page.locator('[data-column="todo"] [data-card]')).toHaveCount(1)

      // WHEN: the user drags the card to "done" and the save fails
      await dragCardInto(
        page,
        page.locator('[data-column="todo"] [data-card]').first(),
        page.locator('[data-column="done"]')
      )

      // THEN: the board really did try to save — without this the two
      // assertions that follow are satisfied by doing nothing at all.
      await expect.poll(() => patchAttempts, { timeout: 5000 }).toBeGreaterThanOrEqual(1)

      // AND: the card goes back where it came from, so the user is not left
      // looking at a move that did not happen.
      await expect(page.locator('[data-column="todo"] [data-card]')).toHaveCount(1)
      await expect(page.locator('[data-column="done"] [data-card]')).toHaveCount(0)

      // AND: the row is untouched.
      const result = await executeQuery("SELECT status FROM tasks WHERE title = 'Fix bug'")
      expect(result.rows[0].status).toBe('todo')
    }
  )

  // `buildEventDropHandler` calls `info.revert()` when `persistEventDrop` resolves not-ok.
  //
  // The attempt counter is the control. "The event is still on the 15th" is
  // trivially true of a calendar that ignored the drop, so it evidences a
  // revert only alongside proof that a save was tried and rejected.
  test(
    'APP-AUTOSAVE-033: a failed save on calendar returns the event to its original date',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a calendar whose save the server will reject
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'events',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'start_date', type: 'date' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'Calendar',
            path: '/calendar',
            components: [
              {
                type: 'event-calendar',
                dataSource: { table: 'events' },
                dateField: 'start_date',
                labelField: 'title',
                defaultView: 'month',
              },
            ],
          },
        ],
      })

      const now = new Date()
      const dayOfThisMonth = (day: number) =>
        `${String(now.getFullYear())}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
      const seededDay = dayOfThisMonth(15)
      const targetDay = dayOfThisMonth(20)
      const storedDay = async () => {
        const result = await executeQuery("SELECT start_date FROM events WHERE title = 'Meeting'")
        return new Date(result.rows[0].start_date as string).toISOString().split('T')[0]
      }

      await executeQuery(
        `INSERT INTO events (title, start_date) VALUES ('Meeting', '${seededDay}')`
      )

      let patchAttempts = 0
      await page.route(/\/api\/tables\/events\/records\//, async (route) => {
        if (route.request().method() !== 'PATCH') {
          await route.fallback()
          return
        }
        patchAttempts += 1
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'injected failure' }),
        })
      })

      await page.goto('/calendar')
      await expect(page.getByText('Meeting')).toBeVisible()

      // WHEN: the user drags the event to the 20th and the save fails
      await page
        .getByText('Meeting')
        .dragTo(page.locator(`[data-component="event-calendar"] [data-date="${targetDay}"]`))

      // THEN: the save was attempted and rejected.
      await expect.poll(() => patchAttempts, { timeout: 5000 }).toBeGreaterThanOrEqual(1)

      // AND: the event is rendered back on the day it came from, rather than
      // sitting on the 20th while the row says otherwise.
      await expect(
        page
          .locator(`[data-component="event-calendar"] [data-date="${seededDay}"]`)
          .getByText('Meeting')
      ).toBeVisible()

      // AND: the row is untouched.
      expect(await storedDay()).toBe(seededDay)
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ============================================================================

  // -029/-030/-032 hold kanban persistence, -031/-033 the calendar's.
  //
  // Board and calendar are separate pages of ONE app rather than two boots, so
  // the calendar steps do not depend on a reboot leaving the kanban rows
  // behind.
  test(
    'APP-AUTOSAVE-VISUAL-REGRESSION: kanban and calendar auto-save workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      const now = new Date()
      const dayOfThisMonth = (day: number) =>
        `${String(now.getFullYear())}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
      const seededDay = dayOfThisMonth(15)
      const targetDay = dayOfThisMonth(20)
      const storedDay = async () => {
        const result = await executeQuery("SELECT start_date FROM events WHERE title = 'Meeting'")
        return new Date(result.rows[0].start_date as string).toISOString().split('T')[0]
      }

      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'tasks',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'status', type: 'single-select', options: ['todo', 'done'] },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            name: 'events',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'start_date', type: 'date' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'Board',
            path: '/board',
            components: [
              {
                type: 'kanban',
                dataSource: { table: 'tasks' },
                kanbanGroupBy: { field: 'status' },
                card: { children: [{ type: 'text', content: '$record.title' }] },
                drag: { enabled: true },
                // Deliberately the mode that sounds like it should SUPPRESS
                // saving. Per the header decision `autoSave` does not govern
                // drag, and the -029 step below is what stops a future change
                // from quietly making it govern drag after all.
                autoSave: { saveMode: 'manual' },
              },
            ],
          },
          {
            name: 'Calendar',
            path: '/calendar',
            components: [
              {
                type: 'event-calendar',
                dataSource: { table: 'events' },
                dateField: 'start_date',
                labelField: 'title',
                defaultView: 'month',
              },
            ],
          },
        ],
      })
      await executeQuery("INSERT INTO tasks (title, status) VALUES ('Fix bug', 'todo')")
      await executeQuery(
        `INSERT INTO events (title, start_date) VALUES ('Meeting', '${seededDay}')`
      )

      await test.step('APP-AUTOSAVE-029: a kanban drop persists with no persistAction, and despite saveMode manual', async () => {
        await page.goto('/board')
        await expect(page.locator('[data-column="todo"] [data-card]')).toHaveCount(1)
        await dragCardInto(
          page,
          page.locator('[data-column="todo"] [data-card]').first(),
          page.locator('[data-column="done"]')
        )
        await expect
          .poll(
            async () =>
              (await executeQuery("SELECT status FROM tasks WHERE title = 'Fix bug'")).rows[0]
                .status,
            { timeout: 5000 }
          )
          .toBe('done')
      })

      await test.step('APP-AUTOSAVE-030: the value written is the target column', async () => {
        // Dragging back proves the write tracks the drop target rather than
        // advancing through the columns in a fixed direction.
        await dragCardInto(
          page,
          page.locator('[data-column="done"] [data-card]').first(),
          page.locator('[data-column="todo"]')
        )
        await expect
          .poll(
            async () =>
              (await executeQuery("SELECT status FROM tasks WHERE title = 'Fix bug'")).rows[0]
                .status,
            { timeout: 5000 }
          )
          .toBe('todo')
      })

      await test.step('APP-AUTOSAVE-032: a failed kanban save returns the card', async () => {
        const failTaskPatches = /\/api\/tables\/tasks\/records\//
        let attempts = 0
        await page.route(failTaskPatches, async (route) => {
          if (route.request().method() !== 'PATCH') {
            await route.fallback()
            return
          }
          attempts += 1
          await route.fulfill({ status: 500, body: '{}', contentType: 'application/json' })
        })
        await dragCardInto(
          page,
          page.locator('[data-column="todo"] [data-card]').first(),
          page.locator('[data-column="done"]')
        )
        await expect.poll(() => attempts, { timeout: 5000 }).toBeGreaterThanOrEqual(1)
        await expect(page.locator('[data-column="todo"] [data-card]')).toHaveCount(1)
        expect(
          (await executeQuery("SELECT status FROM tasks WHERE title = 'Fix bug'")).rows[0].status
        ).toBe('todo')
        await page.unroute(failTaskPatches)
      })

      await test.step('APP-AUTOSAVE-031: a calendar drag persists the new date', async () => {
        await page.goto('/calendar')
        await expect(page.getByText('Meeting')).toBeVisible()
        expect(await storedDay()).toBe(seededDay)
        await page
          .getByText('Meeting')
          .dragTo(page.locator(`[data-component="event-calendar"] [data-date="${targetDay}"]`))
        await expect.poll(storedDay, { timeout: 5000 }).toBe(targetDay)
      })

      await test.step('APP-AUTOSAVE-033: a failed calendar save returns the event', async () => {
        let attempts = 0
        await page.route(/\/api\/tables\/events\/records\//, async (route) => {
          if (route.request().method() !== 'PATCH') {
            await route.fallback()
            return
          }
          attempts += 1
          await route.fulfill({ status: 500, body: '{}', contentType: 'application/json' })
        })
        // Drag back to the 15th; the save fails, so the event must return to
        // the 20th it currently occupies.
        await page
          .getByText('Meeting')
          .dragTo(page.locator(`[data-component="event-calendar"] [data-date="${seededDay}"]`))
        await expect.poll(() => attempts, { timeout: 5000 }).toBeGreaterThanOrEqual(1)
        await expect(
          page
            .locator(`[data-component="event-calendar"] [data-date="${targetDay}"]`)
            .getByText('Meeting')
        ).toBeVisible()
        expect(await storedDay()).toBe(targetDay)
      })
    }
  )
})
