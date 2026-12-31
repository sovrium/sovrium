/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { Browser, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for `$record.<field>` FORMATTED by its field type in page text (DEC-410).
 *
 * Source: docs/user-stories/as-developer/pages/data-components/record-value-formatting.md
 * Source: src/domain/models/app/pages/substitute-record-vars.ts — the one substitutor (and `.raw`)
 * Source: src/presentation/render/resolve/record-substitution.ts — the text sites
 * Source: src/presentation/render/resolve/data-source-rows.ts — list rows and collection templates
 * Source: src/presentation/render/registry/record-field-component.tsx — the default formats reused
 *
 * WHAT THE READER SEES. `Paid $record.paid_at` prints what a `record-field` of the same field
 * prints on the same page (`Mar 20, 2025 at 02:05 PM`), and `Total: $record.total` prints
 * `€1,250.50`, never the stored `2025-03-20T14:05:00.000Z` and `1250.5`.
 *
 * WHY THE SITES ARE SPLIT (`-004`). The same token fills a link, an attribute
 * and a type-to-confirm phrase. A formatted date there breaks the link and
 * makes the phrase untypable, so only prose is formatted.
 *
 * THE STORED VALUE IS THE RECORDS API'S. `.raw` and every address site print what the records API
 * returns (`2025-03-14`, `2025-03-20T14:05:00.000Z`), never the JavaScript rendering of the
 * driver's date object.
 *
 * MORE TYPES, AND THE BROWSER (DEC-438, DEC-439 — `-008` … `-011`). A percentage, a checkbox, an
 * option, several options and a duration share the same table of formats. A drawer or a kanban
 * card, which the BROWSER fills from the records API, prints the very text the record page prints.
 * `-010` reads the server's text first and compares the drawer's against it.
 *
 * WHICH ASSERTIONS DISCRIMINATE. The formatted cases compare page text with the
 * `record-field` beside it AND with a literal, so an implementation cannot pass
 * by printing nothing, and the `seats` integer and the raw sites are controls
 * against formatting everything.
 */

/** The expected strings, as the shared formatter prints them on the server. */
const EN = {
  issued: 'Mar 14, 2025',
  paid: /^Mar 20, 2025.*02:05\sPM$/,
  total: '€1,250.50',
} as const

const FR = {
  issued: '14 mars 2025',
  paid: /^20 mars 2025.*15:05$/,
  total: /^1\s250,50\s€$/,
} as const

const ISSUED_ON = '2025-03-14'
const PAID_AT_ISO = '2025-03-20T14:05:00.000Z'

/**
 * The "Stored:" line with `.raw`: each value as the records API returns it.
 * The amount may carry the column's trailing zero, depending on the engine.
 */
const STORED_LINE = /^Stored: 2025-03-20T14:05:00(\.000)?Z \/ 1250\.50? \/ 2025-03-14$/

/** Phrase label of the void gate, whose answer must be the STORED date. */
const VOID_PHRASE_LABEL = 'Type the issue date (YYYY-MM-DD) to void this invoice'

/**
 * An accounts app: invoices, each read on its own record page, and a ledger
 * page listing them. `lang` is a parameter so `-003` reads the same page in
 * French.
 */
const accountsApp = (lang: 'en-US' | 'fr-FR') =>
  ({
    name: 'record-value-formatting-app',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    tables: [
      {
        name: 'invoices',
        fields: [
          { name: 'number', type: 'single-line-text' as const },
          { name: 'issued_on', type: 'date' as const },
          { name: 'paid_at', type: 'datetime' as const },
          { name: 'total', type: 'currency' as const, currency: 'EUR', precision: 2 },
          { name: 'seats', type: 'integer' as const },
          // A date-time in its own zone, and one in the reader's (`local`).
          { name: 'due_at', type: 'datetime' as const, timeZone: 'America/New_York' },
          { name: 'remind_at', type: 'datetime' as const, timeZone: 'local' },
          // The types DEC-438 adds to the shared table.
          { name: 'discount', type: 'percentage' as const, precision: 1 },
          { name: 'paid', type: 'checkbox' as const },
          {
            name: 'stage',
            type: 'single-select' as const,
            options: [
              { value: 'draft', label: 'Draft' },
              { value: 'sent', label: 'Sent to client' },
            ],
          },
          {
            name: 'tags',
            type: 'multi-select' as const,
            options: [
              { value: 'urgent', label: 'Urgent' },
              { value: 'review', label: 'Needs review' },
              { value: 'legal', label: 'Legal hold' },
            ],
          },
          { name: 'time_spent', type: 'duration' as const, displayFormat: 'h:mm' as const },
          { name: 'call_length', type: 'duration' as const, displayFormat: 'h:mm:ss' as const },
        ],
        permissions: { read: ['admin', 'member'] },
      },
      {
        name: 'invoice_events',
        fields: [{ name: 'note', type: 'single-line-text' as const }],
      },
    ],
    pages: [
      {
        name: 'invoice',
        path: '/invoices/:number',
        meta: {
          lang,
          title: 'Invoice $record.number of $record.issued_on',
          description: 'Paid $record.paid_at',
        },
        collection: { table: 'invoices', slugField: 'number' },
        components: [
          { type: 'text' as const, element: 'h1' as const, content: 'Invoice $record.number' },
          // TEXT sites: formatted.
          { type: 'text' as const, props: { id: 'issued' }, content: 'Issued $record.issued_on' },
          { type: 'text' as const, props: { id: 'paid' }, content: 'Paid $record.paid_at' },
          { type: 'text' as const, props: { id: 'total' }, content: 'Total due: $record.total' },
          // CONTROL: an integer keeps its stored value — no thousands separator.
          { type: 'text' as const, props: { id: 'seats' }, content: 'Seats: $record.seats' },
          // `.raw`: the stored value, the suffix never printed.
          {
            type: 'text' as const,
            props: { id: 'raw' },
            content: 'Stored: $record.paid_at.raw / $record.total.raw / $record.issued_on.raw',
          },
          // The record-field beside each, with no `format`: the reference text.
          { type: 'record-field' as const, props: { id: 'rf-issued', field: 'issued_on' } },
          { type: 'record-field' as const, props: { id: 'rf-paid', field: 'paid_at' } },
          { type: 'record-field' as const, props: { id: 'rf-total', field: 'total' } },
          // TYPED PROSE fields: formatted as page text is.
          {
            type: 'breadcrumb' as const,
            derive: 'path' as const,
            labels: { invoices: 'Ledger' },
            currentLabel: 'Issued $record.issued_on',
          },
          {
            type: 'description-list' as const,
            props: { id: 'facts' },
            items: [
              { term: 'Issued', detail: '$record.issued_on' },
              { term: 'Total', detail: '$record.total' },
            ],
          },
          // A field's own time zone wins; `local` reads in the operator zone.
          { type: 'text' as const, props: { id: 'due' }, content: 'Due $record.due_at' },
          { type: 'text' as const, props: { id: 'remind' }, content: 'Remind $record.remind_at' },
          { type: 'record-field' as const, props: { id: 'rf-due', field: 'due_at' } },
          { type: 'record-field' as const, props: { id: 'rf-remind', field: 'remind_at' } },
          // DEC-438: a percentage, a checkbox, an option, options and durations.
          {
            type: 'text' as const,
            props: { id: 'discount' },
            content: 'Discount $record.discount',
          },
          { type: 'text' as const, props: { id: 'settled' }, content: 'Settled: $record.paid' },
          { type: 'text' as const, props: { id: 'stage' }, content: 'Stage: $record.stage' },
          { type: 'text' as const, props: { id: 'tags' }, content: 'Flagged $record.tags' },
          {
            type: 'text' as const,
            props: { id: 'effort' },
            content: 'Logged $record.time_spent, call $record.call_length',
          },
          {
            type: 'text' as const,
            props: { id: 'raw-more' },
            content: 'Raw: $record.discount.raw / $record.paid.raw / $record.stage.raw',
          },
          { type: 'record-field' as const, props: { id: 'rf-discount', field: 'discount' } },
          { type: 'record-field' as const, props: { id: 'rf-stage', field: 'stage' } },
          { type: 'record-field' as const, props: { id: 'rf-time', field: 'time_spent' } },
          // ADDRESS sites: the stored value.
          {
            type: 'link' as const,
            props: { id: 'same-day', href: '/invoices?issued=$record.issued_on' },
            content: 'Other invoices of $record.issued_on',
          },
          {
            type: 'container' as const,
            props: { id: 'receipt' },
            content:
              '<p>Receipt of <a id="receipt-link" href="/payments?at=$record.paid_at">$record.paid_at</a></p>',
          },
          {
            type: 'button' as const,
            content: 'Void invoice',
            props: { id: 'void-invoice' },
            confirm: {
              title: 'Void invoice $record.number?',
              message: 'The invoice of $record.issued_on for $record.total will be voided.',
              role: 'alertdialog' as const,
              input: { label: VOID_PHRASE_LABEL, matchValue: '$record.issued_on' },
              confirmLabel: 'Void',
              cancelLabel: 'Keep',
            },
            action: {
              type: 'fetch' as const,
              method: 'POST' as const,
              url: '/api/tables/invoice_events/records',
              body: { note: 'invoice voided' },
            },
          },
        ],
      },
      {
        name: 'ledger',
        path: '/invoices',
        meta: { lang, title: 'Ledger', description: 'Every invoice' },
        components: [
          {
            type: 'list' as const,
            props: { id: 'ledger' },
            dataSource: {
              table: 'invoices',
              sort: [{ field: 'number', direction: 'asc' as const }],
            },
            children: [
              {
                type: 'text' as const,
                content: '$record.number issued $record.issued_on for $record.total',
              },
            ],
          },
        ],
      },
      {
        // DEC-439: the same record, filled in the BROWSER by a drawer.
        name: 'desk',
        path: '/desk',
        meta: { lang, title: 'Desk', description: 'Invoices at a glance' },
        components: [
          {
            type: 'sheet' as const,
            id: 'invoice-detail',
            dataSource: { table: 'invoices' },
            canEdit: false,
            recordFields: [{ name: 'number', type: 'single-line-text' as const }],
            children: [
              {
                type: 'text' as const,
                element: 'p' as const,
                content: 'Drawer issued $record.issued_on',
              },
              {
                type: 'text' as const,
                element: 'p' as const,
                content: 'Drawer paid $record.paid_at',
              },
              {
                type: 'text' as const,
                element: 'p' as const,
                content:
                  'Drawer total $record.total, discount $record.discount, stage $record.stage',
              },
            ],
            actions: [
              {
                label: 'Void',
                confirm: 'Void the invoice of $record.issued_on for $record.total?',
                action: {
                  type: 'fetch' as const,
                  method: 'POST' as const,
                  url: '/api/tables/invoice_events/records',
                  body: { note: 'invoice voided from the desk' },
                },
              },
              {
                label: 'Archive',
                confirm: {
                  title: 'Archive $record.issued_on?',
                  message: 'Archive total $record.total raw $record.issued_on.raw',
                  input: { label: 'Phrase', matchValue: '$record.issued_on' },
                  confirmLabel: 'Archive now',
                },
                action: {
                  type: 'fetch' as const,
                  method: 'POST' as const,
                  url: '/api/tables/invoice_events/records',
                  body: { note: 'archived' },
                },
              },
            ],
          },
        ],
      },
      {
        // DEC-439: the same record, filled in the BROWSER by a kanban card.
        name: 'board',
        path: '/board',
        meta: { lang, title: 'Board', description: 'Invoices by stage' },
        components: [
          {
            type: 'kanban' as const,
            dataSource: { table: 'invoices' },
            kanbanGroupBy: { field: 'stage' },
            card: {
              children: [
                {
                  type: 'text' as const,
                  content: '$record.number · $record.issued_on · $record.total · $record.stage',
                },
              ],
            },
          },
        ],
      },
    ],
  }) as const

/** Two invoices; INV-2025-031 is the one the record page reads. */
const SEED_INVOICES = [
  `INSERT INTO invoices (number, issued_on, paid_at, total, seats) VALUES ('INV-2025-031', '${ISSUED_ON}', '${PAID_AT_ISO}', 1250.5, 1250)`,
  "INSERT INTO invoices (number, issued_on, paid_at, total, seats) VALUES ('INV-2025-032', '2025-04-02', NULL, 89.9, 3)",
]

/**
 * INV-2025-031's DEC-438 values: 12.5 % off, paid, sent, three flags, an hour
 * and a half logged and a call of 42 min 5 s. INV-2025-032 is a draft, so the
 * board has both columns.
 */
const SEED_MORE_TYPES = [
  "UPDATE invoices SET discount = 12.5, paid = true, stage = 'sent', tags = ARRAY['urgent', 'review', 'legal'], time_spent = '5400', call_length = '2525' WHERE number = 'INV-2025-031'",
  "UPDATE invoices SET stage = 'draft' WHERE number = 'INV-2025-032'",
]

/** The id the records API gives INV-2025-031, for a drawer's `?record=`. */
const invoiceIdOf = async (executeQuery: ExecuteQueryFn): Promise<string> =>
  String((await executeQuery("SELECT id FROM invoices WHERE number = 'INV-2025-031'")).rows[0].id)

/** The instant both date-times of INV-2025-031 hold: 14:05 UTC. */
const SEED_DUE_AND_REMIND = `UPDATE invoices SET due_at = '${PAID_AT_ISO}', remind_at = '${PAID_AT_ISO}' WHERE number = 'INV-2025-031'`

/** The text of an element by id, trimmed. */
const textOf = async (page: Page, id: string): Promise<string> =>
  ((await page.locator(`#${id}`).textContent()) ?? '').trim()

/**
 * The text of an element as a reader in another time zone reads it: the same
 * page, opened with the signed-in session in a browser set to `timezoneId`.
 */
const textInReaderZone = async (
  page: Page,
  browser: Browser,
  timezoneId: string,
  id: string
): Promise<string> => {
  const reader = await browser.newContext({
    timezoneId,
    baseURL: new URL(page.url()).origin,
    storageState: await page.context().storageState(),
  })
  try {
    const readerPage = await reader.newPage()
    await readerPage.goto(new URL(page.url()).pathname)
    const element = readerPage.locator(`#${id}`)
    await expect(element).not.toHaveAttribute('data-reader-zone')
    return ((await element.textContent()) ?? '').trim()
  } finally {
    await reader.close()
  }
}

/** Sign a member in and open the invoice record page. */
/**
 * The pipeline of APP-PAGES-RECORD-FORMAT-015: deals linking a company and
 * naming an owner, listed on /deals and readable on their own page. Hoisted so
 * the regression folds it into its first boot.
 */
const dealFacts = (prefix: string) => ({
  type: 'description-list' as const,
  props: { 'data-testid': `${prefix}-facts` },
  items: [
    { term: 'Company', field: 'company' },
    { term: 'Owner', field: 'owner' },
  ],
})

const pipelineTables = [
  {
    name: 'companies',
    fields: [{ name: 'name', type: 'single-line-text' as const }],
    permissions: { read: 'authenticated' as const },
  },
  {
    name: 'deals',
    fields: [
      { name: 'title', type: 'single-line-text' as const },
      {
        name: 'company',
        type: 'relationship' as const,
        relatedTable: 'companies',
        relationType: 'many-to-one' as const,
        displayField: 'name',
      },
      { name: 'owner', type: 'user' as const },
    ],
    permissions: { read: 'authenticated' as const },
  },
]

const pipelinePages = [
  {
    name: 'deals',
    path: '/deals',
    access: 'authenticated' as const,
    meta: { lang: 'en-US', title: 'Deals', description: 'Every open deal' },
    components: [
      {
        type: 'list' as const,
        props: { id: 'pipeline' },
        dataSource: { table: 'deals', sort: [{ field: 'id', direction: 'asc' as const }] },
        children: [
          { type: 'text' as const, element: 'h3' as const, content: '$record.title' },
          {
            type: 'text' as const,
            element: 'p' as const,
            props: { 'data-testid': 'row-line' },
            content: 'With $record.company, owned by $record.owner',
          },
          dealFacts('row'),
          {
            type: 'link' as const,
            props: {
              'data-testid': 'row-company-link',
              href: '/companies/$record.company',
            },
            content: 'Open company',
          },
        ],
      },
    ],
  },
  {
    name: 'deal',
    path: '/deals/:id',
    access: 'authenticated' as const,
    meta: { lang: 'en-US', title: 'Deal', description: 'One deal' },
    dataSource: { table: 'deals', mode: 'single' as const, param: 'id' },
    components: [
      {
        type: 'text' as const,
        element: 'p' as const,
        props: { id: 'page-line' },
        content: 'With $record.company, owned by $record.owner',
      },
      dealFacts('page'),
    ],
  },
]

const openInvoice = async (
  page: Page,
  createAuthenticatedMember: (data?: { email?: string }) => Promise<unknown>
): Promise<void> => {
  await createAuthenticatedMember({ email: 'nadia@accounts.example' })
  await page.goto('/invoices/INV-2025-031')
  await expect(page.getByRole('heading', { name: 'Invoice INV-2025-031', level: 1 })).toBeVisible()
}

/**
 * A catalogue listed on a home page and read one item at a time (`-012`): the row template of the
 * list and the record page each hold a `record-field` of the item's colours (a multi-select) and of
 * its restock date. The record page is the reference — its `record-field` prints the labels and the
 * date formatted — and the list row must print exactly what it prints, on both engines (SQLite
 * stores the colours as JSON text, PostgreSQL as an array).
 */
const catalogueApp = {
  name: 'repro-multiselect',
  tables: [
    {
      id: 1,
      name: 'items',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'tags',
          type: 'multi-select' as const,
          options: [
            { value: 'red', label: 'Rouge' },
            { value: 'blue', label: 'Bleu' },
          ],
        },
        { id: 3, name: 'restock_on', type: 'date' as const },
      ],
      permissions: { read: 'all' as const },
    },
  ],
  pages: [
    {
      name: 'item',
      path: '/items/:id',
      meta: { lang: 'en-US', title: 'Item', description: 'One catalogue item' },
      dataSource: { table: 'items', mode: 'single' as const, param: 'id' },
      components: [
        { type: 'record-field' as const, props: { id: 'page-tags', field: 'tags' } },
        { type: 'record-field' as const, props: { id: 'page-restock', field: 'restock_on' } },
      ],
    },
    {
      name: 'catalogue',
      path: '/',
      meta: { lang: 'en-US', title: 'Catalogue', description: 'Every item' },
      components: [
        {
          type: 'list' as const,
          props: { id: 'catalogue' },
          dataSource: { table: 'items' },
          children: [
            { type: 'text' as const, element: 'p' as const, content: '$record.title' },
            {
              type: 'record-field' as const,
              props: { field: 'tags', 'data-testid': 'row-tags' },
            },
            {
              type: 'record-field' as const,
              props: { field: 'restock_on', 'data-testid': 'row-restock' },
            },
          ],
        },
      ],
    },
  ],
}

/** One red-and-blue notebook restocked on 3 November 2026, as its engine stores it. */
const catalogueRow = (dialect: 'sqlite' | 'postgres'): string => {
  const tags = dialect === 'sqlite' ? `'["red","blue"]'` : "ARRAY['red', 'blue']"
  return `INSERT INTO items (id, title, tags, restock_on) VALUES (100, 'Linen notebook', ${tags}, '2026-11-03')`
}

/**
 * A page bound to a SYSTEM record (`-013`, `-014`): the admin link read, whose
 * record carries no field types at all — an ISO instant (`validFrom`) and a
 * list of strings (`tags`) arrive as bare JSON. Prose, a description list and
 * a link's address each read both.
 */
const VALID_FROM_ISO = '2026-03-01T09:00:00.000Z'
const LINK_ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Links Admin' }
const systemLinkApp = (lang: 'en-US' | 'fr-FR') =>
  ({
    name: 'record-format-system-link-app',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    links: [
      {
        slug: 'spring-promo',
        to: 'https://example.com/pricing',
        title: 'Spring promo',
        tags: ['spring', 'promo', 'q3-launch'],
        lifecycle: { validFrom: VALID_FROM_ISO },
      },
    ],
    pages: [
      {
        id: 'link-detail',
        name: 'link-detail',
        path: '/links/:slug',
        meta: { lang, title: 'Link', description: 'One link' },
        dataSource: {
          system: { endpoint: '/api/admin/links/:slug', param: 'slug', recordKey: 'link' },
        },
        components: [
          { type: 'text', element: 'h1', content: '$record.title' },
          { type: 'text', props: { id: 'live-from' }, content: 'Live from $record.validFrom' },
          { type: 'text', props: { id: 'filed' }, content: 'Filed under $record.tags' },
          {
            type: 'description-list',
            props: { id: 'link-facts' },
            items: [
              { term: 'Live from', detail: '$record.validFrom' },
              { term: 'Tags', detail: '$record.tags' },
            ],
          },
          {
            type: 'link',
            props: { id: 'clicks-since', href: '/clicks?since=$record.validFrom' },
            content: 'Clicks since launch',
          },
        ],
      },
    ],
  }) as const

/** Sign the admin in and open the link's system-bound page. */
const openLinkPage = async (
  page: Page,
  signIn: (credentials: { email: string; password: string }) => Promise<unknown>
): Promise<void> => {
  await signIn({ email: LINK_ADMIN.email, password: LINK_ADMIN.password })
  await page.goto('/links/spring-promo')
  await expect(page.getByRole('heading', { name: 'Spring promo', level: 1 })).toBeVisible()
}

/** The `<dd>` beside a description-list term. */
const factOf = (page: Page, term: string) =>
  page
    .locator('#link-facts [data-slot="description-list-item"]')
    .filter({ has: page.locator('dt', { hasText: new RegExp(`^${term}$`) }) })
    .locator('dd')

test.describe('US-PAGES-DATA-COMPONENTS-RECORD-VALUE-FORMATTING: record value formatting', () => {
  test(
    'APP-PAGES-RECORD-FORMAT-001: a date, a date-time and an amount in page text print formatted, exactly as a record-field prints them, while a number prints as stored',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: an English invoice page whose sentences quote the record's date,
      // payment time and total
      await startServerWithSchema(accountsApp('en-US'))
      await executeQuery(SEED_INVOICES)

      // WHEN: a member reads invoice INV-2025-031
      await openInvoice(page, createAuthenticatedMember)

      // THEN: the sentences print the values as a reader writes them
      expect(await textOf(page, 'issued')).toBe(`Issued ${EN.issued}`)
      expect(await textOf(page, 'paid')).toMatch(/^Paid Mar 20, 2025.*02:05\sPM$/)
      expect(await textOf(page, 'total')).toBe(`Total due: ${EN.total}`)

      // AND: each reads exactly what the record-field beside it reads
      expect(await textOf(page, 'issued')).toBe(`Issued ${await textOf(page, 'rf-issued')}`)
      expect(await textOf(page, 'paid')).toBe(`Paid ${await textOf(page, 'rf-paid')}`)
      expect(await textOf(page, 'total')).toBe(`Total due: ${await textOf(page, 'rf-total')}`)

      // AND (control): a number is not a date or an amount — no separator
      expect(await textOf(page, 'seats')).toBe('Seats: 1250')
    }
  )

  test(
    'APP-PAGES-RECORD-FORMAT-002: $record.<field>.raw prints the stored value in page text, and the .raw suffix is never printed',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the invoice page, whose "Stored:" line asks for the raw values
      await startServerWithSchema(accountsApp('en-US'))
      await executeQuery(SEED_INVOICES)

      // WHEN: a member reads invoice INV-2025-031
      await openInvoice(page, createAuthenticatedMember)

      // THEN: the line prints each value as the records API returns it — the
      // instant in ISO 8601, the amount as a plain number, the day as
      // YYYY-MM-DD — and no `.raw` text
      const stored = await textOf(page, 'raw')
      expect(stored).toMatch(STORED_LINE)
      expect(stored).not.toContain('.raw')

      // AND: never the JavaScript rendering of a driver's date object
      expect(stored).not.toContain('GMT')

      // AND (control): the formatted line beside it is formatted, so `.raw`
      // is what made the difference
      expect(await textOf(page, 'total')).toBe(`Total due: ${EN.total}`)
    }
  )

  test(
    'APP-PAGES-RECORD-FORMAT-003: on a French page in the Paris time zone, page text and a record-field both print the date, the time and the amount in French and Paris time',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the same invoice page in French, served by an operator in Paris
      await startServerWithSchema(accountsApp('fr-FR'), {
        env: { SOVRIUM_TIMEZONE: 'Europe/Paris' },
      })
      await executeQuery(SEED_INVOICES)

      // WHEN: a member reads invoice INV-2025-031
      await openInvoice(page, createAuthenticatedMember)

      // THEN: the sentences read in French, the payment at 15:05 Paris time
      // (14:05 UTC)
      expect(await textOf(page, 'issued')).toBe(`Issued ${FR.issued}`)
      expect(await textOf(page, 'paid')).toMatch(/^Paid 20 mars 2025.*15:05$/)
      expect((await textOf(page, 'total')).replace('Total due: ', '')).toMatch(FR.total)

      // AND: the record-field prints the same French text, not English
      expect(await textOf(page, 'rf-issued')).toBe(FR.issued)
      expect(await textOf(page, 'rf-paid')).toMatch(FR.paid)
      expect(await textOf(page, 'rf-total')).toMatch(FR.total)
    }
  )

  test(
    'APP-PAGES-RECORD-FORMAT-004: a link href, an attribute inside HTML content and a type-to-confirm phrase keep the stored value, while the text beside them is formatted',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the invoice page, whose link, receipt and void gate quote the record
      await startServerWithSchema(accountsApp('en-US'))
      await executeQuery(SEED_INVOICES)

      // WHEN: a member reads invoice INV-2025-031
      await openInvoice(page, createAuthenticatedMember)

      // THEN: the link's address carries the stored date, its label the formatted one
      const sameDay = page.locator('#same-day')
      await expect(sameDay).toHaveAttribute('href', `/invoices?issued=${ISSUED_ON}`)
      await expect(sameDay).toHaveText(`Other invoices of ${EN.issued}`)

      // AND: inside the author's HTML, the attribute keeps the stored instant
      // and the text between the tags is formatted
      const receipt = page.locator('#receipt-link')
      await expect(receipt).toHaveAttribute('href', `/payments?at=${PAID_AT_ISO}`)
      await expect(receipt).toHaveText(EN.paid)

      // AND: the void gate asks for the stored date, not the formatted one
      await page.locator('#void-invoice').click()
      const gate = page.getByRole('alertdialog', { name: 'Void invoice INV-2025-031?' })
      const confirm = gate.getByRole('button', { name: 'Void' })
      const phrase = gate.getByRole('textbox', { name: VOID_PHRASE_LABEL })
      await phrase.fill(EN.issued)
      await expect(confirm).toBeDisabled()
      await phrase.fill(ISSUED_ON)
      await expect(confirm).toBeEnabled()
    }
  )

  test(
    'APP-PAGES-RECORD-FORMAT-005: each row of a list bound to a table prints its own date and amount formatted',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the ledger page listing every invoice
      await startServerWithSchema(accountsApp('en-US'))
      await executeQuery(SEED_INVOICES)
      await createAuthenticatedMember({ email: 'nadia@accounts.example' })

      // WHEN: a member opens the ledger
      await page.goto('/invoices')

      // THEN: each row prints its own issue date and total, formatted
      const ledger = page.locator('#ledger')
      await expect(ledger).toContainText(`INV-2025-031 issued ${EN.issued} for ${EN.total}`)
      await expect(ledger).toContainText('INV-2025-032 issued Apr 2, 2025 for €89.90')

      // AND: no row prints a stored value
      await expect(ledger).not.toContainText(ISSUED_ON)
      await expect(ledger).not.toContainText('1250.5')
    }
  )

  test(
    'APP-PAGES-RECORD-FORMAT-006: a confirm title and message, a description-list detail, a breadcrumb current label and the page title and description print a record value formatted, as page text does',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the invoice page, whose title, description, trail, facts and
      // void gate quote the record's date, payment time and total
      await startServerWithSchema(accountsApp('en-US'))
      await executeQuery(SEED_INVOICES)

      // WHEN: a member reads invoice INV-2025-031
      await openInvoice(page, createAuthenticatedMember)

      // THEN: the page title and description read the values formatted
      await expect(page).toHaveTitle(`Invoice INV-2025-031 of ${EN.issued}`)
      const description = await page.locator('meta[name="description"]').getAttribute('content')
      expect(description).toMatch(/^Paid Mar 20, 2025.*02:05\sPM$/)

      // AND: so do the trail's current crumb and the facts list
      const trail = page.getByRole('navigation', { name: 'Breadcrumb' })
      await expect(trail.getByText(`Issued ${EN.issued}`)).toHaveAttribute('aria-current', 'page')
      const facts = page.locator('#facts')
      await expect(facts).toContainText(EN.issued)
      await expect(facts).toContainText(EN.total)
      await expect(facts).not.toContainText(ISSUED_ON)

      // AND: the void gate's message, while its phrase still asks for the stored date
      await page.locator('#void-invoice').click()
      const gate = page.getByRole('alertdialog', { name: 'Void invoice INV-2025-031?' })
      await expect(gate).toContainText(
        `The invoice of ${EN.issued} for ${EN.total} will be voided.`
      )
      await gate.getByRole('textbox', { name: VOID_PHRASE_LABEL }).fill(ISSUED_ON)
      await expect(gate.getByRole('button', { name: 'Void' })).toBeEnabled()
    }
  )

  test(
    'APP-PAGES-RECORD-FORMAT-007: a date-time field declaring its own time zone prints in that zone, in page text and in a record-field alike, and a record-field of a local one in the reader’s own zone',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, browser, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: an operator in Paris, an invoice due at 14:05 UTC in New York's
      // zone, and a reminder at the same instant kept in each reader's own zone
      await startServerWithSchema(accountsApp('en-US'), {
        env: { SOVRIUM_TIMEZONE: 'Europe/Paris' },
      })
      await executeQuery([...SEED_INVOICES, SEED_DUE_AND_REMIND])

      // WHEN: a member reads invoice INV-2025-031
      await openInvoice(page, createAuthenticatedMember)

      // THEN: the due time reads 10:05 AM, New York time, in the text and the record-field
      expect(await textOf(page, 'due')).toMatch(/^Due Mar 20, 2025.*10:05\sAM$/)
      expect(await textOf(page, 'due')).toBe(`Due ${await textOf(page, 'rf-due')}`)

      // AND: for a reader in Tokyo, the record-field of the local reminder reads
      // 11:05 PM, her own hour — neither the operator's 03:05 PM nor the UTC 02:05 PM
      const tokyoRemind = await textInReaderZone(page, browser, 'Asia/Tokyo', 'rf-remind')
      expect(tokyoRemind).toMatch(/^Mar 20, 2025.*11:05\sPM$/)

      // AND (control): a field with no zone of its own reads in the operator zone too
      expect(await textOf(page, 'paid')).toMatch(/^Paid Mar 20, 2025.*03:05\sPM$/)
    }
  )

  test(
    'APP-PAGES-RECORD-FORMAT-016: page text substituting a local date-time reads in the reader’s own zone, the same hour as the record-field beside it, while a field’s own zone keeps winning',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, browser, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: an operator in Paris, and invoice INV-2025-031 whose reminder, kept
      // in each reader's own zone, and whose due time, in New York's zone, are both
      // at 14:05 UTC
      await startServerWithSchema(accountsApp('en-US'), {
        env: { SOVRIUM_TIMEZONE: 'Europe/Paris' },
      })
      await executeQuery([...SEED_INVOICES, SEED_DUE_AND_REMIND])
      await openInvoice(page, createAuthenticatedMember)

      // WHEN: a reader whose browser is set to UTC opens the same invoice page
      const reader = await browser.newContext({
        timezoneId: 'UTC',
        baseURL: new URL(page.url()).origin,
        storageState: await page.context().storageState(),
      })
      try {
        const readerPage = await reader.newPage()
        await readerPage.goto(new URL(page.url()).pathname)
        const remind = readerPage.locator('#remind')
        const fieldRemind = readerPage.locator('#rf-remind')
        await expect(fieldRemind).not.toHaveAttribute('data-reader-zone')
        await expect(readerPage.locator('[data-reader-zone]')).toHaveCount(0)

        // THEN (control): the record-field of the local reminder reads 02:05 PM, her hour
        const fieldText = ((await fieldRemind.textContent()) ?? '').trim()
        expect(fieldText).toMatch(/^Mar 20, 2025.*02:05\sPM$/)

        // AND: the sentence substituting the same reminder reads the same hour,
        // not the operator's 03:05 PM
        const remindText = ((await remind.textContent()) ?? '').trim()
        expect(remindText).toBe(`Remind ${fieldText}`)
        expect(remindText).not.toMatch(/03:05\sPM/)

        // AND: the due time, in New York's own zone, still reads 10:05 AM in the
        // sentence and in the record-field: an explicit zone keeps winning
        const dueText = ((await readerPage.locator('#due').textContent()) ?? '').trim()
        expect(dueText).toMatch(/^Due Mar 20, 2025.*10:05\sAM$/)
        expect(dueText).toBe(
          `Due ${((await readerPage.locator('#rf-due').textContent()) ?? '').trim()}`
        )

        // AND: a field with no zone of its own still reads in the operator's zone
        const paidText = ((await readerPage.locator('#paid').textContent()) ?? '').trim()
        expect(paidText).toMatch(/^Paid Mar 20, 2025.*03:05\sPM$/)
      } finally {
        await reader.close()
      }
    }
  )

  test(
    'APP-PAGES-RECORD-FORMAT-008: a percentage, a checkbox, an option, several options and a duration in page text print as the grid shows them, as a record-field prints them, and .raw keeps each stored value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: an English invoice page quoting the discount, whether it is paid,
      // its stage, its flags and the time logged on it
      await startServerWithSchema(accountsApp('en-US'))
      await executeQuery([...SEED_INVOICES, ...SEED_MORE_TYPES])

      // WHEN: a member reads invoice INV-2025-031
      await openInvoice(page, createAuthenticatedMember)

      // THEN: the percentage carries `%` with the field's one decimal
      expect(await textOf(page, 'discount')).toBe('Discount 12.5%')
      // AND: the checkbox reads as a word, in the page's language
      expect(await textOf(page, 'settled')).toBe('Settled: Yes')
      // AND: the option prints its label, never its stored value
      expect(await textOf(page, 'stage')).toBe('Stage: Sent to client')
      // AND: the flags print their labels, as English writes a list
      expect(await textOf(page, 'tags')).toBe('Flagged Urgent, Needs review, and Legal hold')
      // AND: each duration prints in its field's display format
      expect(await textOf(page, 'effort')).toBe('Logged 1:30, call 0:42:05')

      // AND: a record-field with no `format` prints the same text
      expect(await textOf(page, 'discount')).toBe(`Discount ${await textOf(page, 'rf-discount')}`)
      expect(await textOf(page, 'stage')).toBe(`Stage: ${await textOf(page, 'rf-stage')}`)
      expect(await textOf(page, 'effort')).toContain(`Logged ${await textOf(page, 'rf-time')},`)

      // AND: `.raw` prints what is stored — the number, the boolean, the value
      expect(await textOf(page, 'raw-more')).toMatch(/^Raw: 12\.50* \/ true \/ sent$/)

      // AND (control): the integer beside them still prints as stored
      expect(await textOf(page, 'seats')).toBe('Seats: 1250')
    }
  )

  test(
    'APP-PAGES-RECORD-FORMAT-009: on a French page, a percentage, a checkbox and several options print in French',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the same invoice page served in French
      await startServerWithSchema(accountsApp('fr-FR'))
      await executeQuery([...SEED_INVOICES, ...SEED_MORE_TYPES])

      // WHEN: a member reads invoice INV-2025-031
      await openInvoice(page, createAuthenticatedMember)

      // THEN: the percentage uses the French decimal comma and spacing
      expect((await textOf(page, 'discount')).replace('Discount ', '')).toMatch(/^12,5\s%$/)
      // AND: the checkbox reads « Oui »
      expect(await textOf(page, 'settled')).toBe('Settled: Oui')
      // AND: the flags are joined as French writes a list
      expect(await textOf(page, 'tags')).toBe('Flagged Urgent, Needs review et Legal hold')

      // AND (control): the record-field beside the discount prints the same French text
      expect(await textOf(page, 'discount')).toBe(`Discount ${await textOf(page, 'rf-discount')}`)
    }
  )

  test(
    'APP-PAGES-RECORD-FORMAT-010: a record drawer filled in the browser prints its children and its action confirm exactly as the record page prints the same record',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the invoice, read first on its record page, which the server fills
      await startServerWithSchema(accountsApp('en-US'))
      await executeQuery([...SEED_INVOICES, ...SEED_MORE_TYPES])
      await openInvoice(page, createAuthenticatedMember)
      const serverPaid = (await textOf(page, 'paid')).replace(/^Paid /, '')
      const serverIssued = (await textOf(page, 'issued')).replace(/^Issued /, '')
      const serverTotal = (await textOf(page, 'total')).replace(/^Total due: /, '')
      expect(serverIssued).toBe(EN.issued)

      // WHEN: the member opens the same invoice in the desk's drawer, which the
      // browser fills from the records API
      const id = await invoiceIdOf(executeQuery)
      await page.goto(`/desk?record=${id}`)
      const drawer = page.getByRole('dialog')
      await expect(drawer).toContainText('INV-2025-031')

      // THEN: each child prints the text the server printed for the same value
      await expect(drawer).toContainText(`Drawer issued ${serverIssued}`)
      await expect(drawer).toContainText(`Drawer paid ${serverPaid}`)
      await expect(drawer).toContainText(
        `Drawer total ${serverTotal}, discount 12.5%, stage Sent to client`
      )
      // AND: no stored value leaks into the drawer's text
      await expect(drawer).not.toContainText(ISSUED_ON)
      await expect(drawer).not.toContainText(PAID_AT_ISO)

      // AND: the action's confirm, filled in the browser too, reads the same way
      await drawer.getByRole('button', { name: 'Void' }).click()
      await expect(
        page.getByRole('alertdialog', {
          name: `Void the invoice of ${serverIssued} for ${serverTotal}?`,
        })
      ).toBeVisible()
      await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click()

      // WHEN: the member opens the drawer's object-form confirm, which types the
      // stored date to unlock its button
      await drawer.getByRole('button', { name: 'Archive', exact: true }).click()
      const gate = page.getByRole('alertdialog', { name: `Archive ${serverIssued}?` })

      // THEN: its title and message print formatted, `.raw` prints the stored value
      await expect(gate).toBeVisible()
      await expect(gate).toContainText(`Archive total ${serverTotal} raw ${ISSUED_ON}`)
      // AND: typing the stored value, not the formatted one, enables the button
      await expect(gate.getByRole('button', { name: 'Archive now' })).toBeDisabled()
      await gate.getByRole('textbox').fill(ISSUED_ON)
      await expect(gate.getByRole('button', { name: 'Archive now' })).toBeEnabled()
    }
  )

  test(
    'APP-PAGES-RECORD-FORMAT-011: a kanban card filled in the browser prints a date, an amount and an option label as the record page does',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: invoices grouped by stage on a board
      await startServerWithSchema(accountsApp('en-US'))
      await executeQuery([...SEED_INVOICES, ...SEED_MORE_TYPES])
      await createAuthenticatedMember({ email: 'nadia@accounts.example' })

      // WHEN: the member opens the board
      await page.goto('/board')
      const card = page.locator('[data-card]').filter({ hasText: 'INV-2025-031' })
      await expect(card).toHaveCount(1)

      // THEN: the card prints the date, the amount and the stage's label
      await expect(card).toContainText(`INV-2025-031 · ${EN.issued} · ${EN.total} · Sent to client`)

      // AND: the draft's card reads its own values the same way
      await expect(page.locator('[data-card]').filter({ hasText: 'INV-2025-032' })).toContainText(
        'INV-2025-032 · Apr 2, 2025 · €89.90 · Draft'
      )
    }
  )

  test(
    'APP-PAGES-RECORD-FORMAT-013: an ISO instant in a system record prints as a date and time in the page language in prose and a description list, while a link address keeps the instant',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an English page bound to the admin link read, whose link went
      // live at 09:00 UTC on 1 March 2026 — a record with no field types
      await startServerWithSchema(systemLinkApp('en-US'), { adminBootstrap: LINK_ADMIN })

      // WHEN: the admin opens the link's page
      await openLinkPage(page, signIn)

      // THEN: the sentence and the description list print the instant as a
      // date and a time, as a datetime column prints it, never as ISO text
      expect(await textOf(page, 'live-from')).toMatch(/^Live from Mar 1, 2026\D{1,6}09:00\sAM$/u)
      await expect(factOf(page, 'Live from')).toHaveText(/^Mar 1, 2026\D{1,6}09:00\sAM$/u)
      await expect(page.locator('main')).not.toContainText('2026-03-01T09:00')

      // AND (control): the link's address keeps the instant, so it still
      // filters by the exact moment
      await expect(page.locator('#clicks-since')).toHaveAttribute(
        'href',
        new RegExp(`^/clicks\\?since=${VALID_FROM_ISO.slice(0, 16)}`)
      )

      // WHEN: the same page is served in French
      await startServerWithSchema(systemLinkApp('fr-FR'), {
        adminBootstrap: LINK_ADMIN,
        freshDatabase: true,
      })
      await openLinkPage(page, signIn)

      // THEN: the instant reads as a French date and time
      expect(await textOf(page, 'live-from')).toMatch(/^Live from 1 mars 2026\D{1,6}09:00$/u)
      await expect(factOf(page, 'Live from')).toHaveText(/^1 mars 2026\D{1,6}09:00$/u)
    }
  )

  test(
    'APP-PAGES-RECORD-FORMAT-014: a list in a system record prints joined as the page language joins a list, in prose and a description list, never run together with bare commas',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an English page bound to the admin link read, the link filed
      // under three tags
      await startServerWithSchema(systemLinkApp('en-US'), { adminBootstrap: LINK_ADMIN })

      // WHEN: the admin opens the link's page
      await openLinkPage(page, signIn)

      // THEN: the tags read as an English list, in prose and in the facts
      expect(await textOf(page, 'filed')).toBe('Filed under spring, promo, q3-launch')
      await expect(factOf(page, 'Tags')).toHaveText('spring, promo, q3-launch')
      await expect(page.locator('main')).not.toContainText('spring,promo')

      // WHEN: the same page is served in French
      await startServerWithSchema(systemLinkApp('fr-FR'), {
        adminBootstrap: LINK_ADMIN,
        freshDatabase: true,
      })
      await openLinkPage(page, signIn)

      // THEN: the tags read as a French list
      expect(await textOf(page, 'filed')).toBe('Filed under spring, promo et q3-launch')
      await expect(factOf(page, 'Tags')).toHaveText('spring, promo et q3-launch')
    }
  )

  test(
    'APP-PAGES-RECORD-FORMAT-015: each row of a list bound to a table prints a relationship field as the linked record’s display field and a user field as the person’s name, in page text and in a description list, as the record page prints them',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a pipeline whose deals link a company and name an owner, listed
      // on /deals — each row a sentence and a description list — and readable
      // on its own page, which is the reference
      await startServerWithSchema({
        name: 'pipeline',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
        tables: pipelineTables,
        pages: pipelinePages,
      })
      const ada = await createAuthenticatedMember({
        email: 'ada@pipeline.example',
        name: 'Ada Lovelace',
      })
      await executeQuery([
        "INSERT INTO companies (id, name) VALUES (1, 'Acme Robotics'), (2, 'Northwind Foods')",
        `INSERT INTO deals (id, title, company, owner) VALUES
           (1, 'Grant A', 1, '${ada.user.id}'),
           (2, 'Pilot B', 2, '${ada.user.id}')`,
      ])

      // WHEN: the record page of "Grant A" is read first, as the reference
      await page.goto('/deals/1')

      // THEN (control): the record page's description list prints the labels — the reference the
      // list row and the sentences must match
      await expect(page.getByTestId('page-facts')).toContainText('Acme Robotics')
      await expect(page.getByTestId('page-facts')).toContainText('Ada Lovelace')

      // AND: the record page's sentence prints them too, as a kanban card's does
      await expect(page.locator('#page-line')).toHaveText(
        'With Acme Robotics, owned by Ada Lovelace'
      )

      // WHEN: the pipeline list is opened
      await page.goto('/deals')
      const row = (title: string) =>
        page.locator('#pipeline li', { has: page.getByRole('heading', { name: title }) })

      // THEN: each row's sentence prints its own company's name and the owner's
      // name, as the record page does
      await expect(row('Grant A').getByTestId('row-line')).toHaveText(
        'With Acme Robotics, owned by Ada Lovelace'
      )
      await expect(row('Pilot B').getByTestId('row-line')).toHaveText(
        'With Northwind Foods, owned by Ada Lovelace'
      )

      // AND: each row's description list prints the same labels
      const facts = row('Pilot B').getByTestId('row-facts')
      await expect(facts).toContainText('Northwind Foods')
      await expect(facts).toContainText('Ada Lovelace')

      // AND: an address built from the same field keeps the stored id
      await expect(row('Pilot B').getByTestId('row-company-link')).toHaveAttribute(
        'href',
        '/companies/2'
      )

      // AND: no row prints a stored id — the account id or a bare company id
      await expect(page.locator('#pipeline')).not.toContainText(ada.user.id)
      await expect(facts.locator('dd').first()).not.toHaveText('2')
    }
  )

  // A test that boots both engines needs a spawned server: an in-process one
  // fixes the dialect at module import, once per worker.
  test.describe('on both engines', () => {
    test.use({ serverMode: 'spawn' })

    test(
      'APP-PAGES-RECORD-FORMAT-012: a record-field in a list row prints a multi-select and a date exactly as the same record-field prints them on the record page, on SQLite and PostgreSQL alike',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema, executeQuery }) => {
        for (const dialect of ['sqlite', 'postgres'] as const) {
          // GIVEN: a red-and-blue notebook restocked on 3 November 2026, on this
          // engine, listed on the home page and readable on its own page
          await startServerWithSchema(catalogueApp, { databaseEngine: dialect })
          await executeQuery(catalogueRow(dialect))

          // WHEN: the record page is read first, as the reference
          await page.goto('/items/100')
          const pageTags = ((await page.locator('#page-tags').textContent()) ?? '').trim()
          const pageRestock = ((await page.locator('#page-restock').textContent()) ?? '').trim()
          expect(pageTags, dialect).toBe('Rouge and Bleu')
          expect(pageRestock, dialect).not.toBe('2026-11-03')

          // AND: the catalogue list is opened
          await page.goto('/')
          const row = page.locator('#catalogue li', { hasText: 'Linen notebook' })
          await expect(row, dialect).toHaveCount(1)

          // THEN: the row prints the option labels, as the record page does
          await expect(row.getByTestId('row-tags'), dialect).toHaveText(pageTags)

          // AND: the row prints the date formatted, as the record page does
          await expect(row.getByTestId('row-restock'), dialect).toHaveText(pageRestock)

          // AND: the stored values never reach the reader
          await expect(row, dialect).not.toContainText('red')
          await expect(row, dialect).not.toContainText('2026-11-03')
        }
      }
    )
  })

  test(
    'APP-PAGES-RECORD-FORMAT-REGRESSION: an accountant reads an invoice page in her language and voids it on its date',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      browser,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      signIn,
    }) => {
      // The pipeline of step 015 rides beside the invoices on this first boot.
      const accounts = accountsApp('en-US')
      await startServerWithSchema({
        ...accounts,
        tables: [...accounts.tables, ...pipelineTables],
        pages: [...accounts.pages, ...pipelinePages],
      })
      await executeQuery([...SEED_INVOICES, ...SEED_MORE_TYPES])
      await openInvoice(page, createAuthenticatedMember)

      await test.step('APP-PAGES-RECORD-FORMAT-001: date, date-time and amount formatted as the record-field prints them', async () => {
        expect(await textOf(page, 'issued')).toBe(`Issued ${EN.issued}`)
        expect(await textOf(page, 'paid')).toBe(`Paid ${await textOf(page, 'rf-paid')}`)
        expect(await textOf(page, 'total')).toBe(`Total due: ${EN.total}`)
        expect(await textOf(page, 'seats')).toBe('Seats: 1250')
      })

      await test.step('APP-PAGES-RECORD-FORMAT-002: .raw prints the stored value', async () => {
        expect(await textOf(page, 'raw')).toMatch(STORED_LINE)
      })

      await test.step('APP-PAGES-RECORD-FORMAT-004: addresses and the void phrase keep the stored value', async () => {
        await expect(page.locator('#same-day')).toHaveAttribute(
          'href',
          `/invoices?issued=${ISSUED_ON}`
        )
        await expect(page.locator('#receipt-link')).toHaveText(EN.paid)
        await page.locator('#void-invoice').click()
        const gate = page.getByRole('alertdialog', { name: 'Void invoice INV-2025-031?' })
        await gate.getByRole('textbox', { name: VOID_PHRASE_LABEL }).fill(ISSUED_ON)
        const sent = page.waitForRequest(
          (req) =>
            req.method() === 'POST' && req.url().includes('/api/tables/invoice_events/records')
        )
        await gate.getByRole('button', { name: 'Void' }).click()
        await sent
      })

      await test.step('APP-PAGES-RECORD-FORMAT-006: the title, the trail, the facts and the void message are formatted', async () => {
        await page.goto('/invoices/INV-2025-031')
        await expect(page).toHaveTitle(`Invoice INV-2025-031 of ${EN.issued}`)
        await expect(
          page.getByRole('navigation', { name: 'Breadcrumb' }).getByText(`Issued ${EN.issued}`)
        ).toBeVisible()
        await expect(page.locator('#facts')).toContainText(EN.total)
      })

      await test.step('APP-PAGES-RECORD-FORMAT-005: the ledger rows are formatted', async () => {
        await page.goto('/invoices')
        await expect(page.locator('#ledger')).toContainText(
          `INV-2025-031 issued ${EN.issued} for ${EN.total}`
        )
      })

      await test.step('APP-PAGES-RECORD-FORMAT-008: a percentage, a checkbox, options and durations print as the grid shows them', async () => {
        await page.goto('/invoices/INV-2025-031')
        expect(await textOf(page, 'discount')).toBe('Discount 12.5%')
        expect(await textOf(page, 'settled')).toBe('Settled: Yes')
        expect(await textOf(page, 'stage')).toBe('Stage: Sent to client')
        expect(await textOf(page, 'tags')).toBe('Flagged Urgent, Needs review, and Legal hold')
        expect(await textOf(page, 'effort')).toBe('Logged 1:30, call 0:42:05')
        expect(await textOf(page, 'raw-more')).toMatch(/^Raw: 12\.50* \/ true \/ sent$/)
      })

      await test.step('APP-PAGES-RECORD-FORMAT-010: the drawer and its confirm print what the record page printed', async () => {
        await page.goto(`/desk?record=${await invoiceIdOf(executeQuery)}`)
        const drawer = page.getByRole('dialog')
        await expect(drawer).toContainText(`Drawer issued ${EN.issued}`)
        await expect(drawer).toContainText(
          `Drawer total ${EN.total}, discount 12.5%, stage Sent to client`
        )
        await drawer.getByRole('button', { name: 'Void' }).click()
        await expect(
          page.getByRole('alertdialog', {
            name: `Void the invoice of ${EN.issued} for ${EN.total}?`,
          })
        ).toBeVisible()
        await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click()
        await drawer.getByRole('button', { name: 'Archive', exact: true }).click()
        const gate = page.getByRole('alertdialog', { name: `Archive ${EN.issued}?` })
        await expect(gate).toContainText(`Archive total ${EN.total} raw ${ISSUED_ON}`)
        await gate.getByRole('textbox').fill(ISSUED_ON)
        await expect(gate.getByRole('button', { name: 'Archive now' })).toBeEnabled()
      })

      await test.step('APP-PAGES-RECORD-FORMAT-011: the board card prints the date, the amount and the stage label', async () => {
        await page.goto('/board')
        await expect(page.locator('[data-card]').filter({ hasText: 'INV-2025-031' })).toContainText(
          `INV-2025-031 · ${EN.issued} · ${EN.total} · Sent to client`
        )
      })

      await test.step('APP-PAGES-RECORD-FORMAT-015: a list row prints a linked record and a person by their labels, as the record page does', async () => {
        const ada = await createAuthenticatedMember({
          email: 'ada@pipeline.example',
          name: 'Ada Lovelace',
        })
        await executeQuery([
          "INSERT INTO companies (id, name) VALUES (1, 'Acme Robotics'), (2, 'Northwind Foods')",
          `INSERT INTO deals (id, title, company, owner) VALUES
             (1, 'Grant A', 1, '${ada.user.id}'),
             (2, 'Pilot B', 2, '${ada.user.id}')`,
        ])
        await page.goto('/deals/1')
        await expect(page.getByTestId('page-facts')).toContainText('Acme Robotics')
        await expect(page.locator('#page-line')).toHaveText(
          'With Acme Robotics, owned by Ada Lovelace'
        )
        await page.goto('/deals')
        const row = (title: string) =>
          page.locator('#pipeline li', { has: page.getByRole('heading', { name: title }) })
        await expect(row('Pilot B').getByTestId('row-line')).toHaveText(
          'With Northwind Foods, owned by Ada Lovelace'
        )
        const facts = row('Pilot B').getByTestId('row-facts')
        await expect(facts).toContainText('Northwind Foods')
        await expect(facts).toContainText('Ada Lovelace')
        await expect(row('Pilot B').getByTestId('row-company-link')).toHaveAttribute(
          'href',
          '/companies/2'
        )
        await expect(page.locator('#pipeline')).not.toContainText(ada.user.id)
      })

      await test.step('APP-PAGES-RECORD-FORMAT-003: the French page in Paris time agrees with its record-field', async () => {
        await startServerWithSchema(accountsApp('fr-FR'), {
          env: { SOVRIUM_TIMEZONE: 'Europe/Paris' },
          freshDatabase: true,
        })
        await executeQuery([...SEED_INVOICES, ...SEED_MORE_TYPES])
        await openInvoice(page, createAuthenticatedMember)
        expect(await textOf(page, 'issued')).toBe(`Issued ${FR.issued}`)
        expect(await textOf(page, 'rf-paid')).toMatch(FR.paid)
        expect(await textOf(page, 'paid')).toBe(`Paid ${await textOf(page, 'rf-paid')}`)
      })

      await test.step('APP-PAGES-RECORD-FORMAT-007: a field’s own time zone wins over the operator’s, and a local one reads in the reader’s zone', async () => {
        await executeQuery(SEED_DUE_AND_REMIND)
        await page.reload()
        expect(await textOf(page, 'due')).toBe(`Due ${await textOf(page, 'rf-due')}`)
        expect(await textOf(page, 'rf-due')).toMatch(/^20 mars 2025.*10:05$/)
        expect(await textInReaderZone(page, browser, 'Asia/Tokyo', 'rf-remind')).toMatch(
          /^20 mars 2025.*23:05$/
        )
      })

      await test.step('APP-PAGES-RECORD-FORMAT-016: a sentence writing a local moment reads the reader’s hour, as its record-field does', async () => {
        const field = await textInReaderZone(page, browser, 'Asia/Tokyo', 'rf-remind')
        expect(await textInReaderZone(page, browser, 'Asia/Tokyo', 'remind')).toBe(
          `Remind ${field}`
        )
      })

      await test.step('APP-PAGES-RECORD-FORMAT-009: the French page prints the percentage, the checkbox and the list in French', async () => {
        expect((await textOf(page, 'discount')).replace('Discount ', '')).toMatch(/^12,5\s%$/)
        expect(await textOf(page, 'settled')).toBe('Settled: Oui')
        expect(await textOf(page, 'tags')).toBe('Flagged Urgent, Needs review et Legal hold')
      })

      await test.step('APP-PAGES-RECORD-FORMAT-013 + APP-PAGES-RECORD-FORMAT-014: a system record prints its instant as a date and time and its list joined, while a link keeps the instant', async () => {
        // The operator zone is UTC again: the step before this one ran in Paris time.
        await startServerWithSchema(systemLinkApp('en-US'), {
          adminBootstrap: LINK_ADMIN,
          freshDatabase: true,
          env: { SOVRIUM_TIMEZONE: 'UTC' },
        })
        await openLinkPage(page, signIn)
        expect(await textOf(page, 'live-from')).toMatch(/^Live from Mar 1, 2026\D{1,6}09:00\sAM$/u)
        await expect(factOf(page, 'Live from')).toHaveText(/^Mar 1, 2026\D{1,6}09:00\sAM$/u)
        await expect(page.locator('#clicks-since')).toHaveAttribute(
          'href',
          new RegExp(`^/clicks\\?since=${VALID_FROM_ISO.slice(0, 16)}`)
        )
        expect(await textOf(page, 'filed')).toBe('Filed under spring, promo, q3-launch')
        await expect(factOf(page, 'Tags')).toHaveText('spring, promo, q3-launch')
      })
    }
  )
})

test.describe('record value formatting on both engines', () => {
  test.use({ serverMode: 'spawn' })

  // REGRESSION-SPLIT: dialect — the file's regression runs in-process on one engine; this one boots SQLite then PostgreSQL, which needs a spawned server
  test(
    'APP-PAGES-RECORD-FORMAT-REGRESSION-3: a shopper reads the same colours and restock date in the catalogue list as on the item page',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      await test.step('APP-PAGES-RECORD-FORMAT-012: a list row record-field prints as the record page does', async () => {
        for (const dialect of ['sqlite', 'postgres'] as const) {
          await startServerWithSchema(catalogueApp, { databaseEngine: dialect })
          await executeQuery(catalogueRow(dialect))
          await page.goto('/items/100')
          const pageRestock = ((await page.locator('#page-restock').textContent()) ?? '').trim()
          await page.goto('/')
          const row = page.locator('#catalogue li', { hasText: 'Linen notebook' })
          await expect(row.getByTestId('row-tags'), dialect).toHaveText('Rouge and Bleu')
          await expect(row.getByTestId('row-restock'), dialect).toHaveText(pageRestock)
        }
      })
    }
  )
})
