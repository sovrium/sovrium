/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { Locator, Page, Route } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for WHEN an island mounts
 *
 * Source story: docs/user-stories/as-developer/pages/interactivity/island-mount-timing.md
 *   → US-PAGES-INTERACTIVITY-ISLAND-MOUNT-TIMING
 * Source: src/presentation/islands/island-client.tsx (`mountIslandsWithin`)
 *
 * A page should not pay the JavaScript of a chart nobody scrolled to and of a chat nobody opened.
 * An island mounts when it can be seen or used, and a reader must not be able to tell the
 * difference once it is.
 *
 * The oracle is the host's own `data-island-mounted` flag, the mark the mounter
 * sets, read against a positive control on the same page: an island above the
 * fold that has reached `data-island-ready`, so "not mounted" can never mean
 * "the mounter has not run yet". Script fetches are counted by resource type
 * and never by chunk name: chunk names differ between source and the binary.
 *
 * `-001` and `-004` are guards: a closed `tabs` panel carries its markup as a prop, so nothing in
 * it is in the page to mount, and typed text survives a late start. They guard `-002`, `-003` and
 * `-005`.
 */

const FULL_ACCESS = { read: 'all', create: 'all', update: 'all', delete: 'all' } as const

const INVOICES_TABLE = {
  id: 1,
  name: 'invoices',
  permissions: FULL_ACCESS,
  fields: [
    { id: 1, name: 'reference', type: 'single-line-text' as const },
    { id: 2, name: 'amount', type: 'number' as const },
  ],
}

const SEED_INVOICES =
  "INSERT INTO invoices (reference, amount) VALUES ('INV-0142', 1200), ('INV-0143', 800)"

/** The tile that proves the mounter has run: always in the first screen. */
const ABOVE_THE_FOLD = {
  type: 'kpi' as const,
  label: 'Invoices issued',
  dataSource: { table: 'invoices' },
  kpiAggregate: { function: 'count' as const },
  props: { className: 'tile-above' },
}

/** Taller than any viewport a test uses. */
const TALL_SPACER = {
  type: 'container' as const,
  props: { className: 'h-[3000px]' },
  children: [{ type: 'text' as const, element: 'p' as const, content: 'Quarterly commentary' }],
}

const tileBelow = {
  type: 'kpi' as const,
  label: 'Total billed',
  dataSource: { table: 'invoices' },
  kpiAggregate: { function: 'sum' as const, field: 'amount' },
  props: { className: 'tile-below' },
}

const meta = (title: string) => ({ lang: 'en-US', title, description: `${title} page` })

/** The page of the below-the-fold criteria: one tile on screen, one far below it. */
const BELOW_THE_FOLD_APP = {
  name: 'island-below-the-fold',
  tables: [INVOICES_TABLE],
  pages: [
    {
      name: 'report',
      path: '/report',
      meta: meta('Report'),
      components: [ABOVE_THE_FOLD, TALL_SPACER, tileBelow],
    },
  ],
}

/** A tab set whose closed panel holds a tile, and one whose open panel holds another. */
const TABBED_APP = {
  name: 'island-in-a-closed-tab',
  tables: [INVOICES_TABLE],
  pages: [
    {
      name: 'report',
      path: '/report',
      meta: meta('Report'),
      components: [
        ABOVE_THE_FOLD,
        {
          type: 'tabs' as const,
          defaultTab: 'summary',
          panels: [
            { id: 'summary', label: 'Summary' },
            { id: 'totals', label: 'Totals' },
          ],
          children: [
            {
              type: 'text' as const,
              element: 'p' as const,
              content: 'Two invoices are open this month.',
            },
            { type: 'container' as const, children: [tileBelow] },
          ],
        },
      ],
    },
  ],
}

/** A chat panel on the first screen, beside a tile. */
const CHAT_APP = {
  name: 'island-chat-on-demand',
  tables: [INVOICES_TABLE],
  pages: [
    {
      name: 'assistant',
      path: '/assistant',
      meta: meta('Assistant'),
      components: [ABOVE_THE_FOLD, { type: 'ai-chat' as const }],
    },
  ],
}

/** A search box far below the fold, which a reader can reach before the page starts. */
const LATE_SEARCH_APP = {
  name: 'island-pending-input',
  tables: [INVOICES_TABLE],
  pages: [
    {
      name: 'capture',
      path: '/capture',
      meta: meta('Capture'),
      components: [
        TALL_SPACER,
        {
          type: 'search-input' as const,
          placeholder: 'Search invoices',
          publishes: { bindTo: 'register', param: 'q' },
        },
        {
          type: 'table' as const,
          dataSource: { table: 'invoices', bindTo: 'register', sharedFilter: {} },
          columns: [{ field: 'reference', label: 'Reference' }],
        },
      ],
    },
  ],
}

/** The starter prompt the reader picks, and the question she types herself. */
const PICKED_PROMPT = 'Which invoices are still unpaid?'
const TYPED_QUESTION = 'Show the invoices over 1,000'

/** A quiet chat on the first screen, beside a tile, offering two starter prompts. */
const CHAT_WITH_PROMPTS_APP = {
  name: 'island-chat-first-action',
  tables: [INVOICES_TABLE],
  pages: [
    {
      name: 'assistant',
      path: '/assistant',
      meta: meta('Assistant'),
      components: [
        ABOVE_THE_FOLD,
        {
          type: 'ai-chat' as const,
          props: { suggestions: [PICKED_PROMPT, 'What did we bill this month?'] },
        },
      ],
    },
  ],
}

/** Two pages behind a sidebar: moving between them is a client-side swap. */
const NAVIGATION_APP = {
  name: 'island-after-client-navigation',
  tables: [INVOICES_TABLE],
  pages: [
    {
      name: 'home',
      path: '/home',
      meta: meta('Home'),
      components: [
        {
          type: 'sidebar' as const,
          props: { id: 'app-sidebar' },
          groups: [
            {
              label: 'Workspace',
              items: [
                { label: 'Home', href: '/home' },
                { label: 'Report', href: '/report' },
              ],
            },
          ],
        },
        ABOVE_THE_FOLD,
      ],
    },
    {
      name: 'report',
      path: '/report',
      meta: meta('Report'),
      components: [
        {
          type: 'sidebar' as const,
          props: { id: 'app-sidebar' },
          groups: [
            {
              label: 'Workspace',
              items: [
                { label: 'Home', href: '/home' },
                { label: 'Report', href: '/report' },
              ],
            },
          ],
        },
        ABOVE_THE_FOLD,
        TALL_SPACER,
        tileBelow,
      ],
    },
  ],
}

/** The invoices register far below the fold: a table of every invoice. */
const REGISTER_BELOW = {
  type: 'table' as const,
  dataSource: { table: 'invoices' },
  columns: [
    { field: 'reference', label: 'Reference' },
    { field: 'amount', label: 'Amount' },
  ],
}

/** The same invoices far below the fold, as a list of their references. */
const LIST_BELOW = {
  type: 'list' as const,
  dataSource: { table: 'invoices' },
  listDisplay: { itemTemplate: { title: '$record.reference' } },
}

/**
 * A report whose tile, register and list all sit far below the fold: what
 * find-in-page and a print must reach before the reader scrolls (`-010`, `-011`).
 */
const READABLE_BELOW_APP = {
  name: 'island-readable-below-the-fold',
  tables: [INVOICES_TABLE],
  pages: [
    {
      name: 'report',
      path: '/report',
      meta: meta('Report'),
      components: [ABOVE_THE_FOLD, TALL_SPACER, tileBelow, REGISTER_BELOW, LIST_BELOW],
    },
  ],
}

/** The same register over invoices only a signed-in visitor may read (`-012`). */
const GATED_REGISTER_APP = {
  name: 'island-readable-for-its-reader-only',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      ...INVOICES_TABLE,
      permissions: {
        read: 'authenticated',
        create: 'authenticated',
        update: 'authenticated',
        delete: 'authenticated',
      } as const,
    },
  ],
  pages: [
    {
      name: 'report',
      path: '/report',
      meta: meta('Report'),
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Billing report' },
        TALL_SPACER,
        REGISTER_BELOW,
      ],
    },
  ],
}

/** A report whose bar chart of the invoices, by reference, sits far below the fold (`-013`). */
const CHART_BELOW_APP = {
  name: 'island-chart-below-the-fold',
  tables: [INVOICES_TABLE],
  pages: [
    {
      name: 'report',
      path: '/report',
      meta: meta('Report'),
      components: [
        ABOVE_THE_FOLD,
        TALL_SPACER,
        {
          type: 'chart' as const,
          props: { 'aria-label': 'Billed per invoice' },
          dataSource: { table: 'invoices' },
          chartType: 'bar' as const,
          xAxis: { field: 'reference' },
          series: [{ field: 'amount', label: 'Amount' }],
        },
      ],
    },
  ],
}

/**
 * A report whose body scrolls inside its own panel, as a shell as tall as the
 * window does, with the invoices list far down that panel (`-014`). The window
 * itself never scrolls: only the panel does. A list is drawn by the server at
 * any depth, so it waits to be seen there as it does at the top of a page.
 */
const SCROLLING_PANEL_APP = {
  name: 'island-in-a-scrolling-panel',
  tables: [INVOICES_TABLE],
  pages: [
    {
      name: 'report',
      path: '/report',
      meta: meta('Report'),
      components: [
        ABOVE_THE_FOLD,
        {
          type: 'container' as const,
          props: { className: 'report-panel h-[400px] overflow-y-auto' },
          children: [TALL_SPACER, LIST_BELOW],
        },
      ],
    },
  ],
}

/**
 * The gap, in CSS pixels, between the top of the list and the visible bottom
 * edge of the report panel, after scrolling that panel so the gap is about
 * `px` (or, with no `px`, as it stands). The window never moves.
 */
const listGapBelowPanel = (page: Page, px?: number): Promise<number> =>
  page.evaluate((wanted) => {
    const panel = document.querySelector<HTMLElement>('.report-panel')!
    const list = document.querySelector<HTMLElement>('[data-island="list"]')!
    const gap = (): number =>
      list.getBoundingClientRect().top - panel.getBoundingClientRect().bottom
    if (wanted !== undefined) panel.scrollTop += gap() - wanted
    return gap()
  }, px)

/** The host of the first island of `type` on the page, mounted or not. */
const hostOf = (page: Page, type: 'table' | 'list' | 'chart'): Locator =>
  page.locator(`[data-island="${type}"]`).first()

/**
 * Whether the browser's own find-in-page reaches `text` in what the page
 * renders: `window.find` searches the rendered text as Ctrl+F does, never an
 * attribute or a script's props. A match moves the selection, and may scroll
 * to it, so it is asked last.
 */
const pageFinds = (page: Page, text: string): Promise<boolean> =>
  page.evaluate(
    (needle) => (window as unknown as { find: (search: string) => boolean }).find(needle),
    text
  )

/** Hold every records read from now on, answering none, so only the served page can carry data. */
async function holdRecordReads(page: Page): Promise<void> {
  await page.route(/\/api\/tables\//, () => undefined)
}

const tileHost = (page: Page, marker: 'tile-above' | 'tile-below'): Locator =>
  page.locator(`[data-island="kpi"].${marker}`)

/** Hold back the island entry, so a page stays as served until `release`. */
async function holdIslandEntry(
  page: Page
): Promise<{ readonly held: () => number; readonly release: () => Promise<void> }> {
  const pattern = /\/assets\/islands\/island-(?:client|entry)[^/]*\.js(\?|$)/
  const held: Route[] = []
  await page.route(pattern, (route) => {
    held.push(route)
  })
  return {
    held: () => held.length,
    release: async () => {
      await page.unroute(pattern)
      await Promise.all(held.map((route) => route.continue().catch(() => undefined)))
    },
  }
}

/**
 * Hold back every island chunk from now on, so an island woken after the first
 * screen started stays server markup until `release`.
 */
async function holdIslandChunks(
  page: Page
): Promise<{ readonly held: () => number; readonly release: () => Promise<void> }> {
  const pattern = /\/assets\/islands\//
  const held: Route[] = []
  await page.route(pattern, (route) => {
    held.push(route)
  })
  return {
    held: () => held.length,
    release: async () => {
      await page.unroute(pattern)
      await Promise.all(held.map((route) => route.continue().catch(() => undefined)))
    },
  }
}

/**
 * Record the message of every chat turn the page sends, answering each with a
 * refusal: what is under test is how many turns leave, and with which words.
 */
async function recordChatTurns(page: Page): Promise<readonly string[]> {
  const turns: string[] = []
  await page.route('**/api/ai/chat/stream', async (route) => {
    const body = route.request().postDataJSON() as { readonly message?: string } | null
    turns.push(body?.message ?? '')
    await route.fulfill({ status: 503, contentType: 'application/json', body: '{}' })
  })
  return turns
}

/** Count every click that reaches a starter prompt, as the page's own listeners would see it. */
async function countPromptClicks(page: Page): Promise<() => Promise<number>> {
  await page.evaluate(() => {
    const counted = window as unknown as { promptClicks: number }
    counted.promptClicks = 0
    document.addEventListener('click', (event) => {
      if ((event.target as Element | null)?.closest('[data-testid="chat-suggestion"]')) {
        counted.promptClicks += 1
      }
    })
  })
  return () => page.evaluate(() => (window as unknown as { promptClicks: number }).promptClicks)
}

/**
 * Put `text` in the quiet chat's composer and give it the caret without using
 * the chat: no input event, and the one focus the caret move sends is kept
 * from the page, so the Enter pressed next is the first use the chat sees.
 */
async function fillComposerUnused(composer: Locator, text: string): Promise<void> {
  await composer.evaluate((field, value) => {
    window.addEventListener('focusin', (event) => event.stopImmediatePropagation(), {
      capture: true,
      once: true,
    })
    ;(field as HTMLTextAreaElement).focus()
    ;(field as HTMLTextAreaElement).value = value
  }, text)
}

/** The positive control: the mounter has run, and the first tile has its figure. */
const expectFirstScreenStarted = async (page: Page): Promise<void> => {
  await waitForIslandReady(page, '[data-island="kpi"].tile-above')
  await expect(tileHost(page, 'tile-above')).toContainText('2')
}

/**
 * The tile below the fold is live and shows its figure, the page never having
 * moved. `waitForIslandReady` scrolls to its island, and a scroll is exactly
 * what wakes one, so it cannot be the reader of a wake that comes from elsewhere.
 */
const expectTileBelowLiveWithoutScrolling = async (page: Page): Promise<void> => {
  await expect(page.locator('[data-island="kpi"].tile-below[data-island-ready]')).toHaveCount(1)
  await expect(tileHost(page, 'tile-below')).toContainText('2,000')
  expect(await page.evaluate(() => window.scrollY)).toBe(0)
}

/** How many scripts the page has fetched so far, whatever they are called. */
const scriptsFetched = (page: Page): Promise<number> =>
  page.evaluate(
    () =>
      performance
        .getEntriesByType('resource')
        .filter((entry) => (entry as PerformanceResourceTiming).initiatorType === 'script').length
  )

test.describe('US-PAGES-INTERACTIVITY-ISLAND-MOUNT-TIMING: An island mounts when it can be seen or used', () => {
  test(
    'APP-PAGES-ISLAND-MOUNT-001: an island inside a closed tab panel does not mount until its tab is activated',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a report whose Totals tab, closed on arrival, holds a tile
      await startServerWithSchema(TABBED_APP)
      await executeQuery(SEED_INVOICES)

      // WHEN: the page has loaded and its first screen has started
      await page.goto('/report')
      await expectFirstScreenStarted(page)
      await waitForIslandReady(page, '[data-island="tabs"]')

      // THEN: the tile in the closed panel is not mounted
      await expect(page.locator('[data-island="kpi"].tile-below[data-island-mounted]')).toHaveCount(
        0
      )

      // WHEN: the reader opens the tab
      await page.getByRole('tab', { name: 'Totals' }).click()

      // THEN: the tile mounts and renders its figure, as it always did
      await waitForIslandReady(page, '[data-island="kpi"].tile-below')
      await expect(tileHost(page, 'tile-below')).toContainText('2,000')
    }
  )

  test(
    'APP-PAGES-ISLAND-MOUNT-002: an island below the fold mounts when it scrolls into view',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a report with one tile on screen and one far below the fold
      await startServerWithSchema(BELOW_THE_FOLD_APP)
      await executeQuery(SEED_INVOICES)

      // WHEN: the first screen has started and the reader has not scrolled
      await page.goto('/report')
      await expectFirstScreenStarted(page)

      // THEN: the tile below the fold is in the page, and not mounted
      await expect(tileHost(page, 'tile-below')).toHaveCount(1)
      await expect(page.locator('[data-island="kpi"].tile-below[data-island-mounted]')).toHaveCount(
        0
      )

      // WHEN: the reader scrolls down to it
      await tileHost(page, 'tile-below').scrollIntoViewIfNeeded()

      // THEN: it mounts and renders its figure
      await waitForIslandReady(page, '[data-island="kpi"].tile-below')
      await expect(tileHost(page, 'tile-below')).toContainText('2,000')
    }
  )

  test(
    'APP-PAGES-ISLAND-MOUNT-003: the AI chat fetches and mounts nothing until its composer is used',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an assistant page, its chat panel on the first screen
      await startServerWithSchema(CHAT_APP)
      await executeQuery(SEED_INVOICES)

      // WHEN: the page has loaded and its first screen has started
      await page.goto('/assistant')
      await expectFirstScreenStarted(page)
      await page.waitForLoadState('load')

      // THEN: the panel is drawn, and its island is not mounted
      const chat = page.locator('[data-island="ai-chat"]')
      await expect(chat).toHaveCount(1)
      await expect(page.locator('[data-island="ai-chat"][data-island-mounted]')).toHaveCount(0)
      const fetchedOnLoad = await scriptsFetched(page)

      // WHEN: the reader puts the caret in the composer
      await chat.getByRole('textbox').focus()

      // THEN: the chat's code arrives only now, and the island mounts
      await expect.poll(() => scriptsFetched(page)).toBeGreaterThan(fetchedOnLoad)
      await waitForIslandReady(page, '[data-island="ai-chat"]')

      // AND: the composer the reader chose still has the caret
      await expect(chat.getByRole('textbox')).toBeFocused()
    }
  )

  test(
    'APP-PAGES-ISLAND-MOUNT-004: text typed into a server-rendered field below the fold survives the mount',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a search box far below the fold, on a connection that holds back
      // the island entry, so the field the reader meets is the served one
      await startServerWithSchema(LATE_SEARCH_APP)
      const entry = await holdIslandEntry(page)
      await page.goto('/capture', { waitUntil: 'commit' })
      const field = page.getByPlaceholder('Search invoices')
      await expect(field).toBeAttached()
      await expect.poll(entry.held, { timeout: 10_000 }).toBeGreaterThan(0)
      await expect(page.locator('[data-island-ready]')).toHaveCount(0)

      // WHEN: the reader scrolls there and types before anything has started
      await field.click()
      await page.keyboard.type('INV-0142')

      // AND: the entry arrives
      await entry.release()

      // THEN: the box starts with the text still in it, and the caret
      await waitForIslandReady(page)
      await expect(page.getByPlaceholder('Search invoices')).toHaveValue('INV-0142')
      await expect(page.getByPlaceholder('Search invoices')).toBeFocused()
    }
  )

  test(
    'APP-PAGES-ISLAND-MOUNT-005: a page reached by client-side navigation mounts its below-the-fold island on scroll too',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: two pages behind a sidebar, the second with a tile below the fold
      await startServerWithSchema(NAVIGATION_APP)
      await executeQuery(SEED_INVOICES)
      await page.goto('/home')
      await expectFirstScreenStarted(page)

      // WHEN: the reader moves to the report through the sidebar
      await page.evaluate(() => Object.assign(window, { sameDocument: true }))
      await page.getByRole('link', { name: 'Report' }).click()
      await expect(page).toHaveURL('/report')
      await expect(tileHost(page, 'tile-below')).toHaveCount(1)
      await waitForIslandReady(page, '[data-island="kpi"].tile-above')

      // THEN: it was a client-side swap, and the tile below the fold waits
      expect(await page.evaluate(() => 'sameDocument' in window)).toBe(true)
      await expect(page.locator('[data-island="kpi"].tile-below[data-island-mounted]')).toHaveCount(
        0
      )

      // WHEN: the reader scrolls down to it
      await tileHost(page, 'tile-below').scrollIntoViewIfNeeded()

      // THEN: it mounts
      await waitForIslandReady(page, '[data-island="kpi"].tile-below')
      await expect(tileHost(page, 'tile-below')).toContainText('2,000')
    }
  )

  test(
    'APP-PAGES-ISLAND-MOUNT-006: a suggestion picked or an Enter pressed in a quiet AI chat before it is live is acted on once when it mounts',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an assistant page whose quiet chat offers two starter prompts,
      // opened on a connection that holds back the chat's code once the first
      // screen has started, so the chat the reader meets is the served one
      await startServerWithSchema(CHAT_WITH_PROMPTS_APP)
      await executeQuery(SEED_INVOICES)
      const turns = await recordChatTurns(page)
      await page.goto('/assistant')
      await expectFirstScreenStarted(page)
      const chat = page.locator('[data-island="ai-chat"]')
      const composer = chat.getByRole('textbox')
      await expect(page.locator('[data-island="ai-chat"][data-island-mounted]')).toHaveCount(0)
      let chunks = await holdIslandChunks(page)

      // WHEN: the reader picks a starter prompt before the chat is live
      await chat.getByRole('button', { name: PICKED_PROMPT, exact: true }).click()
      await expect.poll(chunks.held, { timeout: 10_000 }).toBeGreaterThan(0)
      await expect(page.locator('[data-island="ai-chat"][data-island-ready]')).toHaveCount(0)

      // AND: the chat's code arrives
      await chunks.release()

      // THEN: the pick is acted on once the chat is live: the composer holds
      // the prompt and the caret, and nothing has been sent
      await waitForIslandReady(page, '[data-island="ai-chat"]')
      await expect(composer).toHaveValue(PICKED_PROMPT)
      await expect(composer).toBeFocused()
      expect(turns).toEqual([])

      // GIVEN: the same page opened afresh, the chat's code held back again
      await page.goto('/assistant')
      await expectFirstScreenStarted(page)
      chunks = await holdIslandChunks(page)

      // WHEN: the reader types a question and presses Enter before it is live
      await composer.click()
      await page.keyboard.type(TYPED_QUESTION)
      await page.keyboard.press('Enter')
      await expect.poll(chunks.held, { timeout: 10_000 }).toBeGreaterThan(0)
      await expect(page.locator('[data-island="ai-chat"][data-island-ready]')).toHaveCount(0)
      expect(turns).toEqual([])

      // AND: the chat's code arrives
      await chunks.release()

      // THEN: exactly one message leaves, carrying the typed words
      await waitForIslandReady(page, '[data-island="ai-chat"]')
      await expect.poll(() => turns.length).toBe(1)
      expect(turns).toEqual([TYPED_QUESTION])
      await expect(composer).toHaveValue('')
      expect(turns).toEqual([TYPED_QUESTION])
    }
  )

  test(
    'APP-PAGES-ISLAND-MOUNT-007: a press held for a quiet AI chat whose code never arrives is let through once after the hold window, and the next press passes straight through',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the assistant page, opened on a connection that never answers
      // the chat's code once the first screen has started (never answered,
      // not refused: a refused chunk reloads the page instead)
      await startServerWithSchema(CHAT_WITH_PROMPTS_APP)
      await executeQuery(SEED_INVOICES)
      await page.goto('/assistant')
      await expectFirstScreenStarted(page)
      const promptClicks = await countPromptClicks(page)
      const chunks = await holdIslandChunks(page)
      const prompt = page
        .locator('[data-island="ai-chat"]')
        .getByRole('button', { name: PICKED_PROMPT, exact: true })

      // WHEN: the reader picks a starter prompt
      await prompt.click()
      await expect.poll(chunks.held, { timeout: 10_000 }).toBeGreaterThan(0)

      // THEN: the press is held while the chat's code is awaited
      expect(await promptClicks()).toBe(0)
      await expect(page.locator('[data-island="ai-chat"][data-island-ready]')).toHaveCount(0)

      // AND: once the hold window has passed, it is let through, exactly once
      await expect.poll(promptClicks, { timeout: 15_000 }).toBe(1)
      await page.waitForTimeout(1500)
      expect(await promptClicks()).toBe(1)

      // WHEN: the reader presses the prompt again
      await prompt.click()

      // THEN: nothing holds it any more
      await expect.poll(promptClicks, { timeout: 2000 }).toBe(2)
    }
  )

  test(
    'APP-PAGES-ISLAND-MOUNT-008: an Enter that itself wakes a quiet AI chat is held and replayed once, sending exactly one message',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the assistant page, its quiet chat holding a typed question
      // that has not yet used the chat in any way
      await startServerWithSchema(CHAT_WITH_PROMPTS_APP)
      await executeQuery(SEED_INVOICES)
      const turns = await recordChatTurns(page)
      await page.goto('/assistant')
      await expectFirstScreenStarted(page)
      await page.waitForLoadState('load')
      const composer = page.locator('[data-island="ai-chat"]').getByRole('textbox')
      await fillComposerUnused(composer, TYPED_QUESTION)
      await expect(page.locator('[data-island="ai-chat"][data-island-mounted]')).toHaveCount(0)

      // WHEN: the reader presses Enter, the first use the chat sees
      await page.keyboard.press('Enter')

      // THEN: the chat wakes, and the Enter sends the question exactly once
      await waitForIslandReady(page, '[data-island="ai-chat"]')
      await expect.poll(() => turns.length).toBe(1)
      expect(turns).toEqual([TYPED_QUESTION])

      // AND: still once, a moment later
      await page.waitForTimeout(1500)
      expect(turns).toEqual([TYPED_QUESTION])
    }
  )

  test(
    'APP-PAGES-ISLAND-MOUNT-009: printing a page mounts every island still waiting below the fold',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a report whose tile far below the fold is still waiting
      await startServerWithSchema(BELOW_THE_FOLD_APP)
      await executeQuery(SEED_INVOICES)
      await page.goto('/report')
      await expectFirstScreenStarted(page)
      await expect(page.locator('[data-island="kpi"].tile-below[data-island-mounted]')).toHaveCount(
        0
      )

      // WHEN: the browser announces a print, the reader not having scrolled
      await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')))

      // THEN: the tile mounts and renders its figure, and the page has not moved
      await expectTileBelowLiveWithoutScrolling(page)
    }
  )

  test(
    'APP-PAGES-ISLAND-MOUNT-010: a KPI, a table and a list far below the fold show their figures and rows in the served page, so find-in-page reaches them before the reader scrolls',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a report whose billed total, invoice register and invoice list
      // all sit far below the fold, over two invoices of 1,200 and 800
      await startServerWithSchema(READABLE_BELOW_APP)
      await executeQuery(SEED_INVOICES)

      // WHEN: the page has loaded and its first screen has started, the
      // reader not having scrolled
      await page.goto('/report')
      await expectFirstScreenStarted(page)

      // THEN: none of the three is mounted yet: the lazy mount stays
      await expect(page.locator('[data-island="kpi"].tile-below[data-island-mounted]')).toHaveCount(
        0
      )
      await expect(page.locator('[data-island="table"][data-island-mounted]')).toHaveCount(0)
      await expect(page.locator('[data-island="list"][data-island-mounted]')).toHaveCount(0)

      // AND: each already shows what a reader would read in it, drawn by the server
      await expect(tileHost(page, 'tile-below')).toContainText('2,000', { useInnerText: true })
      for (const reference of ['INV-0142', 'INV-0143']) {
        await expect(hostOf(page, 'table')).toContainText(reference, { useInnerText: true })
        await expect(hostOf(page, 'list')).toContainText(reference, { useInnerText: true })
      }
      expect(await page.evaluate(() => window.scrollY)).toBe(0)

      // WHEN: the reader searches the page for the total, then for an invoice
      // THEN: the browser's find reaches both
      expect(await pageFinds(page, '2,000')).toBe(true)
      expect(await pageFinds(page, 'INV-0143')).toBe(true)
    }
  )

  test(
    'APP-PAGES-ISLAND-MOUNT-011: a print started at once shows the data of every component below the fold, even while its reads have not answered',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the same report, its three components below the fold still waiting
      await startServerWithSchema(READABLE_BELOW_APP)
      await executeQuery(SEED_INVOICES)
      await page.goto('/report')
      await expectFirstScreenStarted(page)
      await expect(page.locator('[data-island="table"][data-island-mounted]')).toHaveCount(0)

      // AND: from now on no records read answers, as on a slow connection
      await holdRecordReads(page)

      // WHEN: the reader starts a print at once, without scrolling
      await page.emulateMedia({ media: 'print' })
      await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')))

      // THEN: the print wakes the three components, as it already did
      await expect(page.locator('[data-island="kpi"].tile-below[data-island-mounted]')).toHaveCount(
        1
      )
      await expect(page.locator('[data-island="table"][data-island-mounted]')).toHaveCount(1)
      await expect(page.locator('[data-island="list"][data-island-mounted]')).toHaveCount(1)

      // AND: what the paper would carry is their data, not a loading state:
      // nothing the server drew is wiped while a read is still out
      await expect(tileHost(page, 'tile-below')).toContainText('2,000', { useInnerText: true })
      for (const reference of ['INV-0142', 'INV-0143']) {
        await expect(hostOf(page, 'table')).toContainText(reference, { useInnerText: true })
        await expect(hostOf(page, 'list')).toContainText(reference, { useInnerText: true })
      }
      expect(await page.evaluate(() => window.scrollY)).toBe(0)
    }
  )

  test(
    'APP-PAGES-ISLAND-MOUNT-012: the rows a component draws on the server are its reader’s only: a visitor who may not read the table receives none of them in the page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: a billing report whose invoice register, far below the fold,
      // reads a table only a signed-in visitor may read
      await startServerWithSchema(GATED_REGISTER_APP)
      await executeQuery(SEED_INVOICES)

      // WHEN: an anonymous visitor asks for the page
      const anonymous = await page.request.get('/report')

      // THEN: the page is served, and no invoice reaches it, in its text or anywhere else
      expect(anonymous.status()).toBe(200)
      const served = await anonymous.text()
      expect(served).toContain('Billing report')
      expect(served).not.toContain('INV-0142')
      expect(served).not.toContain('INV-0143')

      // WHEN: a signed-in visitor opens the same page, its island code held back
      await createAuthenticatedUser({ email: 'clerk@example.com', name: 'Billing Clerk' })
      const entry = await holdIslandEntry(page)
      await page.goto('/report', { waitUntil: 'commit' })

      // THEN: her register shows both invoices from the served page alone (the positive control)
      await expect(hostOf(page, 'table')).toContainText('INV-0142', { useInnerText: true })
      await expect(hostOf(page, 'table')).toContainText('INV-0143', { useInnerText: true })
      expect(entry.held()).toBeGreaterThan(0)
      await entry.release()
    }
  )

  test(
    'APP-PAGES-ISLAND-MOUNT-013: a chart far below the fold shows its categories to find-in-page before the reader scrolls',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a report whose bar chart of the amount billed per invoice sits far below the fold
      await startServerWithSchema(CHART_BELOW_APP)
      await executeQuery(SEED_INVOICES)

      // WHEN: the page has loaded and its first screen has started, the reader not having scrolled
      await page.goto('/report')
      await expectFirstScreenStarted(page)
      expect(await page.evaluate(() => window.scrollY)).toBe(0)

      // THEN: the browser's find reaches the first screen's own words (the control)
      expect(await pageFinds(page, 'Invoices issued')).toBe(true)
      // AND: it reaches the chart's two invoices
      await expect.poll(() => pageFinds(page, 'INV-0142')).toBe(true)
      await expect.poll(() => pageFinds(page, 'INV-0143')).toBe(true)
    }
  )

  test(
    'APP-PAGES-ISLAND-MOUNT-014: an island far down a panel that scrolls on its own mounts as it nears the panel’s visible edge, before it comes into view',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a report whose body scrolls inside a 400 px panel, with the
      // invoices list far down that panel
      await startServerWithSchema(SCROLLING_PANEL_APP)
      await executeQuery(SEED_INVOICES)

      // WHEN: the first screen has started, nothing scrolled
      await page.goto('/report')
      await expectFirstScreenStarted(page)

      // THEN: the list far down the panel is drawn in the page, and not mounted
      await expect(hostOf(page, 'list')).toHaveAttribute('data-island-drawn', '')
      await expect(page.locator('[data-island="list"][data-island-mounted]')).toHaveCount(0)

      // WHEN: the reader scrolls the panel until the list is 100 px under its
      // visible edge, well inside the near margin, and still out of view
      expect(await listGapBelowPanel(page, 100)).toBeGreaterThan(50)
      expect(await page.evaluate(() => window.scrollY)).toBe(0)

      // THEN: the list mounts before it comes into view
      await expect(page.locator('[data-island="list"][data-island-mounted]')).toHaveCount(1)
      expect(await listGapBelowPanel(page)).toBeGreaterThan(0)

      // AND: scrolled into view, it shows both invoices
      await hostOf(page, 'list').scrollIntoViewIfNeeded()
      await expect(hostOf(page, 'list')).toContainText('INV-0142')
      await expect(hostOf(page, 'list')).toContainText('INV-0143')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-ISLAND-MOUNT-REGRESSION: a reader meets every island as it comes into view, and loses nothing typed before it starts',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      await test.step('APP-PAGES-ISLAND-MOUNT-001: an island inside a closed tab panel does not mount until its tab is activated', async () => {
        await startServerWithSchema(TABBED_APP)
        await executeQuery(SEED_INVOICES)
        await page.goto('/report')
        await expectFirstScreenStarted(page)
        await waitForIslandReady(page, '[data-island="tabs"]')
        await expect(
          page.locator('[data-island="kpi"].tile-below[data-island-mounted]')
        ).toHaveCount(0)
        await page.getByRole('tab', { name: 'Totals' }).click()
        await waitForIslandReady(page, '[data-island="kpi"].tile-below')
        await expect(tileHost(page, 'tile-below')).toContainText('2,000')
      })

      await test.step('APP-PAGES-ISLAND-MOUNT-002: an island below the fold mounts when it scrolls into view', async () => {
        await startServerWithSchema(BELOW_THE_FOLD_APP, { freshDatabase: true })
        await executeQuery(SEED_INVOICES)
        await page.goto('/report')
        await expectFirstScreenStarted(page)
        await expect(tileHost(page, 'tile-below')).toHaveCount(1)
        await expect(
          page.locator('[data-island="kpi"].tile-below[data-island-mounted]')
        ).toHaveCount(0)
        await tileHost(page, 'tile-below').scrollIntoViewIfNeeded()
        await waitForIslandReady(page, '[data-island="kpi"].tile-below')
        await expect(tileHost(page, 'tile-below')).toContainText('2,000')
      })

      await test.step('APP-PAGES-ISLAND-MOUNT-009: printing a page mounts every island still waiting below the fold', async () => {
        // Same boot as -002
        await page.goto('/report')
        await expectFirstScreenStarted(page)
        await expect(
          page.locator('[data-island="kpi"].tile-below[data-island-mounted]')
        ).toHaveCount(0)
        await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')))
        await expectTileBelowLiveWithoutScrolling(page)
      })

      await test.step('APP-PAGES-ISLAND-MOUNT-010: a KPI, a table and a list far below the fold show their figures and rows in the served page, so find-in-page reaches them before the reader scrolls', async () => {
        await startServerWithSchema(READABLE_BELOW_APP, { freshDatabase: true })
        await executeQuery(SEED_INVOICES)
        await page.goto('/report')
        await expectFirstScreenStarted(page)
        await expect(
          page.locator('[data-island="kpi"].tile-below[data-island-mounted]')
        ).toHaveCount(0)
        await expect(page.locator('[data-island="table"][data-island-mounted]')).toHaveCount(0)
        await expect(page.locator('[data-island="list"][data-island-mounted]')).toHaveCount(0)
        await expect(tileHost(page, 'tile-below')).toContainText('2,000', { useInnerText: true })
        for (const reference of ['INV-0142', 'INV-0143']) {
          await expect(hostOf(page, 'table')).toContainText(reference, { useInnerText: true })
          await expect(hostOf(page, 'list')).toContainText(reference, { useInnerText: true })
        }
        expect(await page.evaluate(() => window.scrollY)).toBe(0)
        expect(await pageFinds(page, '2,000')).toBe(true)
        expect(await pageFinds(page, 'INV-0143')).toBe(true)
      })

      await test.step('APP-PAGES-ISLAND-MOUNT-011: a print started at once shows the data of every component below the fold, even while its reads have not answered', async () => {
        // Same boot as -010
        await page.goto('/report')
        await expectFirstScreenStarted(page)
        await expect(page.locator('[data-island="table"][data-island-mounted]')).toHaveCount(0)
        await holdRecordReads(page)
        await page.emulateMedia({ media: 'print' })
        await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')))
        await expect(
          page.locator('[data-island="kpi"].tile-below[data-island-mounted]')
        ).toHaveCount(1)
        await expect(page.locator('[data-island="table"][data-island-mounted]')).toHaveCount(1)
        await expect(page.locator('[data-island="list"][data-island-mounted]')).toHaveCount(1)
        await expect(tileHost(page, 'tile-below')).toContainText('2,000', { useInnerText: true })
        for (const reference of ['INV-0142', 'INV-0143']) {
          await expect(hostOf(page, 'table')).toContainText(reference, { useInnerText: true })
          await expect(hostOf(page, 'list')).toContainText(reference, { useInnerText: true })
        }
        expect(await page.evaluate(() => window.scrollY)).toBe(0)
        // The steps after this one read records and draw for the screen again
        await page.unroute(/\/api\/tables\//)
        await page.emulateMedia({ media: null })
      })

      await test.step('APP-PAGES-ISLAND-MOUNT-013: a chart far below the fold shows its categories to find-in-page before the reader scrolls', async () => {
        await startServerWithSchema(CHART_BELOW_APP, { freshDatabase: true })
        await executeQuery(SEED_INVOICES)
        await page.goto('/report')
        await expectFirstScreenStarted(page)
        expect(await page.evaluate(() => window.scrollY)).toBe(0)
        expect(await pageFinds(page, 'Invoices issued')).toBe(true)
        await expect.poll(() => pageFinds(page, 'INV-0142')).toBe(true)
        await expect.poll(() => pageFinds(page, 'INV-0143')).toBe(true)
      })

      await test.step('APP-PAGES-ISLAND-MOUNT-014: an island far down a panel that scrolls on its own mounts as it nears the panel’s visible edge, before it comes into view', async () => {
        await startServerWithSchema(SCROLLING_PANEL_APP, { freshDatabase: true })
        await executeQuery(SEED_INVOICES)
        await page.goto('/report')
        await expectFirstScreenStarted(page)
        await expect(hostOf(page, 'list')).toHaveAttribute('data-island-drawn', '')
        await expect(page.locator('[data-island="list"][data-island-mounted]')).toHaveCount(0)
        expect(await listGapBelowPanel(page, 100)).toBeGreaterThan(50)
        expect(await page.evaluate(() => window.scrollY)).toBe(0)
        await expect(page.locator('[data-island="list"][data-island-mounted]')).toHaveCount(1)
        expect(await listGapBelowPanel(page)).toBeGreaterThan(0)
        await hostOf(page, 'list').scrollIntoViewIfNeeded()
        await expect(hostOf(page, 'list')).toContainText('INV-0142')
        await expect(hostOf(page, 'list')).toContainText('INV-0143')
      })

      await test.step('APP-PAGES-ISLAND-MOUNT-012: the rows a component draws on the server are its reader’s only: a visitor who may not read the table receives none of them in the page', async () => {
        await startServerWithSchema(GATED_REGISTER_APP, { freshDatabase: true })
        await executeQuery(SEED_INVOICES)
        const anonymous = await page.request.get('/report')
        expect(anonymous.status()).toBe(200)
        const served = await anonymous.text()
        expect(served).toContain('Billing report')
        expect(served).not.toContain('INV-0142')
        expect(served).not.toContain('INV-0143')
        await createAuthenticatedUser({ email: 'clerk@example.com', name: 'Billing Clerk' })
        const entry = await holdIslandEntry(page)
        await page.goto('/report', { waitUntil: 'commit' })
        await expect(hostOf(page, 'table')).toContainText('INV-0142', { useInnerText: true })
        await expect(hostOf(page, 'table')).toContainText('INV-0143', { useInnerText: true })
        expect(entry.held()).toBeGreaterThan(0)
        await entry.release()
      })

      await test.step('APP-PAGES-ISLAND-MOUNT-003: the AI chat fetches and mounts nothing until its composer is used', async () => {
        await startServerWithSchema(CHAT_APP, { freshDatabase: true })
        await executeQuery(SEED_INVOICES)
        await page.goto('/assistant')
        await expectFirstScreenStarted(page)
        await page.waitForLoadState('load')
        const chat = page.locator('[data-island="ai-chat"]')
        await expect(chat).toHaveCount(1)
        await expect(page.locator('[data-island="ai-chat"][data-island-mounted]')).toHaveCount(0)
        const fetchedOnLoad = await scriptsFetched(page)
        await chat.getByRole('textbox').focus()
        await expect.poll(() => scriptsFetched(page)).toBeGreaterThan(fetchedOnLoad)
        await waitForIslandReady(page, '[data-island="ai-chat"]')
        await expect(chat.getByRole('textbox')).toBeFocused()
      })

      await test.step('APP-PAGES-ISLAND-MOUNT-004: text typed into a server-rendered field below the fold survives the mount', async () => {
        await startServerWithSchema(LATE_SEARCH_APP, { freshDatabase: true })
        const entry = await holdIslandEntry(page)
        await page.goto('/capture', { waitUntil: 'commit' })
        await expect.poll(entry.held, { timeout: 10_000 }).toBeGreaterThan(0)
        await page.getByPlaceholder('Search invoices').click()
        await page.keyboard.type('INV-0142')
        await entry.release()
        await waitForIslandReady(page)
        await expect(page.getByPlaceholder('Search invoices')).toHaveValue('INV-0142')
      })

      await test.step('APP-PAGES-ISLAND-MOUNT-005: a page reached by client-side navigation mounts its below-the-fold island on scroll too', async () => {
        await startServerWithSchema(NAVIGATION_APP, { freshDatabase: true })
        await executeQuery(SEED_INVOICES)
        await page.goto('/home')
        await expectFirstScreenStarted(page)
        await page.evaluate(() => Object.assign(window, { sameDocument: true }))
        await page.getByRole('link', { name: 'Report' }).click()
        await expect(page).toHaveURL('/report')
        await expect(tileHost(page, 'tile-below')).toHaveCount(1)
        await waitForIslandReady(page, '[data-island="kpi"].tile-above')
        expect(await page.evaluate(() => 'sameDocument' in window)).toBe(true)
        await expect(
          page.locator('[data-island="kpi"].tile-below[data-island-mounted]')
        ).toHaveCount(0)
        await tileHost(page, 'tile-below').scrollIntoViewIfNeeded()
        await waitForIslandReady(page, '[data-island="kpi"].tile-below')
        await expect(tileHost(page, 'tile-below')).toContainText('2,000')
      })

      await test.step('APP-PAGES-ISLAND-MOUNT-006: a suggestion picked or an Enter pressed in a quiet AI chat before it is live is acted on once when it mounts', async () => {
        await startServerWithSchema(CHAT_WITH_PROMPTS_APP, { freshDatabase: true })
        await executeQuery(SEED_INVOICES)
        const turns = await recordChatTurns(page)
        const chat = page.locator('[data-island="ai-chat"]')
        const composer = chat.getByRole('textbox')
        await page.goto('/assistant')
        await expectFirstScreenStarted(page)
        let chunks = await holdIslandChunks(page)
        await chat.getByRole('button', { name: PICKED_PROMPT, exact: true }).click()
        await expect.poll(chunks.held, { timeout: 10_000 }).toBeGreaterThan(0)
        await chunks.release()
        await waitForIslandReady(page, '[data-island="ai-chat"]')
        await expect(composer).toHaveValue(PICKED_PROMPT)
        await expect(composer).toBeFocused()
        expect(turns).toEqual([])
        await page.goto('/assistant')
        await expectFirstScreenStarted(page)
        chunks = await holdIslandChunks(page)
        await composer.click()
        await page.keyboard.type(TYPED_QUESTION)
        await page.keyboard.press('Enter')
        await expect.poll(chunks.held, { timeout: 10_000 }).toBeGreaterThan(0)
        await chunks.release()
        await waitForIslandReady(page, '[data-island="ai-chat"]')
        await expect.poll(() => turns.length).toBe(1)
        await expect(composer).toHaveValue('')
        expect(turns).toEqual([TYPED_QUESTION])
      })

      await test.step('APP-PAGES-ISLAND-MOUNT-008: an Enter that itself wakes a quiet AI chat is held and replayed once, sending exactly one message', async () => {
        // Same boot as -006; the latest route on the turn URL answers first,
        // so this step counts only its own turns
        const composer = page.locator('[data-island="ai-chat"]').getByRole('textbox')
        const turns = await recordChatTurns(page)
        await page.goto('/assistant')
        await expectFirstScreenStarted(page)
        await page.waitForLoadState('load')
        await fillComposerUnused(composer, TYPED_QUESTION)
        await page.keyboard.press('Enter')
        await waitForIslandReady(page, '[data-island="ai-chat"]')
        await expect.poll(() => turns.length).toBe(1)
        await page.waitForTimeout(1500)
        expect(turns).toEqual([TYPED_QUESTION])
      })

      await test.step('APP-PAGES-ISLAND-MOUNT-007: a press held for a quiet AI chat whose code never arrives is let through once after the hold window, and the next press passes straight through', async () => {
        // Same boot; last, since the chat's code is never answered again
        await page.goto('/assistant')
        await expectFirstScreenStarted(page)
        const promptClicks = await countPromptClicks(page)
        const chunks = await holdIslandChunks(page)
        const prompt = page
          .locator('[data-island="ai-chat"]')
          .getByRole('button', { name: PICKED_PROMPT, exact: true })
        await prompt.click()
        await expect.poll(chunks.held, { timeout: 10_000 }).toBeGreaterThan(0)
        expect(await promptClicks()).toBe(0)
        await expect.poll(promptClicks, { timeout: 15_000 }).toBe(1)
        await page.waitForTimeout(1500)
        expect(await promptClicks()).toBe(1)
        await prompt.click()
        await expect.poll(promptClicks, { timeout: 2000 }).toBe(2)
      })
    }
  )
})
