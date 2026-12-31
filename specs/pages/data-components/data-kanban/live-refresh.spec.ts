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
 * E2E specs for a kanban board's live refresh: a `kanban` bound to a table
 * follows it for a signed-in reader, over the page's one connection, with no key.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-kanban/live-refresh.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-KANBAN-LIVE-REFRESH
 *
 * No key asks for this, and a table is never polled on a timer.
 *
 * "Without a reload" is checked, not assumed: a marker is set on `window`
 * before the change, and a reload would erase it.
 */

const KANBAN = '[data-component="kanban"]'

const pipelineApp = () =>
  ({
    name: 'kanban-live-refresh',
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
    ],
    pages: [
      {
        name: 'pipeline',
        path: '/pipeline',
        meta: { lang: 'en-US', title: 'Pipeline', description: 'Deals by stage' },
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
  }) as const

const SEED = [
  `INSERT INTO deals (company, stage) VALUES
    ('Atelier Morel', 'Lead'),
    ('Brasserie Caron', 'Negotiation'),
    ('Cabinet Petit', 'Lead')`,
]

const column = (page: Page, stage: string) => page.locator(`${KANBAN} [data-column="${stage}"]`)

/** Opens the board, waits for Brasserie Caron in Negotiation, and marks the document. */
const openBoard = async (page: Page) => {
  await page.goto('/pipeline')
  await expect(column(page, 'Negotiation').getByText('Brasserie Caron')).toBeVisible()
  await page.evaluate(() => {
    ;(window as unknown as { __sameDocument?: boolean }).__sameDocument = true
  })
}

const isSameDocument = (page: Page) =>
  page.evaluate(() => (window as unknown as { __sameDocument?: boolean }).__sameDocument === true)

test.describe('US-PAGES-DATA-COMPONENTS-DATA-KANBAN-LIVE-REFRESH: Live refresh', () => {
  test(
    'APP-KANBAN-LIVE-REFRESH-001: a board follows its table for a signed-in reader and moves a card another user moved, without a reload',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a pipeline board, Brasserie Caron in Negotiation
      await startServerWithSchema(pipelineApp())
      await executeQuery(SEED)
      await createAuthenticatedMember({ email: 'sam@pipeline.example' })

      // AND: the page's connection, which carries the changes to `deals` is awaited before writing
      await openBoard(page)
      await expect(page.locator('html[data-page-connection="connected"]')).toHaveCount(1)

      // WHEN: the deal is closed elsewhere — moved to Won through the records API
      const caron = (await executeQuery("SELECT id FROM deals WHERE company = 'Brasserie Caron'"))
        .rows[0] as { id: number | string }
      const moved = await page.request.patch(`/api/tables/deals/records/${String(caron.id)}`, {
        data: { stage: 'Won' },
      })
      expect(moved.ok(), `move failed: ${moved.status()}`).toBe(true)

      // THEN: the card leaves Negotiation and appears under Won, in the same document
      await expect(column(page, 'Won').getByText('Brasserie Caron')).toBeVisible({
        timeout: 10_000,
      })
      await expect(column(page, 'Negotiation').getByText('Brasserie Caron')).toHaveCount(0)
      expect(await isSameDocument(page), 'the page was reloaded').toBe(true)
    }
  )

  test(
    'APP-KANBAN-LIVE-REFRESH-REGRESSION: a pipeline board follows cards moved by others live',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      await test.step('APP-KANBAN-LIVE-REFRESH-001: a board moves a card another user moved', async () => {
        await startServerWithSchema(pipelineApp())
        await executeQuery(SEED)
        await createAuthenticatedMember({ email: 'sam@pipeline.example' })
        await openBoard(page)
        await expect(page.locator('html[data-page-connection="connected"]')).toHaveCount(1)
        const caron = (await executeQuery("SELECT id FROM deals WHERE company = 'Brasserie Caron'"))
          .rows[0] as { id: number | string }
        const moved = await page.request.patch(`/api/tables/deals/records/${String(caron.id)}`, {
          data: { stage: 'Won' },
        })
        expect(moved.ok()).toBe(true)
        await expect(column(page, 'Won').getByText('Brasserie Caron')).toBeVisible({
          timeout: 10_000,
        })
        expect(await isSameDocument(page)).toBe(true)
      })
    }
  )
})
