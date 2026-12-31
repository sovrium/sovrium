/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { ServerFixtures } from '@/specs/fixtures/types'
import type { Page, Response } from '@playwright/test'

/**
 * Whether a response answers a write to contact 1: any request to its record
 * address that is not a read, by script or natively posted.
 */
const isWriteToContact = (response: Response): boolean =>
  response.request().method() !== 'GET' &&
  /^\/api\/tables\/contacts\/records\/1(\/update)?$/.test(new URL(response.url()).pathname)

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Record Detail Page Pattern
 *
 * Source: docs/user-stories/as-developer/pages/data-components/record-detail-view.md
 * User Story: US-PAGES-DATA-COMPONENTS-RECORD-DETAIL-VIEW-001
 */

test.describe('US-PAGES-DATA-COMPONENTS-RECORD-DETAIL-VIEW-001: Record Detail Page Pattern', () => {
  test(
    'APP-PAGES-RECORD-DETAIL-001: collection page with slugField renders record detail with $record variables',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: A collection page with slugField: id and $record.* variable bindings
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
            meta: {
              lang: 'en-US',
              title: '$record.name - Contacts',
              description: 'Contact detail',
            },
            components: [
              {
                type: 'container',
                element: 'section',
                props: { id: 'contact-header' },
                children: [
                  {
                    type: 'text',
                    element: 'h2',
                    props: { id: 'contact-name' },
                    content: '$record.name',
                  },
                  {
                    type: 'text',
                    element: 'p',
                    props: { id: 'contact-email' },
                    content: '$record.email',
                  },
                ],
              },
            ],
          },
        ],
      })

      await executeQuery([
        "INSERT INTO contacts (name, email, status) VALUES ('Alice Johnson', 'alice@example.com', 'active')",
      ])

      // WHEN: A user navigates to /contacts/1
      await page.goto('/contacts/1')

      // THEN: The page renders with $record.* variables populated from the matching record
      await expect(page.locator('#contact-header')).toBeVisible()
      await expect(page.locator('#contact-name')).toContainText('Alice Johnson')
      await expect(page.locator('#contact-email')).toContainText('alice@example.com')
    }
  )

  test(
    'APP-PAGES-RECORD-DETAIL-002: record detail page with tabs shows correct child components',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: A record detail page with tabs component containing Details, Deals, and History tabs
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'contacts',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'email', type: 'email' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            name: 'deals',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'contact_id', type: 'integer' },
              { name: 'amount', type: 'integer' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            name: 'activity_logs',
            fields: [
              { name: 'record_id', type: 'integer' },
              { name: 'action', type: 'single-line-text' },
              { name: 'description', type: 'single-line-text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'contact-detail',
            path: '/contacts/:id',
            collection: { table: 'contacts', slugField: 'id' },
            meta: { lang: 'en-US', title: 'Contact Detail', description: 'Contact detail' },
            components: [
              {
                type: 'text',
                element: 'h2',
                props: { id: 'contact-name' },
                content: '$record.name',
              },
              {
                type: 'tabs',
                // `panels[i]` names the tab that shows `children[i]`; every body here
                // is a component, so each panel takes a slot.
                panels: [{ label: 'Details' }, { label: 'Deals' }, { label: 'History' }],
                children: [
                  {
                    type: 'form',
                    dataSource: { table: 'contacts', mode: 'single', param: 'id' },
                  },
                  {
                    type: 'table',
                    dataSource: {
                      table: 'deals',
                      filter: [{ field: 'contact_id', operator: 'eq', value: '$record.id' }],
                    },
                    columns: [
                      { field: 'title', label: 'Deal' },
                      { field: 'amount', label: 'Amount' },
                    ],
                  },
                  {
                    type: 'table',
                    dataSource: {
                      table: 'activity_logs',
                      filter: [{ field: 'record_id', operator: 'eq', value: '$record.id' }],
                    },
                    columns: [
                      { field: 'action', label: 'Action' },
                      { field: 'description', label: 'Description' },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      })

      await executeQuery([
        "INSERT INTO contacts (name, email) VALUES ('Bob Smith', 'bob@example.com')",
      ])

      // WHEN: The page renders
      await page.goto('/contacts/1')

      // THEN: It shows tabs for Details, Deals, and History with correct child components
      await expect(page.getByRole('tab', { name: 'Details' })).toBeVisible()
      await expect(page.getByRole('tab', { name: 'Deals' })).toBeVisible()
      await expect(page.getByRole('tab', { name: 'History' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-RECORD-DETAIL-003: non-existent record returns 404 response',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A collection page with record detail pattern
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
            name: 'contact-detail',
            path: '/contacts/:id',
            collection: { table: 'contacts', slugField: 'id' },
            meta: { lang: 'en-US', title: 'Contact', description: 'Contact detail' },
            components: [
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

      // WHEN: A user navigates to a non-existent record
      const response = await page.goto('/contacts/99999')

      // THEN: The page returns a 404 response
      expect(response?.status()).toBe(404)
    }
  )

  test(
    'APP-PAGES-RECORD-DETAIL-004: table-bound form in Details tab allows inline editing and saves via Records API',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: A record detail page with a table-bound form in the Details tab (a `form` carrying a
      // `dataSource`)
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'contacts',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'email', type: 'email' },
              { name: 'phone', type: 'single-line-text' },
            ],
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
                type: 'form',
                dataSource: { table: 'contacts', mode: 'single', param: 'id' },
              },
            ],
          },
        ],
      })

      await createAuthenticatedAdmin({
        email: 'admin@example.com',
        password: 'SecurePass123!',
        name: 'Admin User',
      })

      await executeQuery([
        "INSERT INTO contacts (name, email, phone) VALUES ('Carol Davis', 'carol@example.com', '555-0101')",
      ])

      // WHEN: The user edits the name field in the form and saves
      await page.goto('/contacts/1')
      await page.getByLabel('Name').clear()
      await page.getByLabel('Name').fill('Carol D. Davis')
      // The save's answer is the "the write has landed" signal: the handler
      // commits the row BEFORE answering, and `click()` does not await the
      // write it starts, so without this the next line can read the row while
      // the write is still in flight (green on an idle machine, red on a
      // loaded CI runner). Armed before the click so the answer cannot be
      // missed. The wait names the record written, not the verb: the form
      // saves by script (`PATCH …/records/1`) and, without JavaScript, by a
      // native post (`POST …/records/1/update`, answered 302).
      const saved = page.waitForResponse(isWriteToContact)
      await page.getByRole('button', { name: 'Save' }).click()
      await saved

      // THEN: The record is updated via the Records API
      const result = await executeQuery('SELECT name FROM contacts WHERE id = 1')
      expect(result.rows[0].name).toBe('Carol D. Davis')
    }
  )

  test(
    'APP-PAGES-RECORD-DETAIL-005: field-level permissions hide or disable restricted fields in form',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: A collection page where field-level permissions restrict certain fields for members
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'contacts',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'email', type: 'email' },
              { name: 'notes', type: 'long-text' },
            ],
            permissions: {
              read: ['admin', 'member'],
              update: ['admin'],
            },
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
                type: 'form',
                dataSource: { table: 'contacts', mode: 'single', param: 'id' },
              },
            ],
          },
        ],
      })

      await createAuthenticatedMember({
        email: 'member@example.com',
        password: 'SecurePass123!',
        name: 'Member User',
      })

      await executeQuery([
        "INSERT INTO contacts (name, email, notes) VALUES ('Eve Brown', 'eve@example.com', 'VIP client')",
      ])

      // WHEN: A member navigates to the record detail page
      await page.goto('/contacts/1')

      // THEN: The form hides or disables fields that the member cannot write
      await expect(page.getByLabel('Name')).toBeDisabled()
      await expect(page.getByLabel('Email')).toBeDisabled()
    }
  )

  // On a page bound to one record, a button's path may read any field of the record, not only
  // `$record.id`.
  test(
    'APP-PAGES-RECORD-DETAIL-055: a navigate button placed straight on a page bound to one record leads where its path says, whichever field of the record the path reads, and one whose field is empty is drawn unavailable',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an order page whose buttons read the order's client and its reference
      // WHEN: the reader presses each, then opens an order with no client
      // THEN: each leads to its page, and the button that leads nowhere says so
      await expectPageRecordNavigates({ page, startServerWithSchema, executeQuery })
      // The workflow ends on its last assertion, repeated here as the spec's own.
      await expect(page).toHaveURL('/orders/2')
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying record detail page pattern workflow
  // Generated from 5 @spec tests
  // ============================================================================

  test(
    'APP-PAGES-RECORD-DETAIL-PATTERN-REGRESSION: user can complete full record detail page composition workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      await test.step('Setup: Start server with full record detail composition', async () => {
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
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
                { name: 'phone', type: 'single-line-text' },
              ],
              permissions: {
                read: ['admin', 'member'],
                update: ['admin'],
              },
            },
            {
              name: 'deals',
              fields: [
                { name: 'title', type: 'single-line-text' },
                { name: 'contact_id', type: 'integer' },
                { name: 'amount', type: 'integer' },
              ],
            },
            {
              name: 'activity_logs',
              fields: [
                { name: 'record_id', type: 'integer' },
                { name: 'action', type: 'single-line-text' },
                { name: 'description', type: 'single-line-text' },
              ],
            },
          ],
          pages: [
            {
              name: 'contact-detail',
              path: '/contacts/:id',
              collection: { table: 'contacts', slugField: 'id' },
              meta: {
                lang: 'en-US',
                title: '$record.name - Contacts',
                description: 'Contact detail',
              },
              components: [
                {
                  type: 'container',
                  element: 'section',
                  props: { id: 'contact-header' },
                  children: [
                    {
                      type: 'text',
                      element: 'h2',
                      props: { id: 'contact-name' },
                      content: '$record.name',
                    },
                    {
                      type: 'text',
                      element: 'p',
                      props: { id: 'contact-email' },
                      content: '$record.email',
                    },
                  ],
                },
                {
                  type: 'tabs',
                  // `panels[i]` names the tab that shows `children[i]`; every body here
                  // is a component, so each panel takes a slot.
                  panels: [{ label: 'Details' }, { label: 'Deals' }, { label: 'History' }],
                  children: [
                    {
                      type: 'form',
                      dataSource: { table: 'contacts', mode: 'single', param: 'id' },
                    },
                    {
                      type: 'table',
                      dataSource: {
                        table: 'deals',
                        filter: [{ field: 'contact_id', operator: 'eq', value: '$record.id' }],
                      },
                      columns: [
                        { field: 'title', label: 'Deal' },
                        { field: 'amount', label: 'Amount' },
                      ],
                    },
                    {
                      type: 'table',
                      dataSource: {
                        table: 'activity_logs',
                        filter: [{ field: 'record_id', operator: 'eq', value: '$record.id' }],
                      },
                      columns: [
                        { field: 'action', label: 'Action' },
                        { field: 'description', label: 'Description' },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        })

        await createAuthenticatedAdmin({
          email: 'admin@example.com',
          password: 'SecurePass123!',
          name: 'Admin User',
        })

        await executeQuery([
          "INSERT INTO contacts (name, email, status, phone) VALUES ('Alice Johnson', 'alice@example.com', 'active', '555-0100')",
        ])
      })

      await test.step('APP-PAGES-RECORD-DETAIL-001: Collection page renders with $record variables', async () => {
        await page.goto('/contacts/1')
        await expect(page.locator('#contact-header')).toBeVisible()
        await expect(page.locator('#contact-name')).toContainText('Alice Johnson')
        await expect(page.locator('#contact-email')).toContainText('alice@example.com')
      })

      await test.step('APP-PAGES-RECORD-DETAIL-002: Tabs show Details, Deals, History', async () => {
        await expect(page.getByRole('tab', { name: 'Details' })).toBeVisible()
        await expect(page.getByRole('tab', { name: 'Deals' })).toBeVisible()
        await expect(page.getByRole('tab', { name: 'History' })).toBeVisible()
      })

      await test.step('APP-PAGES-RECORD-DETAIL-003: Non-existent record returns 404', async () => {
        const response = await page.goto('/contacts/99999')
        expect(response?.status()).toBe(404)
      })

      await test.step('APP-PAGES-RECORD-DETAIL-004: Inline editing via the table-bound form saves record', async () => {
        await page.goto('/contacts/1')
        await page.getByLabel('Name').clear()
        await page.getByLabel('Name').fill('Alice J. Johnson')
        // Same wait as the @spec above: the save's answer is the signal that
        // the row is committed, and `click()` does not await it.
        const saved = page.waitForResponse(isWriteToContact)
        await page.getByRole('button', { name: 'Save' }).click()
        await saved
        const result = await executeQuery('SELECT name FROM contacts WHERE id = 1')
        expect(result.rows[0].name).toBe('Alice J. Johnson')
      })

      await test.step('APP-PAGES-RECORD-DETAIL-005: Field-level permissions restrict form fields', async () => {
        // Verified by dedicated spec test with member role
        await page.goto('/contacts/1')
        await expect(page.locator('#contact-name')).toBeVisible()
      })

      await test.step('APP-PAGES-RECORD-DETAIL-055: a navigate button placed straight on a page bound to one record reads any field of it, and an empty one is drawn unavailable', async () => {
        await expectPageRecordNavigates({ page, startServerWithSchema, executeQuery })
      })
    }
  )
})

/** Orders, their clients, and an order page whose buttons sit straight on it (-055). */
const orderPageApp = {
  name: 'orders-and-clients',
  tables: [
    {
      id: 1,
      name: 'clients',
      permissions: { read: 'all' as const },
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
    },
    {
      id: 2,
      name: 'orders',
      permissions: { read: 'all' as const },
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'reference', type: 'single-line-text' as const },
        {
          id: 3,
          name: 'client',
          type: 'relationship' as const,
          relatedTable: 'clients',
          relationType: 'many-to-one' as const,
          displayField: 'name',
        },
      ],
    },
  ],
  pages: [
    {
      name: 'order',
      path: '/orders/:id',
      dataSource: { table: 'orders', mode: 'single' as const, param: 'id' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: '$record.title' },
        {
          type: 'button' as const,
          content: 'Open the client',
          action: { type: 'navigate' as const, path: '/clients/$record.client' },
        },
        {
          type: 'container' as const,
          children: [
            {
              type: 'button' as const,
              content: 'Follow the parcel',
              action: { type: 'navigate' as const, path: '/parcels?order=$record.reference' },
            },
          ],
        },
        {
          type: 'button' as const,
          content: 'Print this order',
          action: { type: 'navigate' as const, path: '/orders/$record.id/print' },
        },
      ],
    },
    ...[
      { name: 'client', path: '/clients/:id', title: 'Client' },
      { name: 'parcels', path: '/parcels', title: 'Parcels' },
      { name: 'print', path: '/orders/:id/print', title: 'Order, to print' },
    ].map(({ name, path, title }) => ({
      name,
      path,
      components: [{ type: 'text' as const, element: 'h1' as const, content: title }],
    })),
  ],
}

/** APP-PAGES-RECORD-DETAIL-055, shared by the @spec and the regression. */
const expectPageRecordNavigates = async ({
  page,
  startServerWithSchema,
  executeQuery,
}: Pick<ServerFixtures, 'startServerWithSchema' | 'executeQuery'> & { readonly page: Page }) => {
  // GIVEN: an order of the third client, and an order with no client yet
  await startServerWithSchema(orderPageApp, { freshDatabase: true })
  await executeQuery([
    "INSERT INTO clients (id, name) VALUES (1, 'Moor Bakery'), (2, 'Quai Studio'), (3, 'Halden Print')",
    "INSERT INTO orders (id, title, reference, client) VALUES (1, 'Oak shelves', 'HP 7/24', 3), (2, 'Pine table', 'QS-8', NULL)",
  ])
  const press = async (name: string) => {
    await page.goto('/orders/1')
    await expect(page.getByRole('heading', { name: 'Oak shelves' })).toBeVisible()
    await page.getByRole('button', { name }).click()
  }

  // WHEN: the reader presses the button whose path reads the order's id
  await press('Print this order')
  // THEN (control): it leads to the order's own print page
  await expect(page).toHaveURL('/orders/1/print')

  // WHEN: she presses the one whose path reads the client
  await press('Open the client')
  // THEN: it leads to that client's page
  await expect(page).toHaveURL('/clients/3')

  // WHEN: she presses the one whose path reads the reference, placed in a container
  await press('Follow the parcel')
  // THEN: the reference reaches the page whole, as one value of the address
  await expect.poll(() => new URL(page.url()).searchParams.get('order')).toBe('HP 7/24')
  expect(new URL(page.url()).pathname).toBe('/parcels')

  // WHEN: she opens the order that has no client
  await page.goto('/orders/2')
  await expect(page.getByRole('heading', { name: 'Pine table' })).toBeVisible()
  // THEN: the button that has nowhere to lead is drawn unavailable, the others are not
  await expect(page.getByRole('button', { name: 'Open the client' })).toHaveAttribute(
    'aria-disabled',
    'true'
  )
  await expect(page.getByRole('button', { name: 'Follow the parcel' })).not.toHaveAttribute(
    'aria-disabled',
    'true'
  )
}
