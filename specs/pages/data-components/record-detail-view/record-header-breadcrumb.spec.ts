/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { emptyAppTables, expect, test } from '@/specs/fixtures'
import type { ServerFixtures } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Record Header with Breadcrumb
 *
 * Source: docs/user-stories/as-developer/pages/data-components/record-detail-view.md
 * User Story: US-PAGES-DATA-COMPONENTS-RECORD-DETAIL-VIEW-002
 */

/** A contact page drawing its record's two system timestamps, and a declared date, as dates. */
const contactDatesApp = {
  name: 'contact-dates',
  tables: [
    {
      name: 'acquaintances',
      fields: [
        { name: 'name', type: 'single-line-text' as const },
        { name: 'met_on', type: 'date' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  pages: [
    {
      name: 'contact-detail',
      path: '/acquaintances/:id',
      collection: { table: 'acquaintances', slugField: 'id' },
      meta: { lang: 'en-GB', title: 'Contact', description: 'Contact detail' },
      components: [
        {
          type: 'record-field',
          format: 'long-date' as const,
          props: { field: 'met_on', 'data-testid': 'met-on' },
        },
        {
          type: 'record-field',
          format: 'long-date' as const,
          props: { field: 'createdAt', 'data-testid': 'created-at' },
        },
        {
          type: 'record-field',
          format: 'long-date' as const,
          props: { field: 'updatedAt', 'data-testid': 'updated-at' },
        },
      ],
    },
  ],
}

/** An ISO 8601 instant, as the records API spells it. */
const ISO_INSTANT = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/

test.describe('US-PAGES-DATA-COMPONENTS-RECORD-DETAIL-VIEW-002: Record Header with Breadcrumb', () => {
  test(
    'APP-PAGES-RECORD-DETAIL-006: header shows primary field value, status badge, and action buttons',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: A record detail page with header components showing key fields and actions
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'contacts',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'email', type: 'email' },
              {
                name: 'status',
                type: 'single-select',
                options: ['active', 'inactive', 'lead'],
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'contact-detail',
            path: '/contacts/:id',
            collection: { table: 'contacts', slugField: 'id' },
            meta: { lang: 'en-US', title: 'Contact', description: 'Contact detail' },
            components: [
              {
                type: 'container',
                element: 'section',
                props: { id: 'record-header', className: 'flex items-center gap-4 mb-8' },
                children: [
                  {
                    type: 'container',
                    children: [
                      {
                        type: 'text',
                        element: 'h2',
                        props: { id: 'contact-name' },
                        content: '$record.name',
                      },
                      {
                        type: 'badge',
                        props: { id: 'contact-status' },
                        content: '$record.status',
                      },
                    ],
                  },
                  {
                    type: 'container',
                    props: { className: 'ml-auto flex gap-2' },
                    children: [
                      {
                        type: 'button',
                        label: 'Edit',
                        action: {
                          type: 'navigate',
                          path: '/contacts/$record.id/edit',
                        },
                      },
                      {
                        type: 'button',
                        label: 'Delete',
                        confirm: 'Delete $record.name?',
                        action: {
                          type: 'crud',
                          operation: 'delete',
                          table: 'contacts',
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

      await executeQuery([
        "INSERT INTO contacts (name, email, status) VALUES ('Diana Prince', 'diana@example.com', 'active')",
      ])

      // WHEN: The header renders
      await page.goto('/contacts/1')

      // THEN: It shows the record's primary field value, status badge, and action buttons
      await expect(page.locator('#contact-name')).toContainText('Diana Prince')
      await expect(page.locator('#contact-status')).toContainText('active')
      await expect(page.getByRole('button', { name: 'Edit' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Delete' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-RECORD-DETAIL-007: breadcrumb link navigates back to list page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: Breadcrumb navigation composed from link and span components
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'contacts',
            fields: [{ name: 'name', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'contacts-list',
            path: '/contacts',
            meta: { lang: 'en-US', title: 'Contacts', description: 'All contacts' },
            components: [
              { type: 'text', element: 'h2', props: { id: 'list-title' }, content: 'All Contacts' },
            ],
          },
          {
            name: 'contact-detail',
            path: '/contacts/:id',
            collection: { table: 'contacts', slugField: 'id' },
            meta: { lang: 'en-US', title: 'Contact', description: 'Contact detail' },
            components: [
              {
                type: 'container',
                element: 'nav',
                props: { id: 'breadcrumb', className: 'text-sm text-muted-foreground mb-4' },
                children: [
                  { type: 'link', props: { href: '/contacts' }, content: 'Contacts' },
                  { type: 'text', element: 'span', content: ' / ' },
                  { type: 'text', element: 'span', content: '$record.name' },
                ],
              },
              {
                type: 'text',
                element: 'h2',
                props: { id: 'contact-name' },
                content: '$record.name',
              },
            ],
          },
        ],
      })

      await executeQuery(["INSERT INTO contacts (name) VALUES ('Frank Castle')"])

      // WHEN: The user clicks the parent breadcrumb link
      await page.goto('/contacts/1')
      await expect(page.locator('#breadcrumb')).toContainText('Contacts / Frank Castle')
      await page.getByRole('link', { name: 'Contacts' }).click()

      // THEN: They navigate back to the list page
      await expect(page).toHaveURL('/contacts')
      await expect(page.locator('#list-title')).toContainText('All Contacts')
    }
  )

  test(
    'APP-PAGES-RECORD-DETAIL-008: header displays avatar image from $record.avatar',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: A record header with an image component referencing $record.avatar
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'contacts',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'avatar', type: 'url' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'contact-detail',
            path: '/contacts/:id',
            collection: { table: 'contacts', slugField: 'id' },
            meta: { lang: 'en-US', title: 'Contact', description: 'Contact detail' },
            components: [
              {
                type: 'container',
                element: 'section',
                props: { id: 'record-header', className: 'flex items-center gap-4' },
                children: [
                  {
                    type: 'image',
                    props: {
                      src: '$record.avatar',
                      alt: '$record.name',
                      className: 'w-16 h-16 rounded-full',
                    },
                  },
                  {
                    type: 'text',
                    element: 'h2',
                    props: { id: 'contact-name' },
                    content: '$record.name',
                  },
                ],
              },
            ],
          },
        ],
      })

      await executeQuery([
        "INSERT INTO contacts (name, avatar) VALUES ('Grace Hopper', 'https://example.com/avatar/grace.jpg')",
      ])

      // WHEN: The record has an avatar field value
      await page.goto('/contacts/1')

      // THEN: The header displays the avatar image alongside the title
      const avatarImage = page.locator('#record-header img')
      await expect(avatarImage).toBeVisible()
      await expect(avatarImage).toHaveAttribute('src', 'https://example.com/avatar/grace.jpg')
      await expect(avatarImage).toHaveAttribute('alt', 'Grace Hopper')
      await expect(page.locator('#contact-name')).toContainText('Grace Hopper')
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying record header and breadcrumb workflow
  // Generated from 3 @spec tests
  // ============================================================================

  test(
    'APP-PAGES-RECORD-DETAIL-HEADER-REGRESSION: user can complete full record header workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      await test.step('Setup: Start server with header and breadcrumb components', async () => {
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              name: 'contacts',
              fields: [
                { name: 'name', type: 'single-line-text' },
                { name: 'email', type: 'email' },
                {
                  name: 'status',
                  type: 'single-select',
                  options: ['active', 'inactive', 'lead'],
                },
                { name: 'avatar', type: 'url' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          pages: [
            {
              name: 'contacts-list',
              path: '/contacts',
              meta: { lang: 'en-US', title: 'Contacts', description: 'All contacts' },
              components: [
                {
                  type: 'text',
                  element: 'h2',
                  props: { id: 'list-title' },
                  content: 'All Contacts',
                },
              ],
            },
            {
              name: 'contact-detail',
              path: '/contacts/:id',
              collection: { table: 'contacts', slugField: 'id' },
              meta: { lang: 'en-US', title: 'Contact', description: 'Contact detail' },
              components: [
                {
                  type: 'container',
                  element: 'nav',
                  props: { id: 'breadcrumb' },
                  children: [
                    { type: 'link', props: { href: '/contacts' }, content: 'Contacts' },
                    { type: 'text', element: 'span', content: ' / ' },
                    { type: 'text', element: 'span', content: '$record.name' },
                  ],
                },
                {
                  type: 'container',
                  element: 'section',
                  props: { id: 'record-header', className: 'flex items-center gap-4 mb-8' },
                  children: [
                    {
                      type: 'image',
                      props: {
                        src: '$record.avatar',
                        alt: '$record.name',
                        className: 'w-16 h-16 rounded-full',
                      },
                    },
                    {
                      type: 'container',
                      children: [
                        {
                          type: 'text',
                          element: 'h2',
                          props: { id: 'contact-name' },
                          content: '$record.name',
                        },
                        {
                          type: 'badge',
                          props: { id: 'contact-status' },
                          content: '$record.status',
                        },
                      ],
                    },
                    {
                      type: 'container',
                      props: { className: 'ml-auto flex gap-2' },
                      children: [
                        {
                          type: 'button',
                          label: 'Edit',
                          action: { type: 'navigate', path: '/contacts/$record.id/edit' },
                        },
                        {
                          type: 'button',
                          label: 'Delete',
                          confirm: 'Delete $record.name?',
                          action: { type: 'crud', operation: 'delete', table: 'contacts' },
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        })

        await executeQuery([
          "INSERT INTO contacts (name, email, status, avatar) VALUES ('Diana Prince', 'diana@example.com', 'active', 'https://example.com/avatar/diana.jpg')",
        ])
      })

      await test.step('APP-PAGES-RECORD-DETAIL-006: Header shows primary field, badge, and buttons', async () => {
        await page.goto('/contacts/1')
        await expect(page.locator('#contact-name')).toContainText('Diana Prince')
        await expect(page.locator('#contact-status')).toContainText('active')
        await expect(page.getByRole('button', { name: 'Edit' })).toBeVisible()
        await expect(page.getByRole('button', { name: 'Delete' })).toBeVisible()
      })

      await test.step('APP-PAGES-RECORD-DETAIL-007: Breadcrumb link navigates to list', async () => {
        await page.goto('/contacts/1')
        await page.getByRole('link', { name: 'Contacts' }).click()
        await expect(page).toHaveURL('/contacts')
        await expect(page.locator('#list-title')).toContainText('All Contacts')
      })

      await test.step('APP-PAGES-RECORD-DETAIL-008: Avatar image displayed from $record.avatar', async () => {
        await page.goto('/contacts/1')
        const avatarImage = page.locator('#record-header img')
        await expect(avatarImage).toBeVisible()
        await expect(avatarImage).toHaveAttribute('src', 'https://example.com/avatar/diana.jpg')
      })

      await test.step('APP-PAGES-RECORD-DETAIL-032: createdAt and updatedAt print as long dates', async () => {
        await emptyAppTables(executeQuery)
        await startServerWithSchema(contactDatesApp)
        await executeQuery(
          "INSERT INTO acquaintances (id, name, met_on) VALUES (100, 'Léa Fournier', '2026-03-14')"
        )
        await page.goto('/acquaintances/100')
        await expect(page.getByTestId('created-at')).not.toHaveText(ISO_INSTANT)
        await expect(page.getByTestId('created-at')).toContainText(
          String(new Date().getUTCFullYear())
        )
      })

      await test.step('APP-PAGES-RECORD-DETAIL-TIMESTAMPS-REGRESSION: a reader sees when a record was created and changed as dates', async () => {
        await expect(page.getByTestId('updated-at')).not.toHaveText(ISO_INSTANT)
        await expect(page.getByTestId('updated-at')).not.toHaveText('')
      })

      // story 2: the record names its page
      await test.step('APP-PAGES-RECORD-DETAIL-TITLE-REGRESSION: a reader on an invoice page sees the invoice named in the tab and the trail', async () => {
        await startServerWithSchema(invoicePageApp, { freshDatabase: true })
        await executeQuery(SEED_INVOICE)
        await page.goto('/invoices/42')
      })

      await test.step('APP-PAGES-RECORD-DETAIL-037: the tab names the invoice', async () => {
        await expect(page).toHaveTitle('FAC-2026-0042 — Atelier Durand')
        await expect(page.locator('meta[name="description"]')).toHaveAttribute(
          'content',
          'Facture FAC-2026-0042'
        )
      })

      await test.step('APP-PAGES-RECORD-DETAIL-038: the trail names the client and the invoice', async () => {
        const trail = page.getByRole('navigation', { name: 'Fil d’Ariane' })
        await expect(trail.getByRole('link', { name: 'Atelier Durand' })).toBeVisible()
        await expect(trail.getByText('FAC-2026-0042')).toHaveAttribute('aria-current', 'page')
        await expect(trail).not.toContainText('$record')
      })

      await test.step('APP-PAGES-RECORD-DETAIL-040: a relationship crumb names the linked record, its href keeps the id', async () => {
        await startServerWithSchema(projectRequestsApp, { freshDatabase: true })
        await executeQuery([
          "INSERT INTO projects (id, name) VALUES (3, 'Atlas')",
          "INSERT INTO requests (id, title, project) VALUES (100, 'Rename the export', 3)",
        ])
        await page.goto('/requests/100')
        const trail = page.getByRole('navigation', { name: 'Breadcrumb' })
        const project = trail.getByRole('link', { name: 'Atlas', exact: true })
        await expect(project).toHaveAttribute('href', '/projects/3')
        await expect(trail.getByRole('link', { name: '3', exact: true })).toHaveCount(0)
      })
    }
  )
})

test.describe('US-PAGES-DATA-COMPONENTS-RECORD-DETAIL-VIEW-002: the record timestamps as dates', () => {
  test(
    "APP-PAGES-RECORD-DETAIL-032: a record-field formats the record's createdAt and updatedAt with its format, as it formats a declared date field",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a contact created today, met on 14 March 2026
      await startServerWithSchema(contactDatesApp)
      await executeQuery(
        "INSERT INTO acquaintances (id, name, met_on) VALUES (100, 'Léa Fournier', '2026-03-14')"
      )
      const now = new Date()
      const month = now.toLocaleString('en-GB', { month: 'long', timeZone: 'UTC' })
      const year = String(now.getUTCFullYear())

      // WHEN: her page is opened
      await page.goto('/acquaintances/100')

      // THEN (control): the declared date prints as a long date
      await expect(page.getByTestId('met-on')).toHaveText(/14 March 2026|March 14, 2026/)

      // AND: the two system timestamps print as long dates too, not as ISO instants
      for (const testid of ['created-at', 'updated-at']) {
        const stamp = page.getByTestId(testid)
        await expect(stamp).toContainText(month)
        await expect(stamp).toContainText(year)
        await expect(stamp).not.toHaveText(ISO_INSTANT)
      }
    }
  )
})

// ============================================================================
// `$record` in the page title and an enumerated trail
// (APP-PAGES-RECORD-DETAIL-037, -038)
//
// On a page bound to one record by `dataSource: { mode: single }`, the page's own `meta.title`, a
// derived breadcrumb's `currentLabel` and the labels of an ENUMERATED trail (`breadcrumbItems`)
// print `$record.name` as a `text` does, and as a collection page does.
// ============================================================================

/** An invoice page bound to its record by route param, titled by the record. */
const invoicePageApp = {
  name: 'invoice-desk',
  tables: [
    {
      name: 'invoices',
      fields: [
        { name: 'name', type: 'single-line-text' as const },
        { name: 'client', type: 'single-line-text' as const },
      ],
      permissions: { read: 'all' as const },
    },
  ],
  pages: [
    {
      name: 'invoices',
      path: '/invoices',
      meta: { lang: 'fr-FR', title: 'Factures', description: 'Toutes les factures' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'Factures' }],
    },
    {
      name: 'invoice',
      path: '/invoices/:id',
      meta: {
        lang: 'fr-FR',
        title: '$record.name — $record.client',
        description: 'Facture $record.name',
      },
      dataSource: { table: 'invoices', mode: 'single' as const, param: 'id' },
      components: [
        {
          type: 'breadcrumb' as const,
          breadcrumbItems: [
            { label: 'Factures', href: '/invoices' },
            { label: '$record.client', href: '/invoices' },
            { label: '$record.name' },
          ],
        },
        // CONTROL: the same token in page text.
        { type: 'text' as const, element: 'h1' as const, content: '$record.name' },
      ],
    },
  ],
}

const SEED_INVOICE =
  "INSERT INTO invoices (id, name, client) VALUES (42, 'FAC-2026-0042', 'Atelier Durand')"

type PageFixtures = Pick<ServerFixtures, 'startServerWithSchema' | 'executeQuery'> & {
  readonly page: Page
}

/** APP-PAGES-RECORD-DETAIL-037, shared by the @spec and the regression. */
const expectRecordInPageTitle = async ({
  page,
  startServerWithSchema,
  executeQuery,
}: PageFixtures) => {
  // GIVEN: invoice 42 and its page, titled `$record.name — $record.client`
  await startServerWithSchema(invoicePageApp)
  await executeQuery(SEED_INVOICE)

  // WHEN: the invoice page is opened
  await page.goto('/invoices/42')

  // THEN (control): the page text names the invoice
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('FAC-2026-0042')

  // AND: so does the tab, and the description, with no token left
  await expect(page).toHaveTitle('FAC-2026-0042 — Atelier Durand')
  await expect(page.locator('meta[name="description"]')).toHaveAttribute(
    'content',
    'Facture FAC-2026-0042'
  )
}

/** APP-PAGES-RECORD-DETAIL-038, shared by the @spec and the regression. */
const expectRecordInEnumeratedTrail = async ({
  page,
  startServerWithSchema,
  executeQuery,
}: PageFixtures) => {
  // GIVEN: the same page, whose enumerated trail ends in the client then the invoice
  await startServerWithSchema(invoicePageApp)
  await executeQuery(SEED_INVOICE)

  // WHEN: the invoice page is opened
  await page.goto('/invoices/42')

  // THEN: the trail reads Factures / Atelier Durand / FAC-2026-0042
  const trail = page.getByRole('navigation', { name: 'Fil d’Ariane' })
  await expect(trail.getByRole('link', { name: 'Factures' })).toHaveAttribute('href', '/invoices')
  await expect(trail.getByRole('link', { name: 'Atelier Durand' })).toBeVisible()
  await expect(trail.getByText('FAC-2026-0042')).toHaveAttribute('aria-current', 'page')

  // AND: no crumb prints the token
  await expect(trail).not.toContainText('$record')
}

test.describe('US-PAGES-DATA-COMPONENTS-RECORD-DETAIL-VIEW-002: the record names its page', () => {
  test(
    'APP-PAGES-RECORD-DETAIL-037: a page bound to one record prints the record in its title and description, as its text does',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a single-record page whose meta.title and meta.description quote the record
      // WHEN: the page is opened
      // THEN: the tab and the description read the record's values, not the tokens
      await expectRecordInPageTitle({ page, startServerWithSchema, executeQuery })
    }
  )

  test(
    'APP-PAGES-RECORD-DETAIL-038: an enumerated breadcrumb on a page bound to one record prints the record in its labels',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a single-record page whose breadcrumbItems labels quote the record
      // WHEN: the page is opened
      // THEN: each crumb reads the record's value, the last one current
      await expectRecordInEnumeratedTrail({ page, startServerWithSchema, executeQuery })
    }
  )
})

// ============================================================================
// A relationship in a crumb names the linked record (APP-PAGES-RECORD-DETAIL-040)
//
// A crumb label is read like the page's other prose: a relationship prints the linked record's
// display field, as a `description-list` entry beside it does, never the linked row's id.
// ============================================================================

/** A request page whose trail climbs through the request's project. */
const projectRequestsApp = {
  name: 'project-requests',
  tables: [
    {
      id: 1,
      name: 'projects',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
      permissions: { read: 'all' as const },
    },
    {
      id: 2,
      name: 'requests',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'project',
          type: 'relationship' as const,
          relatedTable: 'projects',
          relationType: 'many-to-one' as const,
          displayField: 'name',
        },
      ],
      permissions: { read: 'all' as const },
    },
  ],
  pages: [
    {
      name: 'request',
      path: '/requests/:id',
      meta: { lang: 'en-GB', title: 'Request', description: 'One request' },
      dataSource: { table: 'requests', mode: 'single' as const, param: 'id' },
      components: [
        {
          type: 'breadcrumb' as const,
          breadcrumbItems: [
            { label: 'Requests', href: '/requests' },
            { label: '$record.project', href: '/projects/$record.project' },
            { label: '$record.title' },
          ],
        },
        // CONTROL: the description list beside it names the project too.
        {
          type: 'description-list' as const,
          props: { 'aria-label': 'Request details' },
          items: [{ term: 'Project', field: 'project' }],
        },
      ],
    },
  ],
}

test.describe('US-PAGES-DATA-COMPONENTS-RECORD-DETAIL-VIEW-002: a crumb names a linked record', () => {
  test(
    'APP-PAGES-RECORD-DETAIL-040: an enumerated breadcrumb label naming a relationship prints the linked record’s display field, never its stored id, while its href keeps the id',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: request 100, "Rename the export", on the Atlas project (id 3)
      await startServerWithSchema(projectRequestsApp)
      await executeQuery([
        "INSERT INTO projects (id, name) VALUES (3, 'Atlas')",
        "INSERT INTO requests (id, title, project) VALUES (100, 'Rename the export', 3)",
      ])

      // WHEN: the request page is opened
      await page.goto('/requests/100')

      // THEN (control): the description list names the project
      await expect(page.locator('dl dd').first()).toHaveText('Atlas')

      // AND: the trail reads Requests / Atlas / Rename the export
      const trail = page.getByRole('navigation', { name: 'Breadcrumb' })
      await expect(trail.getByText('Rename the export')).toHaveAttribute('aria-current', 'page')
      const project = trail.getByRole('link', { name: 'Atlas', exact: true })
      await expect(project).toBeVisible()

      // AND: the crumb's address still carries the stored id
      await expect(project).toHaveAttribute('href', '/projects/3')

      // AND: no crumb prints the stored id as its label
      await expect(trail.getByRole('link', { name: '3', exact: true })).toHaveCount(0)
    }
  )
})
