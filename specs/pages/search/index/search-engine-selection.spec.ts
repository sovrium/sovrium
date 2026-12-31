/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { ExecuteQueryFn } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Search Engine Selection: the engine chooses where a search
 * list searches.
 *
 * Source: docs/user-stories/as-developer/pages/search/index.md
 * User Story: US-PAGES-SEARCH-001
 *
 * A search list (`type: list`, `dataSource.mode: search`) searches in one of
 * three places, chosen per query from facts the engine already holds:
 *
 * - every row the list may show is on the page: the browser filters them, over
 *   `searchFields` when declared and over every text the row shows otherwise
 *   (`-001`);
 * - more rows than one page, on a table declaring a `fullTextSearch` field:
 *   the database answers by word, ranked (`-002`);
 * - more rows than one page, no word index: the database answers by substring
 *   (`-003`).
 *
 * Its box sends a query 250 ms after the last keystroke (`-004`), and an older
 * answer never replaces a newer one (`-006`). The keys that used to choose
 * the engine and the pause are refused (`-005`).
 *
 * When nothing matches exactly, both places try again tolerating one typo per
 * word (US-PAGES-SEARCH-007): the browser over the rows it holds (`-007`), the
 * database over the whole table (`-008`).
 */

/** Every records request the page sends for `table`, as the `q` it carried and when it left. */
function watchSearches(
  page: Page,
  table: string
): () => ReadonlyArray<{ readonly q: string; readonly at: number }> {
  const searches: Array<{ readonly q: string; readonly at: number }> = []
  page.on('request', (request) => {
    const url = new URL(request.url())
    const q = url.searchParams.get('q')
    if (url.pathname === `/api/tables/${table}/records` && q !== null && q !== '') {
      searches.push({ q, at: Date.now() })
    }
  })
  return () => [...searches]
}

/** Type `word` one letter at a time, `gapMs` apart, and return when the last letter was pressed. */
async function typeLetters(page: Page, word: string, gapMs: number): Promise<number> {
  const letters = [...word]
  for (const [index, letter] of letters.entries()) {
    await page.keyboard.press(letter)
    if (index < letters.length - 1) await page.waitForTimeout(gapMs)
  }
  return Date.now()
}

// ---------------------------------------------------------------------------
// -001: a small list, searched in the browser
// ---------------------------------------------------------------------------

const AUTHORS = ['Ursula Le Guin', 'Octavia Butler', 'Ted Chiang'] as const

/** Thirty books by three authors: a list that fits on one page. */
const READING_LIST_APP = {
  name: 'reading-list',
  tables: [
    {
      id: 1,
      name: 'books',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'author', type: 'single-line-text' },
      ],
      permissions: { read: 'all' },
    },
  ],
  pages: [
    {
      name: 'books',
      path: '/books',
      meta: { lang: 'en-US', title: 'Books', description: 'The reading list' },
      components: [
        {
          type: 'list',
          props: { id: 'book-search' },
          dataSource: { table: 'books', mode: 'search' },
          children: [
            { type: 'text', props: { 'data-testid': 'book-title' }, content: '$record.title' },
            { type: 'text', content: '$record.author' },
          ],
        },
      ],
    },
  ],
} as const

/** Ten books by each of the three authors. */
const seedReadingList = async (executeQuery: ExecuteQueryFn): Promise<void> => {
  const rows = AUTHORS.flatMap((author) =>
    Array.from({ length: 10 }, (_, index) => `('Volume ${index + 1} by ${author}', '${author}')`)
  )
  await executeQuery(`INSERT INTO books (title, author) VALUES ${rows.join(', ')}`)
}

/** APP-SEARCH-ENGINE-001: the browser filters a list whose rows are all on the page. */
const expectSmallListSearchesInTheBrowser = async (page: Page): Promise<void> => {
  // WHEN: The reader opens the reading list
  const response = await page.goto('/books')

  // THEN: Every one of the thirty books is on the page already
  const html = (await response?.text()) ?? ''
  expect(html).toContain('Volume 10 by Ted Chiang')
  const list = page.locator('#book-search')
  const titles = list.getByTestId('book-title')
  await expect(titles).toHaveCount(30)

  // WHEN: The reader types an author's name, which no searchFields names
  const searches = watchSearches(page, 'books')
  await list.locator('input[type="search"]').fill('Octavia')

  // THEN: The list keeps that author's ten books, found in the text each row shows
  await expect(titles).toHaveCount(10)
  await expect(titles.first()).toHaveText('Volume 1 by Octavia Butler')

  // AND: No request was sent: the rows were filtered where they already were
  await page.waitForTimeout(600)
  expect(searches()).toEqual([])
}

// ---------------------------------------------------------------------------
// -002: a large list over a word index
// ---------------------------------------------------------------------------

/**
 * A log store whose `body` is searchable by word, and a Logs page whose search
 * list declares nothing about where to search, within production lines only.
 */
const FTS_LOGS_APP = {
  name: 'monitoring',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'logs',
      fields: [
        { id: 1, name: 'environment', type: 'single-line-text' },
        { id: 2, name: 'service', type: 'single-line-text' },
        { id: 3, name: 'body', type: 'long-text', fullTextSearch: true },
      ],
      permissions: { read: 'authenticated' },
    },
  ],
  pages: [
    {
      name: 'logs',
      path: '/logs',
      meta: { lang: 'en-US', title: 'Logs', description: 'Search the production logs' },
      components: [
        {
          type: 'list',
          props: { id: 'log-search' },
          dataSource: {
            table: 'logs',
            mode: 'search',
            filter: [{ field: 'environment', operator: 'eq', value: 'production' }],
            limit: 20,
          },
          children: [{ type: 'text', content: '$record.body' }],
        },
      ],
    },
  ],
} as const

const INVOICE_LOCK = 'timeout waiting for invoice lock'
const STAGING_LOCK = 'timeout waiting for staging lock'
const REPEATED_TIMEOUT = 'timeout then timeout then timeout'
const FIRST_REQUEST_LINE = 'GET /api/tables/orders/records 200 in 1 ms, request 1'

/** 10,000 production request lines, then the three lines the search is about. */
const seedFtsLogs = async (executeQuery: ExecuteQueryFn): Promise<void> => {
  await executeQuery(
    `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 10000)
     INSERT INTO logs (environment, service, body)
     SELECT 'production', 'orders', 'GET /api/tables/orders/records 200 in ' || (i % 97) || ' ms, request ' || i FROM n`
  )
  await executeQuery(
    `INSERT INTO logs (environment, service, body) VALUES
       ('production', 'billing', '${INVOICE_LOCK}'),
       ('staging', 'billing', '${STAGING_LOCK}'),
       ('production', 'worker', '${REPEATED_TIMEOUT}')`
  )
}

/** APP-SEARCH-ENGINE-002: the page ships the first rows, and the database answers by word. */
const expectLargeListSearchesTheWordIndex = async (page: Page): Promise<void> => {
  // WHEN: The operator opens the Logs page
  const response = await page.goto('/logs')

  // THEN: The page carries the first rows only — none of the lines inserted
  // after the 10,000 request lines is in its HTML
  expect(response?.status()).toBe(200)
  const html = (await response?.text()) ?? ''
  expect(html).not.toContain(INVOICE_LOCK)
  expect(html).not.toContain(REPEATED_TIMEOUT)
  const list = page.locator('#log-search')
  await expect(list.getByText(FIRST_REQUEST_LINE, { exact: true })).toBeVisible()

  // WHEN: The operator types a word into the search box
  const asked = page.waitForResponse(
    (answer) =>
      answer.url().includes('/api/tables/logs/records') &&
      new URL(answer.url()).searchParams.get('q') === 'timeout'
  )
  await list.locator('input[type="search"]').fill('timeout')
  expect((await asked).status()).toBe(200)

  // THEN: The list shows the production lines the database finds by word,
  // most relevant first — never the staging line, which the binding filters out
  await expect(list.getByText(/timeout/)).toHaveText([REPEATED_TIMEOUT, INVOICE_LOCK])
  await expect(list.getByText(STAGING_LOCK)).toHaveCount(0)

  // WHEN: The operator types letters from the middle of a word
  await list.locator('input[type="search"]').fill('imeou')

  // THEN: Nothing is shown — the database searches words, not fragments
  await expect(list.getByText(/timeout/)).toHaveCount(0)

  // WHEN: The operator clears the box
  await list.locator('input[type="search"]').fill('')

  // THEN: The first rows come back
  await expect(list.getByText(FIRST_REQUEST_LINE, { exact: true })).toBeVisible()
}

// ---------------------------------------------------------------------------
// -003, -004, -006: a large list with no word index
// ---------------------------------------------------------------------------

const CHECKOUT_TIMEOUT = 'server timeout on checkout'
const LEDGER_DRIFT = 'timestamp drift on the ledger'

/** A notebook of 300 notes, none of them indexed by word. */
const NOTEBOOK_APP = {
  name: 'notebook',
  tables: [
    {
      id: 1,
      name: 'notes',
      fields: [{ id: 1, name: 'body', type: 'single-line-text' }],
      permissions: { read: 'all' },
    },
  ],
  pages: [
    {
      name: 'notes',
      path: '/notes',
      meta: { lang: 'en-US', title: 'Notes', description: 'The incident notebook' },
      components: [
        {
          type: 'list',
          props: { id: 'note-search' },
          dataSource: { table: 'notes', mode: 'search', limit: 20 },
          children: [{ type: 'text', props: { 'data-testid': 'note' }, content: '$record.body' }],
        },
      ],
    },
  ],
} as const

/** 297 stand-up notes, then the three incidents the searches are about. */
const seedNotebook = async (executeQuery: ExecuteQueryFn): Promise<void> => {
  const standups = Array.from({ length: 297 }, (_, index) => `('weekly standup ${index + 1}')`)
  await executeQuery(`INSERT INTO notes (body) VALUES ${standups.join(', ')}`)
  await executeQuery(
    `INSERT INTO notes (body) VALUES ('${CHECKOUT_TIMEOUT}'), ('${LEDGER_DRIFT}'), ('disk full on backup host')`
  )
}

/** APP-SEARCH-ENGINE-003: the database finds the rows containing the typed letters. */
const expectLargeListSearchesBySubstring = async (page: Page): Promise<void> => {
  // WHEN: The reader opens the notebook
  const response = await page.goto('/notes')

  // THEN: The page carries the first rows only
  const html = (await response?.text()) ?? ''
  expect(html).not.toContain(CHECKOUT_TIMEOUT)
  const list = page.locator('#note-search')
  await expect(list.getByTestId('note').first()).toHaveText('weekly standup 1')

  // WHEN: The reader types letters from the middle of a word
  const asked = page.waitForRequest(
    (request) =>
      new URL(request.url()).pathname === '/api/tables/notes/records' &&
      new URL(request.url()).searchParams.get('q') === 'imeou'
  )
  await list.locator('input[type="search"]').fill('imeou')
  await asked

  // THEN: The database answers with the one note containing them, a note the page never carried
  await expect(list.getByTestId('note')).toHaveText([CHECKOUT_TIMEOUT])
}

/** APP-SEARCH-ENGINE-004: one query per word, sent 250 ms after the last letter. */
const expectOneQueryAfterThePause = async (page: Page): Promise<void> => {
  // GIVEN: The notebook is open
  await page.goto('/notes')
  const list = page.locator('#note-search')
  await expect(list.getByTestId('note').first()).toHaveText('weekly standup 1')
  const searches = watchSearches(page, 'notes')

  // WHEN: The reader types "timeout", one letter every 100 ms
  await list.locator('input[type="search"]').click()
  const lastLetterAt = await typeLetters(page, 'timeout', 100)

  // THEN: The list finds the checkout note
  await expect(list.getByTestId('note')).toHaveText([CHECKOUT_TIMEOUT])

  // AND: Once a second has passed for any late request, one query was sent,
  // for the whole word, no sooner than the pause after the last letter
  await page.waitForTimeout(1000)
  const sent = searches()
  expect(sent.map((search) => search.q)).toEqual(['timeout'])
  expect(sent[0]!.at - lastLetterAt).toBeGreaterThanOrEqual(200)
}

/** APP-SEARCH-ENGINE-006: a late answer to an older query is dropped. */
const expectLateAnswerIsDropped = async (page: Page): Promise<void> => {
  // GIVEN: The database answers "time" slowly, and every other query at once
  await page.route(
    (url) => url.pathname === '/api/tables/notes/records' && url.searchParams.get('q') === 'time',
    async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1500))
      await route.continue()
    }
  )
  await page.goto('/notes')
  const list = page.locator('#note-search')
  const box = list.locator('input[type="search"]')
  await expect(list.getByTestId('note').first()).toHaveText('weekly standup 1')

  // WHEN: The reader types "time", waits for its query to leave, then completes "timeout"
  const slowAsked = page.waitForRequest(
    (request) => new URL(request.url()).searchParams.get('q') === 'time'
  )
  await box.fill('time')
  await slowAsked
  await box.fill('timeout')

  // THEN: The newer answer is shown
  await expect(list.getByTestId('note')).toHaveText([CHECKOUT_TIMEOUT])

  // AND: When the slow answer to "time" would have landed, the ledger note it
  // carries never appears: the rows stay those of "timeout"
  await page.waitForTimeout(2000)
  await expect(list.getByText(LEDGER_DRIFT)).toHaveCount(0)
  await expect(list.getByTestId('note')).toHaveText([CHECKOUT_TIMEOUT])
}

// ---------------------------------------------------------------------------
// -007, -008: one typo per word is tolerated when nothing matches exactly (DEC-1888)
// ---------------------------------------------------------------------------

/** APP-SEARCH-ENGINE-007: the browser finds the author one swapped letter away, asking nobody. */
const expectSmallListToleratesATypo = async (page: Page): Promise<void> => {
  // GIVEN: The reading list is open, its thirty books on the page
  await page.goto('/books')
  const list = page.locator('#book-search')
  const titles = list.getByTestId('book-title')
  await expect(titles).toHaveCount(30)
  const searches = watchSearches(page, 'books')

  // AND: A query no row matches exactly empties the list (the control)
  await list.locator('input[type="search"]').fill('Okonkwo')
  await expect(titles).toHaveCount(0)

  // WHEN: The reader types the author's name with two letters swapped
  await list.locator('input[type="search"]').fill('Octavai')

  // THEN: The list keeps that author's ten books, one swap away from what she typed
  await expect(titles).toHaveCount(10)
  await expect(titles.first()).toHaveText('Volume 1 by Octavia Butler')

  // AND: No request was sent: the rows were searched where they already were
  await page.waitForTimeout(600)
  expect(searches()).toEqual([])
}

/** APP-SEARCH-ENGINE-008: the database finds the note one missing letter away. */
const expectLargeListToleratesATypo = async (page: Page): Promise<void> => {
  // GIVEN: The notebook is open, showing its first rows only
  await page.goto('/notes')
  const list = page.locator('#note-search')
  await expect(list.getByTestId('note').first()).toHaveText('weekly standup 1')

  // WHEN: The reader types "timout", missing one letter of "timeout"
  const asked = page.waitForResponse(
    (answer) =>
      new URL(answer.url()).pathname === '/api/tables/notes/records' &&
      new URL(answer.url()).searchParams.get('q') === 'timout'
  )
  await list.locator('input[type="search"]').fill('timout')
  expect((await asked).status()).toBe(200)

  // THEN: The list shows the one note the database finds one edit away, a note the page never carried
  await expect(list.getByTestId('note')).toHaveText([CHECKOUT_TIMEOUT])
}

// ---------------------------------------------------------------------------
// -005: the removed keys
// ---------------------------------------------------------------------------

/**
 * A search page whose list (and the box above it) carries `extra` keys. Typed
 * `never`: it exists to carry keys the schema refuses.
 */
const searchPageWith = (dataSource: Record<string, unknown>, box: Record<string, unknown> = {}) =>
  ({
    name: 'catalogue',
    tables: [
      {
        id: 1,
        name: 'products',
        fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
        permissions: { read: 'all' },
      },
    ],
    pages: [
      {
        name: 'products',
        path: '/products',
        components: [
          {
            type: 'search-input',
            placeholder: 'Search products',
            publishes: { bindTo: 'products', param: 'q' },
            ...box,
          },
          {
            type: 'list',
            dataSource: {
              table: 'products',
              mode: 'search',
              bindTo: 'products',
              sharedFilter: {},
              ...dataSource,
            },
            children: [{ type: 'text', content: '$record.name' }],
          },
        ],
      },
    ],
  }) as never

test.describe('US-PAGES-SEARCH-001: Search Engine Selection', () => {
  test(
    'APP-SEARCH-ENGINE-001: a search list whose rows all fit on one page filters them in the browser, over every text a row shows, and sends no request',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: A reading list of thirty books by three authors, searched with no
      // searchFields and no engine named
      await startServerWithSchema(READING_LIST_APP)
      await seedReadingList(executeQuery)

      // WHEN: The criterion helper searches the list

      // THEN: See the criterion helper
      await expectSmallListSearchesInTheBrowser(page)
    }
  )

  test(
    'APP-SEARCH-ENGINE-002: a search list over a table with a word index ships its first rows and shows, for each query, the rows the database finds by word within the binding filter',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, createAuthenticatedUser, page }) => {
      test.setTimeout(120_000)
      // GIVEN: A Logs page whose search list names no engine, over a table of
      // 10,000 production request lines, two production timeout lines and one
      // staging timeout line, and a signed-in operator
      await startServerWithSchema(FTS_LOGS_APP)
      await seedFtsLogs(executeQuery)
      await createAuthenticatedUser()

      // WHEN: The criterion helper sends its searches

      // THEN: See the criterion helper
      await expectLargeListSearchesTheWordIndex(page)
    }
  )

  test(
    'APP-SEARCH-ENGINE-003: a search list over a large table with no word index asks the database, which finds the rows containing the typed letters',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: A notebook of 300 notes, none indexed by word, searched by a list
      // showing 20 at a time
      await startServerWithSchema(NOTEBOOK_APP)
      await seedNotebook(executeQuery)

      // WHEN: The criterion helper searches part of a word

      // THEN: See the criterion helper
      await expectLargeListSearchesBySubstring(page)
    }
  )

  test(
    'APP-SEARCH-ENGINE-004: a search box sends one query for a word typed letter by letter, 250 ms after the last letter',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: The 300-note notebook, whose list asks the database
      await startServerWithSchema(NOTEBOOK_APP)
      await seedNotebook(executeQuery)

      // WHEN: The criterion helper types a word slowly

      // THEN: See the criterion helper
      await expectOneQueryAfterThePause(page)
    }
  )

  test(
    'APP-SEARCH-ENGINE-005: a data source declaring searchEngine or debounceMs, or a search box declaring debounceMs, is refused, naming what the engine now does',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A search list naming its engine
      // WHEN: The config is validated
      // THEN: It is refused, and the message says where the engine now searches
      await expect(startServerWithSchema(searchPageWith({ searchEngine: 'fts' }))).rejects.toThrow(
        /`searchEngine` has been removed[\s\S]*`fullTextSearch`/
      )

      // GIVEN: A search list naming its own pause
      // WHEN: The config is validated
      // THEN: It is refused, naming the pause every search box now waits
      await expect(startServerWithSchema(searchPageWith({ debounceMs: 300 }))).rejects.toThrow(
        /`debounceMs` has been removed[\s\S]*250 ms/
      )

      // GIVEN: A search box naming its own pause
      // WHEN: The config is validated
      // THEN: It is refused, naming the same pause
      await expect(startServerWithSchema(searchPageWith({}, { debounceMs: 500 }))).rejects.toThrow(
        /`debounceMs` has been removed[\s\S]*250 ms/
      )
    }
  )

  test(
    'APP-SEARCH-ENGINE-006: an answer to an older query that arrives late never replaces the rows of a newer one',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: The 300-note notebook, whose list asks the database
      await startServerWithSchema(NOTEBOOK_APP)
      await seedNotebook(executeQuery)

      // WHEN: The criterion helper lets an older answer arrive after a newer one

      // THEN: See the criterion helper
      await expectLateAnswerIsDropped(page)
    }
  )

  test(
    'APP-SEARCH-ENGINE-007: a search list whose rows are all on the page shows the rows one letter away from what the reader typed, without sending a request',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: The reading list of thirty books, searched in the browser
      await startServerWithSchema(READING_LIST_APP)
      await seedReadingList(executeQuery)

      // WHEN: The criterion helper types an author's name with two letters swapped

      // THEN: See the criterion helper
      await expectSmallListToleratesATypo(page)
    }
  )

  test(
    'APP-SEARCH-ENGINE-008: a search list over a large table shows the row the database finds one letter away from what the reader typed',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: The 300-note notebook, whose list asks the database
      await startServerWithSchema(NOTEBOOK_APP)
      await seedNotebook(executeQuery)

      // WHEN: The criterion helper types a word missing one letter

      // THEN: See the criterion helper
      await expectLargeListToleratesATypo(page)
    }
  )

  test(
    'APP-SEARCH-ENGINE-REGRESSION: a search list searches where its rows are, once per word, and keeps the newest answer',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, createAuthenticatedUser, page }) => {
      test.setTimeout(180_000)
      // GIVEN: The 300-note notebook: one boot serves the three steps that read it
      await startServerWithSchema(NOTEBOOK_APP)
      await seedNotebook(executeQuery)

      await test.step('APP-SEARCH-ENGINE-003: a large list with no word index finds a substring in the database', async () => {
        await expectLargeListSearchesBySubstring(page)
      })

      await test.step('APP-SEARCH-ENGINE-004: one query per word, after the pause', async () => {
        await expectOneQueryAfterThePause(page)
      })

      await test.step('APP-SEARCH-ENGINE-006: a late answer to an older query is dropped', async () => {
        await expectLateAnswerIsDropped(page)
        await page.unrouteAll({ behavior: 'ignoreErrors' })
      })

      await test.step('APP-SEARCH-ENGINE-008: the database finds the row one missing letter away', async () => {
        await expectLargeListToleratesATypo(page)
      })

      await test.step('APP-SEARCH-ENGINE-001: a small list is searched in the browser', async () => {
        await startServerWithSchema(READING_LIST_APP, { freshDatabase: true })
        await seedReadingList(executeQuery)
        await expectSmallListSearchesInTheBrowser(page)
      })

      await test.step('APP-SEARCH-ENGINE-007: the browser finds the rows one swapped letter away', async () => {
        await expectSmallListToleratesATypo(page)
      })

      await test.step('APP-SEARCH-ENGINE-002: a large list over a word index searches by word in the database', async () => {
        await startServerWithSchema(FTS_LOGS_APP, { freshDatabase: true })
        await seedFtsLogs(executeQuery)
        await createAuthenticatedUser()
        await expectLargeListSearchesTheWordIndex(page)
      })

      await test.step('APP-SEARCH-ENGINE-005: searchEngine and debounceMs are refused, naming what the engine now does', async () => {
        await expect(
          startServerWithSchema(searchPageWith({ searchEngine: 'fts' }))
        ).rejects.toThrow(/`searchEngine` has been removed[\s\S]*`fullTextSearch`/)
        await expect(startServerWithSchema(searchPageWith({ debounceMs: 300 }))).rejects.toThrow(
          /`debounceMs` has been removed[\s\S]*250 ms/
        )
        await expect(
          startServerWithSchema(searchPageWith({}, { debounceMs: 500 }))
        ).rejects.toThrow(/`debounceMs` has been removed[\s\S]*250 ms/)
      })
    }
  )
})
