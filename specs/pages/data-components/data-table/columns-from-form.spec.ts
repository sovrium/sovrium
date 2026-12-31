/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for a grid whose answer columns are derived from a form.
 *
 * Source: src/domain/models/app/pages/components/component-types/data/table/columns-from.ts — `columnsFrom: { form }`
 * Source: src/domain/models/api/admin/forms/submissions-list.ts — `?reveal=true`, `body`, `total`
 *
 * A submissions inbox reads a system source — a form's admin submissions list —
 * whose rows are an envelope (status, received time) around the submitted
 * answers in `body`. The envelope's columns are the same for every form and are
 * authored; the answers differ per form, so `columnsFrom: { form }` derives
 * them: one column per value-carrying field, in declaration order, headed by
 * the field's label and drawn by its type.
 *
 * `columnsFrom: { form: $param.form }` is the form counterpart of
 * `dataSource.table: $param.table` + `columnsFrom: table`
 * (`specs/pages/data-components/data-binding/table-route-param.spec.ts`): ONE
 * page definition becomes an inbox over every form an app declares.
 */

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Inbox Admin' }
const VIEWER = { email: 'viewer@example.com', password: 'ViewerPass123!', name: 'Inbox Viewer' }

/** The env every spec that expects answers boots with. */
const CAPTURE_ALLOWED = { ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED: 'true' } as const

/**
 * Two forms with different fields behind ONE inbox page.
 *
 * `contact` is standalone fields only, with a section heading between them —
 * a section carries no value, so it must yield no column. `newsletter` is a
 * checkbox, so its cell has a type-specific rendering to look for. `quote`
 * writes to a table through table-bound fields, the other field kind.
 */
const inboxApp = {
  name: 'submissions-inbox-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'leads',
      fields: [
        { id: 1, name: 'company', type: 'single-line-text', required: true },
        { id: 2, name: 'budget', type: 'single-line-text' },
      ],
    },
  ],
  forms: [
    {
      id: 1,
      name: 'contact',
      title: 'Contact',
      submitTo: {},
      fields: [
        { kind: 'standalone', name: 'full_name', inputType: 'short-text', label: 'Full name' },
        { kind: 'section', heading: 'Preferences' },
        { kind: 'standalone', name: 'topic', inputType: 'short-text', label: 'Topic' },
        { kind: 'standalone', name: 'newsletter', inputType: 'checkbox', label: 'Newsletter' },
      ],
    },
    {
      id: 2,
      name: 'quote',
      title: 'Quote request',
      submitTo: { table: 'leads' },
      fields: [
        { kind: 'table-field', column: 'company', label: 'Company' },
        { kind: 'table-field', column: 'budget', label: 'Budget' },
      ],
    },
  ],
  pages: [
    {
      id: 'submissions',
      name: 'submissions',
      path: '/submissions/:form',
      meta: { lang: 'en-US', title: 'Submissions', description: 'What a form received' },
      components: [
        {
          type: 'table',
          props: { id: 'inbox' },
          dataSource: {
            system: {
              endpoint: '/api/admin/forms/$param.form/submissions',
              rowsKey: 'items',
              idKey: 'id',
              totalKey: 'total',
              query: { reveal: 'true' },
            },
          },
          columns: [
            { field: 'status', label: 'Status' },
            { field: 'submittedAt', label: 'Received', format: 'datetime' },
          ],
          columnsFrom: { form: '$param.form' },
        },
      ],
    },
  ],
} as const

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-COLUMNS-FROM-FORM: answer columns from a form', () => {
  test(
    'APP-PAGES-DATA-TABLE-COLUMNS-FROM-FORM-001: the inbox shows the authored columns, then one column per answer of the form the URL names, with each submission answers',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an instance allowing body capture, a contact submission, and the
      // admin signed in — the one caller who can fill an answer column.
      await startServerWithSchema(inboxApp, { adminBootstrap: ADMIN, env: CAPTURE_ALLOWED })
      await page.request.post('/api/forms/contact/submissions', {
        data: { full_name: 'Inès Garnier', topic: 'Non-profit pricing', newsletter: true },
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the contact inbox.
      await page.goto('/submissions/contact')

      // THEN: the two authored columns lead, then the three answer columns in
      // the form's declaration order, headed by their labels — and no column
      // for the section heading, which carries no value.
      const grid = page.locator('#inbox')
      await expect(grid.getByRole('columnheader')).toHaveText([
        /Status/,
        /Received/,
        /Full name/,
        /Topic/,
        /Newsletter/,
      ])
      await expect(grid.getByRole('columnheader', { name: /Preferences/ })).toHaveCount(0)

      // AND: the row holds that submission's own answers.
      const row = grid.getByRole('row').filter({ hasText: 'Inès Garnier' })
      await expect(row).toContainText('Non-profit pricing')
    }
  )

  test(
    'APP-PAGES-DATA-TABLE-COLUMNS-FROM-FORM-002: the same page definition shows another form columns and answers for another URL',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: one submission on each form.
      await startServerWithSchema(inboxApp, { adminBootstrap: ADMIN, env: CAPTURE_ALLOWED })
      await page.request.post('/api/forms/contact/submissions', {
        data: { full_name: 'Tomás Rivera', topic: 'Wrong VAT number', newsletter: false },
      })
      await page.request.post('/api/forms/quote/submissions', {
        data: { company: 'Acme Logistics', budget: '12,000 EUR' },
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the quote inbox through the very page that served
      // the contact inbox.
      await page.goto('/submissions/quote')

      // THEN: the answer columns are the quote form's — table-bound fields
      // included — and none of the contact form's.
      const grid = page.locator('#inbox')
      await expect(grid.getByRole('columnheader', { name: /Company/ })).toBeVisible()
      await expect(grid.getByRole('columnheader', { name: /Budget/ })).toBeVisible()
      await expect(grid.getByRole('columnheader', { name: /Full name/ })).toHaveCount(0)
      await expect(grid.getByRole('columnheader', { name: /Topic/ })).toHaveCount(0)

      // AND: the row is the quote submission, with its answers.
      const row = grid.getByRole('row').filter({ hasText: 'Acme Logistics' })
      await expect(row).toContainText('12,000 EUR')
      await expect(grid).not.toContainText('Tomás Rivera')
    }
  )

  test(
    'APP-PAGES-DATA-TABLE-COLUMNS-FROM-FORM-003: a URL naming no declared form answers 404, not an empty inbox',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the inbox app with its two forms, and the admin signed in.
      await startServerWithSchema(inboxApp, { adminBootstrap: ADMIN, env: CAPTURE_ALLOWED })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // Control: a declared form's inbox is served, so the 404 below is the
      // unknown name and not the page.
      const known = await page.goto('/submissions/contact')
      expect(known?.status()).toBe(200)

      // WHEN: the URL names a form the app does not declare.
      const unknown = await page.goto('/submissions/newsletter-signup')

      // THEN: "this form does not exist" does not look like "this form has no
      // submissions" — and the caller learns nothing about which names exist.
      expect(unknown?.status()).toBe(404)
      await expect(page.locator('#inbox')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATA-TABLE-COLUMNS-FROM-FORM-004: a caller who could never fill an answer column gets none — a read-only viewer, or anyone where body capture is off',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn, signUp, adminSetRole }) => {
      // GIVEN: body capture allowed, one submission, and a read-only console
      // viewer beside the admin.
      await startServerWithSchema(inboxApp, { adminBootstrap: ADMIN, env: CAPTURE_ALLOWED })
      const viewer = await signUp(VIEWER)
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await adminSetRole(viewer.user.id, 'admin-viewer')
      await page.request.post('/api/forms/contact/submissions', {
        data: { full_name: 'Lena Fischer', topic: 'Passport X1234567', newsletter: true },
      })

      // Control: the admin on this instance does get the answer columns.
      await page.goto('/submissions/contact')
      await expect(
        page.locator('#inbox').getByRole('columnheader', { name: /Topic/ })
      ).toBeVisible()

      // WHEN: the viewer opens the same inbox.
      await signIn({ email: VIEWER.email, password: VIEWER.password })
      await page.goto('/submissions/contact')

      // THEN: the envelope columns and the row are there, and no answer column
      // and no answer — not an empty column she can never fill.
      const grid = page.locator('#inbox')
      await expect(grid.getByRole('columnheader')).toHaveText([/Status/, /Received/])
      await expect(grid.getByRole('row')).toHaveCount(2)
      await expect(grid).not.toContainText('X1234567')
    }
  )

  test(
    'APP-PAGES-DATA-TABLE-COLUMNS-FROM-FORM-005: where body capture is off, the admin gets no answer column either',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the same app on an instance that does NOT allow body capture.
      await startServerWithSchema(inboxApp, {
        adminBootstrap: ADMIN,
        env: { ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED: 'false' },
      })
      await page.request.post('/api/forms/contact/submissions', {
        data: { full_name: 'Marco Bianchi', topic: 'Call me back', newsletter: false },
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the inbox.
      await page.goto('/submissions/contact')

      // THEN: the submission is listed under the envelope columns alone.
      const grid = page.locator('#inbox')
      await expect(grid.getByRole('columnheader')).toHaveText([/Status/, /Received/])
      await expect(grid.getByRole('row')).toHaveCount(2)
      await expect(grid).not.toContainText('Marco Bianchi')
    }
  )

  test(
    'APP-PAGES-DATA-TABLE-COLUMNS-FROM-FORM-006: each answer is drawn by its field type — a checkbox answer reads as yes or no, not as the word true',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: two contact submissions, one opting into the newsletter and one
      // not.
      await startServerWithSchema(inboxApp, { adminBootstrap: ADMIN, env: CAPTURE_ALLOWED })
      await page.request.post('/api/forms/contact/submissions', {
        data: { full_name: 'Ana Costa', topic: 'Demo request', newsletter: true },
      })
      await page.request.post('/api/forms/contact/submissions', {
        data: { full_name: 'Ben Okafor', topic: 'Partnership', newsletter: false },
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the inbox.
      await page.goto('/submissions/contact')

      // THEN: the newsletter cell is the checkbox mark the grid draws for a
      // checkbox field — with its text equivalent — never the raw boolean.
      const grid = page.locator('#inbox')
      const yes = grid.getByRole('row').filter({ hasText: 'Ana Costa' })
      const no = grid.getByRole('row').filter({ hasText: 'Ben Okafor' })
      await expect(yes.getByRole('img', { name: 'Yes' })).toBeVisible()
      await expect(no.getByRole('img', { name: 'No' })).toBeVisible()
      await expect(grid).not.toContainText('true')
      await expect(grid).not.toContainText('false')
    }
  )

  test(
    'APP-PAGES-DATA-TABLE-COLUMNS-FROM-FORM-007: a form source over a table binding, or naming no declared form, is refused at boot',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a form source over a DB-table binding — a table's rows carry no
      // `body`, so there would be no answer to read.
      // WHEN: the app boots
      // THEN: it is refused, naming the key.
      await expect(
        startServerWithSchema({
          ...inboxApp,
          pages: [
            {
              ...inboxApp.pages[0],
              components: [
                {
                  type: 'table',
                  dataSource: { table: 'leads' },
                  columnsFrom: { form: 'quote' },
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/columnsFrom/)

      // GIVEN: a form source naming, literally, a form the app does not declare.
      // WHEN: the app boots
      // THEN: it is refused, naming the missing form.
      await expect(
        startServerWithSchema({
          ...inboxApp,
          pages: [
            {
              ...inboxApp.pages[0],
              components: [
                {
                  ...inboxApp.pages[0].components[0],
                  columnsFrom: { form: 'newsletter-signup' },
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/newsletter-signup/)
    }
  )

  test(
    'APP-PAGES-DATA-TABLE-COLUMNS-FROM-FORM-REGRESSION: one inbox page reads every form, with its answers for an admin and without them for a viewer',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn, signUp, adminSetRole }) => {
      const grid = page.locator('#inbox')

      await test.step('APP-PAGES-DATA-TABLE-COLUMNS-FROM-FORM-007: a form source over a table binding is refused at boot', async () => {
        await expect(
          startServerWithSchema({
            ...inboxApp,
            pages: [
              {
                ...inboxApp.pages[0],
                components: [
                  { type: 'table', dataSource: { table: 'leads' }, columnsFrom: { form: 'quote' } },
                ],
              },
            ],
          })
        ).rejects.toThrow(/columnsFrom/)
      })

      await test.step('GIVEN: capture allowed, a submission per form, an admin and a viewer', async () => {
        await startServerWithSchema(inboxApp, { adminBootstrap: ADMIN, env: CAPTURE_ALLOWED })
        const viewer = await signUp(VIEWER)
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await adminSetRole(viewer.user.id, 'admin-viewer')
        await page.request.post('/api/forms/contact/submissions', {
          data: { full_name: 'Inès Garnier', topic: 'Non-profit pricing', newsletter: true },
        })
        await page.request.post('/api/forms/quote/submissions', {
          data: { company: 'Acme Logistics', budget: '12,000 EUR' },
        })
      })

      await test.step('APP-PAGES-DATA-TABLE-COLUMNS-FROM-FORM-001: authored columns lead, the answers follow', async () => {
        await page.goto('/submissions/contact')
        await expect(grid.getByRole('columnheader')).toHaveText([
          /Status/,
          /Received/,
          /Full name/,
          /Topic/,
          /Newsletter/,
        ])
        await expect(grid.getByRole('row').filter({ hasText: 'Inès Garnier' })).toContainText(
          'Non-profit pricing'
        )
      })

      await test.step('APP-PAGES-DATA-TABLE-COLUMNS-FROM-FORM-006: the checkbox answer is drawn as a mark', async () => {
        await expect(
          grid
            .getByRole('row')
            .filter({ hasText: 'Inès Garnier' })
            .getByRole('img', { name: 'Yes' })
        ).toBeVisible()
      })

      await test.step('APP-PAGES-DATA-TABLE-COLUMNS-FROM-FORM-002: the same page reads the quote form', async () => {
        await page.goto('/submissions/quote')
        await expect(grid.getByRole('columnheader', { name: /Company/ })).toBeVisible()
        await expect(grid.getByRole('columnheader', { name: /Full name/ })).toHaveCount(0)
        await expect(grid).toContainText('12,000 EUR')
      })

      await test.step('APP-PAGES-DATA-TABLE-COLUMNS-FROM-FORM-003: an undeclared form answers 404', async () => {
        const unknown = await page.goto('/submissions/newsletter-signup')
        expect(unknown?.status()).toBe(404)
      })

      await test.step('APP-PAGES-DATA-TABLE-COLUMNS-FROM-FORM-004: the viewer gets no answer column', async () => {
        await signIn({ email: VIEWER.email, password: VIEWER.password })
        await page.goto('/submissions/contact')
        await expect(grid.getByRole('columnheader')).toHaveText([/Status/, /Received/])
        await expect(grid).not.toContainText('Non-profit pricing')
      })

      await test.step('APP-PAGES-DATA-TABLE-COLUMNS-FROM-FORM-005: with capture off, the admin gets no answer column', async () => {
        await startServerWithSchema(inboxApp, {
          adminBootstrap: ADMIN,
          env: { ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED: 'false' },
          freshDatabase: true,
        })
        await page.request.post('/api/forms/contact/submissions', {
          data: { full_name: 'Marco Bianchi', topic: 'Call me back', newsletter: false },
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/submissions/contact')
        await expect(grid.getByRole('columnheader')).toHaveText([/Status/, /Received/])
        await expect(grid).not.toContainText('Marco Bianchi')
      })
    }
  )
})
