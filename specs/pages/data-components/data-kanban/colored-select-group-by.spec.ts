/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { ServerFixtures } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for grouping a `kanban` board by a COLORED single-select (`status`) field.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-kanban/colored-select-group-by.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-KANBAN-COLORED-SELECT-GROUP-BY
 *
 * A `kanban` board groups records into columns by `kanbanGroupBy.field`. Sovrium
 * has two option shapes:
 *   - `single-select` / `multi-select` → options are plain strings.
 *   - `status` (a COLORED single-select) → options are `{ value, color }` objects.
 *
 * `resolveKanbanColumnOptions` normalizes each option to its string `value`, so `columnOptions` is
 * always `readonly string[]`. Column headers render the option TEXT, records bucket correctly, and
 * the option color renders as a header accent (never as visible text). A `{ value, color }` object
 * handed to a header as is would crash the board at render: "Objects are not valid as a React
 * child".
 *
 * The board table uses default permissions, so an admin session is required to
 * read/write records.
 */

const KANBAN_MARKER = '[data-component="kanban"]'

// A board grouped by a COLORED status field. `stage` options are `{ value, color }` objects; the
// board declares `colorField: stage` so the column accent surfaces the option color.
const coloredStatusApp = {
  name: 'kanban-colored-status-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'tasks',
      fields: [
        { name: 'title', type: 'single-line-text' as const },
        {
          name: 'stage',
          type: 'status' as const,
          options: [
            { value: 'Backlog', color: '#94A3B8' },
            { value: 'In progress', color: '#3B82F6' },
            { value: 'Done', color: '#10B981' },
          ],
          default: 'Backlog',
        },
      ],
    },
  ],
  pages: [
    {
      id: '1',
      name: 'board',
      path: '/board',
      meta: { lang: 'en-US', title: 'Task board', description: 'Colored status board' },
      components: [
        {
          type: 'kanban' as const,
          dataSource: { table: 'tasks' },
          kanbanGroupBy: { field: 'stage' },
          colorField: 'stage',
          card: {
            children: [
              {
                type: 'single-line-text' as const,
                element: 'h3' as const,
                content: '$record.title',
              },
            ],
          },
        },
      ],
    },
  ],
} as const

// A control board grouped by a PLAIN (uncolored) single-select, whose options are plain strings.
const plainSelectApp = {
  name: 'kanban-plain-select-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'deals',
      fields: [
        { name: 'company', type: 'single-line-text' as const },
        {
          name: 'stage',
          type: 'single-select' as const,
          options: ['Lead', 'Negotiation', 'Won'],
          default: 'Lead',
        },
      ],
    },
  ],
  pages: [
    {
      id: '1',
      name: 'pipeline',
      path: '/pipeline',
      meta: { lang: 'en-US', title: 'Deals', description: 'Plain select pipeline' },
      components: [
        {
          type: 'kanban' as const,
          dataSource: { table: 'deals' },
          kanbanGroupBy: { field: 'stage' },
          card: {
            children: [
              {
                type: 'single-line-text' as const,
                element: 'h3' as const,
                content: '$record.company',
              },
            ],
          },
        },
      ],
    },
  ],
} as const

// A single app carrying BOTH boards (colored `tasks` at /board + plain `deals` at
// /pipeline), so the @regression exercises the colored-status path AND the
// plain-select control (AC-005) in one boot — no destructive re-migration.
const kanbanRegressionApp = {
  name: 'kanban-colored-regression-app',
  auth: coloredStatusApp.auth,
  tables: [...coloredStatusApp.tables, ...plainSelectApp.tables],
  pages: [...coloredStatusApp.pages, ...plainSelectApp.pages],
} as const

test.describe('US-PAGES-DATA-COMPONENTS-DATA-KANBAN-COLORED-SELECT-GROUP-BY: colored select / status group-by', () => {
  // ==========================================================================
  // @spec tests
  // ==========================================================================

  test(
    'APP-PAGES-KANBAN-COLOR-001: a colored status group-by renders one column per option with the option value as the header text',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a board grouped by a colored `status` field and one record per stage
      await startServerWithSchema(coloredStatusApp)
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
      await executeQuery([
        "INSERT INTO tasks (title, stage) VALUES ('Draft the RFC', 'Backlog')",
        "INSERT INTO tasks (title, stage) VALUES ('Build the island', 'In progress')",
        "INSERT INTO tasks (title, stage) VALUES ('Ship it', 'Done')",
      ])

      // WHEN: the board loads
      await page.goto('/board')
      await expect(page.locator(KANBAN_MARKER)).toBeVisible()

      // THEN: three columns render, each header showing the option VALUE as text —
      // never the raw `{ value, color }` object (which prints as "[object Object]"
      // or throws when React tries to render an object child).
      const columns = page.locator(`${KANBAN_MARKER} [data-column]`)
      await expect(columns).toHaveCount(3)
      await expect(page.getByRole('heading', { name: 'Backlog' })).toBeVisible()
      await expect(page.getByRole('heading', { name: 'In progress' })).toBeVisible()
      await expect(page.getByRole('heading', { name: 'Done' })).toBeVisible()
      await expect(page.locator(KANBAN_MARKER)).not.toContainText('[object Object]')
    }
  )

  test(
    'APP-PAGES-KANBAN-COLOR-002: a record buckets under the column matching its stored status value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a colored-status board with a record in the "In progress" stage
      await startServerWithSchema(coloredStatusApp)
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
      await executeQuery([
        "INSERT INTO tasks (title, stage) VALUES ('Build the island', 'In progress')",
      ])

      // WHEN: the board loads
      await page.goto('/board')
      await expect(page.locator(KANBAN_MARKER)).toBeVisible()

      // THEN: the record's card lives in the "In progress" column — the
      // colored-option value ('In progress') matches the record's stored string
      // value, so the bucket-to-column join resolves (it can't when the column key
      // is a { value, color } object).
      const inProgressColumn = page.locator(`${KANBAN_MARKER} [data-column="In progress"]`)
      await expect(inProgressColumn).toContainText('Build the island')
      const backlogColumn = page.locator(`${KANBAN_MARKER} [data-column="Backlog"]`)
      await expect(backlogColumn).not.toContainText('Build the island')
    }
  )

  test(
    'APP-PAGES-KANBAN-COLOR-003: grouping by a colored status field logs no React "object as child" error',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: console errors are captured for the whole board render
      const consoleErrors: string[] = []
      page.on('console', (message) => {
        if (message.type() === 'error') consoleErrors.push(message.text())
      })
      const pageErrors: string[] = []
      page.on('pageerror', (error) => pageErrors.push(error.message))

      await startServerWithSchema(coloredStatusApp)
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
      await executeQuery(["INSERT INTO tasks (title, stage) VALUES ('Ship it', 'Done')"])

      // WHEN: the colored-status board loads and hydrates
      await page.goto('/board')
      await expect(page.getByRole('heading', { name: 'Done' })).toBeVisible()

      // THEN: no "Objects are not valid as a React child" crash is logged in either
      // the console or as an uncaught page error.
      const combined = [...consoleErrors, ...pageErrors].join('\n')
      expect(combined).not.toMatch(/Objects are not valid as a React child/i)
      expect(combined).not.toMatch(/found: object with keys/i)
    }
  )

  test(
    'APP-PAGES-KANBAN-COLOR-004: a colored option surfaces its color as a column-header accent, not as visible text',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a colored-status board with records
      await startServerWithSchema(coloredStatusApp)
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
      await executeQuery([
        "INSERT INTO tasks (title, stage) VALUES ('Build the island', 'In progress')",
      ])

      // WHEN: the board loads
      await page.goto('/board')
      const inProgressColumn = page.locator(`${KANBAN_MARKER} [data-column="In progress"]`)
      await expect(inProgressColumn).toBeVisible()

      // THEN: the "In progress" option color (#3B82F6) renders as a header accent
      // element (swatch / colored border) — the color must NOT leak into the header
      // text, which stays the plain option label.
      const accent = inProgressColumn.locator('[data-column-accent]')
      await expect(accent).toBeVisible()
      const accentColor = await accent.evaluate(
        (el) => getComputedStyle(el).backgroundColor + ' ' + getComputedStyle(el).borderTopColor
      )
      // #3B82F6 === rgb(59, 130, 246)
      expect(accentColor).toContain('59, 130, 246')
      await expect(page.getByRole('heading', { name: 'In progress' })).toHaveText('In progress')
    }
  )

  test(
    'APP-PAGES-KANBAN-COLOR-005: grouping by a plain (uncolored) single-select still renders string headers unchanged',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a control board grouped by a PLAIN single-select (the CRM-deals case)
      await startServerWithSchema(plainSelectApp)
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
      await executeQuery([
        "INSERT INTO deals (company, stage) VALUES ('Acme', 'Lead')",
        "INSERT INTO deals (company, stage) VALUES ('Globex', 'Won')",
      ])

      // WHEN: the plain-select board loads
      await page.goto('/pipeline')
      await expect(page.locator(KANBAN_MARKER)).toBeVisible()

      // THEN: string headers render one column per option and records bucket correctly.
      await expect(page.locator(`${KANBAN_MARKER} [data-column]`)).toHaveCount(3)
      await expect(page.getByRole('heading', { name: 'Lead' })).toBeVisible()
      await expect(page.locator(`${KANBAN_MARKER} [data-column="Won"]`)).toContainText('Globex')
    }
  )

  // ==========================================================================
  // @regression — one optimized workflow over the colored-status board
  // ==========================================================================

  test(
    'APP-PAGES-KANBAN-COLOR-REGRESSION: a colored-status board renders labelled/accented columns, buckets records, and never crashes',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedAdmin, executeQuery }) => {
      const consoleErrors: string[] = []
      page.on('console', (message) => {
        if (message.type() === 'error') consoleErrors.push(message.text())
      })
      page.on('pageerror', (error) => consoleErrors.push(error.message))

      await startServerWithSchema(kanbanRegressionApp)
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
      await executeQuery([
        "INSERT INTO tasks (title, stage) VALUES ('Draft the RFC', 'Backlog')",
        "INSERT INTO tasks (title, stage) VALUES ('Build the island', 'In progress')",
        "INSERT INTO tasks (title, stage) VALUES ('Ship it', 'Done')",
        "INSERT INTO deals (company, stage) VALUES ('Acme', 'Lead')",
        "INSERT INTO deals (company, stage) VALUES ('Globex', 'Won')",
      ])
      await page.goto('/board')
      await expect(page.locator(KANBAN_MARKER)).toBeVisible()

      await test.step('APP-PAGES-KANBAN-COLOR-001: option values render as column header text', async () => {
        await expect(page.locator(`${KANBAN_MARKER} [data-column]`)).toHaveCount(3)
        await expect(page.getByRole('heading', { name: 'Backlog' })).toBeVisible()
        await expect(page.getByRole('heading', { name: 'In progress' })).toBeVisible()
        await expect(page.getByRole('heading', { name: 'Done' })).toBeVisible()
        await expect(page.locator(KANBAN_MARKER)).not.toContainText('[object Object]')
      })

      await test.step('APP-PAGES-KANBAN-COLOR-002: records bucket under the matching status column', async () => {
        await expect(page.locator(`${KANBAN_MARKER} [data-column="In progress"]`)).toContainText(
          'Build the island'
        )
        await expect(page.locator(`${KANBAN_MARKER} [data-column="Done"]`)).toContainText('Ship it')
      })

      await test.step('APP-PAGES-KANBAN-COLOR-004: option color renders as a column-header accent', async () => {
        const accent = page.locator(
          `${KANBAN_MARKER} [data-column="In progress"] [data-column-accent]`
        )
        await expect(accent).toBeVisible()
      })

      await test.step('APP-PAGES-KANBAN-COLOR-003: no React "object as child" crash was logged', async () => {
        expect(consoleErrors.join('\n')).not.toMatch(/Objects are not valid as a React child/i)
      })

      await test.step('APP-PAGES-KANBAN-COLOR-005: the plain single-select board still renders string headers (no regression)', async () => {
        await page.goto('/pipeline')
        await expect(page.locator(KANBAN_MARKER)).toBeVisible()
        await expect(page.getByRole('heading', { name: 'Lead' })).toBeVisible()
        await expect(page.locator(`${KANBAN_MARKER} [data-column="Won"]`)).toContainText('Globex')
      })

      // story 2: a French team reads its board by status and by priority
      await test.step('APP-PAGES-KANBAN-COLOR-REGRESSION-2: a French team reads its board by status and by priority', async () => {
        await startServerWithSchema(labelledStatusApp, { freshDatabase: true })
        await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
        await executeQuery(LABELLED_ROWS)
      })

      await test.step('APP-PAGES-KANBAN-COLOR-006: the status columns read their labels', async () => {
        await page.goto('/demandes')
        const board = page.getByTestId('by-status')
        await expect(board.locator('[data-column] h2')).toHaveText([
          'À planifier',
          'En cours',
          '[Client] À tester',
        ])
        await expect(board).not.toContainText(/to_plan|in_progress|client_testing/i)
        await expect(board.locator('[data-column="in_progress"]')).toContainText(
          'Corriger la facture'
        )
      })

      await test.step('APP-PAGES-KANBAN-COLOR-007: the priority columns read their labels', async () => {
        await page.goto('/priorites')
        const board = page.getByTestId('by-priority')
        await expect(board.locator('[data-column] h2')).toHaveText(['Basse', 'Haute'])
        await expect(board.locator('[data-column="high"]')).toContainText('Relancer le devis')
      })
    }
  )
})

// ============================================================================
// Column headers read the option LABEL (APP-PAGES-KANBAN-COLOR-006, -007)
//
// An option may carry a `label` beside its stored `value`. Tables, badges and chips read the label,
// and so does a board's column header: a value is an identifier like `in_progress` that is never
// meant to be shown. The column keeps the VALUE as its key (`data-column`), because that is what a
// record stores and a drop writes.
// ============================================================================

/** A request board over a `status` field whose options carry French labels. */
const labelledStatusApp = {
  name: 'kanban-labelled-status-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'requests',
      fields: [
        { name: 'title', type: 'single-line-text' as const },
        {
          name: 'status',
          type: 'status' as const,
          options: [
            { value: 'to_plan', label: 'À planifier', color: '#94A3B8' },
            { value: 'in_progress', label: 'En cours', color: '#3B82F6' },
            { value: 'client_testing', label: '[Client] À tester', color: '#F59E0B' },
          ],
          default: 'to_plan',
        },
        {
          name: 'priority',
          type: 'single-select' as const,
          options: [
            { value: 'low', label: 'Basse' },
            { value: 'high', label: 'Haute' },
          ],
          default: 'low',
        },
      ],
    },
  ],
  pages: [
    {
      id: '1',
      name: 'board',
      path: '/demandes',
      meta: { lang: 'fr-FR', title: 'Demandes', description: 'Tableau des demandes' },
      components: [
        {
          type: 'kanban' as const,
          props: { 'data-testid': 'by-status' },
          dataSource: { table: 'requests' },
          kanbanGroupBy: { field: 'status' },
          colorField: 'status',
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
    {
      id: '2',
      name: 'priorities',
      path: '/priorites',
      meta: { lang: 'fr-FR', title: 'Priorités', description: 'Demandes par priorité' },
      components: [
        {
          type: 'kanban' as const,
          props: { 'data-testid': 'by-priority' },
          dataSource: { table: 'requests' },
          kanbanGroupBy: { field: 'priority' },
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

const LABELLED_ROWS = [
  "INSERT INTO requests (title, status, priority) VALUES ('Relancer le devis', 'to_plan', 'high')",
  "INSERT INTO requests (title, status, priority) VALUES ('Corriger la facture', 'in_progress', 'low')",
  "INSERT INTO requests (title, status, priority) VALUES ('Valider la maquette', 'client_testing', 'high')",
]

type BoardFixtures = Pick<
  ServerFixtures,
  'startServerWithSchema' | 'executeQuery' | 'createAuthenticatedAdmin'
> & { readonly page: Page }

/** APP-PAGES-KANBAN-COLOR-006, shared by the @spec and the regression. */
const expectStatusColumnsReadLabels = async ({
  page,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedAdmin,
}: BoardFixtures) => {
  // GIVEN: a board grouped by a status whose options are labelled in French
  await startServerWithSchema(labelledStatusApp)
  await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
  await executeQuery(LABELLED_ROWS)

  // WHEN: the board loads
  await page.goto('/demandes')
  const board = page.getByTestId('by-status')
  await expect(board.locator('[data-column]')).toHaveCount(3)

  // THEN: each column header reads the option's label, in declaration order
  await expect(board.locator('[data-column] h2')).toHaveText([
    'À planifier',
    'En cours',
    '[Client] À tester',
  ])

  // AND: no stored value is printed anywhere on the board, in any case
  await expect(board).not.toContainText(/to_plan|in_progress|client_testing/i)

  // AND: a column is still keyed by the stored value, and the card stored under
  // it sits there — the label is what is read, never what is matched
  await expect(board.locator('[data-column="in_progress"]')).toContainText('Corriger la facture')
  await expect(board.locator('[data-column="in_progress"] h2')).toHaveText('En cours')
}

/** APP-PAGES-KANBAN-COLOR-007, shared by the @spec and the regression. */
const expectSelectColumnsReadLabels = async ({
  page,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedAdmin,
}: BoardFixtures) => {
  // GIVEN: a board grouped by a plain single-select whose options carry labels
  await startServerWithSchema(labelledStatusApp)
  await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
  await executeQuery(LABELLED_ROWS)

  // WHEN: the board loads
  await page.goto('/priorites')
  const board = page.getByTestId('by-priority')
  await expect(board.locator('[data-column]')).toHaveCount(2)

  // THEN: the headers read Basse and Haute, never low and high
  await expect(board.locator('[data-column] h2')).toHaveText(['Basse', 'Haute'])
  await expect(board.locator('[data-column="high"]')).toContainText('Relancer le devis')
  await expect(board.locator('[data-column="high"] h2')).not.toHaveText(/high/i)
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-KANBAN-COLORED-SELECT-GROUP-BY: column headers read option labels', () => {
  test(
    'APP-PAGES-KANBAN-COLOR-006: a board grouped by a status whose options carry labels heads each column with the label, never the stored value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a status with French labels over English values
      // WHEN: the board loads
      // THEN: the headers read À planifier, En cours, [Client] À tester, and the columns stay keyed by value
      await expectStatusColumnsReadLabels({
        page,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
      })
    }
  )

  test(
    'APP-PAGES-KANBAN-COLOR-007: a board grouped by a single-select whose options carry labels heads each column with the label',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a single-select with labels Basse and Haute over low and high
      // WHEN: the board loads
      // THEN: the headers read Basse and Haute
      await expectSelectColumnsReadLabels({
        page,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
      })
    }
  )
})
