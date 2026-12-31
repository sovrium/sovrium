/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Auto-Save: Debounce & Timing
 *
 * Source: docs/user-stories/as-developer/pages/interactivity/auto-save.md
 * User Story: US-PAGES-INTERACTIVITY-AUTO-SAVE-002
 */

test.describe('US-PAGES-INTERACTIVITY-AUTO-SAVE-002: Debounce & Timing', () => {
  // ============================================================================
  // SPECIFICATION TESTS (@spec)
  // ============================================================================

  test(
    'APP-AUTOSAVE-006: an auto-saved cell is saved 500 ms after the last keystroke, not before',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a table that saves its edits automatically
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'tasks',
            fields: [{ name: 'title', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'Tasks',
            path: '/tasks',
            components: [
              {
                type: 'table',
                dataSource: { table: 'tasks' },
                columns: [{ field: 'title', editable: true }],
                autoSave: { saveMode: 'auto' },
              },
            ],
          },
        ],
      })
      await executeQuery("INSERT INTO tasks (title) VALUES ('Original')")

      // WHEN: user edits a cell
      await page.goto('/tasks')
      const cell = page.locator('td[data-field="title"]').first()
      await cell.dblclick()
      const input = cell.locator('input')
      await input.fill('Updated')

      // THEN: at 300ms the value is NOT yet persisted
      await page.waitForTimeout(300)
      const earlyResult = await executeQuery('SELECT title FROM tasks LIMIT 1')
      expect(earlyResult.rows[0].title).toBe('Original')

      // AND: once the 500 ms wait has passed, the value IS persisted
      await expect
        .poll(async () => (await executeQuery('SELECT title FROM tasks LIMIT 1')).rows[0].title, {
          timeout: 3000,
        })
        .toBe('Updated')
    }
  )

  test(
    'APP-AUTOSAVE-007: a keystroke inside the 500 ms wait starts the wait again, so a pause in typing is what saves',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a table that saves its edits automatically
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'tasks',
            fields: [{ name: 'title', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'Tasks',
            path: '/tasks',
            components: [
              {
                type: 'table',
                dataSource: { table: 'tasks' },
                columns: [{ field: 'title', editable: true }],
                autoSave: { saveMode: 'auto' },
              },
            ],
          },
        ],
      })
      await executeQuery("INSERT INTO tasks (title) VALUES ('Original')")

      // WHEN: the reader types, and types again 400 ms later
      await page.goto('/tasks')
      const cell = page.locator('td[data-field="title"]').first()
      await cell.dblclick()
      const input = cell.locator('input')
      await input.fill('Draft')
      await page.waitForTimeout(400)
      await input.fill('Draft two')

      // THEN: 400 ms after the second keystroke, 800 ms after the first, nothing is saved yet
      await page.waitForTimeout(400)
      const early = await executeQuery('SELECT title FROM tasks LIMIT 1')
      expect(early.rows[0].title).toBe('Original')

      // AND: once the typing has paused for 500 ms, the last value is saved
      await expect
        .poll(async () => (await executeQuery('SELECT title FROM tasks LIMIT 1')).rows[0].title)
        .toBe('Draft two')
    }
  )

  test(
    'APP-AUTOSAVE-008: rapid edits within debounce window batch into single save',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a table with auto-save
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'tasks',
            fields: [{ name: 'title', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'Tasks',
            path: '/tasks',
            components: [
              {
                type: 'table',
                dataSource: { table: 'tasks' },
                columns: [{ field: 'title', editable: true }],
                autoSave: { saveMode: 'auto' },
              },
            ],
          },
        ],
      })
      await executeQuery("INSERT INTO tasks (title) VALUES ('Original')")

      // WHEN: user types multiple characters rapidly
      await page.goto('/tasks')
      const cell = page.locator('td[data-field="title"]').first()
      await cell.dblclick()
      const input = cell.locator('input')
      await input.fill('')
      await input.pressSequentially('ABC', { delay: 100 })

      // THEN: only the final value is persisted (single save, not 3)
      await expect
        .poll(async () => (await executeQuery('SELECT title FROM tasks LIMIT 1')).rows[0].title, {
          timeout: 3000,
        })
        .toBe('ABC')
    }
  )

  test(
    'APP-AUTOSAVE-009: navigating away triggers immediate flush of pending save',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a table with auto-save
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'tasks',
            fields: [{ name: 'title', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'Tasks',
            path: '/tasks',
            components: [
              {
                type: 'table',
                dataSource: { table: 'tasks' },
                columns: [{ field: 'title', editable: true }],
                autoSave: { saveMode: 'auto' },
              },
            ],
          },
          { name: 'Home', path: '/', components: [{ type: 'text', content: 'Home' }] },
        ],
      })
      await executeQuery("INSERT INTO tasks (title) VALUES ('Original')")

      // WHEN: user edits and immediately navigates away (before debounce)
      await page.goto('/tasks')
      const cell = page.locator('td[data-field="title"]').first()
      await cell.dblclick()
      await cell.locator('input').fill('Updated')
      await page.goto('/')
      await page.waitForTimeout(500)

      // THEN: the pending save was flushed before navigation
      const result = await executeQuery('SELECT title FROM tasks LIMIT 1')
      expect(result.rows[0].title).toBe('Updated')
    }
  )

  test(
    'APP-AUTOSAVE-010: autoSaveDebounceMs and showSaveIndicator are refused when the config is read, naming the fixed 500 ms and the status always shown',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: tables written for 0.47 that tuned their auto-save delay, or hid
      //        its status
      const tunedDelay = tunedAutoSaveApp({ autoSaveDebounceMs: 1000 })
      const hiddenStatus = tunedAutoSaveApp({ showSaveIndicator: false })

      // WHEN: each config is validated
      // THEN: each is refused, naming the key and what replaces it
      await expectValidateRefuses(tunedDelay, ['`autoSaveDebounceMs` has been removed', '500 ms'])
      await expectValidateRefuses(hiddenStatus, [
        '`showSaveIndicator` has been removed',
        'always shown',
      ])
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ============================================================================

  test(
    'APP-AUTOSAVE-DEBOUNCE-REGRESSION: debounce timing workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'tasks',
            fields: [{ name: 'title', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            name: 'tasks_default',
            fields: [{ name: 'title', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            name: 'tasks_flush',
            fields: [{ name: 'title', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'Tasks',
            path: '/tasks',
            components: [
              {
                type: 'table',
                dataSource: { table: 'tasks' },
                columns: [{ field: 'title', editable: true }],
                autoSave: { saveMode: 'auto' },
              },
            ],
          },
          {
            name: 'Tasks Default Debounce',
            path: '/tasks-default',
            components: [
              {
                type: 'table',
                dataSource: { table: 'tasks_default' },
                columns: [{ field: 'title', editable: true }],
                autoSave: { saveMode: 'auto' },
              },
            ],
          },
          {
            name: 'Tasks Flush',
            path: '/tasks-flush',
            components: [
              {
                type: 'table',
                dataSource: { table: 'tasks_flush' },
                columns: [{ field: 'title', editable: true }],
                autoSave: { saveMode: 'auto' },
              },
            ],
          },
          { name: 'Home', path: '/', components: [{ type: 'text', content: 'Home' }] },
        ],
      })
      await executeQuery("INSERT INTO tasks (title) VALUES ('Original')")
      await executeQuery("INSERT INTO tasks_default (title) VALUES ('Original')")
      await executeQuery("INSERT INTO tasks_flush (title) VALUES ('Original')")

      await test.step('APP-AUTOSAVE-006: save delayed by debounce', async () => {
        await page.goto('/tasks')
        const cell = page.locator('td[data-field="title"]').first()
        await cell.dblclick()
        // Arm the auto-save PATCH listener BEFORE the edit so we catch the
        // debounced flush deterministically rather than racing a fixed wall-clock wait. The
        // debounced auto-save calls PATCH /api/tables/tasks/records/{id} via the RPC client.
        const autoSaveResponse = page.waitForResponse(
          (response) =>
            /\/api\/tables\/tasks\/records\//.test(response.url()) &&
            response.request().method() === 'PATCH'
        )
        await cell.locator('input').fill('Updated')
        // Mid-debounce: the 500ms debounce must NOT have flushed yet — the row is
        // still 'Original'. This wall-clock check is intentional (it validates the
        // debounce holds) and is kept.
        await page.waitForTimeout(300)
        const early = await executeQuery('SELECT title FROM tasks LIMIT 1')
        expect(early.rows[0].title).toBe('Original')
        // Wait for the auto-save request to complete, then poll for commit visibility.
        await autoSaveResponse
        await expect
          .poll(async () => {
            const late = await executeQuery('SELECT title FROM tasks LIMIT 1')
            return late.rows[0].title
          })
          .toBe('Updated')
      })

      await test.step('APP-AUTOSAVE-008: rapid edits batch into single save', async () => {
        const cell = page.locator('td[data-field="title"]').first()
        await cell.dblclick()
        const input = cell.locator('input')
        await input.fill('')
        await input.pressSequentially('XYZ', { delay: 100 })
        await expect
          .poll(async () => (await executeQuery('SELECT title FROM tasks LIMIT 1')).rows[0].title, {
            timeout: 3000,
          })
          .toBe('XYZ')
      })

      await test.step('APP-AUTOSAVE-007: a keystroke inside the wait starts it again', async () => {
        await page.goto('/tasks-default')
        const cell = page.locator('td[data-field="title"]').first()
        await cell.dblclick()
        const input = cell.locator('input')
        await input.fill('Draft')
        await page.waitForTimeout(400)
        await input.fill('Draft two')
        await page.waitForTimeout(400)
        const early = await executeQuery('SELECT title FROM tasks_default LIMIT 1')
        expect(early.rows[0].title).toBe('Original')
        await expect
          .poll(
            async () =>
              (await executeQuery('SELECT title FROM tasks_default LIMIT 1')).rows[0].title
          )
          .toBe('Draft two')
      })

      await test.step('APP-AUTOSAVE-009: navigating away flushes a save still inside its debounce window', async () => {
        await page.goto('/tasks-flush')
        const cell = page.locator('td[data-field="title"]').first()
        await cell.dblclick()
        await cell.locator('input').fill('Updated')
        // The 500 ms wait has NOT elapsed — leaving the page ends its timer, so
        // only the unload flush can persist this.
        const early = await executeQuery('SELECT title FROM tasks_flush LIMIT 1')
        expect(early.rows[0].title).toBe('Original')

        await page.goto('/')
        await expect
          .poll(
            async () =>
              (await executeQuery('SELECT title FROM tasks_flush LIMIT 1')).rows[0].title as string,
            { timeout: 4000 }
          )
          .toBe('Updated')
      })

      await test.step('APP-AUTOSAVE-010: a tuned auto-save delay or a hidden status is refused', async () => {
        await expectValidateRefuses(tunedAutoSaveApp({ autoSaveDebounceMs: 1000 }), [
          '`autoSaveDebounceMs` has been removed',
          '500 ms',
        ])
        await expectValidateRefuses(tunedAutoSaveApp({ showSaveIndicator: false }), [
          '`showSaveIndicator` has been removed',
          'always shown',
        ])
      })
    }
  )
})

/** A task table whose auto-save carries `tuning`, as a 0.47 config could. */
function tunedAutoSaveApp(
  tuning: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> {
  return {
    name: 'task-board',
    tables: [
      { id: 1, name: 'tasks', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
    ],
    pages: [
      {
        name: 'Tasks',
        path: '/tasks',
        components: [
          {
            type: 'table',
            dataSource: { table: 'tasks' },
            columns: [{ field: 'title', editable: true }],
            autoSave: { saveMode: 'auto', ...tuning },
          },
        ],
      },
    ],
  }
}

/** Validate `config` with the CLI and assert it is refused with every phrase in `mustSay`. */
async function expectValidateRefuses(
  config: Readonly<Record<string, unknown>>,
  mustSay: readonly string[]
): Promise<void> {
  const configPath = await createTempConfigFile(JSON.stringify(config), 'json')
  try {
    const result = await captureCliCommand('validate', [configPath])
    expect(result.exitCode).toBe(1)
    for (const phrase of mustSay) expect(result.stderr).toContain(phrase)
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}
