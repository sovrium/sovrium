/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, createTempConfigFile, cleanupTempConfigFile } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for what following tables costs a page, and where a re-read on an
 * interval cannot apply: every component of a signed-in reader's page follows
 * its table over the page's ONE app connection, whatever number of components
 * and tables, and a `system` read's `pollIntervalMs` is refused where nothing
 * could re-read it.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-binding/live-refresh-scope.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-BINDING-LIVE-REFRESH-SCOPE
 *
 * Each component's own refresh is pinned in its own file
 * (`data-list/`, `data-kanban/`, `data-kpi/`, `data-chart/` `live-refresh.spec.ts`,
 * and `data-table/live-refresh-and-realtime.spec.ts` for the grid). This file
 * pins what spans them.
 *
 * A `container` with a `dataSource` draws its rows on the server, and so does a
 * `list` with no `listDisplay.itemTemplate`: no script runs for them, so they
 * are drawn again after a write of the page, never on an interval.
 */

const dashboardApp = {
  name: 'live-refresh-scope',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'deals',
      permissions: {
        read: 'authenticated' as const,
        create: 'authenticated' as const,
        update: 'authenticated' as const,
      },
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
    {
      name: 'activities',
      permissions: {
        read: 'authenticated' as const,
        create: 'authenticated' as const,
      },
      fields: [{ name: 'summary', type: 'single-line-text' as const }],
    },
  ],
  pages: [
    {
      name: 'dashboard',
      path: '/dashboard',
      meta: { lang: 'en-US', title: 'Sales dashboard', description: 'Pipeline at a glance' },
      components: [
        {
          type: 'kpi' as const,
          label: 'Deals',
          props: { 'data-testid': 'deal-count' },
          dataSource: { table: 'deals' },
          kpiAggregate: { function: 'count' as const },
        },
        {
          type: 'chart' as const,
          props: { 'data-testid': 'deals-by-stage', className: 'h-64' },
          dataSource: { table: 'deals' },
          chartType: 'bar' as const,
          chartAggregate: { function: 'count' as const, groupBy: 'stage' },
        },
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
        {
          type: 'list' as const,
          props: { 'data-testid': 'deal-list' },
          dataSource: { table: 'deals' },
          listDisplay: { itemTemplate: { title: '$record.company', badge: '$record.stage' } },
        },
        {
          type: 'table' as const,
          dataSource: { table: 'deals' },
          columns: [
            { field: 'company', label: 'Company' },
            { field: 'stage', label: 'Stage' },
          ],
        },
        {
          type: 'list' as const,
          props: { 'data-testid': 'activity-feed' },
          dataSource: { table: 'activities' },
          listDisplay: { itemTemplate: { title: '$record.summary' } },
        },
      ],
    },
  ],
} as const

const SEED = [
  `INSERT INTO deals (company, stage) VALUES
    ('Atelier Morel', 'Lead'),
    ('Brasserie Caron', 'Negotiation')`,
  "INSERT INTO activities (summary) VALUES ('Called Atelier Morel about the pilot')",
]

/** Counts the live connections the page opens: per-table feeds and its app connection. */
const recordConnections = (page: Page) => {
  const opened = { feeds: [] as string[], app: 0 }
  page.on('request', (request) => {
    const match = /^\/api\/tables\/([^/]+)\/subscribe$/.exec(new URL(request.url()).pathname)
    if (match?.[1] !== undefined) opened.feeds.push(match[1])
  })
  page.on('websocket', (socket) => {
    if (new URL(socket.url()).pathname === '/api/realtime/connection') opened.app += 1
  })
  return opened
}

/** A config whose one component reads accounts from an endpoint into rows the server draws. */
const serverDrawnApp = (component: 'container' | 'list', pollIntervalMs?: number) => ({
  name: 'live-refresh-server-drawn',
  pages: [
    {
      name: 'team',
      path: '/team',
      meta: { lang: 'en-US', title: 'Team', description: 'Every account' },
      components: [
        {
          type: component,
          dataSource: {
            system: {
              endpoint: '/api/admin/users',
              rowsKey: 'users',
              ...(pollIntervalMs === undefined ? {} : { pollIntervalMs }),
            },
          },
          children: [{ type: 'text' as const, content: '$record.email' }],
        },
      ],
    },
  ],
})

const validate = async (config: unknown) => {
  const configPath = await createTempConfigFile(JSON.stringify(config), 'json')
  try {
    return await captureCliCommand('validate', [configPath])
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-BINDING-LIVE-REFRESH-SCOPE: Live refresh scope', () => {
  test(
    'APP-LIVE-REFRESH-SCOPE-001: the components of a page follow their tables over the page’s one connection, and one change reaches every one of them',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a dashboard with a KPI, a chart, a board, a list and a grid over
      // `deals` and a feed over `activities`
      await startServerWithSchema(dashboardApp)
      await executeQuery(SEED)
      await createAuthenticatedMember({ email: 'sam@pipeline.example' })
      const connections = recordConnections(page)

      // WHEN: the dashboard opens and every component has drawn its rows
      await page.goto('/dashboard')
      const dealCount = page.getByTestId('deal-count').locator('[data-role="kpi-value"]')
      await expect(dealCount).toHaveText('2')
      await expect(page.getByTestId('deal-list').getByRole('listitem')).toHaveCount(2)
      await expect(page.getByTestId('activity-feed').getByRole('listitem')).toHaveCount(1)
      await expect(page.locator('[data-island="table"]').getByText('Brasserie Caron')).toBeVisible()
      await expect(
        page.getByTestId('deals-by-stage').locator('rect[data-bar-key="Negotiation"]')
      ).toHaveCount(1)

      // AND: one deal is won elsewhere and a new one is created
      const caron = (await executeQuery("SELECT id FROM deals WHERE company = 'Brasserie Caron'"))
        .rows[0] as { id: number | string }
      const won = await page.request.patch(`/api/tables/deals/records/${String(caron.id)}`, {
        data: { stage: 'Won' },
      })
      expect(won.ok(), `update failed: ${won.status()}`).toBe(true)
      const created = await page.request.post('/api/tables/deals/records', {
        data: { company: 'Cabinet Petit', stage: 'Lead' },
      })
      expect(created.ok(), `create failed: ${created.status()}`).toBe(true)

      // THEN: every component over `deals` shows both changes
      await expect(dealCount).toHaveText('3', { timeout: 10_000 })
      await expect(page.getByTestId('deal-list').getByRole('listitem')).toHaveCount(3)
      await expect(
        page.locator('[data-component="kanban"] [data-column="Won"]').getByText('Brasserie Caron')
      ).toBeVisible()
      await expect(page.locator('[data-island="table"]').getByText('Cabinet Petit')).toBeVisible()
      await expect(
        page.getByTestId('deals-by-stage').locator('rect[data-bar-key="Won"]')
      ).toHaveCount(1)

      // AND: the page opened ONE connection for its two tables and six
      // components, and no feed of a table's own
      expect(connections.feeds).toEqual([])
      expect(connections.app).toBe(1)
    }
  )

  test(
    'APP-LIVE-REFRESH-SCOPE-002: sovrium validate refuses a system read’s pollIntervalMs on rows the server draws, and names the component that would re-read them',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: a container drawing one block per account, and a list drawing
      // its rows from `children` — both asking to re-read their endpoint
      // WHEN: each config is validated
      const container = await validate(serverDrawnApp('container', 5000))
      const list = await validate(serverDrawnApp('list', 5000))

      // AND (control): the same two configs without `pollIntervalMs`
      const containerControl = await validate(serverDrawnApp('container'))
      const listControl = await validate(serverDrawnApp('list'))

      // THEN: the controls are valid — the binding itself is not what is refused
      expect(containerControl.exitCode, containerControl.stderr).toBe(0)
      expect(listControl.exitCode, listControl.stderr).toBe(0)

      // AND: each interval is refused, naming the key and the way to have the
      // same rows re-read — a list drawn with listDisplay.itemTemplate
      for (const refused of [container, list]) {
        expect(refused.exitCode).not.toBe(0)
        expect(refused.stderr).toContain('dataSource.system.pollIntervalMs')
        expect(refused.stderr).toContain('itemTemplate')
        expect(refused.stderr).toContain('delete pollIntervalMs')
      }
    }
  )

  test(
    'APP-LIVE-REFRESH-SCOPE-003: a record created after the server drew the page and before the page followed its table is shown by every component over that table',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the sales dashboard over two deals, and a member signed in
      await startServerWithSchema(dashboardApp)
      await executeQuery(SEED)
      await createAuthenticatedMember({ email: 'sam@pipeline.example' })

      // AND: a colleague creates a third deal after the server has drawn the
      // dashboard and before it reaches the member's browser, so no
      // subscription of the page is open yet when the deal is created
      await page.route('**/dashboard', async (route) => {
        const drawn = await route.fetch()
        const created = await page.request.post('/api/tables/deals/records', {
          data: { company: 'Cabinet Petit', stage: 'Lead' },
        })
        expect(created.ok(), `create failed: ${created.status()}`).toBe(true)
        await route.fulfill({ response: drawn })
      })

      // WHEN: the member opens the dashboard
      await page.goto('/dashboard')

      // THEN (control): the components that read their rows once mounted show
      // the third deal
      await expect(page.getByTestId('deal-count').locator('[data-role="kpi-value"]')).toHaveText(
        '3',
        { timeout: 10_000 }
      )
      await expect(page.locator('[data-island="table"]').getByText('Cabinet Petit')).toBeVisible()
      await expect(
        page.locator('[data-component="kanban"] [data-column="Lead"]').getByText('Cabinet Petit')
      ).toBeVisible()

      // AND: the list, whose first page the server drew before the deal
      // existed, shows it too, without a reload or a further change
      const dealList = page.getByTestId('deal-list')
      await expect(dealList.getByRole('listitem')).toHaveCount(3, { timeout: 10_000 })
      await expect(dealList).toContainText('Cabinet Petit')
    }
  )

  test(
    'APP-LIVE-REFRESH-SCOPE-REGRESSION: a sales dashboard follows its pipeline on one connection, and a config asking a server-drawn block to re-read is refused',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      await test.step('APP-LIVE-REFRESH-SCOPE-001: one connection for the page, and one change reaches every component', async () => {
        await startServerWithSchema(dashboardApp)
        await executeQuery(SEED)
        await createAuthenticatedMember({ email: 'sam@pipeline.example' })
        const connections = recordConnections(page)
        await page.goto('/dashboard')
        const dealCount = page.getByTestId('deal-count').locator('[data-role="kpi-value"]')
        await expect(dealCount).toHaveText('2')
        await expect(page.getByTestId('deal-list').getByRole('listitem')).toHaveCount(2)
        await expect(page.getByTestId('activity-feed').getByRole('listitem')).toHaveCount(1)
        await expect(
          page.locator('[data-island="table"]').getByText('Brasserie Caron')
        ).toBeVisible()
        const caron = (await executeQuery("SELECT id FROM deals WHERE company = 'Brasserie Caron'"))
          .rows[0] as { id: number | string }
        const won = await page.request.patch(`/api/tables/deals/records/${String(caron.id)}`, {
          data: { stage: 'Won' },
        })
        expect(won.ok()).toBe(true)
        const created = await page.request.post('/api/tables/deals/records', {
          data: { company: 'Cabinet Petit', stage: 'Lead' },
        })
        expect(created.ok()).toBe(true)
        await expect(dealCount).toHaveText('3', { timeout: 10_000 })
        await expect(page.getByTestId('deal-list').getByRole('listitem')).toHaveCount(3)
        await expect(
          page.locator('[data-component="kanban"] [data-column="Won"]').getByText('Brasserie Caron')
        ).toBeVisible()
        await expect(page.locator('[data-island="table"]').getByText('Cabinet Petit')).toBeVisible()
        await expect(
          page.getByTestId('deals-by-stage').locator('rect[data-bar-key="Won"]')
        ).toHaveCount(1)
        expect(connections.feeds).toEqual([])
        expect(connections.app).toBe(1)
      })

      await test.step('APP-LIVE-REFRESH-SCOPE-003: a deal created while the page is on its way reaches every component, the list included', async () => {
        await page.route(
          '**/dashboard',
          async (route) => {
            const drawn = await route.fetch()
            const created = await page.request.post('/api/tables/deals/records', {
              data: { company: 'Maison Roux', stage: 'Lead' },
            })
            expect(created.ok()).toBe(true)
            await route.fulfill({ response: drawn })
          },
          { times: 1 }
        )
        await page.goto('/dashboard')
        await expect(page.getByTestId('deal-count').locator('[data-role="kpi-value"]')).toHaveText(
          '4',
          { timeout: 10_000 }
        )
        await expect(page.locator('[data-island="table"]').getByText('Maison Roux')).toBeVisible()
        await expect(
          page.locator('[data-component="kanban"] [data-column="Lead"]').getByText('Maison Roux')
        ).toBeVisible()
        const dealList = page.getByTestId('deal-list')
        await expect(dealList.getByRole('listitem')).toHaveCount(4, { timeout: 10_000 })
        await expect(dealList).toContainText('Maison Roux')
      })

      await test.step('APP-LIVE-REFRESH-SCOPE-002: validate refuses a system read’s pollIntervalMs on server-drawn rows', async () => {
        const container = await validate(serverDrawnApp('container', 5000))
        const list = await validate(serverDrawnApp('list', 5000))
        expect((await validate(serverDrawnApp('container'))).exitCode).toBe(0)
        expect((await validate(serverDrawnApp('list'))).exitCode).toBe(0)
        for (const refused of [container, list]) {
          expect(refused.exitCode).not.toBe(0)
          expect(refused.stderr).toContain('dataSource.system.pollIntervalMs')
          expect(refused.stderr).toContain('itemTemplate')
        }
      })
    }
  )
})
