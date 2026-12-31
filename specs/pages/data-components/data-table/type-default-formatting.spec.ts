/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { expectTokenBound } from '@/specs/fixtures/token-contract'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for how a grid column reads when it names no `format`: by its
 * field TYPE, from the one type-to-format table the page text uses too.
 *
 * Source: src/domain/models/app/tables/field-type-presentation-service.ts
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-table.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-TABLE-TYPE-DEFAULTS
 *
 * An unformatted column does not print the stored value as is: an amount reads in its currency, a
 * percentage with its sign, a `created-at` as a date, an email as a link, and a number sits on the
 * right edge in tabular digits. The grid reads a value the way the page text does (shadcn/ui's Data
 * Table does the same in its cells: amounts formatted and right-aligned).
 *
 * Values are read as the text a reader sees; alignment and figures as the
 * computed style of the cell, because both are the reader-facing outcome and a
 * class name would pass against a stylesheet that never applies. A chip's
 * ground is read as the colour role it binds (`specs/fixtures/token-contract.ts`).
 */

const invoicesApp = {
  name: 'data-table-type-defaults-app',
  tables: [
    {
      name: 'invoices',
      fields: [
        { name: 'client', type: 'single-line-text' as const },
        { name: 'contact', type: 'email' as const },
        { name: 'phone', type: 'phone-number' as const },
        { name: 'amount', type: 'currency' as const, currency: 'USD', precision: 2 },
        { name: 'discount', type: 'percentage' as const, precision: 1 },
        { name: 'units', type: 'integer' as const },
        { name: 'fiscal_year', type: 'integer' as const },
        {
          name: 'stage',
          type: 'single-select' as const,
          options: [{ value: 'Draft' }, { value: 'Sent' }],
        },
        {
          name: 'channel',
          type: 'single-select' as const,
          options: [{ value: 'Email' }, { value: 'Post' }],
        },
        { name: 'issued_at', type: 'created-at' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  pages: [
    {
      name: 'invoices',
      path: '/invoices',
      meta: { lang: 'en-US', title: 'Invoices', description: 'Invoices ledger' },
      components: [
        {
          type: 'table' as const,
          dataSource: { table: 'invoices' },
          columns: [
            { field: 'client', label: 'Client' },
            { field: 'contact', label: 'Contact' },
            { field: 'phone', label: 'Phone' },
            { field: 'amount', label: 'Amount' },
            { field: 'discount', label: 'Discount' },
            { field: 'units', label: 'Units' },
            { field: 'fiscal_year', label: 'Fiscal year' },
            { field: 'stage', label: 'Stage' },
            { field: 'channel', label: 'Channel', badgeForm: 'outline' as const },
            { field: 'issued_at', label: 'Issued' },
          ],
        },
      ],
    },
  ],
}

const SEED = [
  `INSERT INTO invoices (client, contact, phone, amount, discount, units, fiscal_year, stage, channel)
   VALUES ('Atelier Morel', 'billing@ateliermorel.example', '+33 1 99 00 53 00', 1250.5, 12.5, 1200, 2026, 'Draft', 'Email')`,
  `INSERT INTO invoices (client, contact, phone, amount, discount, units, fiscal_year, stage, channel)
   VALUES ('Brasserie Lune', 'compta@brasserielune.example', '+33 4 65 71 11 22', 89, 0, 7, 2025, 'Sent', 'Post')`,
]

const cell = (page: Page, rowText: string, field: string): Locator =>
  page.getByRole('row').filter({ hasText: rowText }).locator(`td[data-field="${field}"]`)

const header = (page: Page, label: string): Locator =>
  page.getByRole('columnheader').filter({ hasText: label })

/** The computed `text-align` of an element. */
const textAlign = (locator: Locator): Promise<string> =>
  locator.evaluate((element) => window.getComputedStyle(element).textAlign)

/** The computed `font-variant-numeric` of an element. */
const numericVariant = (locator: Locator): Promise<string> =>
  locator.evaluate((element) => window.getComputedStyle(element).fontVariantNumeric)

/**
 * Whether a header's label sits nearer the column's right edge than its left
 * one. The label is measured as its own text node's box, found by its text, so
 * the sort glyph or a resize handle inside the header cell cannot stand in for
 * it.
 */
const labelHugsRight = (page: Page, label: string): Promise<boolean> =>
  header(page, label).evaluate((cellElement, text) => {
    const walker = document.createTreeWalker(cellElement, NodeFilter.SHOW_TEXT)
    let node = walker.nextNode()
    while (node && node.textContent?.trim() !== text) node = walker.nextNode()
    if (!node) throw new Error(`header renders no text node reading "${text}"`)
    const range = document.createRange()
    range.selectNodeContents(node)
    const labelBox = range.getBoundingClientRect()
    const cellBox = cellElement.getBoundingClientRect()
    return cellBox.right - labelBox.right < labelBox.left - cellBox.left
  }, label)

const SECONDARY_SURFACE = ['--color-secondary', '--secondary'] as const

const gridReady = async (page: Page): Promise<void> => {
  await page.goto('/invoices')
  await expect(cell(page, 'Atelier Morel', 'amount')).toBeVisible()
}

/**
 * An invoices grid whose columns NAME their format (APP-PAGES-DATATABLE-TYPEDEFAULT-005):
 * the issue instant as `datetime`, the due day as `short-date`, the amount as
 * `currency` — the control, whose fixed face stays.
 */
const invoiceDatesApp = {
  name: 'data-table-date-face-app',
  tables: [
    {
      name: 'invoices',
      fields: [
        { name: 'client', type: 'single-line-text' as const },
        { name: 'amount', type: 'currency' as const, currency: 'EUR', precision: 2 },
        { name: 'issued', type: 'datetime' as const },
        { name: 'due_on', type: 'date' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  pages: [
    {
      name: 'invoice-dates',
      path: '/invoice-dates',
      meta: { lang: 'en-GB', title: 'Invoices', description: 'Invoices and their dates' },
      components: [
        {
          type: 'table' as const,
          dataSource: { table: 'invoices' },
          columns: [
            { field: 'client', label: 'Client' },
            { field: 'issued', label: 'Issued', format: 'datetime' as const },
            { field: 'due_on', label: 'Due', format: 'short-date' as const },
            { field: 'amount', label: 'Amount', format: 'currency' as const },
          ],
        },
      ],
    },
  ],
}

const DATED_SEED = [
  `INSERT INTO invoices (client, amount, issued, due_on) VALUES
     ('Atelier Morel', 1250.5, '2026-10-14T09:30:00Z', '2026-11-13'),
     ('Brasserie Lune', 89, '2026-10-02T16:05:00Z', '2026-11-01')`,
]

/**
 * The faces and numeric variants of the elements that paint a cell's text —
 * every element under the cell, the cell included, holding a non-empty text
 * node of its own. Read there, not on the `<td>`, because a class on an inner
 * span sets the face the reader sees while the cell keeps the inherited one.
 */
const paintedText = (
  locator: Locator
): Promise<readonly { readonly family: string; readonly numeric: string }[]> =>
  locator.evaluate((cellElement) =>
    [cellElement, ...Array.from(cellElement.querySelectorAll('*'))]
      .filter((element) =>
        Array.from(element.childNodes).some(
          (node) => node.nodeType === Node.TEXT_NODE && (node.textContent ?? '').trim() !== ''
        )
      )
      .map((element) => {
        const style = window.getComputedStyle(element)
        return { family: style.fontFamily, numeric: style.fontVariantNumeric }
      })
  )

/**
 * Whether anything inside a cell draws the value as a chip or a pill: an
 * element with a visible border or a painted ground. The cell itself is not
 * counted. Read as the reader sees it, because a chip's markup carries no
 * marker every renderer shares (a count badge and a linked-record pill are
 * two different spans).
 */
const drawsAChip = (locator: Locator): Promise<boolean> =>
  locator.evaluate((cellElement) =>
    Array.from(cellElement.querySelectorAll('*')).some((element) => {
      const style = window.getComputedStyle(element)
      const bordered = ['Top', 'Right', 'Bottom', 'Left'].some(
        (side) => parseFloat(style.getPropertyValue(`border-${side.toLowerCase()}-width`)) > 0
      )
      const ground = style.backgroundColor
      return bordered || (ground !== 'rgba(0, 0, 0, 0)' && ground !== 'transparent')
    })
  )

/**
 * A workshops desk whose computed columns name no format
 * (APP-PAGES-DATATABLE-TYPEDEFAULT-007): how many people signed up (a `count`),
 * what they paid in all (a SUM rollup over a `currency` field in euros, which
 * the rollup inherits), and how many seats they booked (a SUM rollup over an
 * `integer`). The page reads in French, so money reads `20,50 €`.
 */
const workshopsApp = {
  name: 'data-table-computed-defaults-app',
  tables: [
    {
      id: 1,
      name: 'workshops',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'capacity', type: 'integer' as const },
        {
          id: 3,
          name: 'registrations',
          type: 'relationship' as const,
          relatedTable: 'registrations',
          relationType: 'one-to-many' as const,
          foreignKey: 'workshop',
        },
        {
          id: 4,
          name: 'signed_up',
          type: 'count' as const,
          relationshipField: 'registrations',
        },
        {
          id: 5,
          name: 'revenue',
          type: 'rollup' as const,
          relationshipField: 'registrations',
          relatedField: 'amount_paid',
          aggregation: 'SUM',
        },
        {
          id: 6,
          name: 'seats_booked',
          type: 'rollup' as const,
          relationshipField: 'registrations',
          relatedField: 'seats',
          aggregation: 'SUM',
        },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
    {
      id: 2,
      name: 'registrations',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'workshop',
          type: 'relationship' as const,
          relatedTable: 'workshops',
          relationType: 'many-to-one' as const,
          displayField: 'title',
        },
        { id: 3, name: 'amount_paid', type: 'currency' as const, currency: 'EUR' },
        { id: 4, name: 'seats', type: 'integer' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  pages: [
    {
      name: 'workshops',
      path: '/workshops',
      meta: { lang: 'fr-FR', title: 'Ateliers', description: 'Ateliers et inscriptions' },
      components: [
        {
          type: 'table' as const,
          dataSource: { table: 'workshops' },
          columns: [
            { field: 'title', label: 'Atelier' },
            { field: 'capacity', label: 'Places' },
            { field: 'signed_up', label: 'Inscrit·es' },
            { field: 'revenue', label: 'Prix libre' },
            { field: 'seats_booked', label: 'Places réservées' },
          ],
        },
      ],
    },
  ],
}

const WORKSHOPS_SEED = [
  "INSERT INTO workshops (id, title, capacity) VALUES (100, 'Consentement 101', 12)",
  "INSERT INTO workshops (id, title, capacity) VALUES (101, 'Dire non', 20)",
  "INSERT INTO registrations (name, workshop, amount_paid, seats) VALUES ('Ada', 100, 15, 2)",
  "INSERT INTO registrations (name, workshop, amount_paid, seats) VALUES ('Grace', 100, 5.5, 1)",
]

/**
 * The workshops desk again (APP-PAGES-DATATABLE-TYPEDEFAULT-008), its rollups now reading a FORMULA
 * or the row `id` in the registrations table: the seat points each registration earns (`seats *
 * 10`, an integer formula), the name it was filed under (a text formula), and the latest
 * registration's id. The two numeric ones are figures, the third is text.
 */
const formulaRollupsApp = {
  name: 'data-table-formula-rollups-app',
  tables: [
    {
      id: 1,
      name: 'workshops',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'registrations',
          type: 'relationship' as const,
          relatedTable: 'registrations',
          relationType: 'one-to-many' as const,
          foreignKey: 'workshop',
        },
        {
          id: 3,
          name: 'seat_points',
          type: 'rollup' as const,
          relationshipField: 'registrations',
          relatedField: 'points',
          aggregation: 'SUM',
        },
        {
          id: 5,
          name: 'filed_under',
          type: 'rollup' as const,
          relationshipField: 'registrations',
          relatedField: 'filing_name',
          aggregation: 'MAX',
        },
        {
          id: 6,
          name: 'latest_registration',
          type: 'rollup' as const,
          relationshipField: 'registrations',
          relatedField: 'id',
          aggregation: 'MAX',
        },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
    {
      id: 2,
      name: 'registrations',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'workshop',
          type: 'relationship' as const,
          relatedTable: 'workshops',
          relationType: 'many-to-one' as const,
          displayField: 'title',
        },
        { id: 3, name: 'amount_paid', type: 'currency' as const, currency: 'EUR' },
        { id: 4, name: 'seats', type: 'integer' as const },
        {
          id: 5,
          name: 'points',
          type: 'formula' as const,
          formula: 'seats * 10',
          resultType: 'integer',
        },
        {
          id: 7,
          name: 'filing_name',
          type: 'formula' as const,
          formula: 'UPPER(name)',
          resultType: 'text',
        },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  pages: [
    {
      name: 'workshop-totals',
      path: '/workshop-totals',
      meta: { lang: 'fr-FR', title: 'Totaux', description: 'Totaux par atelier' },
      components: [
        {
          type: 'table' as const,
          dataSource: { table: 'workshops' },
          columns: [
            { field: 'title', label: 'Atelier' },
            { field: 'seat_points', label: 'Points' },
            { field: 'filed_under', label: 'Classé sous' },
            { field: 'latest_registration', label: 'Dernière inscription' },
          ],
        },
      ],
    },
  ],
}

const FORMULA_ROLLUPS_SEED = [
  "INSERT INTO workshops (id, title) VALUES (100, 'Consentement 101')",
  "INSERT INTO registrations (id, name, workshop, amount_paid, seats) VALUES (7, 'Ada', 100, 15, 2)",
  "INSERT INTO registrations (id, name, workshop, amount_paid, seats) VALUES (12, 'Grace', 100, 5.5, 1)",
]

/**
 * A datetime field's own display options (APP-PAGES-DATATABLE-TYPEDEFAULT-009
 * to -011): one booking printed by four surfaces that name no format — a list
 * item's template title, a `text` writing `$record.starts_at`, a `record-field`
 * and a grid cell — plus a `record-field` naming `long-date`, whose own format
 * must win over the field's. The field keeps Paris time, so the stored noon UTC
 * reads 13:00 wherever the field's zone is honoured.
 */
type StartsAtOptions = Readonly<{
  timeFormat?: '12-hour' | '24-hour'
  dateFormat?: 'US' | 'European' | 'ISO'
  format?: string
}>

const bookingsApp = (startsAt: StartsAtOptions) =>
  ({
    name: 'data-table-datetime-options-app',
    languages: {
      default: 'en',
      supported: [{ code: 'en', label: 'English', locale: 'en-US', direction: 'ltr' }],
    },
    tables: [
      {
        id: 1,
        name: 'bookings',
        permissions: { read: 'all' },
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' },
          { id: 2, name: 'starts_at', type: 'datetime', timeZone: 'Europe/Paris', ...startsAt },
        ],
      },
    ],
    pages: [
      {
        name: 'bookings',
        path: '/bookings',
        meta: { lang: 'en-US', title: 'Bookings', description: 'Studio bookings' },
        components: [
          {
            type: 'list',
            props: { 'data-testid': 'by-template' },
            dataSource: { table: 'bookings' },
            listDisplay: { itemTemplate: { title: '$record.starts_at' } },
          },
          {
            type: 'list',
            props: { 'data-testid': 'by-text' },
            dataSource: { table: 'bookings' },
            children: [{ type: 'text', element: 'p', content: '$record.starts_at' }],
          },
          {
            type: 'list',
            props: { 'data-testid': 'by-field' },
            dataSource: { table: 'bookings' },
            children: [{ type: 'record-field', props: { field: 'starts_at' } }],
          },
          {
            type: 'list',
            props: { 'data-testid': 'by-day' },
            dataSource: { table: 'bookings' },
            children: [
              { type: 'record-field', format: 'long-date', props: { field: 'starts_at' } },
            ],
          },
          {
            type: 'table',
            props: { 'aria-label': 'Bookings' },
            dataSource: { table: 'bookings' },
            columns: [
              { field: 'title', label: 'Title' },
              { field: 'starts_at', label: 'Starts' },
            ],
          },
        ],
      },
    ],
  }) as const

/** One booking at noon UTC on 20 November 2026 — 13:00 in Paris. */
const BOOKING_SEED =
  "INSERT INTO bookings (id, title, starts_at) VALUES (1, 'Mastering session', '2026-11-20T12:00:00Z')"

/** The booking's start as each surface that names no format prints it, trimmed. */
const bookingReadings = async (
  page: Page
): Promise<Readonly<Record<'template' | 'text' | 'field' | 'grid', string>>> => {
  await page.goto('/bookings')
  const surfaces = {
    template: page.getByTestId('by-template'),
    text: page.getByTestId('by-text'),
    field: page.getByTestId('by-field'),
    grid: cell(page, 'Mastering session', 'starts_at'),
  }
  for (const surface of Object.values(surfaces)) await expect(surface).toContainText('2026')
  const read = async (locator: Locator): Promise<string> =>
    ((await locator.textContent()) ?? '').replace(/\s+/g, ' ').trim()
  return {
    template: await read(surfaces.template),
    text: await read(surfaces.text),
    field: await read(surfaces.field),
    grid: await read(surfaces.grid),
  }
}

/**
 * A workshop's jobs beside the clients they are for (APP-PAGES-DATATABLE-TYPEDEFAULT-012):
 * each client has a tier and a set of services, choices written with a label,
 * and a job copies both through its link.
 */
const clientChoicesApp = {
  name: 'data-table-looked-up-choices-app',
  tables: [
    {
      id: 1,
      name: 'clients',
      fields: [
        { id: 1, name: 'company', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'tier',
          type: 'single-select' as const,
          options: [
            { value: 'key-account', label: 'Key account', color: '#16A34A' },
            { value: 'occasional', label: 'Occasional', color: '#64748B' },
          ],
        },
        {
          id: 3,
          name: 'services',
          type: 'multi-select' as const,
          options: [
            { value: 'gilding', label: 'Hand gilding' },
            { value: 'repair', label: 'Book repair' },
          ],
        },
      ],
      permissions: { read: 'all', create: 'all' } as const,
    },
    {
      id: 2,
      name: 'jobs',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'client',
          type: 'relationship' as const,
          relatedTable: 'clients',
          relationType: 'many-to-one' as const,
          displayField: 'company',
        },
        {
          id: 3,
          name: 'client_tier',
          type: 'lookup' as const,
          relationshipField: 'client',
          relatedField: 'tier',
        },
        {
          id: 4,
          name: 'client_services',
          type: 'lookup' as const,
          relationshipField: 'client',
          relatedField: 'services',
        },
      ],
      permissions: { read: 'all', create: 'all' } as const,
    },
  ],
  pages: [
    {
      name: 'clients',
      path: '/clients',
      meta: { lang: 'en-US', title: 'Clients', description: 'The workshop clients' },
      components: [
        {
          type: 'table' as const,
          dataSource: { table: 'clients' },
          columns: [{ field: 'company' }, { field: 'tier' }, { field: 'services' }],
        },
      ],
    },
    {
      name: 'jobs',
      path: '/jobs',
      meta: { lang: 'en-US', title: 'Jobs', description: 'The workshop jobs' },
      components: [
        {
          type: 'table' as const,
          dataSource: { table: 'jobs' },
          columns: [{ field: 'title' }, { field: 'client_tier' }, { field: 'client_services' }],
        },
      ],
    },
  ],
}

/** The colour painted behind one choice of a cell. */
const chipGround = (tier: Locator, label: string): Promise<string> =>
  tier
    .getByText(label, { exact: true })
    .evaluate((element) => window.getComputedStyle(element).backgroundColor)

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-TYPE-DEFAULTS: type-default formatting', () => {
  test(
    'APP-PAGES-DATATABLE-TYPEDEFAULT-001: a column that names no format reads by its field type — money in its currency, a percentage at its precision, a timestamp as a date, an email and a phone number as links',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an invoices grid whose columns name no `format`
      await startServerWithSchema(invoicesApp)
      await executeQuery(SEED)

      // WHEN: the grid renders
      await gridReady(page)

      // THEN: the amount reads in the field's currency, grouped and at two decimals
      await expect(cell(page, 'Atelier Morel', 'amount')).toHaveText('$1,250.50')

      // AND: the percentage reads with its sign at the declared precision
      await expect(cell(page, 'Atelier Morel', 'discount')).toHaveText('12.5%')

      // AND: the creation timestamp is a date a person reads, not the ISO instant
      const created = cell(page, 'Atelier Morel', 'issued_at')
      await expect(created).toContainText(String(new Date().getUTCFullYear()))
      await expect(created).not.toHaveText(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/)

      // AND: the email and the phone number can be pressed
      await expect(
        cell(page, 'Atelier Morel', 'contact').getByRole('link', {
          name: 'billing@ateliermorel.example',
        })
      ).toHaveAttribute('href', 'mailto:billing@ateliermorel.example')
      await expect(
        cell(page, 'Atelier Morel', 'phone').getByRole('link', { name: '+33 1 99 00 53 00' })
      ).toHaveAttribute('href', 'tel:+33199005300')

      // AND: a plain number prints as stored — a year is not grouped into "2,026"
      await expect(cell(page, 'Atelier Morel', 'fiscal_year')).toHaveText('2026')
      await expect(cell(page, 'Atelier Morel', 'units')).toHaveText('1200')
    }
  )

  test(
    'APP-PAGES-DATATABLE-TYPEDEFAULT-002: a quantity column aligns its header and its cells to the right while a text column keeps the left edge',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the invoices grid, with no `align` declared anywhere
      await startServerWithSchema(invoicesApp)
      await executeQuery(SEED)

      // WHEN: the grid renders
      await gridReady(page)

      // THEN: the money, percentage and integer cells sit on the right
      for (const field of ['amount', 'discount', 'units']) {
        expect(await textAlign(cell(page, 'Brasserie Lune', field)), field).toBe('right')
      }

      // AND: so does each of their headers' labels, so the label stands over the figures
      for (const label of ['Amount', 'Discount', 'Units']) {
        expect(await labelHugsRight(page, label), label).toBe(true)
      }

      // AND: a text column stays on the leading edge, header and cells
      expect(await textAlign(cell(page, 'Brasserie Lune', 'client'))).not.toBe('right')
      expect(await labelHugsRight(page, 'Client')).toBe(false)
    }
  )

  test(
    'APP-PAGES-DATATABLE-TYPEDEFAULT-003: quantities, dates and times are set in tabular figures, and text is not',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the invoices grid
      await startServerWithSchema(invoicesApp)
      await executeQuery(SEED)

      // WHEN: the grid renders
      await gridReady(page)

      // THEN: the amount, the units and the creation date use tabular figures,
      // so 1,250.50 and 89.00 line up digit under digit
      for (const field of ['amount', 'units', 'issued_at']) {
        expect(await numericVariant(cell(page, 'Atelier Morel', field)), field).toContain(
          'tabular-nums'
        )
      }

      // AND: a text column keeps the face's own figures
      expect(await numericVariant(cell(page, 'Atelier Morel', 'client'))).not.toContain(
        'tabular-nums'
      )
    }
  )

  test(
    'APP-PAGES-DATATABLE-TYPEDEFAULT-004: an option that declares no colour is drawn as a filled secondary badge, and badgeForm outline keeps it outlined',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: two option columns whose options declare no colour, one drawn
      // with `badgeForm: outline`
      await startServerWithSchema(invoicesApp)
      await executeQuery(SEED)

      // WHEN: the grid renders
      await gridReady(page)

      // THEN: the stage chip has a painted ground, in the secondary role
      const draft = cell(page, 'Atelier Morel', 'stage').locator('[data-component-type="badge"]')
      await expect(draft).toHaveText('Draft')
      await expect(draft).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
      await expectTokenBound(draft, 'background-color', SECONDARY_SURFACE)

      // AND: the channel chip, outlined by its column, has no ground and a visible edge
      const email = cell(page, 'Atelier Morel', 'channel').locator('[data-component-type="badge"]')
      await expect(email).toHaveText('Email')
      await expect(email).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
      await expect(email).not.toHaveCSS('border-top-width', '0px')
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — one pass over the same ledger.
  // ==========================================================================
  // A date is not code: a `format: datetime` cell is set in the text face, not in a fixed one.
  test(
    'APP-PAGES-DATATABLE-TYPEDEFAULT-005: a datetime or short-date column is set in the text face with tabular figures, while a currency column keeps its fixed face',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an invoices grid whose issue instant is formatted `datetime`,
      // whose due day is formatted `short-date`, and whose amount is `currency`
      await startServerWithSchema(invoiceDatesApp)
      await executeQuery(DATED_SEED)

      // WHEN: the grid renders
      await page.goto('/invoice-dates')
      await expect(cell(page, 'Atelier Morel', 'issued')).toBeVisible()

      // THEN: the date cells are painted in the proportional text face — no
      // "Mono" in any face their text is set in — with tabular figures, so the
      // days still line up digit under digit
      for (const field of ['issued', 'due_on']) {
        const painted = await paintedText(cell(page, 'Atelier Morel', field))
        expect(painted.length, `${field} paints no text`).toBeGreaterThan(0)
        for (const { family, numeric } of painted) {
          expect(family, `${field} is set in a fixed face`).not.toMatch(/mono/i)
          expect(numeric, `${field} digits are not tabular`).toContain('tabular-nums')
        }
      }

      // AND (control): the currency cell keeps its fixed face
      const amount = await paintedText(cell(page, 'Atelier Morel', 'amount'))
      expect(amount.some(({ family }) => /mono/i.test(family))).toBe(true)
    }
  )

  test(
    'APP-PAGES-DATATABLE-TYPEDEFAULT-006: a column that names a format prints an absent value as the muted em-dash, never a blank cell',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the invoices grid formatting its issue instant `datetime` and
      // its due day `short-date`, and a draft invoice issued on no date yet
      await startServerWithSchema(invoiceDatesApp)
      await executeQuery([
        ...DATED_SEED,
        "INSERT INTO invoices (client, amount) VALUES ('Fromagerie Vidal', 342)",
      ])

      // WHEN: the grid renders
      await page.goto('/invoice-dates')
      await expect(cell(page, 'Fromagerie Vidal', 'amount')).toBeVisible()

      // THEN: the draft's Issued and Due cells read the em-dash, as an empty typed cell does — a
      // format shapes a value, and there is none
      for (const field of ['issued', 'due_on']) {
        const empty = cell(page, 'Fromagerie Vidal', field)
        await expect(empty, `${field} of the draft`).toHaveText('—')

        // AND: it is the muted dash element, not a character in the cell's ink
        const dash = empty.locator('span', { hasText: '—' })
        await expect(dash, `${field} dash`).toHaveCount(1)
        await expect(dash, `${field} dash`).toHaveClass(/(^|\s)text-muted-foreground(\s|$)/)
      }

      // AND (control): a dated invoice still prints its formatted date
      await expect(cell(page, 'Atelier Morel', 'issued')).not.toHaveText('—')
      await expect(cell(page, 'Atelier Morel', 'issued')).toContainText('2026')
    }
  )

  test(
    'APP-PAGES-DATATABLE-TYPEDEFAULT-007: a count column and a SUM rollup read as figures on the right, the rollup over a currency field in that currency, never as a chip or a linked-record pill',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a French workshops desk counting its sign-ups, summing what they
      // paid in euros and the seats they booked, none of the three columns
      // naming a format; the first workshop has two sign-ups, the second none
      await startServerWithSchema(workshopsApp)
      await executeQuery(WORKSHOPS_SEED)

      // WHEN: the organiser opens the desk
      await page.goto('/workshops')
      await expect(cell(page, 'Consentement 101', 'title')).toBeVisible()

      // (control): the integer column beside them is a plain figure, no chip
      expect(await drawsAChip(cell(page, 'Consentement 101', 'capacity'))).toBe(false)

      // THEN: the count reads as a plain figure, never a chip
      await expect(cell(page, 'Consentement 101', 'signed_up')).toHaveText('2')
      await expect(cell(page, 'Dire non', 'signed_up')).toHaveText('0')
      expect(await drawsAChip(cell(page, 'Consentement 101', 'signed_up'))).toBe(false)

      // AND: the money rollup reads in the euros of the field it sums, in the
      // page's French grouping, never a bare number in a linked-record pill
      await expect(cell(page, 'Consentement 101', 'revenue')).toHaveText(/^20,50\s€$/)
      await expect(cell(page, 'Dire non', 'revenue')).toHaveText(/^0,00\s€$/)
      expect(await drawsAChip(cell(page, 'Consentement 101', 'revenue'))).toBe(false)

      // AND: the seats rollup, a sum of whole numbers, reads as stored
      await expect(cell(page, 'Consentement 101', 'seats_booked')).toHaveText('3')
      expect(await drawsAChip(cell(page, 'Consentement 101', 'seats_booked'))).toBe(false)

      // AND: all three are quantities — on the right edge, header included, in
      // tabular figures, as the integer column beside them already is
      for (const [field, label] of [
        ['signed_up', 'Inscrit·es'],
        ['revenue', 'Prix libre'],
        ['seats_booked', 'Places réservées'],
      ] as const) {
        expect(await textAlign(cell(page, 'Consentement 101', field)), field).toBe('right')
        expect(await labelHugsRight(page, label), label).toBe(true)
        expect(await numericVariant(cell(page, 'Consentement 101', field)), field).toContain(
          'tabular-nums'
        )
      }

      // AND (control): the integer column reads as a plain figure
      await expect(cell(page, 'Consentement 101', 'capacity')).toHaveText('12')
      expect(await textAlign(cell(page, 'Consentement 101', 'capacity'))).toBe('right')
    }
  )

  test(
    'APP-PAGES-DATATABLE-TYPEDEFAULT-008: a SUM, AVG, MIN or MAX rollup over a formula reads by the formula result type, and over the row id as a whole number',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a French workshops desk whose rollups read formulas of the
      // registrations table (an integer, a text) and the registrations' own id; one workshop with two registrations, ids 7 and 12
      await startServerWithSchema(formulaRollupsApp)
      await executeQuery(FORMULA_ROLLUPS_SEED)

      // WHEN: the organiser opens the totals
      await page.goto('/workshop-totals')
      await expect(cell(page, 'Consentement 101', 'title')).toBeVisible()

      // THEN: the sum over the integer formula reads as stored, on the right,
      // in tabular figures, as a sum over a plain integer field does
      await expect(cell(page, 'Consentement 101', 'seat_points')).toHaveText('30')
      expect(await textAlign(cell(page, 'Consentement 101', 'seat_points'))).toBe('right')
      expect(await labelHugsRight(page, 'Points')).toBe(true)
      expect(await numericVariant(cell(page, 'Consentement 101', 'seat_points'))).toContain(
        'tabular-nums'
      )

      // AND: the latest registration id reads as the whole number it is, on the right
      await expect(cell(page, 'Consentement 101', 'latest_registration')).toHaveText('12')
      expect(await textAlign(cell(page, 'Consentement 101', 'latest_registration'))).toBe('right')
      expect(await numericVariant(cell(page, 'Consentement 101', 'latest_registration'))).toContain(
        'tabular-nums'
      )

      // AND (control): the rollup over the text formula still reads as text,
      // on the leading edge
      await expect(cell(page, 'Consentement 101', 'filed_under')).toHaveText('GRACE')
      expect(await textAlign(cell(page, 'Consentement 101', 'filed_under'))).not.toBe('right')
      for (const field of ['seat_points', 'filed_under', 'latest_registration']) {
        expect(await drawsAChip(cell(page, 'Consentement 101', field)), field).toBe(false)
      }
    }
  )

  test(
    'APP-PAGES-DATATABLE-TYPEDEFAULT-009: a datetime field declaring timeFormat 24-hour and dateFormat European reads day first on a 24-hour clock in a list template, a text, a record field and a grid cell, and a component that names its own format keeps it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an English studio whose booking start declares a 24-hour clock
      // and the European date order, in Paris time
      await startServerWithSchema(bookingsApp({ timeFormat: '24-hour', dateFormat: 'European' }))
      await executeQuery(BOOKING_SEED)

      // WHEN: a reader opens the bookings page
      const readings = await bookingReadings(page)

      // THEN: every surface that names no format prints the day first and the
      // Paris hour on a 24-hour clock — never the page language's "Nov 20" or "PM"
      for (const [surface, reading] of Object.entries(readings)) {
        expect(reading, surface).toBe('20/11/2026 13:00')
      }

      // AND: a record field naming `long-date` keeps its own format over the field's
      await expect(page.getByTestId('by-day')).toHaveText('November 20, 2026')
    }
  )

  test(
    'APP-PAGES-DATATABLE-TYPEDEFAULT-010: a datetime field declaring a format pattern prints that pattern in a list template, a text, a record field and a grid cell, over its timeFormat and dateFormat',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the booking start declares a pattern AND presets that disagree with it
      await startServerWithSchema(
        bookingsApp({ format: 'd MMMM yyyy, HH:mm', timeFormat: '12-hour', dateFormat: 'US' })
      )
      await executeQuery(BOOKING_SEED)

      // WHEN: a reader opens the bookings page
      const readings = await bookingReadings(page)

      // THEN: every surface prints the pattern, in the page language and at the
      // Paris hour — the presets lose to the pattern, so no "11/20/2026" or "PM"
      for (const [surface, reading] of Object.entries(readings)) {
        expect(reading, surface).toBe('20 November 2026, 13:00')
      }
    }
  )

  test(
    'APP-PAGES-DATATABLE-TYPEDEFAULT-011: a datetime format pattern naming a letter outside the date tokens is refused at validate, naming the field and the letter, rather than printed as written',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a booking start whose pattern spells a 12-hour clock with `hh`
      // and `A`, which no surface can print
      const refused = bookingsApp({ format: 'MM/DD/YYYY hh:mm A' })

      // WHEN: the app is started
      const refusal = await startServerWithSchema(refused).then(
        () => 'started',
        (error: unknown) => String(error)
      )

      // THEN: it is refused, and the message names the field and the first
      // letter it cannot print
      expect(refusal).not.toBe('started')
      expect(refusal).toContain('starts_at')
      expect(refusal).toContain('hh')

      // AND (control): the same pattern in the tokens a date prints with starts,
      // and its grid cell reads the booking in that pattern
      await startServerWithSchema(bookingsApp({ format: 'MM/dd/yyyy HH:mm' }))
      await executeQuery(BOOKING_SEED)
      await page.goto('/bookings')
      await expect(cell(page, 'Mastering session', 'starts_at')).toHaveText('11/20/2026 13:00')
    }
  )

  test(
    'APP-PAGES-DATATABLE-TYPEDEFAULT-012: a column copying a choice through a link reads the option’s label in its colour, as the linked record’s own column does',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a job for a key account that buys gilding and repair
      await startServerWithSchema(clientChoicesApp)
      await executeQuery(
        `INSERT INTO clients (id, company, tier, services) VALUES (1, 'Maison Vidal', 'key-account', ARRAY['gilding', 'repair'])`
      )
      await executeQuery(`INSERT INTO jobs (title, client) VALUES ('Guest book', 1)`)

      // AND (control): the client's own columns read the labels
      await page.goto('/clients')
      const ownTier = cell(page, 'Maison Vidal', 'tier')
      await expect(ownTier).toHaveText('Key account')
      await expect(cell(page, 'Maison Vidal', 'services')).toContainText('Hand gilding')
      const ownGround = await chipGround(ownTier, 'Key account')

      // WHEN: the reader opens the jobs, which copy both choices from the client
      await page.goto('/jobs')
      const copiedTier = cell(page, 'Guest book', 'client_tier')
      const copiedServices = cell(page, 'Guest book', 'client_services')

      // THEN: they read the same words, the tier in the same colour
      await expect(copiedTier).toHaveText('Key account')
      expect(await chipGround(copiedTier, 'Key account')).toBe(ownGround)
      await expect(copiedServices).toContainText('Hand gilding')
      await expect(copiedServices).toContainText('Book repair')
      await expect(copiedServices).not.toContainText('gilding,')
    }
  )

  test(
    'APP-PAGES-DATATABLE-TYPEDEFAULT-REGRESSION: an accountant reads an invoices ledger whose columns name no format — amounts in currency on the right, in tabular figures, stages as filled chips',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      await startServerWithSchema(invoicesApp)
      await executeQuery(SEED)
      await gridReady(page)

      await test.step('APP-PAGES-DATATABLE-TYPEDEFAULT-001: values read by their field type', async () => {
        await expect(cell(page, 'Atelier Morel', 'amount')).toHaveText('$1,250.50')
        await expect(cell(page, 'Atelier Morel', 'discount')).toHaveText('12.5%')
        await expect(cell(page, 'Atelier Morel', 'issued_at')).not.toHaveText(
          /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/
        )
        await expect(
          cell(page, 'Atelier Morel', 'contact').getByRole('link', {
            name: 'billing@ateliermorel.example',
          })
        ).toHaveAttribute('href', 'mailto:billing@ateliermorel.example')
        await expect(cell(page, 'Atelier Morel', 'fiscal_year')).toHaveText('2026')
      })

      await test.step('APP-PAGES-DATATABLE-TYPEDEFAULT-002: quantity columns align right, text stays left', async () => {
        expect(await textAlign(cell(page, 'Brasserie Lune', 'amount'))).toBe('right')
        expect(await labelHugsRight(page, 'Amount')).toBe(true)
        expect(await textAlign(cell(page, 'Brasserie Lune', 'client'))).not.toBe('right')
      })

      await test.step('APP-PAGES-DATATABLE-TYPEDEFAULT-003: quantities and dates use tabular figures', async () => {
        expect(await numericVariant(cell(page, 'Atelier Morel', 'amount'))).toContain(
          'tabular-nums'
        )
        expect(await numericVariant(cell(page, 'Atelier Morel', 'client'))).not.toContain(
          'tabular-nums'
        )
      })

      await test.step('APP-PAGES-DATATABLE-TYPEDEFAULT-004: an uncoloured option is a filled secondary chip unless outlined', async () => {
        const draft = cell(page, 'Atelier Morel', 'stage').locator('[data-component-type="badge"]')
        await expectTokenBound(draft, 'background-color', SECONDARY_SURFACE)
        await expect(
          cell(page, 'Atelier Morel', 'channel').locator('[data-component-type="badge"]')
        ).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
      })

      await test.step('APP-PAGES-DATATABLE-TYPEDEFAULT-005: datetime and short-date columns are set in the text face with tabular figures, currency keeps its fixed face', async () => {
        await startServerWithSchema(invoiceDatesApp, { freshDatabase: true })
        await executeQuery(DATED_SEED)
        await page.goto('/invoice-dates')
        await expect(cell(page, 'Atelier Morel', 'issued')).toBeVisible()
        for (const field of ['issued', 'due_on']) {
          const painted = await paintedText(cell(page, 'Atelier Morel', field))
          expect(painted.length, `${field} paints no text`).toBeGreaterThan(0)
          for (const { family, numeric } of painted) {
            expect(family, `${field} is set in a fixed face`).not.toMatch(/mono/i)
            expect(numeric, `${field} digits are not tabular`).toContain('tabular-nums')
          }
        }
        const amount = await paintedText(cell(page, 'Atelier Morel', 'amount'))
        expect(amount.some(({ family }) => /mono/i.test(family))).toBe(true)
      })

      await test.step('APP-PAGES-DATATABLE-TYPEDEFAULT-006: a column that names a format prints an absent value as the muted em-dash, never a blank cell', async () => {
        // GIVEN: the invoices grid formatting its issue instant `datetime` and
        // its due day `short-date`, and a draft invoice issued on no date yet
        await startServerWithSchema(invoiceDatesApp, { freshDatabase: true })
        await executeQuery([
          ...DATED_SEED,
          "INSERT INTO invoices (client, amount) VALUES ('Fromagerie Vidal', 342)",
        ])

        // WHEN: the grid renders
        await page.goto('/invoice-dates')
        await expect(cell(page, 'Fromagerie Vidal', 'amount')).toBeVisible()

        // THEN: the draft's Issued and Due cells read the em-dash, as an empty typed cell does — a
        // format shapes a value, and there is none
        for (const field of ['issued', 'due_on']) {
          const empty = cell(page, 'Fromagerie Vidal', field)
          await expect(empty, `${field} of the draft`).toHaveText('—')

          // AND: it is the muted dash element, not a character in the cell's ink
          const dash = empty.locator('span', { hasText: '—' })
          await expect(dash, `${field} dash`).toHaveCount(1)
          await expect(dash, `${field} dash`).toHaveClass(/(^|\s)text-muted-foreground(\s|$)/)
        }

        // AND (control): a dated invoice still prints its formatted date
        await expect(cell(page, 'Atelier Morel', 'issued')).not.toHaveText('—')
        await expect(cell(page, 'Atelier Morel', 'issued')).toContainText('2026')
      })

      await test.step('APP-PAGES-DATATABLE-TYPEDEFAULT-007: a count and a SUM rollup read as figures on the right, the money rollup in its source currency', async () => {
        await startServerWithSchema(workshopsApp, { freshDatabase: true })
        await executeQuery(WORKSHOPS_SEED)
        await page.goto('/workshops')
        await expect(cell(page, 'Consentement 101', 'signed_up')).toHaveText('2')
        await expect(cell(page, 'Consentement 101', 'revenue')).toHaveText(/^20,50\s€$/)
        await expect(cell(page, 'Consentement 101', 'seats_booked')).toHaveText('3')
        for (const field of ['signed_up', 'revenue', 'seats_booked']) {
          expect(await drawsAChip(cell(page, 'Consentement 101', field)), field).toBe(false)
          expect(await textAlign(cell(page, 'Consentement 101', field)), field).toBe('right')
          expect(await numericVariant(cell(page, 'Consentement 101', field)), field).toContain(
            'tabular-nums'
          )
        }
      })

      await test.step('APP-PAGES-DATATABLE-TYPEDEFAULT-008: a rollup over a numeric formula or the row id reads as a figure, over a text formula as text', async () => {
        await startServerWithSchema(formulaRollupsApp, { freshDatabase: true })
        await executeQuery(FORMULA_ROLLUPS_SEED)
        await page.goto('/workshop-totals')
        await expect(cell(page, 'Consentement 101', 'seat_points')).toHaveText('30')
        await expect(cell(page, 'Consentement 101', 'latest_registration')).toHaveText('12')
        for (const field of ['seat_points', 'latest_registration']) {
          expect(await textAlign(cell(page, 'Consentement 101', field)), field).toBe('right')
          expect(await numericVariant(cell(page, 'Consentement 101', field)), field).toContain(
            'tabular-nums'
          )
        }
        await expect(cell(page, 'Consentement 101', 'filed_under')).toHaveText('GRACE')
        expect(await textAlign(cell(page, 'Consentement 101', 'filed_under'))).not.toBe('right')
      })

      await test.step('APP-PAGES-DATATABLE-TYPEDEFAULT-009: a datetime field’s timeFormat and dateFormat reach a list template, a text, a record field and a grid cell; a component’s own format wins', async () => {
        await startServerWithSchema(
          bookingsApp({ timeFormat: '24-hour', dateFormat: 'European' }),
          {
            freshDatabase: true,
          }
        )
        await executeQuery(BOOKING_SEED)
        const readings = await bookingReadings(page)
        for (const [surface, reading] of Object.entries(readings)) {
          expect(reading, surface).toBe('20/11/2026 13:00')
        }
        await expect(page.getByTestId('by-day')).toHaveText('November 20, 2026')
      })

      await test.step('APP-PAGES-DATATABLE-TYPEDEFAULT-010: a datetime field’s format pattern wins over its presets on every surface', async () => {
        await startServerWithSchema(
          bookingsApp({ format: 'd MMMM yyyy, HH:mm', timeFormat: '12-hour', dateFormat: 'US' }),
          { freshDatabase: true }
        )
        await executeQuery(BOOKING_SEED)
        const readings = await bookingReadings(page)
        for (const [surface, reading] of Object.entries(readings)) {
          expect(reading, surface).toBe('20 November 2026, 13:00')
        }
      })

      await test.step('APP-PAGES-DATATABLE-TYPEDEFAULT-011: a pattern naming a letter outside the date tokens is refused, naming the field and the letter; a pattern in the tokens prints', async () => {
        const refusal = await startServerWithSchema(bookingsApp({ format: 'MM/DD/YYYY hh:mm A' }), {
          freshDatabase: true,
        }).then(
          () => 'started',
          (error: unknown) => String(error)
        )
        expect(refusal).not.toBe('started')
        expect(refusal).toContain('starts_at')
        expect(refusal).toContain('hh')
        await startServerWithSchema(bookingsApp({ format: 'MM/dd/yyyy HH:mm' }), {
          freshDatabase: true,
        })
        await executeQuery(BOOKING_SEED)
        await page.goto('/bookings')
        await expect(cell(page, 'Mastering session', 'starts_at')).toHaveText('11/20/2026 13:00')
      })

      await test.step('APP-PAGES-DATATABLE-TYPEDEFAULT-012: a copied choice reads its label in its colour', async () => {
        await startServerWithSchema(clientChoicesApp, { freshDatabase: true })
        await executeQuery(
          `INSERT INTO clients (id, company, tier, services) VALUES (1, 'Maison Vidal', 'key-account', ARRAY['gilding', 'repair'])`
        )
        await executeQuery(`INSERT INTO jobs (title, client) VALUES ('Guest book', 1)`)

        // AND (control): the client's own columns read the labels
        await page.goto('/clients')
        const ownTier = cell(page, 'Maison Vidal', 'tier')
        await expect(ownTier).toHaveText('Key account')
        await expect(cell(page, 'Maison Vidal', 'services')).toContainText('Hand gilding')
        const ownGround = await chipGround(ownTier, 'Key account')

        // WHEN: the reader opens the jobs, which copy both choices from the client
        await page.goto('/jobs')
        const copiedTier = cell(page, 'Guest book', 'client_tier')
        const copiedServices = cell(page, 'Guest book', 'client_services')

        // THEN: they read the same words, the tier in the same colour
        await expect(copiedTier).toHaveText('Key account')
        expect(await chipGround(copiedTier, 'Key account')).toBe(ownGround)
        await expect(copiedServices).toContainText('Hand gilding')
        await expect(copiedServices).toContainText('Book repair')
        await expect(copiedServices).not.toContainText('gilding,')
      })
    }
  )
})
