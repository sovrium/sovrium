/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for clear marks no column can spell
 *
 * Source: docs/user-stories/as-developer/pages/crud-components.md
 * User Story: US-PAGES-CRUD-COMPONENTS-008
 *
 * The clearing criteria themselves (APP-PAGES-CRUD-057 … -064) live with the
 * update form in `update-record-form.spec.ts`. These have their own story, and
 * so their own file, because the update-form story holds the 50 criteria a
 * story may carry.
 */

/**
 * APP-PAGES-CRUD-103 … -106 — the clear mark cannot collide with a column. A field name may end in
 * `__clear`, so a `<field>__clear` mark could be a column's own name. The mark is `_clear:<field>`,
 * which no field name can spell (a name starts with a letter and holds no colon). The older
 * `<field>__clear` mark, which a page drawn by an earlier version still posts, is honoured only on
 * a table with no column of that name.
 */
const fieldVisitsApp = {
  name: 'field-visits',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 1,
      name: 'visits',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'review_on', type: 'datetime' as const },
        { id: 3, name: 'review_on__clear', type: 'single-line-text' as const },
        {
          id: 4,
          name: 'priority',
          type: 'single-select' as const,
          options: ['Urgent', 'Routine'],
        },
        { id: 5, name: 'approved_on', type: 'date' as const },
      ],
      permissions: {
        read: 'authenticated' as const,
        update: 'authenticated' as const,
        fields: [{ field: 'approved_on', write: ['admin'] }],
      },
    },
  ],
  pages: [
    {
      name: 'visit-edit',
      path: '/visits/:id/edit',
      meta: { lang: 'en-US', title: 'Edit visit', description: 'Edit a field visit' },
      components: [
        {
          type: 'form' as const,
          dataSource: { table: 'visits', mode: 'single' as const, param: 'id' },
          fields: [
            { field: 'title', label: 'Title' },
            { field: 'review_on', label: 'Review on' },
            { field: 'review_on__clear', label: 'Reason the review was called off' },
            { field: 'priority', label: 'Priority' },
          ],
          action: {
            type: 'crud' as const,
            operation: 'update' as const,
            table: 'visits',
            submitLabel: 'Save',
          },
        },
      ],
    },
  ],
}

const BOILER_VISIT =
  "INSERT INTO visits (id, title, review_on, review_on__clear, priority, approved_on) VALUES (1, 'Boiler service, Rue des Lilas', '2026-11-04T09:00:00.000Z', 'Waiting on parts', 'Urgent', '2026-10-20')"

/**
 * APP-PAGES-CRUD-111 — a computed field is never written by an edit form. The
 * desk holds one field of each computed kind: an `autonumber` invoice number
 * and a `formula` total on the invoice, and a `rollup` of what the client owes.
 */
const billingDeskApp = {
  name: 'billing-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 1,
      name: 'clients',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'invoices',
          type: 'relationship' as const,
          relatedTable: 'invoices',
          relationType: 'one-to-many',
          foreignKey: 'client_id',
        },
        {
          id: 3,
          name: 'outstanding',
          type: 'rollup' as const,
          relationshipField: 'invoices',
          relatedField: 'amount',
          aggregation: 'sum' as const,
        },
      ],
    },
    {
      id: 2,
      name: 'invoices',
      fields: [
        { id: 1, name: 'invoice_number', type: 'autonumber' as const },
        { id: 2, name: 'note', type: 'single-line-text' as const },
        { id: 3, name: 'amount', type: 'integer' as const },
        {
          id: 4,
          name: 'amount_with_tax',
          type: 'formula' as const,
          formula: 'amount * 1.2',
          resultType: 'decimal' as const,
        },
        {
          id: 5,
          name: 'client_id',
          type: 'relationship' as const,
          relatedTable: 'clients',
          relationType: 'many-to-one',
        },
      ],
    },
  ],
}

/** Invoice 1 and client 1 as the records API reads them. */
async function storedBilling(page: Page) {
  const invoice = await page.request.get('/api/tables/invoices/records/1')
  expect(invoice.ok(), await invoice.text()).toBe(true)
  const client = await page.request.get('/api/tables/clients/records/1')
  expect(client.ok(), await client.text()).toBe(true)
  return {
    invoice: ((await invoice.json()) as { fields: Record<string, unknown> }).fields,
    client: ((await client.json()) as { fields: Record<string, unknown> }).fields,
  }
}

/** Put the visit back as seeded, between the steps of the one regression. */
const RESET_VISIT = ['DELETE FROM visits', BOILER_VISIT]

/** A value the records API reads back as "nothing stored". */
const isCleared = (value: unknown): boolean =>
  value === null || value === undefined || (Array.isArray(value) && value.length === 0)

/** The fields a scripted save sent, read from its JSON body. */
const sentFields = (body: string): Readonly<Record<string, unknown>> =>
  (JSON.parse(body) as { readonly fields: Readonly<Record<string, unknown>> }).fields

/** The visit's fields as the records API reads them. */
async function storedVisit(page: Page): Promise<Record<string, unknown>> {
  const response = await page.request.get('/api/tables/visits/records/1')
  expect(response.ok(), await response.text()).toBe(true)
  return ((await response.json()) as { fields: Record<string, unknown> }).fields
}

/** Open the visit's edit page once its island is live. */
async function openVisit(page: Page): Promise<void> {
  await page.goto('/visits/1/edit')
  await waitForIslandReady(page)
  await expect(page.getByLabel('Title')).toHaveValue('Boiler service, Rue des Lilas')
}

/**
 * Press Save and return the body the save sent. With JavaScript the edit form
 * saves by script (DEC-1667), as JSON; the natively posted marks are what a
 * reader without JavaScript sends, held by -105 and -106 below.
 */
async function saveVisit(page: Page): Promise<string> {
  const posted = page.waitForRequest(
    (r) => r.method() === 'PATCH' && r.url().endsWith('/api/tables/visits/records/1')
  )
  await page.getByRole('button', { name: 'Save' }).click()
  return (await posted).postData() ?? ''
}

test.describe('US-PAGES-CRUD-COMPONENTS-008: Clear Marks No Column Can Spell', () => {
  test(
    'APP-PAGES-CRUD-103: a column whose name ends in `__clear` is saved by an edit form like any other, and the field its name starts with is left as it was',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a visit due for review on 4 November, whose table also keeps
      // why a review was called off in a column named `review_on__clear`
      await startServerWithSchema(fieldVisitsApp)
      await executeQuery(BOILER_VISIT)
      await createAuthenticatedAdmin()
      const before = await storedVisit(page)
      expect(isCleared(before['review_on'])).toBe(false)

      // WHEN: the dispatcher types a new reason into that column on the edit
      // form and presses Save
      await openVisit(page)
      await page
        .getByLabel('Reason the review was called off')
        .fill('Client asked to wait until spring')
      await saveVisit(page)

      // THEN: the reason is stored...
      await expect
        .poll(async () => (await storedVisit(page))['review_on__clear'])
        .toBe('Client asked to wait until spring')

      // ...and the review date is exactly what it was: a value posted to the
      // column never reads as clearing `review_on`
      expect((await storedVisit(page))['review_on']).toEqual(before['review_on'])
    }
  )

  test(
    'APP-PAGES-CRUD-104: clearing a field on an edit form sends it empty and stores it empty, leaving a column named `<field>__clear` as it was',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the visit due for review on 4 November, its reason column
      // reading "Waiting on parts"
      await startServerWithSchema(fieldVisitsApp)
      await executeQuery(BOILER_VISIT)
      await createAuthenticatedAdmin()

      // WHEN: the dispatcher presses "Clear Review on" and saves
      await openVisit(page)
      await page.getByRole('button', { name: 'Clear Review on' }).click()
      const body = await saveVisit(page)

      // THEN: the save sends the date empty, and never the reason column
      // empty in its place
      const fields = sentFields(body)
      expect(fields).toHaveProperty('review_on', null)
      expect(fields['review_on__clear'] ?? 'Waiting on parts').toBe('Waiting on parts')

      // AND: the date is stored empty, and the reason column keeps its value
      await expect.poll(async () => isCleared((await storedVisit(page))['review_on'])).toBe(true)
      expect((await storedVisit(page))['review_on__clear']).toBe('Waiting on parts')
    }
  )

  test(
    'APP-PAGES-CRUD-105: a form posting the old `<field>__clear` mark still clears its field when no column holds that name, and a column holding that name is saved as a value instead',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the visit, urgent and due for review on 4 November, and an
      // edit page a browser tab drew before the mark moved
      await startServerWithSchema(fieldVisitsApp)
      await executeQuery(BOILER_VISIT)
      await createAuthenticatedAdmin()
      const before = await storedVisit(page)

      // WHEN: that tab posts the old marks natively: `priority__clear`, which
      // no column is named, and `review_on__clear`, which a column is
      const posted = await page.request.post('/api/tables/visits/records/1/update', {
        form: {
          priority: '',
          priority__clear: '1',
          review_on: '',
          review_on__clear: 'Client asked to wait',
          _redirect: '/visits/1/edit',
        },
        maxRedirects: 0,
      })

      // THEN: the browser is sent on, and the old mark cleared the priority
      expect(posted.status()).toBe(302)
      const after = await storedVisit(page)
      expect(isCleared(after['priority'])).toBe(true)

      // AND: the value posted to `review_on__clear` is that column's new value,
      // and the review date is left as it was
      expect(after['review_on__clear']).toBe('Client asked to wait')
      expect(after['review_on']).toEqual(before['review_on'])
    }
  )

  test(
    'APP-PAGES-CRUD-106: a `_clear:<field>` mark posted for a field the writer may not write clears nothing, while one for a field she may write clears it',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: the visit, approved on 20 October, whose approval date only an
      // admin may change, and Salomé, a member, signed in
      await startServerWithSchema(fieldVisitsApp)
      await executeQuery(BOILER_VISIT)
      await createAuthenticatedMember({ email: 'salome@field-visits.example' })
      const before = await storedVisit(page)
      expect(isCleared(before['approved_on'])).toBe(false)

      // WHEN: she posts the update form natively with a retitle, a clear mark
      // forged for the approval date, and one for the priority she may change
      const posted = await page.request.post('/api/tables/visits/records/1/update', {
        form: {
          title: 'Boiler service, Rue des Lilas (second visit)',
          '_clear:approved_on': '1',
          priority: '',
          '_clear:priority': '1',
          _redirect: '/visits/1/edit',
        },
        maxRedirects: 0,
      })

      // THEN: the save goes through, and the priority she may write is cleared
      expect(posted.status()).toBe(302)
      const after = await storedVisit(page)
      expect(after['title']).toBe('Boiler service, Rue des Lilas (second visit)')
      expect(isCleared(after['priority'])).toBe(true)

      // AND: the approval date she may not write is exactly what it was
      expect(after['approved_on']).toEqual(before['approved_on'])

      // WHEN (control): Inès, an admin, posts the same mark for the approval date
      await createAuthenticatedAdmin({ email: 'ines@field-visits.example' })
      const adminPosted = await page.request.post('/api/tables/visits/records/1/update', {
        form: { '_clear:approved_on': '1', _redirect: '/visits/1/edit' },
        maxRedirects: 0,
      })

      // THEN: the mark clears it for her, so what kept it above was Salomé's permission
      expect(adminPosted.status()).toBe(302)
      expect(isCleared((await storedVisit(page))['approved_on'])).toBe(true)
    }
  )

  test(
    'APP-PAGES-CRUD-111: an edit form posting a value or a `_clear:<field>` mark for a computed field is refused with 400 naming it — never its redirect — and saves nothing it carries',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: Northwind Traders, owing on invoice 1 of 100 (120 with tax)
      await startServerWithSchema(billingDeskApp)
      await createAuthenticatedUser({ email: 'lea@billing.example' })
      const client = await page.request.post('/api/tables/clients/records', {
        data: { fields: { name: 'Northwind Traders' } },
      })
      expect(client.status(), await client.text()).toBe(201)
      const invoice = await page.request.post('/api/tables/invoices/records', {
        data: { fields: { note: 'Net 30', amount: 100, client_id: 1 } },
      })
      expect(invoice.status(), await invoice.text()).toBe(201)
      const before = await storedBilling(page)
      expect(before.invoice).toMatchObject({ note: 'Net 30', invoice_number: 1 })
      expect(Number(before.invoice['amount_with_tax'])).toBe(120)
      expect(Number(before.client['outstanding'])).toBe(100)

      // WHEN: Léa's edit form is posted natively with an ordinary edit and, for
      // a computed field, a value or a clear mark — one post per field
      const posts: ReadonlyArray<{
        readonly table: string
        readonly form: Readonly<Record<string, string>>
        readonly field: string
      }> = [
        {
          table: 'invoices',
          form: { note: 'Paid by transfer', invoice_number: '4200' },
          field: 'invoice_number',
        },
        {
          table: 'clients',
          form: { name: 'Northwind Traders Ltd', outstanding: '', '_clear:outstanding': '1' },
          field: 'outstanding',
        },
        {
          table: 'invoices',
          form: { note: 'Paid by transfer', amount_with_tax: '', '_clear:amount_with_tax': '1' },
          field: 'amount_with_tax',
        },
        {
          table: 'invoices',
          form: { note: 'Paid by transfer', amount_with_tax: '0' },
          field: 'amount_with_tax',
        },
      ]
      for (const post of posts) {
        const posted = await page.request.post(`/api/tables/${post.table}/records/1/update`, {
          form: { ...post.form, _redirect: `/${post.table}/1/edit` },
          maxRedirects: 0,
        })

        // THEN: refused as the records API refuses it — 400 naming the field,
        // and no redirect that would read as a save
        expect(posted.status(), `${post.field}: ${await posted.text()}`).toBe(400)
        expect(posted.headers()['location']).toBeUndefined()
        const body = await posted.json()
        expect(body.code).toBe('VALIDATION_ERROR')
        expect(body.field).toBe(post.field)
        expect(body.message).toBe(`Cannot write to readonly field '${post.field}'`)

        // AND: nothing the post carried was saved
        expect(await storedBilling(page)).toEqual(before)
      }

      // WHEN (guard): the same edit, posted without the computed field
      const saved = await page.request.post('/api/tables/invoices/records/1/update', {
        form: { note: 'Paid by transfer', _redirect: '/invoices/1/edit' },
        maxRedirects: 0,
      })

      // THEN: the form's redirect, and the edit is saved
      expect(saved.status()).toBe(302)
      expect((await storedBilling(page)).invoice['note']).toBe('Paid by transfer')
    }
  )

  // REGRESSION TEST (@regression) — one boot serves the field-visits steps, each
  // resetting the visit to its seeded values first; the computed-field step
  // reboots on the billing desk.
  test(
    'APP-PAGES-CRUD-CLEAR-MARK-REGRESSION: a dispatcher saves a column named like a clear mark, clears the date beside it, an old tab still clears, and a member cannot clear what she may not write',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedUser,
    }) => {
      await test.step('Setup: start the field-visits desk with one visit, signed in as an admin', async () => {
        await startServerWithSchema(fieldVisitsApp)
        await executeQuery(BOILER_VISIT)
        await createAuthenticatedAdmin()
      })

      await test.step('APP-PAGES-CRUD-103: a column whose name ends in `__clear` is saved by an edit form like any other, and the field its name starts with is left as it was', async () => {
        const before = await storedVisit(page)
        await openVisit(page)
        await page
          .getByLabel('Reason the review was called off')
          .fill('Client asked to wait until spring')
        await saveVisit(page)
        await expect
          .poll(async () => (await storedVisit(page))['review_on__clear'])
          .toBe('Client asked to wait until spring')
        expect((await storedVisit(page))['review_on']).toEqual(before['review_on'])
      })

      await test.step('APP-PAGES-CRUD-104: clearing a field on an edit form sends it empty and stores it empty, leaving a column named `<field>__clear` as it was', async () => {
        await executeQuery(RESET_VISIT)
        await openVisit(page)
        await page.getByRole('button', { name: 'Clear Review on' }).click()
        const body = await saveVisit(page)
        expect(sentFields(body)).toHaveProperty('review_on', null)
        await expect.poll(async () => isCleared((await storedVisit(page))['review_on'])).toBe(true)
        expect((await storedVisit(page))['review_on__clear']).toBe('Waiting on parts')
      })

      await test.step('APP-PAGES-CRUD-105: a form posting the old `<field>__clear` mark still clears its field when no column holds that name, and a column holding that name is saved as a value instead', async () => {
        await executeQuery(RESET_VISIT)
        const before = await storedVisit(page)
        const posted = await page.request.post('/api/tables/visits/records/1/update', {
          form: {
            priority: '',
            priority__clear: '1',
            review_on: '',
            review_on__clear: 'Client asked to wait',
            _redirect: '/visits/1/edit',
          },
          maxRedirects: 0,
        })
        expect(posted.status()).toBe(302)
        const after = await storedVisit(page)
        expect(isCleared(after['priority'])).toBe(true)
        expect(after['review_on__clear']).toBe('Client asked to wait')
        expect(after['review_on']).toEqual(before['review_on'])
      })

      await test.step('APP-PAGES-CRUD-106: a `_clear:<field>` mark posted for a field the writer may not write clears nothing, while one for a field she may write clears it', async () => {
        await executeQuery(RESET_VISIT)
        await createAuthenticatedMember({ email: 'salome@field-visits.example' })
        const before = await storedVisit(page)
        const posted = await page.request.post('/api/tables/visits/records/1/update', {
          form: {
            title: 'Boiler service, Rue des Lilas (second visit)',
            '_clear:approved_on': '1',
            priority: '',
            '_clear:priority': '1',
            _redirect: '/visits/1/edit',
          },
          maxRedirects: 0,
        })
        expect(posted.status()).toBe(302)
        const after = await storedVisit(page)
        expect(isCleared(after['priority'])).toBe(true)
        expect(after['approved_on']).toEqual(before['approved_on'])

        await createAuthenticatedAdmin({ email: 'ines@field-visits.example' })
        const adminPosted = await page.request.post('/api/tables/visits/records/1/update', {
          form: { '_clear:approved_on': '1', _redirect: '/visits/1/edit' },
          maxRedirects: 0,
        })
        expect(adminPosted.status()).toBe(302)
        expect(isCleared((await storedVisit(page))['approved_on'])).toBe(true)
      })

      await test.step('APP-PAGES-CRUD-111: an edit form posting a value or a `_clear:<field>` mark for a computed field is refused with 400 naming it — never its redirect — and saves nothing it carries', async () => {
        await startServerWithSchema(billingDeskApp, { freshDatabase: true })
        await createAuthenticatedUser({ email: 'lea@billing.example' })
        const client = await page.request.post('/api/tables/clients/records', {
          data: { fields: { name: 'Northwind Traders' } },
        })
        expect(client.status(), await client.text()).toBe(201)
        const invoice = await page.request.post('/api/tables/invoices/records', {
          data: { fields: { note: 'Net 30', amount: 100, client_id: 1 } },
        })
        expect(invoice.status(), await invoice.text()).toBe(201)
        const before = await storedBilling(page)
        const posts: ReadonlyArray<{
          readonly table: string
          readonly form: Readonly<Record<string, string>>
          readonly field: string
        }> = [
          {
            table: 'invoices',
            form: { note: 'Paid', invoice_number: '4200' },
            field: 'invoice_number',
          },
          {
            table: 'clients',
            form: { name: 'Northwind Ltd', outstanding: '', '_clear:outstanding': '1' },
            field: 'outstanding',
          },
          {
            table: 'invoices',
            form: { note: 'Paid', amount_with_tax: '0' },
            field: 'amount_with_tax',
          },
        ]
        for (const post of posts) {
          const posted = await page.request.post(`/api/tables/${post.table}/records/1/update`, {
            form: { ...post.form, _redirect: `/${post.table}/1/edit` },
            maxRedirects: 0,
          })
          expect(posted.status(), `${post.field}: ${await posted.text()}`).toBe(400)
          expect(posted.headers()['location']).toBeUndefined()
          const body = await posted.json()
          expect(body.field).toBe(post.field)
          expect(body.message).toBe(`Cannot write to readonly field '${post.field}'`)
          expect(await storedBilling(page)).toEqual(before)
        }
        const saved = await page.request.post('/api/tables/invoices/records/1/update', {
          form: { note: 'Paid by transfer', _redirect: '/invoices/1/edit' },
          maxRedirects: 0,
        })
        expect(saved.status()).toBe(302)
        expect((await storedBilling(page)).invoice['note']).toBe('Paid by transfer')
      })
    }
  )
})
