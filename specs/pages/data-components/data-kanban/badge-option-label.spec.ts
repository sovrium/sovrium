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
 * E2E specs for a card badge reading the option label
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-kanban/badge-option-label.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-KANBAN-BADGE-OPTION-LABEL
 *
 * A support board grouped by status, whose cards carry the ticket priority as a `format: badge`
 * footer. The priority options store a code (`p2_non_blocking`) and declare a `label` for people
 * ("2 - Problème non bloquant"). The card badge reads the label, as the column headers do. The grid
 * cell for the same value prints the label in the option colour, and is the control.
 */

/** A support-board card, found by its subject. */
const ticketCard = (page: Page, subject: string) =>
  page.getByTestId('pipeline').locator('[data-card]').filter({ hasText: subject })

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

const supportBoardApp = {
  name: 'support-board',
  tables: [
    {
      id: 1,
      name: 'tickets',
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      fields: [
        { id: 1, name: 'subject', type: 'single-line-text' },
        {
          id: 2,
          name: 'status',
          type: 'single-select',
          options: [
            { value: 'open', label: 'Ouvert' },
            { value: 'closed', label: 'Fermé' },
          ],
        },
        {
          id: 3,
          name: 'priority',
          type: 'single-select',
          options: [
            { value: 'p1_blocking', label: '1 - Problème bloquant', color: '#DC2626' },
            { value: 'p2_non_blocking', label: '2 - Problème non bloquant', color: '#D97706' },
          ],
        },
      ],
    },
  ],
  pages: [
    {
      id: '1',
      name: 'board',
      path: '/support',
      meta: { lang: 'fr-FR', title: 'Support', description: 'Tickets par statut' },
      components: [
        {
          type: 'kanban',
          props: { 'data-testid': 'pipeline' },
          dataSource: { table: 'tickets' },
          kanbanGroupBy: { field: 'status' },
          card: {
            children: [{ type: 'text', element: 'h3', content: '$record.subject' }],
            footer: [{ field: 'priority', format: 'badge' }],
          },
        },
      ],
    },
    {
      id: '2',
      name: 'register',
      path: '/support/tickets',
      meta: { lang: 'fr-FR', title: 'Tickets', description: 'Tous les tickets' },
      components: [
        {
          type: 'table',
          props: { 'data-testid': 'tickets-grid' },
          dataSource: { table: 'tickets' },
          columns: [
            { field: 'subject', label: 'Sujet' },
            { field: 'priority', label: 'Priorité' },
          ],
        },
      ],
    },
  ],
} as const

const SUPPORT_TICKETS =
  "INSERT INTO tickets (id, subject, status, priority) VALUES (100, 'Export PDF tronqué', 'open', 'p2_non_blocking'), (101, 'Connexion impossible', 'open', 'p1_blocking')"

test.describe('US-PAGES-DATA-COMPONENTS-DATA-KANBAN-BADGE-OPTION-LABEL: A card badge reads the option label', () => {
  test(
    'APP-PAGES-KANBAN-056: a badge footer on a single-select reads the option label in the option colour, as the grid cell does, never the stored value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: two open tickets, one non-blocking and one blocking, whose
      // priority options store a code and declare a label and a colour
      await startServerWithSchema(supportBoardApp)
      await executeQuery(SUPPORT_TICKETS)

      // AND (control): the grid cell prints the label, painted with a fill
      await page.goto('/support/tickets')
      const gridChip = page
        .getByTestId('tickets-grid')
        .locator('td[data-field="priority"] span')
        .filter({ hasText: '2 - Problème non bloquant' })
      await expect(gridChip).toBeVisible()
      const gridPaint = await chipPaint(gridChip)
      expect(gridPaint.background).not.toBe('rgba(0, 0, 0, 0)')

      // WHEN: the reader opens the board
      await page.goto('/support')
      const badge = ticketCard(page, 'Export PDF tronqué').locator('[data-footer-format="badge"]')

      // THEN: the badge reads the option's label, not its stored code
      await expect(badge).toHaveText('2 - Problème non bloquant')
      await expect(ticketCard(page, 'Connexion impossible')).toContainText('1 - Problème bloquant')
      await expect(page.getByTestId('pipeline')).not.toContainText('p2_non_blocking')
      await expect(page.getByTestId('pipeline')).not.toContainText('p1_blocking')

      // AND: it wears the same fill, ink and edge as the grid cell for that value
      expect(await chipPaint(badge)).toEqual(gridPaint)
    }
  )

  test(
    'APP-PAGES-KANBAN-BADGE-LABEL-REGRESSION: a support lead reads her tickets priorities in words on the board',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      await startServerWithSchema(supportBoardApp)
      await executeQuery(SUPPORT_TICKETS)

      await test.step('APP-PAGES-KANBAN-056: a badge footer reads the option label in the option colour, never the stored value', async () => {
        await page.goto('/support')
        await expect(
          ticketCard(page, 'Export PDF tronqué').locator('[data-footer-format="badge"]')
        ).toHaveText('2 - Problème non bloquant')
        await expect(page.getByTestId('pipeline')).not.toContainText('p1_blocking')
      })
    }
  )
})
