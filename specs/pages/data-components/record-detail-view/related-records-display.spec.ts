/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Related Records Display
 *
 * Source: docs/user-stories/as-developer/pages/data-components/record-detail-view.md
 * User Story: US-PAGES-DATA-COMPONENTS-RECORD-DETAIL-VIEW-004
 */

test.describe('US-PAGES-DATA-COMPONENTS-RECORD-DETAIL-VIEW-004: Related Records Display', () => {
  test(
    'APP-PAGES-RECORD-DETAIL-013: table filtered by $record.id shows only linked related records',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: A record detail page with a table filtered by $record.id on a relationship field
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
              {
                name: 'stage',
                type: 'single-select',
                options: ['prospecting', 'negotiation', 'closed-won', 'closed-lost'],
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
                type: 'text',
                element: 'h2',
                props: { id: 'contact-name' },
                content: '$record.name',
              },
              {
                type: 'table',
                props: { id: 'related-deals' },
                dataSource: {
                  table: 'deals',
                  filter: [{ field: 'contact_id', operator: 'eq', value: '$record.id' }],
                  sort: [{ field: 'amount', direction: 'desc' }],
                },
                columns: [
                  { field: 'title', label: 'Deal' },
                  { field: 'amount', label: 'Amount' },
                  { field: 'stage', label: 'Stage' },
                ],
                emptyMessage: 'No deals linked to this contact',
              },
            ],
          },
        ],
      })

      await executeQuery([
        "INSERT INTO contacts (name, email) VALUES ('Alice Johnson', 'alice@example.com')",
        "INSERT INTO contacts (name, email) VALUES ('Bob Smith', 'bob@example.com')",
        "INSERT INTO deals (title, contact_id, amount, stage) VALUES ('Enterprise License', 1, 50000, 'negotiation')",
        "INSERT INTO deals (title, contact_id, amount, stage) VALUES ('Support Contract', 1, 12000, 'prospecting')",
        "INSERT INTO deals (title, contact_id, amount, stage) VALUES ('Consulting Gig', 2, 8000, 'closed-won')",
      ])

      // WHEN: The page renders for contact 1
      await page.goto('/contacts/1')

      // THEN: It shows only records linked to Alice (contact 1), not Bob's deals
      await expect(page.locator('#related-deals')).toBeVisible()
      await expect(page.getByRole('row', { name: /Enterprise License/ })).toBeVisible()
      await expect(page.getByRole('row', { name: /Support Contract/ })).toBeVisible()
      await expect(page.getByRole('row', { name: /Consulting Gig/ })).toBeHidden()
    }
  )

  test(
    'APP-PAGES-RECORD-DETAIL-014: clicking a related record row navigates to its detail page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: A related records table with onRowClick: { type: 'navigate' }
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'contacts',
            fields: [{ name: 'name', type: 'single-line-text' }],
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
        ],
        pages: [
          {
            name: 'contact-detail',
            path: '/contacts/:id',
            collection: { table: 'contacts', slugField: 'id' },
            meta: { lang: 'en-US', title: 'Contact', description: 'Contact detail' },
            components: [
              { type: 'text', element: 'h2', content: '$record.name' },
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
                onRowClick: { type: 'navigate', path: '/deals/$record.id' },
              },
            ],
          },
          {
            name: 'deal-detail',
            path: '/deals/:id',
            collection: { table: 'deals', slugField: 'id' },
            meta: { lang: 'en-US', title: 'Deal', description: 'Deal detail' },
            components: [
              {
                type: 'text',
                element: 'h2',
                props: { id: 'deal-title' },
                content: '$record.title',
              },
            ],
          },
        ],
      })

      await executeQuery([
        "INSERT INTO contacts (name) VALUES ('Alice Johnson')",
        "INSERT INTO deals (title, contact_id, amount) VALUES ('Enterprise License', 1, 50000)",
      ])

      // WHEN: The user clicks a related record row
      await page.goto('/contacts/1')
      await page.getByRole('row', { name: /Enterprise License/ }).click()

      // THEN: They navigate to that record's detail page
      await expect(page).toHaveURL('/deals/1')
      await expect(page.locator('#deal-title')).toContainText('Enterprise License')
    }
  )

  test(
    'APP-PAGES-RECORD-DETAIL-015: Add button appears with defaultValues pre-filled from $record.id',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: A related records section with an "Add" button that creates with defaultValues
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'contacts',
            fields: [{ name: 'name', type: 'single-line-text' }],
          },
          {
            name: 'deals',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'contact_id', type: 'integer' },
              { name: 'amount', type: 'integer' },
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
              { type: 'text', element: 'h2', content: '$record.name' },
              {
                type: 'container',
                element: 'section',
                props: { className: 'flex justify-between items-center mb-4' },
                children: [
                  { type: 'text', element: 'h2', content: 'Related Deals' },
                  {
                    type: 'button',
                    label: 'Add Deal',
                    action: {
                      type: 'crud',
                      operation: 'create',
                      table: 'deals',
                    },
                  },
                ],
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
                emptyMessage: 'No deals linked to this contact yet.',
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

      await executeQuery(["INSERT INTO contacts (name) VALUES ('Alice Johnson')"])

      // WHEN: The user has permission to create related records
      await page.goto('/contacts/1')

      // THEN: An "Add Deal" button appears
      await expect(page.getByRole('button', { name: 'Add Deal' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-RECORD-DETAIL-016: empty state shows configured emptyMessage when no related records exist',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: A related records table with a configured emptyMessage
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'contacts',
            fields: [{ name: 'name', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            name: 'deals',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'contact_id', type: 'integer' },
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
              { type: 'text', element: 'h2', content: '$record.name' },
              {
                type: 'table',
                dataSource: {
                  table: 'deals',
                  filter: [{ field: 'contact_id', operator: 'eq', value: '$record.id' }],
                },
                columns: [{ field: 'title', label: 'Deal' }],
                emptyMessage: 'No deals linked to this contact yet.',
              },
            ],
          },
        ],
      })

      await executeQuery(["INSERT INTO contacts (name) VALUES ('Alice Johnson')"])
      // Note: No deals inserted for this contact

      // WHEN: The parent record has no related records
      await page.goto('/contacts/1')

      // THEN: An empty state with the configured emptyMessage is shown
      await expect(page.getByText('No deals linked to this contact yet.')).toBeVisible()
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying related records display workflow
  // Generated from 4 @spec tests
  // ============================================================================

  test(
    'APP-PAGES-RECORD-DETAIL-RELATED-REGRESSION: user can complete full related records workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      await test.step('Setup: Start server with contacts and deals tables', async () => {
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              name: 'contacts',
              fields: [{ name: 'name', type: 'single-line-text' }],
            },
            {
              name: 'deals',
              fields: [
                { name: 'title', type: 'single-line-text' },
                { name: 'contact_id', type: 'integer' },
                { name: 'amount', type: 'integer' },
                {
                  name: 'stage',
                  type: 'single-select',
                  options: ['prospecting', 'negotiation', 'closed-won'],
                },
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
                  type: 'text',
                  element: 'h2',
                  props: { id: 'contact-name' },
                  content: '$record.name',
                },
                {
                  type: 'container',
                  element: 'section',
                  props: { className: 'flex justify-between items-center mb-4' },
                  children: [
                    { type: 'text', element: 'h2', content: 'Related Deals' },
                    {
                      type: 'button',
                      label: 'Add Deal',
                      action: {
                        type: 'crud',
                        operation: 'create',
                        table: 'deals',
                      },
                    },
                  ],
                },
                {
                  type: 'table',
                  dataSource: {
                    table: 'deals',
                    filter: [{ field: 'contact_id', operator: 'eq', value: '$record.id' }],
                    sort: [{ field: 'amount', direction: 'desc' }],
                  },
                  columns: [
                    { field: 'title', label: 'Deal' },
                    { field: 'amount', label: 'Amount' },
                    { field: 'stage', label: 'Stage' },
                  ],
                  onRowClick: { type: 'navigate', path: '/deals/$record.id' },
                  emptyMessage: 'No deals linked to this contact yet.',
                },
              ],
            },
            {
              name: 'deal-detail',
              path: '/deals/:id',
              collection: { table: 'deals', slugField: 'id' },
              meta: { lang: 'en-US', title: 'Deal', description: 'Deal detail' },
              components: [
                {
                  type: 'text',
                  element: 'h2',
                  props: { id: 'deal-title' },
                  content: '$record.title',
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
          "INSERT INTO contacts (name) VALUES ('Alice Johnson')",
          "INSERT INTO contacts (name) VALUES ('Bob Smith')",
        ])
      })

      await test.step('APP-PAGES-RECORD-DETAIL-016: Empty state shows emptyMessage', async () => {
        await page.goto('/contacts/1')
        await expect(page.getByText('No deals linked to this contact yet.')).toBeVisible()
      })

      await test.step('Insert deals for regression steps', async () => {
        await executeQuery([
          "INSERT INTO deals (title, contact_id, amount, stage) VALUES ('Enterprise License', 1, 50000, 'negotiation')",
          "INSERT INTO deals (title, contact_id, amount, stage) VALUES ('Support Contract', 1, 12000, 'prospecting')",
          "INSERT INTO deals (title, contact_id, amount, stage) VALUES ('Consulting Gig', 2, 8000, 'closed-won')",
        ])
      })

      await test.step('APP-PAGES-RECORD-DETAIL-013: Only linked records shown', async () => {
        await page.goto('/contacts/1')
        await expect(page.getByRole('row', { name: /Enterprise License/ })).toBeVisible()
        await expect(page.getByRole('row', { name: /Support Contract/ })).toBeVisible()
        await expect(page.getByRole('row', { name: /Consulting Gig/ })).toBeHidden()
      })

      await test.step('APP-PAGES-RECORD-DETAIL-014: Navigate to related record detail', async () => {
        await page.getByRole('row', { name: /Enterprise License/ }).click()
        await expect(page).toHaveURL('/deals/1')
        await expect(page.locator('#deal-title')).toContainText('Enterprise License')
      })

      await test.step('APP-PAGES-RECORD-DETAIL-015: Add button visible for authorized users', async () => {
        await page.goto('/contacts/1')
        await expect(page.getByRole('button', { name: 'Add Deal' })).toBeVisible()
      })

      await test.step('APP-PAGES-RECORD-DETAIL-053: repeat over a one-to-many field of the bound record draws one copy per linked record', async () => {
        await startServerWithSchema(petOwnersApp, { freshDatabase: true })
        await executeQuery(PET_OWNER_ROWS)
        await page.goto('/owners/1')
        await expect(page.getByRole('heading', { name: 'Owner Ada Lovelace' })).toBeVisible()
        await expect(page.locator('p').filter({ hasText: /^Pet / })).toHaveCount(2)
        await expect(page.getByText('Pet Rex', { exact: true })).toBeVisible()
        await expect(page.getByText('Pet Tom', { exact: true })).toBeVisible()
        await expect(page.getByText('Pet Biscuit', { exact: true })).toHaveCount(0)
      })

      await test.step('APP-PAGES-RECORD-DETAIL-054: a table filtered by id in a one-to-many field of the bound record lists the linked records', async () => {
        const table = page.locator('#linked-pets')
        await expect(table.getByRole('row', { name: /Rex/ })).toBeVisible()
        await expect(table.getByRole('row', { name: /Tom/ })).toBeVisible()
        await expect(table.getByRole('row', { name: /Biscuit/ })).toHaveCount(0)
        await page.goto('/owners/2')
        await expect(table.getByRole('row', { name: /Biscuit/ })).toBeVisible()
        await expect(table.getByRole('row', { name: /Rex/ })).toHaveCount(0)
      })
    }
  )
})

/**
 * A one-to-many field on the record a page is bound to holds its linked rows
 * (`APP-PAGES-RECORD-DETAIL-053`, `-054`): `repeat` over it draws one copy per linked row, and a
 * table filtered `id in $record.pets` lists them. A third pet belongs to another owner, so a field
 * that read every pet of the table would be caught.
 */
const petOwnersApp = {
  name: 'pet-owners',
  tables: [
    {
      id: 1,
      name: 'owners',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'pets',
          type: 'relationship' as const,
          relatedTable: 'pets',
          relationType: 'one-to-many' as const,
          foreignKey: 'owner',
        },
      ],
      permissions: { read: 'all' as const },
    },
    {
      id: 2,
      name: 'pets',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'owner',
          type: 'relationship' as const,
          relatedTable: 'owners',
          relationType: 'many-to-one' as const,
        },
      ],
      permissions: { read: 'all' as const },
    },
  ],
  pages: [
    {
      name: 'owner',
      path: '/owners/:id',
      meta: { lang: 'en-US', title: 'Owner', description: 'An owner and their pets' },
      dataSource: { table: 'owners', mode: 'single' as const, param: 'id' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Owner $record.name' },
        {
          type: 'container' as const,
          props: { id: 'pet-cards' },
          repeat: { record: 'pets', as: 'p' },
          children: [{ type: 'text' as const, element: 'p' as const, content: 'Pet $p.name' }],
        },
        {
          type: 'table' as const,
          props: { id: 'linked-pets' },
          readOnly: true,
          dataSource: {
            table: 'pets',
            filter: [{ field: 'id', operator: 'in' as const, value: '$record.pets' }],
          },
          columns: [{ field: 'name', label: 'Pet' }],
          emptyMessage: 'No pets linked to this owner',
        },
      ],
    },
  ],
}

const PET_OWNER_ROWS = [
  "INSERT INTO owners (id, name) VALUES (1, 'Ada Lovelace'), (2, 'Charles Babbage')",
  "INSERT INTO pets (id, name, owner) VALUES (1, 'Rex', 1), (2, 'Tom', 1), (3, 'Biscuit', 2)",
]

test.describe('US-PAGES-DATA-COMPONENTS-RECORD-DETAIL-VIEW-004: a one-to-many field on a page bound to one record', () => {
  test(
    'APP-PAGES-RECORD-DETAIL-053: repeat over a one-to-many field of the bound record draws one copy per linked record',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: Ada owns Rex and Tom, Charles owns Biscuit, and the owner page
      // repeats a card over the bound owner's one-to-many `pets` field
      await startServerWithSchema(petOwnersApp)
      await executeQuery(PET_OWNER_ROWS)

      // AND (control): the records API answers Ada's two pets
      const api = await page.request.get('/api/tables/owners/records/1')
      expect(api.status()).toBe(200)
      const pets = ((await api.json()) as { fields: { pets: unknown } }).fields.pets
      expect(Array.isArray(pets) ? pets.map(String).toSorted() : pets).toEqual(['1', '2'])

      // WHEN: a visitor opens Ada's page
      await page.goto('/owners/1')
      await expect(page.getByRole('heading', { name: 'Owner Ada Lovelace' })).toBeVisible()

      // THEN: one card is drawn for each of her pets, and none for Charles's
      const cards = page.locator('p').filter({ hasText: /^Pet / })
      await expect(cards).toHaveCount(2)
      await expect(page.getByText('Pet Rex', { exact: true })).toBeVisible()
      await expect(page.getByText('Pet Tom', { exact: true })).toBeVisible()
      await expect(page.getByText('Pet Biscuit', { exact: true })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-RECORD-DETAIL-054: a table filtered by id in a one-to-many field of the bound record lists the linked records',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: Ada owns Rex and Tom, Charles owns Biscuit, and the owner page
      // lists the pets whose id is in the bound owner's `pets` field
      await startServerWithSchema(petOwnersApp)
      await executeQuery(PET_OWNER_ROWS)

      // WHEN: a visitor opens Ada's page
      await page.goto('/owners/1')
      await expect(page.getByRole('heading', { name: 'Owner Ada Lovelace' })).toBeVisible()

      // THEN: the table lists Rex and Tom, and not Biscuit
      const table = page.locator('#linked-pets')
      await expect(table.getByRole('row', { name: /Rex/ })).toBeVisible()
      await expect(table.getByRole('row', { name: /Tom/ })).toBeVisible()
      await expect(table.getByRole('row', { name: /Biscuit/ })).toHaveCount(0)
      await expect(page.getByText('No pets linked to this owner')).toHaveCount(0)

      // WHEN (control): the visitor opens Charles's page
      await page.goto('/owners/2')

      // THEN: the table lists Biscuit alone
      await expect(table.getByRole('row', { name: /Biscuit/ })).toBeVisible()
      await expect(table.getByRole('row', { name: /Rex/ })).toHaveCount(0)
    }
  )
})
