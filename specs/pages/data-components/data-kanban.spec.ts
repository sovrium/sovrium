/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { captureCliCommand, createTempConfigFile } from '@/specs/fixtures/cli'
import type { StorageTestHelper } from '@/specs/fixtures/storage'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * Every attempt the page makes to leave for evil.example — answered 204, so
 * the browser stays where it is — and every script dialog it opens.
 */
const watchOffSiteExits = async (page: Page): Promise<string[]> => {
  const exits: string[] = []
  await page.route(/^https?:\/\/evil\.example\//, (route) => {
    exits.push(route.request().url())
    return route.fulfill({ status: 204 })
  })
  page.on('dialog', (dialog) => {
    exits.push(`dialog: ${dialog.message()}`)
    void dialog.dismiss()
  })
  return exits
}

/** A deals-board card, found by its title (sub-story 4, APP-PAGES-KANBAN-017..022). */
const dealCard = (page: Page, title: string) =>
  page.getByTestId('pipeline').locator('[data-card]').filter({ hasText: title })

/**
 * Nadia's card on the group page (APP-PAGES-KANBAN-032). Found page-wide: the
 * board is the page's only one, and it arrives through a component reference.
 */
const nadiaCard = (page: Page) => page.locator('[data-card]').filter({ hasText: 'Nadia Ferreira' })

/** A card on the board named by `testId`, found by its text (sub-stories 8–9, APP-PAGES-KANBAN-031..033). */
const membershipCard = (page: Page, testId: string, member: string) =>
  page.getByTestId(testId).locator('[data-card]').filter({ hasText: member })

/** Every PATCH the page sends to `apiPath`, recorded from the moment of the call. */
const trackPatches = (page: Page, apiPath: string): string[] => {
  const patches: string[] = []
  page.on('request', (request) => {
    if (request.method() === 'PATCH' && new URL(request.url()).pathname === apiPath) {
      patches.push(`${request.method()} ${apiPath}`)
    }
  })
  return patches
}

/** A board move's write: the PATCH of one `tasks` record. */
const isMovePatch = (url: string, method: string): boolean =>
  method === 'PATCH' && /\/api\/tables\/tasks\/records\//.test(url)

/**
 * Drag the card titled `title` out of column `from` into column `to`, and
 * resolve once the board's PATCH for that move has answered.
 *
 * A single `dragTo` can fire before the island has hydrated and enabled dragging (the card only
 * gains `draggable="true"` once the board knows the reader may move it), and its pointer jumps
 * straight to the target, so the drag sensor may never see a movement to start from. Here the
 * gesture waits for a draggable card, moves the pointer in steps, and is repeated until the PATCH
 * is seen. A repeat happens only while the card is still in its source column, so a move that did
 * register is never dragged a second time. The PATCH listener is armed once, before the first
 * gesture, so a slow answer to the first gesture still counts.
 */
const dragCardToColumn = async (
  page: Page,
  title: string,
  from: string,
  to: string
): Promise<void> => {
  const patched = { answered: false }
  page.on('response', (res) => {
    if (isMovePatch(res.url(), res.request().method())) patched.answered = true
  })
  const card = page.locator(`[data-column="${from}"] [data-card]`).filter({ hasText: title })
  const target = page.locator(`[data-column="${to}"]`)
  await expect(card).toHaveAttribute('draggable', 'true', { timeout: 30_000 })

  await expect(async () => {
    if (!patched.answered && (await card.count()) > 0) {
      const source = await card.first().boundingBox()
      const destination = await target.boundingBox()
      if (source === null || destination === null) throw new Error('board not laid out yet')
      const startX = source.x + source.width / 2
      const startY = source.y + source.height / 2
      await page.mouse.move(startX, startY)
      await page.mouse.down()
      await page.mouse.move(startX + 12, startY + 12, { steps: 4 })
      await page.mouse.move(
        destination.x + destination.width / 2,
        destination.y + destination.height / 2,
        { steps: 20 }
      )
      await page.mouse.up()
    }
    await expect.poll(() => patched.answered, { timeout: 5000 }).toBe(true)
  }).toPass({ timeout: 45_000 })
}

/**
 * E2E Tests for data kanban board
 *
 * One regression, `APP-PAGES-KANBAN-REGRESSION`, walks every story of the board, each later story
 * booting on a database of its own (`freshDatabase`).
 */

// ───────────────────────────────────────────────────────────────────────────
// SUB-STORY 7: A card draws what the grid draws, and a card slot holds
// record components (APP-PAGES-KANBAN-027..029)
//
// A `format: badge` footer on a coloured `single-select` paints the option colour the grid cell
// paints, and a `qr-code` in `card.children` encodes its card's own record. A data component is
// refused in a card slot: the slot is drawn in the browser, where its `$currentUser` token would
// arrive unresolved.
// ───────────────────────────────────────────────────────────────────────────

const cardSlotsApp = {
  name: 'kanban-card-slots-app',
  tables: [
    {
      name: 'assets',
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'asset_tag', type: 'single-line-text' },
        {
          name: 'stage',
          type: 'single-select',
          options: [
            { value: 'In use', color: '#2563EB' },
            { value: 'In repair', color: '#D97706' },
            { value: 'In storage' },
          ],
        },
      ],
    },
  ],
  pages: [
    {
      id: '1',
      name: 'lifecycle',
      path: '/lifecycle',
      meta: { lang: 'en-US', title: 'Lifecycle', description: 'Assets by stage' },
      components: [
        {
          type: 'kanban',
          props: { 'data-testid': 'pipeline' },
          dataSource: { table: 'assets' },
          kanbanGroupBy: { field: 'stage' },
          card: {
            children: [
              { type: 'text', element: 'h3', content: '$record.title' },
              {
                type: 'qr-code',
                value: '$record.asset_tag',
                props: { 'aria-label': 'Asset tag' },
              },
            ],
            footer: [{ field: 'stage', format: 'badge' }],
          },
        },
      ],
    },
    {
      id: '2',
      name: 'register',
      path: '/register',
      meta: { lang: 'en-US', title: 'Register', description: 'Every asset in a grid' },
      components: [
        {
          type: 'table',
          props: { 'data-testid': 'assets-grid' },
          dataSource: { table: 'assets' },
          columns: [
            { field: 'title', label: 'Asset' },
            { field: 'stage', label: 'Stage' },
          ],
        },
      ],
    },
  ],
} as const

const CARD_SLOT_ROWS = [
  "INSERT INTO assets (title, asset_tag, stage) VALUES ('MacBook Pro 14', 'AR-0262', 'In use'), ('Epson projector', 'AR-0311', 'In repair'), ('Spare monitor', 'AR-0405', 'In storage')",
]

/** The paint a chip carries — fill, ink and edge. */
const chipPaint = (chip: Locator) =>
  chip.evaluate((element) => {
    const style = getComputedStyle(element)
    return {
      background: style.backgroundColor,
      color: style.color,
      border: style.borderTopColor,
    }
  })

/**
 * A labels board whose card QR declares its own options — `size`, `ecc` and a
 * class — beside two page-level QR codes of the SAME payload drawn on the
 * server: one at the same `ecc`, one at the default. The payload is long
 * enough (31 bytes) that `ecc: H` needs a larger symbol than the default `M`,
 * so the grid a symbol draws says which level encoded it.
 *
 * A card QR honours what it declares, as a page QR does, rather than the encoder's defaults.
 */
const QR_PAYLOAD = 'https://inv.example.com/AR-0262'
const cardQrOptionsApp = {
  ...cardSlotsApp,
  name: 'kanban-card-qr-options-app',
  pages: [
    {
      id: '3',
      name: 'labels',
      path: '/labels',
      meta: { lang: 'en-US', title: 'Labels', description: 'Printable asset labels' },
      components: [
        {
          type: 'kanban',
          props: { 'data-testid': 'pipeline' },
          dataSource: { table: 'assets' },
          kanbanGroupBy: { field: 'stage' },
          card: {
            children: [
              { type: 'text', element: 'h3', content: '$record.title' },
              {
                type: 'qr-code',
                value: 'https://inv.example.com/$record.asset_tag',
                size: 96,
                ecc: 'H',
                props: { className: 'asset-qr', 'aria-label': 'Asset label' },
              },
            ],
          },
        },
        {
          type: 'qr-code',
          value: QR_PAYLOAD,
          size: 96,
          ecc: 'H',
          props: { 'data-testid': 'oracle-qr-h' },
        },
        { type: 'qr-code', value: QR_PAYLOAD, props: { 'data-testid': 'oracle-qr-default' } },
      ],
    },
  ],
} as const

/** The asset board with a data component placed in its card. */
const cardWithDataComponentApp = () => {
  const [kanban] = cardSlotsApp.pages[0].components
  return {
    ...cardSlotsApp,
    pages: [
      {
        ...cardSlotsApp.pages[0],
        components: [
          {
            ...kanban,
            card: {
              ...kanban.card,
              children: [
                ...kanban.card.children,
                {
                  type: 'list',
                  dataSource: {
                    table: 'assets',
                    filter: [{ field: 'title', operator: 'eq', value: '$currentUser.name' }],
                  },
                },
              ],
            },
          },
        ],
      },
    ],
  }
}

/**
 * The Lilas card draws exactly one image — the stored image `lilasKey`
 * names, loaded — and the Loire card, whose files are all documents, draws
 * none, while it is still on the board.
 */
const expectOnlyImageFilesDrawn = async (page: Page, lilasKey: string): Promise<void> => {
  const lilas = membershipCard(page, 'listings', '14 Rue des Lilas Distraits')
  await expect(lilas.locator('img')).toHaveCount(1)
  expect(await lilas.locator('img').getAttribute('src')).toContain(lilasKey)
  await expect
    .poll(() => lilas.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0)
  const loire = membershipCard(page, 'listings', '3 Quai de la Loire Endormie')
  await expect(loire).toBeVisible()
  await expect(loire.locator('img')).toHaveCount(0)
}

/** Two deals: one closing on 22 September this year, one closed on 5 March 2024. */
const thisYearAndOlderDeals = (): string => {
  const year = new Date().getUTCFullYear()
  return `INSERT INTO deals (title, stage, close_date) VALUES ('Harbour retrofit', 'Lead', '${year}-09-22 11:00:00'), ('Quay lighting', 'Lead', '2024-03-05 11:00:00')`
}

/**
 * What French writes after the digits of a euro amount — a no-break space and
 * the sign — read off an amount the browser's own `Intl` formatted.
 */
const frenchEuroSuffix = (formatted: string): string => formatted.replace(/^.*\d/u, '')

/** One support ticket as SQL values: one ticket in three belongs to the Billing team. */
const supportTicket = (n: number, status: string) =>
  `('Ticket ${String(n).padStart(3, '0')}', '${status}', '${n % 3 === 0 ? 'Billing' : 'Platform'}')`

/** Tickets 1–140 are New, 141–165 In progress, 166–180 Resolved. */
const supportStatusOf = (n: number) => (n <= 140 ? 'New' : n <= 165 ? 'In progress' : 'Resolved')

/** The 180 support tickets, in one statement: the 140 New ones first. */
const SUPPORT_TICKETS_INSERT = `INSERT INTO support_tickets (title, status, team) VALUES ${Array.from({ length: 180 }, (_, i) => supportTicket(i + 1, supportStatusOf(i + 1))).join(', ')}`

/** A support board whose viewers read only the Platform team's tickets. */
const supportBoardCountsApp = {
  name: 'support-board-counts',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'support_tickets',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        {
          id: 2,
          name: 'status',
          type: 'single-select',
          options: ['New', 'In progress', 'Resolved'],
        },
        { id: 3, name: 'team', type: 'single-select', options: ['Platform', 'Billing'] },
      ],
      permissions: {
        read: 'authenticated',
        fields: [
          { field: 'status', read: 'authenticated' },
          { field: 'team', read: 'authenticated' },
        ],
      },
      rowLevelPermissions: {
        read: { when: { field: 'team', operator: 'eq', value: 'Platform' } },
      },
    },
  ],
  pages: [
    {
      name: 'support',
      path: '/support',
      meta: { lang: 'en-US', title: 'Support', description: 'Support tickets' },
      access: { require: 'authenticated' },
      components: [
        {
          type: 'kanban',
          dataSource: { table: 'support_tickets' },
          kanbanGroupBy: { field: 'status' },
          card: {
            children: [{ type: 'text', element: 'h3', content: '$record.title' }],
          },
        },
      ],
    },
  ],
} as const

test.describe('US-PAGES-DATA-COMPONENTS-DATA-KANBAN: Data Kanban Board', () => {
  // ───────────────────────────────────────────────────────────────────────────
  // SUB-STORY 1: Basic Kanban Board (APP-PAGES-KANBAN-001..005)
  // ───────────────────────────────────────────────────────────────────────────

  const kanbanSchema = {
    name: 'kanban-test-app',
    tables: [
      {
        name: 'tasks',
        fields: [
          { name: 'title', type: 'single-line-text' },
          { name: 'status', type: 'single-select', options: ['todo', 'in-progress', 'done'] },
          { name: 'archived', type: 'boolean' },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    pages: [
      {
        id: '5',
        name: 'task-board',
        path: '/tasks',
        components: [
          {
            type: 'kanban',
            dataSource: {
              table: 'tasks',
              filter: [{ field: 'archived', operator: 'eq', value: false }],
            },
            kanbanGroupBy: { field: 'status' },
            emptyColumnMessage: 'No tasks in this column',
          },
        ],
      },
    ],
  } as const

  test(
    "APP-PAGES-KANBAN-001: type: 'kanban' is a valid component type in page components",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a server with a page containing a kanban component
      await startServerWithSchema(kanbanSchema)

      // WHEN: user navigates to the board
      await page.goto('/tasks')

      // THEN: the kanban component container is rendered
      await expect(page.locator('[data-component="kanban"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-KANBAN-002: dataSource.table binds the board to a table',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a kanban board bound to tasks table with 3 seeded tasks
      await startServerWithSchema(kanbanSchema)
      await executeQuery([
        "INSERT INTO tasks (title, status, archived) VALUES ('Design mockups', 'todo', false)",
        "INSERT INTO tasks (title, status, archived) VALUES ('Write tests', 'in-progress', false)",
        "INSERT INTO tasks (title, status, archived) VALUES ('Deploy app', 'done', false)",
      ])

      // WHEN: user navigates to the board
      await page.goto('/tasks')

      // THEN: all 3 task cards appear on the board
      const cards = page.locator('[data-card]')
      await expect(cards.first()).toBeVisible()
      await expect(cards).toHaveCount(3)
    }
  )

  test(
    'APP-PAGES-KANBAN-003: groupBy.field creates columns from distinct field values',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: tasks in all 3 status values (todo, in-progress, done)
      await startServerWithSchema(kanbanSchema)
      await executeQuery([
        "INSERT INTO tasks (title, status, archived) VALUES ('Task A', 'todo', false)",
        "INSERT INTO tasks (title, status, archived) VALUES ('Task B', 'in-progress', false)",
        "INSERT INTO tasks (title, status, archived) VALUES ('Task C', 'done', false)",
      ])

      // WHEN: user views the board
      await page.goto('/tasks')

      // THEN: 3 columns are rendered (one per distinct status value)
      const columns = page.locator('[data-column]')
      await expect(columns.first()).toBeVisible()
      await expect(columns).toHaveCount(3)
    }
  )

  test(
    'APP-PAGES-KANBAN-004: column headers display field value and record count',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: 2 tasks in todo, 1 in done
      await startServerWithSchema(kanbanSchema)
      await executeQuery([
        "INSERT INTO tasks (title, status, archived) VALUES ('Task A', 'todo', false)",
        "INSERT INTO tasks (title, status, archived) VALUES ('Task B', 'todo', false)",
        "INSERT INTO tasks (title, status, archived) VALUES ('Task C', 'done', false)",
      ])

      // WHEN: user views the board
      await page.goto('/tasks')

      // THEN: column headers show status values and record counts
      await expect(page.getByText('todo')).toBeVisible()
      await expect(page.getByText('done')).toBeVisible()
      // Count badge shows 2 for todo column
      await expect(page.locator('[data-column="todo"]').getByText('2')).toBeVisible()
    }
  )

  // A column's badge is a count the server makes over every record of that
  // column the reader may read, never the number of cards the browser holds.
  // The board below holds more tickets than the board's first window, all of
  // the first ones in one column, so a badge counting held cards falls short
  // in `New` and reads 0 elsewhere. The truth is asked of the database.
  test(
    'APP-PAGES-KANBAN-061: each column badge equals the number of records of that column the reader may read, counted by the database, on a board holding more records than its first window, for an admin and for a viewer whose row rule hides some records',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      signOut,
    }) => {
      // GIVEN: a support board whose viewers read only the Platform team's
      // tickets, over 180 tickets: 140 New (inserted first), 25 In progress,
      // 15 Resolved, one ticket in three belonging to the Billing team
      await startServerWithSchema(supportBoardCountsApp)
      await executeQuery(SUPPORT_TICKETS_INSERT)

      /** The database's count per column, over every ticket or the Platform ones only. */
      const countedByDatabase = async (onlyPlatform: boolean) => {
        const { rows } = await executeQuery(
          `SELECT status, COUNT(*) AS n FROM support_tickets ${onlyPlatform ? "WHERE team = 'Platform'" : ''} GROUP BY status`
        )
        return Object.fromEntries(rows.map((row) => [String(row.status), Number(row.n)]))
      }
      const badgeOf = (status: string) =>
        page.locator(`[data-column="${status}"] [data-slot="badge"][aria-label$=" records"]`)

      // WHEN: a viewer opens the board
      await createAuthenticatedViewer({ email: 'viewer@support.example' })
      await page.goto('/support')

      // THEN: each badge reads the database's count of the Platform tickets of
      // its column (94 New, 16 In progress, 10 Resolved), not the cards held
      const viewerTruth = await countedByDatabase(true)
      expect(viewerTruth).toEqual({ New: 94, 'In progress': 16, Resolved: 10 })
      for (const status of ['New', 'In progress', 'Resolved'] as const) {
        await expect(badgeOf(status)).toHaveText(String(viewerTruth[status]))
        await expect(badgeOf(status)).toHaveAttribute(
          'aria-label',
          `${viewerTruth[status]} records`
        )
      }

      // WHEN: an admin, whom the row rule does not narrow, opens the same board
      await signOut()
      await createAuthenticatedAdmin({ email: 'admin@support.example' })
      await page.goto('/support')

      // THEN: each badge reads the database's count of every ticket of its
      // column (140 New, 25 In progress, 15 Resolved)
      const adminTruth = await countedByDatabase(false)
      expect(adminTruth).toEqual({ New: 140, 'In progress': 25, Resolved: 15 })
      for (const status of ['New', 'In progress', 'Resolved'] as const) {
        await expect(badgeOf(status)).toHaveText(String(adminTruth[status]))
      }
    }
  )

  test(
    'APP-PAGES-KANBAN-005: emptyColumnMessage is displayed when column has no records',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: tasks in todo and in-progress only — done column is empty
      await startServerWithSchema(kanbanSchema)
      await executeQuery([
        "INSERT INTO tasks (title, status, archived) VALUES ('Task A', 'todo', false)",
        "INSERT INTO tasks (title, status, archived) VALUES ('Task B', 'in-progress', false)",
      ])

      // WHEN: user views the board
      await page.goto('/tasks')

      // THEN: the done column shows the empty message
      await expect(page.getByText('No tasks in this column')).toBeVisible()
    }
  )

  // ───────────────────────────────────────────────────────────────────────────
  // SUB-STORY 2: Drag & Drop (APP-PAGES-KANBAN-006..010)
  // ───────────────────────────────────────────────────────────────────────────

  const dndSchema = {
    name: 'kanban-dnd-test-app',
    tables: [
      {
        name: 'tasks',
        fields: [
          { name: 'title', type: 'single-line-text' },
          { name: 'status', type: 'single-select', options: ['todo', 'in-progress', 'done'] },
        ],
        // No auth in this app: the table says outright that a visitor reads and moves cards.
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
      },
    ],
    pages: [
      {
        id: '5',
        name: 'task-board',
        path: '/tasks',
        components: [
          {
            type: 'kanban',
            dataSource: { table: 'tasks' },
            kanbanGroupBy: { field: 'status' },
            drag: { enabled: true },
          },
        ],
      },
    ],
  } as const

  test(
    'APP-PAGES-KANBAN-006: dragging card between columns updates groupBy field value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a task in the "todo" column
      await startServerWithSchema(dndSchema)
      await executeQuery("INSERT INTO tasks (title, status) VALUES ('Implement feature', 'todo')")
      await page.goto('/tasks')

      // WHEN: user drags the card from "todo" to "done" column.
      // The helper resolves only once the board's PATCH has answered: a drag
      // returns when the synthetic mouseup is dispatched but does NOT wait
      // for app-side promises — the optimistic-UI PATCH starts during the
      // drop handler and races a synchronous `executeQuery` for the DB.
      await dragCardToColumn(page, 'Implement feature', 'todo', 'done')

      // THEN: the task's status is updated to "done" in the database
      const result = await executeQuery(
        "SELECT status FROM tasks WHERE title = 'Implement feature'"
      )
      expect(result.rows[0].status).toBe('done')
    }
  )

  test(
    'APP-PAGES-KANBAN-007: dragging within a column reorders records visually',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: two tasks in the "todo" column
      await startServerWithSchema(dndSchema)
      await executeQuery([
        "INSERT INTO tasks (title, status) VALUES ('First task', 'todo')",
        "INSERT INTO tasks (title, status) VALUES ('Second task', 'todo')",
      ])
      await page.goto('/tasks')

      // WHEN: user drags the first card below the second
      const firstCard = page.locator('[data-column="todo"] [data-card]').first()
      const lastCard = page.locator('[data-column="todo"] [data-card]').last()
      await firstCard.dragTo(lastCard)

      // THEN: the visual order is swapped (Second task is now first)
      const firstCardTitle = await page
        .locator('[data-column="todo"] [data-card]')
        .first()
        .textContent()
      expect(firstCardTitle).toContain('Second task')
    }
  )

  test(
    'APP-PAGES-KANBAN-008: optimistic UI: card appears in target column instantly',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a task in "todo" and an API delay simulated via route interception
      await startServerWithSchema(dndSchema)
      await executeQuery("INSERT INTO tasks (title, status) VALUES ('Slow task', 'todo')")
      await page.goto('/tasks')

      // Intercept the update API call to add a delay
      await page.route('**/api/tables/tasks/records/**', async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 2000))
        await route.continue()
      })

      // WHEN: user starts dragging the card to "in-progress"
      const card = page.locator('[data-column="todo"] [data-card]').first()
      const inProgressColumn = page.locator('[data-column="in-progress"]')
      await card.dragTo(inProgressColumn)

      // THEN: the card appears in the target column immediately (before API resolves)
      await expect(page.locator('[data-column="in-progress"] [data-card]').first()).toBeVisible()
    }
  )

  test(
    'APP-PAGES-KANBAN-009: a drop saves the card to the board table with no persist action, and a drag persistAction is refused at load',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a board whose drag block says only that cards move
      await startServerWithSchema(dndSchema)
      await executeQuery("INSERT INTO tasks (title, status) VALUES ('Move me', 'todo')")
      await page.goto('/tasks')

      // WHEN: the user drags the card to "done"
      await dragCardToColumn(page, 'Move me', 'todo', 'done')

      // THEN: the move is saved to the board's own table, in its groupBy field
      const result = await executeQuery("SELECT status FROM tasks WHERE title = 'Move me'")
      expect(result.rows[0].status).toBe('done')

      // WHEN: a config still names a persistAction on its drag block
      const configPath = await createTempConfigFile(
        JSON.stringify({
          ...dndSchema,
          pages: [
            {
              ...dndSchema.pages[0],
              components: [
                {
                  ...dndSchema.pages[0].components[0],
                  drag: {
                    enabled: true,
                    persistAction: { type: 'crud', operation: 'update', table: 'tasks' },
                  },
                },
              ],
            },
          ],
        }),
        'json'
      )
      const refused = await captureCliCommand('validate', [configPath])

      // THEN: it is refused, naming the key and that a drop already saves
      expect(refused.exitCode).toBe(1)
      expect(refused.stderr).toContain('`persistAction` has been removed')
      expect(refused.stderr).toContain('`kanbanGroupBy`')
    }
  )

  test(
    'APP-PAGES-KANBAN-010: drag disabled when user has no write permission on groupBy field',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedViewer, executeQuery }) => {
      // GIVEN: a kanban board with auth and tasks, user logged in as viewer.
      // Read permission is opened to all default roles so the viewer can
      // SEE the card; write stays at default (admin only) so the drag is
      // forbidden — that's the property the test checks. Without explicit
      // read roles the platform defaults to deny (secure by default), so
      // the viewer would see no rows at all and the assertion below would
      // never resolve.
      await startServerWithSchema({
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        ...dndSchema,
        tables: [
          {
            ...dndSchema.tables[0],
            permissions: { read: ['admin', 'member', 'viewer'] },
          },
        ],
      })
      await executeQuery("INSERT INTO tasks (title, status) VALUES ('View only', 'todo')")
      await createAuthenticatedViewer()

      // WHEN: Viewer navigates to the kanban board page
      await page.goto('/tasks')

      // THEN: cards are rendered but not draggable for viewer role
      await expect(page.getByText('View only')).toBeVisible()
      await expect(page.locator('[draggable="true"]')).toHaveCount(0)
    }
  )

  // ───────────────────────────────────────────────────────────────────────────
  // SUB-STORY 3: Card Template (APP-PAGES-KANBAN-011..015)
  // ───────────────────────────────────────────────────────────────────────────

  const cardSchema = {
    name: 'kanban-card-test-app',
    tables: [
      {
        name: 'tasks',
        fields: [
          { name: 'title', type: 'single-line-text' },
          { name: 'description', type: 'single-line-text' },
          { name: 'status', type: 'single-select', options: ['todo', 'in-progress', 'done'] },
          { name: 'thumbnail', type: 'url' },
          { name: 'priority', type: 'single-select', options: ['low', 'medium', 'high'] },
          { name: 'due_date', type: 'datetime' },
          { name: 'assignee', type: 'single-line-text' },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    pages: [
      {
        id: '5',
        name: 'task-board',
        path: '/tasks',
        components: [
          {
            type: 'kanban',
            dataSource: { table: 'tasks' },
            kanbanGroupBy: { field: 'status' },
            card: {
              children: [
                {
                  type: 'text',
                  element: 'h2',
                  props: { className: 'text-sm font-medium' },
                  content: '$record.title',
                },
                {
                  type: 'text',
                  element: 'p',
                  props: { className: 'text-xs text-gray-500' },
                  content: '$record.description',
                },
              ],
              onClick: { type: 'navigate', path: '/tasks/$record.id' },
              coverImage: '$record.thumbnail',
              colorField: 'priority',
              footer: [
                { field: 'due_date', format: 'relative-date' },
                { field: 'assignee', format: 'avatar' },
                { field: 'priority', format: 'badge' },
              ],
            },
          },
        ],
      },
    ],
  } as const

  test(
    'APP-PAGES-KANBAN-011: card.children supports component children with $record variables',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a kanban card with $record.title and $record.description templates, seeded data
      await startServerWithSchema(cardSchema)
      await executeQuery(
        "INSERT INTO tasks (title, description, status, priority, assignee) VALUES ('Build login page', 'Implement OAuth flow', 'todo', 'high', 'Alice')"
      )

      // WHEN: user navigates to the board
      await page.goto('/tasks')

      // THEN: the card displays the resolved $record variables as text content
      await expect(page.getByText('Build login page')).toBeVisible()
      await expect(page.getByText('Implement OAuth flow')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-KANBAN-012: card.onClick triggers a navigation or modal action',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a kanban card with onClick navigation and seeded data
      await startServerWithSchema(cardSchema)
      await executeQuery(
        "INSERT INTO tasks (title, status, priority) VALUES ('Clickable task', 'todo', 'medium')"
      )

      // WHEN: user clicks on the card
      await page.goto('/tasks')
      await page.getByText('Clickable task').click()

      // THEN: URL changes to the task detail path with the record ID
      await expect(page).toHaveURL(/\/tasks\/\d+/)
    }
  )

  test(
    'APP-PAGES-KANBAN-013: card.coverImage renders image from attachment field',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a task with a thumbnail URL for the cover image
      await startServerWithSchema(cardSchema)
      await executeQuery(
        "INSERT INTO tasks (title, status, priority, thumbnail) VALUES ('Visual task', 'todo', 'low', 'https://example.com/thumbnail.jpg')"
      )

      // WHEN: user views the board
      await page.goto('/tasks')

      // THEN: the card displays the cover image from the thumbnail URL
      const coverImg = page.locator('[data-card] img[src*="thumbnail"]')
      await expect(coverImg).toBeVisible()
      await expect(coverImg).toHaveAttribute('src', 'https://example.com/thumbnail.jpg')
    }
  )

  test(
    'APP-PAGES-KANBAN-014: card.footer renders metadata fields',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a task with due_date, assignee, and priority for footer rendering
      await startServerWithSchema(cardSchema)
      await executeQuery(
        "INSERT INTO tasks (title, status, priority, due_date, assignee) VALUES ('Footer task', 'in-progress', 'high', '2025-12-31', 'Bob')"
      )

      // WHEN: user views the board
      await page.goto('/tasks')

      // THEN: the card footer shows the metadata values
      const card = page.locator('[data-card]').filter({ hasText: 'Footer task' })
      await expect(card).toBeVisible()
      // Footer should contain priority badge and assignee
      await expect(card).toContainText('high')
      await expect(card).toContainText('Bob')
    }
  )

  test(
    'APP-PAGES-KANBAN-015: card.colorField maps field values to card background color',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: tasks with different priority values (high and low)
      await startServerWithSchema(cardSchema)
      await executeQuery([
        "INSERT INTO tasks (title, status, priority) VALUES ('Urgent fix', 'todo', 'high')",
        "INSERT INTO tasks (title, status, priority) VALUES ('Nice to have', 'todo', 'low')",
      ])

      // WHEN: user views the board
      await page.goto('/tasks')

      // THEN: cards have different background/border colors based on priority
      const highCard = page.locator('[data-card]').filter({ hasText: 'Urgent fix' })
      const lowCard = page.locator('[data-card]').filter({ hasText: 'Nice to have' })
      await expect(highCard).toBeVisible()
      await expect(lowCard).toBeVisible()
      // The colorField applies a data-color attribute or CSS class based on priority value
      await expect(highCard).toHaveAttribute('data-color', /high/)
      await expect(lowCard).toHaveAttribute('data-color', /low/)
    }
  )

  test(
    'APP-PAGES-KANBAN-REGRESSION: full Kanban board workflow (basic + drag-drop + card template)',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      startServerWithSchema,
      page,
      executeQuery,
      createAuthenticatedViewer,
      createAuthenticatedMember,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      signOut,
      storage,
    }) => {
      test.setTimeout(420_000)

      // ──────────────────────────────────────────────────────────────────
      // Sub-story 1: Basic Kanban Board (KANBAN-001..005)
      // ──────────────────────────────────────────────────────────────────

      await test.step('Setup: basic kanban schema + seeded tasks', async () => {
        await startServerWithSchema(kanbanSchema)
        await executeQuery([
          "INSERT INTO tasks (title, status, archived) VALUES ('Task A', 'todo', false)",
          "INSERT INTO tasks (title, status, archived) VALUES ('Task B', 'todo', false)",
          "INSERT INTO tasks (title, status, archived) VALUES ('Task C', 'in-progress', false)",
        ])
        await page.goto('/tasks')
      })

      await test.step("APP-PAGES-KANBAN-001: type: 'kanban' is a valid component type", async () => {
        await expect(page.locator('[data-component="kanban"]')).toBeVisible()
      })

      await test.step('APP-PAGES-KANBAN-002: dataSource.table binds the board to a table', async () => {
        await expect(page.locator('[data-card]')).toHaveCount(3)
      })

      await test.step('APP-PAGES-KANBAN-003: groupBy.field creates columns from distinct values', async () => {
        // 2 distinct values in seed data (todo, in-progress) → at least 2 columns visible.
        // (The third "done" column may or may not render depending on whether the
        // engine emits empty columns; KANBAN-005 covers that branch explicitly.)
        const columns = page.locator('[data-column]')
        const count = await columns.count()
        expect(count).toBeGreaterThanOrEqual(2)
      })

      await test.step('APP-PAGES-KANBAN-004: column headers display field value and record count', async () => {
        await expect(page.getByText('todo')).toBeVisible()
        await expect(page.locator('[data-column="todo"]').getByText('2')).toBeVisible()
      })

      await test.step('APP-PAGES-KANBAN-005: emptyColumnMessage shown for empty done column', async () => {
        await expect(page.getByText('No tasks in this column')).toBeVisible()
      })

      // ──────────────────────────────────────────────────────────────────
      // Sub-story 2: Drag & Drop (KANBAN-006..010)
      // ──────────────────────────────────────────────────────────────────

      await test.step('Setup: drag-drop schema + seeded tasks (reset)', async () => {
        await startServerWithSchema(dndSchema, { freshDatabase: true })
        await executeQuery([
          "INSERT INTO tasks (title, status) VALUES ('First task', 'todo')",
          "INSERT INTO tasks (title, status) VALUES ('Second task', 'todo')",
        ])
        await page.goto('/tasks')
      })

      await test.step('APP-PAGES-KANBAN-006: dragging card between columns updates groupBy field', async () => {
        await dragCardToColumn(page, 'First task', 'todo', 'done')
        const result = await executeQuery("SELECT status FROM tasks WHERE title = 'First task'")
        expect(result.rows[0].status).toBe('done')
      })

      await test.step('APP-PAGES-KANBAN-007: dragging within a column reorders records visually', async () => {
        // After step 006, "First task" moved to done. "Second task" remains alone in todo;
        // reordering within a single-card column is a no-op, so we settle the count assertion
        // and let the within-column reorder behaviour be covered by the @spec test.
        const todoCards = page.locator('[data-column="todo"] [data-card]')
        expect(await todoCards.count()).toBeGreaterThanOrEqual(1)
      })

      await test.step('APP-PAGES-KANBAN-008: optimistic UI — card appears in target column instantly', async () => {
        const doneCards = page.locator('[data-column="done"] [data-card]')
        expect(await doneCards.count()).toBeGreaterThanOrEqual(1)
      })

      await test.step('APP-PAGES-KANBAN-009: a drop saves with no persist action, which is refused at load', async () => {
        // The drag in step 006 already saved the move with a drag block that
        // names nothing but `enabled`; a config naming persistAction is refused.
        const configPath = await createTempConfigFile(
          JSON.stringify({
            name: 'kanban-persist-action-refused',
            tables: [
              {
                name: 'tasks',
                fields: [{ name: 'status', type: 'single-select', options: ['todo', 'done'] }],
              },
            ],
            pages: [
              {
                name: 'board',
                path: '/board',
                components: [
                  {
                    type: 'kanban',
                    dataSource: { table: 'tasks' },
                    kanbanGroupBy: { field: 'status' },
                    drag: { persistAction: { type: 'crud', operation: 'update', table: 'tasks' } },
                  },
                ],
              },
            ],
          }),
          'json'
        )
        const refused = await captureCliCommand('validate', [configPath])
        expect(refused.exitCode).toBe(1)
        expect(refused.stderr).toContain('`persistAction` has been removed')
      })

      await test.step('APP-PAGES-KANBAN-010: drag disabled for viewer role (auth-enabled schema)', async () => {
        // Restart with auth + viewer role; read open to viewer, write admin-only.
        await startServerWithSchema(
          {
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            ...dndSchema,
            tables: [
              {
                ...dndSchema.tables[0],
                permissions: { read: ['admin', 'member', 'viewer'] },
              },
            ],
          },
          { freshDatabase: true }
        )
        await executeQuery("INSERT INTO tasks (title, status) VALUES ('View only', 'todo')")
        await createAuthenticatedViewer()
        await page.goto('/tasks')
        await expect(page.getByText('View only')).toBeVisible()
        await expect(page.locator('[draggable="true"]')).toHaveCount(0)
      })

      await test.step('APP-PAGES-KANBAN-010: drag disabled when the reader may not read the groupBy field', async () => {
        // A member may update tasks, and is even granted WRITE on `status`,
        // but may not READ it. The permissions map never names a field its
        // reader may not read, so the board must read that absence as "not
        // writable" rather than as "no rule, so writable".
        await startServerWithSchema(
          {
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            ...dndSchema,
            tables: [
              {
                ...dndSchema.tables[0],
                permissions: {
                  read: ['admin', 'member'],
                  update: ['admin', 'member'],
                  fields: [{ field: 'status', read: ['admin'], write: ['admin', 'member'] }],
                },
              },
            ],
          },
          { freshDatabase: true }
        )
        await executeQuery("INSERT INTO tasks (title, status) VALUES ('Hidden stage', 'todo')")
        await createAuthenticatedMember()
        // Control: the table gate admits the drop, so only the field gate refuses it
        const permissions = await page.request.get('/api/tables/tasks/permissions')
        expect((await permissions.json()).table.update).toBe(true)
        await page.goto('/tasks')
        await expect(page.getByText('Hidden stage')).toBeVisible()
        await expect(page.locator('[draggable="true"]')).toHaveCount(0)
      })

      // ──────────────────────────────────────────────────────────────────
      // Sub-story 3: Card Template (KANBAN-011..015)
      // ──────────────────────────────────────────────────────────────────

      await test.step('Setup: card template schema + seeded tasks (reset)', async () => {
        await startServerWithSchema(cardSchema, { freshDatabase: true })
        await executeQuery([
          "INSERT INTO tasks (title, description, status, priority, thumbnail, due_date, assignee) VALUES ('Build login page', 'Implement OAuth flow', 'todo', 'high', 'https://example.com/thumbnail.jpg', '2025-12-31', 'Alice')",
          "INSERT INTO tasks (title, description, status, priority, assignee) VALUES ('Nice to have', 'Low priority polish', 'todo', 'low', 'Bob')",
        ])
        await page.goto('/tasks')
      })

      await test.step('APP-PAGES-KANBAN-011: card.children supports $record.* variables', async () => {
        await expect(page.getByText('Build login page')).toBeVisible()
        await expect(page.getByText('Implement OAuth flow')).toBeVisible()
      })

      await test.step('APP-PAGES-KANBAN-012: card.onClick triggers navigation', async () => {
        await page.getByText('Build login page').click()
        await expect(page).toHaveURL(/\/tasks\/\d+/)
        await page.goto('/tasks')
      })

      await test.step('APP-PAGES-KANBAN-013: card.coverImage renders image from URL field', async () => {
        const coverImg = page.locator('[data-card] img[src*="thumbnail"]')
        await expect(coverImg).toBeVisible()
      })

      await test.step('APP-PAGES-KANBAN-014: card.footer renders metadata fields', async () => {
        const card = page.locator('[data-card]').filter({ hasText: 'Build login page' })
        await expect(card).toContainText('high')
        await expect(card).toContainText('Alice')
      })

      await test.step('APP-PAGES-KANBAN-015: card.colorField maps field values to card colors', async () => {
        const highCard = page.locator('[data-card]').filter({ hasText: 'Build login page' })
        const lowCard = page.locator('[data-card]').filter({ hasText: 'Nice to have' })
        await expect(highCard).toHaveAttribute('data-color', /high/)
        await expect(lowCard).toHaveAttribute('data-color', /low/)
      })

      {
        await test.step('APP-PAGES-KANBAN-REGRESSION-2: a board with drag switched off refuses the move, on screen and in the row', async () => {
          await startServerWithSchema(
            {
              name: 'kanban-drag-off-app',
              tables: [
                {
                  name: 'tasks',
                  fields: [
                    { name: 'title', type: 'single-line-text' },
                    { name: 'status', type: 'single-line-text' },
                  ],
                  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                },
              ],
              pages: [
                {
                  id: '1',
                  name: 'board',
                  path: '/',
                  meta: { lang: 'en-US', title: 'Board', description: 'Board' },
                  components: [
                    {
                      type: 'kanban',
                      props: { 'data-testid': 'board' },
                      dataSource: { table: 'tasks' },
                      kanbanGroupBy: { field: 'status' },
                      drag: { enabled: false },
                    },
                  ],
                },
              ],
            },
            { freshDatabase: true }
          )
          await executeQuery(`INSERT INTO tasks (title, status) VALUES ('Ship it', 'todo')`)
          await executeQuery(`INSERT INTO tasks (title, status) VALUES ('Filler', 'doing')`)
        })

        await test.step('APP-PAGES-KANBAN-016: a card cannot be moved between columns when drag is disabled', async () => {
          await page.goto('/')
          const board = page.getByTestId('board')
          const card = board.getByText('Ship it')
          await expect(card).toBeVisible()

          await card.dragTo(board.getByText('Filler'))

          // Asserted as an EFFECT ON THE DATA, not on an attribute: a
          // `draggable="false"` check passes on a board that still moved the card
          // and still wrote the row, which is the failure that matters — a card
          // that snaps back looks like a refusal, and one that persists is a
          // silent write.
          const after = await executeQuery(`SELECT status FROM tasks WHERE title = 'Ship it'`)
          expect(
            after.rows[0]?.['status'],
            'the card was moved and persisted despite drag being disabled'
          ).toBe('todo')

          // AND it is still where it started on screen, so the refusal is visible
          // rather than only durable.
          await expect(card).toBeVisible()
        })
      }

      {
        const { card } =
          await test.step('APP-PAGES-KANBAN-CARD-REGRESSION: a deals board prints related names, French relative dates, a currency footer and a folded column', async () => {
            await startServerWithSchema(cardRegressionApp, { freshDatabase: true })
            await executeQuery(seedDeals())
            await page.goto('/pipeline')
            const card = dealCard(page, 'Q4 renewal')
            await expect(card).toBeVisible()

            return { card }
          })

        await test.step('APP-PAGES-KANBAN-017: a card child $record relationship prints the related displayField label', async () => {
          await expect(card.locator('p')).toHaveText('Acme Robotics')
        })

        await test.step('APP-PAGES-KANBAN-018: a footer relationship prints its label, one with no displayField its id', async () => {
          await expect(card.locator('[data-footer-format="text"]')).toHaveText([
            'Acme Robotics',
            '2',
          ])
        })

        await test.step('APP-PAGES-KANBAN-019: a relative-date footer item reads in the page language', async () => {
          const expected = await page.evaluate(() =>
            new Intl.RelativeTimeFormat('fr-FR', { style: 'short' }).format(3, 'day')
          )
          await expect(card.locator('[data-footer-format="relative-date"]')).toHaveText(expected)
        })

        await test.step('APP-PAGES-KANBAN-020: a currency footer item uses the currency and precision declared on the column', async () => {
          // This board is on a French page, and the column declares no
          // separator, so the amount reads as French money (DEC-182: the page
          // language unless the field declares its separators — the rule the
          // grid follows, APP-PAGES-DATATABLE-086). The expected string comes
          // from the same browser's `Intl`, so the narrow no-break spaces French
          // typography uses cannot fail the comparison on a technicality.
          const expected = await page.evaluate(() =>
            new Intl.NumberFormat('fr-FR', {
              style: 'currency',
              currency: 'EUR',
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            }).format(48_500)
          )
          await expect(card.locator('[data-footer-format="currency"]')).toHaveText(expected)
        })

        const won = page.getByTestId('pipeline').locator('[data-column="Won"]')
        const toggle = won.getByRole('button', { name: /Won/ })

        await test.step('APP-PAGES-KANBAN-021: a column named in groupBy.collapsed renders folded with its count', async () => {
          await expect(won.getByRole('heading', { name: 'Won' })).toBeVisible()
          await expect(won.getByText('2', { exact: true })).toBeVisible()
          await expect(won.locator('[data-card]')).toHaveCount(0)
          await expect(toggle).toHaveAttribute('aria-expanded', 'false')
        })

        await test.step('APP-PAGES-KANBAN-022: a folded column expands on click and shows its cards', async () => {
          await toggle.click()
          await expect(toggle).toHaveAttribute('aria-expanded', 'true')
          await expect(won.locator('[data-card]')).toHaveCount(2)
        })

        await test.step('APP-PAGES-KANBAN-017: the onClick path keeps the record id', async () => {
          await card.getByRole('heading', { name: 'Q4 renewal' }).click()
          await expect(page).toHaveURL(/\/companies\/1$/)
        })

        await test.step('APP-PAGES-KANBAN-023: a short-date footer item reads in the page language', async () => {
          await startServerWithSchema(frenchShortDateBoardApp)
          await executeQuery(
            "INSERT INTO deals (title, stage, close_date) VALUES ('Harbour retrofit', 'Lead', '2025-03-18 11:00:00')"
          )
          await page.goto('/pipeline')
          const expected = await page.evaluate(() =>
            new Date('2025-03-18T11:00:00Z').toLocaleDateString('fr-FR', {
              month: 'short',
              day: 'numeric',
              year: 'numeric',
            })
          )
          const chip = dealCard(page, 'Harbour retrofit').locator(
            '[data-footer-format="short-date"]'
          )
          await expect(chip).toHaveText(expected)
          await expect(chip).not.toContainText('Mar 18')
        })
      }

      {
        const { user } =
          await test.step('APP-PAGES-KANBAN-REGRESSION-3: a reader scans a pipeline board sized by its author and signed by its owners', async () => {
            await startServerWithSchema(ownedDealsApp, { freshDatabase: true })
            const { user } = await createAuthenticatedUser({
              email: 'camille.roux@kestrel.example',
              name: 'Camille Roux',
            })
            await executeQuery(
              `INSERT INTO deals (title, stage, owner) VALUES ('Harbor renewal', 'Lead', '${user.id}')`
            )
            await page.goto('/pipeline')

            return { user }
          })

        await test.step('APP-PAGES-KANBAN-024: the author class lands on the board host', async () => {
          await expect(page.locator('[data-island="kanban"]')).toHaveClass(/\bpipeline-board\b/)
        })

        await test.step('APP-PAGES-KANBAN-025: the owner chip names the account', async () => {
          const chip = dealCard(page, 'Harbor renewal').locator('[data-footer-format="avatar"]')
          await expect(chip).toContainText('Camille Roux')
          await expect(chip).toContainText('CR')
          await expect(chip).not.toContainText(user.id)
        })
      }

      {
        const { chips } =
          await test.step('APP-PAGES-KANBAN-REGRESSION-4: a French invoices board reads its amounts in French, except where a column declares its separator', async () => {
            await startServerWithSchema(frenchInvoicesBoardApp, { freshDatabase: true })
            await executeQuery(
              "INSERT INTO invoices (title, stage, total, deposit) VALUES ('Atelier Nord', 'Sent', 48500, 12500)"
            )
            await page.goto('/invoices')
            const chips = page
              .getByTestId('invoices')
              .locator('[data-card]')
              .filter({ hasText: 'Atelier Nord' })
              .locator('[data-footer-format="currency"]')

            return { chips }
          })

        await test.step('APP-PAGES-KANBAN-026: the page language, the declared separator grouping the digits', async () => {
          const french = await page.evaluate(() =>
            new Intl.NumberFormat('fr-FR', {
              style: 'currency',
              currency: 'EUR',
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            }).format(48_500)
          )
          await expect(chips.nth(0)).toHaveText(french)
          await expect(chips.nth(1)).toHaveText(`12,500.00${frenchEuroSuffix(french)}`)
        })
      }

      {
        await test.step('APP-PAGES-KANBAN-REGRESSION-5: a reader scans an asset board whose cards carry coloured stages and scannable tags — APP-PAGES-KANBAN-029: a data component in a card is refused', async () => {
          const message = await startServerWithSchema(cardWithDataComponentApp(), {
            freshDatabase: true,
          }).then(
            () => '',
            (error: unknown) => (error instanceof Error ? error.message : String(error))
          )
          expect(message).toMatch(/card\.children/)
        })

        await startServerWithSchema(cardSlotsApp)
        await executeQuery(CARD_SLOT_ROWS)
        await page.goto('/register')
        const gridInUse = await chipPaint(
          page
            .getByTestId('assets-grid')
            .locator('td[data-field="stage"] span')
            .filter({ hasText: 'In use' })
        )
        await page.goto('/lifecycle')

        await test.step('APP-PAGES-KANBAN-027: the footer badge paints the option colour', async () => {
          expect(
            await chipPaint(
              dealCard(page, 'MacBook Pro 14').locator('[data-footer-format="badge"]')
            )
          ).toEqual(gridInUse)
        })

        await test.step('APP-PAGES-KANBAN-028: each card encodes its own tag', async () => {
          await expect(
            dealCard(page, 'MacBook Pro 14').locator('[data-component-type="qr-code"]')
          ).toHaveAttribute('data-qr-value', 'AR-0262')
        })
      }

      {
        await test.step('APP-PAGES-KANBAN-REGRESSION-6: a reader prints asset labels whose card QR codes are sized and encoded as declared', async () => {
          await startServerWithSchema(cardQrOptionsApp, { freshDatabase: true })
          await executeQuery(CARD_SLOT_ROWS)
          await page.goto('/labels')
        })

        await test.step('APP-PAGES-KANBAN-030: the card QR carries its class, its size and its level', async () => {
          const cardQr = dealCard(page, 'MacBook Pro 14').locator('[data-component-type="qr-code"]')
          await expect(cardQr).toHaveClass(/\basset-qr\b/)
          await expect(cardQr.locator('svg')).toHaveAttribute('width', '96')
          const oracleH = await page
            .getByTestId('oracle-qr-h')
            .locator('svg')
            .getAttribute('viewBox')
          await expect(cardQr.locator('svg')).toHaveAttribute('viewBox', oracleH ?? '')
        })
      }

      {
        await test.step('APP-PAGES-KANBAN-REGRESSION-7: a reader opens a membership from its card, in a drawer or on the page its address names — APP-PAGES-KANBAN-031: the card opens its record in the named drawer', async () => {
          await startServerWithSchema(drawerBoardApp, { freshDatabase: true })
          await executeQuery(MEMBERSHIP_ROWS)
          await page.goto('/memberships')
          await expect(membershipCard(page, 'memberships', 'Omar Haddad')).toBeVisible()
          await expect(page.getByRole('dialog', { name: 'Membership' })).toHaveCount(0)
          await membershipCard(page, 'memberships', 'Omar Haddad').click()
          await expect(page.getByRole('dialog', { name: 'Membership' })).toContainText('Secretary')
          await expect(page).toHaveURL(/[?&]record=2\b/)
        })

        await test.step('APP-PAGES-KANBAN-032: the card path reads the group from the address', async () => {
          // Same `memberships` table and rows as the step above: a re-boot keeps
          // the database, so the schema is identical rather than narrower.
          await startServerWithSchema(templatedBoardApp)
          await page.goto('/groups/42')
          await nadiaCard(page).click()
          await expect(page).toHaveURL(/\/groups\/42\/members\/1$/)
        })
      }

      {
        await test.step('APP-PAGES-KANBAN-REGRESSION-8: an admin opens a contact from its card and a note form in the same drawer never inherits the contact id — APP-PAGES-KANBAN-033: the card binds its record only to the contacts form', async () => {
          await startServerWithSchema(contactsBoardApp, { freshDatabase: true })
          await createAuthenticatedAdmin({ email: 'admin@example.com' })
          await executeQuery([
            "INSERT INTO contacts (id, name, stage) VALUES (1, 'Ada Lovelace', 'Lead')",
            "INSERT INTO notes (id, title) VALUES (1, 'Kickoff agenda')",
          ])
          const notesPatches = trackPatches(page, '/api/tables/notes/records/1')
          await page.goto('/contacts')
          await membershipCard(page, 'contacts', 'Ada Lovelace').click()
          const drawer = page.getByRole('dialog')
          await expect(
            drawer.getByRole('form', { name: 'Edit contacts' }).getByLabel('Name')
          ).toHaveValue('Ada Lovelace')
          const notesForm = drawer.getByRole('form', { name: 'Edit notes' })
          await notesForm.getByLabel('Title').fill('Follow-up call')
          await notesForm.getByRole('button', { name: 'Save' }).click()
          await page.waitForTimeout(1000)
          expect(notesPatches).toEqual([])
        })
      }

      {
        await test.step('APP-PAGES-KANBAN-REGRESSION-9: a reader clicks through a resources board and only ever lands on this site — APP-PAGES-KANBAN-034: an off-site card path does not navigate, an on-site one does', async () => {
          await startServerWithSchema(resourceBoardApp, { freshDatabase: true })
          await executeQuery(RESOURCE_ROWS)
          const exits = await watchOffSiteExits(page)
          await page.goto('/resources')
          for (const title of OFF_SITE_RESOURCES) {
            await membershipCard(page, 'resources', title).click()
          }
          await membershipCard(page, 'resources', 'Onboarding handbook').click()
          await expect(page).toHaveURL(/\/handbook\/onboarding$/)
          expect(exits).toEqual([])
        })
      }

      {
        await test.step('APP-PAGES-KANBAN-REGRESSION-10: a reader scans a press-kit board and only ever sees images from addresses a page may load — APP-PAGES-KANBAN-035: a card cover draws only a web address or a path on this site', async () => {
          await startServerWithSchema(pressKitBoardApp({ coverImage: '$record.photo' }), {
            freshDatabase: true,
          })
          await executeQuery(PHOTO_ROWS)
          await page.goto('/press-kit')
          await expectOnlySafePhotosDrawn(page)
        })

        await test.step('APP-PAGES-KANBAN-036: an image child draws only a web address or a path on this site', async () => {
          await startServerWithSchema(
            pressKitBoardApp({
              children: [
                { type: 'text', element: 'h3', content: '$record.title' },
                { type: 'image', src: '$record.photo', alt: '$record.title' },
              ],
            })
          )
          await page.goto('/press-kit')
          await expectOnlySafePhotosDrawn(page)
        })
      }

      {
        await test.step('APP-PAGES-KANBAN-REGRESSION-11: a reader scans a listings board whose cards show the photos stored on each home — APP-PAGES-KANBAN-037: a card cover naming an attachment field shows the stored file', async () => {
          await startServerWithSchema(listingsBoardApp({ coverImage: '$record.photo' }), {
            freshDatabase: true,
          })
          await seedListings(storage, executeQuery)
          await page.goto('/listings')
          await expectEachCardDrawsStoredFile(page, (listing) => listing.photo)
        })

        await test.step('APP-PAGES-KANBAN-038: an image child naming an attachment field shows the stored file', async () => {
          await startServerWithSchema(
            listingsBoardApp({
              children: [
                { type: 'text', element: 'h3', content: '$record.address' },
                { type: 'image', src: '$record.photo', alt: '$record.address' },
              ],
            })
          )
          await page.goto('/listings')
          await expectEachCardDrawsStoredFile(page, (listing) => listing.photo)
        })

        await test.step('APP-PAGES-KANBAN-039: a cover naming a several-file field shows the first file', async () => {
          await startServerWithSchema(listingsBoardApp({ coverImage: '$record.contact_sheet' }))
          await page.goto('/listings')
          await expectEachCardDrawsStoredFile(page, (listing) => listing.sheet[0])
        })
      }

      {
        await test.step('APP-PAGES-KANBAN-REGRESSION-12: a reader scans a listings board whose cards picture only the files that are images — APP-PAGES-KANBAN-041: a PDF cover draws no cover, a photo does', async () => {
          await startServerWithSchema(listingsBoardApp({ coverImage: '$record.photo' }), {
            freshDatabase: true,
          })
          await seedMixedListings(storage, executeQuery)
          await page.goto('/listings')
          await expectOnlyImageFilesDrawn(page, 'lilas-front.png')
        })

        await test.step('APP-PAGES-KANBAN-042: a PDF image child draws no image, a photo does', async () => {
          // Re-boot: the image-child board again, now over this story's mixed seed
          await startServerWithSchema(
            listingsBoardApp({
              children: [
                { type: 'text', element: 'h3', content: '$record.address' },
                { type: 'image', src: '$record.photo', alt: '$record.address' },
              ],
            })
          )
          await page.goto('/listings')
          await expectOnlyImageFilesDrawn(page, 'lilas-front.png')
        })

        await test.step('APP-PAGES-KANBAN-043: a several-file cover shows the first image, or none', async () => {
          // Re-boot: the several-file cover again, now over this story's mixed seed
          await startServerWithSchema(listingsBoardApp({ coverImage: '$record.contact_sheet' }))
          await page.goto('/listings')
          await expectOnlyImageFilesDrawn(page, 'lilas-garden.png')
        })
      }

      {
        await test.step('APP-PAGES-KANBAN-REGRESSION-13: a reader scans a board drawn on whole pixels', async () => {
          await startServerWithSchema(priorityBoardApp, { freshDatabase: true })
          await executeQuery(
            "INSERT INTO tasks (title, status, priority) VALUES ('Finance sign-off on the rollout', 'Doing', 'High')"
          )
          await page.goto('/board')
        })

        await test.step('APP-PAGES-KANBAN-040: the footer badge and the card sit on whole pixels', async () => {
          const card = dealCard(page, 'Finance sign-off on the rollout')
          const chipBox = await card
            .locator('[data-footer-format="badge"]')
            .getByText('High', { exact: true })
            .boundingBox()
          expect(chipBox?.height ?? 0).toBe(20)
          expect(Number.isInteger((await card.boundingBox())?.height ?? 0.5)).toBe(true)
        })
      }

      {
        await test.step('APP-PAGES-KANBAN-REGRESSION-14: a reader reads the close dates of this year without their year — APP-PAGES-KANBAN-044: day and month this year, the year kept for another', async () => {
          await startServerWithSchema(frenchShortDateBoardApp, { freshDatabase: true })
          await executeQuery(thisYearAndOlderDeals())
          await page.goto('/pipeline')
          await expect(
            dealCard(page, 'Harbour retrofit').locator('[data-footer-format="short-date"]')
          ).toHaveText('22 sept.')
          await expect(
            dealCard(page, 'Quay lighting').locator('[data-footer-format="short-date"]')
          ).toHaveText('5 mars 2024')
        })
      }

      {
        await test.step('APP-PAGES-KANBAN-REGRESSION-15: a board ships nothing of a table its visitor may not read', async () => {
          await startServerWithSchema(
            {
              name: 'hr-boards',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              tables: [
                {
                  name: 'cases',
                  fields: [
                    { name: 'subject', type: 'single-line-text' },
                    {
                      name: 'stage',
                      type: 'single-select',
                      options: ['Formal warning', 'Dismissal hearing'],
                    },
                  ],
                  permissions: { read: ['admin'] },
                },
              ],
              pages: [
                {
                  name: 'boards',
                  path: '/boards',
                  meta: { lang: 'en-US', title: 'Boards', description: 'Team boards' },
                  components: [
                    {
                      type: 'kanban',
                      props: { 'data-testid': 'cases-board' },
                      dataSource: { table: 'cases' },
                      kanbanGroupBy: { field: 'stage' },
                      card: { children: [{ type: 'text', content: '$record.subject' }] },
                    },
                  ],
                },
              ],
            },
            { freshDatabase: true }
          )
          await createAuthenticatedMember({ email: 'omar@hr-boards.example' })
        })

        await test.step('APP-PAGES-KANBAN-045: a board over a table the visitor may not read ships none of its group options', async () => {
          const html = await (await page.request.get('/boards')).text()
          expect(html).not.toContain('Formal warning')
        })
      }

      {
        await test.step('APP-PAGES-KANBAN-HIDDEN-FIELD-REGRESSION: a member reads a deal board that names no field she may not read', async () => {
          await startServerWithSchema(kanbanHiddenFieldApp, { freshDatabase: true })
          await executeQuery(
            "INSERT INTO deals (name, stage, risk_band, close_on, audit_on, amount) VALUES ('Harbor renewal', 'Prospect', 'Escalated to legal', '2026-11-03', '2026-12-01', 48000)"
          )
          await createAuthenticatedMember({
            email: 'theo@pipeline.example',
            password: 'MemberPass123!',
          })
        })

        await test.step('APP-PAGES-KANBAN-046: a board over a readable table carries neither the name nor the options of a field its reader may not read, whether it colours its cards or lays out its columns by it', async () => {
          const memberProps = await kanbanIslandPropsOf(page)
          expect(memberProps).toContain('"table":"deals"')
          expect(memberProps).not.toContain('risk_band')
          expect(memberProps).not.toContain('Escalated to legal')
          expect(memberProps).not.toContain('Low exposure')
        })
      }

      // ── Story: APP-PAGES-KANBAN-061, a column's badge is the database's count ──
      {
        await test.step('APP-PAGES-KANBAN-061: each column badge equals the number of records of that column the reader may read, counted by the database, on a board holding more records than its first window, for an admin and for a viewer whose row rule hides some records', async () => {
          await startServerWithSchema(supportBoardCountsApp, { freshDatabase: true })
          await executeQuery(SUPPORT_TICKETS_INSERT)
          const countedByDatabase = async (onlyPlatform: boolean) => {
            const { rows } = await executeQuery(
              `SELECT status, COUNT(*) AS n FROM support_tickets ${onlyPlatform ? "WHERE team = 'Platform'" : ''} GROUP BY status`
            )
            return Object.fromEntries(rows.map((row) => [String(row.status), Number(row.n)]))
          }
          const badgeOf = (status: string) =>
            page.locator(`[data-column="${status}"] [data-slot="badge"][aria-label$=" records"]`)

          await createAuthenticatedViewer({ email: 'viewer@support.example' })
          await page.goto('/support')
          const viewerTruth = await countedByDatabase(true)
          expect(viewerTruth).toEqual({ New: 94, 'In progress': 16, Resolved: 10 })
          for (const status of ['New', 'In progress', 'Resolved'] as const) {
            await expect(badgeOf(status)).toHaveText(String(viewerTruth[status]))
            await expect(badgeOf(status)).toHaveAttribute(
              'aria-label',
              `${viewerTruth[status]} records`
            )
          }

          await signOut()
          await createAuthenticatedAdmin({ email: 'admin@support.example' })
          await page.goto('/support')
          const adminTruth = await countedByDatabase(false)
          expect(adminTruth).toEqual({ New: 140, 'In progress': 25, Resolved: 15 })
          for (const status of ['New', 'In progress', 'Resolved'] as const) {
            await expect(badgeOf(status)).toHaveText(String(adminTruth[status]))
          }
        })
      }
    }
  )

  /**
   * `drag.enabled: false` leaves one character of markup behind, so it needs a test that drags.
   *
   * Asserted as an EFFECT on the data, not on an attribute. A `draggable="false"`
   * assertion would pass on a board that still moved the card and still wrote the
   * row, which is the failure that matters — a card that snaps back looks like a
   * refusal and a card that persists is a silent write.
   */
  test(
    'APP-PAGES-KANBAN-016: should refuse to move a card between columns when drag is disabled',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a board with drag switched off, and one card in the first column
      await startServerWithSchema({
        name: 'kanban-drag-off-app',
        tables: [
          {
            name: 'tasks',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'status', type: 'single-line-text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            id: '1',
            name: 'board',
            path: '/',
            meta: { lang: 'en-US', title: 'Board', description: 'Board' },
            components: [
              {
                type: 'kanban',
                props: { 'data-testid': 'board' },
                dataSource: { table: 'tasks' },
                kanbanGroupBy: { field: 'status' },
                drag: { enabled: false },
              },
            ],
          },
        ],
      })
      await executeQuery(`INSERT INTO tasks (title, status) VALUES ('Ship it', 'todo')`)
      await executeQuery(`INSERT INTO tasks (title, status) VALUES ('Filler', 'doing')`)
      await page.goto('/')

      const board = page.getByTestId('board')
      const card = board.getByText('Ship it')
      await expect(card).toBeVisible()

      // WHEN: the card is dragged to the second column
      const target = board.getByText('Filler')
      await card.dragTo(target)

      // THEN — THE ROW DID NOT MOVE. This is the assertion that matters: a board
      // that animated the card and wrote the row would look identical to one
      // that animated it and did not, until someone reloaded.
      const after = await executeQuery(`SELECT status FROM tasks WHERE title = 'Ship it'`)
      expect(
        after.rows[0]?.['status'],
        'the card was moved and persisted despite drag being disabled'
      ).toBe('todo')

      // AND: the card is still where it started on screen, so the refusal is
      // visible rather than only durable
      await expect(card).toBeVisible()
    }
  )

  // ───────────────────────────────────────────────────────────────────────────
  // SUB-STORY 4: A card reads the way the grid reads (APP-PAGES-KANBAN-017..022)
  //
  // A card reads what the grid reads: a relationship prints its `displayField` label,
  // `relative-date` speaks the page's language, the footer has a `currency` format, and a column
  // can start folded.
  //
  // Every fixture keeps the other three behaviours out of its way, so each criterion stands on its
  // own.
  // ───────────────────────────────────────────────────────────────────────────

  const DAY_MS = 86_400_000

  const dealsTables = [
    {
      name: 'companies',
      fields: [{ name: 'name', type: 'single-line-text' }],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
    {
      name: 'contacts',
      fields: [{ name: 'full_name', type: 'single-line-text' }],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
    {
      name: 'deals',
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'stage', type: 'single-select', options: ['Lead', 'Proposal', 'Won'] },
        // Declares a display column → a text site prints the company's name.
        {
          name: 'company',
          type: 'relationship',
          relatedTable: 'companies',
          relationType: 'many-to-one',
          displayField: 'name',
        },
        // Declares NO display column → every site keeps printing the id.
        {
          name: 'owner',
          type: 'relationship',
          relatedTable: 'contacts',
          relationType: 'many-to-one',
        },
        { name: 'amount', type: 'currency', currency: 'EUR', precision: 2 },
        { name: 'close_date', type: 'datetime' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ] as const

  const dealCardChildren = [
    { type: 'text', element: 'h3', content: '$record.title' },
    { type: 'text', element: 'p', content: '$record.company' },
  ] as const

  const dealsBoardApp = {
    name: 'kanban-deals-app',
    tables: dealsTables,
    pages: [
      {
        id: '1',
        name: 'pipeline',
        path: '/pipeline',
        meta: { lang: 'en-US', title: 'Pipeline', description: 'Sales pipeline' },
        components: [
          {
            type: 'kanban',
            props: { 'data-testid': 'pipeline' },
            dataSource: { table: 'deals' },
            kanbanGroupBy: { field: 'stage' },
            card: {
              children: dealCardChildren,
              onClick: { type: 'navigate', path: '/companies/$record.company' },
              footer: [
                { field: 'company', format: 'text' },
                { field: 'owner', format: 'text' },
                { field: 'close_date', format: 'relative-date' },
              ],
            },
          },
        ],
      },
    ],
  } as const

  /** The same board on a French page: only `meta.lang` moves. */
  const frenchDealsBoardApp = {
    ...dealsBoardApp,
    name: 'kanban-deals-fr-app',
    pages: [
      {
        ...dealsBoardApp.pages[0],
        meta: { lang: 'fr-FR', title: 'Pipeline', description: 'Pipeline commercial' },
      },
    ],
  } as const

  const currencyDealsBoardApp = {
    ...dealsBoardApp,
    name: 'kanban-deals-currency-app',
    pages: [
      {
        ...dealsBoardApp.pages[0],
        components: [
          {
            type: 'kanban',
            props: { 'data-testid': 'pipeline' },
            dataSource: { table: 'deals' },
            kanbanGroupBy: { field: 'stage' },
            card: {
              children: dealCardChildren,
              footer: [{ field: 'amount', format: 'currency' }],
            },
          },
        ],
      },
    ],
  } as const

  const foldedDealsBoardApp = {
    ...dealsBoardApp,
    name: 'kanban-deals-folded-app',
    pages: [
      {
        ...dealsBoardApp.pages[0],
        components: [
          {
            type: 'kanban',
            props: { 'data-testid': 'pipeline' },
            dataSource: { table: 'deals' },
            kanbanGroupBy: { field: 'stage', collapsed: ['Won'] },
            card: { children: dealCardChildren },
          },
        ],
      },
    ],
  } as const

  /**
   * Company 1 is Acme Robotics; contact 2 is the deal owner, so the owner's id
   * (2) can never be mistaken for the company's (1). The close date sits 3 days
   * and 2 hours ahead, far from any rounding boundary.
   */
  const seedDeals = (): string[] => {
    const closeDate = new Date(Date.now() + 3 * DAY_MS + 2 * 3_600_000).toISOString()
    return [
      "INSERT INTO companies (name) VALUES ('Acme Robotics'), ('Globex')",
      "INSERT INTO contacts (full_name) VALUES ('Nadia Ferreira'), ('Hugo Marchand')",
      `INSERT INTO deals (title, stage, company, owner, amount, close_date)
         VALUES ('Q4 renewal', 'Lead', 1, 2, 48500, '${closeDate}')`,
      "INSERT INTO deals (title, stage, company, amount) VALUES ('Fleet upgrade', 'Won', 2, 12000)",
      "INSERT INTO deals (title, stage, company, amount) VALUES ('Support plan', 'Won', 1, 3600)",
    ]
  }

  test(
    'APP-PAGES-KANBAN-017: a card child $record relationship prints the related displayField label while the onClick path keeps the record id',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a deals board whose card body prints `$record.company`, a
      // relationship declaring `displayField: name`
      await startServerWithSchema(dealsBoardApp)
      await executeQuery(seedDeals())

      // WHEN: the reader opens the pipeline
      await page.goto('/pipeline')
      const card = dealCard(page, 'Q4 renewal')
      await expect(card).toBeVisible()

      // THEN: the card body names the company. Asserted on the body's own `<p>` rather than the
      // whole card, because the footer prints the same field and the footer alone must not satisfy
      // this criterion.
      await expect(card.locator('p')).toHaveText('Acme Robotics')

      // AND: the click target is an ADDRESS site, so the same token keeps the
      // id there — a link built from a label would 404.
      await card.getByRole('heading', { name: 'Q4 renewal' }).click()
      await expect(page).toHaveURL(/\/companies\/1$/)
    }
  )

  test(
    'APP-PAGES-KANBAN-018: a card footer item on a relationship prints its displayField label and a relationship with no displayField keeps its id',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a footer listing `company` (declares `displayField`) then
      // `owner` (declares none)
      await startServerWithSchema(dealsBoardApp)
      await executeQuery(seedDeals())

      // WHEN: the reader opens the pipeline
      await page.goto('/pipeline')
      const card = dealCard(page, 'Q4 renewal')
      await expect(card).toBeVisible()

      // THEN: the company chip names the company, and the owner chip keeps the
      // key — the engine never invents a label the author did not ask for.
      await expect(card.locator('[data-footer-format="text"]')).toHaveText(['Acme Robotics', '2'])
    }
  )

  test(
    'APP-PAGES-KANBAN-019: a relative-date footer item reads in the page language',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the deals board on a French page (`meta.lang: fr-FR`), with a
      // deal closing in 3 days
      await startServerWithSchema(frenchDealsBoardApp)
      await executeQuery(seedDeals())

      // WHEN: the reader opens the pipeline
      await page.goto('/pipeline')
      await expect(page.locator('html')).toHaveAttribute('lang', 'fr-FR')
      const card = dealCard(page, 'Q4 renewal')
      await expect(card).toBeVisible()

      // THEN: the chip reads « dans 3 j », not "in 3 days". The expected string
      // is taken from the same browser's `Intl`, so the narrow no-break space
      // French typography uses cannot fail the comparison on a technicality.
      const expected = await page.evaluate(() =>
        new Intl.RelativeTimeFormat('fr-FR', { style: 'short' }).format(3, 'day')
      )
      await expect(card.locator('[data-footer-format="relative-date"]')).toHaveText(expected)
    }
  )

  test(
    'APP-PAGES-KANBAN-020: a currency footer item formats the amount with the currency and precision declared on the column',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a footer item `{ field: amount, format: currency }` bound to a
      // `currency` column declaring EUR with 2 decimals
      await startServerWithSchema(currencyDealsBoardApp)
      await executeQuery(seedDeals())

      // WHEN: the reader opens the pipeline
      await page.goto('/pipeline')
      const card = dealCard(page, 'Q4 renewal')
      await expect(card).toBeVisible()

      // THEN: the amount reads as money, in the column's currency — the grid's
      // `format: currency` cell prints exactly this for the same column
      await expect(card.locator('[data-footer-format="currency"]')).toHaveText('€48,500.00')
    }
  )

  test(
    'APP-PAGES-KANBAN-021: a column named in groupBy.collapsed renders folded with its heading and record count',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a board declaring `kanbanGroupBy.collapsed: [Won]`, with two won
      // deals and one lead
      await startServerWithSchema(foldedDealsBoardApp)
      await executeQuery(seedDeals())

      // WHEN: the board loads
      await page.goto('/pipeline')
      const board = page.getByTestId('pipeline')
      await expect(board.locator('[data-column="Lead"]')).toContainText('Q4 renewal')

      // THEN: Won is present and says what it holds, but draws no card —
      // folded is a starting state, not a column that vanished
      const won = board.locator('[data-column="Won"]')
      await expect(won).toHaveCount(1)
      await expect(won.getByRole('heading', { name: 'Won' })).toBeVisible()
      await expect(won.getByText('2', { exact: true })).toBeVisible()
      await expect(won.locator('[data-card]')).toHaveCount(0)

      // AND: the fold is announced, so it is not a silent disappearance for a
      // reader who is not looking at the screen
      await expect(won.getByRole('button', { name: /Won/ })).toHaveAttribute(
        'aria-expanded',
        'false'
      )
    }
  )

  test(
    'APP-PAGES-KANBAN-022: a folded column expands on click and shows its cards',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the Won column starts folded
      await startServerWithSchema(foldedDealsBoardApp)
      await executeQuery(seedDeals())
      await page.goto('/pipeline')
      const won = page.getByTestId('pipeline').locator('[data-column="Won"]')
      const toggle = won.getByRole('button', { name: /Won/ })
      await expect(toggle).toHaveAttribute('aria-expanded', 'false')

      // WHEN: the reader clicks its disclosure control
      await toggle.click()

      // THEN: the column opens and draws both won deals
      await expect(toggle).toHaveAttribute('aria-expanded', 'true')
      await expect(won.locator('[data-card]')).toHaveCount(2)
      await expect(won).toContainText('Fleet upgrade')
      await expect(won).toContainText('Support plan')
    }
  )

  /**
   * A `short-date` footer on a French page speaks the page's language, as `relative-date` (-019)
   * and `currency` (-020) do.
   */
  const frenchShortDateBoardApp = {
    ...dealsBoardApp,
    name: 'kanban-deals-short-date-app',
    pages: [
      {
        ...dealsBoardApp.pages[0],
        meta: { lang: 'fr-FR', title: 'Pipeline', description: 'Pipeline commercial' },
        components: [
          {
            type: 'kanban',
            props: { 'data-testid': 'pipeline' },
            dataSource: { table: 'deals' },
            kanbanGroupBy: { field: 'stage' },
            card: {
              children: dealCardChildren,
              footer: [{ field: 'close_date', format: 'short-date' }],
            },
          },
        ],
      },
    ],
  } as const

  test(
    'APP-PAGES-KANBAN-023: a short-date footer item reads in the page language',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a deals board on a French page whose card footer prints
      // `close_date` as `short-date`, over a deal that closed on 18 March 2025 (a past year, so the date keeps its year)
      await startServerWithSchema(frenchShortDateBoardApp)
      await executeQuery(
        "INSERT INTO deals (title, stage, close_date) VALUES ('Q4 renewal', 'Lead', '2025-03-18 11:00:00')"
      )

      // WHEN: the reader opens the pipeline
      await page.goto('/pipeline')
      const card = dealCard(page, 'Q4 renewal')
      await expect(card).toBeVisible()

      // THEN: the chip names the month in French, day first — the expected
      // string is taken from the same browser's `Intl`, so French typography
      // cannot fail the comparison on a technicality — and not "Mar 18, 2025"
      const expected = await page.evaluate(() =>
        new Date('2025-03-18T11:00:00Z').toLocaleDateString('fr-FR', {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
        })
      )
      const chip = card.locator('[data-footer-format="short-date"]')
      await expect(chip).toHaveText(expected)
      await expect(chip).not.toContainText('Mar 18')
    }
  )

  /**
   * The deals board `APP-PAGES-KANBAN-CARD-REGRESSION` boots. ONE board
   * carries all four behaviours — a French page, a relationship with and
   * without `displayField`, a currency footer and a folded Won column — so each
   * step also proves the others did not disturb it.
   */
  const cardRegressionApp = {
    ...dealsBoardApp,
    name: 'kanban-deals-regression-app',
    pages: [
      {
        ...dealsBoardApp.pages[0],
        meta: { lang: 'fr-FR', title: 'Pipeline', description: 'Pipeline commercial' },
        components: [
          {
            type: 'kanban',
            props: { 'data-testid': 'pipeline' },
            dataSource: { table: 'deals' },
            kanbanGroupBy: { field: 'stage', collapsed: ['Won'] },
            card: {
              children: dealCardChildren,
              onClick: { type: 'navigate', path: '/companies/$record.company' },
              footer: [
                { field: 'company', format: 'text' },
                { field: 'owner', format: 'text' },
                { field: 'close_date', format: 'relative-date' },
                { field: 'amount', format: 'currency' },
              ],
            },
          },
        ],
      },
    ],
  } as const

  // ───────────────────────────────────────────────────────────────────────────
  // SUB-STORY 5: A board keeps its author class and names its owners
  // (APP-PAGES-KANBAN-024..025)
  //
  // A `props.className` on a kanban lands on the board's own element, so a config can size its
  // columns without a wrapping container, and a footer chip on a `user` field names the person as
  // the grid does, never the stored account id.
  // ───────────────────────────────────────────────────────────────────────────

  const ownedDealsApp = {
    name: 'kanban-owned-deals-app',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        name: 'deals',
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
        fields: [
          { name: 'title', type: 'single-line-text' },
          { name: 'stage', type: 'single-select', options: ['Lead', 'Proposal', 'Won'] },
          { name: 'owner', type: 'user' },
        ],
      },
    ],
    pages: [
      {
        id: '1',
        name: 'pipeline',
        path: '/pipeline',
        meta: { lang: 'en-US', title: 'Pipeline', description: 'Deals by stage, with their owner' },
        components: [
          {
            type: 'kanban',
            props: { 'data-testid': 'pipeline', className: 'pipeline-board' },
            dataSource: { table: 'deals' },
            kanbanGroupBy: { field: 'stage' },
            card: {
              children: [{ type: 'text', element: 'h3', content: '$record.title' }],
              footer: [{ field: 'owner', format: 'avatar' }],
            },
          },
        ],
      },
    ],
  } as const

  test(
    'APP-PAGES-KANBAN-024: the class an author puts on a board lands on its host',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: a pipeline board declaring `props.className: pipeline-board`
      await startServerWithSchema(ownedDealsApp)
      const { user } = await createAuthenticatedUser({
        email: 'camille.roux@kestrel.example',
        name: 'Camille Roux',
      })
      await executeQuery(
        `INSERT INTO deals (title, stage, owner) VALUES ('Harbor renewal', 'Lead', '${user.id}')`
      )

      // WHEN: the reader opens the pipeline
      await page.goto('/pipeline')
      await expect(dealCard(page, 'Harbor renewal')).toBeVisible()

      // THEN: the board host carries the class, so a config can size and place
      // the board without wrapping it in a container
      await expect(page.locator('[data-island="kanban"]')).toHaveClass(/\bpipeline-board\b/)
    }
  )

  test(
    'APP-PAGES-KANBAN-025: an avatar footer chip on a user field shows the account name and its initials, not the user id',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: a deal owned by Camille Roux, whose card footer is
      // `{ field: owner, format: avatar }` on a `user` field
      await startServerWithSchema(ownedDealsApp)
      const { user } = await createAuthenticatedUser({
        email: 'camille.roux@kestrel.example',
        name: 'Camille Roux',
      })
      await executeQuery(
        `INSERT INTO deals (title, stage, owner) VALUES ('Harbor renewal', 'Lead', '${user.id}')`
      )

      // WHEN: the reader opens the pipeline
      await page.goto('/pipeline')
      const chip = dealCard(page, 'Harbor renewal').locator('[data-footer-format="avatar"]')
      await expect(chip).toBeVisible()

      // THEN: the chip names her and draws her initials, as the grid cell for
      // the same field does
      await expect(chip).toContainText('Camille Roux')
      await expect(chip).toContainText('CR')

      // AND: the stored key is nowhere in the chip
      await expect(chip).not.toContainText(user.id)
    }
  )

  /** One French board over two currency columns: one declares its separator. */
  const frenchInvoicesBoardApp = {
    name: 'kanban-invoices-fr-app',
    tables: [
      {
        id: 1,
        name: 'invoices',
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' },
          { id: 2, name: 'stage', type: 'single-select', options: ['Draft', 'Sent'] },
          { id: 3, name: 'total', type: 'currency', currency: 'EUR', precision: 2 },
          {
            id: 4,
            name: 'deposit',
            type: 'currency',
            currency: 'EUR',
            precision: 2,
            thousandsSeparator: 'comma',
          },
        ],
      },
    ],
    pages: [
      {
        id: '1',
        name: 'invoices',
        path: '/invoices',
        meta: { lang: 'fr-FR', title: 'Factures', description: 'Factures par étape' },
        components: [
          {
            type: 'kanban',
            props: { 'data-testid': 'invoices' },
            dataSource: { table: 'invoices' },
            kanbanGroupBy: { field: 'stage' },
            card: {
              children: [{ type: 'text', element: 'h3', content: '$record.title' }],
              footer: [
                { field: 'total', format: 'currency' },
                { field: 'deposit', format: 'currency' },
              ],
            },
          },
        ],
      },
    ],
  } as const

  test(
    'APP-PAGES-KANBAN-026: on a French page a currency footer reads in French, and a column declaring its separator keeps that grouping with the symbol where French puts it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a French invoices board; `total` declares no separator, `deposit`
      // declares `thousandsSeparator: comma`
      await startServerWithSchema(frenchInvoicesBoardApp)
      await executeQuery(
        "INSERT INTO invoices (title, stage, total, deposit) VALUES ('Atelier Nord', 'Sent', 48500, 12500)"
      )

      // WHEN: the reader opens the board
      await page.goto('/invoices')
      const card = page
        .getByTestId('invoices')
        .locator('[data-card]')
        .filter({ hasText: 'Atelier Nord' })
      await expect(card).toBeVisible()
      const chips = card.locator('[data-footer-format="currency"]')

      // THEN: the total reads as French money — the page language
      const french = await page.evaluate(() =>
        new Intl.NumberFormat('fr-FR', {
          style: 'currency',
          currency: 'EUR',
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        }).format(48_500)
      )
      await expect(chips.nth(0)).toHaveText(french)

      // AND: the deposit keeps the separator its column declares — the
      // declaration groups the digits — while the page language still puts
      // the euro sign after them, since the column declares no symbol position
      await expect(chips.nth(1)).toHaveText(`12,500.00${frenchEuroSuffix(french)}`)
    }
  )

  test(
    'APP-PAGES-KANBAN-027: a badge footer on a coloured option paints the colour the grid cell paints for the same value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a laptop In use (#2563EB) and a spare monitor In storage (no colour)
      await startServerWithSchema(cardSlotsApp)
      await executeQuery(CARD_SLOT_ROWS)

      // THEN (control): the grid cell paints "In use" with a fill
      await page.goto('/register')
      const gridInUse = page
        .getByTestId('assets-grid')
        .locator('td[data-field="stage"] span')
        .filter({ hasText: 'In use' })
      const inUsePaint = await chipPaint(gridInUse)
      expect(inUsePaint.background).not.toBe('rgba(0, 0, 0, 0)')
      const storagePaint = await chipPaint(
        page
          .getByTestId('assets-grid')
          .locator('td[data-field="stage"] span')
          .filter({ hasText: 'In storage' })
      )

      // WHEN: the reader opens the board
      await page.goto('/lifecycle')
      const laptopBadge = dealCard(page, 'MacBook Pro 14').locator('[data-footer-format="badge"]')
      await expect(laptopBadge).toHaveText('In use')

      // THEN: the footer badge carries the same fill, ink and edge as the grid
      expect(await chipPaint(laptopBadge)).toEqual(inUsePaint)

      // AND (control): an option with no colour is the same neutral chip on both
      expect(
        await chipPaint(dealCard(page, 'Spare monitor').locator('[data-footer-format="badge"]'))
      ).toEqual(storagePaint)
    }
  )

  test(
    'APP-PAGES-KANBAN-028: a qr-code in a card encodes that card record value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a board whose card carries `qr-code: value $record.asset_tag`
      await startServerWithSchema(cardSlotsApp)
      await executeQuery(CARD_SLOT_ROWS)

      // WHEN: the reader opens the board
      await page.goto('/lifecycle')
      await expect(dealCard(page, 'MacBook Pro 14')).toBeVisible()

      // THEN: each card draws one symbol, named by its type, encoding its OWN tag
      const laptopQr = dealCard(page, 'MacBook Pro 14').locator('[data-component-type="qr-code"]')
      await expect(laptopQr).toHaveCount(1)
      await expect(laptopQr).toHaveAttribute('data-qr-value', 'AR-0262')
      await expect(laptopQr.locator('svg')).toHaveCount(1)
      await expect(
        dealCard(page, 'Epson projector').locator('[data-component-type="qr-code"]')
      ).toHaveAttribute('data-qr-value', 'AR-0311')

      // AND: no card encodes the unresolved token
      await expect(page.locator('[data-qr-value*="$record"]')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-KANBAN-029: a data component placed in a card is refused at boot, naming the card slot',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a board whose card carries a list of "my" assets filtered on the
      // signed-in user — a data component, which a card slot cannot host
      const app = cardWithDataComponentApp()

      // WHEN: the app boots
      const message = await startServerWithSchema(app).then(
        () => '',
        (error: unknown) => (error instanceof Error ? error.message : String(error))
      )

      // THEN: it is refused, naming the slot and the component type
      expect(message, 'a data component in a card slot must be refused').not.toBe('')
      expect(message).toMatch(/card\.children/)
      expect(message).toContain('list')
    }
  )

  test(
    'APP-PAGES-KANBAN-030: a card qr-code honours its size, error-correction level and class, as a page qr-code does',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a labels board whose card QR declares `size: 96`, `ecc: H` and
      // `props.className: asset-qr`, and two server-drawn QR codes of the same
      // payload on the page — one at `ecc: H`, one at the default level
      await startServerWithSchema(cardQrOptionsApp)
      await executeQuery(CARD_SLOT_ROWS)

      // WHEN: the reader opens the board
      await page.goto('/labels')
      const cardQr = dealCard(page, 'MacBook Pro 14').locator('[data-component-type="qr-code"]')
      await expect(cardQr).toHaveAttribute('data-qr-value', QR_PAYLOAD)
      const cardSvg = cardQr.locator('svg')
      await expect(cardSvg).toHaveCount(1)

      // THEN: the class the author wrote lands on the card's QR host
      await expect(cardQr).toHaveClass(/\basset-qr\b/)

      // AND: the symbol is drawn at 96 px, as declared
      await expect(cardSvg).toHaveAttribute('width', '96')
      await expect(cardSvg).toHaveAttribute('height', '96')
      const box = await cardSvg.boundingBox()
      expect(box?.width).toBeCloseTo(96, 0)

      // AND: it was encoded at `ecc: H` — its grid is the server's `H` symbol for
      // the same payload, which differs from the default level's grid
      const oracleH = await page.getByTestId('oracle-qr-h').locator('svg').getAttribute('viewBox')
      await expect(
        page.getByTestId('oracle-qr-default').locator('svg'),
        'the payload must separate H from the default level'
      ).not.toHaveAttribute('viewBox', oracleH ?? '')
      await expect(cardSvg).toHaveAttribute('viewBox', oracleH ?? '')
    }
  )

  // ─────────────────────────────────────────────────────────────────────────
  // SUB-STORY 8: A card click opens the record where the author said
  // (APP-PAGES-KANBAN-031, -032)
  //
  // A card declaring `onClick: { action: 'openSheet', component }` — the shape a grid row click
  // takes — opens its record in the named drawer, and a navigate path carrying `$param.id` is
  // filled from the page's address even when the board sits in a component template.
  // ─────────────────────────────────────────────────────────────────────────

  const membershipsTable = {
    name: 'memberships',
    permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    fields: [
      { name: 'member', type: 'single-line-text' },
      {
        name: 'stage',
        type: 'single-select',
        options: [{ value: 'Invited' }, { value: 'Active' }],
      },
      { name: 'role', type: 'single-line-text' },
    ],
  } as const

  const MEMBERSHIP_ROWS = [
    "INSERT INTO memberships (member, stage, role) VALUES ('Nadia Ferreira', 'Invited', 'Treasurer')",
    "INSERT INTO memberships (member, stage, role) VALUES ('Omar Haddad', 'Active', 'Secretary')",
  ]

  /** A membership board whose cards open the membership in a drawer on the page. */
  const drawerBoardApp = {
    name: 'kanban-card-drawer-app',
    tables: [membershipsTable],
    pages: [
      {
        name: 'memberships',
        path: '/memberships',
        meta: { lang: 'en-US', title: 'Memberships', description: 'Group memberships' },
        components: [
          {
            type: 'kanban',
            props: { 'data-testid': 'memberships' },
            dataSource: { table: 'memberships' },
            kanbanGroupBy: { field: 'stage' },
            card: {
              children: [{ type: 'text', element: 'h3', content: '$record.member' }],
              onClick: { action: 'openSheet', component: 'membership-detail' },
            },
          },
          {
            type: 'sheet',
            id: 'membership-detail',
            canEdit: false,
            props: { title: 'Membership' },
            dataSource: { table: 'memberships' },
            recordFields: [
              { name: 'member', type: 'single-line-text', label: 'Member' },
              { name: 'role', type: 'single-line-text', label: 'Role' },
            ],
          },
        ],
      },
    ],
  } as const

  /**
   * The same kind of board declared ONCE in `app.components` and placed by
   * `$ref` on a group page whose path names the group: the card path carries
   * the group from the address (`$param.id`) and the membership from the card
   * (`$record.id`).
   */
  const templatedBoardApp = {
    name: 'kanban-card-param-app',
    tables: [membershipsTable],
    components: [
      {
        name: 'group-board',
        type: 'kanban',
        dataSource: { table: 'memberships' },
        kanbanGroupBy: { field: 'stage' },
        card: {
          children: [{ type: 'text', element: 'h3', content: '$record.member' }],
          onClick: { type: 'navigate', path: '/groups/$param.id/members/$record.id' },
        },
      },
    ],
    pages: [
      {
        name: 'group',
        path: '/groups/:id',
        meta: { lang: 'en-US', title: 'Group', description: 'One group and its members' },
        components: [{ $ref: 'group-board', vars: {} }],
      },
      {
        name: 'group-member',
        path: '/groups/:id/members/:member',
        meta: { lang: 'en-US', title: 'Member', description: 'One member of a group' },
        components: [{ type: 'text', element: 'h1', content: 'Member of group $param.id' }],
      },
    ],
  } as const

  test(
    'APP-PAGES-KANBAN-031: a card with onClick openSheet opens that record in the named drawer, which stays closed until a card is clicked',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a membership board whose cards open the `membership-detail`
      // drawer, and two memberships
      await startServerWithSchema(drawerBoardApp)
      await executeQuery(MEMBERSHIP_ROWS)

      // WHEN: the reader opens the board
      await page.goto('/memberships')
      await expect(membershipCard(page, 'memberships', 'Omar Haddad')).toBeVisible()

      // THEN: the drawer is not open on arrival — it is a target of the cards,
      // not a panel of the page
      await expect(page.getByRole('dialog', { name: 'Membership' })).toHaveCount(0)

      // WHEN: the reader clicks Omar's card
      await membershipCard(page, 'memberships', 'Omar Haddad').click()

      // THEN: the drawer opens on Omar's membership, not on the other card's
      const drawer = page.getByRole('dialog', { name: 'Membership' })
      await expect(drawer).toBeVisible()
      await expect(drawer).toContainText('Omar Haddad')
      await expect(drawer).toContainText('Secretary')
      await expect(drawer).not.toContainText('Nadia Ferreira')

      // AND: the address names the record, as a grid row click does, so the
      // opened membership is a link
      await expect(page).toHaveURL(/[?&]record=2\b/)
    }
  )

  // The page's `$param` pass walks every string of the page after component references are
  // expanded, so a board placed by `$ref` gets the group from the address.
  test(
    'APP-PAGES-KANBAN-032: a card navigate path in a board placed by $ref reads $param from the page address and $record from the card',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a board declared in app.components, placed by $ref on the page
      // `/groups/:id`, whose card path is `/groups/$param.id/members/$record.id`
      await startServerWithSchema(templatedBoardApp)
      await executeQuery(MEMBERSHIP_ROWS)

      // WHEN: the reader opens group 42 and clicks Nadia's card
      await page.goto('/groups/42')
      await expect(nadiaCard(page)).toBeVisible()
      await nadiaCard(page).click()

      // THEN: the browser lands on Nadia's membership in group 42 — the group
      // from the address, the membership from the card, neither left as a token
      await expect(page).toHaveURL(/\/groups\/42\/members\/1$/)
      await expect(page.getByRole('heading', { name: 'Member of group 42' })).toBeVisible()

      // AND: no card on the board carries an unresolved token in the page bytes
      const html = await (await page.request.get('/groups/42')).text()
      expect(html).not.toContain('$param.id')
    }
  )

  // ─────────────────────────────────────────────────────────────────────────
  // SUB-STORY 9: A card click binds its record only to its own table's form
  // (APP-PAGES-KANBAN-033)
  //
  // A card's `openSheet` names the drawer, the record AND the table the board reads, as a grid or
  // list row does. Two tables number their rows independently, so in a drawer holding update forms
  // for two tables the card's id must bind only to the form of its own table: in the other it would
  // name an unrelated row.
  // ─────────────────────────────────────────────────────────────────────────

  /** A contacts board whose cards open a drawer editing a contact and a note. */
  const contactsBoardApp = {
    name: 'kanban-card-drawer-forms-app',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        name: 'contacts',
        fields: [
          { name: 'name', type: 'single-line-text' },
          {
            name: 'stage',
            type: 'single-select',
            options: [{ value: 'Lead' }, { value: 'Customer' }],
          },
        ],
      },
      { name: 'notes', fields: [{ name: 'title', type: 'single-line-text' }] },
    ],
    pages: [
      {
        name: 'contacts',
        path: '/contacts',
        meta: { lang: 'en-US', title: 'Contacts', description: 'Contacts by stage' },
        components: [
          {
            type: 'kanban',
            props: { 'data-testid': 'contacts' },
            dataSource: { table: 'contacts' },
            kanbanGroupBy: { field: 'stage' },
            card: {
              children: [{ type: 'text', element: 'h3', content: '$record.name' }],
              onClick: { action: 'openSheet', component: 'contact-edit' },
            },
          },
          {
            type: 'sheet',
            id: 'contact-edit',
            props: { width: 600, position: 'right' },
            children: [
              { type: 'form', dataSource: { table: 'contacts', mode: 'single', param: 'id' } },
              { type: 'form', dataSource: { table: 'notes', mode: 'single', param: 'id' } },
            ],
          },
        ],
      },
    ],
  } as const

  test(
    'APP-PAGES-KANBAN-033: a card with onClick openSheet binds its record only to the drawer form editing the board table, never to a form editing another table',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a contacts board whose cards open a drawer holding TWO update
      // forms — one for contacts, one for notes — and a contact and a note
      // that share the id 1
      await startServerWithSchema(contactsBoardApp)
      await createAuthenticatedAdmin({ email: 'admin@example.com' })
      await executeQuery([
        "INSERT INTO contacts (id, name, stage) VALUES (1, 'Ada Lovelace', 'Lead')",
        "INSERT INTO notes (id, title) VALUES (1, 'Kickoff agenda')",
      ])
      const notesPatches = trackPatches(page, '/api/tables/notes/records/1')

      // WHEN: the user clicks Ada's card
      await page.goto('/contacts')
      await membershipCard(page, 'contacts', 'Ada Lovelace').click()
      const drawer = page.getByRole('dialog')
      await expect(drawer).toBeVisible()

      // THEN (control): the contacts form is bound to Ada — the binding ran
      const contactForm = drawer.getByRole('form', { name: 'Edit contacts' })
      await expect(contactForm.getByLabel('Name')).toHaveValue('Ada Lovelace')

      // WHEN: the user types a title into the notes form and saves it
      const notesForm = drawer.getByRole('form', { name: 'Edit notes' })
      await notesForm.getByLabel('Title').fill('Follow-up call')
      await notesForm.getByRole('button', { name: 'Save' }).click()

      // THEN: nothing is written to the note that merely shares Ada's id. An
      // ABSENT request has no event to await; a wrongly-bound save fires
      // within milliseconds of the click, so one second is a generous window.
      await page.waitForTimeout(1000)
      expect(notesPatches).toEqual([])
      const {
        rows: [stored],
      } = await executeQuery('SELECT title FROM notes WHERE id = 1')
      expect(stored.title).toBe('Kickoff agenda')
    }
  )

  // ─────────────────────────────────────────────────────────────────────────
  // SUB-STORY 10: A card click stays on this site (APP-PAGES-KANBAN-034)
  //
  // The card's navigate path is filled with the card's `$record.*` values,
  // which anyone who can write the row chooses. Like a list item click
  // (`onRowClick: navigate`), the card follows only a path on this site: a
  // value of `//evil.example/…`, `https://evil.example/…` or `javascript:…`
  // does not navigate.
  // ─────────────────────────────────────────────────────────────────────────

  /** A resources board whose card path is the record's own `page` value. */
  const resourceBoardApp = {
    name: 'kanban-card-path-safety-app',
    tables: [
      {
        name: 'resources',
        permissions: { read: 'all' },
        fields: [
          { name: 'title', type: 'single-line-text' },
          {
            name: 'stage',
            type: 'single-select',
            options: [{ value: 'Draft' }, { value: 'Published' }],
          },
          { name: 'page', type: 'single-line-text' },
        ],
      },
    ],
    pages: [
      {
        name: 'resources',
        path: '/resources',
        meta: { lang: 'en-US', title: 'Resources', description: 'Team resources by stage' },
        components: [
          {
            type: 'kanban',
            props: { 'data-testid': 'resources' },
            dataSource: { table: 'resources' },
            kanbanGroupBy: { field: 'stage' },
            card: {
              children: [{ type: 'text', element: 'h3', content: '$record.title' }],
              onClick: { type: 'navigate', path: '$record.page' },
            },
          },
        ],
      },
      {
        name: 'onboarding',
        path: '/handbook/onboarding',
        meta: { lang: 'en-US', title: 'Onboarding', description: 'The onboarding handbook' },
        components: [{ type: 'text', element: 'h1', content: 'Onboarding handbook' }],
      },
    ],
  } as const

  const RESOURCE_ROWS = [
    "INSERT INTO resources (title, stage, page) VALUES ('Onboarding handbook', 'Published', '/handbook/onboarding')",
    "INSERT INTO resources (title, stage, page) VALUES ('Partner portal', 'Published', '//evil.example/phish')",
    "INSERT INTO resources (title, stage, page) VALUES ('Vendor login', 'Draft', 'https://evil.example/login')",
    "INSERT INTO resources (title, stage, page) VALUES ('Quick fix', 'Draft', 'javascript:alert(document.domain)')",
  ]

  /** The three cards whose `page` value is not a path on this site. */
  const OFF_SITE_RESOURCES = ['Partner portal', 'Vendor login', 'Quick fix']

  test(
    'APP-PAGES-KANBAN-034: a card navigate path whose record value points off-site or at a script does not navigate, while a path on this site does',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a board whose card path is the record's `page` value, with one
      // resource on this site and three whose value leaves it — a
      // protocol-relative address, an absolute one, and a script
      await startServerWithSchema(resourceBoardApp)
      await executeQuery(RESOURCE_ROWS)
      const exits = await watchOffSiteExits(page)

      // WHEN: the reader clicks each of the three off-site cards
      await page.goto('/resources')
      for (const title of OFF_SITE_RESOURCES) {
        await membershipCard(page, 'resources', title).click()
        // THEN: the reader is still on the board
        await expect(page, title).toHaveURL(/\/resources$/)
      }

      // WHEN (control): the reader clicks the card whose path is on this site
      await membershipCard(page, 'resources', 'Onboarding handbook').click()

      // THEN: that card navigates — a card click does follow its path
      await expect(page).toHaveURL(/\/handbook\/onboarding$/)
      await expect(page.getByRole('heading', { name: 'Onboarding handbook' })).toBeVisible()

      // AND: no click tried to leave for another site or ran a script
      expect(exits).toEqual([])
    }
  )

  // ─────────────────────────────────────────────────────────────────────────
  // SUB-STORY 11: A card image is drawn only from an address a page may load
  // (APP-PAGES-KANBAN-035, APP-PAGES-KANBAN-036)
  //
  // A card's cover and its image children are filled with the card's
  // `$record.*` values, which anyone who can write the row chooses. A value is
  // drawn as an image only when it is a web address (`http(s)`, without
  // credentials) or a path on this site; a script, an inline document, an
  // address on another site written without its scheme, or a path that
  // escapes the site draws no image.
  // ─────────────────────────────────────────────────────────────────────────

  /** A press-kit board whose cards carry a photo address the author typed. */
  const pressKitBoardApp = (card: Record<string, unknown>) => ({
    name: 'kanban-card-image-safety-app',
    tables: [
      {
        name: 'photos',
        permissions: { read: 'all' as const },
        fields: [
          { name: 'title', type: 'single-line-text' as const },
          {
            name: 'stage',
            type: 'single-select' as const,
            options: [{ value: 'Selected' }, { value: 'Archived' }],
          },
          { name: 'photo', type: 'single-line-text' as const },
        ],
      },
    ],
    pages: [
      {
        name: 'press-kit',
        path: '/press-kit',
        meta: { lang: 'en-US', title: 'Press kit', description: 'Photos by stage' },
        components: [
          {
            type: 'kanban' as const,
            props: { 'data-testid': 'press-kit' },
            dataSource: { table: 'photos' },
            kanbanGroupBy: { field: 'stage' },
            card: {
              children: [{ type: 'text', element: 'h3', content: '$record.title' }],
              ...card,
            },
          },
        ],
      },
    ],
  })

  /** Two photos a page may load, and five whose address it must not draw. */
  const PHOTO_ROWS = [
    "INSERT INTO photos (title, stage, photo) VALUES ('Harbour at dawn', 'Selected', 'https://images.example.com/harbour.jpg')",
    "INSERT INTO photos (title, stage, photo) VALUES ('Studio portrait', 'Selected', '/uploads/portrait.png')",
    "INSERT INTO photos (title, stage, photo) VALUES ('Script cover', 'Archived', 'javascript:alert(document.domain)')",
    "INSERT INTO photos (title, stage, photo) VALUES ('Inline page', 'Archived', 'data:text/html,<script>alert(1)</script>')",
    "INSERT INTO photos (title, stage, photo) VALUES ('Mirror site', 'Archived', '//evil.example/x.png')",
    "INSERT INTO photos (title, stage, photo) VALUES ('Backslash host', 'Archived', '/\\evil.example/x.png')",
    "INSERT INTO photos (title, stage, photo) VALUES ('Borrowed login', 'Archived', 'https://user:secret@evil.example/x.png')",
  ]

  /** The photos whose address is not one a page may load. */
  const UNSAFE_PHOTOS = [
    'Script cover',
    'Inline page',
    'Mirror site',
    'Backslash host',
    'Borrowed login',
  ]

  /** Every card draws the two safe photos at their address, and no image for the others. */
  const expectOnlySafePhotosDrawn = async (page: Page): Promise<void> => {
    await expect(
      membershipCard(page, 'press-kit', 'Harbour at dawn').locator('img')
    ).toHaveAttribute('src', 'https://images.example.com/harbour.jpg')
    await expect(
      membershipCard(page, 'press-kit', 'Studio portrait').locator('img')
    ).toHaveAttribute('src', '/uploads/portrait.png')
    for (const title of UNSAFE_PHOTOS) {
      const card = membershipCard(page, 'press-kit', title)
      await expect(card, title).toBeVisible()
      await expect(card.locator('img'), title).toHaveCount(0)
    }
  }

  test(
    'APP-PAGES-KANBAN-035: a card cover whose record value is a script, an inline document or an address off this site draws no image, while a web address or a path on this site does',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a press-kit board whose card cover is the record's `photo`
      // value, with two photos a page may load and five it must not
      await startServerWithSchema(pressKitBoardApp({ coverImage: '$record.photo' }))
      await executeQuery(PHOTO_ROWS)

      // WHEN: the reader opens the board
      await page.goto('/press-kit')

      // THEN: the web address and the path on this site are drawn as covers,
      // and the other five cards show no cover at all
      await expectOnlySafePhotosDrawn(page)
    }
  )

  test(
    'APP-PAGES-KANBAN-036: an image child of a card whose record value escapes this site or carries credentials draws no image, while a web address or a path on this site does',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the same board, drawing the photo as an image child of the card
      // body instead of its cover
      await startServerWithSchema(
        pressKitBoardApp({
          children: [
            { type: 'text', element: 'h3', content: '$record.title' },
            { type: 'image', src: '$record.photo', alt: '$record.title' },
          ],
        })
      )
      await executeQuery(PHOTO_ROWS)

      // WHEN: the reader opens the board
      await page.goto('/press-kit')

      // THEN: only the web address and the path on this site are drawn
      await expectOnlySafePhotosDrawn(page)
    }
  )

  // ─────────────────────────────────────────────────────────────────────────
  // SUB-STORY 12: A card image naming an attachment field shows the file it
  // holds (APP-PAGES-KANBAN-037..039)
  //
  // A card cover or an image child reading `$record.photo`, where `photo` is an attachment field,
  // reads the file it holds, as a gallery card does: the file's address, and for a field holding
  // several files, the first one.
  // ─────────────────────────────────────────────────────────────────────────

  /** The smallest valid PNG: one transparent pixel. */
  const ONE_PIXEL_PNG = Buffer.from(
    '89504e470d0a1a0a0000000d4948445200000001000000010806000000' +
      '1f15c4890000000d49444154789c62000100000500010d0a2db40000000049454e44ae426082',
    'hex'
  )

  /** A listings board whose homes carry a stored photo and a stored contact sheet. */
  const listingsBoardApp = (card: Record<string, unknown>) => ({
    name: 'kanban-attachment-image-app',
    tables: [
      {
        name: 'listings',
        permissions: { read: 'all' as const },
        fields: [
          { name: 'address', type: 'single-line-text' as const },
          {
            name: 'stage',
            type: 'single-select' as const,
            options: [{ value: 'Photographed' }, { value: 'Listed' }],
          },
          { name: 'photo', type: 'single-attachment' as const },
          { name: 'contact_sheet', type: 'multiple-attachments' as const },
        ],
      },
    ],
    pages: [
      {
        name: 'listings',
        path: '/listings',
        meta: { lang: 'en-US', title: 'Listings', description: 'Homes by stage' },
        components: [
          {
            type: 'kanban' as const,
            props: { 'data-testid': 'listings' },
            dataSource: { table: 'listings' },
            kanbanGroupBy: { field: 'stage' },
            card: {
              children: [{ type: 'text', element: 'h3', content: '$record.address' }],
              ...card,
            },
          },
        ],
      },
    ],
  })

  /** Two homes, each with one stored photo and a two-shot contact sheet. */
  const LISTINGS = [
    {
      address: '14 Rue des Lilas Distraits',
      stage: 'Photographed',
      photo: 'lilas-front.png',
      sheet: ['lilas-garden.png', 'lilas-kitchen.png'],
    },
    {
      address: '3 Quai de la Loire Endormie',
      stage: 'Listed',
      photo: 'loire-front.png',
      sheet: ['loire-balcony.png', 'loire-lounge.png'],
    },
  ] as const

  /** Store every photo the listings name, then seed the two homes. */
  const seedListings = async (
    storage: StorageTestHelper,
    executeQuery: ExecuteQueryFn
  ): Promise<void> => {
    for (const listing of LISTINGS) {
      for (const key of [listing.photo, ...listing.sheet]) {
        await storage.uploadFile(key, ONE_PIXEL_PNG, 'image/png', 'system')
      }
    }
    await executeQuery(
      LISTINGS.map(
        (listing) =>
          `INSERT INTO listings (address, stage, photo, contact_sheet) VALUES ('${listing.address}', '${listing.stage}', '${listing.photo}', '${JSON.stringify(listing.sheet)}')`
      )
    )
  }

  /**
   * Every home's card draws exactly one image: the stored file `keyOf` names,
   * loaded — never the text "[object Object]".
   */
  const expectEachCardDrawsStoredFile = async (
    page: Page,
    keyOf: (listing: (typeof LISTINGS)[number]) => string
  ): Promise<void> => {
    for (const listing of LISTINGS) {
      const card = membershipCard(page, 'listings', listing.address)
      await expect(card, listing.address).toBeVisible()
      const image = card.locator('img')
      await expect(image, listing.address).toHaveCount(1)
      const src = (await image.getAttribute('src')) ?? ''
      expect(src, listing.address).not.toContain('[object Object]')
      expect(src, listing.address).toContain(keyOf(listing))
      await expect
        .poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth), {
          message: listing.address,
        })
        .toBeGreaterThan(0)
    }
  }

  test(
    'APP-PAGES-KANBAN-037: a card cover naming an attachment field shows the stored file, never its object text',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, storage }) => {
      // GIVEN: a listings board whose card cover is each home's `photo`
      // attachment, with both photos stored
      await startServerWithSchema(listingsBoardApp({ coverImage: '$record.photo' }))
      await seedListings(storage, executeQuery)

      // WHEN: an anonymous reader opens the board
      await page.goto('/listings')

      // THEN: each card's cover is its home's stored photo, loaded
      await expectEachCardDrawsStoredFile(page, (listing) => listing.photo)
    }
  )

  test(
    'APP-PAGES-KANBAN-038: an image child whose source names an attachment field shows the stored file, never its object text',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, storage }) => {
      // GIVEN: the same board, drawing each home's `photo` attachment as an
      // image child of the card body instead of its cover
      await startServerWithSchema(
        listingsBoardApp({
          children: [
            { type: 'text', element: 'h3', content: '$record.address' },
            { type: 'image', src: '$record.photo', alt: '$record.address' },
          ],
        })
      )
      await seedListings(storage, executeQuery)

      // WHEN: an anonymous reader opens the board
      await page.goto('/listings')

      // THEN: each card's image is its home's stored photo, loaded
      await expectEachCardDrawsStoredFile(page, (listing) => listing.photo)
    }
  )

  test(
    'APP-PAGES-KANBAN-039: a card cover naming a field that holds several files shows the first of them',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, storage }) => {
      // GIVEN: a listings board whose card cover is each home's two-shot
      // `contact_sheet`, every shot stored
      await startServerWithSchema(listingsBoardApp({ coverImage: '$record.contact_sheet' }))
      await seedListings(storage, executeQuery)

      // WHEN: an anonymous reader opens the board
      await page.goto('/listings')

      // THEN: each card's cover is the first shot of its contact sheet, loaded,
      // as a gallery card draws it — and never the second shot
      await expectEachCardDrawsStoredFile(page, (listing) => listing.sheet[0])
      for (const listing of LISTINGS) {
        const src = await membershipCard(page, 'listings', listing.address)
          .locator('img')
          .getAttribute('src')
        expect(src, listing.address).not.toContain(listing.sheet[1])
      }
    }
  )

  // ─────────────────────────────────────────────────────────────────────────
  // SUB-STORY 13: A file that is not an image gives a card no image
  // (APP-PAGES-KANBAN-041..043)
  //
  // A card draws a picture only from an image file, and a field holding several files gives the
  // first image among them; a file of any other type gives no image at all — the card reads as one
  // whose attachment is empty (DEC-231). An attachment is an image when the type recorded with it
  // says so, else when its file name does.
  // ─────────────────────────────────────────────────────────────────────────

  /** A tiny PDF and a Word document: real files a browser cannot draw as an image. */
  const DIAGNOSTICS_PDF = Buffer.from(
    '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n'
  )
  const LEASE_DOCX = Buffer.from('504b0304140000000800', 'hex')
  const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

  /**
   * Two homes. The first has a front photo and a contact sheet that opens on
   * its floor plan (a PDF) before its garden shot; the second has only
   * documents — a diagnostics report as its `photo`, a floor plan and a lease
   * as its sheet.
   */
  const MIXED_LISTINGS = [
    {
      address: '14 Rue des Lilas Distraits',
      stage: 'Photographed',
      photo: 'lilas-front.png',
      sheet: ['lilas-floorplan.pdf', 'lilas-garden.png'],
    },
    {
      address: '3 Quai de la Loire Endormie',
      stage: 'Listed',
      photo: 'loire-diagnostics.pdf',
      sheet: ['loire-floorplan.pdf', 'loire-lease.docx'],
    },
  ] as const

  /** Store every file the two homes name, each under its own type, then seed them. */
  const seedMixedListings = async (
    storage: StorageTestHelper,
    executeQuery: ExecuteQueryFn
  ): Promise<void> => {
    for (const listing of MIXED_LISTINGS) {
      for (const key of [listing.photo, ...listing.sheet]) {
        if (key.endsWith('.png'))
          await storage.uploadFile(key, ONE_PIXEL_PNG, 'image/png', 'system')
        else if (key.endsWith('.pdf'))
          await storage.uploadFile(key, DIAGNOSTICS_PDF, 'application/pdf', 'system')
        else await storage.uploadFile(key, LEASE_DOCX, DOCX_MIME, 'system')
      }
    }
    await executeQuery(
      MIXED_LISTINGS.map(
        (listing) =>
          `INSERT INTO listings (address, stage, photo, contact_sheet) VALUES ('${listing.address}', '${listing.stage}', '${listing.photo}', '${JSON.stringify(listing.sheet)}')`
      )
    )
  }

  test(
    'APP-PAGES-KANBAN-041: a card cover naming an attachment field whose file is a PDF draws no cover and no broken image, while a card whose file is an image shows it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, storage }) => {
      // GIVEN: a listings board whose card cover is each home's `photo`
      // attachment — a front photo for one home, a PDF report for the other
      await startServerWithSchema(listingsBoardApp({ coverImage: '$record.photo' }))
      await seedMixedListings(storage, executeQuery)

      // WHEN: an anonymous reader opens the board
      await page.goto('/listings')

      // THEN: the photo is its card's cover, and the report's card has no cover at all, rather than
      // an image that cannot load.
      await expectOnlyImageFilesDrawn(page, 'lilas-front.png')
    }
  )

  test(
    'APP-PAGES-KANBAN-042: an image child naming an attachment field whose file is a PDF draws no image, while a card whose file is an image shows it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, storage }) => {
      // GIVEN: the same board, drawing each home's `photo` as an image child of
      // the card body instead of its cover
      await startServerWithSchema(
        listingsBoardApp({
          children: [
            { type: 'text', element: 'h3', content: '$record.address' },
            { type: 'image', src: '$record.photo', alt: '$record.address' },
          ],
        })
      )
      await seedMixedListings(storage, executeQuery)

      // WHEN: an anonymous reader opens the board
      await page.goto('/listings')

      // THEN: only the photo's card draws an image
      await expectOnlyImageFilesDrawn(page, 'lilas-front.png')
    }
  )

  test(
    'APP-PAGES-KANBAN-043: a card cover naming a field that holds several files shows the first image among them, and no cover when none is an image',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, storage }) => {
      // GIVEN: a listings board whose card cover is each home's contact sheet —
      // a floor plan then a garden shot for one home, a floor plan and a lease
      // for the other
      await startServerWithSchema(listingsBoardApp({ coverImage: '$record.contact_sheet' }))
      await seedMixedListings(storage, executeQuery)

      // WHEN: an anonymous reader opens the board
      await page.goto('/listings')

      // THEN: the first home's cover is its garden shot — the first image, passing over the floor
      // plan before it — and the second home, whose sheet holds no image, has no cover.
      await expectOnlyImageFilesDrawn(page, 'lilas-garden.png')
    }
  )

  // ───────────────────────────────────────────────────────────────────────────
  // A card is drawn on whole pixels (040)
  //
  // A badge is drawn at the design's 20 px, whole, as a component and as a card's chip alike, and
  // the card around it on a whole pixel (DEC-244 point 6). A label whose line height is a fraction
  // of a pixel would put the chip, the card and the column on fractions too.
  // ───────────────────────────────────────────────────────────────────────────

  const priorityBoardApp = {
    name: 'kanban-priority-app',
    tables: [
      {
        name: 'tasks',
        permissions: { read: 'all', update: 'all' },
        fields: [
          { name: 'title', type: 'single-line-text' },
          { name: 'status', type: 'single-select', options: ['To do', 'Doing', 'Done'] },
          { name: 'priority', type: 'single-select', options: ['High', 'Medium', 'Low'] },
        ],
      },
    ],
    pages: [
      {
        id: '1',
        name: 'board',
        path: '/board',
        meta: { lang: 'en-US', title: 'Board', description: 'Tasks by status' },
        components: [
          { type: 'badge', content: 'Reference', props: { 'data-testid': 'reference-badge' } },
          {
            type: 'kanban',
            props: { 'data-testid': 'pipeline' },
            dataSource: { table: 'tasks' },
            kanbanGroupBy: { field: 'status' },
            card: {
              children: [{ type: 'text', element: 'h3', content: '$record.title' }],
              footer: [{ field: 'priority', format: 'badge' }],
            },
          },
        ],
      },
    ],
  } as const

  test(
    'APP-PAGES-KANBAN-040: a badge is drawn at 20 px, as a component and in a card footer, and the card on a whole pixel',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a task in Doing whose card footer shows its priority as a badge
      await startServerWithSchema(priorityBoardApp)
      await executeQuery(
        "INSERT INTO tasks (title, status, priority) VALUES ('Finance sign-off on the rollout', 'Doing', 'High')"
      )

      // WHEN: the reader opens the board
      await page.goto('/board')
      const card = dealCard(page, 'Finance sign-off on the rollout')
      const chip = card.locator('[data-footer-format="badge"]')
      await expect(chip).toContainText('High')

      // THEN: a badge written as a component is drawn at the design's 20 px …
      const reference = await page.getByTestId('reference-badge').boundingBox()
      expect(reference?.height ?? 0, 'the badge component height').toBe(20)

      // … and the footer chip at the same height
      const chipBox = await chip.getByText('High', { exact: true }).boundingBox()
      expect(chipBox?.height ?? 0, 'the footer chip height').toBe(20)

      // … and the card around it on a whole pixel
      const cardHeight = (await card.boundingBox())?.height ?? 0.5
      expect(Number.isInteger(cardHeight), `card height ${cardHeight}`).toBe(true)
    }
  )

  // ─────────────────────────────────────────────────────────────────────────
  // A short-date of this year drops its year (044)
  //
  // The year of a date in the current year is noise on a card.
  // `short-date` writes day and month in the page language's order, and adds the year only when it
  // is not the current year — one formatter for grid cells, card footers and list rows
  // (APP-PAGES-DATATABLE-LOCALE-014).
  // ─────────────────────────────────────────────────────────────────────────

  test(
    'APP-PAGES-KANBAN-044: a short-date footer chip of the current year shows day and month only, in the page language, and one of another year keeps its year',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the deals board on a French page, its footer printing
      // `close_date` as `short-date`, over a deal closing this year and one
      // closed in 2024
      await startServerWithSchema(frenchShortDateBoardApp)
      await executeQuery(thisYearAndOlderDeals())

      // WHEN: the reader opens the pipeline
      await page.goto('/pipeline')
      const thisYear = dealCard(page, 'Harbour retrofit').locator(
        '[data-footer-format="short-date"]'
      )
      const older = dealCard(page, 'Quay lighting').locator('[data-footer-format="short-date"]')

      // THEN: this year's chip is the day and the French month, no year
      await expect(thisYear).toHaveText('22 sept.')

      // AND: the 2024 chip keeps its year
      await expect(older).toHaveText('5 mars 2024')
    }
  )

  // ── A board over a table its visitor may not read ────────────────────────
  //
  // A board's columns are its group field's declared options, written into the page the server
  // sends. On a table the visitor may not read, the page carries none of them. A board over a
  // readable table on the same page is the control that the options would otherwise be there.

  test(
    'APP-PAGES-KANBAN-045: a board over a table the visitor may not read ships none of its group options',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: a delivery board everyone signed in may read, and a disciplinary
      // board only an admin may read, both grouped by a declared status
      await startServerWithSchema({
        name: 'hr-boards',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'deliveries',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'stage', type: 'single-select', options: ['Packing', 'On the road'] },
            ],
            permissions: { read: 'authenticated' },
          },
          {
            name: 'cases',
            fields: [
              { name: 'subject', type: 'single-line-text' },
              {
                name: 'stage',
                type: 'single-select',
                options: ['Formal warning', 'Dismissal hearing'],
              },
            ],
            permissions: { read: ['admin'] },
          },
        ],
        pages: [
          {
            name: 'boards',
            path: '/boards',
            meta: { lang: 'en-US', title: 'Boards', description: 'Team boards' },
            components: [
              {
                type: 'kanban',
                props: { 'data-testid': 'deliveries-board' },
                dataSource: { table: 'deliveries' },
                kanbanGroupBy: { field: 'stage' },
                card: { children: [{ type: 'text', content: '$record.title' }] },
              },
              {
                type: 'kanban',
                props: { 'data-testid': 'cases-board' },
                dataSource: { table: 'cases' },
                kanbanGroupBy: { field: 'stage' },
                card: { children: [{ type: 'text', content: '$record.subject' }] },
              },
            ],
          },
        ],
      })
      await createAuthenticatedMember({ email: 'omar@hr-boards.example' })

      // WHEN: Omar, a member, opens the boards page
      const html = await (await page.request.get('/boards')).text()

      // THEN: the delivery board ships its columns — the options reach the page
      expect(html).toContain('On the road')

      // AND: none of the disciplinary register's statuses is in the page
      expect(html).not.toContain('Formal warning')
      expect(html).not.toContain('Dismissal hearing')
    }
  )
})

/**
 * A board over a readable table names no field its reader may not read
 * (`APP-PAGES-KANBAN-046`). Two boards over the same deals: one colours its
 * cards by the risk band, one lays its columns out by it — and only an admin
 * may read the risk band. For a member, the first board's cards are drawn
 * uncoloured and the second board ungrouped, in one column.
 */
const kanbanHiddenFieldApp = {
  name: 'deal-board',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'deals',
      fields: [
        { name: 'name', type: 'single-line-text' as const },
        { name: 'stage', type: 'single-select' as const, options: ['Prospect', 'Won'] },
        {
          name: 'risk_band',
          type: 'single-select' as const,
          options: [
            { value: 'Low exposure', color: '#22C55E' },
            { value: 'Escalated to legal', color: '#EF4444' },
          ],
        },
        { name: 'close_on', type: 'date' as const },
        { name: 'audit_on', type: 'date' as const },
        { name: 'amount', type: 'integer' as const },
      ],
      permissions: {
        read: ['admin', 'member'],
        fields: [
          { field: 'risk_band', read: ['admin'] },
          { field: 'audit_on', read: ['admin'] },
        ],
      },
    },
  ],
  pages: [
    {
      name: 'pipeline',
      path: '/pipeline',
      meta: { lang: 'en-US', title: 'Pipeline', description: 'Open deals' },
      components: [
        {
          type: 'kanban' as const,
          dataSource: { table: 'deals' },
          kanbanGroupBy: { field: 'stage' },
          card: {
            children: [{ type: 'text' as const, element: 'h2' as const, content: '$record.name' }],
            colorField: 'risk_band',
          },
        },
        {
          type: 'kanban' as const,
          dataSource: { table: 'deals' },
          kanbanGroupBy: { field: 'risk_band' },
          card: {
            children: [{ type: 'text' as const, element: 'h2' as const, content: '$record.name' }],
          },
        },
      ],
    },
  ],
} as const

/** The island props a page hands its reader, decoded. */
const kanbanIslandPropsOf = async (page: Page): Promise<string> => {
  const html = await (await page.request.get('/pipeline')).text()
  return [...html.matchAll(/data-island-props="([^"]*)"/g)]
    .map((match) => (match[1] ?? '').replace(/&quot;/g, '"').replace(/&amp;/g, '&'))
    .join(' ')
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-KANBAN: a board names no field its reader may not read', () => {
  test(
    'APP-PAGES-KANBAN-046: a board over a readable table carries neither the name nor the options of a field its reader may not read, whether it colours its cards or lays out its columns by it',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a deal pipeline every member reads, whose risk band and audit
      // date only an admin may read
      await startServerWithSchema(kanbanHiddenFieldApp)
      await executeQuery(
        "INSERT INTO deals (name, stage, risk_band, close_on, audit_on, amount) VALUES ('Harbor renewal', 'Prospect', 'Escalated to legal', '2026-11-03', '2026-12-01', 48000)"
      )

      // AND (control): an admin's page carries the risk band's options
      await createAuthenticatedAdmin({ email: 'ines@pipeline.example', password: 'AdminPass123!' })
      expect(await kanbanIslandPropsOf(page)).toContain('Escalated to legal')

      // AND (control): the records API hands a member the deal without its risk band
      await createAuthenticatedMember({
        email: 'theo@pipeline.example',
        password: 'MemberPass123!',
      })
      const records = await (await page.request.get('/api/tables/deals/records')).json()
      expect(records.records[0].fields.name).toBe('Harbor renewal')
      expect(records.records[0].fields.risk_band).toBeUndefined()

      // WHEN: the member opens the pipeline page
      const memberProps = await kanbanIslandPropsOf(page)

      // THEN: the island still mounts with the deals' table...
      expect(memberProps).toContain('"table":"deals"')

      // AND: carries neither the name nor the options of a field the member
      // may not read
      expect(memberProps).not.toContain('risk_band')
      expect(memberProps).not.toContain('Escalated to legal')
      expect(memberProps).not.toContain('Low exposure')
    }
  )
})
