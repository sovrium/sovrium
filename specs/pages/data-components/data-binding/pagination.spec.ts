/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import { fillFilterRow, filterRow, openFilterRows } from '@/specs/helpers/filter-bar-rows'
import type { APIRequestContext, Page, Request } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Pagination
 *
 * Source: docs/user-stories/as-developer/pages/data-binding.md
 * User Story: US-PAGES-DATA-003
 */

test.describe('US-PAGES-DATA-COMPONENTS-DATA-BINDING-003: Pagination', () => {
  test(
    'APP-PAGES-DATA-011: pageSize limits the number of records rendered per page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a section with dataSource pagination limiting to 10 records per page
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'posts',
            fields: [{ name: 'title', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'paginated-posts',
            path: '/paginated',
            meta: { lang: 'en-US', title: 'Paginated', description: 'Paginated posts' },
            components: [
              {
                type: 'list',
                props: { id: 'posts-list' },
                dataSource: {
                  table: 'posts',
                  pagination: { pageSize: 10 },
                },
                children: [{ type: 'text', props: { id: 'post-title' }, content: '$record.title' }],
              },
            ],
          },
        ],
      })

      await executeQuery(
        Array.from(
          { length: 15 },
          (_, i) => `INSERT INTO posts (title) VALUES ('Post ${String(i + 1).padStart(2, '0')}')`
        )
      )

      // WHEN: navigating to the paginated page
      await page.goto('/paginated')

      // THEN: no more than 10 records should be rendered on the first page
      const items = page.locator('#posts-list [id="post-title"]')
      const count = await items.count()
      expect(count).toBeGreaterThan(0)
      expect(count).toBeLessThanOrEqual(10)
    }
  )

  test(
    'APP-PAGES-DATA-012: style numbered renders numbered page navigation',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a section with numbered pagination style
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'posts',
            fields: [{ name: 'title', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'numbered-posts',
            path: '/numbered',
            meta: { lang: 'en-US', title: 'Numbered', description: 'Numbered pagination' },
            components: [
              {
                type: 'list',
                props: { id: 'posts-list' },
                dataSource: {
                  table: 'posts',
                  pagination: { pageSize: 10, style: 'numbered' },
                },
                children: [{ type: 'text', props: { id: 'post-title' }, content: '$record.title' }],
              },
            ],
          },
        ],
      })

      await executeQuery(
        Array.from(
          { length: 15 },
          (_, i) => `INSERT INTO posts (title) VALUES ('Post ${String(i + 1).padStart(2, '0')}')`
        )
      )

      // WHEN: navigating to the numbered pagination page
      await page.goto('/numbered')

      // THEN: a page navigation named Pagination is drawn, holding page 1
      const nav = page.getByRole('navigation', { name: /pagination/i })
      await expect(nav).toBeVisible()
      await expect(nav.getByText('1', { exact: true })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATA-013: style loadMore renders a load more button',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a section with loadMore pagination style
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'posts',
            fields: [{ name: 'title', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'loadmore-posts',
            path: '/loadmore',
            meta: { lang: 'en-US', title: 'Load More', description: 'Load more pagination' },
            components: [
              {
                type: 'list',
                props: { id: 'posts-list' },
                dataSource: {
                  table: 'posts',
                  pagination: { pageSize: 10, style: 'loadMore' },
                },
                children: [{ type: 'text', props: { id: 'post-title' }, content: '$record.title' }],
              },
            ],
          },
        ],
      })

      await executeQuery(
        Array.from(
          { length: 15 },
          (_, i) => `INSERT INTO posts (title) VALUES ('Post ${String(i + 1).padStart(2, '0')}')`
        )
      )

      // WHEN: navigating to the load more pagination page
      await page.goto('/loadmore')

      // THEN: a "Load More" button should be rendered instead of numbered pages
      const loadMoreBtn = loadMoreOf(page)
      await expect(loadMoreBtn).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATA-014: pagination works combined with filter and sort',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a section with filter, sort, and pagination all configured together
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'posts',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'status', type: 'single-line-text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'combined',
            path: '/combined',
            meta: { lang: 'en-US', title: 'Combined', description: 'Combined filter sort page' },
            components: [
              {
                type: 'list',
                props: { id: 'posts-list' },
                dataSource: {
                  table: 'posts',
                  filter: [{ field: 'status', operator: 'eq', value: 'published' }],
                  sort: [{ field: 'title', direction: 'asc' }],
                  pagination: { pageSize: 5 },
                },
                children: [{ type: 'text', props: { id: 'post-title' }, content: '$record.title' }],
              },
            ],
          },
        ],
      })

      await executeQuery(
        Array.from(
          { length: 10 },
          (_, i) =>
            `INSERT INTO posts (title, status) VALUES ('Published Post ${String(i + 1).padStart(2, '0')}', 'published')`
        )
      )

      // WHEN: navigating to the page with combined data source options
      await page.goto('/combined')

      // THEN: filtering and sorting should apply before pagination limits records
      const items = page.locator('#posts-list [id="post-title"]')
      const count = await items.count()
      expect(count).toBeLessThanOrEqual(5)
      expect(count).toBeGreaterThan(0)
    }
  )

  test(
    'APP-PAGES-DATA-089: a list drawn from children with style loadMore appends the next page when the reader presses Load more, and the button leaves once every record is shown',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a catalogue of twelve items, a list drawn from its
      // own row markup, paged five at a time by Load more
      await startServerWithSchema(catalogueApp)
      await executeQuery(TWELVE_ITEMS)

      // WHEN: a visitor opens the page
      await page.goto('/children-loadmore')

      // THEN: the first five items are shown, with a Load more control
      await expect(shownItems(page)).toHaveText(itemTitles(1, 5))
      const loadMore = loadMoreOf(page)
      const loaded = page.getByRole('status').filter({ hasText: /loaded/ })

      // WHEN: the visitor presses Load more
      await loadMore.click()

      // THEN: items 6 to 10 are appended below 1 to 5, the status says so,
      // and the keyboard stays on Load more
      await expect(shownItems(page)).toHaveText(itemTitles(1, 10))
      await expect(loaded).toHaveText('10 of 12 loaded')
      await expect(loadMore).toBeFocused()

      // WHEN: the visitor presses it again
      await loadMore.click()

      // THEN: the last two items are appended and the control leaves; the
      // keyboard lands on the first item just shown, and the address now
      // names what the visitor has, so a reload or a shared link shows it too
      await expect(shownItems(page)).toHaveText(itemTitles(1, 12))
      await expect(loadMore).toHaveCount(0)
      await expect(loaded).toHaveText('12 of 12 loaded')
      await expect(page.locator('#items li').nth(10)).toBeFocused()
      await expect(page).toHaveURL(/[?&]items\.page=3(?:&|$)/)
    }
  )

  test(
    'APP-PAGES-DATA-090: a list drawn from children with style numbered shows the second page in place of the first when the reader presses page 2, and marks page 2 as current',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the twelve items in a list drawn from its own row markup, paged
      // five at a time by page numbers
      await startServerWithSchema(catalogueApp)
      await executeQuery(TWELVE_ITEMS)

      // WHEN: a visitor opens the page
      await page.goto('/children-numbered')

      // THEN: the first page is shown, and page 1 is the current one
      await expect(shownItems(page)).toHaveText(itemTitles(1, 5))
      const pager = page.getByRole('navigation', { name: /pagination/i })
      const current = pager.locator('[aria-current="page"]')
      await expect(current).toHaveText('1')
      // A page number is found by its name, whatever element carries it (a
      // link reaches its page before scripts, a button may stand in once they run)
      const entryNamed = (n: string) =>
        pager
          .getByRole('link', { name: n, exact: true })
          .or(pager.getByRole('button', { name: n, exact: true }))
      // The page the visitor is on, marked so a second document load would show
      const documentRoot = page.locator('html')
      await documentRoot.evaluate((root) => root.setAttribute('data-visitor-stayed', ''))

      // WHEN: the visitor presses page 2
      await entryNamed('2').click()

      // THEN: items 6 to 10 replace 1 to 5, page 2 is now the current one and
      // holds the keyboard, the status names it, and the address carries it
      await expect(shownItems(page)).toHaveText(itemTitles(6, 10))
      await expect(current).toHaveText('2')
      await expect(current).toBeFocused()
      await expect(page.getByRole('status').filter({ hasText: /^Page/ })).toHaveText('Page 2 of 3')
      await expect(page).toHaveURL(/[?&]items\.page=2(?:&|$)/)

      // WHEN: the visitor presses page 3
      await entryNamed('3').click()

      // THEN: the last two items are shown, in the page the visitor never left
      await expect(shownItems(page)).toHaveText(itemTitles(11, 12))
      await expect(documentRoot).toHaveAttribute('data-visitor-stayed', '')
    }
  )

  test(
    'APP-PAGES-DATA-091: a list drawn from children with style infinite draws no page numbers, appends as the reader scrolls to its end, and keeps a Load more the keyboard can reach',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the twelve items, each drawn as a tall row (five of them run
      // past the screen), paged five at a time as the reader scrolls
      await startServerWithSchema(catalogueApp)
      await executeQuery(TWELVE_ITEMS)

      // WHEN: a visitor opens the page
      await page.goto('/children-infinite')

      // THEN: the first five items are shown, with no page numbers
      await expect(shownItems(page)).toHaveText(itemTitles(1, 5))
      await expect(page.getByRole('navigation', { name: /pagination/i })).toHaveCount(0)

      // WHEN: a keyboard reader reaches the Load more control and presses
      // Enter — focused without scrolling, so the end of the list stays out of
      // view and only the key can load the next page
      const loadMore = loadMoreOf(page)
      await loadMore.evaluate((control) => (control as HTMLElement).focus({ preventScroll: true }))
      await expect(loadMore).toBeFocused()
      await page.keyboard.press('Enter')

      // THEN: items 6 to 10 are appended
      await expect(shownItems(page)).toHaveText(itemTitles(1, 10))

      // WHEN: the reader scrolls to the end of the list
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))

      // THEN: the last two items are appended, in order, and nothing more is offered
      await expect(shownItems(page)).toHaveText(itemTitles(1, 12))
      await expect(loadMore).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATA-092: a list drawn from children with dataSource.limit and listDisplay.loadMore button draws a Load more button that appends the next records',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the twelve items in a list drawn from its own row markup,
      // limited to five with a Load more button, and the same list drawn from
      // an item template (the control)
      await startServerWithSchema(catalogueApp)
      await executeQuery(TWELVE_ITEMS)

      // WHEN: a visitor opens the item-template list and presses Load more
      await page.goto('/template-limit-button')
      await expect(shownItems(page)).toHaveText(itemTitles(1, 5))
      await loadMoreOf(page).click()

      // THEN (control): items 6 to 10 are appended
      await expect(shownItems(page)).toHaveText(itemTitles(1, 10))

      // WHEN: the visitor opens the list drawn from its own row markup
      await page.goto('/children-limit-button')

      // THEN: the first five items are shown, with a Load more control
      await expect(shownItems(page)).toHaveText(itemTitles(1, 5))
      const loadMore = loadMoreOf(page)
      await expect(loadMore).toBeVisible()

      // WHEN: the visitor presses it
      await loadMore.click()

      // THEN: items 6 to 10 are appended, as on the item-template list
      await expect(shownItems(page)).toHaveText(itemTitles(1, 10))
    }
  )

  test(
    'APP-PAGES-DATA-093: a list drawn from listDisplay.itemTemplate with dataSource.pagination draws one page of rows and its Load more button, not every record',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the twelve items in a list drawn from an item template, paged
      // five at a time by Load more
      await startServerWithSchema(catalogueApp)
      await executeQuery(TWELVE_ITEMS)

      // WHEN: a visitor opens the page
      await page.goto('/template-loadmore')

      // THEN: five rows are shown, not twelve, with a Load more button
      await expect(shownItems(page)).toHaveText(itemTitles(1, 5))
      const loadMore = page.getByRole('button', { name: /load more/i })

      // WHEN: the visitor presses it twice
      await loadMore.click()
      await expect(shownItems(page)).toHaveText(itemTitles(1, 10))
      await loadMore.click()

      // THEN: every item is shown and the button leaves
      await expect(shownItems(page)).toHaveText(itemTitles(1, 12))
      await expect(loadMore).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATA-094: a list nested in each row of a paged list reads, on every further page, the records of its own row',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: three studio projects paged two at a time, each row drawing the
      // project's own tasks through a nested list filtered by the row's id
      await startServerWithSchema(projectBoardApp)
      await executeQuery(PROJECTS_AND_TASKS)

      // WHEN: a visitor opens the board
      await page.goto('/projects')
      const project = (name: string) =>
        page.locator('[data-testid="project-row"]').filter({ hasText: name })

      // THEN: the first two projects show their own tasks
      await expect(project('Kiln rebuild').getByTestId('task-title')).toHaveText([
        'Order firebricks',
        'Rewire the controller',
      ])
      await expect(project('Spring catalogue').getByTestId('task-title')).toHaveText([
        'Photograph the glazes',
      ])

      // WHEN: the visitor presses Load more
      await loadMoreOf(page).click()

      // THEN: the third project is appended with its own task, and only it
      await expect(project('Studio open day').getByTestId('task-title')).toHaveText([
        'Print the invitations',
      ])
      await expect(page.locator('[data-testid="project-row"]')).toHaveCount(3)
    }
  )

  test.describe('without scripts', () => {
    test.use({ javaScriptEnabled: false })

    test(
      'APP-PAGES-DATA-095: without scripts, each page number and Load more of a list drawn from children is a link to the page address carrying the list window, and the first page address carries none',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema, executeQuery }) => {
        // GIVEN: the twelve items, paged five at a time by numbers on one page
        // and by Load more on another, in a browser that runs no scripts
        await startServerWithSchema(catalogueApp)
        await executeQuery(TWELVE_ITEMS)

        // WHEN: the visitor opens the numbered list and follows page 2
        await page.goto('/children-numbered')
        await expect(shownItems(page)).toHaveText(itemTitles(1, 5))
        const pager = page.getByRole('navigation', { name: /pagination/i })
        await pager.getByRole('link', { name: '2', exact: true }).click()

        // THEN: the browser loads the page at the address carrying page 2,
        // which draws items 6 to 10 with page 2 current
        await expect(page).toHaveURL(/[?&]items\.page=2(?:&|$)/)
        await expect(shownItems(page)).toHaveText(itemTitles(6, 10))
        await expect(pager.locator('[aria-current="page"]')).toHaveText('2')

        // AND: page 1 is the page's own address, with no window in it
        const firstEntry = pager.getByRole('link', { name: '1', exact: true })
        await expect(firstEntry).toHaveAttribute('href', /^(?![^#]*[?&]items\.page=)/)
        await firstEntry.click()
        await expect(shownItems(page)).toHaveText(itemTitles(1, 5))
        await expect(page).not.toHaveURL(/[?&]items\.page=/)

        // WHEN: the visitor opens the Load more list and follows Load more twice
        await page.goto('/children-loadmore')
        await page.getByRole('link', { name: /load more/i }).click()

        // THEN: each load shows every item so far, not the next five alone
        await expect(page).toHaveURL(/[?&]items\.page=2(?:&|$)/)
        await expect(shownItems(page)).toHaveText(itemTitles(1, 10))
        await page.getByRole('link', { name: /load more/i }).click()
        await expect(shownItems(page)).toHaveText(itemTitles(1, 12))
        await expect(page.getByRole('link', { name: /load more/i })).toHaveCount(0)
      }
    )
  })

  test(
    'APP-PAGES-DATA-096: two paged lists on one page each move through their own pages, leaving the other where it was, and Back returns a numbered list to the page it showed before',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: one page holding the catalogue twice: by position, five to a
      // numbered page, and newest first, four at a time by Load more
      await startServerWithSchema(catalogueApp)
      await executeQuery(TWELVE_ITEMS)
      await page.goto('/two-lists')
      await expect(shownItems(page)).toHaveText(itemTitles(1, 5))
      await expect(shownIn(page, 'latest')).toHaveText(itemTitles(9, 12).reverse())
      const documentRoot = page.locator('html')
      await documentRoot.evaluate((root) => root.setAttribute('data-visitor-stayed', ''))

      // WHEN: the visitor presses page 2 of the first list
      const pager = page.getByRole('navigation', { name: /pagination/i })
      await pager
        .getByRole('link', { name: '2', exact: true })
        .or(pager.getByRole('button', { name: '2', exact: true }))
        .click()

      // THEN: the first list shows items 6 to 10; the second has not moved
      await expect(shownItems(page)).toHaveText(itemTitles(6, 10))
      await expect(shownIn(page, 'latest')).toHaveText(itemTitles(9, 12).reverse())

      // WHEN: the visitor presses Load more on the second list
      await loadMoreOf(page).click()

      // THEN: the second list grows to eight items; the first stays on page 2,
      // and the address names each list's own window
      await expect(shownIn(page, 'latest')).toHaveText(itemTitles(5, 12).reverse())
      await expect(shownItems(page)).toHaveText(itemTitles(6, 10))
      await expect(page).toHaveURL(/[?&]items\.page=2(?:&|$)/)
      await expect(page).toHaveURL(/[?&]latest\.page=2(?:&|$)/)

      // WHEN: the visitor goes Back
      await page.goBack()

      // THEN: the first list shows page 1 again, in the page she never left
      await expect(shownItems(page)).toHaveText(itemTitles(1, 5))
      await expect(page).not.toHaveURL(/[?&]items\.page=/)
      await expect(documentRoot).toHaveAttribute('data-visitor-stayed', '')
    }
  )

  test(
    'APP-PAGES-DATA-097: an address carrying a malformed page, a page over the bound or a page past the last record draws the list first page, never an error',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the twelve items, numbered five to a page (three pages), and
      // the same items appended five at a time
      await startServerWithSchema(catalogueApp)
      await executeQuery(TWELVE_ITEMS)
      const expectFirstWindowAt = async (address: string) => {
        const response = await page.goto(address)
        expect(response?.status(), address).toBe(200)
        await expect(shownItems(page), address).toHaveText(itemTitles(1, 5))
      }

      // WHEN: the visitor opens a well-formed window (the control)
      // THEN: it is drawn: page 2 of the numbered list, two loads of the other
      await page.goto('/children-numbered?items.page=2')
      await expect(shownItems(page)).toHaveText(itemTitles(6, 10))
      await page.goto('/children-loadmore?items.page=2')
      await expect(shownItems(page)).toHaveText(itemTitles(1, 10))

      // WHEN: the address carries a page that is not a page number
      // THEN: the first page is drawn, as if the address carried nothing
      for (const value of ['', '0', '-2', '2.5', '02', 'two', '%202']) {
        await expectFirstWindowAt(`/children-numbered?items.page=${value}`)
      }

      // WHEN: the address carries a page over the bound, or the parameter twice
      // THEN: the first page is drawn
      await expectFirstWindowAt('/children-numbered?items.page=10001')
      await expectFirstWindowAt('/children-numbered?items.page=123456')
      await expectFirstWindowAt('/children-numbered?items.page=2&items.page=3')

      // WHEN: the address carries a page past the last record
      // THEN: the first page is drawn, for both styles
      await expectFirstWindowAt('/children-numbered?items.page=4')
      await expectFirstWindowAt('/children-numbered?items.page=9999')
      await expectFirstWindowAt('/children-loadmore?items.page=4')
      await expectFirstWindowAt('/children-loadmore?items.page=abc')
    }
  )

  test(
    'APP-PAGES-DATA-098: the pages of a list count only the records its reader may read, and a page past hers draws her first page exactly as a page past every record does',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: a shelf of twelve items of which the reader may read seven
      // (the published ones), numbered five to a page
      await startServerWithSchema(shelfApp)
      await executeQuery(SHELF_ITEMS)
      await createAuthenticatedUser({ name: 'Inès Garnier', email: 'ines@atelier-garnier.example' })

      // WHEN: the reader opens the shelf
      await page.goto('/shelf')

      // THEN: her first page holds her first five items, and the pager offers
      // the two pages her seven items fill, no third
      await expect(shownItems(page)).toHaveText(PUBLISHED.slice(0, 5))
      const pager = page.getByRole('navigation', { name: /pagination/i })
      const entry = (n: string) =>
        pager
          .getByRole('link', { name: n, exact: true })
          .or(pager.getByRole('button', { name: n, exact: true }))
      await expect(entry('2')).toHaveCount(1)
      await expect(entry('3')).toHaveCount(0)
      await expect(page.getByRole('status').filter({ hasText: /^Page/ })).toHaveText('Page 1 of 2')

      // WHEN: she opens her second page by its address
      await page.goto('/shelf?items.page=2')

      // THEN: it holds her last two items
      await expect(shownItems(page)).toHaveText(PUBLISHED.slice(5))

      // WHEN: she opens page 3, which only rows hidden from her could fill, and
      // page 4, which no row fills
      const pastHers = await page.goto('/shelf?items.page=3')
      const pastHersHtml = await pastHers?.text()
      await expect(shownItems(page)).toHaveText(PUBLISHED.slice(0, 5))
      const pastEvery = await page.goto('/shelf?items.page=4')
      await expect(shownItems(page)).toHaveText(PUBLISHED.slice(0, 5))

      // THEN: both answer her first page alike, and no hidden item is named
      expect(pastHers?.status()).toBe(200)
      expect(pastEvery?.status()).toBe(200)
      expect(pastHersHtml).toContain('Item 01')
      for (const hidden of UNPUBLISHED) expect(pastHersHtml).not.toContain(hidden)
    }
  )

  test(
    'APP-PAGES-DATA-099: changing a filter bar conditions returns the list on its channel to its first page and drops that page from the address, while a list on no channel keeps its page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a collection page with a filter bar over the catalogue, numbered
      // three to a page, and an archive list on no channel, three at a time
      await startServerWithSchema(collectionApp)
      await executeQuery(COLLECTION_ITEMS)
      await page.goto('/collection')
      await waitForIslandReady(page, '[data-island="filter-bar"]')
      const pager = page.getByRole('navigation', { name: /pagination/i })

      // WHEN: the visitor moves the catalogue to page 2 and loads more of the archive
      await pager
        .getByRole('link', { name: '2', exact: true })
        .or(pager.getByRole('button', { name: '2', exact: true }))
        .click()
      await expect(shownItems(page)).toHaveText(itemTitles(4, 6))
      await loadMoreOf(page).click()
      await expect(shownIn(page, 'archive')).toHaveText(itemTitles(1, 6))
      await expect(page).toHaveURL(/[?&]items\.page=2(?:&|$)/)

      // WHEN: she narrows the catalogue to the glazes
      const bar = page.getByTestId('bar')
      await openFilterRows(bar)
      await fillFilterRow(filterRow(bar, 1), { field: 'category', operator: 'eq', value: 'Glaze' })

      // THEN: the catalogue shows the first page of the glazes (not their
      // second, items 7, 9 and 11), page 1 is current again, and the address
      // no longer carries the catalogue's page
      await expect(shownItems(page)).toHaveText(['Item 01', 'Item 03', 'Item 05'])
      await expect(pager.locator('[aria-current="page"]')).toHaveText('1')
      await expect(page).not.toHaveURL(/[?&]items\.page=/)

      // AND: the archive, on no channel, keeps everything it had loaded
      await expect(shownIn(page, 'archive')).toHaveText(itemTitles(1, 6))
      await expect(page).toHaveURL(/[?&]archive\.page=2(?:&|$)/)
    }
  )

  test(
    'APP-PAGES-DATA-100: moving a list drawn from children to its next page costs one request and no document load, and as many statements as drawing its first page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, executeQuery }) => {
      for (const databaseEngine of ['sqlite', 'postgres'] as const) {
        await test.step(`on ${databaseEngine}`, async () => {
          // GIVEN: the Load more catalogue, statements counted, on this engine
          await startServerWithSchema(catalogueApp, {
            databaseEngine,
            env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
            freshDatabase: true,
            // An in-process worker stays bound to its first engine: each boots its own server
            mode: 'spawn',
          })
          await executeQuery(TWELVE_ITEMS)

          // WHEN: the first page and the page with two loads are each read warm
          const first = await warmStatements(request, '/children-loadmore')
          const second = await warmStatements(request, '/children-loadmore?items.page=2')

          // THEN: the second draws the next items (positive control) at the
          // first one's cost
          const drawn = await (await request.get('/children-loadmore?items.page=2')).text()
          expect(drawn).toContain('Item 10')
          expect(first).toBeGreaterThan(0)
          // cost-compare: uncached -- a visitor's records read is never kept by the read-set cache
          expect(second, `first page ran ${first} statements, two loads ran ${second}`).toBe(first)

          // WHEN: a visitor presses Load more once the page has loaded
          await page.goto('/children-loadmore')
          await expect(shownItems(page)).toHaveText(itemTitles(1, 5))
          const asked: string[] = []
          const listen = (sent: Request) => {
            if (['document', 'fetch', 'xhr'].includes(sent.resourceType()))
              asked.push(sent.resourceType())
          }
          page.on('request', listen)
          await loadMoreOf(page).click()
          await expect(shownItems(page)).toHaveText(itemTitles(1, 10))
          page.off('request', listen)

          // THEN: it cost one request, and no document load
          expect(asked).toHaveLength(1)
          expect(asked).not.toContain('document')
        })
      }
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying components work together efficiently
  // Folded from the file's @spec tests - covers: pageSize, numbered pages, load more, combined
  // filter/sort, an item-template list's pages, and the windows of a list drawn from children
  // ============================================================================

  test(
    'APP-PAGES-DATA-PAGINATION-REGRESSION: user can verify full pagination workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      browser,
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedUser,
    }) => {
      await test.step('Setup: Start server with all pagination styles', async () => {
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              name: 'posts',
              fields: [
                { name: 'title', type: 'single-line-text' },
                { name: 'status', type: 'single-line-text' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          pages: [
            {
              name: 'paginated-posts',
              path: '/paginated',
              meta: {
                lang: 'en-US',
                title: 'Paginated',
                description: 'Paginated posts',
              },
              components: [
                {
                  type: 'list',
                  props: { id: 'posts-list' },
                  dataSource: {
                    table: 'posts',
                    pagination: { pageSize: 10 },
                  },
                  children: [
                    {
                      type: 'text',
                      props: { id: 'post-title' },
                      content: '$record.title',
                    },
                  ],
                },
              ],
            },
            {
              name: 'numbered-posts',
              path: '/numbered',
              meta: {
                lang: 'en-US',
                title: 'Numbered',
                description: 'Numbered pagination',
              },
              components: [
                {
                  type: 'list',
                  props: { id: 'numbered-list' },
                  dataSource: {
                    table: 'posts',
                    pagination: { pageSize: 10, style: 'numbered' },
                  },
                  children: [
                    {
                      type: 'text',
                      props: { id: 'post-title' },
                      content: '$record.title',
                    },
                  ],
                },
              ],
            },
            {
              name: 'loadmore-posts',
              path: '/loadmore',
              meta: {
                lang: 'en-US',
                title: 'Load More',
                description: 'Load more pagination',
              },
              components: [
                {
                  type: 'list',
                  props: { id: 'loadmore-list' },
                  dataSource: {
                    table: 'posts',
                    pagination: { pageSize: 10, style: 'loadMore' },
                  },
                  children: [
                    {
                      type: 'text',
                      props: { id: 'post-title' },
                      content: '$record.title',
                    },
                  ],
                },
              ],
            },
            {
              name: 'combined',
              path: '/combined',
              meta: {
                lang: 'en-US',
                title: 'Combined',
                description: 'Combined filter sort page',
              },
              components: [
                {
                  type: 'list',
                  props: { id: 'combined-list' },
                  dataSource: {
                    table: 'posts',
                    filter: [{ field: 'status', operator: 'eq', value: 'published' }],
                    sort: [{ field: 'title', direction: 'asc' }],
                    pagination: { pageSize: 5 },
                  },
                  children: [
                    {
                      type: 'text',
                      props: { id: 'post-title' },
                      content: '$record.title',
                    },
                  ],
                },
              ],
            },
          ],
        })

        await executeQuery(
          Array.from(
            { length: 15 },
            (_, i) =>
              `INSERT INTO posts (title, status) VALUES ('Post ${String(i + 1).padStart(2, '0')}', '${i % 2 === 0 ? 'published' : 'draft'}')`
          )
        )
      })

      await test.step('APP-PAGES-DATA-011: Limit records per page with pageSize', async () => {
        await page.goto('/paginated')
        const items = page.locator('#posts-list [id="post-title"]')
        const count = await items.count()
        expect(count).toBeGreaterThan(0)
        expect(count).toBeLessThanOrEqual(10)
      })

      await test.step('APP-PAGES-DATA-012: Render numbered page navigation', async () => {
        await page.goto('/numbered')
        const nav = page.getByRole('navigation', { name: /pagination/i })
        await expect(nav).toBeVisible()
        await expect(nav.getByText('1', { exact: true })).toBeVisible()
      })

      await test.step('APP-PAGES-DATA-013: Render load more button', async () => {
        await page.goto('/loadmore')
        const loadMoreBtn = loadMoreOf(page)
        await expect(loadMoreBtn).toBeVisible()
      })

      await test.step('APP-PAGES-DATA-014: Pagination works with filter and sort', async () => {
        await page.goto('/combined')
        const items = page.locator('#combined-list [id="post-title"]')
        const count = await items.count()
        expect(count).toBeLessThanOrEqual(5)
        expect(count).toBeGreaterThan(0)
      })

      await test.step('APP-PAGES-DATA-093: an item-template list with an appending pagination draws one page and its Load more', async () => {
        await startServerWithSchema(catalogueApp, { freshDatabase: true })
        await executeQuery(TWELVE_ITEMS)
        await page.goto('/template-loadmore')
        await expect(shownItems(page)).toHaveText(itemTitles(1, 5))
        const loadMore = page.getByRole('button', { name: /load more/i })
        await loadMore.click()
        await expect(shownItems(page)).toHaveText(itemTitles(1, 10))
        await loadMore.click()
        await expect(shownItems(page)).toHaveText(itemTitles(1, 12))
        await expect(loadMore).toHaveCount(0)
      })

      await test.step('APP-PAGES-DATA-089: a children list paged by Load more appends each window and names the last in the address', async () => {
        await page.goto('/children-loadmore')
        await expect(shownItems(page)).toHaveText(itemTitles(1, 5))
        const loadMore = loadMoreOf(page)
        const loaded = page.getByRole('status').filter({ hasText: /loaded/ })
        await loadMore.click()
        await expect(shownItems(page)).toHaveText(itemTitles(1, 10))
        await expect(loaded).toHaveText('10 of 12 loaded')
        await expect(loadMore).toBeFocused()
        await loadMore.click()
        await expect(shownItems(page)).toHaveText(itemTitles(1, 12))
        await expect(loadMore).toHaveCount(0)
        await expect(loaded).toHaveText('12 of 12 loaded')
        await expect(page.locator('#items li').nth(10)).toBeFocused()
        await expect(page).toHaveURL(/[?&]items\.page=3(?:&|$)/)
      })

      await test.step('APP-PAGES-DATA-090: a numbered children list shows page 2 in place, current and focused, in the page the visitor never left', async () => {
        await page.goto('/children-numbered')
        await expect(shownItems(page)).toHaveText(itemTitles(1, 5))
        const pager = page.getByRole('navigation', { name: /pagination/i })
        const current = pager.locator('[aria-current="page"]')
        await expect(current).toHaveText('1')
        const entryNamed = (n: string) =>
          pager
            .getByRole('link', { name: n, exact: true })
            .or(pager.getByRole('button', { name: n, exact: true }))
        const documentRoot = page.locator('html')
        await documentRoot.evaluate((root) => root.setAttribute('data-visitor-stayed', ''))
        await entryNamed('2').click()
        await expect(shownItems(page)).toHaveText(itemTitles(6, 10))
        await expect(current).toHaveText('2')
        await expect(current).toBeFocused()
        await expect(page.getByRole('status').filter({ hasText: /^Page/ })).toHaveText(
          'Page 2 of 3'
        )
        await expect(page).toHaveURL(/[?&]items\.page=2(?:&|$)/)
        await entryNamed('3').click()
        await expect(shownItems(page)).toHaveText(itemTitles(11, 12))
        await expect(documentRoot).toHaveAttribute('data-visitor-stayed', '')
      })

      await test.step('APP-PAGES-DATA-091: an infinite children list draws no page numbers, loads by keyboard and by reaching its end', async () => {
        await page.goto('/children-infinite')
        await expect(shownItems(page)).toHaveText(itemTitles(1, 5))
        await expect(page.getByRole('navigation', { name: /pagination/i })).toHaveCount(0)
        const loadMore = loadMoreOf(page)
        await loadMore.evaluate((control) =>
          (control as HTMLElement).focus({ preventScroll: true })
        )
        await expect(loadMore).toBeFocused()
        await page.keyboard.press('Enter')
        await expect(shownItems(page)).toHaveText(itemTitles(1, 10))
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
        await expect(shownItems(page)).toHaveText(itemTitles(1, 12))
        await expect(loadMore).toHaveCount(0)
      })

      await test.step('APP-PAGES-DATA-092: a children list with a limit and a Load more button appends as the item-template list does', async () => {
        await page.goto('/template-limit-button')
        await expect(shownItems(page)).toHaveText(itemTitles(1, 5))
        await loadMoreOf(page).click()
        await expect(shownItems(page)).toHaveText(itemTitles(1, 10))
        await page.goto('/children-limit-button')
        await expect(shownItems(page)).toHaveText(itemTitles(1, 5))
        const loadMore = loadMoreOf(page)
        await expect(loadMore).toBeVisible()
        await loadMore.click()
        await expect(shownItems(page)).toHaveText(itemTitles(1, 10))
      })

      await test.step('APP-PAGES-DATA-095: without scripts each page number and Load more is a link carrying the window, page 1 carrying none', async () => {
        const noScript = await browser.newContext({
          baseURL: new URL(page.url()).origin,
          javaScriptEnabled: false,
        })
        const still = await noScript.newPage()
        await still.goto('/children-numbered')
        await expect(shownItems(still)).toHaveText(itemTitles(1, 5))
        const pager = still.getByRole('navigation', { name: /pagination/i })
        await pager.getByRole('link', { name: '2', exact: true }).click()
        await expect(still).toHaveURL(/[?&]items\.page=2(?:&|$)/)
        await expect(shownItems(still)).toHaveText(itemTitles(6, 10))
        await expect(pager.locator('[aria-current="page"]')).toHaveText('2')
        const firstEntry = pager.getByRole('link', { name: '1', exact: true })
        await expect(firstEntry).toHaveAttribute('href', /^(?![^#]*[?&]items\.page=)/)
        await firstEntry.click()
        await expect(shownItems(still)).toHaveText(itemTitles(1, 5))
        await expect(still).not.toHaveURL(/[?&]items\.page=/)
        await still.goto('/children-loadmore')
        await still.getByRole('link', { name: /load more/i }).click()
        await expect(still).toHaveURL(/[?&]items\.page=2(?:&|$)/)
        await expect(shownItems(still)).toHaveText(itemTitles(1, 10))
        await still.getByRole('link', { name: /load more/i }).click()
        await expect(shownItems(still)).toHaveText(itemTitles(1, 12))
        await expect(still.getByRole('link', { name: /load more/i })).toHaveCount(0)
        await noScript.close()
      })

      await test.step('APP-PAGES-DATA-096: two paged lists each keep their own window, and Back returns the numbered one to page 1', async () => {
        await page.goto('/two-lists')
        await expect(shownItems(page)).toHaveText(itemTitles(1, 5))
        await expect(shownIn(page, 'latest')).toHaveText(itemTitles(9, 12).reverse())
        const documentRoot = page.locator('html')
        await documentRoot.evaluate((root) => root.setAttribute('data-visitor-stayed', ''))
        const pager = page.getByRole('navigation', { name: /pagination/i })
        await pager
          .getByRole('link', { name: '2', exact: true })
          .or(pager.getByRole('button', { name: '2', exact: true }))
          .click()
        await expect(shownItems(page)).toHaveText(itemTitles(6, 10))
        await expect(shownIn(page, 'latest')).toHaveText(itemTitles(9, 12).reverse())
        await loadMoreOf(page).click()
        await expect(shownIn(page, 'latest')).toHaveText(itemTitles(5, 12).reverse())
        await expect(shownItems(page)).toHaveText(itemTitles(6, 10))
        await expect(page).toHaveURL(/[?&]items\.page=2(?:&|$)/)
        await expect(page).toHaveURL(/[?&]latest\.page=2(?:&|$)/)
        await page.goBack()
        await expect(shownItems(page)).toHaveText(itemTitles(1, 5))
        await expect(page).not.toHaveURL(/[?&]items\.page=/)
        await expect(documentRoot).toHaveAttribute('data-visitor-stayed', '')
      })

      await test.step('APP-PAGES-DATA-097: a malformed, over-bound, repeated or past-the-end window draws the first page with a 200', async () => {
        const expectFirstWindowAt = async (address: string) => {
          const response = await page.goto(address)
          expect(response?.status(), address).toBe(200)
          await expect(shownItems(page), address).toHaveText(itemTitles(1, 5))
        }
        await page.goto('/children-numbered?items.page=2')
        await expect(shownItems(page)).toHaveText(itemTitles(6, 10))
        await page.goto('/children-loadmore?items.page=2')
        await expect(shownItems(page)).toHaveText(itemTitles(1, 10))
        for (const value of ['', '0', '-2', '2.5', '02', 'two', '%202']) {
          await expectFirstWindowAt(`/children-numbered?items.page=${value}`)
        }
        await expectFirstWindowAt('/children-numbered?items.page=10001')
        await expectFirstWindowAt('/children-numbered?items.page=123456')
        await expectFirstWindowAt('/children-numbered?items.page=2&items.page=3')
        await expectFirstWindowAt('/children-numbered?items.page=4')
        await expectFirstWindowAt('/children-numbered?items.page=9999')
        await expectFirstWindowAt('/children-loadmore?items.page=4')
        await expectFirstWindowAt('/children-loadmore?items.page=abc')
      })

      await test.step('APP-PAGES-DATA-094: a list nested in each row of a paged list reads, on a further page, its own row records', async () => {
        await startServerWithSchema(projectBoardApp, { freshDatabase: true })
        await executeQuery(PROJECTS_AND_TASKS)
        await page.goto('/projects')
        const project = (name: string) =>
          page.locator('[data-testid="project-row"]').filter({ hasText: name })
        await expect(project('Kiln rebuild').getByTestId('task-title')).toHaveText([
          'Order firebricks',
          'Rewire the controller',
        ])
        await expect(project('Spring catalogue').getByTestId('task-title')).toHaveText([
          'Photograph the glazes',
        ])
        await loadMoreOf(page).click()
        await expect(project('Studio open day').getByTestId('task-title')).toHaveText([
          'Print the invitations',
        ])
        await expect(page.locator('[data-testid="project-row"]')).toHaveCount(3)
      })

      await test.step('APP-PAGES-DATA-098: the windows count only her rows, and a page past hers draws her first page as a page past every row does', async () => {
        await startServerWithSchema(shelfApp, { freshDatabase: true })
        await executeQuery(SHELF_ITEMS)
        await createAuthenticatedUser({
          name: 'Inès Garnier',
          email: 'ines@atelier-garnier.example',
        })
        await page.goto('/shelf')
        await expect(shownItems(page)).toHaveText(PUBLISHED.slice(0, 5))
        const pager = page.getByRole('navigation', { name: /pagination/i })
        const entry = (n: string) =>
          pager
            .getByRole('link', { name: n, exact: true })
            .or(pager.getByRole('button', { name: n, exact: true }))
        await expect(entry('2')).toHaveCount(1)
        await expect(entry('3')).toHaveCount(0)
        await expect(page.getByRole('status').filter({ hasText: /^Page/ })).toHaveText(
          'Page 1 of 2'
        )
        await page.goto('/shelf?items.page=2')
        await expect(shownItems(page)).toHaveText(PUBLISHED.slice(5))
        const pastHers = await page.goto('/shelf?items.page=3')
        const pastHersHtml = await pastHers?.text()
        await expect(shownItems(page)).toHaveText(PUBLISHED.slice(0, 5))
        const pastEvery = await page.goto('/shelf?items.page=4')
        await expect(shownItems(page)).toHaveText(PUBLISHED.slice(0, 5))
        expect(pastHers?.status()).toBe(200)
        expect(pastEvery?.status()).toBe(200)
        expect(pastHersHtml).toContain('Item 01')
        for (const hidden of UNPUBLISHED) expect(pastHersHtml).not.toContain(hidden)
      })

      await test.step('APP-PAGES-DATA-099: a filter change returns the list on its channel to page 1, while a list on no channel keeps its window', async () => {
        await startServerWithSchema(collectionApp, { freshDatabase: true })
        await executeQuery(COLLECTION_ITEMS)
        await page.goto('/collection')
        await waitForIslandReady(page, '[data-island="filter-bar"]')
        const pager = page.getByRole('navigation', { name: /pagination/i })
        await pager
          .getByRole('link', { name: '2', exact: true })
          .or(pager.getByRole('button', { name: '2', exact: true }))
          .click()
        await expect(shownItems(page)).toHaveText(itemTitles(4, 6))
        await loadMoreOf(page).click()
        await expect(shownIn(page, 'archive')).toHaveText(itemTitles(1, 6))
        await expect(page).toHaveURL(/[?&]items\.page=2(?:&|$)/)
        const bar = page.getByTestId('bar')
        await openFilterRows(bar)
        await fillFilterRow(filterRow(bar, 1), {
          field: 'category',
          operator: 'eq',
          value: 'Glaze',
        })
        await expect(shownItems(page)).toHaveText(['Item 01', 'Item 03', 'Item 05'])
        await expect(pager.locator('[aria-current="page"]')).toHaveText('1')
        await expect(page).not.toHaveURL(/[?&]items\.page=/)
        await expect(shownIn(page, 'archive')).toHaveText(itemTitles(1, 6))
        await expect(page).toHaveURL(/[?&]archive\.page=2(?:&|$)/)
      })

      for (const databaseEngine of ['sqlite', 'postgres'] as const) {
        await test.step(`APP-PAGES-DATA-100: a further window costs one request, no document load, and the first window's statements (${databaseEngine})`, async () => {
          await startServerWithSchema(catalogueApp, {
            databaseEngine,
            env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
            freshDatabase: true,
            mode: 'spawn',
          })
          await executeQuery(TWELVE_ITEMS)
          const first = await warmStatements(request, '/children-loadmore')
          const second = await warmStatements(request, '/children-loadmore?items.page=2')
          const drawn = await (await request.get('/children-loadmore?items.page=2')).text()
          expect(drawn).toContain('Item 10')
          expect(first).toBeGreaterThan(0)
          // cost-compare: uncached -- a visitor's records read is never kept by the read-set cache
          expect(second, `first page ran ${first} statements, two loads ran ${second}`).toBe(first)
          await page.goto('/children-loadmore')
          await expect(shownItems(page)).toHaveText(itemTitles(1, 5))
          const asked: string[] = []
          const listen = (sent: Request) => {
            if (['document', 'fetch', 'xhr'].includes(sent.resourceType()))
              asked.push(sent.resourceType())
          }
          page.on('request', listen)
          await loadMoreOf(page).click()
          await expect(shownItems(page)).toHaveText(itemTitles(1, 10))
          page.off('request', listen)
          expect(asked).toHaveLength(1)
          expect(asked).not.toContain('document')
        })
      }
    }
  )
})

// ─────────────────────────────────────────────────────────────────────────────
// A list pages in every shape it is drawn in (APP-PAGES-DATA-089 … -094)
//
// A catalogue of twelve items in position order, one list per page, drawn either from `children`
// (its own row markup) or from `listDisplay.itemTemplate`, paged by `dataSource.pagination` or by
// `dataSource.limit` with `listDisplay.loadMore`. The item-template list limited with a Load more
// button is the control of -092.
// ─────────────────────────────────────────────────────────────────────────────

/** Twelve catalogue items, « Item 01 » to « Item 12 », in position order. */
const TWELVE_ITEMS = Array.from(
  { length: 12 },
  (_, i) =>
    `INSERT INTO items (title, position) VALUES ('Item ${String(i + 1).padStart(2, '0')}', ${i + 1})`
)

/** « Item <from> » to « Item <to> », as the list should show them. */
const itemTitles = (from: number, to: number): string[] =>
  Array.from({ length: to - from + 1 }, (_, i) => `Item ${String(from + i).padStart(2, '0')}`)

/** The item titles the list `listId` shows, in document order. */
const shownIn = (page: Page, listId: string) => page.locator(`#${listId}`).getByText(/^Item \d{2}$/)

/** The item titles the list `#items` shows, in document order. */
const shownItems = (page: Page) => shownIn(page, 'items')

/**
 * The list's Load more, found by its name whatever element carries it: a link
 * reaches the next window before scripts, a button may stand in once they run.
 */
const loadMoreOf = (page: Page) =>
  page
    .getByRole('link', { name: /load more/i })
    .or(page.getByRole('button', { name: /load more/i }))

/** The statements a warm read of `address` runs, read once to warm it, then again. */
const warmStatements = async (request: APIRequestContext, address: string): Promise<number> => {
  await request.get(address)
  const warm = await request.get(address)
  expect(warm.status()).toBe(200)
  return Number(warm.headers()['x-sovrium-db-queries'])
}

const BY_POSITION = [{ field: 'position', direction: 'asc' as const }]

/** A row drawn from the list's own markup: the title, in a tall box (five rows outrun the screen). */
const ITEM_ROW = [
  {
    type: 'container' as const,
    props: { className: 'min-h-48' },
    children: [{ type: 'text' as const, element: 'span' as const, content: '$record.title' }],
  },
]

/** One page per list shape, each list `#items`. */
const catalogueApp = {
  name: 'repro-list-pagination',
  tables: [
    {
      id: 1,
      name: 'items',
      permissions: { read: 'all' as const },
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'position', type: 'integer' as const },
      ],
    },
  ],
  pages: [
    {
      name: 'children-loadmore',
      path: '/children-loadmore',
      meta: { lang: 'en-US', title: 'Catalogue', description: 'Paged by Load more' },
      components: [
        {
          type: 'list' as const,
          props: { id: 'items' },
          dataSource: {
            table: 'items',
            sort: BY_POSITION,
            pagination: { pageSize: 5, style: 'loadMore' as const },
          },
          children: ITEM_ROW,
        },
      ],
    },
    {
      name: 'children-numbered',
      path: '/children-numbered',
      meta: { lang: 'en-US', title: 'Catalogue', description: 'Paged by numbers' },
      components: [
        {
          type: 'list' as const,
          props: { id: 'items' },
          dataSource: {
            table: 'items',
            sort: BY_POSITION,
            pagination: { pageSize: 5, style: 'numbered' as const },
          },
          children: ITEM_ROW,
        },
      ],
    },
    {
      name: 'children-infinite',
      path: '/children-infinite',
      meta: { lang: 'en-US', title: 'Catalogue', description: 'Paged as the reader scrolls' },
      components: [
        {
          type: 'list' as const,
          props: { id: 'items' },
          dataSource: {
            table: 'items',
            sort: BY_POSITION,
            pagination: { pageSize: 5, style: 'infinite' as const },
          },
          children: ITEM_ROW,
        },
      ],
    },
    {
      name: 'children-limit-button',
      path: '/children-limit-button',
      meta: { lang: 'en-US', title: 'Catalogue', description: 'Limited, with Load more' },
      components: [
        {
          type: 'list' as const,
          props: { id: 'items' },
          dataSource: { table: 'items', sort: BY_POSITION, limit: 5 },
          listDisplay: { loadMore: 'button' as const },
          children: ITEM_ROW,
        },
      ],
    },
    {
      name: 'two-lists',
      path: '/two-lists',
      meta: { lang: 'en-US', title: 'Catalogue', description: 'Two lists, each paged its own way' },
      components: [
        {
          type: 'list' as const,
          props: { id: 'items' },
          dataSource: {
            table: 'items',
            sort: BY_POSITION,
            pagination: { pageSize: 5, style: 'numbered' as const },
          },
          children: ITEM_ROW,
        },
        {
          type: 'list' as const,
          props: { id: 'latest' },
          dataSource: {
            table: 'items',
            sort: [{ field: 'position', direction: 'desc' as const }],
            pagination: { pageSize: 4, style: 'loadMore' as const },
          },
          children: ITEM_ROW,
        },
      ],
    },
    {
      name: 'template-loadmore',
      path: '/template-loadmore',
      meta: { lang: 'en-US', title: 'Catalogue', description: 'A template, paged by Load more' },
      components: [
        {
          type: 'list' as const,
          props: { id: 'items' },
          dataSource: {
            table: 'items',
            sort: BY_POSITION,
            pagination: { pageSize: 5, style: 'loadMore' as const },
          },
          listDisplay: { itemTemplate: { title: '$record.title' } },
        },
      ],
    },
    {
      name: 'template-limit-button',
      path: '/template-limit-button',
      meta: {
        lang: 'en-US',
        title: 'Catalogue',
        description: 'A template, limited, with Load more',
      },
      components: [
        {
          type: 'list' as const,
          props: { id: 'items' },
          dataSource: { table: 'items', sort: BY_POSITION, limit: 5 },
          listDisplay: { itemTemplate: { title: '$record.title' }, loadMore: 'button' as const },
        },
      ],
    },
  ],
}

/** Three studio projects and their tasks, each task naming its project by id. */
const PROJECTS_AND_TASKS = [
  "INSERT INTO projects (id, name) VALUES (101, 'Kiln rebuild'), (102, 'Spring catalogue'), (103, 'Studio open day')",
  `INSERT INTO tasks (title, project_id) VALUES
    ('Order firebricks', 101), ('Rewire the controller', 101),
    ('Photograph the glazes', 102), ('Print the invitations', 103)`,
]

/** A board of projects paged two at a time, each row listing its own tasks. */
const projectBoardApp = {
  name: 'studio-projects',
  tables: [
    {
      id: 1,
      name: 'projects',
      permissions: { read: 'all' as const },
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
    },
    {
      id: 2,
      name: 'tasks',
      permissions: { read: 'all' as const },
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'project_id', type: 'integer' as const },
      ],
    },
  ],
  pages: [
    {
      name: 'projects',
      path: '/projects',
      meta: { lang: 'en-US', title: 'Projects', description: 'Studio projects and their tasks' },
      components: [
        {
          type: 'list' as const,
          props: { id: 'projects' },
          dataSource: {
            table: 'projects',
            sort: [{ field: 'name', direction: 'asc' as const }],
            pagination: { pageSize: 2, style: 'loadMore' as const },
          },
          children: [
            {
              type: 'container' as const,
              props: { 'data-testid': 'project-row' },
              children: [
                { type: 'text' as const, element: 'h2' as const, content: '$record.name' },
                {
                  type: 'list' as const,
                  dataSource: {
                    table: 'tasks',
                    sort: [{ field: 'title', direction: 'asc' as const }],
                    filter: [{ field: 'project_id', operator: 'eq' as const, value: '$record.id' }],
                  },
                  children: [
                    {
                      type: 'text' as const,
                      element: 'span' as const,
                      props: { 'data-testid': 'task-title' },
                      content: '$record.title',
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
  ],
}

// ─────────────────────────────────────────────────────────────────────────────
// A list's window, its bound, its total and what resets it (APP-PAGES-DATA-095 … -100)
// ─────────────────────────────────────────────────────────────────────────────

/** The positions on the shelf a reader may read: the published ones. */
const PUBLISHED_POSITIONS = [1, 3, 5, 7, 9, 11, 12]

/** Twelve shelf items, the seven at {@link PUBLISHED_POSITIONS} published. */
const SHELF_ITEMS = Array.from(
  { length: 12 },
  (_, i) =>
    `INSERT INTO items (title, position, published) VALUES ('Item ${String(i + 1).padStart(2, '0')}', ${i + 1}, ${PUBLISHED_POSITIONS.includes(i + 1) ? 'TRUE' : 'FALSE'})`
)

const titleAt = (position: number): string => `Item ${String(position).padStart(2, '0')}`

/** The published titles, in position order: the reader's whole list. */
const PUBLISHED = PUBLISHED_POSITIONS.map(titleAt)

/** The titles hidden from the reader by the row rule. */
const UNPUBLISHED = Array.from({ length: 12 }, (_, i) => i + 1)
  .filter((position) => !PUBLISHED_POSITIONS.includes(position))
  .map(titleAt)

/** A shelf whose signed-in readers read only the published items, five to a numbered page. */
const shelfApp = {
  name: 'atelier-shelf',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'items',
      permissions: { read: 'authenticated' as const },
      rowLevelPermissions: {
        read: { when: { field: 'published', operator: 'eq' as const, value: true } },
      },
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'position', type: 'integer' as const },
        { id: 3, name: 'published', type: 'checkbox' as const },
      ],
    },
  ],
  pages: [
    {
      name: 'shelf',
      path: '/shelf',
      meta: { lang: 'en-US', title: 'Shelf', description: 'The published items, by page' },
      components: [
        {
          type: 'list' as const,
          props: { id: 'items' },
          dataSource: {
            table: 'items',
            sort: BY_POSITION,
            pagination: { pageSize: 5, style: 'numbered' as const },
          },
          children: ITEM_ROW,
        },
      ],
    },
  ],
}

/** Twelve items in position order, the odd positions glazes and the even ones clays. */
const COLLECTION_ITEMS = Array.from(
  { length: 12 },
  (_, i) =>
    `INSERT INTO items (title, position, category) VALUES ('${titleAt(i + 1)}', ${i + 1}, '${i % 2 === 0 ? 'Glaze' : 'Clay'}')`
)

/** A short row, so both lists and the bar fit the screen. */
const SHORT_ROW = [{ type: 'text' as const, element: 'span' as const, content: '$record.title' }]

/**
 * A collection page: a filter bar over the catalogue, the catalogue on its
 * channel numbered three to a page, and an archive on no channel appended
 * three at a time.
 */
const collectionApp = {
  name: 'atelier-collection',
  tables: [
    {
      id: 1,
      name: 'items',
      permissions: { read: 'all' as const },
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'position', type: 'integer' as const },
        { id: 3, name: 'category', type: 'single-line-text' as const },
      ],
    },
  ],
  pages: [
    {
      name: 'collection',
      path: '/collection',
      meta: { lang: 'en-US', title: 'Collection', description: 'The catalogue, filtered' },
      components: [
        {
          type: 'filter-bar' as const,
          props: { 'data-testid': 'bar' },
          publishes: { bindTo: 'shelf' },
          fields: [
            {
              name: 'category',
              label: 'Category',
              kind: 'select' as const,
              options: [
                { value: 'Glaze', label: 'Glaze' },
                { value: 'Clay', label: 'Clay' },
              ],
            },
          ],
        },
        {
          type: 'list' as const,
          props: { id: 'items' },
          dataSource: {
            table: 'items',
            sort: BY_POSITION,
            pagination: { pageSize: 3, style: 'numbered' as const },
            bindTo: 'shelf',
            sharedFilter: {},
          },
          children: SHORT_ROW,
        },
        {
          type: 'list' as const,
          props: { id: 'archive' },
          dataSource: {
            table: 'items',
            sort: BY_POSITION,
            pagination: { pageSize: 3, style: 'loadMore' as const },
          },
          children: SHORT_ROW,
        },
      ],
    },
  ],
}
