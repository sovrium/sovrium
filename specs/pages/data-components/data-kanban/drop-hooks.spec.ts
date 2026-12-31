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
 * E2E Tests for a board's drop hooks — `drag.onDrop`, an action run once a card
 * dropped into one column has been saved.
 *
 * Source: docs/user-stories/as-developer/pages/data-components/data-kanban/drop-hooks.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-KANBAN-DROP-HOOKS
 * Schema: src/domain/models/app/pages/components/component-types/data/kanban/schema.ts
 *   → KanbanDropHookSchema, KanbanDragSchema.onDrop
 *
 * The board is a sales pipeline. Moving a deal to "Won" asks for the amount: a
 * hook opens the `deal-won` drawer, whose form edits the moved deal. Moving one
 * to "Lost" asks for the reason: a hook fills the loss-note form on the page
 * with the deal's title. A move to any other column only saves.
 */

/** Deals with pinned ids, so each SELECT reads back a known record. */
const DEAL_ROWS = [
  "INSERT INTO deals (id, title, stage) VALUES (100, 'Atelier Moreau renewal', 'Proposal')",
  "INSERT INTO deals (id, title, stage) VALUES (101, 'Brasserie Lune pilot', 'Proposal')",
]

/** A pipeline whose deals stage is the board column, with its two hooks. */
const pipelineApp = {
  name: 'kanban-drop-hooks-app',
  tables: [
    {
      id: 1,
      name: 'deals',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'stage',
          type: 'single-select' as const,
          options: ['Proposal', 'Negotiation', 'Won', 'Lost'],
        },
        { id: 3, name: 'amount', type: 'decimal' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
    {
      id: 2,
      name: 'loss_notes',
      fields: [
        { id: 1, name: 'deal', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'reason', type: 'long-text' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'loss-note',
      title: 'Why was it lost?',
      submitTo: { table: 'loss_notes' },
      display: { submitLabel: 'Save note' },
      fields: [
        { kind: 'table-field' as const, column: 'deal', label: 'Deal' },
        { kind: 'table-field' as const, column: 'reason', label: 'Reason' },
      ],
      onSuccess: { type: 'toast' as const, message: 'Note saved' },
    },
  ],
  pages: [
    {
      id: '1',
      name: 'pipeline',
      path: '/pipeline',
      meta: { lang: 'en-US', title: 'Pipeline', description: 'Deals by stage' },
      components: [
        {
          type: 'kanban' as const,
          props: { 'data-testid': 'pipeline' },
          dataSource: { table: 'deals' },
          kanbanGroupBy: { field: 'stage' },
          card: { children: [{ type: 'text' as const, element: 'h3', content: '$record.title' }] },
          drag: {
            enabled: true,
            onDrop: [
              {
                when: { value: 'Won' },
                action: { action: 'openSheet' as const, component: 'deal-won' },
              },
              {
                when: { value: 'Lost' },
                action: {
                  type: 'fill' as const,
                  target: 'loss-note',
                  field: 'deal',
                  value: '$record.title',
                },
              },
            ],
          },
        },
        {
          type: 'sheet' as const,
          id: 'deal-won',
          props: { title: 'Deal won', width: 480, position: 'right' as const },
          children: [
            { type: 'form' as const, dataSource: { table: 'deals', mode: 'single', param: 'id' } },
          ],
        },
        { type: 'form' as const, props: { id: 'loss-note' }, formRef: 'loss-note' },
      ],
    },
  ],
} as const

/** A deal card, found by its title. */
const dealCard = (page: Page, title: string) =>
  page.getByTestId('pipeline').locator('[data-card]').filter({ hasText: title })

/** A board move's write: the PATCH of one `deals` record. */
const isMovePatch = (url: string, method: string): boolean =>
  method === 'PATCH' && /\/api\/tables\/deals\/records\//.test(url)

/**
 * Drag the deal titled `title` from column `from` to column `to`, and resolve
 * once the board's PATCH for that move has answered (whatever its status).
 * Same gesture as the board's own drag specs: wait for a draggable card, move
 * the pointer in steps, repeat only while no PATCH has been seen.
 */
const dragDealToColumn = async (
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

test.describe('US-PAGES-DATA-COMPONENTS-DATA-KANBAN-DROP-HOOKS: a drop asks for what the column needs', () => {
  test(
    'APP-PAGES-KANBAN-047: a card dropped into a column whose hook is openSheet is saved, then opens that drawer on the moved record',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a pipeline whose "Won" column opens the deal-won drawer after a drop
      await startServerWithSchema(pipelineApp)
      await executeQuery(DEAL_ROWS)
      await page.goto('/pipeline')
      await expect(dealCard(page, 'Atelier Moreau renewal')).toBeVisible()

      // AND: the drawer is closed before anything is dropped
      await expect(page.getByRole('dialog')).toHaveCount(0)

      // WHEN: the seller drags "Atelier Moreau renewal" to "Won"
      await dragDealToColumn(page, 'Atelier Moreau renewal', 'Proposal', 'Won')

      // THEN: the move is saved
      const saved = await executeQuery('SELECT stage FROM deals WHERE id = 100')
      expect(saved.rows[0].stage).toBe('Won')

      // AND: the deal-won drawer opens on that deal, its form bound to the moved
      // record and ready for the amount
      const drawer = page.getByRole('dialog')
      await expect(drawer).toBeVisible()
      const form = drawer.getByRole('form', { name: 'Edit deals' })
      await expect(form.getByLabel('Title')).toHaveValue('Atelier Moreau renewal')
      await expect(form.getByLabel('Amount')).toBeEditable()
    }
  )

  test(
    'APP-PAGES-KANBAN-048: a card dropped into a column whose hook is fill writes a value of the moved record into the targeted form',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a pipeline whose "Lost" column fills the loss note with the deal's title
      await startServerWithSchema(pipelineApp)
      await executeQuery(DEAL_ROWS)
      await page.goto('/pipeline')
      await expect(page.getByRole('textbox', { name: 'Deal' })).toHaveValue('')

      // WHEN: the seller drags "Brasserie Lune pilot" to "Lost"
      await dragDealToColumn(page, 'Brasserie Lune pilot', 'Proposal', 'Lost')

      // THEN: the move is saved, and the loss note names the deal that was lost
      const saved = await executeQuery('SELECT stage FROM deals WHERE id = 101')
      expect(saved.rows[0].stage).toBe('Lost')
      await expect(page.getByRole('textbox', { name: 'Deal' })).toHaveValue('Brasserie Lune pilot')

      // AND: no drawer opened — the Lost hook only fills
      await expect(page.getByRole('dialog')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-KANBAN-049: a card dropped into a column no hook names is saved and runs nothing else',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the same pipeline, whose hooks name "Won" and "Lost" only
      await startServerWithSchema(pipelineApp)
      await executeQuery(DEAL_ROWS)
      await page.goto('/pipeline')

      // WHEN: the seller drags "Atelier Moreau renewal" to "Negotiation"
      await dragDealToColumn(page, 'Atelier Moreau renewal', 'Proposal', 'Negotiation')

      // THEN (control): the move is saved — the drop handler ran
      const saved = await executeQuery('SELECT stage FROM deals WHERE id = 100')
      expect(saved.rows[0].stage).toBe('Negotiation')

      // AND: no drawer opened and the loss note was not filled
      await page.waitForTimeout(500)
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(page.getByRole('textbox', { name: 'Deal' })).toHaveValue('')

      // AND (positive control): a drop into "Won" on the same board does open the drawer,
      // so the absence above is the hook choosing its column, not a dead hook
      await dragDealToColumn(page, 'Brasserie Lune pilot', 'Proposal', 'Won')
      await expect(page.getByRole('dialog')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-KANBAN-050: a move that fails to save runs no hook',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the pipeline, with the server refusing every deal update
      await startServerWithSchema(pipelineApp)
      await executeQuery(DEAL_ROWS)
      await page.route(/\/api\/tables\/deals\/records\/\d+/, (route) =>
        route.request().method() === 'PATCH'
          ? route.fulfill({ status: 500, body: '{"error":"Internal error"}' })
          : route.continue()
      )
      await page.goto('/pipeline')

      // WHEN: the seller drags "Atelier Moreau renewal" to "Won" and the save fails
      await dragDealToColumn(page, 'Atelier Moreau renewal', 'Proposal', 'Won')

      // THEN: nothing was written
      const stored = await executeQuery('SELECT stage FROM deals WHERE id = 100')
      expect(stored.rows[0].stage).toBe('Proposal')

      // AND: the drawer asking for the amount of a sale that was not recorded never opens
      await page.waitForTimeout(500)
      await expect(page.getByRole('dialog')).toHaveCount(0)

      // AND (positive control): once the server accepts again, the same drop opens it
      await page.unroute(/\/api\/tables\/deals\/records\/\d+/)
      await page.reload()
      await dragDealToColumn(page, 'Atelier Moreau renewal', 'Proposal', 'Won')
      await expect(page.getByRole('dialog')).toBeVisible()
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // Generated from 4 @spec tests: a hook per closing column, none elsewhere,
  // none on a failed save.
  // ============================================================================

  test(
    'APP-PAGES-KANBAN-DROP-HOOKS-REGRESSION: a seller closes deals and the board asks for the amount or the reason',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      await test.step('Setup: start the pipeline with its two hooks', async () => {
        await startServerWithSchema(pipelineApp)
        await executeQuery([
          ...DEAL_ROWS,
          "INSERT INTO deals (id, title, stage) VALUES (102, 'Café Orme rollout', 'Proposal')",
        ])
        await page.goto('/pipeline')
      })

      await test.step('APP-PAGES-KANBAN-050: a move that fails to save runs no hook', async () => {
        await page.route(/\/api\/tables\/deals\/records\/\d+/, (route) =>
          route.request().method() === 'PATCH'
            ? route.fulfill({ status: 500, body: '{"error":"Internal error"}' })
            : route.continue()
        )
        await dragDealToColumn(page, 'Café Orme rollout', 'Proposal', 'Won')
        const stored = await executeQuery('SELECT stage FROM deals WHERE id = 102')
        expect(stored.rows[0].stage).toBe('Proposal')
        await page.waitForTimeout(500)
        await expect(page.getByRole('dialog')).toHaveCount(0)
        await page.unroute(/\/api\/tables\/deals\/records\/\d+/)
        await page.reload()
      })

      await test.step('APP-PAGES-KANBAN-049: a column no hook names only saves', async () => {
        await dragDealToColumn(page, 'Café Orme rollout', 'Proposal', 'Negotiation')
        const saved = await executeQuery('SELECT stage FROM deals WHERE id = 102')
        expect(saved.rows[0].stage).toBe('Negotiation')
        await page.waitForTimeout(500)
        await expect(page.getByRole('dialog')).toHaveCount(0)
        await expect(page.getByRole('textbox', { name: 'Deal' })).toHaveValue('')
      })

      await test.step('APP-PAGES-KANBAN-048: a drop into Lost fills the loss note', async () => {
        await dragDealToColumn(page, 'Brasserie Lune pilot', 'Proposal', 'Lost')
        const saved = await executeQuery('SELECT stage FROM deals WHERE id = 101')
        expect(saved.rows[0].stage).toBe('Lost')
        await expect(page.getByRole('textbox', { name: 'Deal' })).toHaveValue(
          'Brasserie Lune pilot'
        )
        await expect(page.getByRole('dialog')).toHaveCount(0)
      })

      await test.step('APP-PAGES-KANBAN-047: a drop into Won opens the drawer on the moved deal', async () => {
        await dragDealToColumn(page, 'Atelier Moreau renewal', 'Proposal', 'Won')
        const saved = await executeQuery('SELECT stage FROM deals WHERE id = 100')
        expect(saved.rows[0].stage).toBe('Won')
        const form = page.getByRole('dialog').getByRole('form', { name: 'Edit deals' })
        await expect(form.getByLabel('Title')).toHaveValue('Atelier Moreau renewal')
        await expect(form.getByLabel('Amount')).toBeEditable()
      })
    }
  )
})
