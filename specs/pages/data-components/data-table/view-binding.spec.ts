/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import { recordAnswers } from '@/specs/helpers/first-answers'
import type { Page, Request } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for binding a `table` page component to one of its table's views.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-table.md
 *   -> US-PAGES-DATA-COMPONENTS-DATA-TABLE-VIEW-BINDING
 *
 * `dataSource.view` names one of the bound table's declared `views[]`. The grid
 * then reads through `GET /api/tables/:t/views/:v/records` instead of the
 * table's own records route, so the view's filters, sorts and `fields` apply
 * on the server. Bound to a PUBLIC view, a page with no access rule shows the
 * table to visitors who hold no account — the stable address a campaign owner
 * without a login is sent to.
 */

const ADMIN = { email: 'admin@campus.example', password: 'AdminPass123!', name: 'Campus Admin' }

/**
 * A campaign register with two views and two pages.
 *
 * `open_campaigns` is PUBLIC and lists five columns; `owner_email` and
 * `disabled` are outside them. `team_board` is `read: 'all'` — open to every
 * signed-in role, NOT to visitors. `/campaigns` binds the public view, whose
 * grid opens no feed of its table;
 * `/all-campaigns` binds the table itself, the control every "absent"
 * assertion below is measured against; `/team` binds the non-public view.
 *
 * `programmes` is readable by everyone and `staff` by admins only, so of the
 * two relationship columns only `programme` may show its label to a visitor.
 */
const viewBindingApp = {
  name: 'campaign-portal',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'programmes',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
      permissions: { read: 'all' as const },
    },
    {
      id: 2,
      name: 'staff',
      fields: [{ id: 1, name: 'full_name', type: 'single-line-text' as const }],
      permissions: { read: ['admin'] as readonly string[] },
    },
    {
      id: 3,
      name: 'campaigns',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'status',
          type: 'single-select' as const,
          options: ['planned', 'running', 'closed'],
        },
        { id: 3, name: 'deadline', type: 'date' as const },
        { id: 4, name: 'owner_email', type: 'email' as const },
        { id: 5, name: 'disabled', type: 'checkbox' as const },
        {
          id: 6,
          name: 'programme',
          type: 'relationship' as const,
          relatedTable: 'programmes',
          relationType: 'many-to-one' as const,
          displayField: 'title',
        },
        {
          id: 7,
          name: 'coordinator',
          type: 'relationship' as const,
          relatedTable: 'staff',
          relationType: 'many-to-one' as const,
          displayField: 'full_name',
        },
      ],
      permissions: {
        read: ['admin', 'member'] as readonly string[],
        create: ['admin'] as readonly string[],
        update: ['admin'] as readonly string[],
        delete: ['admin'] as readonly string[],
      },
      views: [
        {
          id: 'open_campaigns',
          name: 'Open campaigns',
          fields: ['name', 'status', 'deadline', 'programme', 'coordinator'],
          filters: { and: [{ field: 'disabled', operator: 'isFalse', value: false }] },
          sorts: [{ field: 'deadline', direction: 'asc' as const }],
          permissions: { public: true as const },
        },
        {
          id: 'team_board',
          name: 'Team board',
          fields: ['name', 'owner_email'],
          permissions: { read: 'all' as const },
        },
      ],
    },
  ],
  pages: [
    {
      name: 'campaigns',
      path: '/campaigns',
      meta: { lang: 'en-US', title: 'Open campaigns', description: 'Campaigns open this term' },
      components: [
        {
          type: 'table' as const,
          dataSource: {
            table: 'campaigns',
            view: 'open_campaigns',
          },
          columns: [
            { field: 'name', label: 'Campaign' },
            { field: 'status', label: 'Status' },
            { field: 'deadline', label: 'Deadline' },
            { field: 'programme', label: 'Programme' },
            { field: 'coordinator', label: 'Coordinator' },
          ],
        },
      ],
    },
    {
      name: 'all-campaigns',
      path: '/all-campaigns',
      meta: { lang: 'en-US', title: 'All campaigns', description: 'Every campaign' },
      components: [
        {
          type: 'table' as const,
          dataSource: { table: 'campaigns' },
          columns: [
            { field: 'name', label: 'Campaign' },
            { field: 'status', label: 'Status' },
          ],
        },
      ],
    },
    {
      name: 'team',
      path: '/team',
      meta: { lang: 'en-US', title: 'Team board', description: 'Campaigns and their owners' },
      components: [
        {
          type: 'table' as const,
          dataSource: { table: 'campaigns', view: 'team_board' },
          columns: [
            { field: 'name', label: 'Campaign' },
            { field: 'owner_email', label: 'Owner' },
          ],
        },
      ],
    },
  ],
} as const

/** Two disabled campaigns; through `open_campaigns` three remain, deadline first. */
const CAMPAIGN_ROWS = [
  "INSERT INTO programmes (id, title) VALUES (1, 'Master in Management'), (2, 'Executive MBA')",
  "INSERT INTO staff (id, full_name) VALUES (1, 'Claire Dubois'), (2, 'Marc Lefevre')",
  `INSERT INTO campaigns (id, name, status, deadline, owner_email, disabled, programme, coordinator) VALUES
    (1, 'Spring Open Day', 'running', '2026-10-05', 'lea.martin@campus.example', false, 1, 2),
    (2, 'Spring Alumni Mixer', 'running', '2026-10-12', 'hugo.bernard@campus.example', true, 2, 1),
    (3, 'Autumn Fair', 'planned', '2026-11-20', 'ines.petit@campus.example', false, 2, 1),
    (4, 'Winter Gala', 'closed', '2026-12-15', 'lea.martin@campus.example', false, 1, 2)`,
]

/** Every GET the page issues, recorded from before navigation. */
function recordRequests(page: Page): Request[] {
  const seen: Request[] = []
  page.on('request', (req) => {
    if (req.url().includes('/api/')) seen.push(req)
  })
  return seen
}

/**
 * The same app with ONE page holding ONE component. Several of these shapes
 * are deliberately invalid, so the result is cast once here rather than at
 * every call.
 */
function withComponent(component: Readonly<Record<string, unknown>>) {
  return {
    ...viewBindingApp,
    pages: [
      {
        name: 'campaigns',
        path: '/campaigns',
        meta: { lang: 'en-US', title: 'Campaigns', description: 'Campaigns' },
        components: [component],
      },
    ],
  } as never
}

/** A grid with one column over `dataSource` — the shape VIEWBIND-003 varies. */
function gridOver(dataSource: Readonly<Record<string, unknown>>) {
  return withComponent({ type: 'table', dataSource, columns: [{ field: 'name' }] })
}

/** A kanban board by status — a component that shares the data source schema. */
function boardOver(dataSource: Readonly<Record<string, unknown>>) {
  return withComponent({
    type: 'kanban',
    dataSource,
    kanbanGroupBy: { field: 'status' },
    card: { children: [{ type: 'text', content: '$record.name' }] },
  })
}

const VIEW_RECORDS = /\/api\/tables\/(campaigns|3)\/views\/open_campaigns\/records/
const TABLE_RECORDS = /\/api\/tables\/(campaigns|3)\/records(\?|$)/
const SUBSCRIBE = /\/api\/tables\/(campaigns|3)\/subscribe/

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-VIEW-BINDING: View binding', () => {
  test(
    'APP-PAGES-DATATABLE-VIEWBIND-001: a signed-out visitor on a page with no access rule sees only the fields and rows of the public view',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a private campaign table, a page binding its public view, and a
      // visitor with no account
      await startServerWithSchema(viewBindingApp)
      for (const sql of CAMPAIGN_ROWS) await executeQuery(sql)
      // Every read answer the page receives, by any door: the page's data block
      // (read by the server as the visitor) or the grid's own request
      const reads = recordAnswers(page, '/api/')

      // WHEN: the visitor opens the page
      await page.goto('/campaigns')
      await waitForIslandReady(page, '[data-island="table"]')

      // THEN: the three enabled campaigns render, deadline first, with no error banner.
      const island = page.locator('[data-island="table"]')
      await expect(island.getByRole('row').filter({ hasText: 'Spring Open Day' })).toBeVisible()
      await expect(island.getByRole('row').filter({ hasText: 'Autumn Fair' })).toBeVisible()
      await expect(island.getByRole('row').filter({ hasText: 'Winter Gala' })).toBeVisible()
      await expect(island.getByRole('alert')).toHaveCount(0)

      // AND: the view's own filter held on the server — the disabled campaign
      // is not on the page at all
      await expect(page.getByText('Spring Alumni Mixer')).toHaveCount(0)

      // AND: the grid read through the view, never through the table
      const paths = (await reads.answers()).map((answer) => answer.path)
      expect(paths.some((path) => VIEW_RECORDS.test(path))).toBe(true)
      expect(paths.some((path) => TABLE_RECORDS.test(path))).toBe(false)

      // AND: nothing outside the view's columns reaches the browser — not in the rendered page, and
      // not in the island payload, field metadata included
      await expect(page.getByText('campus.example')).toHaveCount(0)
      const payload = (await island.getAttribute('data-island-props')) ?? ''
      expect(payload).toContain('deadline')
      expect(payload).not.toContain('owner_email')
    }
  )

  test(
    'APP-PAGES-DATATABLE-VIEWBIND-002: a view-bound grid lets a reader the table lets write create and edit, offers a reader without write access neither, and offers no export or realtime connection',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the campaigns table — admins may create and update, members may only read — and
      // `/campaigns`, a grid bound to its `open_campaigns` view. A view is how a table is looked
      // at, and grouping or a lasting sort exists only on views; a grid bound to one stays the
      // editing surface for whoever the table lets write. Writes go to the table's records.
      await startServerWithSchema(viewBindingApp)
      for (const sql of CAMPAIGN_ROWS) await executeQuery(sql)
      await createAuthenticatedAdmin(ADMIN)

      // WHEN: the admin opens the view-bound page
      const requests = recordRequests(page)
      await page.goto('/campaigns')
      await waitForIslandReady(page, '[data-island="table"]')
      const island = page.locator('[data-island="table"]')
      const autumn = island.getByRole('row').filter({ hasText: 'Autumn Fair' })
      await expect(autumn).toBeVisible()

      // THEN: she is offered the grid's add-row line, as on the table-bound page
      await expect(island.locator('tr[data-add-row]')).toHaveCount(1)

      // AND: a double-click edits a cell, and the edit lands on the table
      await autumn.locator('[data-field="name"]').dblclick()
      const editor = island.getByRole('textbox')
      await expect(editor).toBeVisible()
      await editor.fill('Autumn Fair 2026')
      await editor.press('Enter')
      await expect
        .poll(async () => {
          const result = await executeQuery('SELECT name FROM campaigns WHERE id = 3')
          return result.rows[0]?.name
        })
        .toBe('Autumn Fair 2026')

      // AND: still no export — the export reads the TABLE, past the view's
      // columns — and no feed of the table
      await expect(page.getByRole('button', { name: /Export/ })).toHaveCount(0)
      await page.waitForTimeout(1500)
      expect(requests.some((r) => SUBSCRIBE.test(r.url()))).toBe(false)

      // WHEN: a member, who may read the campaigns but not change them, opens
      // the same page
      await createAuthenticatedMember({ email: 'omar@campus.example' })
      await page.goto('/campaigns')
      await waitForIslandReady(page, '[data-island="table"]')
      const winter = island.getByRole('row').filter({ hasText: 'Winter Gala' })
      await expect(winter).toBeVisible()

      // THEN: she gets the read-only grid — no add-row line, and a double-click
      // opens no editor
      await expect(island.locator('tr[data-add-row]')).toHaveCount(0)
      await winter.locator('[data-field="name"]').dblclick()
      await expect(island.getByRole('textbox')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATATABLE-VIEWBIND-003: a view binding naming no declared view, or a component that cannot read through one, is refused when the config loads',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: a grid naming a view the campaigns table does not declare
      // THEN: refused, naming the view, rather than booting and reading the whole table instead
      await expect(
        startServerWithSchema(gridOver({ table: 'campaigns', view: 'closed_campaigns' }))
      ).rejects.toThrow(/closed_campaigns/)

      // AND: a view declared on ANOTHER table does not satisfy the reference —
      // the name is resolved against the bound table's own `views[]`
      await expect(
        startServerWithSchema(
          withComponent({
            type: 'table',
            dataSource: { table: 'programmes', view: 'open_campaigns' },
            columns: [{ field: 'title' }],
          })
        )
      ).rejects.toThrow(/open_campaigns/)

      // AND: `view` beside a system read endpoint is refused — a system source has no table, so it
      // has no views
      await expect(
        startServerWithSchema(
          gridOver({
            system: { endpoint: '/api/admin/automations/runs' },
            view: 'open_campaigns',
          })
        )
      ).rejects.toThrow(/view/)

      // AND: `view` on a component that does not READ records through it — a
      // form writes, so a view could only be ignored — is refused rather than
      // ignored
      await expect(
        startServerWithSchema(
          withComponent({
            type: 'form',
            dataSource: { table: 'campaigns', view: 'open_campaigns', mode: 'single' },
            action: { type: 'crud', operation: 'update', table: 'campaigns' },
          })
        )
      ).rejects.toThrow(/view/)

      // AND (control): a kanban board, which reads records, MAY bind the view —
      // every data component that reads a table binds either a view or the table
      await startServerWithSchema(boardOver({ table: 'campaigns', view: 'open_campaigns' }))

      // AND (control): the id and the NAME of a declared view both resolve
      await startServerWithSchema(gridOver({ table: 'campaigns', view: 'open_campaigns' }))
      await startServerWithSchema(gridOver({ table: 'campaigns', view: 'Open campaigns' }))
    }
  )

  test(
    'APP-PAGES-DATATABLE-VIEWBIND-004: a grid bound to a non-public view shows a signed-out visitor its error state and no data',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: `/team` binds `team_board`, a view open to every SIGNED-IN role
      // (`read: 'all'`) but not public, and the page itself has no access rule
      await startServerWithSchema(viewBindingApp)
      for (const sql of CAMPAIGN_ROWS) await executeQuery(sql)
      // Every read answer the page receives, by any door (its data block, which
      // carries a refusal as the GET answers it, or the grid's own request)
      const reads = recordAnswers(page, '/api/')

      // WHEN: a visitor with no account opens it
      await page.goto('/team')
      await waitForIslandReady(page, '[data-island="table"]')

      // THEN: the grid asked the VIEW route and was refused. The table's route would refuse too,
      // which is why the error state alone would not tell the two apart
      await expect
        .poll(async () =>
          (await reads.answers())
            .filter((answer) => /\/views\/team_board\/records/.test(answer.path))
            .some((answer) => answer.status >= 400 && answer.status < 500)
        )
        .toBe(true)

      // AND: the grid renders its error state, and not one campaign or owner
      // reaches the page
      const island = page.locator('[data-island="table"]')
      await expect(island.getByRole('alert')).toBeVisible()
      await expect(page.getByText('Spring Open Day')).toHaveCount(0)
      await expect(page.getByText('campus.example')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATATABLE-VIEWBIND-005: a relationship column on a public view shows its label only when the related table is readable by everyone',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the public view lists two relationship columns — `programme`
      // into `programmes` (`read: 'all'`) and `coordinator` into `staff`
      // (admins only)
      await startServerWithSchema(viewBindingApp)
      for (const sql of CAMPAIGN_ROWS) await executeQuery(sql)

      // WHEN: a visitor with no account opens the page
      await page.goto('/campaigns')
      await waitForIslandReady(page, '[data-island="table"]')
      const row = page
        .locator('[data-island="table"]')
        .getByRole('row')
        .filter({ hasText: 'Spring Open Day' })

      // THEN: the programme shows its title — its table is open to everyone
      await expect(row.locator('[data-field="programme"]')).toHaveText('Master in Management')

      // AND: the coordinator keeps its stored key — a visitor may not read
      // `staff`, so the label is never resolved for them
      await expect(row.locator('[data-field="coordinator"]')).toHaveText('2')
      await expect(page.getByText('Marc Lefevre')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATATABLE-VIEWBIND-REGRESSION: a visitor with no account reads a public view on a page, read-only, and nothing past it',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      await startServerWithSchema(viewBindingApp)
      for (const sql of CAMPAIGN_ROWS) await executeQuery(sql)
      const requests = recordRequests(page)
      const reads = recordAnswers(page, '/api/')

      await test.step('APP-PAGES-DATATABLE-VIEWBIND-001: a signed-out visitor on a page with no access rule sees only the fields and rows of the public view', async () => {
        await page.goto('/campaigns')
        await waitForIslandReady(page, '[data-island="table"]')
        const island = page.locator('[data-island="table"]')
        await expect(island.getByRole('row').filter({ hasText: 'Winter Gala' })).toBeVisible()
        await expect(page.getByText('Spring Alumni Mixer')).toHaveCount(0)
        expect((await reads.answers()).some((answer) => VIEW_RECORDS.test(answer.path))).toBe(true)
        expect((await island.getAttribute('data-island-props')) ?? '').not.toContain('owner_email')
      })

      await test.step('APP-PAGES-DATATABLE-VIEWBIND-002: a view-bound grid offers a signed-out visitor no create, edit or export affordance and opens no realtime connection', async () => {
        await expect(page.locator('tr[data-add-row]')).toHaveCount(0)
        await expect(page.getByRole('button', { name: /Export/ })).toHaveCount(0)
        await page.waitForTimeout(1000)
        expect(requests.some((r) => SUBSCRIBE.test(r.url()))).toBe(false)
      })

      await test.step('APP-PAGES-DATATABLE-VIEWBIND-005: a relationship column on a public view shows its label only when the related table is readable by everyone', async () => {
        const row = page
          .locator('[data-island="table"]')
          .getByRole('row')
          .filter({ hasText: 'Spring Open Day' })
        await expect(row.locator('[data-field="programme"]')).toHaveText('Master in Management')
        await expect(row.locator('[data-field="coordinator"]')).toHaveText('2')
      })

      await test.step('APP-PAGES-DATATABLE-VIEWBIND-004: a grid bound to a non-public view shows a signed-out visitor its error state and no data', async () => {
        await page.goto('/team')
        await waitForIslandReady(page, '[data-island="table"]')
        await expect(page.locator('[data-island="table"]').getByRole('alert')).toBeVisible()
        await expect(page.getByText('campus.example')).toHaveCount(0)
      })

      await test.step('APP-PAGES-DATATABLE-VIEWBIND-003: a view binding naming no declared view, or a component that cannot read through one, is refused when the config loads', async () => {
        await expect(
          startServerWithSchema({
            ...viewBindingApp,
            pages: [
              {
                name: 'campaigns',
                path: '/campaigns',
                meta: { lang: 'en-US', title: 'Campaigns', description: 'Campaigns' },
                components: [
                  {
                    type: 'table' as const,
                    dataSource: { table: 'campaigns', view: 'closed_campaigns' },
                    columns: [{ field: 'name' }],
                  },
                ],
              },
            ],
          })
        ).rejects.toThrow(/closed_campaigns/)
      })

      {
        await test.step('APP-PAGES-DATATABLE-VIEWBIND-REGRESSION-2: a visitor reads a public view with its total', async () => {
          await startServerWithSchema(
            withComponent({
              type: 'table',
              dataSource: { table: 'campaigns', view: 'open_campaigns' },
              columns: [{ field: 'name', label: 'Campaign' }],
              summary: [{ field: 'name', function: 'count', label: 'Campaigns' }],
            }),
            { freshDatabase: true }
          )
          for (const sql of CAMPAIGN_ROWS) await executeQuery(sql)
          await page.goto('/campaigns')
          await waitForIslandReady(page, '[data-island="table"]')
        })

        await test.step('APP-PAGES-DATATABLE-VIEWBIND-006: the summary counts the three open campaigns', async () => {
          await expect(
            page.locator('[data-summary] td').filter({ hasText: 'Campaigns' })
          ).toHaveText(/Campaigns:\s*3\b/)
        })
      }

      {
        await test.step('APP-PAGES-DATATABLE-VIEWBIND-REGRESSION-3: a view-bound grid names only what its reader may read', async () => {
          await startServerWithSchema(viewNamingHiddenFieldApp, { freshDatabase: true })
          await executeQuery(
            "INSERT INTO deals (name, stage, cost_centre, margin_pct) VALUES ('Alpha', 'Won', 'FIN-204', 37)"
          )
          await createAuthenticatedMember({ email: 'omar@pipeline.example' })
        })

        await test.step('APP-PAGES-DATATABLE-VIEWBIND-007: a view-bound grid names only the view fields its reader may read', async () => {
          expect(await (await page.request.get('/deals')).text()).not.toContain('margin_pct')
          await page.goto('/deals')
          await waitForIslandReady(page, '[data-island="table"]')
          await expect(page.getByRole('cell', { name: 'Alpha' })).toBeVisible()
          await expect(page.getByRole('columnheader', { name: /margin/i })).toHaveCount(0)
        })

        await test.step('APP-PAGES-DATATABLE-VIEWBIND-008: over a table admitting its reader no row, a view-bound grid is drawn as the table-bound one, naming nothing of the view', async () => {
          await startServerWithSchema(adminOnlyDealsApp, { freshDatabase: true })
          await executeQuery(
            "INSERT INTO deals (name, stage, margin_pct) VALUES ('Harbour cranes refit', 'Won', 37), ('Quay lighting', 'Prospect', 12)"
          )
          await createAuthenticatedMember({ email: 'omar@deal-desk.example' })
          const throughView = await (await page.request.get('/won-deals')).text()
          await page.goto('/won-deals')
          const viewGrid = await page.locator('main').innerHTML()
          await page.goto('/deals')
          const tableGrid = await page.locator('main').innerHTML()
          expect(throughView).not.toContain('won_pipeline')
          expect(throughView).not.toContain('margin_pct')
          expect(throughView).not.toContain('"Won"')
          expect(throughView).not.toContain('Harbour cranes refit')
          expect(viewGrid).toBe(tableGrid)
        })
      }
    }
  )

  test(
    'APP-PAGES-DATATABLE-VIEWBIND-006: a summary row on a view-bound grid totals the rows the view returns',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the public view of open campaigns — three of the four rows —
      // shown on a page with a summary counting them
      await startServerWithSchema(
        withComponent({
          type: 'table',
          dataSource: { table: 'campaigns', view: 'open_campaigns' },
          columns: [
            { field: 'name', label: 'Campaign' },
            { field: 'status', label: 'Status' },
          ],
          summary: [{ field: 'name', function: 'count', label: 'Campaigns' }],
        })
      )
      for (const sql of CAMPAIGN_ROWS) await executeQuery(sql)

      // WHEN: a visitor opens the page
      await page.goto('/campaigns')
      await waitForIslandReady(page, '[data-island="table"]')
      await expect(page.getByRole('row').filter({ hasText: 'Autumn Fair' })).toBeVisible()

      // THEN: the summary counts what the view returns — three, not the four
      // rows of the table, and not a placeholder
      const cell = page.locator('[data-summary] td').filter({ hasText: 'Campaigns' })
      await expect(cell).toHaveText(/Campaigns:\s*3\b/)
      await expect(cell).not.toContainText('—')
    }
  )

  // ── A view naming a field its reader may not read ─────────────────────────
  //
  // A view-bound grid reads through the view's own route, which masks each row
  // to what its caller may read. The page around it must say no more: a view
  // whose `fields` names a column the reader may not read must not name it in
  // the grid's field list or header. The deal name is the control that the
  // view's columns are drawn at all.

  test(
    'APP-PAGES-DATATABLE-VIEWBIND-007: a view-bound grid names only the view fields its reader may read',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a pipeline view naming the margin, which only an admin reads,
      // and Omar, a member, signed in
      await startServerWithSchema(viewNamingHiddenFieldApp)
      await executeQuery(
        "INSERT INTO deals (name, stage, cost_centre, margin_pct) VALUES ('Alpha', 'Won', 'FIN-204', 37)"
      )
      await createAuthenticatedMember({ email: 'omar@pipeline.example' })

      // AND: the view's route answers Omar the deal without its margin
      const api = await page.request.get('/api/tables/deals/views/pipeline/records')
      expect(api.status()).toBe(200)
      expect(await api.text()).toContain('Alpha')
      expect(await api.text()).not.toContain('margin_pct')

      // WHEN: he opens the page
      const html = await (await page.request.get('/deals')).text()
      await page.goto('/deals')
      await waitForIslandReady(page, '[data-island="table"]')

      // THEN: the grid draws the deal
      await expect(page.getByRole('cell', { name: 'Alpha' })).toBeVisible()

      // AND: the margin is named nowhere — not in a header, not in the page
      await expect(page.getByRole('columnheader', { name: /margin/i })).toHaveCount(0)
      expect(html).not.toContain('margin_pct')
    }
  )
})

/**
 * A pipeline under field permissions (APP-PAGES-DATATABLE-VIEWBIND-007): every signed-in person reads,
 * creates and edits deals, but only an admin writes the cost centre, and only
 * an admin reads or writes the margin.
 */
const viewNamingHiddenFieldApp = {
  name: 'deal-field-permissions',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'deals',
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'stage', type: 'single-select', options: ['Prospect', 'Won'] },
        { name: 'cost_centre', type: 'single-line-text' },
        { name: 'margin_pct', type: 'integer' },
      ],
      permissions: {
        read: 'authenticated',
        create: 'authenticated',
        update: 'authenticated',
        fields: [
          { field: 'margin_pct', read: ['admin'], write: ['admin'] },
          { field: 'cost_centre', write: ['admin'] },
        ],
      },
      views: [
        {
          id: 'pipeline',
          name: 'Pipeline',
          fields: ['name', 'stage', 'margin_pct'],
          permissions: { read: 'authenticated' },
        },
      ],
    },
  ],
  pages: [
    {
      name: 'deals',
      path: '/deals',
      meta: { lang: 'en-US', title: 'Deals', description: 'Deal pipeline' },
      components: [{ type: 'table', dataSource: { table: 'deals', view: 'pipeline' } }],
    },
  ],
} as const

/**
 * A partner's deal pipeline (APP-PAGES-DATATABLE-VIEWBIND-008): every signed-in person may read the
 * table, but every field of a deal only an admin reads, so a member's list of the deals admits no
 * row and the records API answers him as for a table that does not exist. `/won-deals` binds the
 * grid to the `won_pipeline` view, whose filter, sort and field list name the margin and the stage;
 * `/deals` binds the same grid to the table itself — the answer a table admitting him no row gets.
 */
const adminOnlyDealsApp = {
  name: 'deal-desk',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'deals',
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'stage', type: 'single-select', options: ['Prospect', 'Won'] },
        { name: 'margin_pct', type: 'integer' },
      ],
      permissions: {
        read: 'authenticated',
        fields: [
          { field: 'name', read: ['admin'] },
          { field: 'stage', read: ['admin'] },
          { field: 'margin_pct', read: ['admin'] },
        ],
      },
      views: [
        {
          id: 'won_pipeline',
          name: 'Won pipeline',
          fields: ['name', 'stage', 'margin_pct'],
          filters: { and: [{ field: 'stage', operator: 'equals', value: 'Won' }] },
          sorts: [{ field: 'margin_pct', direction: 'desc' }],
          permissions: { read: 'authenticated' },
        },
      ],
    },
  ],
  pages: [
    {
      name: 'won-deals',
      path: '/won-deals',
      meta: { lang: 'en-US', title: 'Deals', description: 'Deal pipeline' },
      components: [
        {
          type: 'table',
          props: { 'data-testid': 'deals-grid' },
          dataSource: { table: 'deals', view: 'won_pipeline' },
          columns: [
            { field: 'name', label: 'Deal' },
            { field: 'margin_pct', label: 'Margin' },
          ],
        },
      ],
    },
    {
      name: 'deals',
      path: '/deals',
      meta: { lang: 'en-US', title: 'Deals', description: 'Deal pipeline' },
      components: [
        {
          type: 'table',
          props: { 'data-testid': 'deals-grid' },
          dataSource: { table: 'deals' },
          columns: [
            { field: 'name', label: 'Deal' },
            { field: 'margin_pct', label: 'Margin' },
          ],
        },
      ],
    },
  ],
} as const

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-VIEW-BINDING: a view-bound grid over a table admitting its reader no row', () => {
  test(
    'APP-PAGES-DATATABLE-VIEWBIND-008: a view-bound grid over a table whose list admits its reader no row is drawn exactly as the same grid bound to the table, naming nothing of the view',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the deal desk with two deals, and Omar, a member, signed in
      await startServerWithSchema(adminOnlyDealsApp)
      await executeQuery(
        "INSERT INTO deals (name, stage, margin_pct) VALUES ('Harbour cranes refit', 'Won', 37), ('Quay lighting', 'Prospect', 12)"
      )
      await createAuthenticatedMember({ email: 'omar@deal-desk.example' })

      // AND (control): his list of the deals answers as for a table that does
      // not exist, and so does the view's own route
      expect((await page.request.get('/api/tables/deals/records')).status()).toBe(404)
      expect(
        (await page.request.get('/api/tables/deals/views/won_pipeline/records')).status()
      ).toBe(404)

      // WHEN: he opens the grid bound to the view, then the grid bound to the table
      const throughView = await (await page.request.get('/won-deals')).text()
      await page.goto('/won-deals')
      const viewGrid = await page.locator('main').innerHTML()
      await page.goto('/deals')
      const tableGrid = await page.locator('main').innerHTML()

      // THEN: the page names nothing of the view — not its id, its fields, its
      // filter value or a deal ...
      expect(throughView).not.toContain('won_pipeline')
      expect(throughView).not.toContain('margin_pct')
      expect(throughView).not.toContain('"Won"')
      expect(throughView).not.toContain('Harbour cranes refit')
      // ... and the grid is drawn exactly as the grid bound to the table
      expect(viewGrid).toBe(tableGrid)
    }
  )
})
