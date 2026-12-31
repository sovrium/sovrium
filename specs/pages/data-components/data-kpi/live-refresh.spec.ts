/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for a KPI's live refresh: a `kpi` bound to a table follows it for a
 * signed-in reader, over the page's one connection, with no key.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-kpi.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-KPI-LIVE-REFRESH
 *
 * No key asks for this, and a table is never polled on a timer.
 *
 * "Without a reload" is checked, not assumed: a marker is set on `window`
 * before the change, and a reload would erase it.
 */

const supportApp = () =>
  ({
    name: 'kpi-live-refresh',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    tables: [
      {
        name: 'tickets',
        permissions: {
          read: 'authenticated' as const,
          create: 'authenticated' as const,
          update: 'authenticated' as const,
        },
        fields: [
          { name: 'subject', type: 'single-line-text' as const },
          { name: 'status', type: 'single-line-text' as const },
        ],
      },
    ],
    pages: [
      {
        name: 'support',
        path: '/support',
        meta: { lang: 'en-US', title: 'Support', description: 'Open tickets' },
        components: [
          {
            type: 'kpi' as const,
            label: 'Open tickets',
            props: { 'data-testid': 'open-tickets' },
            dataSource: {
              table: 'tickets',
              filter: [{ field: 'status', operator: 'eq' as const, value: 'open' }],
            },
            kpiAggregate: { function: 'count' as const },
          },
        ],
      },
    ],
  }) as const

const SEED = [
  `INSERT INTO tickets (subject, status) VALUES
    ('Payroll export drops new hires', 'open'),
    ('Invoice PDF has the wrong VAT number', 'open'),
    ('Password reset email never arrives', 'open'),
    ('Dark mode toggle resets on login', 'closed')`,
]

/** Opens the support page, waits for the figure 3, and marks the document. */
const openSupport = async (page: Page) => {
  await page.goto('/support')
  const figure = page.getByTestId('open-tickets').locator('[data-role="kpi-value"]')
  await expect(figure).toHaveText('3')
  await page.evaluate(() => {
    ;(window as unknown as { __sameDocument?: boolean }).__sameDocument = true
  })
  return figure
}

const isSameDocument = (page: Page) =>
  page.evaluate(() => (window as unknown as { __sameDocument?: boolean }).__sameDocument === true)

test.describe('US-PAGES-DATA-COMPONENTS-DATA-KPI-LIVE-REFRESH: Live refresh', () => {
  test(
    'APP-KPI-LIVE-REFRESH-001: a KPI follows its table for a signed-in reader and updates its figure when a ticket is opened or closed elsewhere, without a reload',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: an "Open tickets" KPI, counting 3
      await startServerWithSchema(supportApp())
      await executeQuery(SEED)
      await createAuthenticatedMember({ email: 'yann@support.example' })

      // AND: the page's connection, which carries the changes to `tickets` is awaited before writing
      const figure = await openSupport(page)
      await expect(page.locator('html[data-page-connection="connected"]')).toHaveCount(1)

      // WHEN: a ticket is opened through the records API
      const opened = await page.request.post('/api/tables/tickets/records', {
        data: { subject: 'CSV import skips the last line', status: 'open' },
      })
      expect(opened.ok(), `create failed: ${opened.status()}`).toBe(true)

      // THEN: the figure counts it
      await expect(figure).toHaveText('4', { timeout: 10_000 })

      // WHEN: a ticket is closed — a change that takes a record OUT of the
      // card's filter, which a refresh driven by inserts alone would miss
      const payroll = (
        await executeQuery(
          "SELECT id FROM tickets WHERE subject = 'Payroll export drops new hires'"
        )
      ).rows[0] as { id: number | string }
      const closed = await page.request.patch(`/api/tables/tickets/records/${String(payroll.id)}`, {
        data: { status: 'closed' },
      })
      expect(closed.ok(), `update failed: ${closed.status()}`).toBe(true)

      // THEN: the figure drops back, in the same document
      await expect(figure).toHaveText('3', { timeout: 10_000 })
      expect(await isSameDocument(page), 'the page was reloaded').toBe(true)
    }
  )

  test(
    'APP-KPI-LIVE-REFRESH-REGRESSION: a support desk watches its open-ticket count follow the queue live',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      await test.step('APP-KPI-LIVE-REFRESH-001: a KPI follows tickets opened and closed elsewhere', async () => {
        await startServerWithSchema(supportApp())
        await executeQuery(SEED)
        await createAuthenticatedMember({ email: 'yann@support.example' })
        const figure = await openSupport(page)
        await expect(page.locator('html[data-page-connection="connected"]')).toHaveCount(1)
        const opened = await page.request.post('/api/tables/tickets/records', {
          data: { subject: 'CSV import skips the last line', status: 'open' },
        })
        expect(opened.ok()).toBe(true)
        await expect(figure).toHaveText('4', { timeout: 10_000 })
        const payroll = (
          await executeQuery(
            "SELECT id FROM tickets WHERE subject = 'Payroll export drops new hires'"
          )
        ).rows[0] as { id: number | string }
        const closed = await page.request.patch(
          `/api/tables/tickets/records/${String(payroll.id)}`,
          { data: { status: 'closed' } }
        )
        expect(closed.ok()).toBe(true)
        await expect(figure).toHaveText('3', { timeout: 10_000 })
        expect(await isSameDocument(page)).toBe(true)
      })
    }
  )
})
