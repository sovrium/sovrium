/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { expectBoxShadowDrawn, expectTokenBound } from '@/specs/fixtures/token-contract'
import type { Locator } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the board drawn on the shadcn/ui anatomy.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-kanban/shadcn-anatomy.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-KANBAN-SHADCN-ANATOMY
 */

// ───────────────────────────────────────────────────────────────────────────
// The board on the shadcn/ui anatomy (APP-PAGES-KANBAN-051 to -053)
//
// A hiring board: candidates grouped by stage, with no one at the offer stage
// yet, so the board draws two filled columns and one empty one.
// ───────────────────────────────────────────────────────────────────────────

/** Colour roles: the `--color-*` theme variable first, the shadcn variable as fallback. */
const KANBAN_CARD = ['--color-card', '--card'] as const
const KANBAN_MUTED_FOREGROUND = ['--color-muted-foreground', '--muted-foreground'] as const
const KANBAN_RING = ['--color-ring', '--ring'] as const

const hiringBoardApp = {
  name: 'kanban-anatomy-app',
  tables: [
    {
      name: 'candidates',
      fields: [
        { name: 'name', type: 'single-line-text' as const },
        {
          name: 'stage',
          type: 'single-select' as const,
          options: ['Applied', 'Interview', 'Offer'],
        },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'hiring',
      name: 'hiring',
      path: '/hiring',
      meta: { lang: 'en-US', title: 'Hiring', description: 'Candidates by stage' },
      components: [
        {
          type: 'kanban' as const,
          props: { 'data-testid': 'hiring-board' },
          dataSource: { table: 'candidates', sort: [{ field: 'name', direction: 'asc' as const }] },
          kanbanGroupBy: { field: 'stage' },
          emptyColumnMessage: 'No candidate at this stage yet',
          card: { children: [{ type: 'text' as const, content: '$record.name' }] },
          drag: {
            enabled: true,
          },
        },
      ],
    },
  ],
} as const

const HIRING_ROWS = [
  "INSERT INTO candidates (name, stage) VALUES ('Camille Laurent', 'Applied')",
  "INSERT INTO candidates (name, stage) VALUES ('Idris Okafor', 'Applied')",
  "INSERT INTO candidates (name, stage) VALUES ('Léa Fontaine', 'Interview')",
]

// ───────────────────────────────────────────────────────────────────────────
// A card's badge takes its own tone and classes (APP-PAGES-KANBAN-060)
//
// The page badges beside the board are the oracle: a card badge declared the
// same way is painted the same way. A card badge that names no tone keeps the
// secondary tone of the card's other chips (the column count is the oracle).
// ───────────────────────────────────────────────────────────────────────────

const LATE_BADGE = { type: 'badge' as const, badgeVariant: 'destructive' as const, content: 'Late' }
const RED_CLASSES = 'bg-red-600 text-white'

const dealsBadgeBoardApp = {
  name: 'kanban-card-badge-app',
  tables: [
    {
      name: 'deals',
      fields: [
        { name: 'title', type: 'single-line-text' as const },
        { name: 'stage', type: 'single-select' as const, options: ['Lead', 'Won'] },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'deals',
      name: 'deals',
      path: '/deals',
      meta: { lang: 'en-US', title: 'Deals', description: 'Deals by stage' },
      components: [
        {
          type: 'kanban' as const,
          props: { 'data-testid': 'deals-board' },
          dataSource: { table: 'deals' },
          kanbanGroupBy: { field: 'stage' },
          card: {
            children: [
              { type: 'text' as const, element: 'h3' as const, content: '$record.title' },
              LATE_BADGE,
              { type: 'badge' as const, content: 'Custom', props: { className: RED_CLASSES } },
              { type: 'badge' as const, content: 'Plain' },
            ],
          },
        },
        { ...LATE_BADGE, content: 'Late outside', props: { 'data-testid': 'late-outside' } },
        {
          type: 'badge' as const,
          content: 'Custom outside',
          props: { className: RED_CLASSES, 'data-testid': 'custom-outside' },
        },
      ],
    },
  ],
} as const

/** The fill and the ink an element is painted with. */
const paintOf = (locator: Locator) =>
  locator.evaluate((el) => {
    const style = getComputedStyle(el)
    return { background: style.backgroundColor, color: style.color }
  })

test.describe('US-PAGES-DATA-COMPONENTS-DATA-KANBAN-SHADCN-ANATOMY: the board on the shadcn/ui anatomy', () => {
  test(
    "APP-PAGES-KANBAN-051: should name the board's parts in shadcn/ui's vocabulary, beside the names they already had",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the hiring board with two applicants and one interviewee
      await startServerWithSchema(hiringBoardApp)
      await executeQuery(HIRING_ROWS)

      // WHEN: the recruiter opens the board
      await page.goto('/hiring')
      const board = page.getByTestId('hiring-board')
      await expect(board.locator('[data-card]')).toHaveCount(3)

      // THEN: each column is a kanban column
      await expect(board.locator('[data-column][data-slot="kanban-column"]')).toHaveCount(3)

      // AND: a column's header names its stage and counts its cards in a
      // secondary badge
      const applied = board.locator('[data-column="Applied"]')
      const header = applied.locator('[data-slot="kanban-column-header"]')
      await expect(header).toContainText('Applied')
      const count = header.locator('[data-slot="badge"]')
      await expect(count).toHaveText('2')
      await expect(count).toHaveAttribute('data-variant', 'secondary')

      // AND: each card is a small Card
      const cards = board.locator('[data-card][data-slot="card"]')
      await expect(cards).toHaveCount(3)
      await expect(cards.first()).toHaveAttribute('data-size', 'sm')

      // AND: the empty offer column's message is the column's empty part
      await expect(
        board.locator('[data-column="Offer"] [data-slot="kanban-column-empty"]')
      ).toHaveText('No candidate at this stage yet')
    }
  )

  test(
    'APP-PAGES-KANBAN-052: should paint a card on the card ground edged by a ring, and an empty column in the muted foreground',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the hiring board and its three candidates
      await startServerWithSchema(hiringBoardApp)
      await executeQuery(HIRING_ROWS)

      // WHEN: the recruiter opens the board
      await page.goto('/hiring')
      const board = page.getByTestId('hiring-board')
      const card = board
        .locator('[data-card][data-slot="card"]')
        .filter({ hasText: 'Léa Fontaine' })
      await expect(card).toBeVisible()

      // THEN: the card is painted the card ground, edged by a ring and no border
      await expectTokenBound(card, 'background-color', KANBAN_CARD)
      await expectBoxShadowDrawn(card, true)
      expect(await card.evaluate((element) => (element as HTMLElement).clientTop)).toBe(0)

      // AND: the empty column's message is written in the muted foreground
      await expectTokenBound(
        board.locator('[data-column="Offer"] [data-slot="kanban-column-empty"]'),
        'color',
        KANBAN_MUTED_FOREGROUND
      )
    }
  )

  test(
    'APP-PAGES-KANBAN-053: should mark a dragged card and draw it with a ring, and outline where it would land in the ring colour',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the hiring board, which anyone may rearrange
      await startServerWithSchema(hiringBoardApp)
      await executeQuery(HIRING_ROWS)
      await page.goto('/hiring')
      const board = page.getByTestId('hiring-board')
      const card = board
        .locator('[data-column="Applied"] [data-card]')
        .filter({ hasText: 'Idris Okafor' })
      await expect(card).toHaveAttribute('draggable', 'true', { timeout: 30_000 })

      // WHEN: the recruiter picks Idris up and holds him over the interview column
      const source = await card.boundingBox()
      const target = await board.locator('[data-column="Interview"]').boundingBox()
      if (source === null || target === null) throw new Error('board not laid out')
      await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2)
      await page.mouse.down()
      await page.mouse.move(source.x + source.width / 2 + 12, source.y + source.height / 2 + 12, {
        steps: 4,
      })
      await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, {
        steps: 20,
      })

      // THEN: the card in hand is marked as dragging and drawn with a ring
      const dragging = board.locator('[data-card][data-dragging]')
      await expect(dragging).toHaveCount(1)
      await expect(dragging).toContainText('Idris Okafor')
      await expectBoxShadowDrawn(dragging, true)

      // AND: the place it would land is outlined in the ring colour
      const placeholder = board.locator(
        '[data-column="Interview"] [data-role="kanban-placeholder"]'
      )
      await expect(placeholder).toBeVisible()
      await expectTokenBound(placeholder, 'border-top-color', KANBAN_RING)

      // AND: once dropped, no card is marked as dragging any more
      await page.mouse.up()
      await expect(board.locator('[data-card][data-dragging]')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-KANBAN-060: a badge in a card is painted with its badgeVariant and its props.className, as the same badge on the page is, and one naming no tone keeps the secondary tone',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a deals board whose card carries a destructive « Late » badge, a
      // « Custom » badge coloured by its classes and a « Plain » badge, beside
      // the same two declarations written on the page
      await startServerWithSchema(dealsBadgeBoardApp)
      await executeQuery("INSERT INTO deals (title, stage) VALUES ('Grant A', 'Lead')")

      // WHEN: the reader opens the board
      await page.goto('/deals')
      const card = page
        .getByTestId('deals-board')
        .locator('[data-card]')
        .filter({ hasText: 'Grant A' })
      const badge = (text: string) =>
        card.locator('[data-component-type="badge"]', { hasText: text })
      await expect(badge('Late')).toBeVisible()

      // THEN: the card's « Late » badge is drawn in the destructive tone, as the page's is
      await expect(badge('Late')).toHaveAttribute('data-variant', 'destructive')
      expect(await paintOf(badge('Late'))).toEqual(await paintOf(page.getByTestId('late-outside')))

      // AND: the card's « Custom » badge wears its own classes, painted as the page's is
      expect(await paintOf(badge('Custom'))).toEqual(
        await paintOf(page.getByTestId('custom-outside'))
      )

      // AND: the « Plain » badge, naming no tone, keeps the secondary tone the
      // column's count badge is drawn in
      const count = page
        .getByTestId('deals-board')
        .locator('[data-column="Lead"] [data-slot="kanban-column-header"] [data-slot="badge"]')
      expect(await paintOf(badge('Plain'))).toEqual(await paintOf(count))
      expect(await paintOf(badge('Plain'))).not.toEqual(await paintOf(badge('Late')))
    }
  )

  test(
    'APP-PAGES-KANBAN-ANATOMY-REGRESSION: a recruiter reads a hiring board drawn in shadcn/ui vocabulary and moves a candidate across it',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      await test.step("APP-PAGES-KANBAN-051: the board's parts carry shadcn/ui's names", async () => {
        await startServerWithSchema(hiringBoardApp)
        await executeQuery(HIRING_ROWS)
        await page.goto('/hiring')
        const board = page.getByTestId('hiring-board')
        await expect(board.locator('[data-column][data-slot="kanban-column"]')).toHaveCount(3)
        await expect(
          board.locator(
            '[data-column="Applied"] [data-slot="kanban-column-header"] [data-slot="badge"]'
          )
        ).toHaveText('2')
        await expect(board.locator('[data-card][data-slot="card"]')).toHaveCount(3)
        await expect(
          board.locator('[data-column="Offer"] [data-slot="kanban-column-empty"]')
        ).toHaveText('No candidate at this stage yet')
      })

      await test.step('APP-PAGES-KANBAN-052: a card is on the card ground, edged by a ring', async () => {
        const card = page
          .getByTestId('hiring-board')
          .locator('[data-card][data-slot="card"]')
          .first()
        await expectTokenBound(card, 'background-color', KANBAN_CARD)
        await expectBoxShadowDrawn(card, true)
      })

      await test.step('APP-PAGES-KANBAN-053: a dragged card is marked and ringed, its landing place outlined', async () => {
        const board = page.getByTestId('hiring-board')
        const card = board
          .locator('[data-column="Applied"] [data-card]')
          .filter({ hasText: 'Idris Okafor' })
        await expect(card).toHaveAttribute('draggable', 'true', { timeout: 30_000 })
        const source = await card.boundingBox()
        const target = await board.locator('[data-column="Interview"]').boundingBox()
        if (source === null || target === null) throw new Error('board not laid out')
        await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2)
        await page.mouse.down()
        await page.mouse.move(source.x + source.width / 2 + 12, source.y + source.height / 2 + 12, {
          steps: 4,
        })
        await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, {
          steps: 20,
        })
        await expect(board.locator('[data-card][data-dragging]')).toHaveCount(1)
        await expectTokenBound(
          board.locator('[data-column="Interview"] [data-role="kanban-placeholder"]'),
          'border-top-color',
          KANBAN_RING
        )
        await page.mouse.up()
      })

      await test.step('APP-PAGES-KANBAN-060: a card badge wears its badgeVariant and props.className, one naming no tone keeps the secondary tone', async () => {
        await startServerWithSchema(dealsBadgeBoardApp, { freshDatabase: true })
        await executeQuery("INSERT INTO deals (title, stage) VALUES ('Grant A', 'Lead')")
        await page.goto('/deals')
        const board = page.getByTestId('deals-board')
        const card = board.locator('[data-card]').filter({ hasText: 'Grant A' })
        const badge = (text: string) =>
          card.locator('[data-component-type="badge"]', { hasText: text })
        await expect(badge('Late')).toBeVisible()
        await expect(badge('Late')).toHaveAttribute('data-variant', 'destructive')
        expect(await paintOf(badge('Late'))).toEqual(
          await paintOf(page.getByTestId('late-outside'))
        )
        expect(await paintOf(badge('Custom'))).toEqual(
          await paintOf(page.getByTestId('custom-outside'))
        )
        const count = board.locator(
          '[data-column="Lead"] [data-slot="kanban-column-header"] [data-slot="badge"]'
        )
        expect(await paintOf(badge('Plain'))).toEqual(await paintOf(count))
        expect(await paintOf(badge('Plain'))).not.toEqual(await paintOf(badge('Late')))
      })
    }
  )
})
