/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { ExecuteQueryFn } from '@/specs/fixtures'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for a board under its table's business rules: the board reads each
 * record's `_locks` block and refuses, before the drag, the moves the rules
 * would refuse after it.
 *
 * Source: docs/user-stories/as-developer/pages/data-components/data-kanban/locked-cards.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-KANBAN-LOCKED-CARDS
 * Schema: src/domain/models/app/tables/rules.ts (TableRulesSchema)
 * Read hint: src/domain/models/api/tables/record-blocks.ts (recordLocksSchema)
 *
 * The board is a billing clerk's invoice pipeline, one lane per status. A paid
 * invoice keeps its status (a lock), and a status only moves draft → validated
 * → paid, or from validated back to draft (a transition).
 *
 * UI contract the board owes:
 *   - a card whose lane field is locked carries no `draggable="true"` and
 *     carries `aria-disabled="true"`; an attempted drag sends no write
 *   - a card dropped on a lane its transition does not allow goes back to its
 *     lane, and the board shows the rule's message (a toast)
 *   - a drop the server refuses leaves the card in the lane the record holds
 *     in the database, which may no longer be the lane the board last drew
 */

const PAID_MESSAGE = 'A paid invoice can no longer change status.'
const FLOW_MESSAGE = 'An invoice moves from draft to validated, then to paid.'

/** Invoices with pinned ids, so each SELECT reads back a known record. */
const INVOICE_ROWS = [
  "INSERT INTO invoices (id, number, status) VALUES (200, 'INV-2026-041', 'draft')",
  "INSERT INTO invoices (id, number, status) VALUES (201, 'INV-2026-042', 'draft')",
  "INSERT INTO invoices (id, number, status) VALUES (202, 'INV-2026-038', 'paid')",
]

const billingApp = {
  name: 'kanban-locked-cards-app',
  tables: [
    {
      id: 1,
      name: 'invoices',
      fields: [
        { id: 1, name: 'number', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'status',
          type: 'single-select' as const,
          options: ['draft', 'validated', 'paid'],
        },
      ],
      rules: [
        {
          name: 'paid-invoice-frozen',
          kind: 'lock' as const,
          when: { field: 'status', operator: 'eq' as const, value: 'paid' },
          fields: ['status'],
          message: PAID_MESSAGE,
        },
        {
          name: 'invoice-status-flow',
          kind: 'transition' as const,
          field: 'status',
          allow: [
            { from: 'draft', to: ['validated'] },
            { from: 'validated', to: ['paid', 'draft'] },
          ],
          message: FLOW_MESSAGE,
        },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: '1',
      name: 'billing',
      path: '/billing',
      meta: { lang: 'en-US', title: 'Billing', description: 'Invoices by status' },
      components: [
        {
          type: 'kanban' as const,
          props: { 'data-testid': 'billing' },
          dataSource: { table: 'invoices' },
          kanbanGroupBy: { field: 'status' },
          card: { children: [{ type: 'text' as const, element: 'h3', content: '$record.number' }] },
          drag: {
            enabled: true,
          },
        },
      ],
    },
  ],
} as const

/** The card of invoice `number`, in lane `lane`. */
const cardIn = (page: Page, lane: string, number: string): Locator =>
  page
    .getByTestId('billing')
    .locator(`[data-column="${lane}"] [data-card]`)
    .filter({ hasText: number })

/** The status an invoice holds in the database. */
const storedStatus = async (executeQuery: ExecuteQueryFn, id: number): Promise<unknown> =>
  (await executeQuery(`SELECT status FROM invoices WHERE id = ${String(id)}`)).rows[0]?.status

/** Count every board write: a PATCH of one `invoices` record. */
const countMovePatches = (page: Page): (() => number) => {
  const seen = { count: 0 }
  page.on('request', (request) => {
    if (request.method() === 'PATCH' && /\/api\/tables\/invoices\/records\//.test(request.url()))
      seen.count += 1
  })
  return () => seen.count
}

/**
 * Press the card, move the pointer onto the lane in steps (the first crosses
 * dnd-kit's activation distance), and release. Same gesture as the board's own
 * drag specs; no wait on the board's placeholder, because a refused card opens
 * none.
 */
const dragOnto = async (page: Page, card: Locator, lane: Locator): Promise<void> => {
  const from = await card.boundingBox()
  const to = await lane.boundingBox()
  if (from === null || to === null) throw new Error('board not laid out yet')
  const startX = from.x + from.width / 2
  const startY = from.y + from.height / 2
  await page.mouse.move(startX, startY)
  await page.mouse.down()
  await page.mouse.move(startX + 12, startY + 12, { steps: 4 })
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 20 })
  await page.mouse.up()
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-KANBAN-LOCKED-CARDS: drag only the cards a rule lets move', () => {
  test(
    'APP-KANBAN-LOCKS-001: a board does not let a card be dragged when a lock rule keeps its lane field from changing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a draft invoice and a paid one on the billing board
      await startServerWithSchema(billingApp)
      await executeQuery(INVOICE_ROWS)
      const patches = countMovePatches(page)
      await page.goto('/billing')

      // GIVEN (control): the draft card is draggable, so the board's drag is on
      await expect(cardIn(page, 'draft', 'INV-2026-041')).toHaveAttribute('draggable', 'true', {
        timeout: 30_000,
      })

      // THEN: the paid card, whose status the lock keeps, is not draggable
      const paid = cardIn(page, 'paid', 'INV-2026-038')
      await expect(paid).toBeVisible()
      await expect(paid).not.toHaveAttribute('draggable', 'true')
      await expect(paid).toHaveAttribute('aria-disabled', 'true')

      // WHEN: the clerk tries to drag it back to draft anyway
      await dragOnto(page, paid, page.locator('[data-column="draft"]'))

      // THEN: it stays in its lane, nothing was sent, and the invoice is still paid
      await page.waitForTimeout(2000)
      await expect(cardIn(page, 'paid', 'INV-2026-038')).toBeVisible()
      expect(patches()).toBe(0)
      expect(await storedStatus(executeQuery, 202)).toBe('paid')
    }
  )

  test(
    'APP-KANBAN-LOCKS-002: a card dropped on a lane its transition rule does not allow goes back to its lane, with the rule message',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a draft invoice, which may move to validated but not straight to paid
      await startServerWithSchema(billingApp)
      await executeQuery(INVOICE_ROWS)
      await page.goto('/billing')
      const draft = cardIn(page, 'draft', 'INV-2026-042')
      await expect(draft).toHaveAttribute('draggable', 'true', { timeout: 30_000 })

      // WHEN: the clerk drops it on the paid lane
      const message = page.getByText(FLOW_MESSAGE)
      await expect(async () => {
        if (
          (await message.count()) === 0 &&
          (await cardIn(page, 'draft', 'INV-2026-042').count()) > 0
        )
          await dragOnto(
            page,
            cardIn(page, 'draft', 'INV-2026-042'),
            page.locator('[data-column="paid"]')
          )
        await expect(message).toBeVisible({ timeout: 5000 })
      }).toPass({ timeout: 45_000 })

      // THEN: the card is back in its draft lane, and not in the paid one
      await expect(cardIn(page, 'draft', 'INV-2026-042')).toBeVisible()
      await expect(cardIn(page, 'paid', 'INV-2026-042')).toHaveCount(0)

      // AND: the invoice is still a draft
      expect(await storedStatus(executeQuery, 201)).toBe('draft')
    }
  )

  test(
    'APP-KANBAN-LOCKS-003: after the server refuses a drop, the card shows the lane its record holds in the database, not the lane the board last drew',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the board shows INV-2026-041 as a draft, free to move to validated
      await startServerWithSchema(billingApp)
      await executeQuery(INVOICE_ROWS)
      await page.goto('/billing')
      await expect(cardIn(page, 'draft', 'INV-2026-041')).toHaveAttribute('draggable', 'true', {
        timeout: 30_000,
      })

      // AND: a colleague records the payment behind the clerk's board, so the
      // invoice is paid in the database, and its status locked, while her
      // board still draws it as a draft
      await executeQuery("UPDATE invoices SET status = 'paid' WHERE id = 200")

      // WHEN: the clerk drops the stale draft card on the validated lane (the
      // lock and the flow both refuse a paid invoice's move; either message says why)
      const message = page.getByText(PAID_MESSAGE).or(page.getByText(FLOW_MESSAGE))
      await expect(async () => {
        if (
          (await message.count()) === 0 &&
          (await cardIn(page, 'draft', 'INV-2026-041').count()) > 0
        )
          await dragOnto(
            page,
            cardIn(page, 'draft', 'INV-2026-041'),
            page.locator('[data-column="validated"]')
          )
        await expect(message.first()).toBeVisible({ timeout: 5000 })
      }).toPass({ timeout: 45_000 })

      // THEN (control): the server refused it, so the invoice is still paid
      expect(await storedStatus(executeQuery, 200)).toBe('paid')

      // AND: the card shows the paid lane the record holds — neither the
      // validated lane it was dropped on nor the draft lane it came from
      await expect(cardIn(page, 'paid', 'INV-2026-041')).toBeVisible()
      await expect(cardIn(page, 'draft', 'INV-2026-041')).toHaveCount(0)
      await expect(cardIn(page, 'validated', 'INV-2026-041')).toHaveCount(0)

      // AND: drawn from the record as it now is, the paid card can no longer be dragged
      await expect(cardIn(page, 'paid', 'INV-2026-041')).toHaveAttribute('aria-disabled', 'true')
    }
  )

  test(
    'APP-KANBAN-LOCKS-REGRESSION: a billing clerk moves a draft invoice to validated and cannot drag a paid one',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      await startServerWithSchema(billingApp)
      await executeQuery(INVOICE_ROWS)
      const patches = countMovePatches(page)
      await page.goto('/billing')
      await expect(cardIn(page, 'draft', 'INV-2026-041')).toHaveAttribute('draggable', 'true', {
        timeout: 30_000,
      })

      await test.step('a draft invoice moves to validated, the move the rule allows', async () => {
        await expect(async () => {
          if ((await cardIn(page, 'draft', 'INV-2026-041').count()) > 0)
            await dragOnto(
              page,
              cardIn(page, 'draft', 'INV-2026-041'),
              page.locator('[data-column="validated"]')
            )
          await expect
            .poll(() => storedStatus(executeQuery, 200), { timeout: 5000 })
            .toBe('validated')
        }).toPass({ timeout: 45_000 })
        await expect(cardIn(page, 'validated', 'INV-2026-041')).toBeVisible()
      })

      await test.step('APP-KANBAN-LOCKS-001: the paid invoice cannot be dragged', async () => {
        const sent = patches()
        const paid = cardIn(page, 'paid', 'INV-2026-038')
        await expect(paid).not.toHaveAttribute('draggable', 'true')
        await expect(paid).toHaveAttribute('aria-disabled', 'true')
        await dragOnto(page, paid, page.locator('[data-column="draft"]'))
        await page.waitForTimeout(2000)
        expect(patches()).toBe(sent)
        expect(await storedStatus(executeQuery, 202)).toBe('paid')
      })

      await test.step('APP-KANBAN-LOCKS-002: a draft dropped on paid goes back, with the rule message', async () => {
        const message = page.getByText(FLOW_MESSAGE)
        await expect(async () => {
          if (
            (await message.count()) === 0 &&
            (await cardIn(page, 'draft', 'INV-2026-042').count()) > 0
          )
            await dragOnto(
              page,
              cardIn(page, 'draft', 'INV-2026-042'),
              page.locator('[data-column="paid"]')
            )
          await expect(message).toBeVisible({ timeout: 5000 })
        }).toPass({ timeout: 45_000 })
        await expect(cardIn(page, 'draft', 'INV-2026-042')).toBeVisible()
        expect(await storedStatus(executeQuery, 201)).toBe('draft')
      })

      await test.step('APP-KANBAN-LOCKS-003: a refused drop shows the lane the record holds in the database', async () => {
        await page.goto('/billing')
        await expect(cardIn(page, 'draft', 'INV-2026-042')).toHaveAttribute('draggable', 'true', {
          timeout: 30_000,
        })
        await executeQuery("UPDATE invoices SET status = 'paid' WHERE id = 201")
        const message = page.getByText(PAID_MESSAGE).or(page.getByText(FLOW_MESSAGE))
        await expect(async () => {
          if (
            (await message.count()) === 0 &&
            (await cardIn(page, 'draft', 'INV-2026-042').count()) > 0
          )
            await dragOnto(
              page,
              cardIn(page, 'draft', 'INV-2026-042'),
              page.locator('[data-column="validated"]')
            )
          await expect(message.first()).toBeVisible({ timeout: 5000 })
        }).toPass({ timeout: 45_000 })
        expect(await storedStatus(executeQuery, 201)).toBe('paid')
        await expect(cardIn(page, 'paid', 'INV-2026-042')).toBeVisible()
        await expect(cardIn(page, 'draft', 'INV-2026-042')).toHaveCount(0)
        await expect(cardIn(page, 'validated', 'INV-2026-042')).toHaveCount(0)
        await expect(cardIn(page, 'paid', 'INV-2026-042')).toHaveAttribute('aria-disabled', 'true')
      })
    }
  )
})
