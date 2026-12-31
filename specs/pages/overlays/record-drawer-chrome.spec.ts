/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFile } from 'node:fs/promises'
import { test, expect } from '@/specs/fixtures'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the generic record drawer's chrome: how it names the record,
 * lays out its fields, says who changed it last, offers its record-level
 * actions, and lists the records of other tables that point at it.
 *
 * User Story: US-PAGES-OVERLAYS-RECORD-DRAWER-CHROME
 * Source: src/domain/models/app/pages/components/component-types/overlays/drawer.ts → dataSource, related
 *
 * The drawers here declare no `title`, no `recordFields` and no `related`: the
 * drawer the console mounts for any table, on an ordinary page.
 */

const ADMIN = {
  email: 'camille@atelier-nord.example',
  password: 'CamilleNord1!',
  name: 'Camille Martin',
}
const MEMBER = {
  email: 'lucas@atelier-nord.example',
  password: 'LucasNord1234!',
  name: 'Lucas Roux',
}

/**
 * Clients, the quotes written for them, and the site visits and invoices that
 * point at a quote. A quote's fields open with a number and a long text so the
 * title rule has something to skip before it reaches a text field.
 */
const quotesApp = {
  name: 'atelier-nord-quotes',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'clients',
      label: 'Client',
      labelPlural: 'Clients',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, label: 'Name', required: true },
        { id: 2, name: 'city', type: 'single-line-text' as const, label: 'City' },
      ],
      permissions: { read: 'authenticated' as const, update: 'authenticated' as const },
    },
    {
      id: 2,
      name: 'quotes',
      label: 'Quote',
      labelPlural: 'Quotes',
      fields: [
        { id: 1, name: 'amount', type: 'integer' as const, label: 'Amount' },
        { id: 2, name: 'notes', type: 'long-text' as const, label: 'Notes' },
        { id: 3, name: 'reference', type: 'single-line-text' as const, label: 'Reference' },
        { id: 4, name: 'contact', type: 'single-line-text' as const, label: 'Contact' },
        {
          id: 5,
          name: 'status',
          type: 'single-select' as const,
          label: 'Status',
          options: ['Draft', 'Sent', 'Signed'],
        },
        {
          id: 6,
          name: 'client',
          type: 'relationship' as const,
          label: 'Account',
          relatedTable: 'clients',
          relationType: 'many-to-one' as const,
          displayField: 'name',
        },
        { id: 7, name: 'updated_at', type: 'updated-at' as const, label: 'Last changed' },
        { id: 8, name: 'updated_by', type: 'updated-by' as const, label: 'Changed by' },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: 'authenticated' as const,
        update: 'authenticated' as const,
        delete: ['admin'],
      },
    },
    {
      id: 3,
      name: 'site_visits',
      label: 'Site visit',
      labelPlural: 'Site visits',
      fields: [
        { id: 1, name: 'label', type: 'single-line-text' as const, label: 'Visit', required: true },
        {
          id: 2,
          name: 'quote',
          type: 'relationship' as const,
          label: 'Quote',
          relatedTable: 'quotes',
          relationType: 'many-to-one' as const,
          displayField: 'reference',
        },
      ],
      permissions: { read: 'authenticated' as const },
    },
    {
      id: 4,
      name: 'invoices',
      label: 'Invoice',
      labelPlural: 'Invoices',
      fields: [
        {
          id: 1,
          name: 'number',
          type: 'single-line-text' as const,
          label: 'Number',
          required: true,
        },
        {
          id: 2,
          name: 'quote',
          type: 'relationship' as const,
          label: 'Quote',
          relatedTable: 'quotes',
          relationType: 'many-to-one' as const,
          displayField: 'reference',
        },
      ],
      permissions: { read: 'authenticated' as const },
    },
    {
      // A singular label that opens on an acronym: sentence case keeps it.
      id: 5,
      name: 'vat_rates',
      label: 'VAT rate',
      labelPlural: 'VAT rates',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, label: 'Name', required: true },
      ],
      permissions: { read: 'authenticated' as const, create: 'authenticated' as const },
    },
  ],
  pages: [
    {
      // The same quotes in a drawer that steps through its grid: its header
      // holds Previous and Next beside More actions and Close (`-012`).
      name: 'quote-desk',
      path: '/quote-desk',
      meta: { lang: 'en-GB', title: 'Quote desk', description: 'Quotes, one after another' },
      components: [
        {
          type: 'table' as const,
          props: { 'aria-label': 'Quote desk' },
          dataSource: { table: 'quotes' },
          columns: [{ field: 'reference', label: 'Reference' }],
          onRowClick: { action: 'openSheet' as const, component: 'quote-desk-drawer' },
        },
        {
          type: 'sheet' as const,
          id: 'quote-desk-drawer',
          dataSource: { table: 'quotes' },
          navigation: { siblings: true },
        },
      ],
    },
    {
      name: 'quotes',
      path: '/quotes',
      meta: { lang: 'en-GB', title: 'Quotes', description: 'Kitchen quotes' },
      components: [
        {
          type: 'table' as const,
          props: { 'aria-label': 'Quotes' },
          dataSource: { table: 'quotes' },
          columns: [
            { field: 'reference', label: 'Reference' },
            { field: 'contact', label: 'Contact' },
          ],
          onRowClick: { action: 'openSheet' as const, component: 'quote-drawer' },
        },
        { type: 'sheet' as const, id: 'quote-drawer', dataSource: { table: 'quotes' } },
      ],
    },
    {
      name: 'vat-rates',
      path: '/vat-rates',
      meta: { lang: 'en-GB', title: 'VAT rates', description: 'VAT rates' },
      components: [
        { type: 'sheet' as const, id: 'vat-rate-drawer', dataSource: { table: 'vat_rates' } },
      ],
    },
    {
      name: 'clients',
      path: '/clients',
      meta: { lang: 'en-GB', title: 'Clients', description: 'Clients' },
      components: [
        { type: 'sheet' as const, id: 'client-drawer', dataSource: { table: 'clients' } },
      ],
    },
    {
      // The same quotes, in a drawer that declares its own related section:
      // a declared `related` replaces the derived "Linked from".
      name: 'quote-visits',
      path: '/quote-visits',
      meta: { lang: 'en-GB', title: 'Quote visits', description: 'Quotes with their visits' },
      components: [
        {
          type: 'sheet' as const,
          id: 'quote-visits-drawer',
          dataSource: { table: 'quotes' },
          related: [{ label: 'Planned visits', table: 'site_visits', field: 'quote' }],
        },
      ],
    },
  ],
}

/** A page opening a quote in a sheet that declares `drawerSize` (`-017`). */
const sizedPage = (size: 'sm' | 'lg' | 'full') => ({
  name: `quotes-${size}`,
  path: `/quotes-${size}`,
  meta: { lang: 'en-GB', title: `Quotes ${size}`, description: `Quotes in a ${size} sheet` },
  components: [
    {
      type: 'sheet' as const,
      id: `quote-${size}-drawer`,
      dataSource: { table: 'quotes' },
      drawerSize: size,
    },
  ],
})

type Fixtures = {
  readonly page: Page
  readonly startServerWithSchema: (app: typeof quotesApp) => Promise<unknown>
  readonly createAuthenticatedAdmin: (
    data: typeof ADMIN
  ) => Promise<{ readonly user: { readonly id: string } }>
}

/** The quotes, which only an admin or the closers group may edit and delete. */
const closersApp = {
  ...quotesApp,
  auth: { ...quotesApp.auth, groups: [{ name: 'closers' }] },
  tables: quotesApp.tables.map((table) =>
    table.name === 'quotes'
      ? {
          ...table,
          permissions: {
            ...table.permissions,
            update: ['admin', 'group:closers'],
            delete: ['admin', 'group:closers'],
          },
        }
      : table
  ),
}

/**
 * The quotes under field rules, as a viewer meets them: a quote's notes are an
 * admin's to read; a site visit's label carries a rule every signed-in reader
 * passes; a payer's name is an admin's to read, her email anyone's; and an
 * invoice's number and its link to the quote are an admin's to read.
 */
const fieldRulesApp = {
  ...quotesApp,
  tables: [
    ...quotesApp.tables.map(withFieldRules),
    {
      id: 6,
      name: 'payers',
      label: 'Payer',
      labelPlural: 'Payers',
      fields: [
        { id: 1, name: 'email', type: 'email' as const, label: 'Email', required: true },
        { id: 2, name: 'name', type: 'single-line-text' as const, label: 'Name' },
        {
          id: 3,
          name: 'quote',
          type: 'relationship' as const,
          label: 'Quote',
          relatedTable: 'quotes',
          relationType: 'many-to-one' as const,
        },
      ],
      permissions: {
        read: 'authenticated' as const,
        fields: [{ field: 'name', read: ['admin'] }],
      },
    },
  ],
}

/** One table of the quotes app with the rules {@link fieldRulesApp} describes. */
function withFieldRules(table: (typeof quotesApp.tables)[number]) {
  if (table.name === 'quotes')
    return {
      ...table,
      permissions: { ...table.permissions, fields: [{ field: 'notes', read: ['admin'] }] },
    }
  if (table.name === 'site_visits')
    return {
      ...table,
      permissions: {
        ...table.permissions,
        fields: [{ field: 'label', read: 'authenticated' as const }],
      },
    }
  if (table.name === 'invoices')
    return {
      ...table,
      fields: [
        {
          id: 1,
          name: 'invoice_number',
          type: 'single-line-text' as const,
          label: 'Invoice number',
          required: true,
        },
        table.fields[1]!,
      ],
      permissions: {
        ...table.permissions,
        fields: [
          { field: 'invoice_number', read: ['admin'] },
          { field: 'quote', read: ['admin'] },
        ],
      },
    }
  return table
}

/**
 * An order desk as a viewer meets it: the orders she reads whole, their lines,
 * which a field rule lets every signed-in reader read, and the buyers, whose
 * email she reads and whose `name` (the only table declaring one) she does not.
 */
const orderDeskApp = {
  name: 'birch-order-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'buyers',
      label: 'Buyer',
      labelPlural: 'Buyers',
      fields: [
        { id: 1, name: 'email', type: 'email' as const, label: 'Email', required: true },
        { id: 2, name: 'name', type: 'single-line-text' as const, label: 'Buyer name' },
      ],
      permissions: {
        read: 'authenticated' as const,
        fields: [{ field: 'name', read: ['admin'] }],
      },
    },
    {
      id: 2,
      name: 'orders',
      label: 'Order',
      labelPlural: 'Orders',
      fields: [
        { id: 1, name: 'order_ref', type: 'single-line-text' as const, label: 'Order' },
        { id: 2, name: 'customer_email', type: 'email' as const, label: 'Customer email' },
        { id: 3, name: 'items', type: 'integer' as const, label: 'Items' },
        { id: 4, name: 'notes', type: 'long-text' as const, label: 'Notes' },
        {
          id: 5,
          name: 'buyer',
          type: 'relationship' as const,
          label: 'Buyer',
          relatedTable: 'buyers',
          relationType: 'many-to-one' as const,
          displayField: 'email',
        },
      ],
      permissions: {
        read: 'authenticated' as const,
        update: ['admin'],
        fields: [{ field: 'items', read: 'authenticated' as const }],
      },
    },
    {
      id: 3,
      name: 'order_lines',
      label: 'Order line',
      labelPlural: 'Order lines',
      fields: [
        { id: 1, name: 'sku', type: 'single-line-text' as const, label: 'SKU', required: true },
        { id: 2, name: 'qty', type: 'integer' as const, label: 'Quantity' },
        {
          id: 3,
          name: 'of_order',
          type: 'relationship' as const,
          label: 'Order',
          relatedTable: 'orders',
          relationType: 'many-to-one' as const,
          displayField: 'order_ref',
        },
      ],
      permissions: {
        read: 'authenticated' as const,
        fields: [{ field: 'qty', read: 'authenticated' as const }],
      },
    },
  ],
  pages: [
    {
      name: 'orders',
      path: '/orders',
      meta: { lang: 'en-GB', title: 'Orders', description: 'The orders' },
      components: [
        {
          type: 'table' as const,
          props: { 'aria-label': 'Orders' },
          dataSource: { table: 'orders' },
          columns: [{ field: 'order_ref', label: 'Order' }],
          onRowClick: { action: 'openSheet' as const, component: 'order-sheet' },
        },
        { type: 'sheet' as const, id: 'order-sheet', dataSource: { table: 'orders' } },
      ],
    },
  ],
}

type Seeded = {
  /** DV-2026-0142 — a reference, six site visits and one invoice point at it. */
  readonly signed: string
  /** No reference; its contact is the first text field holding a value. */
  readonly unreferenced: string
  /** No text value at all: it can only be named by its id. */
  readonly blank: string
  readonly clientId: string
}

/** Create one record through the records API and return its id. */
async function create(
  page: Page,
  table: string,
  fields: Readonly<Record<string, unknown>>
): Promise<string> {
  const created = await page.request.post(`/api/tables/${table}/records`, { data: { fields } })
  expect(created.status()).toBe(201)
  return String(((await created.json()) as { id: string | number }).id)
}

/** Boot the quotes app as Camille (an admin) and write the quotes, visits and invoice. */
async function seedQuotes({
  page,
  startServerWithSchema,
  createAuthenticatedAdmin,
}: Fixtures): Promise<Seeded> {
  await startServerWithSchema(quotesApp)
  await createAuthenticatedAdmin(ADMIN)
  const clientId = await create(page, 'clients', { name: 'Lefèvre, Julien', city: 'Lille' })
  const signed = await create(page, 'quotes', {
    amount: 12_480,
    notes: 'Client wants the island 10 cm lower.',
    reference: 'DV-2026-0142',
    contact: 'Julien Lefèvre',
    status: 'Sent',
    client: clientId,
  })
  const unreferenced = await create(page, 'quotes', {
    amount: 6320,
    notes: 'Waiting on the town hall’s budget vote.',
    contact: 'Mairie de Valbrume',
    status: 'Draft',
  })
  const blank = await create(page, 'quotes', { amount: 2650 })
  for (const label of [
    'Oct 21 · measure',
    'Oct 28 · fit',
    'Nov 3 · worktop',
    'Nov 4 · plumbing',
    'Nov 12 · snagging',
    'Dec 1 · handover',
  ]) {
    await create(page, 'site_visits', { label, quote: signed })
  }
  await create(page, 'invoices', { number: 'FA-2026-0388', quote: signed })
  return { signed, unreferenced, blank, clientId }
}

/**
 * Each header control of a record sheet, by its accessible name: the text it
 * shows, whether it draws an icon, and its box. Read in one pass so the boxes
 * are taken from the same layout.
 */
async function headerControls(
  sheet: Locator,
  names: readonly string[]
): Promise<
  ReadonlyArray<{
    readonly name: string
    readonly text: string
    readonly icon: boolean
    readonly box: {
      readonly x: number
      readonly y: number
      readonly width: number
      readonly height: number
    } | null
  }>
> {
  return Promise.all(
    names.map(async (name) => {
      const control = sheet.getByRole('button', { name, exact: true })
      return {
        name,
        text: (await control.innerText()).trim(),
        icon: (await control.locator('svg').count()) > 0,
        box: await control.boundingBox(),
      }
    })
  )
}

/**
 * The footer's dismiss button: the one drawn just before Save. Read by place
 * rather than by word, because its word is what `-013` changes (Close while
 * nothing has changed, Discard changes once something has), and the header
 * draws a Close of its own.
 */
const footerDismiss = (drawer: Locator): Locator =>
  drawer
    .getByRole('button', { name: 'Save', exact: true })
    .locator('xpath=preceding-sibling::button[1]')

/** Open a quote by its address and wait until its fields have landed. */
async function openQuote(page: Page, id: string, name: string | RegExp): Promise<Locator> {
  await page.goto(`/quotes?record=${id}`)
  const drawer = page.getByRole('dialog', { name })
  await expect(drawer.getByRole('spinbutton', { name: 'Amount' })).not.toHaveValue('')
  return drawer
}

test.describe('US-PAGES-OVERLAYS-RECORD-DRAWER-CHROME: the generic record drawer names, lays out and acts on its record', () => {
  test(
    'APP-PAGES-RECORD-DRAWER-CHROME-001: a drawer with no title is named by the first text field holding a value, skipping numbers, long text and empty text',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a quote with a reference, and one whose reference is empty but
      // whose contact is set — each with an amount and notes declared first
      const { signed, unreferenced } = await seedQuotes({
        page,
        startServerWithSchema,
        createAuthenticatedAdmin,
      })

      // WHEN: Camille opens the referenced quote
      await page.goto(`/quotes?record=${signed}`)

      // THEN: the drawer is named by the reference — not by the amount or the
      // notes declared before it, and not "Record details"
      const signedDrawer = page.getByRole('dialog', { name: 'DV-2026-0142' })
      await expect(signedDrawer).toBeVisible()
      await expect(signedDrawer.getByRole('heading', { name: 'DV-2026-0142' })).toBeVisible()
      await expect(page.getByRole('dialog', { name: 'Record details' })).toHaveCount(0)

      // WHEN: she opens the quote with no reference
      await page.goto(`/quotes?record=${unreferenced}`)

      // THEN: the empty reference is skipped and the contact names it
      await expect(page.getByRole('dialog', { name: 'Mairie de Valbrume' })).toBeVisible()
    }
  )

  // DEC-1689 point 15: a sheet headed by a bare number (« 32 » for a stock movement) says nothing
  // about what is open.
  test(
    'APP-PAGES-RECORD-DRAWER-CHROME-002: a record with no text value is named by its table’s singular label and its id — « Quote 3 », never a bare « 3 »',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a quote holding only an amount, in a table labelled « Quote »
      const { blank } = await seedQuotes({ page, startServerWithSchema, createAuthenticatedAdmin })

      // WHEN: Camille opens it
      await page.goto(`/quotes?record=${blank}`)

      // THEN: the drawer is named by what it is and which one: the table's
      // singular label, then the record's id
      const drawer = page.getByRole('dialog', { name: `Quote ${blank}`, exact: true })
      await expect(drawer).toBeVisible()
      await expect(
        drawer.getByRole('heading', { name: `Quote ${blank}`, exact: true })
      ).toBeVisible()
      await expect(drawer.getByRole('spinbutton', { name: 'Amount' })).toHaveValue('2650')

      // AND: no sheet is headed by the bare number
      await expect(page.getByRole('dialog', { name: blank, exact: true })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CHROME-003: a drawer opened from its address is already named by its record in the page the server sends',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the referenced quote
      const { signed } = await seedQuotes({ page, startServerWithSchema, createAuthenticatedAdmin })

      // WHEN: the page that addresses it is requested, before any script runs
      const served = await page.request.get(`/quotes?record=${signed}`)
      const html = await served.text()

      // THEN: the drawer's server-drawn skeleton already carries the record's name
      expect(served.status()).toBe(200)
      expect(html).toMatch(/data-island="record-drawer"[\s\S]*?aria-label="DV-2026-0142"/)
      expect(html).not.toMatch(/data-island="record-drawer"[\s\S]*?aria-label="Record details"/)
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CHROME-004: the fields are one list in the order the table declares them',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the referenced quote, open in its drawer
      const { signed } = await seedQuotes({ page, startServerWithSchema, createAuthenticatedAdmin })
      const drawer = await openQuote(page, signed, 'DV-2026-0142')

      // WHEN: the Details tab is read from top to bottom
      const details = (await drawer.getByRole('tabpanel', { name: 'Details' }).innerText()).replace(
        /\s+/g,
        ' '
      )

      // THEN: every field label appears once, in the table's declared order,
      // with no section between them
      const labels = [
        'Amount',
        'Notes',
        'Reference',
        'Contact',
        'Status',
        'Account',
        'Last changed',
        'Changed by',
      ]
      const positions = labels.map((label) => details.indexOf(label))
      expect(positions.every((position) => position >= 0)).toBe(true)
      expect(positions).toEqual(positions.toSorted((a, b) => a - b))
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CHROME-005: the footer says when and by whom the record was last changed, beside its dismiss button and Save, and that button discards an edit',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a quote Camille changed, and a client — whose table stamps no change
      const { signed, clientId } = await seedQuotes({
        page,
        startServerWithSchema,
        createAuthenticatedAdmin,
      })
      const patched = await page.request.patch(`/api/tables/quotes/records/${signed}`, {
        data: { fields: { status: 'Signed' } },
      })
      expect(patched.status()).toBe(200)

      // WHEN: she opens the quote
      const drawer = await openQuote(page, signed, 'DV-2026-0142')

      // THEN: the footer reads "Edited <how long ago> by Camille Martin", in
      // words rather than a stored timestamp, beside Save
      const edited = drawer.getByText(/^Edited .+ by Camille Martin$/)
      await expect(edited).toBeVisible()
      await expect(edited).not.toHaveText(/\d{4}-\d{2}-\d{2}|T\d{2}:\d{2}/)
      await expect(drawer.getByRole('button', { name: 'Save' })).toBeVisible()

      // WHEN: she edits the contact, then dismisses the sheet from its footer,
      // whose dismiss button is drawn beside Save once there is an edit (the
      // button's word, and whether it is drawn before, are `-013`'s)
      await drawer.getByRole('textbox', { name: 'Contact' }).fill('Sophie Lefèvre')
      await expect(footerDismiss(drawer)).toBeVisible()
      await footerDismiss(drawer).click()

      // THEN: the drawer closes and the quote keeps its contact
      await expect(drawer).toBeHidden()
      const quote = await page.request.get(`/api/tables/quotes/records/${signed}`)
      expect(((await quote.json()) as { fields: { contact: string } }).fields.contact).toBe(
        'Julien Lefèvre'
      )

      // WHEN: she opens the client, whose table stamps no change
      await page.goto(`/clients?record=${clientId}`)
      const clientDrawer = page.getByRole('dialog', { name: 'Lefèvre, Julien' })
      await expect(clientDrawer.getByRole('textbox', { name: 'City' })).toHaveValue('Lille')

      // THEN: there is no "Edited" line to show
      await expect(clientDrawer.getByText(/^Edited /)).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CHROME-006: Copy link, the first item of More actions, puts the address of the record in its drawer on the clipboard, and the header draws no Copy link button of its own',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, context, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the referenced quote, open in its drawer
      await context.grantPermissions(['clipboard-read', 'clipboard-write'])
      const { signed } = await seedQuotes({ page, startServerWithSchema, createAuthenticatedAdmin })
      const drawer = await openQuote(page, signed, 'DV-2026-0142')

      // THEN: the header keeps its visible actions few — no Copy link button
      // beside More actions (DEC-1689 point 11)
      await expect(drawer.getByRole('button', { name: 'Copy link', exact: true })).toHaveCount(0)

      // WHEN: Camille opens More actions
      await drawer.getByRole('button', { name: 'More actions', exact: true }).click()

      // THEN: Copy link is its first item
      const items = page.getByRole('menuitem')
      await expect(items.first()).toHaveText('Copy link')

      // WHEN: she chooses it
      await items.first().click()

      // THEN: the clipboard holds the page address naming this record
      const copied = await page.evaluate(() => navigator.clipboard.readText())
      expect(new URL(copied).pathname + new URL(copied).search).toBe(`/quotes?record=${signed}`)
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CHROME-007: More actions exports the record as CSV and deletes it after a confirmation, and offers no Duplicate',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the referenced quote, open in its drawer, listed in the grid
      const { signed } = await seedQuotes({ page, startServerWithSchema, createAuthenticatedAdmin })
      const drawer = await openQuote(page, signed, 'DV-2026-0142')

      // WHEN: Camille opens More actions
      await drawer.getByRole('button', { name: 'More actions' }).click()

      // THEN: it offers Export as CSV and Delete, and never Duplicate
      await expect(page.getByRole('menuitem', { name: 'Export as CSV' })).toBeVisible()
      await expect(page.getByRole('menuitem', { name: 'Delete' })).toBeVisible()
      await expect(page.getByRole('menuitem', { name: /Duplicate/ })).toHaveCount(0)

      // WHEN: she exports the record
      const download = page.waitForEvent('download')
      await page.getByRole('menuitem', { name: 'Export as CSV' }).click()
      const csv = await download

      // THEN: a CSV of this one record is saved, headed by the field labels
      expect(csv.suggestedFilename()).toMatch(/\.csv$/)
      const lines = (await readFile(await csv.path(), 'utf-8')).trim().split(/\r?\n/)
      expect(lines).toHaveLength(2)
      expect(lines[0]).toContain('Reference')
      expect(lines[1]).toContain('DV-2026-0142')

      // WHEN: she deletes it, confirming
      await drawer.getByRole('button', { name: 'More actions' }).click()
      await page.getByRole('menuitem', { name: 'Delete' }).click()
      const confirm = page.getByRole('alertdialog')
      await expect(confirm).toContainText('DV-2026-0142')
      const deleted = page.waitForResponse(
        (response) =>
          response.request().method() === 'DELETE' &&
          response.url().includes(`/api/tables/quotes/records/${signed}`)
      )
      await confirm.getByRole('button', { name: 'Delete' }).click()

      // THEN: the record is deleted, the drawer closes and its row leaves the grid
      expect((await deleted).ok()).toBe(true)
      await expect(drawer).toBeHidden()
      await expect(
        page.getByRole('grid', { name: 'Quotes' }).getByRole('row', { name: /DV-2026-0142/ })
      ).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CHROME-008: a reader who may not delete the record is offered no Delete',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the referenced quote, and Lucas, a member — the quotes table lets
      // only an admin delete
      const { signed } = await seedQuotes({ page, startServerWithSchema, createAuthenticatedAdmin })
      await createAuthenticatedMember(MEMBER)

      // WHEN: Lucas opens the quote and its More actions
      const drawer = await openQuote(page, signed, 'DV-2026-0142')
      await drawer.getByRole('button', { name: 'More actions' }).click()

      // THEN: he may export it, and is not offered Delete
      await expect(page.getByRole('menuitem', { name: 'Export as CSV' })).toBeVisible()
      await expect(page.getByRole('menuitem', { name: 'Delete' })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CHROME-014: a reader whose group the table lets delete and edit is offered Delete and Save in the record sheet, exactly as the records API accepts them from her',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: quotes that only an admin or the closers group may edit and delete
      await startServerWithSchema(closersApp)
      await createAuthenticatedAdmin(ADMIN)
      const signed = await create(page, 'quotes', {
        amount: 12_480,
        reference: 'DV-2026-0142',
        contact: 'Julien Lefèvre',
        status: 'Sent',
      })

      // AND: Lucas, a member, in the closers group
      const { user: lucas } = await createAuthenticatedMember(MEMBER)
      await signIn(ADMIN)
      const teams = (await (await request.get('/api/auth/organization/list-teams')).json()) as {
        readonly teams: readonly { readonly id: string; readonly name: string }[]
      }
      const added = await request.post('/api/auth/organization/add-team-member', {
        data: { teamId: teams.teams.find((team) => team.name === 'closers')?.id, userId: lucas.id },
      })
      expect(added.status()).toBe(200)
      await signIn(MEMBER)

      // WHEN: Lucas opens the quote in its sheet and its More actions
      const drawer = await openQuote(page, signed, 'DV-2026-0142')
      await drawer.getByRole('button', { name: 'More actions' }).click()

      // THEN: the sheet offers Delete
      await expect(page.getByRole('menuitem', { name: 'Delete' })).toBeVisible()
      await page.keyboard.press('Escape')

      // AND: it lets him edit the amount and save
      await drawer.getByRole('spinbutton', { name: 'Amount' }).fill('12600')
      await expect(drawer.getByRole('button', { name: 'Save', exact: true })).toBeEnabled()

      // AND (control): the records API accepts the delete from him
      const deleted = await page.request.delete(`/api/tables/quotes/records/${signed}`)
      expect(deleted.ok()).toBe(true)
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CHROME-009: a drawer that declares no related sections lists, per other table pointing at the record, its count and first five records under "Linked from"',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a quote six site visits and one invoice point at; the quote
      // itself points at a client
      const { signed } = await seedQuotes({ page, startServerWithSchema, createAuthenticatedAdmin })

      // WHEN: Camille opens the quote
      const drawer = await openQuote(page, signed, 'DV-2026-0142')

      // THEN: a "Linked from" part holds one section per table pointing here,
      // named by that table's plural label
      await expect(drawer.getByRole('heading', { name: 'Linked from' })).toBeVisible()
      const visits = drawer.getByRole('region', { name: 'Site visits' })
      const invoices = drawer.getByRole('region', { name: 'Invoices' })

      // AND: each says how many records point here and lists the first five,
      // each named by its own title
      await expect(visits.getByRole('heading')).toHaveText(/Site visits\s*6/)
      await expect(visits.getByRole('button')).toHaveCount(5)
      await expect(visits.getByRole('button', { name: 'Oct 21 · measure' })).toBeVisible()
      await expect(invoices.getByRole('heading')).toHaveText(/Invoices\s*1/)
      await expect(invoices.getByRole('button', { name: 'FA-2026-0388' })).toBeVisible()

      // AND: the client the quote points AT is not "linked from" — the
      // direction is the other table's link to this one
      await expect(drawer.getByRole('region', { name: 'Clients' })).toHaveCount(0)

      // WHEN: the same quote opens in a drawer declaring its own related section
      await page.goto(`/quote-visits?record=${signed}`)
      const declared = page.getByRole('dialog', { name: 'DV-2026-0142' })
      await expect(declared.getByRole('region', { name: 'Planned visits' })).toBeVisible()

      // THEN: the declared section replaces the derived ones
      await expect(declared.getByRole('heading', { name: 'Linked from' })).toHaveCount(0)
      await expect(declared.getByRole('region', { name: 'Invoices' })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CHROME-015: a reader under field rules opens the record sheet: "Linked from" lists only the fields she may read, leaves out a table she may not follow back, and nothing she may not read reaches the page',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
    }) => {
      // GIVEN: a quote two site visits and one invoice point at, under field rules
      await startServerWithSchema(fieldRulesApp)
      await createAuthenticatedAdmin(ADMIN)
      const signed = await create(page, 'quotes', {
        amount: 12_480,
        notes: 'Client wants the island 10 cm lower.',
        reference: 'DV-2026-0142',
        contact: 'Julien Lefèvre',
        status: 'Sent',
      })
      await create(page, 'site_visits', { label: 'Oct 21 · measure', quote: signed })
      await create(page, 'site_visits', { label: 'Oct 28 · fit', quote: signed })
      await create(page, 'invoices', { invoice_number: 'FA-2026-0388', quote: signed })
      await create(page, 'payers', {
        email: 'compta@lefevre-cuisines.example',
        name: 'Hélène Dumas',
        quote: signed,
      })

      // AND: Inès, a viewer
      await createAuthenticatedViewer({
        email: 'ines@atelier-nord.example',
        password: 'InesNord1234!',
        name: 'Inès Garnier',
      })
      const errors: string[] = []
      page.on('pageerror', (error) => errors.push(error.message))

      // AND (control): the records API answers her the quote
      const own = await page.request.get(`/api/tables/quotes/records/${signed}`)
      expect(own.status()).toBe(200)

      // WHEN: she opens the quote at its address
      await page.goto(`/quotes?record=${signed}`)

      // THEN: the sheet opens on the quote, with no script error
      const drawer = page.getByRole('dialog', { name: 'DV-2026-0142' })
      await expect(drawer.getByRole('spinbutton', { name: 'Amount' })).toHaveValue('12480')
      expect(errors).toEqual([])

      // AND: "Linked from" lists the site visits, each named by its label
      await expect(drawer.getByRole('heading', { name: 'Linked from' })).toBeVisible()
      const visits = drawer.getByRole('region', { name: 'Site visits' })
      await expect(visits.getByRole('heading')).toHaveText(/Site visits\s*2/)
      await expect(visits.getByRole('button', { name: 'Oct 21 · measure' })).toBeVisible()

      // AND: the payers are listed by the email she may read
      const payers = drawer.getByRole('region', { name: 'Payers' })
      await expect(
        payers.getByRole('button', { name: 'compta@lefevre-cuisines.example' })
      ).toBeVisible()

      // AND: the invoices, whose link to the quote she may not read, are left out
      await expect(drawer.getByRole('region', { name: 'Invoices' })).toHaveCount(0)

      // AND: neither the invoice's number nor its field reaches the page
      const html = await page.content()
      expect(html).not.toContain('invoice_number')
      expect(html).not.toContain('Invoice number')
      expect(html).not.toContain('FA-2026-0388')
      expect(html).not.toContain('Hélène Dumas')
      expect(html).not.toContain('Client wants the island')
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CHROME-016: a reader under field rules sees in the record sheet each value she may read, the title the record goes by, and each "Linked from" record once under its own title, while a value hidden from her is nowhere in the page',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
    }) => {
      // GIVEN: an order of two lines, placed by a buyer whose name only an admin reads
      await startServerWithSchema(orderDeskApp)
      await createAuthenticatedAdmin(ADMIN)
      const buyer = await create(page, 'buyers', {
        email: 'orders@paperbarn.example',
        name: 'Paper Barn buying desk',
      })
      const order = await create(page, 'orders', {
        order_ref: 'BC-1034',
        customer_email: 'restock@paperbarn.example',
        items: 36,
        notes: 'Wholesale restock before the autumn fair.',
        buyer,
      })
      await create(page, 'order_lines', { sku: 'NB-A5-DOT', qty: 24, of_order: order })
      await create(page, 'order_lines', { sku: 'CARD-KRAFT-10', qty: 12, of_order: order })

      // AND: Noa, a viewer
      await createAuthenticatedViewer({
        email: 'noa@birchandco.example',
        password: 'NoaBirch1234!',
        name: 'Noa Levi',
      })

      // WHEN: she opens the order at its address
      await page.goto(`/orders?record=${order}`)

      // THEN: the sheet goes by the order's reference, as an admin's does
      const drawer = page.getByRole('dialog', { name: 'BC-1034' })
      await expect(drawer).toBeVisible()

      // AND: each value she may read is shown
      await expect(drawer.getByText('restock@paperbarn.example')).toBeVisible()
      await expect(drawer.getByText('36', { exact: true })).toBeVisible()
      await expect(drawer.getByText('Wholesale restock before the autumn fair.')).toBeVisible()
      await expect(drawer.getByText('orders@paperbarn.example')).toBeVisible()

      // AND: "Linked from" lists each line once, under its own title
      const lines = drawer.getByRole('region', { name: 'Order lines' })
      await expect(lines.getByRole('heading')).toHaveText(/Order lines\s*2/)
      await expect(lines.getByRole('button', { name: 'NB-A5-DOT' })).toHaveCount(1)
      await expect(lines.getByRole('button', { name: 'CARD-KRAFT-10' })).toHaveCount(1)

      // AND: the buyer's name, hidden from her, is nowhere in the page
      expect(await page.content()).not.toContain('Paper Barn buying desk')
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CHROME-010: a record under "Linked from" opens in the same drawer, stacked, and Back returns to the record it was reached from',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the referenced quote, open in its drawer
      const { signed } = await seedQuotes({ page, startServerWithSchema, createAuthenticatedAdmin })
      const drawer = await openQuote(page, signed, 'DV-2026-0142')

      // WHEN: Camille opens the first site visit from "Linked from"
      await drawer
        .getByRole('region', { name: 'Site visits' })
        .getByRole('button', { name: 'Oct 21 · measure' })
        .click()

      // THEN: the drawer now holds the visit, named by it, with its fields
      const visit = page.getByRole('dialog', { name: 'Oct 21 · measure' })
      await expect(visit).toBeVisible()
      await expect(visit.getByRole('textbox', { name: 'Visit' })).toHaveValue('Oct 21 · measure')

      // AND: a Back control names the quote it was reached from
      const back = visit.getByRole('button', { name: 'Back to DV-2026-0142' })
      await expect(back).toBeVisible()

      // WHEN: she goes back
      await back.click()

      // THEN: the quote is in the drawer again
      await expect(page.getByRole('dialog', { name: 'DV-2026-0142' })).toBeVisible()
      await expect(
        page
          .getByRole('dialog', { name: 'DV-2026-0142' })
          .getByRole('textbox', { name: 'Reference' })
      ).toHaveValue('DV-2026-0142')
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CHROME-011: a sheet opened to create a record, and the command palette’s create dialog, are headed in sentence case — "New quote", never "New Quote" — and a label opening on an acronym keeps it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the quotes app, whose quotes table is labelled "Quote" and whose
      // VAT table is labelled "VAT rate", with Camille signed in
      await seedQuotes({ page, startServerWithSchema, createAuthenticatedAdmin })

      // WHEN: she opens the quotes sheet to create one
      await page.goto('/quotes?record=new')

      // THEN: it is headed the way the rest of the interface writes a phrase —
      // only its first word capitalised — so the label is lowered inside it
      const createQuote = page.getByRole('dialog', { name: 'New quote', exact: true })
      await expect(createQuote).toBeVisible()
      await expect(
        createQuote.getByRole('heading', { name: 'New quote', exact: true })
      ).toBeVisible()
      await expect(page.getByText('New Quote', { exact: true })).toHaveCount(0)

      // WHEN: she opens the VAT-rate sheet to create one
      await page.goto('/vat-rates?record=new')

      // THEN: a label that opens on an acronym (two leading capitals) keeps it
      await expect(page.getByRole('dialog', { name: 'New VAT rate', exact: true })).toBeVisible()
      await expect(page.getByText('New vAT rate', { exact: true })).toHaveCount(0)

      // WHEN: she creates a quote from the command palette instead
      await page.goto('/quotes')
      await page.keyboard.press('Control+k')
      await page.locator('[data-command-action="create-record:quotes"]').click()

      // THEN: its dialog follows the same rule
      const paletteCreate = page.locator('[data-create-record-dialog="quotes"]')
      await expect(paletteCreate.getByRole('heading')).toHaveText('New quote record')
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CHROME-013: the sheet has one Close, in its header: with nothing changed the footer draws no dismiss button beside Save, and once a field is edited it offers Discard changes, which drops the edit',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the referenced quote, open in its drawer, nothing edited yet
      const { signed } = await seedQuotes({ page, startServerWithSchema, createAuthenticatedAdmin })
      const drawer = await openQuote(page, signed, 'DV-2026-0142')

      // THEN: the sheet offers exactly one way to close it — the header's Close
      // — and the footer holds Save alone, with no Close or Cancel beside it
      // (DEC-1689 point 11)
      await expect(drawer.getByRole('button', { name: 'Close', exact: true })).toHaveCount(1)
      await expect(drawer.getByRole('button', { name: 'Save', exact: true })).toBeVisible()
      await expect(footerDismiss(drawer)).toHaveCount(0)
      await expect(drawer.getByRole('button', { name: 'Cancel', exact: true })).toHaveCount(0)

      // WHEN: Camille presses that Close
      await drawer.getByRole('button', { name: 'Close', exact: true }).click()

      // THEN: the sheet closes
      await expect(drawer).toBeHidden()

      // WHEN: she opens the quote again and edits its contact
      const again = await openQuote(page, signed, 'DV-2026-0142')
      await again.getByRole('textbox', { name: 'Contact' }).fill('Sophie Lefèvre')

      // THEN: the footer now offers to drop the edit, in words saying so
      await expect(footerDismiss(again)).toHaveText('Discard changes')

      // WHEN: she presses it
      await footerDismiss(again).click()

      // THEN: the sheet closes and the quote keeps its contact
      await expect(again).toBeHidden()
      const quote = await page.request.get(`/api/tables/quotes/records/${signed}`)
      expect(((await quote.json()) as { fields: { contact: string } }).fields.contact).toBe(
        'Julien Lefèvre'
      )
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CHROME-012: the sheet header holds Previous, Next, More actions and Close as one row of square icon buttons beside the title, each still named by its word',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the quotes, in a drawer that steps through its grid
      await seedQuotes({ page, startServerWithSchema, createAuthenticatedAdmin })
      await page.goto('/quote-desk')

      // WHEN: Camille opens the referenced quote from the grid
      await page.getByRole('row', { name: /DV-2026-0142/ }).click()
      const sheet = page.getByRole('dialog', { name: 'DV-2026-0142' })
      await expect(sheet.getByRole('spinbutton', { name: 'Amount' })).not.toHaveValue('')

      // THEN: each of the four controls is still named by its word, and shows
      // an icon and no text (Copy link is an item of More actions, `-006`)
      const names = ['Previous', 'Next', 'More actions', 'Close'] as const
      const controls = await headerControls(sheet, names)
      for (const control of controls) {
        expect(control.text, `${control.name} shows a word`).toBe('')
        expect(control.icon, `${control.name} draws no icon`).toBe(true)
      }

      // AND: each is a square button no taller than a compact icon button
      for (const { name, box } of controls) {
        expect(box, `${name} is not drawn`).not.toBeNull()
        expect(
          Math.abs((box?.width ?? 0) - (box?.height ?? 0)),
          `${name} is not square`
        ).toBeLessThanOrEqual(1)
        expect(box?.height ?? 0, `${name} is taller than an icon button`).toBeLessThanOrEqual(36)
      }

      // AND: they sit on ONE row, in the board's order, right of the title
      const tops = controls.map(({ box }) => box?.y ?? Number.NaN)
      expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(2)
      const lefts = controls.map(({ box }) => box?.x ?? Number.NaN)
      expect(lefts).toEqual([...lefts].sort((a, b) => a - b))
      const title = await sheet.locator('[data-slot="sheet-title"]').boundingBox()
      expect(lefts[0] ?? 0).toBeGreaterThan((title?.x ?? 0) + (title?.width ?? 0) - 1)

      // AND: the icon buttons still act — More actions opens its menu
      await sheet.getByRole('button', { name: 'More actions', exact: true }).click()
      await expect(sheet.getByRole('menuitem', { name: 'Export as CSV' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CHROME-017: a record sheet takes the width its drawerSize names, as a plain sheet does — sm 256px, lg 512px, full the screen — and with none declared keeps its 512px',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the quotes app, with one more page per size, each opening the same
      // quote in a sheet declaring that `drawerSize`
      await startServerWithSchema({
        ...quotesApp,
        pages: [...quotesApp.pages, sizedPage('sm'), sizedPage('lg'), sizedPage('full')],
      })
      await createAuthenticatedAdmin(ADMIN)
      const quote = await create(page, 'quotes', {
        amount: 12_480,
        reference: 'DV-2026-0142',
        contact: 'Julien Lefèvre',
        status: 'Sent',
      })
      await page.setViewportSize({ width: 1280, height: 800 })

      const widthAt = async (path: string): Promise<number> => {
        await page.goto(`${path}?record=${quote}`)
        const sheet = page.getByRole('dialog', { name: 'DV-2026-0142' })
        await expect(sheet.getByRole('spinbutton', { name: 'Amount' })).not.toHaveValue('')
        return Math.round((await sheet.boundingBox())?.width ?? 0)
      }

      // WHEN/THEN: the sheet declaring none keeps the record sheet's 512px
      // (CONTROL: the width a size must move away from)
      expect(await widthAt('/quotes')).toBe(512)

      // AND: each declared size takes its width, as on a plain sheet
      expect(await widthAt('/quotes-sm'), 'drawerSize sm').toBe(256)
      expect(await widthAt('/quotes-lg'), 'drawerSize lg').toBe(512)
      expect(await widthAt('/quotes-full'), 'drawerSize full').toBe(1280)
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CHROME-018: the record sheet’s Export as CSV writes each cell the way every other CSV export does: a text value opening with a formula character gains a leading apostrophe, and a number is written as it is',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the quotes app, and a credit quote whose contact was typed as
      // "=2+3" and whose amount is negative
      await startServerWithSchema(quotesApp)
      await createAuthenticatedAdmin(ADMIN)
      const credit = await create(page, 'quotes', {
        amount: -150,
        reference: 'AV-2026-0007',
        contact: '=2+3',
        status: 'Draft',
      })

      // WHEN: Camille opens it and exports it from More actions
      const drawer = await openQuote(page, credit, 'AV-2026-0007')
      await drawer.getByRole('button', { name: 'More actions' }).click()
      const download = page.waitForEvent('download')
      await page.getByRole('menuitem', { name: 'Export as CSV' }).click()
      const lines = (await readFile(await (await download).path(), 'utf-8')).trim().split(/\r?\n/)
      expect(lines).toHaveLength(2)
      const header = lines[0]!.split(',')
      const cells = lines[1]!.split(',')
      const cell = (label: string): string | undefined => cells[header.indexOf(label)]

      // THEN: the contact is written as the shared CSV escaper writes it,
      // `'=2+3`, so a spreadsheet opening the file shows the text as typed
      expect(cell('Contact')).toBe("'=2+3")

      // AND: the reference, which opens with a letter, is written unchanged
      // (CONTROL: only a leading formula character is marked)
      expect(cell('Reference')).toBe('AV-2026-0007')

      // AND: the amount is a number, so it stays -150 and keeps summing
      expect(cell('Amount')).toBe('-150')
    }
  )

  // DEC-1689 point 15: every way out of a sheet holding an edit asks first; a sheet holding none
  // closes at once.
  test(
    'APP-PAGES-RECORD-DRAWER-CHROME-019: a record sheet holding an unsaved edit asks « Discard changes? » before Escape, a press outside it, its Close, or Previous and Next let it go — Keep editing returns with the edit in place, Discard drops it and goes on — and a sheet holding no edit closes without asking',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the quotes, in a drawer that steps through its grid
      const { signed } = await seedQuotes({ page, startServerWithSchema, createAuthenticatedAdmin })
      await page.goto('/quote-desk')
      await page.getByRole('row', { name: /DV-2026-0142/ }).click()
      const sheet = page.getByRole('dialog', { name: 'DV-2026-0142' })
      const contact = sheet.getByRole('textbox', { name: 'Contact' })
      await expect(contact).toHaveValue('Julien Lefèvre')
      const question = page.getByRole('alertdialog', { name: 'Discard changes?' })

      // WHEN: Camille presses Escape with nothing edited
      await page.keyboard.press('Escape')

      // THEN: the sheet closes at once, and nothing is asked
      await expect(sheet).toBeHidden()
      await expect(question).toHaveCount(0)

      // WHEN: she opens the quote again, edits its contact, and presses Escape
      await page.getByRole('row', { name: /DV-2026-0142/ }).click()
      await contact.fill('Sophie Lefèvre')
      await page.keyboard.press('Escape')

      // THEN: the sheet stays open behind a question naming what would be lost
      await expect(question).toBeVisible()
      await expect(sheet).toBeVisible()
      await expect(question.getByRole('button', { name: 'Keep editing' })).toBeVisible()
      await expect(question.getByRole('button', { name: 'Discard', exact: true })).toBeVisible()

      // WHEN: she keeps editing
      await question.getByRole('button', { name: 'Keep editing' }).click()

      // THEN: she is back in the sheet with her edit in place
      await expect(question).toHaveCount(0)
      await expect(contact).toHaveValue('Sophie Lefèvre')

      // WHEN: she presses outside the sheet, then its Close, then Next — each
      // time keeping her edit
      const ways: ReadonlyArray<{ readonly way: string; readonly go: () => Promise<void> }> = [
        { way: 'a press outside', go: () => page.mouse.click(8, 400) },
        {
          way: 'Close',
          go: () => sheet.getByRole('button', { name: 'Close', exact: true }).click(),
        },
        {
          way: 'Next',
          go: () => sheet.getByRole('button', { name: 'Next', exact: true }).click(),
        },
      ]
      for (const { way, go } of ways) {
        await go()

        // THEN: each asks the same question, and keeping returns to the edit
        await expect(question, `${way} let the edit go without asking`).toBeVisible()
        await question.getByRole('button', { name: 'Keep editing' }).click()
        await expect(contact, `${way} lost the edit`).toHaveValue('Sophie Lefèvre')
      }

      // WHEN: she presses Next and, asked, discards
      await sheet.getByRole('button', { name: 'Next', exact: true }).click()
      await question.getByRole('button', { name: 'Discard', exact: true }).click()

      // THEN: the sheet steps to the next quote, and the quote she left keeps
      // its stored contact
      await expect(page.getByRole('dialog', { name: 'DV-2026-0142' })).toHaveCount(0)
      await expect(page.getByRole('dialog')).toBeVisible()
      const quote = await page.request.get(`/api/tables/quotes/records/${signed}`)
      expect(((await quote.json()) as { fields: { contact: string } }).fields.contact).toBe(
        'Julien Lefèvre'
      )
    }
  )

  // A sheet opened to create a record asks before Escape, a press outside it or its Close throws
  // away what was typed, as the same sheet on an existing record does. A new record's typed values
  // are an unsaved edit like any other.
  test(
    'APP-PAGES-RECORD-DRAWER-CHROME-020: a sheet opened to create a record asks « Discard changes? » before Escape, a press outside it or its Close let typed values go — Keep editing keeps them, Discard creates nothing — and with nothing typed, or every value cleared, it closes at once',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: Camille, who may create quotes, and the quotes already written
      await seedQuotes({ page, startServerWithSchema, createAuthenticatedAdmin })
      const countQuotes = async (): Promise<number> => {
        const listed = await page.request.get('/api/tables/quotes/records')
        return ((await listed.json()) as { records: readonly unknown[] }).records.length
      }
      const before = await countQuotes()
      const question = page.getByRole('alertdialog', { name: 'Discard changes?' })
      const createSheet = page.getByRole('dialog', { name: 'New quote', exact: true })
      const reference = createSheet.getByRole('textbox', { name: 'Reference' })
      const contact = createSheet.getByRole('textbox', { name: 'Contact' })

      // WHEN: she opens the sheet to create a quote and presses Escape before typing
      await page.goto('/quotes?record=new')
      await expect(reference).toHaveValue('')
      await page.keyboard.press('Escape')

      // THEN: the empty sheet closes at once, and nothing is asked
      await expect(createSheet).toBeHidden()
      await expect(question).toHaveCount(0)

      // WHEN: she opens it again, types a reference and a contact, and presses Escape
      await page.goto('/quotes?record=new')
      await reference.fill('DV-2026-0157')
      await contact.fill('Inès Moreau')
      await page.keyboard.press('Escape')

      // THEN: the sheet stays open behind the question, its two answers offered
      await expect(question).toBeVisible()
      await expect(createSheet).toBeVisible()
      await expect(question.getByRole('button', { name: 'Keep editing' })).toBeVisible()
      await expect(question.getByRole('button', { name: 'Discard', exact: true })).toBeVisible()

      // WHEN: she keeps editing
      await question.getByRole('button', { name: 'Keep editing' }).click()

      // THEN: she is back in the sheet with what she typed in place
      await expect(question).toHaveCount(0)
      await expect(reference).toHaveValue('DV-2026-0157')
      await expect(contact).toHaveValue('Inès Moreau')

      // WHEN: she presses outside the sheet
      await page.mouse.click(8, 400)

      // THEN: a press outside asks the same question, and keeping returns to her values
      await expect(question, 'a press outside dropped the typed values').toBeVisible()
      await question.getByRole('button', { name: 'Keep editing' }).click()
      await expect(reference).toHaveValue('DV-2026-0157')

      // WHEN: she presses the sheet's Close
      await createSheet.getByRole('button', { name: 'Close', exact: true }).click()

      // THEN: Close asks too, and keeping returns to her values
      await expect(question, 'Close dropped the typed values').toBeVisible()
      await question.getByRole('button', { name: 'Keep editing' }).click()
      await expect(contact).toHaveValue('Inès Moreau')

      // WHEN: she presses Close again and, asked, discards
      await createSheet.getByRole('button', { name: 'Close', exact: true }).click()
      await question.getByRole('button', { name: 'Discard', exact: true }).click()

      // THEN: the sheet closes, and no quote was created
      await expect(createSheet).toBeHidden()
      expect(await countQuotes()).toBe(before)

      // WHEN: she opens it again, types a reference, clears it back to empty, and presses Escape
      await page.goto('/quotes?record=new')
      await reference.fill('DV-2026-0158')
      await reference.fill('')
      await page.keyboard.press('Escape')

      // THEN: a sheet holding nothing typed closes at once
      await expect(createSheet).toBeHidden()
      await expect(question).toHaveCount(0)

      // WHEN: she opens it again, types a quote and saves it
      await page.goto('/quotes?record=new')
      await reference.fill('DV-2026-0159')
      await contact.fill('Bastien Girard')
      await createSheet.getByRole('button', { name: 'Save', exact: true }).click()

      // THEN: saving asks nothing, the sheet closes and the quote is created
      await expect(createSheet).toBeHidden()
      await expect(question).toHaveCount(0)
      await expect.poll(countQuotes).toBe(before + 1)
      expect(await countQuotes()).toBe(before + 1)
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CHROME-REGRESSION: a planner reads a quote headed by its reference, follows a visit that points at it and back, copies its link, exports it and deletes it',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      request,
      context,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
    }) => {
      await context.grantPermissions(['clipboard-read', 'clipboard-write'])
      let seeded: Seeded | undefined
      const ids = (): Seeded => {
        if (seeded === undefined) throw new Error('the quotes are not seeded')
        return seeded
      }

      await test.step('APP-PAGES-RECORD-DRAWER-CHROME-001: the first text field holding a value names the record', async () => {
        seeded = await seedQuotes({ page, startServerWithSchema, createAuthenticatedAdmin })
        await page.goto(`/quotes?record=${ids().unreferenced}`)
        await expect(page.getByRole('dialog', { name: 'Mairie de Valbrume' })).toBeVisible()
      })

      await test.step('APP-PAGES-RECORD-DRAWER-CHROME-002: a record with no text value is named by its table’s singular label and its id', async () => {
        await page.goto(`/quotes?record=${ids().blank}`)
        await expect(
          page.getByRole('dialog', { name: `Quote ${ids().blank}`, exact: true })
        ).toBeVisible()
      })

      await test.step('APP-PAGES-RECORD-DRAWER-CHROME-011: a create sheet and the palette create dialog are headed in sentence case, an acronym kept', async () => {
        await page.goto('/quotes?record=new')
        await expect(page.getByRole('dialog', { name: 'New quote', exact: true })).toBeVisible()
        await page.goto('/vat-rates?record=new')
        await expect(page.getByRole('dialog', { name: 'New VAT rate', exact: true })).toBeVisible()
        await page.goto('/quotes')
        await page.keyboard.press('Control+k')
        await page.locator('[data-command-action="create-record:quotes"]').click()
        await expect(
          page.locator('[data-create-record-dialog="quotes"]').getByRole('heading')
        ).toHaveText('New quote record')
        await page.keyboard.press('Escape')
      })

      await test.step('APP-PAGES-RECORD-DRAWER-CHROME-003: the served skeleton carries the name', async () => {
        const html = await (await page.request.get(`/quotes?record=${ids().signed}`)).text()
        expect(html).toMatch(/data-island="record-drawer"[\s\S]*?aria-label="DV-2026-0142"/)
      })

      await test.step('APP-PAGES-RECORD-DRAWER-CHROME-004: the fields are one list in declared order', async () => {
        const drawer = await openQuote(page, ids().signed, 'DV-2026-0142')
        const details = await drawer.getByRole('tabpanel', { name: 'Details' }).innerText()
        expect(details.indexOf('Amount')).toBeLessThan(details.indexOf('Reference'))
        expect(details.indexOf('Reference')).toBeLessThan(details.indexOf('Changed by'))
      })

      await test.step('APP-PAGES-RECORD-DRAWER-CHROME-005: the footer says who changed it last', async () => {
        await page.request.patch(`/api/tables/quotes/records/${ids().signed}`, {
          data: { fields: { status: 'Signed' } },
        })
        const drawer = await openQuote(page, ids().signed, 'DV-2026-0142')
        await expect(drawer.getByText(/^Edited .+ by Camille Martin$/)).toBeVisible()
        await expect(drawer.getByRole('button', { name: 'Save' })).toBeVisible()
      })

      await test.step('APP-PAGES-RECORD-DRAWER-CHROME-013: one Close, in the header; the footer offers Discard changes only once a field is edited, and it drops the edit', async () => {
        const drawer = page.getByRole('dialog', { name: 'DV-2026-0142' })
        await expect(drawer.getByRole('button', { name: 'Close', exact: true })).toHaveCount(1)
        await expect(footerDismiss(drawer)).toHaveCount(0)
        await drawer.getByRole('textbox', { name: 'Contact' }).fill('Sophie Lefèvre')
        await expect(footerDismiss(drawer)).toHaveText('Discard changes')
        await footerDismiss(drawer).click()
        await expect(drawer).toBeHidden()
        const quote = await page.request.get(`/api/tables/quotes/records/${ids().signed}`)
        expect(((await quote.json()) as { fields: { contact: string } }).fields.contact).toBe(
          'Julien Lefèvre'
        )
        await openQuote(page, ids().signed, 'DV-2026-0142')
      })

      await test.step('APP-PAGES-RECORD-DRAWER-CHROME-009: other tables pointing here are listed under Linked from', async () => {
        const drawer = page.getByRole('dialog', { name: 'DV-2026-0142' })
        await expect(
          drawer.getByRole('region', { name: 'Site visits' }).getByRole('heading')
        ).toHaveText(/Site visits\s*6/)
        await expect(drawer.getByRole('region', { name: 'Clients' })).toHaveCount(0)
      })

      await test.step('APP-PAGES-RECORD-DRAWER-CHROME-010: a linked record opens stacked, and Back returns', async () => {
        await page
          .getByRole('dialog', { name: 'DV-2026-0142' })
          .getByRole('region', { name: 'Site visits' })
          .getByRole('button', { name: 'Oct 21 · measure' })
          .click()
        await page
          .getByRole('dialog', { name: 'Oct 21 · measure' })
          .getByRole('button', { name: 'Back to DV-2026-0142' })
          .click()
        await expect(page.getByRole('dialog', { name: 'DV-2026-0142' })).toBeVisible()
      })

      await test.step('APP-PAGES-RECORD-DRAWER-CHROME-006: Copy link, the first item of More actions, copies the record’s address', async () => {
        const drawer = page.getByRole('dialog', { name: 'DV-2026-0142' })
        await expect(drawer.getByRole('button', { name: 'Copy link', exact: true })).toHaveCount(0)
        await drawer.getByRole('button', { name: 'More actions', exact: true }).click()
        const first = page.getByRole('menuitem').first()
        await expect(first).toHaveText('Copy link')
        await first.click()
        const copied = await page.evaluate(() => navigator.clipboard.readText())
        expect(copied).toContain(`/quotes?record=${ids().signed}`)
      })

      await test.step('APP-PAGES-RECORD-DRAWER-CHROME-012: the header holds Previous, Next, More actions and Close as one row of square icon buttons', async () => {
        await page.goto('/quote-desk')
        await page.getByRole('row', { name: /DV-2026-0142/ }).click()
        const sheet = page.getByRole('dialog', { name: 'DV-2026-0142' })
        await expect(sheet.getByRole('spinbutton', { name: 'Amount' })).not.toHaveValue('')
        const controls = await headerControls(sheet, ['Previous', 'Next', 'More actions', 'Close'])
        for (const { name, text, icon, box } of controls) {
          expect(text, `${name} shows a word`).toBe('')
          expect(icon, `${name} draws no icon`).toBe(true)
          expect(
            Math.abs((box?.width ?? 0) - (box?.height ?? 0)),
            `${name} square`
          ).toBeLessThanOrEqual(1)
        }
        const tops = controls.map(({ box }) => box?.y ?? Number.NaN)
        expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(2)
        const lefts = controls.map(({ box }) => box?.x ?? Number.NaN)
        expect(lefts).toEqual([...lefts].sort((a, b) => a - b))
      })

      await test.step('APP-PAGES-RECORD-DRAWER-CHROME-019: an edited sheet asks « Discard changes? » before Escape or Next lets the edit go; a sheet holding none closes at once', async () => {
        const sheet = page.getByRole('dialog', { name: 'DV-2026-0142' })
        const contact = sheet.getByRole('textbox', { name: 'Contact' })
        const question = page.getByRole('alertdialog', { name: 'Discard changes?' })
        await contact.fill('Sophie Lefèvre')
        await page.keyboard.press('Escape')
        await expect(question).toBeVisible()
        await question.getByRole('button', { name: 'Keep editing' }).click()
        await expect(contact).toHaveValue('Sophie Lefèvre')
        await sheet.getByRole('button', { name: 'Next', exact: true }).click()
        await question.getByRole('button', { name: 'Discard', exact: true }).click()
        await expect(page.getByRole('dialog', { name: 'DV-2026-0142' })).toHaveCount(0)
        await expect(page.getByRole('dialog')).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(page.getByRole('dialog')).toHaveCount(0)
        await expect(question).toHaveCount(0)
        await page.getByRole('row', { name: /DV-2026-0142/ }).click()
        await expect(sheet.getByRole('textbox', { name: 'Contact' })).toHaveValue('Julien Lefèvre')
      })

      await test.step('APP-PAGES-RECORD-DRAWER-CHROME-007: More actions exports and deletes, never duplicates', async () => {
        const drawer = page.getByRole('dialog', { name: 'DV-2026-0142' })
        await drawer.getByRole('button', { name: 'More actions' }).click()
        await expect(page.getByRole('menuitem', { name: /Duplicate/ })).toHaveCount(0)
        const download = page.waitForEvent('download')
        await page.getByRole('menuitem', { name: 'Export as CSV' }).click()
        expect((await download).suggestedFilename()).toMatch(/\.csv$/)
        await drawer.getByRole('button', { name: 'More actions' }).click()
        await page.getByRole('menuitem', { name: 'Delete' }).click()
        await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click()
        await expect(drawer).toBeHidden()
      })

      await test.step('APP-PAGES-RECORD-DRAWER-CHROME-018: Export as CSV writes each cell as every other CSV export does', async () => {
        const credit = await create(page, 'quotes', {
          amount: -150,
          reference: 'AV-2026-0007',
          contact: '=2+3',
          status: 'Draft',
        })
        const drawer = await openQuote(page, credit, 'AV-2026-0007')
        await drawer.getByRole('button', { name: 'More actions' }).click()
        const download = page.waitForEvent('download')
        await page.getByRole('menuitem', { name: 'Export as CSV' }).click()
        const lines = (await readFile(await (await download).path(), 'utf-8')).trim().split(/\r?\n/)
        const header = lines[0]!.split(',')
        const cells = lines[1]!.split(',')
        expect(cells[header.indexOf('Contact')]).toBe("'=2+3")
        expect(cells[header.indexOf('Reference')]).toBe('AV-2026-0007')
        expect(cells[header.indexOf('Amount')]).toBe('-150')
      })

      await test.step('APP-PAGES-RECORD-DRAWER-CHROME-020: a create sheet asks « Discard changes? » once a value is typed; Discard creates nothing, Save asks nothing', async () => {
        const countQuotes = async (): Promise<number> => {
          const listed = await page.request.get('/api/tables/quotes/records')
          return ((await listed.json()) as { records: readonly unknown[] }).records.length
        }
        const before = await countQuotes()
        const question = page.getByRole('alertdialog', { name: 'Discard changes?' })
        const createSheet = page.getByRole('dialog', { name: 'New quote', exact: true })
        const reference = createSheet.getByRole('textbox', { name: 'Reference' })
        const contact = createSheet.getByRole('textbox', { name: 'Contact' })
        await page.goto('/quotes?record=new')
        await expect(reference).toHaveValue('')
        await page.keyboard.press('Escape')
        await expect(createSheet).toBeHidden()
        await expect(question).toHaveCount(0)
        await page.goto('/quotes?record=new')
        await reference.fill('DV-2026-0157')
        await contact.fill('Inès Moreau')
        await page.keyboard.press('Escape')
        await expect(question).toBeVisible()
        await question.getByRole('button', { name: 'Keep editing' }).click()
        await expect(question).toHaveCount(0)
        await expect(reference).toHaveValue('DV-2026-0157')
        await expect(contact).toHaveValue('Inès Moreau')
        await page.mouse.click(8, 400)
        await expect(question).toBeVisible()
        await question.getByRole('button', { name: 'Keep editing' }).click()
        await expect(reference).toHaveValue('DV-2026-0157')
        await createSheet.getByRole('button', { name: 'Close', exact: true }).click()
        await expect(question).toBeVisible()
        await question.getByRole('button', { name: 'Keep editing' }).click()
        await expect(contact).toHaveValue('Inès Moreau')
        await createSheet.getByRole('button', { name: 'Close', exact: true }).click()
        await question.getByRole('button', { name: 'Discard', exact: true }).click()
        await expect(createSheet).toBeHidden()
        expect(await countQuotes()).toBe(before)
        await page.goto('/quotes?record=new')
        await reference.fill('DV-2026-0158')
        await reference.fill('')
        await page.keyboard.press('Escape')
        await expect(createSheet).toBeHidden()
        await expect(question).toHaveCount(0)
        await page.goto('/quotes?record=new')
        await reference.fill('DV-2026-0159')
        await contact.fill('Bastien Girard')
        await createSheet.getByRole('button', { name: 'Save', exact: true }).click()
        await expect(createSheet).toBeHidden()
        await expect(question).toHaveCount(0)
        await expect.poll(countQuotes).toBe(before + 1)
      })

      await test.step('APP-PAGES-RECORD-DRAWER-CHROME-008: a reader who may not delete is offered no Delete', async () => {
        await createAuthenticatedMember(MEMBER)
        const drawer = await openQuote(page, ids().unreferenced, 'Mairie de Valbrume')
        await drawer.getByRole('button', { name: 'More actions' }).click()
        await expect(page.getByRole('menuitem', { name: 'Delete' })).toHaveCount(0)
      })

      await test.step('APP-PAGES-RECORD-DRAWER-CHROME-014: a member of the group the table lets delete and edit is offered Delete and Save', async () => {
        await startServerWithSchema(closersApp, { freshDatabase: true })
        await createAuthenticatedAdmin(ADMIN)
        const quote = await create(page, 'quotes', {
          amount: 12_480,
          reference: 'DV-2026-0142',
          contact: 'Julien Lefèvre',
          status: 'Sent',
        })
        const { user: lucas } = await createAuthenticatedMember(MEMBER)
        await signIn(ADMIN)
        const teams = (await (await request.get('/api/auth/organization/list-teams')).json()) as {
          readonly teams: readonly { readonly id: string; readonly name: string }[]
        }
        const added = await request.post('/api/auth/organization/add-team-member', {
          data: {
            teamId: teams.teams.find((team) => team.name === 'closers')?.id,
            userId: lucas.id,
          },
        })
        expect(added.status()).toBe(200)
        await signIn(MEMBER)
        const drawer = await openQuote(page, quote, 'DV-2026-0142')
        await drawer.getByRole('button', { name: 'More actions' }).click()
        await expect(page.getByRole('menuitem', { name: 'Delete' })).toBeVisible()
        await page.keyboard.press('Escape')
        await drawer.getByRole('spinbutton', { name: 'Amount' }).fill('12600')
        await expect(drawer.getByRole('button', { name: 'Save', exact: true })).toBeEnabled()
        expect((await page.request.delete(`/api/tables/quotes/records/${quote}`)).ok()).toBe(true)
      })

      await test.step('APP-PAGES-RECORD-DRAWER-CHROME-015: a reader under field rules opens the sheet, "Linked from" lists only what she may read', async () => {
        await startServerWithSchema(fieldRulesApp, { freshDatabase: true })
        await createAuthenticatedAdmin(ADMIN)
        const quote = await create(page, 'quotes', {
          amount: 12_480,
          notes: 'Client wants the island 10 cm lower.',
          reference: 'DV-2026-0142',
          contact: 'Julien Lefèvre',
          status: 'Sent',
        })
        await create(page, 'site_visits', { label: 'Oct 21 · measure', quote })
        await create(page, 'site_visits', { label: 'Oct 28 · fit', quote })
        await create(page, 'invoices', { invoice_number: 'FA-2026-0388', quote })
        await create(page, 'payers', {
          email: 'compta@lefevre-cuisines.example',
          name: 'Hélène Dumas',
          quote,
        })
        await createAuthenticatedViewer({
          email: 'ines@atelier-nord.example',
          password: 'InesNord1234!',
          name: 'Inès Garnier',
        })
        const errors: string[] = []
        page.on('pageerror', (error) => errors.push(error.message))
        await page.goto(`/quotes?record=${quote}`)
        const drawer = page.getByRole('dialog', { name: 'DV-2026-0142' })
        await expect(drawer.getByRole('spinbutton', { name: 'Amount' })).toHaveValue('12480')
        expect(errors).toEqual([])
        const visits = drawer.getByRole('region', { name: 'Site visits' })
        await expect(visits.getByRole('heading')).toHaveText(/Site visits\s*2/)
        await expect(
          drawer
            .getByRole('region', { name: 'Payers' })
            .getByRole('button', { name: 'compta@lefevre-cuisines.example' })
        ).toBeVisible()
        await expect(drawer.getByRole('region', { name: 'Invoices' })).toHaveCount(0)
        const html = await page.content()
        expect(html).not.toContain('invoice_number')
        expect(html).not.toContain('FA-2026-0388')
        expect(html).not.toContain('Hélène Dumas')
        expect(html).not.toContain('Client wants the island')
      })

      await test.step("APP-PAGES-RECORD-DRAWER-CHROME-016: a reader under field rules sees each value she may read, the record's title and each linked record once", async () => {
        await startServerWithSchema(orderDeskApp, { freshDatabase: true })
        await createAuthenticatedAdmin(ADMIN)
        const buyer = await create(page, 'buyers', {
          email: 'orders@paperbarn.example',
          name: 'Paper Barn buying desk',
        })
        const order = await create(page, 'orders', {
          order_ref: 'BC-1034',
          customer_email: 'restock@paperbarn.example',
          items: 36,
          notes: 'Wholesale restock before the autumn fair.',
          buyer,
        })
        await create(page, 'order_lines', { sku: 'NB-A5-DOT', qty: 24, of_order: order })
        await create(page, 'order_lines', { sku: 'CARD-KRAFT-10', qty: 12, of_order: order })
        await createAuthenticatedViewer({
          email: 'noa@birchandco.example',
          password: 'NoaBirch1234!',
          name: 'Noa Levi',
        })
        await page.goto(`/orders?record=${order}`)
        const drawer = page.getByRole('dialog', { name: 'BC-1034' })
        await expect(drawer.getByText('restock@paperbarn.example')).toBeVisible()
        await expect(drawer.getByText('36', { exact: true })).toBeVisible()
        await expect(drawer.getByText('orders@paperbarn.example')).toBeVisible()
        const lines = drawer.getByRole('region', { name: 'Order lines' })
        await expect(lines.getByRole('heading')).toHaveText(/Order lines\s*2/)
        await expect(lines.getByRole('button', { name: 'NB-A5-DOT' })).toHaveCount(1)
        await expect(lines.getByRole('button', { name: 'CARD-KRAFT-10' })).toHaveCount(1)
        expect(await page.content()).not.toContain('Paper Barn buying desk')
      })

      await test.step('APP-PAGES-RECORD-DRAWER-CHROME-017: a record sheet takes the width its drawerSize names, and keeps 512px with none', async () => {
        await startServerWithSchema(
          {
            ...quotesApp,
            pages: [...quotesApp.pages, sizedPage('sm'), sizedPage('lg'), sizedPage('full')],
          },
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin(ADMIN)
        const quote = await create(page, 'quotes', {
          amount: 12_480,
          reference: 'DV-2026-0142',
          contact: 'Julien Lefèvre',
          status: 'Sent',
        })
        await page.setViewportSize({ width: 1280, height: 800 })
        const widthAt = async (path: string): Promise<number> => {
          await page.goto(`${path}?record=${quote}`)
          const sheet = page.getByRole('dialog', { name: 'DV-2026-0142' })
          await expect(sheet.getByRole('spinbutton', { name: 'Amount' })).not.toHaveValue('')
          return Math.round((await sheet.boundingBox())?.width ?? 0)
        }
        expect(await widthAt('/quotes')).toBe(512)
        expect(await widthAt('/quotes-sm'), 'drawerSize sm').toBe(256)
        expect(await widthAt('/quotes-lg'), 'drawerSize lg').toBe(512)
        expect(await widthAt('/quotes-full'), 'drawerSize full').toBe(1280)
      })
    }
  )
})
