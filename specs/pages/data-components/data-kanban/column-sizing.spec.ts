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
 * E2E specs for a kanban board's column widths: `kanbanGroupBy.columnSizing`
 * and `kanbanGroupBy.columnWidths`.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-kanban/column-sizing.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-KANBAN-COLUMN-SIZING
 *
 * Widths are read from bounding boxes, never from class names or markup: the
 * promise is about where the columns end up on the screen, also while a card is
 * carried over a board that scrolls sideways.
 */

const KANBAN = '[data-component="kanban"]'
const STAGES = ['Lead', 'Qualified', 'Proposal', 'Negotiation', 'Won', 'Lost'] as const

const pipelineApp = (
  groupBy: Readonly<Record<string, unknown>>,
  board: Readonly<Record<string, unknown>> = {}
) =>
  ({
    name: 'kanban-column-sizing',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    tables: [
      {
        name: 'deals',
        fields: [
          { name: 'company', type: 'single-line-text' as const },
          { name: 'stage', type: 'single-select' as const, options: [...STAGES], default: 'Lead' },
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
            kanbanGroupBy: { field: 'stage', ...groupBy },
            ...board,
            card: {
              children: [
                { type: 'text' as const, element: 'h3' as const, content: '$record.company' },
              ],
            },
          },
        ],
      },
    ],
  }) as const

const SEED = [
  "INSERT INTO deals (company, stage) VALUES ('Atelier Morin', 'Lead')",
  "INSERT INTO deals (company, stage) VALUES ('Brasserie Exemple', 'Qualified')",
  "INSERT INTO deals (company, stage) VALUES ('Cabinet Ferrand', 'Proposal')",
  "INSERT INTO deals (company, stage) VALUES ('Domaine Vidal', 'Negotiation')",
  "INSERT INTO deals (company, stage) VALUES ('Éditions Laurent', 'Won')",
  "INSERT INTO deals (company, stage) VALUES ('Fonderie Roux', 'Lost')",
]

const box = async (locator: Locator) => {
  const measured = await locator.boundingBox()
  expect(measured, 'the element is laid out').not.toBeNull()
  return measured!
}

const column = (page: Page, stage: string) => page.locator(`${KANBAN} [data-column="${stage}"]`)

/** The readable floor a filling column never shrinks below: 12rem at the 16px root size. */
const READABLE_FLOOR = 192

/** The board's end-edge shadow, cast while columns are clipped past its right edge. */
const endEdge = (page: Page) => page.locator(`${KANBAN} [data-scroll-edge="end"]`)

/** The element that scrolls sideways: the row the columns sit in. */
const columnRow = (page: Page) => column(page, 'Lead').locator('..')

const expectReadableFloorAt768 = async (page: Page) => {
  // WHEN: the board is read on a 768px-wide tablet — six 192px columns cannot fit
  await page.setViewportSize({ width: 768, height: 1024 })
  await page.goto('/pipeline')
  await expect(column(page, 'Lead')).toContainText('Atelier Morin')

  // THEN: every column keeps at least the readable 12rem instead of being squeezed
  for (const stage of STAGES) {
    expect((await box(column(page, stage))).width).toBeGreaterThanOrEqual(READABLE_FLOOR - 0.5)
  }

  // AND: the longest title is shown whole — its heading is not clipped
  const title = column(page, 'Negotiation').getByRole('heading', { name: 'Negotiation' })
  expect(await title.evaluate((h) => h.scrollWidth <= h.clientWidth)).toBe(true)

  // AND: the last column runs past the board, so the board scrolls sideways ...
  const board = await box(page.locator(KANBAN))
  const last = await box(column(page, 'Lost'))
  expect(last.x + last.width).toBeGreaterThan(board.x + board.width)
  expect(await columnRow(page).evaluate((row) => row.scrollWidth > row.clientWidth)).toBe(true)

  // ... while the page itself does not overflow sideways
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth
    )
  ).toBe(true)
}

const expectEndEdgeFollowsClipping = async (page: Page) => {
  // WHEN: the board is read on a 768px-wide tablet, its columns clipped past the right edge
  await page.setViewportSize({ width: 768, height: 1024 })
  await page.goto('/pipeline')
  await expect(column(page, 'Lead')).toContainText('Atelier Morin')

  // THEN: the end-edge shadow says there is more to the right
  await expect(endEdge(page)).toBeVisible()

  // WHEN: the reader scrolls the board to its end
  await columnRow(page).evaluate((row) => {
    row.scrollLeft = row.scrollWidth
  })

  // THEN: nothing is clipped any more, and the shadow goes away
  await expect(endEdge(page)).toBeHidden()

  // WHEN: the same board is read on a 1280px-wide screen, where every column fits
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/pipeline')
  await expect(column(page, 'Lost')).toContainText('Fonderie Roux')

  // THEN: the board carries the shadow but does not show it
  await expect(endEdge(page)).toHaveCount(1)
  await expect(endEdge(page)).toBeHidden()
}

const draggablePipeline = pipelineApp({ columnSizing: 'fill' }, { drag: { enabled: true } })

/** Take a company's card with the mouse and carry it to a point of the screen, without letting go. */
const carryTo = async (page: Page, company: string, to: { x: number; y: number }) => {
  const card = page.locator(`${KANBAN} [data-card]`).filter({ hasText: company })
  await expect(card).toHaveAttribute('draggable', 'true')
  const from = await box(card)
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 20 })
}

const expectAVisibleColumnToHoldStill = async (page: Page) => {
  // GIVEN: a board one column too wide for its screen — Won shows whole, Lost is cut off
  await page.setViewportSize({ width: 1024, height: 768 })
  await page.goto('/pipeline')
  await expect(column(page, 'Lead')).toContainText('Atelier Morin')
  const board = await box(columnRow(page))
  const won = await box(column(page, 'Won'))
  const lost = await box(column(page, 'Lost'))
  expect(won.x + won.width).toBeLessThanOrEqual(board.x + board.width)
  expect(lost.x + lost.width).toBeGreaterThan(board.x + board.width)

  // WHEN: a card is held still over the middle of Won for half a second, as a hand does, then dropped
  await carryTo(page, 'Domaine Vidal', { x: won.x + won.width / 2, y: won.y + 60 })
  await page.waitForTimeout(500)
  const held = await box(column(page, 'Won'))
  const saved = page.waitForResponse((answer) => answer.request().method() === 'PATCH')
  await page.mouse.up()
  expect((await saved).ok()).toBe(true)

  // THEN: Won did not slide away under the card, and the card is in it after a reload
  expect(Math.abs(held.x - won.x)).toBeLessThanOrEqual(1)
  await page.goto('/pipeline')
  await expect(column(page, 'Won')).toContainText('Domaine Vidal')
}

const expectTheEdgeToBringTheNextColumn = async (page: Page) => {
  // WHEN: a card is carried to the board's right edge and held there
  const board = await box(columnRow(page))
  const right = board.x + board.width
  await carryTo(page, 'Atelier Morin', { x: right - 8, y: board.y + 80 })

  // THEN: the board scrolls until Lost, which was cut off, shows whole
  await expect
    .poll(async () => {
      const lost = await box(column(page, 'Lost'))
      return lost.x + lost.width
    })
    .toBeLessThanOrEqual(right + 1)

  // AND: a card dropped there is in Lost after a reload
  const lost = await box(column(page, 'Lost'))
  await page.mouse.move(lost.x + lost.width / 2, lost.y + 60, { steps: 5 })
  const saved = page.waitForResponse((answer) => answer.request().method() === 'PATCH')
  await page.mouse.up()
  expect((await saved).ok()).toBe(true)
  await page.goto('/pipeline')
  await expect(column(page, 'Lost')).toContainText('Atelier Morin')
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-KANBAN-COLUMN-SIZING: kanban column widths', () => {
  test(
    'APP-KANBAN-COLUMN-SIZING-001: with columnSizing fill, six columns share a desktop board and none runs past its right edge',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a six-stage pipeline whose columns fill the board, one deal per stage
      await startServerWithSchema(pipelineApp({ columnSizing: 'fill' }))
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
      await executeQuery(SEED)

      // WHEN: the board is read on a 1280px-wide screen
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/pipeline')
      await expect(column(page, 'Lost')).toContainText('Fonderie Roux')

      // THEN: the last column ends inside the board — no sideways scroll is needed
      const board = await box(page.locator(KANBAN))
      const last = await box(column(page, 'Lost'))
      expect(last.x + last.width).toBeLessThanOrEqual(board.x + board.width + 1)

      // AND: the columns share the width evenly (within 2px of one another)
      const widths = await Promise.all(
        STAGES.map(async (stage) => (await box(column(page, stage))).width)
      )
      expect(Math.max(...widths) - Math.min(...widths)).toBeLessThanOrEqual(2)
    }
  )

  test(
    'APP-KANBAN-COLUMN-SIZING-002: a column named in columnWidths keeps exactly that width from md up, and the others share the rest',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a filling pipeline whose closing columns are 6rem wide
      await startServerWithSchema(
        pipelineApp({ columnSizing: 'fill', columnWidths: { Won: '6rem', Lost: '6rem' } })
      )
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
      await executeQuery(SEED)

      // WHEN: the board is read on a 1280px-wide screen
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/pipeline')
      await expect(column(page, 'Won')).toContainText('Éditions Laurent')

      // THEN: Won and Lost are 96px wide (6rem at the 16px root size)
      expect((await box(column(page, 'Won'))).width).toBeCloseTo(96, 0)
      expect((await box(column(page, 'Lost'))).width).toBeCloseTo(96, 0)

      // AND: the four open stages are wider than the closing ones, and equal to each other
      const open = await Promise.all(
        ['Lead', 'Qualified', 'Proposal', 'Negotiation'].map(
          async (stage) => (await box(column(page, stage))).width
        )
      )
      expect(Math.min(...open)).toBeGreaterThan(96)
      expect(Math.max(...open) - Math.min(...open)).toBeLessThanOrEqual(2)
    }
  )

  test(
    'APP-KANBAN-COLUMN-SIZING-003: below md the columns keep their fixed width whatever the sizing, and the board scrolls sideways',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: the same filling pipeline with 6rem closing columns
      await startServerWithSchema(
        pipelineApp({ columnSizing: 'fill', columnWidths: { Won: '6rem', Lost: '6rem' } })
      )
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
      await executeQuery(SEED)

      // WHEN: the board is read on a 390px-wide phone
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto('/pipeline')
      await expect(column(page, 'Lead')).toContainText('Atelier Morin')

      // THEN: the Won column is as wide as the Lead column — the 6rem applies from md up only
      const lead = await box(column(page, 'Lead'))
      const won = await box(column(page, 'Won'))
      expect(Math.abs(won.width - lead.width)).toBeLessThanOrEqual(1)
      expect(won.width).toBeGreaterThan(96)

      // AND: the six columns run past the screen, so the board scrolls sideways
      const last = await box(column(page, 'Lost'))
      expect(last.x + last.width).toBeGreaterThan(390)
    }
  )

  test(
    'APP-KANBAN-COLUMN-SIZING-004: on a board too narrow for its filling columns, each keeps a readable 12rem and the board scrolls sideways instead of the page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a six-stage pipeline whose columns fill the board, one deal per stage
      await startServerWithSchema(pipelineApp({ columnSizing: 'fill' }))
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
      await executeQuery(SEED)

      // WHEN: the board is read on a 768px-wide tablet
      // THEN: each column keeps the readable 12rem and the board, not the page, scrolls sideways
      await expectReadableFloorAt768(page)
    }
  )

  test(
    'APP-KANBAN-COLUMN-SIZING-005: a board whose columns run past its right edge shows the end-edge shadow until it is scrolled to the end, and a board that fits never shows it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a six-stage pipeline whose columns fill the board, one deal per stage
      await startServerWithSchema(pipelineApp({ columnSizing: 'fill' }))
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
      await executeQuery(SEED)

      // WHEN: the board is read at 768px, scrolled to its end, then read at 1280px
      // THEN: the end-edge shadow shows only while columns are clipped past the right edge
      await expectEndEdgeFollowsClipping(page)
    }
  )

  test(
    'APP-KANBAN-COLUMN-SIZING-006: with columnSizing fill, a folded column takes the width of its heading and the open columns share the rest, until it is expanded',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a six-stage filling pipeline whose closing stages, Won and Lost, start folded
      await startServerWithSchema(pipelineApp({ columnSizing: 'fill', collapsed: ['Won', 'Lost'] }))
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
      await executeQuery(SEED)

      // WHEN: the board is read on a 1280px-wide screen
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/pipeline')
      await expect(column(page, 'Lead')).toContainText('Atelier Morin')
      const wonToggle = column(page, 'Won').locator('[aria-expanded]')
      await expect(wonToggle).toHaveAttribute('aria-expanded', 'false')

      // THEN: each folded column is narrower than the readable 12rem an open one keeps …
      const won = await box(column(page, 'Won'))
      const lost = await box(column(page, 'Lost'))
      expect(won.width).toBeLessThan(READABLE_FLOOR)
      expect(lost.width).toBeLessThan(READABLE_FLOOR)

      // … while its heading still shows whole
      const heading = column(page, 'Won').getByRole('heading', { name: /Won/ })
      expect(await heading.evaluate((h) => h.scrollWidth <= h.clientWidth)).toBe(true)

      // AND: the four open stages share the width the folds gave up — each wider
      // than a sixth of the board, equal to one another, the last column inside it
      const board = await box(page.locator(KANBAN))
      const open = await Promise.all(
        ['Lead', 'Qualified', 'Proposal', 'Negotiation'].map(
          async (stage) => (await box(column(page, stage))).width
        )
      )
      expect(Math.min(...open)).toBeGreaterThan(board.width / 6 + 20)
      expect(Math.max(...open) - Math.min(...open)).toBeLessThanOrEqual(2)
      expect(lost.x + lost.width).toBeLessThanOrEqual(board.x + board.width + 1)

      // WHEN: the reader expands Won
      await wonToggle.click()
      await expect(wonToggle).toHaveAttribute('aria-expanded', 'true')
      await expect(column(page, 'Won')).toContainText('Éditions Laurent')

      // THEN: Won takes an open column's share again
      const lead = await box(column(page, 'Lead'))
      const expanded = await box(column(page, 'Won'))
      expect(Math.abs(expanded.width - lead.width)).toBeLessThanOrEqual(2)
    }
  )

  test(
    'APP-KANBAN-COLUMN-SIZING-007: below md a folded column takes the width of its heading, while the open columns keep their fixed width',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: the six-stage filling pipeline whose closing stages, Won and Lost, start folded
      await startServerWithSchema(pipelineApp({ columnSizing: 'fill', collapsed: ['Won', 'Lost'] }))
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
      await executeQuery(SEED)

      // WHEN: the board is read on a 390px-wide phone
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto('/pipeline')
      await expect(column(page, 'Lead')).toContainText('Atelier Morin')
      await expect(column(page, 'Won').locator('[aria-expanded]')).toHaveAttribute(
        'aria-expanded',
        'false'
      )

      // THEN (control): an open column keeps the fixed phone width — wider than
      // the readable 12rem, as -003 pins
      const lead = await box(column(page, 'Lead'))
      expect(lead.width).toBeGreaterThan(READABLE_FLOOR)

      // AND: each folded column is narrower than the readable 12rem, so the
      // reader does not scroll past a wide empty panel to reach the next stage …
      const won = await box(column(page, 'Won'))
      const lost = await box(column(page, 'Lost'))
      expect(won.width).toBeLessThan(READABLE_FLOOR)
      expect(lost.width).toBeLessThan(READABLE_FLOOR)

      // … while its heading still shows whole
      const heading = column(page, 'Won').getByRole('heading', { name: /Won/ })
      expect(await heading.evaluate((h) => h.scrollWidth <= h.clientWidth)).toBe(true)
    }
  )

  test(
    'APP-KANBAN-COLUMN-SIZING-008: on a board that scrolls sideways, a card held over a column that shows whole lands in that column, and one held at the edge brings the next column into view',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a six-stage filling pipeline whose cards can be dragged, one deal per stage
      await startServerWithSchema(draggablePipeline)
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
      await executeQuery(SEED)

      // WHEN: a card is held over the last column that shows whole, another at the board's edge
      // THEN: the first lands where it was held, and the second reaches the column that was cut off
      await expectAVisibleColumnToHoldStill(page)
      await expectTheEdgeToBringTheNextColumn(page)
    }
  )

  test(
    'APP-KANBAN-COLUMN-SIZING-REGRESSION:a pipeline fills a desktop board with narrow closing columns and keeps fixed columns on a phone',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn, createAuthenticatedAdmin, executeQuery }) => {
      // Each step re-boots the configuration its @spec test declares.
      await test.step('APP-KANBAN-COLUMN-SIZING-001: with columnSizing fill, six columns share a desktop board and none runs past its right edge', async () => {
        // GIVEN: a six-stage pipeline whose columns fill the board, one deal per stage
        await startServerWithSchema(pipelineApp({ columnSizing: 'fill' }))
        await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
        await executeQuery(SEED)

        // WHEN: the board is read on a 1280px-wide screen
        await page.setViewportSize({ width: 1280, height: 800 })
        await page.goto('/pipeline')
        await expect(column(page, 'Lost')).toContainText('Fonderie Roux')

        // THEN: the last column ends inside the board — no sideways scroll is needed
        const board = await box(page.locator(KANBAN))
        const last = await box(column(page, 'Lost'))
        expect(last.x + last.width).toBeLessThanOrEqual(board.x + board.width + 1)

        // AND: the columns share the width evenly (within 2px of one another)
        const widths = await Promise.all(
          STAGES.map(async (stage) => (await box(column(page, stage))).width)
        )
        expect(Math.max(...widths) - Math.min(...widths)).toBeLessThanOrEqual(2)
      })

      // 004 and 005 read the same filling board the first step booted and seeded.
      await test.step('APP-KANBAN-COLUMN-SIZING-004: on a board too narrow for its filling columns, each keeps a readable 12rem and the board scrolls sideways instead of the page', async () => {
        await expectReadableFloorAt768(page)
      })

      await test.step('APP-KANBAN-COLUMN-SIZING-005: a board whose columns run past its right edge shows the end-edge shadow until it is scrolled to the end, and a board that fits never shows it', async () => {
        await expectEndEdgeFollowsClipping(page)
      })

      await test.step('APP-KANBAN-COLUMN-SIZING-002: a column named in columnWidths keeps exactly that width from md up, and the others share the rest', async () => {
        // GIVEN: a filling pipeline whose closing columns are 6rem wide
        await startServerWithSchema(
          pipelineApp({ columnSizing: 'fill', columnWidths: { Won: '6rem', Lost: '6rem' } })
        )
        // The re-boot keeps this test's database: sign the first step's admin back in.
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
        // SEED is already in the database the first step seeded.

        // WHEN: the board is read on a 1280px-wide screen
        await page.setViewportSize({ width: 1280, height: 800 })
        await page.goto('/pipeline')
        await expect(column(page, 'Won')).toContainText('Éditions Laurent')

        // THEN: Won and Lost are 96px wide (6rem at the 16px root size)
        expect((await box(column(page, 'Won'))).width).toBeCloseTo(96, 0)
        expect((await box(column(page, 'Lost'))).width).toBeCloseTo(96, 0)

        // AND: the four open stages are wider than the closing ones, and equal to each other
        const open = await Promise.all(
          ['Lead', 'Qualified', 'Proposal', 'Negotiation'].map(
            async (stage) => (await box(column(page, stage))).width
          )
        )
        expect(Math.min(...open)).toBeGreaterThan(96)
        expect(Math.max(...open) - Math.min(...open)).toBeLessThanOrEqual(2)
      })

      await test.step('APP-KANBAN-COLUMN-SIZING-003: below md the columns keep their fixed width whatever the sizing, and the board scrolls sideways', async () => {
        // GIVEN: the same filling pipeline with 6rem closing columns
        await startServerWithSchema(
          pipelineApp({ columnSizing: 'fill', columnWidths: { Won: '6rem', Lost: '6rem' } }),
          { reuseIfSame: true }
        )
        // The re-boot keeps this test's database: sign the first step's admin back in.
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
        // SEED is already in the database the first step seeded.

        // WHEN: the board is read on a 390px-wide phone
        await page.setViewportSize({ width: 390, height: 844 })
        await page.goto('/pipeline')
        await expect(column(page, 'Lead')).toContainText('Atelier Morin')

        // THEN: the Won column is as wide as the Lead column — the 6rem applies from md up only
        const lead = await box(column(page, 'Lead'))
        const won = await box(column(page, 'Won'))
        expect(Math.abs(won.width - lead.width)).toBeLessThanOrEqual(1)
        expect(won.width).toBeGreaterThan(96)

        // AND: the six columns run past the screen, so the board scrolls sideways
        const last = await box(column(page, 'Lost'))
        expect(last.x + last.width).toBeGreaterThan(390)
      })

      await test.step('APP-KANBAN-COLUMN-SIZING-006: with columnSizing fill, a folded column takes the width of its heading and the open columns share the rest, until it is expanded', async () => {
        // GIVEN: a six-stage filling pipeline whose closing stages, Won and Lost, start folded
        await startServerWithSchema(
          pipelineApp({ columnSizing: 'fill', collapsed: ['Won', 'Lost'] })
        )
        // The re-boot keeps this test's database: sign the first step's admin back in.
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
        // SEED is already in the database the first step seeded.

        // WHEN: the board is read on a 1280px-wide screen
        await page.setViewportSize({ width: 1280, height: 800 })
        await page.goto('/pipeline')
        await expect(column(page, 'Lead')).toContainText('Atelier Morin')
        const wonToggle = column(page, 'Won').locator('[aria-expanded]')
        await expect(wonToggle).toHaveAttribute('aria-expanded', 'false')

        // THEN: each folded column is narrower than the readable 12rem an open one keeps …
        const won = await box(column(page, 'Won'))
        const lost = await box(column(page, 'Lost'))
        expect(won.width).toBeLessThan(READABLE_FLOOR)
        expect(lost.width).toBeLessThan(READABLE_FLOOR)

        // … while its heading still shows whole
        const heading = column(page, 'Won').getByRole('heading', { name: /Won/ })
        expect(await heading.evaluate((h) => h.scrollWidth <= h.clientWidth)).toBe(true)

        // AND: the four open stages share the width the folds gave up
        const board = await box(page.locator(KANBAN))
        const open = await Promise.all(
          ['Lead', 'Qualified', 'Proposal', 'Negotiation'].map(
            async (stage) => (await box(column(page, stage))).width
          )
        )
        expect(Math.min(...open)).toBeGreaterThan(board.width / 6 + 20)
        expect(Math.max(...open) - Math.min(...open)).toBeLessThanOrEqual(2)
        expect(lost.x + lost.width).toBeLessThanOrEqual(board.x + board.width + 1)

        // WHEN: the reader expands Won
        await wonToggle.click()
        await expect(wonToggle).toHaveAttribute('aria-expanded', 'true')
        await expect(column(page, 'Won')).toContainText('Éditions Laurent')

        // THEN: Won takes an open column's share again
        const lead = await box(column(page, 'Lead'))
        const expanded = await box(column(page, 'Won'))
        expect(Math.abs(expanded.width - lead.width)).toBeLessThanOrEqual(2)
      })

      await test.step('APP-KANBAN-COLUMN-SIZING-007: below md a folded column takes the width of its heading, while the open columns keep their fixed width', async () => {
        // GIVEN: the same filling pipeline whose closing stages, Won and Lost, start folded
        await startServerWithSchema(
          pipelineApp({ columnSizing: 'fill', collapsed: ['Won', 'Lost'] }),
          { reuseIfSame: true }
        )
        // The re-boot keeps this test's database: sign the first step's admin back in.
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

        // WHEN: the board is read on a 390px-wide phone
        await page.setViewportSize({ width: 390, height: 844 })
        await page.goto('/pipeline')
        await expect(column(page, 'Lead')).toContainText('Atelier Morin')
        await expect(column(page, 'Won').locator('[aria-expanded]')).toHaveAttribute(
          'aria-expanded',
          'false'
        )

        // THEN: an open column keeps the fixed phone width
        expect((await box(column(page, 'Lead'))).width).toBeGreaterThan(READABLE_FLOOR)

        // AND: each folded column is narrower than the readable 12rem, its heading whole
        expect((await box(column(page, 'Won'))).width).toBeLessThan(READABLE_FLOOR)
        expect((await box(column(page, 'Lost'))).width).toBeLessThan(READABLE_FLOOR)
        const heading = column(page, 'Won').getByRole('heading', { name: /Won/ })
        expect(await heading.evaluate((h) => h.scrollWidth <= h.clientWidth)).toBe(true)
      })

      // Last, because it moves two deals of the seed the steps above read.
      await test.step('APP-KANBAN-COLUMN-SIZING-008: on a board that scrolls sideways, a card held over a column that shows whole lands in that column, and one held at the edge brings the next column into view', async () => {
        // GIVEN: the same filling pipeline, its cards draggable
        await startServerWithSchema(draggablePipeline)
        // The re-boot keeps this test's database: sign the first step's admin back in.
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

        // WHEN: a card is held over the last column that shows whole, another at the board's edge
        // THEN: the first lands where it was held, and the second reaches the column that was cut off
        await expectAVisibleColumnToHoldStill(page)
        await expectTheEdgeToBringTheNextColumn(page)
      })
    }
  )
})
