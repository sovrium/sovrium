/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  createTempConfigFile,
  cleanupTempConfigFile,
} from '@/specs/fixtures/cli'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for a grid that LEAVES the page: a `url` cell a reader can follow,
 * and a navigate action — in an action column or on a row click — that can open
 * its address in a new tab instead of replacing the app.
 *
 * Source: src/domain/models/app/pages/components/action-fetch.ts (`FetchActionSchema`)
 *         src/domain/models/app/pages/components/action-client.ts (`NavigateActionSchema`)
 *         src/presentation/islands/data-table/cell-renderer-registry.ts
 * Source story: docs/user-stories/as-developer/pages/data-components/data-table.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-TABLE-LINKS
 *
 * The example is a marketing grid whose rows each name a campaign and the spreadsheet it is tracked
 * in: its "Open sheet" button opens the sheet beside the app, and its `url` column is a link a
 * reader can follow.
 *
 * The key is `openInNewTab: true`, not `target`: on a fetch action `target` is
 * already taken (it names the sibling component an `onSuccess.status` fills),
 * and `openInNewTab` is the spelling a page `click` interaction already uses.
 * A new tab is opened with `noopener,noreferrer`, so the sheet gets no handle on
 * the app that opened it — asserted as `window.opener === null` in the new tab.
 *
 * Every address a navigation follows goes through the one canonical check for
 * URL-valued sinks (`toSafeAssetUrl`): a same-origin absolute path or an
 * `http(s)` URL, nothing else. INTERACTIVE-ACTION-007 pins that on an action
 * declared without `openInNewTab`. Where the row itself holds the whole address
 * (LINKS-010 .. -013), an address on another site opens in a new tab whatever
 * the action declares, a page of this app is followed in place, and a value
 * inside a path the config writes is one segment of it.
 *
 * An action-column item may also be a plain `type: navigate` — the client
 * navigate a row click already follows (LINKS-006 .. -008). It follows its
 * `$record`-substituted path on press, in the same tab or, with
 * `openInNewTab`, a new one, in both `rowActions.display` modes. The item is
 * still drawn as a button, not a link: Cmd+click and middle-click are not part
 * of this behaviour.
 *
 * The external sheet is never reached: `https://docs.google.com/**` is answered
 * by a context route, so the new tab lands on a stand-in page and its URL is
 * still the exact address the row substituted.
 */

const FULL_ACCESS = { read: 'all', create: 'all', update: 'all', delete: 'all' } as const

/** The stand-in the new tab lands on instead of the real spreadsheet. */
const SHEET_ORIGIN_PATTERN = 'https://docs.google.com/**'

/** A campaign sheet's address, as the row stores it. */
const sheetUrl = (id: string): string => `https://docs.google.com/spreadsheets/d/${id}`

const campaignsTable = {
  id: 1,
  name: 'campaigns',
  permissions: FULL_ACCESS,
  fields: [
    { name: 'name', type: 'single-line-text' },
    { name: 'sheet_id', type: 'single-line-text' },
    { name: 'sheet_url', type: 'url' },
  ],
} as const

const campaignsPageMeta = {
  lang: 'en-GB',
  title: 'Marketing campaigns',
  description: 'Campaigns and the sheets they are tracked in',
} as const

/** A `url` column only — LINKS-001 / -002. */
const urlCellApp = {
  name: 'marketing-links',
  tables: [campaignsTable],
  pages: [
    {
      name: 'campaigns',
      path: '/campaigns',
      meta: campaignsPageMeta,
      components: [
        {
          type: 'table',
          dataSource: { table: 'campaigns' },
          columns: [
            { field: 'name', label: 'Campaign' },
            { field: 'sheet_url', label: 'Sheet' },
          ],
        },
      ],
    },
  ],
} as const

/**
 * An action column whose "Open sheet" button navigates to the row's sheet in a new tab — LINKS-003.
 * The address is built from `$record.sheet_id`.
 */
const newTabActionApp = {
  name: 'marketing-new-tab-action',
  tables: [campaignsTable],
  pages: [
    {
      name: 'campaigns',
      path: '/campaigns',
      meta: campaignsPageMeta,
      components: [
        {
          type: 'table',
          dataSource: { table: 'campaigns' },
          columns: [
            { field: 'name', label: 'Campaign' },
            {
              type: 'actions',
              label: 'Actions',
              actions: [
                {
                  label: 'Open sheet',
                  action: {
                    type: 'fetch',
                    mode: 'navigate',
                    url: 'https://docs.google.com/spreadsheets/d/$record.sheet_id',
                    openInNewTab: true,
                  },
                },
              ],
            },
          ],
        },
      ],
    },
  ],
} as const

/** A row click that opens the campaign's detail page in a new tab — LINKS-004. */
const newTabRowClickApp = {
  name: 'marketing-new-tab-row',
  tables: [campaignsTable],
  pages: [
    {
      name: 'campaigns',
      path: '/campaigns',
      meta: campaignsPageMeta,
      components: [
        {
          type: 'table',
          dataSource: { table: 'campaigns' },
          columns: [{ field: 'name', label: 'Campaign' }],
          onRowClick: { type: 'navigate', path: '/campaigns/$record.id', openInNewTab: true },
        },
      ],
    },
    {
      name: 'campaign-detail',
      path: '/campaigns/:id',
      meta: { lang: 'en-GB', title: 'Campaign', description: 'One campaign' },
      components: [{ type: 'text', element: 'h1', content: 'Campaign detail' }],
    },
  ],
} as const

/**
 * A campaigns grid whose row click opens the campaign's own page in the same
 * tab — LINKS-009. Two columns, so the row's link is provably named after the
 * FIRST one, and a click on the second still opens the record.
 */
const rowLinkApp = {
  name: 'marketing-row-link',
  tables: [campaignsTable],
  pages: [
    {
      name: 'campaigns',
      path: '/campaigns',
      meta: campaignsPageMeta,
      components: [
        {
          type: 'table',
          props: { 'aria-label': 'Campaigns' },
          dataSource: { table: 'campaigns' },
          columns: [
            { field: 'name', label: 'Campaign' },
            { field: 'sheet_id', label: 'Sheet id' },
          ],
          onRowClick: { type: 'navigate', path: '/campaigns/$record.id' },
        },
      ],
    },
    {
      name: 'campaign-detail',
      path: '/campaigns/:id',
      meta: { lang: 'en-GB', title: 'Campaign', description: 'One campaign' },
      components: [{ type: 'text', element: 'h1', content: 'Campaign detail' }],
    },
  ],
} as const

/**
 * An "Open sheet" button reading the address straight off the row, declared
 * without `openInNewTab` — INTERACTIVE-ACTION-007 and LINKS-010, -011. The row
 * decides where it leads: a sheet on another site opens apart from the app, a
 * page of this app in place, and anything else nowhere.
 */
const sameTabActionApp = {
  name: 'marketing-same-tab-action',
  tables: [campaignsTable],
  pages: [
    {
      name: 'campaigns',
      path: '/campaigns',
      meta: campaignsPageMeta,
      components: [
        {
          type: 'table',
          dataSource: { table: 'campaigns' },
          columns: [
            { field: 'name', label: 'Campaign' },
            {
              type: 'actions',
              label: 'Actions',
              actions: [
                {
                  label: 'Open sheet',
                  action: { type: 'fetch', mode: 'navigate', url: '$record.sheet_url' },
                },
              ],
            },
          ],
        },
      ],
    },
  ],
} as const

/**
 * An action column whose items are `type: navigate` — the client navigate an
 * `onRowClick` already follows — in the given `rowActions.display` mode
 * (LINKS-006 .. -008). "Open" leaves for the campaign's detail page in the same
 * tab; "Open in new tab" opens it beside the grid. The path is built from the
 * pressed row's `$record.id`, and the detail page exists, so a press that lands
 * shows its heading.
 */
const navigateItemApp = (display: 'inline' | 'menu') =>
  ({
    name: `marketing-navigate-item-${display}`,
    tables: [campaignsTable],
    pages: [
      {
        name: 'campaigns',
        path: '/campaigns',
        meta: campaignsPageMeta,
        components: [
          {
            type: 'table',
            dataSource: { table: 'campaigns' },
            rowActions: { display },
            columns: [
              { field: 'name', label: 'Campaign' },
              {
                type: 'actions',
                label: 'Actions',
                actions: [
                  { label: 'Open', action: { type: 'navigate', path: '/campaigns/$record.id' } },
                  {
                    label: 'Open in new tab',
                    action: { type: 'navigate', path: '/campaigns/$record.id', openInNewTab: true },
                  },
                ],
              },
            ],
          },
        ],
      },
      {
        name: 'campaign-detail',
        path: '/campaigns/:id',
        meta: { lang: 'en-GB', title: 'Campaign', description: 'One campaign' },
        components: [{ type: 'text', element: 'h1', content: 'Campaign detail' }],
      },
    ],
  }) as const

/**
 * A grid whose row click opens the page of the row's sheet, the address built
 * from a value of the row inside a path the config writes — LINKS-012.
 */
const sheetPageApp = {
  name: 'marketing-sheet-pages',
  tables: [campaignsTable],
  pages: [
    {
      name: 'campaigns',
      path: '/campaigns',
      meta: campaignsPageMeta,
      components: [
        {
          type: 'table',
          props: { 'aria-label': 'Campaigns' },
          dataSource: { table: 'campaigns' },
          columns: [
            { field: 'name', label: 'Campaign' },
            { field: 'sheet_id', label: 'Sheet id' },
          ],
          onRowClick: { type: 'navigate', path: '/sheets/$record.sheet_id' },
        },
      ],
    },
    {
      name: 'sheet',
      path: '/sheets/:sheet',
      meta: { lang: 'en-GB', title: 'Sheet', description: 'One sheet' },
      components: [{ type: 'text', element: 'h1', content: 'Sheet page' }],
    },
  ],
} as const

/**
 * A contact list whose row click writes to the contact: the config writes the
 * `mailto:` scheme, the row supplies the address — LINKS-013.
 */
const contactsApp = {
  name: 'marketing-contacts',
  tables: [
    {
      id: 1,
      name: 'contacts',
      permissions: FULL_ACCESS,
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'email', type: 'single-line-text' },
      ],
    },
  ],
  pages: [
    {
      name: 'contacts',
      path: '/contacts',
      meta: { lang: 'en-GB', title: 'Contacts', description: 'Press contacts' },
      components: [
        {
          type: 'table',
          props: { 'aria-label': 'Contacts' },
          dataSource: { table: 'contacts' },
          columns: [{ field: 'name', label: 'Contact' }],
          onRowClick: { type: 'navigate', path: 'mailto:$record.email' },
        },
      ],
    },
  ],
} as const

/**
 * The same contacts, each row with a "Write" and a "Call" button whose address
 * the config writes behind `mailto:` and `tel:` — LINKS-014. The row click
 * stays, as the control: it is a link, and already leads to the address.
 * "Follow up" writes a subject and a body after the address, in plain words
 * and with one space already encoded — LINKS-015.
 */
const contactActionsApp = {
  name: 'marketing-contact-actions',
  tables: [
    {
      id: 1,
      name: 'contacts',
      permissions: FULL_ACCESS,
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'email', type: 'single-line-text' },
        { name: 'phone', type: 'single-line-text' },
      ],
    },
  ],
  pages: [
    {
      name: 'contacts',
      path: '/contacts',
      meta: { lang: 'en-GB', title: 'Contacts', description: 'Press contacts' },
      components: [
        {
          type: 'table',
          props: { 'aria-label': 'Contacts' },
          dataSource: { table: 'contacts' },
          columns: [
            { field: 'name', label: 'Contact' },
            {
              type: 'actions',
              label: 'Actions',
              actions: [
                { label: 'Write', action: { type: 'navigate', path: 'mailto:$record.email' } },
                {
                  label: 'Follow up',
                  action: {
                    type: 'navigate',
                    path: 'mailto:$record.email?subject=Follow up&body=Merci%20pour votre réponse',
                  },
                },
                {
                  label: 'Call',
                  action: { type: 'fetch', mode: 'navigate', url: 'tel:$record.phone' },
                },
              ],
            },
          ],
          onRowClick: { type: 'navigate', path: 'mailto:$record.email' },
        },
      ],
    },
  ],
} as const

/**
 * Every address the page is sent to from now on, as the browser's Navigation
 * API reports it. A `mailto:` or `tel:` address loads no page and sends no
 * request, so the destination of the navigation is the only thing to read.
 */
const destinationsOf = async (page: Page): Promise<() => Promise<readonly string[]>> => {
  await page.evaluate(() => {
    const seen: string[] = []
    Object.assign(window, { __destinations: seen })
    const api = (
      window as unknown as {
        navigation: {
          addEventListener: (
            type: 'navigate',
            listener: (event: { destination: { url: string } }) => void
          ) => void
        }
      }
    ).navigation
    api.addEventListener('navigate', (event) => seen.push(event.destination.url))
  })
  return () =>
    page.evaluate(() => (window as unknown as { __destinations: readonly string[] }).__destinations)
}

/** The id the grid carries for the named campaign's row. */
const rowIdOf = async (page: Page, name: string): Promise<string> => {
  const row = page.locator('tbody tr[data-row-id]').filter({ hasText: name }).first()
  await expect(row).toHaveAttribute('data-row-id', /.+/)
  return (await row.getAttribute('data-row-id')) ?? ''
}

/** The same action column written as a config file, in the given mode — LINKS-005. */
const newTabActionConfig = (mode: 'navigate' | 'fetch'): string =>
  JSON.stringify({
    name: 'marketing-new-tab-validate',
    tables: [campaignsTable],
    pages: [
      {
        name: 'campaigns',
        path: '/campaigns',
        components: [
          {
            type: 'table',
            dataSource: { table: 'campaigns' },
            columns: [
              { field: 'name', label: 'Campaign' },
              {
                type: 'actions',
                label: 'Actions',
                actions: [
                  {
                    label: 'Open sheet',
                    action: {
                      type: 'fetch',
                      mode,
                      url: 'https://docs.google.com/spreadsheets/d/$record.sheet_id',
                      openInNewTab: true,
                    },
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  })

const TWO_CAMPAIGNS = [
  `INSERT INTO campaigns (name, sheet_id, sheet_url) VALUES
     ('Rentrée 2026 MSc Marketing', '1AbC-rentree', '${sheetUrl('1AbC-rentree')}'),
     ('Open day Turin', '9XyZ-turin', '${sheetUrl('9XyZ-turin')}')`,
]

/** An imported row whose "sheet" is a script, beside an honest one. */
const HOSTILE_CAMPAIGN = [
  `INSERT INTO campaigns (name, sheet_id, sheet_url) VALUES
     ('Imported from the old base', 'none', 'javascript:document.title=''pwned''')`,
  `INSERT INTO campaigns (name, sheet_id, sheet_url) VALUES
     ('Open day Turin', '9XyZ-turin', '${sheetUrl('9XyZ-turin')}')`,
]

/** The grid row of the named campaign. */
const campaignRow = (page: Page, name: string) =>
  page.getByRole('row').filter({ hasText: name }).first()

/**
 * Answer every sheet request with a stand-in page, in every tab of the context.
 *
 * Registered on the page as well as the context: the `page` fixture's hermetic
 * catch-all is a PAGE route, and a page route wins over a context route, so a
 * context route alone would never be consulted for a same-tab navigation — the
 * catch-all would abort it first.
 */
const stubSheets = async (page: Page): Promise<void> => {
  const fulfilSheet = (route: Parameters<Parameters<Page['route']>[1]>[0]) =>
    route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: '<!doctype html><title>Sheet</title><h1>Campaign sheet</h1>',
    })
  await page.context().route(SHEET_ORIGIN_PATTERN, fulfilSheet)
  await page.route(SHEET_ORIGIN_PATTERN, fulfilSheet)
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-LINKS: Links and new tab', () => {
  test(
    'APP-PAGES-DATATABLE-LINKS-001: a url field cell renders as a link that opens in a new tab without a handle on the app',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a campaigns grid with a `url` column, over two campaigns whose
      // sheets are stored as full addresses
      await startServerWithSchema(urlCellApp)
      await executeQuery(TWO_CAMPAIGNS)

      // WHEN: the reader opens the grid
      await page.goto('/campaigns')
      const row = campaignRow(page, 'Rentrée 2026 MSc Marketing')
      await expect(row).toBeVisible()

      // THEN: the sheet cell is a link to the stored address, not text
      const link = row.getByRole('link', { name: sheetUrl('1AbC-rentree') })
      await expect(link).toHaveAttribute('href', sheetUrl('1AbC-rentree'))

      // AND: following it opens a new tab that cannot reach back into the app
      await expect(link).toHaveAttribute('target', '_blank')
      await expect(link).toHaveAttribute('rel', /noopener/)
      await expect(link).toHaveAttribute('rel', /noreferrer/)
    }
  )

  test(
    'APP-PAGES-DATATABLE-LINKS-002: a url field holding a javascript: address renders as plain text, never as a link',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the same grid, where an imported row stores a script in its `url` field — `url`
      // compiles to a bare text column, which holds any text — beside an honest row
      await startServerWithSchema(urlCellApp)
      await executeQuery(HOSTILE_CAMPAIGN)

      // WHEN: the reader opens the grid
      await page.goto('/campaigns')

      // THEN (control): the honest row's sheet IS a link, so the absence below
      // is a refusal and not a grid that draws no links at all
      await expect(
        campaignRow(page, 'Open day Turin').getByRole('link', { name: sheetUrl('9XyZ-turin') })
      ).toBeVisible()

      // AND: the hostile row shows its value as text, with no anchor to click
      const hostile = campaignRow(page, 'Imported from the old base')
      await expect(hostile).toContainText("javascript:document.title='pwned'")
      await expect(hostile.getByRole('link')).toHaveCount(0)
      await expect(hostile.locator('a[href^="javascript:"]')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATATABLE-LINKS-003: an action column navigate with openInNewTab opens the substituted address in a new tab with no opener',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a campaigns grid whose "Open sheet" button navigates to
      // `https://docs.google.com/spreadsheets/d/$record.sheet_id` with
      // `openInNewTab: true`
      await startServerWithSchema(newTabActionApp)
      await executeQuery(TWO_CAMPAIGNS)
      await stubSheets(page)

      await page.goto('/campaigns')
      const row = campaignRow(page, 'Rentrée 2026 MSc Marketing')
      await expect(row).toBeVisible()

      // WHEN: the reader opens the sheet of the Rentrée campaign
      const [sheetTab] = await Promise.all([
        page.context().waitForEvent('page'),
        row.getByRole('button', { name: 'Open sheet' }).click(),
      ])
      await sheetTab.waitForLoadState()

      // THEN: the new tab shows THAT row's sheet — the address substituted from
      // the clicked row, not the other campaign's and not the literal token
      expect(sheetTab.url()).toBe(sheetUrl('1AbC-rentree'))

      // AND: the sheet has no handle on the app that opened it
      expect(await sheetTab.evaluate(() => window.opener === null)).toBe(true)

      // AND: the app is still where the reader left it
      await expect(page).toHaveURL(/\/campaigns$/)
      await expect(campaignRow(page, 'Open day Turin')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATATABLE-LINKS-004: a row click navigate with openInNewTab opens the substituted path in a new tab with no opener',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a campaigns grid whose row click navigates to
      // `/campaigns/$record.id` with `openInNewTab: true`
      await startServerWithSchema(newTabRowClickApp)
      await executeQuery(TWO_CAMPAIGNS)

      await page.goto('/campaigns')
      const row = page.locator('tbody tr[data-row-id]').filter({ hasText: 'Open day Turin' })
      await expect(row).toBeVisible()
      const rowId = await row.getAttribute('data-row-id')

      // WHEN: the reader clicks the Turin row
      const [detailTab] = await Promise.all([page.context().waitForEvent('page'), row.click()])
      await detailTab.waitForLoadState()

      // THEN: the new tab shows that row's detail page
      expect(new URL(detailTab.url()).pathname).toBe(`/campaigns/${rowId}`)
      await expect(detailTab.getByRole('heading', { name: 'Campaign detail' })).toBeVisible()

      // AND: it has no handle on the tab that opened it
      expect(await detailTab.evaluate(() => window.opener === null)).toBe(true)

      // AND: the grid stayed open in the original tab
      await expect(page).toHaveURL(/\/campaigns$/)
    }
  )

  test(
    'APP-PAGES-DATATABLE-LINKS-005: validate refuses openInNewTab on a fetch action whose mode is not navigate, naming the mode',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: the same action column twice — once in `mode: navigate`, once in
      // the default request mode `fetch`, both asking for a new tab
      const navigatePath = await createTempConfigFile(newTabActionConfig('navigate'), 'json')
      const fetchPath = await createTempConfigFile(newTabActionConfig('fetch'), 'json')

      try {
        // WHEN: each config is validated
        const accepted = await captureCliCommand('validate', [navigatePath])
        const refused = await captureCliCommand('validate', [fetchPath])

        // THEN (control): a new tab is a valid ask for a navigation
        expect(accepted.exitCode).toBe(0)

        // AND: it is refused for a request, which opens no page at all — and
        // refused as a MODE mismatch, not as a key nobody has heard of
        expect(refused.exitCode).toBe(1)
        expect(refused.stderr).toContain('openInNewTab')
        expect(refused.stderr).toContain('navigate')
        expect(refused.stderr).not.toContain('Unknown property')
      } finally {
        await cleanupTempConfigFile(navigatePath)
        await cleanupTempConfigFile(fetchPath)
      }
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-ACTION-007: a navigate action whose substituted address is not a web address does not navigate',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a same-tab "Open sheet" button whose address is the row's own
      // `sheet_url`, over an imported row storing a script there
      await startServerWithSchema(sameTabActionApp)
      await executeQuery(HOSTILE_CAMPAIGN)
      await stubSheets(page)

      await page.goto('/campaigns')
      const hostile = campaignRow(page, 'Imported from the old base')
      await expect(hostile).toBeVisible()
      const titleBefore = await page.title()
      const opened: Page[] = []
      page.context().on('page', (tab) => opened.push(tab))

      // WHEN: the reader presses that row's button
      await hostile.getByRole('button', { name: 'Open sheet' }).click()

      // THEN: nothing ran and nothing moved — the script did not execute, the
      // page did not leave the grid, and no tab opened
      await expect(page).toHaveTitle(titleBefore)
      await expect(page).toHaveURL(/\/campaigns$/)
      await expect(campaignRow(page, 'Open day Turin')).toBeVisible()
      expect(opened).toHaveLength(0)

      // AND (control): the honest row's button still opens its sheet, so the
      // refusal above is the address check and not a button that does nothing.
      // The sheet is on another site, so it opens apart from the app
      const [sheetTab] = await Promise.all([
        page.context().waitForEvent('page'),
        campaignRow(page, 'Open day Turin').getByRole('button', { name: 'Open sheet' }).click(),
      ])
      await sheetTab.waitForLoadState()
      expect(sheetTab.url()).toBe(sheetUrl('9XyZ-turin'))
      expect(await sheetTab.evaluate(() => window.opener === null)).toBe(true)
      await expect(page).toHaveURL(/\/campaigns$/)
    }
  )

  test(
    'APP-PAGES-DATATABLE-LINKS-006: an action column navigate item takes the reader to its path, substituted from the pressed row',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a campaigns grid whose inline "Open" button is
      // `{ type: navigate, path: /campaigns/$record.id }`, over two campaigns
      await startServerWithSchema(navigateItemApp('inline'))
      await executeQuery(TWO_CAMPAIGNS)

      await page.goto('/campaigns')
      const rentreeId = await rowIdOf(page, 'Rentrée 2026 MSc Marketing')
      const turinId = await rowIdOf(page, 'Open day Turin')
      expect(turinId).not.toBe(rentreeId)

      // WHEN: the reader presses "Open" on the Turin row — the second row, so a
      // path filled from the first row, or left as the literal token, is wrong
      await campaignRow(page, 'Open day Turin')
        .getByRole('button', { name: 'Open', exact: true })
        .click()

      // THEN: the page is that row's detail page
      await expect.poll(() => new URL(page.url()).pathname).toBe(`/campaigns/${turinId}`)
      await expect(page.getByRole('heading', { name: 'Campaign detail' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATATABLE-LINKS-007: an action column navigate item with openInNewTab opens its substituted path in a new tab with no opener',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the same grid, whose "Open in new tab" button is the same
      // navigate with `openInNewTab: true`
      await startServerWithSchema(navigateItemApp('inline'))
      await executeQuery(TWO_CAMPAIGNS)

      await page.goto('/campaigns')
      const rentreeId = await rowIdOf(page, 'Rentrée 2026 MSc Marketing')

      // WHEN: the reader presses "Open in new tab" on the Rentrée row
      const [detailTab] = await Promise.all([
        page.context().waitForEvent('page'),
        campaignRow(page, 'Rentrée 2026 MSc Marketing')
          .getByRole('button', { name: 'Open in new tab' })
          .click(),
      ])
      await detailTab.waitForLoadState()

      // THEN: the new tab shows that row's detail page
      expect(new URL(detailTab.url()).pathname).toBe(`/campaigns/${rentreeId}`)
      await expect(detailTab.getByRole('heading', { name: 'Campaign detail' })).toBeVisible()

      // AND: it has no handle on the tab that opened it, like a row-click navigate
      expect(await detailTab.evaluate(() => window.opener === null)).toBe(true)

      // AND: the grid stayed open in the original tab
      await expect(page).toHaveURL(/\/campaigns$/)
      await expect(campaignRow(page, 'Open day Turin')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATATABLE-LINKS-008: in rowActions display menu, a navigate menu item follows its path in the same tab or a new one',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the same two navigate items, drawn as a per-row `…` menu
      await startServerWithSchema(navigateItemApp('menu'))
      await executeQuery(TWO_CAMPAIGNS)

      await page.goto('/campaigns')
      const rentreeId = await rowIdOf(page, 'Rentrée 2026 MSc Marketing')
      const turinId = await rowIdOf(page, 'Open day Turin')

      // WHEN: the reader opens the Rentrée row's menu and picks "Open in new tab"
      await campaignRow(page, 'Rentrée 2026 MSc Marketing')
        .getByRole('button', { name: 'Actions for Rentrée 2026 MSc Marketing', exact: true })
        .click()
      const [detailTab] = await Promise.all([
        page.context().waitForEvent('page'),
        page.getByRole('menu').getByRole('menuitem', { name: 'Open in new tab' }).click(),
      ])
      await detailTab.waitForLoadState()

      // THEN: a new tab with no opener shows the Rentrée detail page, and the
      // grid stays where it was
      expect(new URL(detailTab.url()).pathname).toBe(`/campaigns/${rentreeId}`)
      expect(await detailTab.evaluate(() => window.opener === null)).toBe(true)
      await expect(page).toHaveURL(/\/campaigns$/)
      await detailTab.close()

      // WHEN: the reader opens the Turin row's menu and picks "Open"
      await campaignRow(page, 'Open day Turin')
        .getByRole('button', { name: 'Actions for Open day Turin', exact: true })
        .click()
      await page.getByRole('menu').getByRole('menuitem', { name: 'Open', exact: true }).click()

      // THEN: the page is the Turin detail page
      await expect.poll(() => new URL(page.url()).pathname).toBe(`/campaigns/${turinId}`)
      await expect(page.getByRole('heading', { name: 'Campaign detail' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATATABLE-LINKS-009: a row that navigates on click is announced as a link named after its first column, one tab stop per row, and Enter follows it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a campaigns grid whose row click opens `/campaigns/$record.id`
      await startServerWithSchema(rowLinkApp)
      await executeQuery(TWO_CAMPAIGNS)

      // WHEN: the reader opens the grid
      await page.goto('/campaigns')
      await expect(page.locator('tbody tr[data-row-id]')).toHaveCount(2)
      const rentreeId = await rowIdOf(page, 'Rentrée 2026 MSc Marketing')
      const turinId = await rowIdOf(page, 'Open day Turin')

      // THEN: each row exposes exactly one link, named after its first column's
      // value, to its own record's page
      for (const [name, id] of [
        ['Rentrée 2026 MSc Marketing', rentreeId],
        ['Open day Turin', turinId],
      ] as const) {
        const links = campaignRow(page, name).getByRole('link')
        await expect(links).toHaveCount(1)
        await expect(links).toHaveAccessibleName(name)
        await expect(links).toHaveAttribute('href', `/campaigns/${id}`)
      }

      // AND: the link is the row's one tab stop: Tab from the first row's link
      // lands on the second row's link, not on the row around it
      const rentreeLink = campaignRow(page, 'Rentrée 2026 MSc Marketing').getByRole('link')
      const turinLink = campaignRow(page, 'Open day Turin').getByRole('link')
      await rentreeLink.focus()
      await page.keyboard.press('Tab')
      await expect(turinLink).toBeFocused()

      // WHEN: the reader presses Enter on the Turin link
      await page.keyboard.press('Enter')

      // THEN: the page is the Turin campaign's
      await expect.poll(() => new URL(page.url()).pathname).toBe(`/campaigns/${turinId}`)
      await expect(page.getByRole('heading', { name: 'Campaign detail' })).toBeVisible()

      // WHEN: the reader goes back and clicks the Rentrée row's second cell
      await page.goto('/campaigns')
      await campaignRow(page, 'Rentrée 2026 MSc Marketing')
        .locator('td[data-field="sheet_id"]')
        .click()

      // THEN: a click anywhere on the row still opens its record
      await expect.poll(() => new URL(page.url()).pathname).toBe(`/campaigns/${rentreeId}`)
    }
  )

  // ── Where a record may send a reader ──────────────────────────────────────

  test(
    'APP-PAGES-DATATABLE-LINKS-010: a row link whose whole address is a field of the row opens an address on another site in a new tab with no handle on the app, whether or not openInNewTab is declared',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a campaigns grid whose "Open sheet" button follows the row's own
      // `sheet_url`, declared without `openInNewTab`
      await startServerWithSchema(sameTabActionApp)
      await executeQuery(TWO_CAMPAIGNS)
      await stubSheets(page)
      await page.goto('/campaigns')
      const row = campaignRow(page, 'Open day Turin')
      await expect(row).toBeVisible()

      // WHEN: the reader opens the Turin campaign's sheet
      const [sheetTab] = await Promise.all([
        page.context().waitForEvent('page'),
        row.getByRole('button', { name: 'Open sheet' }).click(),
      ])
      await sheetTab.waitForLoadState()

      // THEN: the sheet opened apart from the app, with no handle on it
      expect(sheetTab.url()).toBe(sheetUrl('9XyZ-turin'))
      expect(await sheetTab.evaluate(() => window.opener === null)).toBe(true)

      // AND: the app is still where the reader left it
      await expect(page).toHaveURL(/\/campaigns$/)
      await expect(campaignRow(page, 'Rentrée 2026 MSc Marketing')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATATABLE-LINKS-011: a row link whose whole address is a field of the row follows a page of this app in the same tab, and goes nowhere when the row holds an address of the app that is not a page or a stored file',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the same grid, over one row whose `sheet_url` is the campaigns
      // page of this app and one whose `sheet_url` is an address of its API
      await startServerWithSchema(sameTabActionApp)
      await executeQuery([
        `INSERT INTO campaigns (name, sheet_id, sheet_url) VALUES
           ('Kept in the app', 'none', '/campaigns?kept=1'),
           ('Pasted from a script', 'none', '/api/tables/campaigns/records')`,
      ])
      await page.goto('/campaigns')
      await expect(campaignRow(page, 'Pasted from a script')).toBeVisible()
      const opened: Page[] = []
      page.context().on('page', (tab) => opened.push(tab))

      // WHEN: the reader presses the button of the row holding the API address
      await campaignRow(page, 'Pasted from a script')
        .getByRole('button', { name: 'Open sheet' })
        .click()

      // THEN: nothing moved and no tab opened
      await expect(page).toHaveURL(/\/campaigns$/)
      await expect(campaignRow(page, 'Kept in the app')).toBeVisible()
      expect(opened).toHaveLength(0)

      // WHEN (control): she presses the button of the row holding a page
      await campaignRow(page, 'Kept in the app').getByRole('button', { name: 'Open sheet' }).click()

      // THEN: the same tab is on that page
      await expect(page).toHaveURL(/\/campaigns\?kept=1$/)
      expect(opened).toHaveLength(0)
    }
  )

  test(
    'APP-PAGES-DATATABLE-LINKS-012: a row value inside a path the config writes is one segment of it, and a value that cannot be one segment leaves the row without a link and a click on it going nowhere',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a grid whose row click opens `/sheets/$record.sheet_id`, over a
      // sheet id holding a space and one written with a slash
      await startServerWithSchema(sheetPageApp)
      await executeQuery([
        `INSERT INTO campaigns (name, sheet_id, sheet_url) VALUES
           ('Open day Turin', 'turin 2026', '${sheetUrl('9XyZ-turin')}'),
           ('Autumn fair', 'fairs/autumn', '${sheetUrl('4QrS-fair')}')`,
      ])
      await page.goto('/campaigns')
      await expect(page.locator('tbody tr[data-row-id]')).toHaveCount(2)

      // THEN: the Turin row links to its sheet's page, the id one segment
      await expect(campaignRow(page, 'Open day Turin').getByRole('link')).toHaveAttribute(
        'href',
        '/sheets/turin%202026'
      )

      // AND: the fair's row is drawn without a link
      const fair = campaignRow(page, 'Autumn fair')
      await expect(fair).toBeVisible()
      await expect(fair.getByRole('link')).toHaveCount(0)

      // WHEN: the reader clicks the fair's row
      await fair.locator('td[data-field="sheet_id"]').click()

      // THEN: the page stays
      await expect(page).toHaveURL(/\/campaigns$/)

      // WHEN (control): she clicks the Turin row
      await campaignRow(page, 'Open day Turin').locator('td[data-field="sheet_id"]').click()

      // THEN: she is on the page of that sheet
      await expect.poll(() => new URL(page.url()).pathname).toBe('/sheets/turin%202026')
      await expect(page.getByRole('heading', { name: 'Sheet page' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATATABLE-LINKS-013: a row whose click path writes mailto: in front of a row value is a link to that one address, and a value cannot add a subject, a copy or a second recipient',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a contact list whose row click is `mailto:$record.email`; the
      // second contact's address was typed with a subject after it
      await startServerWithSchema(contactsApp)
      await executeQuery([
        `INSERT INTO contacts (name, email) VALUES
           ('Inès Moreau', 'ines.moreau@example.com'),
           ('Hugo Lefèvre', 'hugo.lefevre@example.com?subject=Hello')`,
      ])

      // WHEN: the reader opens the list
      await page.goto('/contacts')
      await expect(page.locator('tbody tr[data-row-id]')).toHaveCount(2)

      // THEN: the first row is a link that writes to Inès
      await expect(campaignRow(page, 'Inès Moreau').getByRole('link')).toHaveAttribute(
        'href',
        'mailto:ines.moreau%40example.com'
      )

      // AND: the second is one address too — what was typed after it is part of
      // the address, never a subject of its own
      await expect(campaignRow(page, 'Hugo Lefèvre').getByRole('link')).toHaveAttribute(
        'href',
        'mailto:hugo.lefevre%40example.com%3Fsubject%3DHello'
      )
    }
  )

  test(
    'APP-PAGES-DATATABLE-LINKS-014: a row action whose address writes mailto: or tel: in front of a row value sends the reader to that one address',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a contact list whose rows carry a "Write" button
      // (`mailto:$record.email`) and a "Call" button (`tel:$record.phone`);
      // Hugo's address was typed with a subject after it
      await startServerWithSchema(contactActionsApp)
      await executeQuery([
        `INSERT INTO contacts (name, email, phone) VALUES
           ('Inès Moreau', 'ines.moreau@example.com', '+33639985678'),
           ('Hugo Lefèvre', 'hugo.lefevre@example.com?subject=Hello', '+33639984321')`,
      ])
      await page.goto('/contacts')
      await expect(page.locator('tbody tr[data-row-id]')).toHaveCount(2)
      const destinations = await destinationsOf(page)

      // WHEN (control): the reader follows Inès's row, which is a link
      await campaignRow(page, 'Inès Moreau').getByRole('link').click()

      // THEN: she is sent to that address, so a destination is something this
      // test can read
      await expect.poll(destinations).toEqual(['mailto:ines.moreau%40example.com'])

      // WHEN: she presses "Write" on Hugo's row
      await campaignRow(page, 'Hugo Lefèvre').getByRole('button', { name: 'Write' }).click()

      // THEN: she is sent to his one address, what was typed after it part of it
      await expect
        .poll(destinations)
        .toEqual([
          'mailto:ines.moreau%40example.com',
          'mailto:hugo.lefevre%40example.com%3Fsubject%3DHello',
        ])

      // WHEN: she presses "Call" on Inès's row
      await campaignRow(page, 'Inès Moreau').getByRole('button', { name: 'Call' }).click()

      // THEN: she is sent to that number, its leading plus kept as a number is written
      await expect.poll(async () => (await destinations()).at(-1)).toBe('tel:+33639985678')

      // AND: the list never left the tab
      await expect(page).toHaveURL(/\/contacts$/)
      await expect(page.locator('tbody tr[data-row-id]')).toHaveCount(2)
    }
  )

  test(
    'APP-PAGES-DATATABLE-LINKS-015: a subject and a body the config writes in plain words after a mailto: address reach the mail program percent-encoded, and what is already encoded is kept',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a contact list whose rows carry a "Follow up" button, its
      // address written `mailto:$record.email?subject=Follow up&body=Merci%20pour votre réponse`
      await startServerWithSchema(contactActionsApp)
      await executeQuery([
        `INSERT INTO contacts (name, email, phone) VALUES
           ('Inès Moreau', 'ines.moreau@example.com', '+33639985678')`,
      ])
      await page.goto('/contacts')
      await expect(page.locator('tbody tr[data-row-id]')).toHaveCount(1)
      const destinations = await destinationsOf(page)

      // WHEN (control): the reader presses "Write", whose address is the bare one
      await campaignRow(page, 'Inès Moreau').getByRole('button', { name: 'Write' }).click()

      // THEN: she is sent there, so a press on this row is something this test can read
      await expect.poll(destinations).toEqual(['mailto:ines.moreau%40example.com'])

      // WHEN: she presses "Follow up"
      await campaignRow(page, 'Inès Moreau').getByRole('button', { name: 'Follow up' }).click()

      // THEN: she is sent to the address with its subject and body, each space
      // and accented letter encoded once, the space the config encoded left as it was
      await expect
        .poll(async () => (await destinations()).at(-1))
        .toBe(
          'mailto:ines.moreau%40example.com?subject=Follow%20up&body=Merci%20pour%20votre%20r%C3%A9ponse'
        )

      // AND: the list never left the tab
      await expect(page).toHaveURL(/\/contacts$/)
    }
  )

  test(
    'APP-PAGES-DATATABLE-LINKS-REGRESSION: a reader follows a url cell and opens a sheet and a detail page in new tabs, and a script address goes nowhere',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      await test.step('APP-PAGES-DATATABLE-LINKS-001: a url field cell renders as a link that opens in a new tab', async () => {
        await startServerWithSchema(urlCellApp)
        await executeQuery(TWO_CAMPAIGNS)
        await page.goto('/campaigns')
        const link = campaignRow(page, 'Rentrée 2026 MSc Marketing').getByRole('link', {
          name: sheetUrl('1AbC-rentree'),
        })
        await expect(link).toHaveAttribute('target', '_blank')
        await expect(link).toHaveAttribute('rel', /noopener/)
      })

      await test.step('APP-PAGES-DATATABLE-LINKS-002: a javascript: url renders as plain text', async () => {
        await executeQuery(HOSTILE_CAMPAIGN)
        await page.goto('/campaigns')
        await expect(campaignRow(page, 'Imported from the old base').getByRole('link')).toHaveCount(
          0
        )
      })

      await test.step('APP-PAGES-DATATABLE-LINKS-003: an action column navigate with openInNewTab opens a new tab with no opener', async () => {
        await startServerWithSchema(newTabActionApp)
        await stubSheets(page)
        await page.goto('/campaigns')
        const [sheetTab] = await Promise.all([
          page.context().waitForEvent('page'),
          campaignRow(page, 'Rentrée 2026 MSc Marketing')
            .getByRole('button', { name: 'Open sheet' })
            .click(),
        ])
        await sheetTab.waitForLoadState()
        expect(sheetTab.url()).toBe(sheetUrl('1AbC-rentree'))
        expect(await sheetTab.evaluate(() => window.opener === null)).toBe(true)
        await sheetTab.close()
      })

      await test.step('APP-PAGES-DATATABLE-LINKS-004: a row click navigate with openInNewTab opens a new tab with no opener', async () => {
        await startServerWithSchema(newTabRowClickApp)
        await page.goto('/campaigns')
        const row = page
          .locator('tbody tr[data-row-id]')
          .filter({ hasText: 'Open day Turin' })
          .first()
        const rowId = await row.getAttribute('data-row-id')
        const [detailTab] = await Promise.all([page.context().waitForEvent('page'), row.click()])
        await detailTab.waitForLoadState()
        expect(new URL(detailTab.url()).pathname).toBe(`/campaigns/${rowId}`)
        expect(await detailTab.evaluate(() => window.opener === null)).toBe(true)
        await detailTab.close()
      })

      await test.step('APP-PAGES-DATATABLE-LINKS-005: validate refuses openInNewTab outside mode navigate', async () => {
        const fetchPath = await createTempConfigFile(newTabActionConfig('fetch'), 'json')
        try {
          const refused = await captureCliCommand('validate', [fetchPath])
          expect(refused.exitCode).toBe(1)
          expect(refused.stderr).toContain('navigate')
        } finally {
          await cleanupTempConfigFile(fetchPath)
        }
      })

      await test.step('APP-PAGES-INTERACTIVE-ACTION-007: a navigate to a script address does not navigate', async () => {
        await startServerWithSchema(sameTabActionApp)
        await page.goto('/campaigns')
        const titleBefore = await page.title()
        await campaignRow(page, 'Imported from the old base')
          .getByRole('button', { name: 'Open sheet' })
          .click()
        await expect(page).toHaveTitle(titleBefore)
        await expect(page).toHaveURL(/\/campaigns$/)
      })

      // Same boot: the rows of the earlier steps, the sheets still stubbed
      await test.step('APP-PAGES-DATATABLE-LINKS-010: a row holding an address on another site opens it in a new tab with no opener', async () => {
        const [sheetTab] = await Promise.all([
          page.context().waitForEvent('page'),
          campaignRow(page, 'Open day Turin').getByRole('button', { name: 'Open sheet' }).click(),
        ])
        await sheetTab.waitForLoadState()
        expect(sheetTab.url()).toBe(sheetUrl('9XyZ-turin'))
        expect(await sheetTab.evaluate(() => window.opener === null)).toBe(true)
        await expect(page).toHaveURL(/\/campaigns$/)
        await sheetTab.close()
      })

      await test.step('APP-PAGES-DATATABLE-LINKS-011: a row holding a page of this app is followed in place, an API address goes nowhere', async () => {
        await executeQuery([
          `INSERT INTO campaigns (name, sheet_id, sheet_url) VALUES
             ('Kept in the app', 'none', '/campaigns?kept=1'),
             ('Pasted from a script', 'none', '/api/tables/campaigns/records')`,
        ])
        await page.goto('/campaigns')
        const opened: Page[] = []
        const track = (tab: Page) => opened.push(tab)
        page.context().on('page', track)
        await campaignRow(page, 'Pasted from a script')
          .getByRole('button', { name: 'Open sheet' })
          .click()
        await expect(page).toHaveURL(/\/campaigns$/)
        await expect(campaignRow(page, 'Kept in the app')).toBeVisible()
        await campaignRow(page, 'Kept in the app')
          .getByRole('button', { name: 'Open sheet' })
          .click()
        await expect(page).toHaveURL(/\/campaigns\?kept=1$/)
        expect(opened).toHaveLength(0)
        page.context().off('page', track)
      })

      await test.step("APP-PAGES-DATATABLE-LINKS-006: an action column navigate item takes the reader to the pressed row's path", async () => {
        await startServerWithSchema(navigateItemApp('inline'), { freshDatabase: true })
        await executeQuery(TWO_CAMPAIGNS)
        await page.goto('/campaigns')
        const turinId = await rowIdOf(page, 'Open day Turin')
        await campaignRow(page, 'Open day Turin')
          .getByRole('button', { name: 'Open', exact: true })
          .click()
        await expect.poll(() => new URL(page.url()).pathname).toBe(`/campaigns/${turinId}`)
        await expect(page.getByRole('heading', { name: 'Campaign detail' })).toBeVisible()
      })

      await test.step('APP-PAGES-DATATABLE-LINKS-007: an action column navigate item with openInNewTab opens a new tab with no opener', async () => {
        await page.goto('/campaigns')
        const rentreeId = await rowIdOf(page, 'Rentrée 2026 MSc Marketing')
        const [detailTab] = await Promise.all([
          page.context().waitForEvent('page'),
          campaignRow(page, 'Rentrée 2026 MSc Marketing')
            .getByRole('button', { name: 'Open in new tab' })
            .click(),
        ])
        await detailTab.waitForLoadState()
        expect(new URL(detailTab.url()).pathname).toBe(`/campaigns/${rentreeId}`)
        expect(await detailTab.evaluate(() => window.opener === null)).toBe(true)
        await expect(page).toHaveURL(/\/campaigns$/)
        await detailTab.close()
      })

      await test.step('APP-PAGES-DATATABLE-LINKS-008: a navigate menu item follows its path in a new tab or the same one', async () => {
        await startServerWithSchema(navigateItemApp('menu'), { freshDatabase: true })
        await executeQuery(TWO_CAMPAIGNS)
        await page.goto('/campaigns')
        const rentreeId = await rowIdOf(page, 'Rentrée 2026 MSc Marketing')
        const turinId = await rowIdOf(page, 'Open day Turin')
        await campaignRow(page, 'Rentrée 2026 MSc Marketing')
          .getByRole('button', { name: 'Actions for Rentrée 2026 MSc Marketing', exact: true })
          .click()
        const [detailTab] = await Promise.all([
          page.context().waitForEvent('page'),
          page.getByRole('menu').getByRole('menuitem', { name: 'Open in new tab' }).click(),
        ])
        await detailTab.waitForLoadState()
        expect(new URL(detailTab.url()).pathname).toBe(`/campaigns/${rentreeId}`)
        expect(await detailTab.evaluate(() => window.opener === null)).toBe(true)
        await detailTab.close()
        await campaignRow(page, 'Open day Turin')
          .getByRole('button', { name: 'Actions for Open day Turin', exact: true })
          .click()
        await page.getByRole('menu').getByRole('menuitem', { name: 'Open', exact: true }).click()
        await expect.poll(() => new URL(page.url()).pathname).toBe(`/campaigns/${turinId}`)
      })

      await test.step('APP-PAGES-DATATABLE-LINKS-009: a row that navigates on click is announced as a link named after its first column, one tab stop per row, and Enter follows it', async () => {
        await startServerWithSchema(rowLinkApp, { freshDatabase: true })
        await executeQuery(TWO_CAMPAIGNS)
        await page.goto('/campaigns')
        await expect(page.locator('tbody tr[data-row-id]')).toHaveCount(2)
        const rentreeId = await rowIdOf(page, 'Rentrée 2026 MSc Marketing')
        const turinId = await rowIdOf(page, 'Open day Turin')
        for (const [name, id] of [
          ['Rentrée 2026 MSc Marketing', rentreeId],
          ['Open day Turin', turinId],
        ] as const) {
          const links = campaignRow(page, name).getByRole('link')
          await expect(links).toHaveCount(1)
          await expect(links).toHaveAccessibleName(name)
          await expect(links).toHaveAttribute('href', `/campaigns/${id}`)
        }
        await campaignRow(page, 'Rentrée 2026 MSc Marketing').getByRole('link').focus()
        await page.keyboard.press('Tab')
        await expect(campaignRow(page, 'Open day Turin').getByRole('link')).toBeFocused()
        await page.keyboard.press('Enter')
        await expect.poll(() => new URL(page.url()).pathname).toBe(`/campaigns/${turinId}`)
        await expect(page.getByRole('heading', { name: 'Campaign detail' })).toBeVisible()
        await page.goto('/campaigns')
        await campaignRow(page, 'Rentrée 2026 MSc Marketing')
          .locator('td[data-field="sheet_id"]')
          .click()
        await expect.poll(() => new URL(page.url()).pathname).toBe(`/campaigns/${rentreeId}`)
      })

      // Reboot: a row click that writes the sheet's page around the row's id
      await test.step('APP-PAGES-DATATABLE-LINKS-012: a row value inside a written path is one segment, or the row has no link', async () => {
        await startServerWithSchema(sheetPageApp, { freshDatabase: true })
        await executeQuery([
          `INSERT INTO campaigns (name, sheet_id, sheet_url) VALUES
             ('Open day Turin', 'turin 2026', '${sheetUrl('9XyZ-turin')}'),
             ('Autumn fair', 'fairs/autumn', '${sheetUrl('4QrS-fair')}')`,
        ])
        await page.goto('/campaigns')
        await expect(page.locator('tbody tr[data-row-id]')).toHaveCount(2)
        await expect(campaignRow(page, 'Open day Turin').getByRole('link')).toHaveAttribute(
          'href',
          '/sheets/turin%202026'
        )
        const fair = campaignRow(page, 'Autumn fair')
        await expect(fair.getByRole('link')).toHaveCount(0)
        await fair.locator('td[data-field="sheet_id"]').click()
        await expect(page).toHaveURL(/\/campaigns$/)
        await campaignRow(page, 'Open day Turin').locator('td[data-field="sheet_id"]').click()
        await expect.poll(() => new URL(page.url()).pathname).toBe('/sheets/turin%202026')
        await expect(page.getByRole('heading', { name: 'Sheet page' })).toBeVisible()
      })

      // Reboot: a contact list whose row click writes mailto: before the
      // address, each row also carrying a "Write" and a "Call" button. One boot
      // serves this step and the next.
      await test.step('APP-PAGES-DATATABLE-LINKS-013: a row click writing mailto: is a link to that one address', async () => {
        await startServerWithSchema(contactActionsApp, { freshDatabase: true })
        await executeQuery([
          `INSERT INTO contacts (name, email, phone) VALUES
             ('Inès Moreau', 'ines.moreau@example.com', '+33639985678'),
             ('Hugo Lefèvre', 'hugo.lefevre@example.com?subject=Hello', '+33639984321')`,
        ])
        await page.goto('/contacts')
        await expect(page.locator('tbody tr[data-row-id]')).toHaveCount(2)
        await expect(campaignRow(page, 'Inès Moreau').getByRole('link')).toHaveAttribute(
          'href',
          'mailto:ines.moreau%40example.com'
        )
        await expect(campaignRow(page, 'Hugo Lefèvre').getByRole('link')).toHaveAttribute(
          'href',
          'mailto:hugo.lefevre%40example.com%3Fsubject%3DHello'
        )
      })

      // Same boot, same page
      await test.step('APP-PAGES-DATATABLE-LINKS-014: a row action writing mailto: or tel: sends the reader to that one address', async () => {
        const destinations = await destinationsOf(page)
        await campaignRow(page, 'Hugo Lefèvre').getByRole('button', { name: 'Write' }).click()
        await expect
          .poll(destinations)
          .toEqual(['mailto:hugo.lefevre%40example.com%3Fsubject%3DHello'])
        await campaignRow(page, 'Inès Moreau').getByRole('button', { name: 'Call' }).click()
        await expect
          .poll(destinations)
          .toEqual(['mailto:hugo.lefevre%40example.com%3Fsubject%3DHello', 'tel:+33639985678'])
        await expect(page).toHaveURL(/\/contacts$/)
      })

      // Same boot, same page
      await test.step('APP-PAGES-DATATABLE-LINKS-015: a subject and a body written in plain words after a mailto: address are encoded, and what is already encoded is kept', async () => {
        const destinations = await destinationsOf(page)
        await campaignRow(page, 'Inès Moreau').getByRole('button', { name: 'Follow up' }).click()
        await expect
          .poll(async () => (await destinations()).at(-1))
          .toBe(
            'mailto:ines.moreau%40example.com?subject=Follow%20up&body=Merci%20pour%20votre%20r%C3%A9ponse'
          )
        await expect(page).toHaveURL(/\/contacts$/)
      })
    }
  )
})
