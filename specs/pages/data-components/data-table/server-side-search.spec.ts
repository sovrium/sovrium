/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { Locator, Page, Request } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the `table` **search box searching the SERVER, once**.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-table.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-TABLE-SERVER-SEARCH
 *
 * The search box is a `search-input` on the page publishing the query as `q` on the channel the
 * grid subscribes to (`dataSource.bindTo` + `sharedFilter: {}`). The query reaches the records
 * route as `?q=`, and the grid must render what the server matched without narrowing it a second
 * time.
 *
 * ## Two layers, one of which filters
 *
 * Two layers can filter a grid — the records route (`?q=`) and TanStack's in-memory `globalFilter`
 * — and EXACTLY ONE must. The island decides from the response's own declaration, `appliedQuery`,
 * read by KEY PRESENCE.
 *
 * A second narrowing in the browser would not be symmetrical with the first. It sees only the
 * columns the grid RENDERS, because a field absent from `columns` never becomes a TanStack column
 * at all (`columns.tsx` → `buildColumns`: an explicit `columnConfig` REPLACES the auto-generated
 * set). So it would discard a row the server matched on an unrendered field.
 *
 * This file's fixture is built to show it: 31 products in a grid declaring `columns: [{ field:
 * 'name' }]`. Searching `SKU-ZN` makes the route return exactly the one matching row, and the grid
 * must render it.
 *
 * The trash view does not search, and its responses omit `appliedQuery` to say so
 * (`API-TABLES-RECORDS-LIST-042`).
 *
 * ## How the specs hold each other honest
 *
 * -002, -003 and -004 are the CONTROLS that stop -001 from being satisfied the wrong way: without
 * -004, a grid that simply stopped filtering would pass -001 by rendering the whole catalogue;
 * without -002 and -003 it could pass by rendering the server page and breaking the other paths.
 */

/**
 * 31 products: 'Product 01'..'Product 30' plus one distinctive 'Zinc anode
 * 50g'. Sorted by name ascending at pageSize 10 the zinc row lands LAST, on
 * page 4 — so every assertion below is also a statement about a record the
 * loaded page does not contain, which is the only way a page-local filter can
 * be told apart from a table-wide one.
 *
 * Every SKU is deliberately disjoint from every name: 'SKU-ZN' shares no
 * substring with 'Zinc anode 50g'. A term that matches only through `sku`
 * therefore cannot be matched by any filter over the rendered `name` cell,
 * which is exactly the discrimination -001 needs.
 */
const SEEDED_PRODUCT_ROWS = [
  ...Array.from({ length: 30 }, (_, index) => {
    const ordinal = String(index + 1).padStart(2, '0')
    return `('Product ${ordinal}', 'SKU-${ordinal}')`
  }),
  "('Zinc anode 50g', 'SKU-ZN')",
].join(', ')

/**
 * A products grid whose table carries TWO searchable text fields but whose
 * `columns` declares only ONE.
 *
 * That asymmetry is the fixture's whole point, and it is ordinary config rather than a contrivance:
 * a grid showing a human-readable name while the table also stores a reference the operator types
 * into the search box is the common shape (an order number behind a customer name, a slug behind a
 * title, an e-mail behind a person). A grid that renders every field could not tell the two layers
 * apart.
 */
const productsApp = {
  name: 'server-search-app',
  tables: [
    {
      name: 'products',
      fields: [
        { name: 'name', type: 'single-line-text' as const },
        { name: 'sku', type: 'single-line-text' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  pages: [
    {
      name: 'products',
      path: '/products',
      meta: { lang: 'en-US', title: 'Products', description: 'Products directory' },
      components: [
        {
          type: 'search-input' as const,
          placeholder: 'Search products',
          publishes: { bindTo: 'products', param: 'q' },
        },
        {
          type: 'table' as const,
          dataSource: { table: 'products', bindTo: 'products', sharedFilter: {} },
          // ONE column against TWO searchable fields. `sku` is searched by the
          // server and rendered by nobody.
          columns: [{ field: 'name', label: 'Product' }],
          pagination: { pageSize: 10 },
        },
      ],
    },
  ],
}

// ============================================================================
// ONE SEARCH PER WORD (APP-PAGES-DATATABLE-SERVER-SEARCH-005 … -008)
//
// The box above the grid is a `search-input` publishing `q` on the grid's
// channel. Typing a word must cost the records route one request, not one per
// keystroke — yet a reader who pastes a term or presses Enter has finished
// typing and must not wait for the pause. Every request is read off the wire
// as the `q` it carried, so the specs are blind to WHERE the pause lives (the
// box, the channel or the grid): only the requests the browser sends count.
//
// The pause is the engine's: 250 ms after the last keystroke. "At once" is
// read as the gap between the reader's act and the request it sends, both
// stamped by the clock of the machine running the browser: a paste or an Enter
// sends within 150 ms, where a term waiting for the pause would leave no sooner
// than 250 ms after the last letter typed.
// ============================================================================

/** Twenty-four contacts plus one Garnier, the name every spec below types. */
const SEEDED_CONTACT_ROWS = [
  ...Array.from({ length: 24 }, (_, index) => `('Contact ${String(index + 1).padStart(2, '0')}')`),
  "('Paul Garnier')",
].join(', ')

/** A box publishing on the grid's channel above a grid of contacts. */
const contactsPage = (path: string, options: { readonly loadMore?: boolean }) => ({
  name: path.slice(1),
  path,
  meta: { lang: 'en-US', title: 'Contacts', description: 'Contacts directory' },
  components: [
    {
      type: 'search-input' as const,
      placeholder: 'Search contacts',
      publishes: { bindTo: `contacts${path.replace('/', '-')}`, param: 'q' },
    },
    {
      type: 'table' as const,
      dataSource: {
        table: 'contacts',
        bindTo: `contacts${path.replace('/', '-')}`,
        sharedFilter: {},
        sort: [{ field: 'name', direction: 'asc' as const }],
      },
      columns: [{ field: 'name', label: 'Name' }],
      pagination: options.loadMore
        ? { pageSize: 10, style: 'loadMore' as const }
        : { pageSize: 10 },
    },
  ],
})

const contactsApp = {
  name: 'search-timing-app',
  tables: [
    {
      name: 'contacts',
      permissions: { read: 'all' as const },
      fields: [{ name: 'name', type: 'single-line-text' as const }],
    },
  ],
  pages: [
    contactsPage('/contacts', {}),
    // The same box above a grid that appends pages with Load more.
    contactsPage('/contacts-feed', { loadMore: true }),
  ],
}

/**
 * Every records request the page sends from now on, as the `q` and `offset`
 * it carried (`null` when absent), in the order they left.
 */
function watchContactReads(
  page: Page
): () => ReadonlyArray<{ readonly q: string | null; readonly offset: string | null }> {
  const reads: Array<{ readonly q: string | null; readonly offset: string | null }> = []
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (request.method() === 'GET' && url.pathname === '/api/tables/contacts/records') {
      reads.push({ q: url.searchParams.get('q'), offset: url.searchParams.get('offset') })
    }
  })
  return () => [...reads]
}

/** The terms the grid searched the records route for, in order (empty terms left out). */
const searchedTerms = (reads: ReturnType<ReturnType<typeof watchContactReads>>) =>
  reads.map((read) => read.q).filter((q): q is string => q !== null && q !== '')

/** A records request carrying the term `term`. */
const isSearchFor = (term: string) => (request: Request) => {
  const url = new URL(request.url())
  return url.pathname === '/api/tables/contacts/records' && url.searchParams.get('q') === term
}

/**
 * Paste `text` into the box the way a browser does: a `paste` event the page
 * may answer, then the inserted text announced as `insertFromPaste`. Answers
 * the wall-clock moment of the paste, as the browser read it.
 */
const pasteInto = (box: Locator, text: string): Promise<number> =>
  box.evaluate((input, value) => {
    const element = input as HTMLInputElement
    const pastedAt = Date.now()
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', value)
    const paste = new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true })
    if (!element.dispatchEvent(paste)) return pastedAt
    element.value = value
    element.dispatchEvent(
      new InputEvent('input', { bubbles: true, inputType: 'insertFromPaste', data: value })
    )
    return pastedAt
  }, text)

/** Stamp, on the page, the wall-clock moment the reader presses Enter. */
const stampEnter = (box: Locator): Promise<void> =>
  box.page().evaluate(() => {
    document.addEventListener(
      'keydown',
      (event) => {
        if (event.key === 'Enter') document.documentElement.dataset['enterAt'] = String(Date.now())
      },
      { capture: true }
    )
  })

/** The moment Enter was pressed, as stamped by {@link stampEnter}. */
const enterAt = async (box: Locator): Promise<number> =>
  Number(await box.page().locator('html').getAttribute('data-enter-at'))

/** How long after `actedAt` the request left, by the browser's own clock. */
const leftAfter = async (request: Request, actedAt: number): Promise<number> => {
  await request.response()
  return request.timing().startTime - actedAt
}

/** A paste or an Enter sends within this: a term waiting for the pause leaves no sooner than 250 ms. */
const AT_ONCE_MS = 150

/** Open a contacts page and wait for its first ten rows. */
async function openContacts(page: Page, path: string): Promise<Locator> {
  await page.goto(path)
  await expect(page.locator('tbody tr[data-row-id]')).toHaveCount(10)
  return page.getByRole('searchbox', { name: 'Search contacts' })
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-SERVER-SEARCH: the grid search box searches the server, once', () => {
  test(
    'APP-PAGES-DATATABLE-SERVER-SEARCH-001: a term the server matches on a field the grid does NOT render as a column reaches the DOM',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a 31-product grid rendering `name` only, with `sku` searchable
      // server-side and invisible to any client-side filter
      await startServerWithSchema(productsApp)
      await executeQuery(`INSERT INTO products (name, sku) VALUES ${SEEDED_PRODUCT_ROWS}`)
      await page.goto('/products')
      await expect(page.getByRole('cell', { name: 'Product 01' })).toBeVisible()
      // The target is NOT on the loaded page, so nothing below can be satisfied
      // by a filter over the rows already in the browser.
      await expect(page.getByRole('cell', { name: 'Zinc anode 50g' })).toHaveCount(0)

      // WHEN: the operator searches by the reference they know the product by
      await page.getByRole('searchbox', { name: 'Search products' }).fill('SKU-ZN')

      // THEN: the row the server matched is rendered, though the term appears in none of its
      // rendered cells.
      await expect(page.getByRole('cell', { name: 'Zinc anode 50g' })).toBeVisible()

      // AND: ONLY that row. This is what stops "delete the client filter and
      // render whatever arrives" from being wrong in the other direction — the
      // rendered page must be the page of MATCHES, not the catalogue.
      await expect(page.locator('tbody tr[data-row-id]')).toHaveCount(1)
      await expect(page.getByRole('cell', { name: 'Product 01' })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATATABLE-SERVER-SEARCH-002: a term matching the RENDERED column still finds a record that lives beyond the first page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the same grid, whose zinc product sorts onto page 4 of 4
      await startServerWithSchema(productsApp)
      await executeQuery(`INSERT INTO products (name, sku) VALUES ${SEEDED_PRODUCT_ROWS}`)
      await page.goto('/products')
      await expect(page.getByRole('cell', { name: 'Product 01' })).toBeVisible()
      await expect(page.getByRole('cell', { name: 'Zinc anode 50g' })).toHaveCount(0)

      // WHEN: the operator searches by a term that IS a rendered column value
      await page.getByRole('searchbox', { name: 'Search products' }).fill('Zinc')

      // THEN: the off-page record is found. A control: a grid that switched off the client filter
      // but stopped sending `?q=` would render the unfiltered first page and fail here.
      await expect(page.getByRole('cell', { name: 'Zinc anode 50g' })).toBeVisible()
      await expect(page.locator('tbody tr[data-row-id]')).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-DATATABLE-SERVER-SEARCH-003: clearing the search box restores the unfiltered first page rather than blanking the grid',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the grid searched down to a single row
      await startServerWithSchema(productsApp)
      await executeQuery(`INSERT INTO products (name, sku) VALUES ${SEEDED_PRODUCT_ROWS}`)
      await page.goto('/products')
      const search = page.getByRole('searchbox', { name: 'Search products' })
      await search.fill('Zinc')
      await expect(page.getByRole('cell', { name: 'Zinc anode 50g' })).toBeVisible()

      // WHEN: the operator clears the box
      await search.fill('')

      // THEN: the full first page comes back. The control for the `null` half of
      // the contract: on a cleared box the route reports `appliedQuery: null`,
      // which still means "the server filtered" and still switches the in-memory
      // filter off — so an implementation that read the echo by TRUTHINESS
      // instead of by key presence, or that treated `null` as "match nothing",
      // would leave the operator staring at a blank table with no way back but a
      // reload.
      await expect(page.locator('tbody tr[data-row-id]')).toHaveCount(10)
      await expect(page.getByRole('cell', { name: 'Product 01' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATATABLE-SERVER-SEARCH-004: a term matching no record renders no rows — the honesty control for 001',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the same populated grid
      await startServerWithSchema(productsApp)
      await executeQuery(`INSERT INTO products (name, sku) VALUES ${SEEDED_PRODUCT_ROWS}`)
      await page.goto('/products')
      await expect(page.getByRole('cell', { name: 'Product 01' })).toBeVisible()

      // WHEN: the operator searches for something in neither `name` nor `sku`
      await page.getByRole('searchbox', { name: 'Search products' }).fill('zzzz-nothing')

      // THEN: no rows. Paired with -001 this is what makes the pair honest: "stop filtering
      // client-side and render the response" passes -001 whether or not the server actually applied
      // the term, and only this spec notices when it did not — a search that answers "everything"
      // has answered nothing.
      await expect(page.getByText('No records found')).toBeVisible()
      await expect(page.getByRole('cell', { name: 'Product 01' })).toHaveCount(0)
      await expect(page.getByRole('cell', { name: 'Zinc anode 50g' })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATATABLE-SERVER-SEARCH-005: a seven-letter word typed at a normal pace costs the records route exactly one request, carrying the whole word',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: 25 contacts under a search box, which waits the engine's 250 ms
      // pause after the last keystroke
      await startServerWithSchema(contactsApp)
      await executeQuery(`INSERT INTO contacts (name) VALUES ${SEEDED_CONTACT_ROWS}`)
      const search = await openContacts(page, '/contacts')
      const reads = watchContactReads(page)

      // WHEN: the reader types "Garnier", one key every 60 ms
      await search.pressSequentially('Garnier', { delay: 60 })

      // THEN: the grid finds the contact
      await expect(page.getByRole('cell', { name: 'Paul Garnier' })).toBeVisible()
      await expect(page.locator('tbody tr[data-row-id]')).toHaveCount(1)

      // AND: once a second has passed for any late request, the records route was asked once, for
      // the whole word, and not once per keystroke.
      await page.waitForTimeout(1000)
      expect(searchedTerms(reads())).toEqual(['Garnier'])
    }
  )

  test(
    'APP-PAGES-DATATABLE-SERVER-SEARCH-006: a pasted term is searched at once, without waiting for the pause',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the contacts grid under its search box
      await startServerWithSchema(contactsApp)
      await executeQuery(`INSERT INTO contacts (name) VALUES ${SEEDED_CONTACT_ROWS}`)
      const search = await openContacts(page, '/contacts')

      // WHEN: the reader pastes "Garnier" into the box
      const searched = page.waitForRequest(isSearchFor('Garnier'))
      const pastedAt = await pasteInto(search, 'Garnier')

      // THEN: the search leaves at once, well inside the 250 ms pause a typed
      // word waits for. A paste is a finished term.
      expect(await leftAfter(await searched, pastedAt)).toBeLessThan(AT_ONCE_MS)
      await expect(page.getByRole('cell', { name: 'Paul Garnier' })).toBeVisible()
      await expect(page.locator('tbody tr[data-row-id]')).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-DATATABLE-SERVER-SEARCH-007: Enter searches at once, and the pause that follows sends no second request for the same term',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the contacts grid under its search box
      await startServerWithSchema(contactsApp)
      await executeQuery(`INSERT INTO contacts (name) VALUES ${SEEDED_CONTACT_ROWS}`)
      const search = await openContacts(page, '/contacts')
      const reads = watchContactReads(page)
      await stampEnter(search)

      // WHEN: the reader types "Garnier" and presses Enter before the pause ends
      await search.pressSequentially('Garnier', { delay: 30 })
      const searched = page.waitForRequest(isSearchFor('Garnier'))
      await search.press('Enter')

      // THEN: the search leaves at once on Enter, not when the pause runs out
      expect(await leftAfter(await searched, await enterAt(search))).toBeLessThan(AT_ONCE_MS)
      await expect(page.getByRole('cell', { name: 'Paul Garnier' })).toBeVisible()

      // AND: when the pause the typing started runs out, nothing is sent again:
      // one request for the term, and none for a part of it
      await page.waitForTimeout(1000)
      expect(searchedTerms(reads())).toEqual(['Garnier'])
    }
  )

  test(
    'APP-PAGES-DATATABLE-SERVER-SEARCH-008: while a typed term waits for its pause, a load-more grid appends no further page of unfiltered rows',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: 25 contacts in a grid that appends ten at a time, under its
      // search box
      await startServerWithSchema(contactsApp)
      await executeQuery(`INSERT INTO contacts (name) VALUES ${SEEDED_CONTACT_ROWS}`)
      const search = await openContacts(page, '/contacts-feed')
      const reads = watchContactReads(page)

      // WHEN: the reader types "Garnier" and, inside the pause, asks for more
      // rows. The button is pressed by script: a grid that disables or hides
      // it while the term is pending is as right as one that ignores it.
      await search.pressSequentially('Garnier', { delay: 30 })
      await page.evaluate(() => {
        const button = [...document.querySelectorAll('button')].find((candidate) =>
          /load more/i.test(candidate.textContent ?? '')
        )
        button?.click()
      })

      // THEN: the search lands on the one match
      await expect(page.getByRole('cell', { name: 'Paul Garnier' })).toBeVisible()
      await expect(page.locator('tbody tr[data-row-id]')).toHaveCount(1)

      // AND: no continuation of the UNFILTERED list was asked for meanwhile —
      // a next page read without the term would append ten rows the reader is
      // already searching away from
      const unfilteredContinuations = reads().filter(
        (read) => read.offset !== null && (read.q === null || read.q === '')
      )
      expect(unfilteredContinuations).toEqual([])
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — one optimized workflow over a single boot.
  //
  // Single-dialect: this is a client/response wiring concern, not a SQL one. `?q=` itself is
  // covered on BOTH engines by API-TABLES-RECORDS-LIST-037..039.
  //
  // EVERY STEP CLEARS THE BOX AND RE-SETTLES ON THE FULL PAGE FIRST. A step that inherits the
  // previous step's rows could assert the presence of a row the code under test never fetched, in
  // the window before the new term propagates. The 10-row assertion between steps is the
  // synchronisation point that makes each step start from the same state the standalone spec starts
  // from.
  // ==========================================================================
  test(
    'APP-PAGES-DATATABLE-SERVER-SEARCH-REGRESSION: an operator searches a grid by a value it does not display, finds it, and clears the box again',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      await startServerWithSchema(productsApp)
      await executeQuery(`INSERT INTO products (name, sku) VALUES ${SEEDED_PRODUCT_ROWS}`)
      await page.goto('/products')
      const search = page.getByRole('searchbox', { name: 'Search products' })
      await expect(page.getByRole('cell', { name: 'Product 01' })).toBeVisible()

      // Settle on the unfiltered first page. Every step below returns here, so
      // no step can be satisfied by rows the previous one left behind.
      const resetToFullPage = async (): Promise<void> => {
        await search.fill('')
        await expect(page.locator('tbody tr[data-row-id]')).toHaveCount(10)
        await expect(page.getByRole('cell', { name: 'Zinc anode 50g' })).toHaveCount(0)
      }

      await test.step('APP-PAGES-DATATABLE-SERVER-SEARCH-001: an unrendered-column term reaches the DOM', async () => {
        await resetToFullPage()
        await search.fill('SKU-ZN')
        await expect(page.getByRole('cell', { name: 'Zinc anode 50g' })).toBeVisible()
        await expect(page.locator('tbody tr[data-row-id]')).toHaveCount(1)
        await expect(page.getByRole('cell', { name: 'Product 01' })).toHaveCount(0)
      })

      await test.step('APP-PAGES-DATATABLE-SERVER-SEARCH-002: a rendered-column term finds an off-page record', async () => {
        await resetToFullPage()
        await search.fill('Zinc')
        await expect(page.getByRole('cell', { name: 'Zinc anode 50g' })).toBeVisible()
        await expect(page.locator('tbody tr[data-row-id]')).toHaveCount(1)
      })

      await test.step('APP-PAGES-DATATABLE-SERVER-SEARCH-004: a term matching nothing renders no rows', async () => {
        await resetToFullPage()
        await search.fill('zzzz-nothing')
        await expect(page.getByText('No records found')).toBeVisible()
        await expect(page.getByRole('cell', { name: 'Product 01' })).toHaveCount(0)
      })

      await test.step('APP-PAGES-DATATABLE-SERVER-SEARCH-003: clearing the box restores the first page', async () => {
        await search.fill('')
        await expect(page.locator('tbody tr[data-row-id]')).toHaveCount(10)
        await expect(page.getByRole('cell', { name: 'Product 01' })).toBeVisible()
      })

      // A second boot: the contacts grid whose box times its searches.
      await startServerWithSchema(contactsApp, { freshDatabase: true })
      await executeQuery(`INSERT INTO contacts (name) VALUES ${SEEDED_CONTACT_ROWS}`)

      await test.step('APP-PAGES-DATATABLE-SERVER-SEARCH-005: a typed word costs one request', async () => {
        const box = await openContacts(page, '/contacts')
        const reads = watchContactReads(page)
        await box.pressSequentially('Garnier', { delay: 60 })
        await expect(page.getByRole('cell', { name: 'Paul Garnier' })).toBeVisible()
        await expect(page.locator('tbody tr[data-row-id]')).toHaveCount(1)
        await page.waitForTimeout(1000)
        expect(searchedTerms(reads())).toEqual(['Garnier'])
      })

      await test.step('APP-PAGES-DATATABLE-SERVER-SEARCH-006: a pasted term is searched at once', async () => {
        const box = await openContacts(page, '/contacts')
        const searched = page.waitForRequest(isSearchFor('Garnier'))
        const pastedAt = await pasteInto(box, 'Garnier')
        expect(await leftAfter(await searched, pastedAt)).toBeLessThan(AT_ONCE_MS)
        await expect(page.locator('tbody tr[data-row-id]')).toHaveCount(1)
      })

      await test.step('APP-PAGES-DATATABLE-SERVER-SEARCH-007: Enter searches at once, once', async () => {
        const box = await openContacts(page, '/contacts')
        const reads = watchContactReads(page)
        await stampEnter(box)
        await box.pressSequentially('Garnier', { delay: 30 })
        const searched = page.waitForRequest(isSearchFor('Garnier'))
        await box.press('Enter')
        expect(await leftAfter(await searched, await enterAt(box))).toBeLessThan(AT_ONCE_MS)
        await expect(page.getByRole('cell', { name: 'Paul Garnier' })).toBeVisible()
        await page.waitForTimeout(1000)
        expect(searchedTerms(reads())).toEqual(['Garnier'])
      })

      await test.step('APP-PAGES-DATATABLE-SERVER-SEARCH-008: no unfiltered continuation while a term is pending', async () => {
        const box = await openContacts(page, '/contacts-feed')
        const reads = watchContactReads(page)
        await box.pressSequentially('Garnier', { delay: 30 })
        await page.evaluate(() => {
          const button = [...document.querySelectorAll('button')].find((candidate) =>
            /load more/i.test(candidate.textContent ?? '')
          )
          button?.click()
        })
        await expect(page.locator('tbody tr[data-row-id]')).toHaveCount(1)
        expect(
          reads().filter((read) => read.offset !== null && (read.q === null || read.q === ''))
        ).toEqual([])
      })
    }
  )
})
