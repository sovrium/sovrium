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
 * E2E Tests for a board card child's `visibility.record` gate.
 *
 * Source: docs/user-stories/as-developer/pages/data-components/data-kanban/card-visibility.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-KANBAN-CARD-VISIBILITY
 * Schema: src/domain/models/app/pages/components/visibility.ts → VisibilitySchema.record
 *
 * A card child is a record component bound to its card's record, so it takes `visibility: { record:
 * { field, … } }` the way a `list` row child does: a chip gated on `priority = high` is drawn on
 * the high-priority cards only. The list on the same page is the oracle: for every record, the card
 * shows exactly the gated children the list row shows.
 */

/**
 * Drag the card titled `title` out of column `from` into column `to`, and
 * resolve once the board's PATCH for that move has answered. The gesture waits
 * for a draggable card, moves the pointer in steps, and is repeated only while
 * the card is still in its source column, as the board's own specs drag.
 */
const dragTicketToColumn = async (
  page: Page,
  title: string,
  from: string,
  to: string
): Promise<void> => {
  const patched = { answered: false }
  page.on('response', (res) => {
    if (res.request().method() === 'PATCH' && /\/api\/tables\/tasks\/records\//.test(res.url()))
      patched.answered = true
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

/** The gated children, each with the gate it carries. No label is a substring of another. */
const TRIAGE_GATES = [
  { label: 'Priority', record: { field: 'flag', eq: 'hot' } },
  { label: 'Routine', record: { field: 'flag', neq: 'hot' } },
  { label: 'Triaged', record: { field: 'flag', in: ['hot', 'cold'] } },
  { label: 'Awaiting triage', record: { field: 'flag', notIn: ['hot', 'cold'] } },
  { label: 'Escalated', record: { field: 'title', contains: 'urgent' } },
] as const

const TRIAGE_LABELS: readonly string[] = TRIAGE_GATES.map((gate) => gate.label)

/** The gated children, as badges, followed by an ungated one every card draws. */
const triageChildren = (prefix: string) => [
  { type: 'text' as const, element: 'h3' as const, content: '$record.title' },
  ...TRIAGE_GATES.map((gate) => ({
    type: 'badge' as const,
    content: `${prefix}${gate.label}`,
    visibility: { record: gate.record },
  })),
  { type: 'text' as const, element: 'p' as const, content: `${prefix}Opened by support` },
]

const triageBoardApp = {
  name: 'support-triage',
  tables: [
    {
      id: 1,
      name: 'tasks',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'status',
          type: 'single-select' as const,
          options: [
            { value: 'todo', label: 'Todo' },
            { value: 'done', label: 'Done' },
          ],
        },
        {
          id: 3,
          name: 'flag',
          type: 'single-select' as const,
          options: [
            { value: 'hot', label: 'Hot' },
            { value: 'cold', label: 'Cold' },
          ],
        },
      ],
      permissions: { read: 'all' as const, create: 'all' as const, update: 'all' as const },
    },
  ],
  pages: [
    {
      name: 'triage',
      path: '/triage',
      meta: { lang: 'en-US', title: 'Triage', description: 'Support triage board' },
      components: [
        {
          type: 'kanban' as const,
          props: { 'data-testid': 'triage-board' },
          dataSource: { table: 'tasks' },
          kanbanGroupBy: { field: 'status' },
          drag: {},
          card: { children: triageChildren('') },
        },
        {
          type: 'list' as const,
          props: { id: 'triage-list' },
          dataSource: { table: 'tasks' },
          children: triageChildren('List: '),
        },
      ],
    },
  ],
} as const

/** A hot ticket whose title says it is urgent, a cold one, and one never flagged. */
const TRIAGE_TICKETS = [
  "INSERT INTO tasks (id, title, status, flag) VALUES (100, 'Checkout down, urgent', 'todo', 'hot')",
  "INSERT INTO tasks (id, title, status, flag) VALUES (101, 'Typo on the invoice', 'todo', 'cold')",
  "INSERT INTO tasks (id, title, status, flag) VALUES (102, 'Password reset email', 'done', NULL)",
]

const triageCard = (page: Page, title: string) =>
  page.getByTestId('triage-board').locator('[data-card]').filter({ hasText: title })

/** The gated labels a card draws, in declaration order. */
const cardGates = async (page: Page, title: string): Promise<readonly string[]> => {
  const text = (await triageCard(page, title).textContent()) ?? ''
  return TRIAGE_LABELS.filter((label) => text.includes(label))
}

/** The gated labels the list row for the same record draws, in declaration order. */
const listGates = async (page: Page, title: string): Promise<readonly string[]> => {
  const text = (await page.locator('#triage-list li', { hasText: title }).textContent()) ?? ''
  return TRIAGE_LABELS.filter((label) => text.includes(`List: ${label}`))
}

/**
 * The triage board whose cards carry a group gated on `flag = hot` (a badge and
 * its explanation) and an ungated group naming the ticket.
 */
const containerBoardPages = [
  {
    name: 'triage',
    path: '/triage',
    meta: { lang: 'en-US', title: 'Triage', description: 'Support triage board' },
    components: [
      {
        type: 'kanban' as const,
        props: { 'data-testid': 'triage-board' },
        dataSource: { table: 'tasks' },
        kanbanGroupBy: { field: 'status' },
        card: {
          children: [
            { type: 'text' as const, element: 'h3' as const, content: '$record.title' },
            {
              type: 'container' as const,
              props: { 'data-testid': 'hot-group' },
              visibility: { record: { field: 'flag', eq: 'hot' } },
              children: [
                { type: 'badge' as const, content: 'Priority' },
                {
                  type: 'text' as const,
                  element: 'p' as const,
                  content: 'Answer within the hour',
                },
              ],
            },
            {
              type: 'container' as const,
              children: [
                {
                  type: 'text' as const,
                  element: 'p' as const,
                  content: 'About: $record.title',
                },
              ],
            },
          ],
        },
      },
    ],
  },
]

test.describe('US-PAGES-DATA-COMPONENTS-DATA-KANBAN-CARD-VISIBILITY: a card child honours its record gate', () => {
  test(
    'APP-PAGES-KANBAN-057: a card child gated on its record value is drawn only on the cards whose record matches, and an ungated child on every card',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: a triage board whose cards carry a « Priority » badge gated on
      // `flag = hot`, over a hot ticket, a cold one and one never flagged
      await startServerWithSchema(triageBoardApp)
      await executeQuery(TRIAGE_TICKETS)

      // WHEN: the support lead opens the board
      await page.goto('/triage')
      await expect(page.getByTestId('triage-board').locator('[data-card]')).toHaveCount(3)

      // THEN: only the hot ticket's card carries the badge.
      await expect(triageCard(page, 'Checkout down, urgent')).toContainText('Priority')
      await expect(triageCard(page, 'Typo on the invoice')).not.toContainText('Priority')
      await expect(triageCard(page, 'Password reset email')).not.toContainText('Priority')

      // AND: a child without a gate is still drawn on every card
      for (const title of [
        'Checkout down, urgent',
        'Typo on the invoice',
        'Password reset email',
      ]) {
        await expect(triageCard(page, title)).toContainText('Opened by support')
      }
    }
  )

  test(
    'APP-PAGES-KANBAN-058: each record gate operator shows or hides a card child exactly as it does a list row child',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: the same tickets, the board's cards and a list's rows carrying
      // the same five gates — eq, neq, in, notIn and contains
      await startServerWithSchema(triageBoardApp)
      await executeQuery(TRIAGE_TICKETS)

      // WHEN: the triage page is read
      await page.goto('/triage')
      await expect(page.getByTestId('triage-board').locator('[data-card]')).toHaveCount(3)
      await expect(page.locator('#triage-list li')).toHaveCount(3)

      // THEN (control): the list rows draw a different set of gated children
      // for each ticket, so a card that drew all or none could not match them
      expect(await listGates(page, 'Checkout down, urgent')).toEqual([
        'Priority',
        'Triaged',
        'Escalated',
      ])
      expect(await listGates(page, 'Typo on the invoice')).toEqual(['Routine', 'Triaged'])

      // AND: each card draws exactly the gated children its record's list row draws.
      for (const title of [
        'Checkout down, urgent',
        'Typo on the invoice',
        'Password reset email',
      ]) {
        expect(await cardGates(page, title), title).toEqual(await listGates(page, title))
      }
    }
  )

  test(
    'APP-PAGES-KANBAN-059: a card child gate is read again from the record when the card is moved or its record changes',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: the triage board over the three tickets
      await startServerWithSchema(triageBoardApp)
      await executeQuery(TRIAGE_TICKETS)
      await page.goto('/triage')
      await expect(triageCard(page, 'Typo on the invoice')).not.toContainText('Priority')

      // WHEN: the support lead drags the hot ticket to Done
      await dragTicketToColumn(page, 'Checkout down, urgent', 'todo', 'done')

      // THEN: its card, redrawn in the Done column, still carries the badge,
      // and the cold ticket's card still does not
      const moved = page.locator('[data-column="done"] [data-card]').filter({
        hasText: 'Checkout down, urgent',
      })
      await expect(moved).toContainText('Priority')
      await expect(triageCard(page, 'Typo on the invoice')).not.toContainText('Priority')

      // WHEN: another reader flags the cold ticket hot
      const patched = await page.request.patch('/api/tables/tasks/records/101', {
        data: { fields: { flag: 'hot' } },
      })
      expect(patched.ok()).toBe(true)
      await page.reload()

      // THEN: its card now carries the badge, its record's new value deciding
      await expect(triageCard(page, 'Typo on the invoice')).toContainText('Priority')
      await expect(triageCard(page, 'Password reset email')).not.toContainText('Priority')
    }
  )

  // A `container` in `card.children` is drawn with its children, so a chip and its label can be
  // gated as one unit.
  test(
    'APP-PAGES-KANBAN-CARD-CONTAINER-001: a container among a card children is drawn with its children bound to the card record, and its own record gate shows or hides the whole group',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: a triage board whose cards carry a group gated on `flag = hot`
      // (a badge and its explanation) and an ungated group naming the ticket
      await startServerWithSchema({ ...triageBoardApp, pages: containerBoardPages })
      await executeQuery(TRIAGE_TICKETS)

      // WHEN: the support lead opens the board
      await page.goto('/triage')
      await expect(page.getByTestId('triage-board').locator('[data-card]')).toHaveCount(3)

      // THEN: the ungated group is drawn on every card, bound to that card's record
      for (const title of [
        'Checkout down, urgent',
        'Typo on the invoice',
        'Password reset email',
      ]) {
        await expect(triageCard(page, title)).toContainText(`About: ${title}`)
      }

      // AND: the gated group, whole, is drawn on the hot ticket's card only
      const hot = triageCard(page, 'Checkout down, urgent')
      await expect(hot.getByTestId('hot-group')).toContainText('Priority')
      await expect(hot.getByTestId('hot-group')).toContainText('Answer within the hour')
      for (const title of ['Typo on the invoice', 'Password reset email']) {
        await expect(triageCard(page, title)).not.toContainText('Priority')
        await expect(triageCard(page, title)).not.toContainText('Answer within the hour')
      }
    }
  )

  test(
    'APP-PAGES-KANBAN-CARD-VISIBILITY-REGRESSION: a support lead reads a triage board whose chips sit only on the tickets they describe',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // One boot serves every step: the same board over the same tickets.
      await startServerWithSchema(triageBoardApp)
      await executeQuery(TRIAGE_TICKETS)
      await page.goto('/triage')

      await test.step('APP-PAGES-KANBAN-057: a card child gated on its record value is drawn only on the cards whose record matches, and an ungated child on every card', async () => {
        await expect(page.getByTestId('triage-board').locator('[data-card]')).toHaveCount(3)
        await expect(triageCard(page, 'Checkout down, urgent')).toContainText('Priority')
        await expect(triageCard(page, 'Typo on the invoice')).not.toContainText('Priority')
        await expect(triageCard(page, 'Password reset email')).toContainText('Opened by support')
      })

      await test.step('APP-PAGES-KANBAN-058: each record gate operator shows or hides a card child exactly as it does a list row child', async () => {
        await expect(page.locator('#triage-list li')).toHaveCount(3)
        for (const title of [
          'Checkout down, urgent',
          'Typo on the invoice',
          'Password reset email',
        ]) {
          expect(await cardGates(page, title), title).toEqual(await listGates(page, title))
        }
      })

      await test.step('APP-PAGES-KANBAN-059: a card child gate is read again from the record when the card is moved or its record changes', async () => {
        await dragTicketToColumn(page, 'Checkout down, urgent', 'todo', 'done')
        await expect(
          page
            .locator('[data-column="done"] [data-card]')
            .filter({ hasText: 'Checkout down, urgent' })
        ).toContainText('Priority')
        const patched = await page.request.patch('/api/tables/tasks/records/101', {
          data: { fields: { flag: 'hot' } },
        })
        expect(patched.ok()).toBe(true)
        await page.reload()
        await expect(triageCard(page, 'Typo on the invoice')).toContainText('Priority')
      })

      await test.step('APP-PAGES-KANBAN-CARD-CONTAINER-001: a container among the card children draws its children for the card record, gated as one', async () => {
        await startServerWithSchema(
          { ...triageBoardApp, pages: containerBoardPages },
          { freshDatabase: true }
        )
        await executeQuery(TRIAGE_TICKETS)
        await page.goto('/triage')
        await expect(triageCard(page, 'Typo on the invoice')).toContainText(
          'About: Typo on the invoice'
        )
        const hot = triageCard(page, 'Checkout down, urgent')
        await expect(hot.getByTestId('hot-group')).toContainText('Answer within the hour')
        await expect(triageCard(page, 'Password reset email')).not.toContainText(
          'Answer within the hour'
        )
      })
    }
  )
})
