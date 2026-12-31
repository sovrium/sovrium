/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for when a board shows a column's count, and how many columns it draws.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-kanban/counts-and-columns.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-KANBAN-COUNTS-AND-COLUMNS (DEC-1761 A1)
 *
 * A table-bound board's counts are the server's (`APP-PAGES-KANBAN-061`, in
 * `data-kanban.spec.ts`). No spec here names a bound's value: the boards are
 * seeded well past the engine's window and column bound, and the specs read
 * the lines the board prints, never a literal.
 */

/** One support ticket as SQL values: one ticket in three belongs to the Billing team. */
const supportTicket = (n: number, status: string) =>
  `('Ticket ${String(n).padStart(3, '0')}', '${status}', '${n % 3 === 0 ? 'Billing' : 'Platform'}')`

/** Tickets 1–700 are New, 701–820 In progress, 821–900 Resolved; one in three is Billing's. */
const queueStatusOf = (n: number) => (n <= 700 ? 'New' : n <= 820 ? 'In progress' : 'Resolved')

/** 900 support tickets in one statement: 600 Platform, 300 Billing. */
const QUEUE_TICKETS_INSERT = `INSERT INTO support_tickets (title, status, team) VALUES ${Array.from({ length: 900 }, (_, i) => supportTicket(i + 1, queueStatusOf(i + 1))).join(', ')}`

/**
 * Two boards bound to views of one table: the Platform queue answers 600
 * tickets, far more than a board first holds; the Billing follow-ups (Billing
 * tickets past New) answer 67, which a board holds whole.
 */
const supportQueuesApp = {
  name: 'support-queues',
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
      permissions: { read: 'all' },
      views: [
        {
          id: 'platform_queue',
          name: 'Platform queue',
          filters: { and: [{ field: 'team', operator: 'equals', value: 'Platform' }] },
          permissions: { read: 'all' },
        },
        {
          id: 'billing_follow_ups',
          name: 'Billing follow-ups',
          filters: {
            and: [
              { field: 'team', operator: 'equals', value: 'Billing' },
              { field: 'status', operator: 'notEquals', value: 'New' },
            ],
          },
          permissions: { read: 'all' },
        },
      ],
    },
  ],
  pages: [
    {
      name: 'platform-queue',
      path: '/queues/platform',
      meta: { lang: 'en-US', title: 'Platform queue', description: 'Platform tickets' },
      components: [
        {
          type: 'kanban',
          dataSource: { table: 'support_tickets', view: 'platform_queue' },
          kanbanGroupBy: { field: 'status' },
          card: { children: [{ type: 'text', element: 'h3', content: '$record.title' }] },
        },
      ],
    },
    {
      name: 'billing-follow-ups',
      path: '/queues/billing',
      meta: { lang: 'en-US', title: 'Billing follow-ups', description: 'Billing tickets' },
      components: [
        {
          type: 'kanban',
          dataSource: { table: 'support_tickets', view: 'billing_follow_ups' },
          kanbanGroupBy: { field: 'status' },
          card: { children: [{ type: 'text', element: 'h3', content: '$record.title' }] },
        },
      ],
    },
  ],
} as const

/**
 * 312 hotels a laundry serves, one order each, inserted from the last name in
 * sort order to the first, so the first rows read are not the first columns.
 */
const HOTEL_ORDERS_INSERT = `INSERT INTO laundry_orders (reference, hotel) VALUES ${Array.from(
  { length: 312 },
  (_, i) => `('ORD-${String(i + 1).padStart(4, '0')}', 'Hotel ${String(312 - i).padStart(3, '0')}')`
).join(', ')}`

/** Sixty-four regional depots, declared in route order rather than alphabetical order. */
const DEPOTS = Array.from(
  { length: 64 },
  (_, i) => `Route ${String(64 - i).padStart(2, '0')} depot`
)

/** A laundry's two boards: orders by hotel (open values), deliveries by depot (declared). */
const laundryBoardsApp = {
  name: 'laundry-boards',
  tables: [
    {
      id: 1,
      name: 'laundry_orders',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' },
        { id: 2, name: 'hotel', type: 'single-line-text' },
      ],
      permissions: { read: 'all' },
    },
    {
      id: 2,
      name: 'deliveries',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' },
        { id: 2, name: 'depot', type: 'single-select', options: DEPOTS },
      ],
      permissions: { read: 'all' },
    },
  ],
  pages: [
    {
      name: 'orders-by-hotel',
      path: '/orders',
      meta: { lang: 'en-US', title: 'Orders', description: 'Orders by hotel' },
      components: [
        {
          type: 'kanban',
          dataSource: { table: 'laundry_orders' },
          kanbanGroupBy: { field: 'hotel' },
          card: { children: [{ type: 'text', element: 'h3', content: '$record.reference' }] },
        },
      ],
    },
    {
      name: 'deliveries-by-depot',
      path: '/deliveries',
      meta: { lang: 'en-US', title: 'Deliveries', description: 'Deliveries by depot' },
      components: [
        {
          type: 'kanban',
          dataSource: { table: 'deliveries' },
          kanbanGroupBy: { field: 'depot' },
          card: { children: [{ type: 'text', element: 'h3', content: '$record.reference' }] },
        },
      ],
    },
  ],
} as const

/**
 * 180 site visits by 120 inspectors, inspectors 001–060 two visits each and
 * 061–120 one each: more visits than a board first holds, more inspectors
 * than it draws columns.
 */
const SITE_VISITS_INSERT = `INSERT INTO site_visits (reference, inspector) VALUES ${Array.from(
  { length: 180 },
  (_, i) =>
    `('VIS-${String(i + 1).padStart(4, '0')}', 'Inspector ${String(i < 120 ? i + 1 : i - 119).padStart(3, '0')}')`
).join(', ')}`

/**
 * A board of site visits by inspector, where who inspected a site is for
 * admins only: a member reads every visit, never its inspector.
 */
const siteVisitsApp = {
  name: 'site-visits',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'site_visits',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const },
        { id: 2, name: 'inspector', type: 'single-line-text' as const },
      ],
      permissions: {
        read: ['admin', 'member'],
        fields: [{ field: 'inspector', read: ['admin'] }],
      },
    },
  ],
  pages: [
    {
      name: 'visits-by-inspector',
      path: '/visits',
      meta: { lang: 'en-US', title: 'Visits', description: 'Site visits by inspector' },
      components: [
        {
          type: 'kanban' as const,
          dataSource: { table: 'site_visits' },
          kanbanGroupBy: { field: 'inspector' },
          card: {
            children: [
              { type: 'text' as const, element: 'h3' as const, content: '$record.reference' },
            ],
          },
        },
      ],
    },
  ],
} as const

/**
 * Sixty hotels a laundry serves, and one order for each, whose reference
 * names the hotel: a board grouped by the order's hotel (a relationship) must
 * put each order under its own hotel's column.
 */
const HOTELS = Array.from(
  { length: 60 },
  (_, i) =>
    `${['Atlas', 'Beacon', 'Cedar', 'Dune', 'Ember', 'Fjord'][i % 6]} Hotel ${String(i + 1).padStart(2, '0')}`
)

const hotelLaundryApp = {
  name: 'hotel-laundry',
  tables: [
    {
      id: 1,
      name: 'hotels',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
      permissions: { read: 'all' as const },
    },
    {
      id: 2,
      name: 'pickups',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'hotel',
          type: 'relationship' as const,
          relatedTable: 'hotels',
          relationType: 'many-to-one' as const,
          displayField: 'name',
        },
      ],
      permissions: { read: 'all' as const },
    },
  ],
  pages: [
    {
      name: 'pickups-by-hotel',
      path: '/pickups',
      meta: { lang: 'en-US', title: 'Pickups', description: 'Pickups by hotel' },
      components: [
        {
          type: 'kanban' as const,
          dataSource: { table: 'pickups' },
          kanbanGroupBy: { field: 'hotel' },
          card: {
            children: [
              { type: 'text' as const, element: 'h3' as const, content: '$record.reference' },
            ],
          },
        },
      ],
    },
  ],
} as const

test.describe('US-PAGES-DATA-COMPONENTS-DATA-KANBAN-COUNTS-AND-COLUMNS: a board shows a count only when it is true, and draws its columns from the field', () => {
  // A view answers no grouped count, so a board bound to one knows its
  // columns' numbers only when it holds every card the view answers. Until
  // then it shows no count: the cards held are not the column's number
  // (DEC-1761 A1). The Platform queue answers far more tickets than a board
  // first holds; the Billing follow-ups, few enough to be held whole.
  test(
    'APP-PAGES-KANBAN-062: a board bound to a view shows no column count while it holds fewer cards than the view answers, and shows each column count, equal to the database count, once it holds every card',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: 900 support tickets, 600 of them in the Platform queue and 67
      // Billing tickets past New
      await startServerWithSchema(supportQueuesApp)
      await executeQuery(QUEUE_TICKETS_INSERT)
      const countedByDatabase = async (where: string) => {
        const { rows } = await executeQuery(
          `SELECT status, COUNT(*) AS n FROM support_tickets WHERE ${where} GROUP BY status`
        )
        return Object.fromEntries(rows.map((row) => [String(row.status), Number(row.n)]))
      }
      const badgeOf = (status: string) =>
        page.locator(`[data-column="${status}"] [data-slot="badge"][aria-label$=" records"]`)

      // WHEN: an agent opens the Platform queue
      await page.goto('/queues/platform')

      // THEN: the board draws its columns and cards, the New column among them
      const platform = await countedByDatabase("team = 'Platform'")
      expect(platform).toEqual({ New: 467, 'In progress': 80, Resolved: 53 })
      await expect(page.locator('[data-column="New"] [data-card]').first()).toBeVisible()
      const heldCards = await page.locator('[data-card]').count()
      expect(heldCards).toBeLessThan(600)

      // THEN: no column shows a count, neither the view's nor the cards held
      for (const status of ['New', 'In progress', 'Resolved'] as const) {
        await expect(badgeOf(status)).toHaveCount(0)
      }

      // WHEN: the agent opens the Billing follow-ups, which the board holds whole
      await page.goto('/queues/billing')

      // THEN: each column shows its count, the database's
      const billing = await countedByDatabase("team = 'Billing' AND status <> 'New'")
      expect(billing).toEqual({ 'In progress': 40, Resolved: 27 })
      await expect(page.locator('[data-card]')).toHaveCount(67)
      for (const status of ['In progress', 'Resolved'] as const) {
        await expect(badgeOf(status)).toHaveText(String(billing[status]))
      }
    }
  )

  // A field whose values are open has no list of columns: the board draws the
  // engine's first columns in the field's sort order and, past its column
  // bound, says how many there are, as the database counts the distinct
  // values (DEC-1761 A1). The hotels were inserted last name first, so the
  // first rows read are not the first columns.
  test(
    'APP-PAGES-KANBAN-063: a board grouped by a field with open values draws its first columns in the field sort order and, past the engine column bound, a line "Showing N of M columns" whose M is the database count of distinct values',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: one laundry order for each of 312 hotels
      await startServerWithSchema(laundryBoardsApp)
      await executeQuery(HOTEL_ORDERS_INSERT)
      const { rows: distinctRows } = await executeQuery(
        'SELECT COUNT(DISTINCT hotel) AS n FROM laundry_orders'
      )
      const distinct = Number(distinctRows[0]?.n)
      expect(distinct).toBe(312)

      // WHEN: the laundry manager opens the orders board
      await page.goto('/orders')

      // THEN: one line in the board says how many columns are drawn, of the database's
      const board = page.locator('[data-component="kanban"]')
      const line = board.getByText(/Showing [\d,]+ of [\d,]+ columns/)
      await expect(line).toBeVisible()
      const printed = /Showing ([\d,]+) of ([\d,]+) columns/.exec((await line.textContent()) ?? '')
      const shown = Number((printed?.[1] ?? '').replace(/,/g, ''))
      expect(Number((printed?.[2] ?? '').replace(/,/g, ''))).toBe(distinct)
      expect(shown).toBeGreaterThan(0)
      expect(shown).toBeLessThan(distinct)

      // THEN: the columns drawn are the first `shown` hotels in sort order
      const { rows: firstRows } = await executeQuery(
        `SELECT DISTINCT hotel FROM laundry_orders ORDER BY hotel LIMIT ${shown}`
      )
      const drawn = await board
        .locator('[data-column]')
        .evaluateAll((columns) => columns.map((column) => column.getAttribute('data-column')))
      expect(drawn).toEqual(firstRows.map((row) => String(row.hotel)))
    }
  )

  // The author listed the options, so the board draws every one of them in
  // the declared order, whatever the column bound of an open field, plus the
  // column of records with no value (DEC-1761 A1).
  test(
    'APP-PAGES-KANBAN-064: a board grouped by a field with declared options draws every option in its declared order, however many, plus the column of records with no value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: 64 depots declared in route order, deliveries for three of them,
      // and one delivery not yet assigned a depot
      await startServerWithSchema(laundryBoardsApp)
      await executeQuery(
        "INSERT INTO deliveries (reference, depot) VALUES ('DLV-0001', 'Route 12 depot'), ('DLV-0002', 'Route 40 depot'), ('DLV-0003', 'Route 03 depot'), ('DLV-0004', NULL)"
      )

      // WHEN: the dispatcher opens the deliveries board
      await page.goto('/deliveries')

      // THEN: the unassigned delivery has its own column
      await expect(page.locator('[data-column="Uncategorized"] [data-card]')).toHaveCount(1)

      // THEN: every declared depot has its column, in the declared order
      const drawn = await page
        .locator('[data-component="kanban"] [data-column]')
        .evaluateAll((columns) => columns.map((column) => column.getAttribute('data-column')))
      expect(drawn.filter((value) => value !== 'Uncategorized')).toEqual(DEPOTS)
      expect(drawn).toContain('Uncategorized')
      await expect(page.getByText(/Showing [\d,]+ of [\d,]+ columns/)).toHaveCount(0)
    }
  )

  // A reader who may not read the field a board groups by sees the board
  // undivided: one column holding every card, titled and counted by nothing
  // that field holds. Its columns' titles, their number and their counts would
  // each tell her the values she may not read (DEC-1761 A2). A field a mask
  // rule covers cannot be grouped by at all: the config refuses to start
  // (`API-SECURITY-DATA-LOSS-PREVENTION-022`).
  test(
    'APP-PAGES-KANBAN-065: a reader who may not read the field a board groups by sees the board drawn on one undivided column holding her records, and nothing on the board names a value of that field or how many there are',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signOut,
    }) => {
      // GIVEN: 180 site visits by 120 inspectors, whose inspector only an admin may read
      await startServerWithSchema(siteVisitsApp)
      await executeQuery(SITE_VISITS_INSERT)
      const { rows } = await executeQuery(
        'SELECT COUNT(*) AS n, COUNT(DISTINCT inspector) AS inspectors FROM site_visits'
      )
      expect(Number(rows[0]?.n)).toBe(180)
      expect(Number(rows[0]?.inspectors)).toBe(120)
      const board = page.locator('[data-component="kanban"]')

      // AND (control): an admin's board is divided by inspector, past the column bound
      await createAuthenticatedAdmin({ email: 'odile@visits.example' })
      await page.goto('/visits')
      await expect(
        board.locator('[data-column="Inspector 001"] [data-slot="badge"][aria-label$=" records"]')
      ).toHaveText('2')
      await expect(board.getByText(/Showing [\d,]+ of 120 columns/)).toBeVisible()

      // WHEN: a member, who may not read who inspected a site, opens the board
      await signOut()
      await createAuthenticatedMember({ email: 'malo@visits.example' })
      await page.goto('/visits')

      // THEN: the board is drawn, as one column holding the visits
      await expect(board.locator('[data-card]').first()).toBeVisible()
      await expect(board.getByText('VIS-0001')).toBeVisible()
      await expect(board.locator('[data-column]')).toHaveCount(1)

      // THEN: nothing on the board names an inspector, or how many there are
      await expect(board.getByText(/Inspector \d{3}/)).toHaveCount(0)
      await expect(board.getByText(/Showing [\d,]+ of [\d,]+ columns/)).toHaveCount(0)
      expect(await page.content()).not.toContain('Inspector 0')
    }
  )

  // A column the client names is the group the server counted: over a
  // relationship, the stored key, titled by the related record's label. Each
  // card must sit under its own column, whatever the field's type (DEC-1761 A2).
  test(
    'APP-PAGES-KANBAN-066: a board grouped by a relationship past the column bound titles each column with the related record label and draws under it the cards that link to it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: 60 hotels, and one pickup per hotel whose reference names the hotel
      await startServerWithSchema(hotelLaundryApp)
      await executeQuery(
        `INSERT INTO hotels (name) VALUES ${HOTELS.map((name) => `('${name}')`).join(', ')}`
      )
      await executeQuery(
        `INSERT INTO pickups (reference, hotel) SELECT 'Pickup at ' || name, id FROM hotels`
      )

      // WHEN: the laundry manager opens the pickups board
      await page.goto('/pickups')

      // THEN: a line says how many columns are drawn of the 60 hotels
      const board = page.locator('[data-component="kanban"]')
      const line = board.getByText(/Showing [\d,]+ of [\d,]+ columns/)
      await expect(line).toBeVisible()
      const printed = /Showing ([\d,]+) of ([\d,]+) columns/.exec((await line.textContent()) ?? '')
      const shown = Number((printed?.[1] ?? '').replace(/,/g, ''))
      expect(Number((printed?.[2] ?? '').replace(/,/g, ''))).toBe(HOTELS.length)

      // THEN: every column drawn is titled by a hotel's name and holds that hotel's one pickup
      const columns = board.locator('[data-column]')
      await expect(columns).toHaveCount(shown)
      const drawn = await columns.evaluateAll((nodes) =>
        nodes.map((node) => ({
          title: node.querySelector('h2')?.textContent?.trim() ?? '',
          cards: [...node.querySelectorAll('[data-card]')].map((card) =>
            (card.textContent ?? '').trim()
          ),
        }))
      )
      for (const column of drawn) {
        expect(HOTELS).toContain(column.title)
        expect(column.cards).toEqual([`Pickup at ${column.title}`])
      }
    }
  )

  // The one column of an undivided board holds every record its reader may
  // read, and the server has already counted them: its badge is that number,
  // as every other column's is, never the cards held (DEC-1761 A2).
  test.fixme(
    'APP-PAGES-KANBAN-067: the one column of a board undivided for its reader shows as its badge the database count of the records she may read, never the number of cards it holds',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: 180 site visits, whose inspector a member may not read
      await startServerWithSchema(siteVisitsApp)
      await executeQuery(SITE_VISITS_INSERT)
      const { rows } = await executeQuery('SELECT COUNT(*) AS n FROM site_visits')
      const visits = Number(rows[0]?.n)
      expect(visits).toBe(180)

      // WHEN: a member opens the board, undivided for her
      await createAuthenticatedMember({ email: 'malo@visits.example' })
      await page.goto('/visits')
      const board = page.locator('[data-component="kanban"]')
      await expect(board.locator('[data-column]')).toHaveCount(1)
      const held = await board.locator('[data-card]').count()
      expect(held).toBeLessThan(visits)

      // THEN: its badge reads 180, the visits she may read, not the cards it holds
      const badge = board.locator('[data-slot="badge"][aria-label$=" records"]')
      await expect(badge).toHaveText(String(visits))
      await expect(badge).toHaveAttribute('aria-label', `${visits} records`)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-KANBAN-COUNTS-REGRESSION: a dispatcher reads a board whose columns are the declared depots',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signOut,
    }) => {
      // Four boots: the laundry's boards (-064, -063), the support queues (-062),
      // the site visits (-065), then the hotel pickups (-066).
      // ── Story: APP-PAGES-KANBAN-064, every declared option is a column ──
      {
        await test.step('APP-PAGES-KANBAN-064: a board grouped by a field with declared options draws every option in its declared order, plus the column of records with no value', async () => {
          await startServerWithSchema(laundryBoardsApp)
          await executeQuery(
            "INSERT INTO deliveries (reference, depot) VALUES ('DLV-0001', 'Route 12 depot'), ('DLV-0002', 'Route 40 depot'), ('DLV-0003', 'Route 03 depot'), ('DLV-0004', NULL)"
          )
          await page.goto('/deliveries')
          await expect(page.locator('[data-column="Uncategorized"] [data-card]')).toHaveCount(1)
          const drawn = await page
            .locator('[data-component="kanban"] [data-column]')
            .evaluateAll((columns) => columns.map((column) => column.getAttribute('data-column')))
          expect(drawn.filter((value) => value !== 'Uncategorized')).toEqual(DEPOTS)
          await expect(page.getByText(/Showing [\d,]+ of [\d,]+ columns/)).toHaveCount(0)
        })
      }

      // ── Story: APP-PAGES-KANBAN-063, open values draw the first columns and say how many ──
      {
        await test.step('APP-PAGES-KANBAN-063: a board grouped by a field with open values draws its first columns in the field sort order and, past the engine column bound, a line "Showing N of M columns" whose M is the database count of distinct values', async () => {
          await executeQuery(HOTEL_ORDERS_INSERT)
          const { rows: distinctRows } = await executeQuery(
            'SELECT COUNT(DISTINCT hotel) AS n FROM laundry_orders'
          )
          const distinct = Number(distinctRows[0]?.n)
          expect(distinct).toBe(312)
          await page.goto('/orders')
          const board = page.locator('[data-component="kanban"]')
          const line = board.getByText(/Showing [\d,]+ of [\d,]+ columns/)
          await expect(line).toBeVisible()
          const printed = /Showing ([\d,]+) of ([\d,]+) columns/.exec(
            (await line.textContent()) ?? ''
          )
          const shown = Number((printed?.[1] ?? '').replace(/,/g, ''))
          expect(Number((printed?.[2] ?? '').replace(/,/g, ''))).toBe(distinct)
          expect(shown).toBeGreaterThan(0)
          expect(shown).toBeLessThan(distinct)
          const { rows: firstRows } = await executeQuery(
            `SELECT DISTINCT hotel FROM laundry_orders ORDER BY hotel LIMIT ${shown}`
          )
          const drawn = await board
            .locator('[data-column]')
            .evaluateAll((columns) => columns.map((column) => column.getAttribute('data-column')))
          expect(drawn).toEqual(firstRows.map((row) => String(row.hotel)))
        })
      }

      // ── Story: APP-PAGES-KANBAN-062, a view-bound board counts only what it holds whole ──
      {
        await test.step('APP-PAGES-KANBAN-062: a board bound to a view shows no column count while it holds fewer cards than the view answers, and shows each column count, equal to the database count, once it holds every card', async () => {
          await startServerWithSchema(supportQueuesApp, { freshDatabase: true })
          await executeQuery(QUEUE_TICKETS_INSERT)
          const countedByDatabase = async (where: string) => {
            const { rows } = await executeQuery(
              `SELECT status, COUNT(*) AS n FROM support_tickets WHERE ${where} GROUP BY status`
            )
            return Object.fromEntries(rows.map((row) => [String(row.status), Number(row.n)]))
          }
          const badgeOf = (status: string) =>
            page.locator(`[data-column="${status}"] [data-slot="badge"][aria-label$=" records"]`)
          await page.goto('/queues/platform')
          const platform = await countedByDatabase("team = 'Platform'")
          expect(platform).toEqual({ New: 467, 'In progress': 80, Resolved: 53 })
          await expect(page.locator('[data-column="New"] [data-card]').first()).toBeVisible()
          expect(await page.locator('[data-card]').count()).toBeLessThan(600)
          for (const status of ['New', 'In progress', 'Resolved'] as const) {
            await expect(badgeOf(status)).toHaveCount(0)
          }
          await page.goto('/queues/billing')
          const billing = await countedByDatabase("team = 'Billing' AND status <> 'New'")
          expect(billing).toEqual({ 'In progress': 40, Resolved: 27 })
          await expect(page.locator('[data-card]')).toHaveCount(67)
          for (const status of ['In progress', 'Resolved'] as const) {
            await expect(badgeOf(status)).toHaveText(String(billing[status]))
          }
        })
      }

      // ── Story: APP-PAGES-KANBAN-065, a column field the reader may not read leaves her board undivided ──
      {
        await test.step('APP-PAGES-KANBAN-065: a reader who may not read the field a board groups by sees the board drawn on one undivided column holding her records, and nothing on the board names a value of that field or how many there are', async () => {
          await startServerWithSchema(siteVisitsApp, { freshDatabase: true })
          await executeQuery(SITE_VISITS_INSERT)
          const board = page.locator('[data-component="kanban"]')
          await createAuthenticatedAdmin({ email: 'odile@visits.example' })
          await page.goto('/visits')
          await expect(
            board.locator(
              '[data-column="Inspector 001"] [data-slot="badge"][aria-label$=" records"]'
            )
          ).toHaveText('2')
          await expect(board.getByText(/Showing [\d,]+ of 120 columns/)).toBeVisible()
          await signOut()
          await createAuthenticatedMember({ email: 'malo@visits.example' })
          await page.goto('/visits')
          await expect(board.locator('[data-card]').first()).toBeVisible()
          await expect(board.getByText('VIS-0001')).toBeVisible()
          await expect(board.locator('[data-column]')).toHaveCount(1)
          await expect(board.getByText(/Inspector \d{3}/)).toHaveCount(0)
          await expect(board.getByText(/Showing [\d,]+ of [\d,]+ columns/)).toHaveCount(0)
          expect(await page.content()).not.toContain('Inspector 0')
        })
      }

      // ── Story: APP-PAGES-KANBAN-066, a column over a relationship is titled by the related record ──
      {
        await test.step('APP-PAGES-KANBAN-066: a board grouped by a relationship past the column bound titles each column with the related record label and draws under it the cards that link to it', async () => {
          await startServerWithSchema(hotelLaundryApp, { freshDatabase: true })
          await executeQuery(
            `INSERT INTO hotels (name) VALUES ${HOTELS.map((name) => `('${name}')`).join(', ')}`
          )
          await executeQuery(
            `INSERT INTO pickups (reference, hotel) SELECT 'Pickup at ' || name, id FROM hotels`
          )
          await page.goto('/pickups')
          const board = page.locator('[data-component="kanban"]')
          const line = board.getByText(/Showing [\d,]+ of [\d,]+ columns/)
          await expect(line).toBeVisible()
          const printed = /Showing ([\d,]+) of ([\d,]+) columns/.exec(
            (await line.textContent()) ?? ''
          )
          const shown = Number((printed?.[1] ?? '').replace(/,/g, ''))
          expect(Number((printed?.[2] ?? '').replace(/,/g, ''))).toBe(HOTELS.length)
          const columns = board.locator('[data-column]')
          await expect(columns).toHaveCount(shown)
          const drawn = await columns.evaluateAll((nodes) =>
            nodes.map((node) => ({
              title: node.querySelector('h2')?.textContent?.trim() ?? '',
              cards: [...node.querySelectorAll('[data-card]')].map((card) =>
                (card.textContent ?? '').trim()
              ),
            }))
          )
          for (const column of drawn) {
            expect(HOTELS).toContain(column.title)
            expect(column.cards).toEqual([`Pickup at ${column.title}`])
          }
        })
      }
    }
  )
})
