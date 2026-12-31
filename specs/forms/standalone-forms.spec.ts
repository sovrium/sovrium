/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Standalone Forms
 *
 * User Story: US-FORMS-STANDALONE-FORMS
 *
 * These tests cover the schema shape and cross-validation for the `app.forms[]` top-level
 * array.
 */

// ── A hosted form's inline field error wears the error style ─────────────────
//
// On `/forms/<name>`, the line a field error writes under its control is the design
// system's error line, as the auth form's is, whether or not the page gives the form an
// `error` part. The two are compared on one app, so the spec holds whatever the theme's
// error colour and small size are.

/** A lead form, hosted and placed on a page, beside a sign-in page. */
const leadCaptureWithSignIn = {
  name: 'lead-capture-with-sign-in',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'leads',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'email', type: 'email' as const, required: true },
      ],
    },
  ],
  forms: [
    {
      id: 1,
      name: 'contact',
      title: 'Contact Sales',
      submitTo: { table: 'leads' },
      fields: [
        { kind: 'table-field' as const, column: 'name', label: 'Your name', required: true },
        { kind: 'table-field' as const, column: 'email', label: 'Work email', required: true },
      ],
    },
  ],
  pages: [
    {
      name: 'sign-in',
      path: '/sign-in',
      meta: { lang: 'en-US', title: 'Sign in', description: 'Sign in to the sales desk' },
      components: [
        { type: 'form', action: { type: 'auth' as const, method: 'login', strategy: 'email' } },
      ],
    },
    {
      name: 'talk-to-sales',
      path: '/talk-to-sales',
      meta: { lang: 'en-US', title: 'Talk to sales', description: 'Reach the sales desk' },
      components: [
        { type: 'text', element: 'h1', content: 'Talk to sales' },
        { type: 'form', formRef: 'contact' },
      ],
    },
  ],
}

/** The colour and size a field's error line is drawn in. */
async function errorInk(line: Locator): Promise<{ readonly color: string; readonly size: string }> {
  return line.evaluate((el) => {
    const style = getComputedStyle(el)
    return { color: style.color, size: style.fontSize }
  })
}

/** The error line the sign-in form writes under its email field when it is left empty. */
async function authEmailErrorInk(page: Page) {
  await page.goto('/sign-in')
  await page.locator('form button[type="submit"]').click()
  const email = page.locator('input[name="email"]')
  await expect(email).toHaveAttribute('aria-invalid', 'true')
  const describedBy = (await email.getAttribute('aria-describedby')) ?? ''
  const line = page.locator(`[id="${describedBy}"]`)
  await expect(line).not.toHaveText('')
  return errorInk(line)
}

/** The error line a lead form writes under its name field when it is left empty. */
async function leadNameErrorInk(page: Page, path: string) {
  await page.goto(path)
  await page.getByLabel('Work email').fill('alice@example.com')
  await page.getByRole('button', { name: /submit/i }).click()
  const line = page.locator('[data-field-error="name"]')
  await expect(line).toBeVisible()
  const nameField = page.locator('.form-field', { has: page.getByLabel('Your name') })
  const label = await nameField
    .locator('label')
    .first()
    .evaluate((el) => {
      const style = getComputedStyle(el)
      return { color: style.color, size: style.fontSize }
    })
  return { line: await errorInk(line), label }
}

/** The href of a page's `<link rel="icon">`, whichever attribute comes first. */
const iconHrefOf = (html: string): string | undefined =>
  /<link[^>]*rel="icon"[^>]*href="([^"]+)"/.exec(html)?.[1] ??
  /<link[^>]*href="([^"]+)"[^>]*rel="icon"/.exec(html)?.[1]

/** A bakery whose home page declares its favicon, and a public order form (APP-FORMS-419). */
const bakeryOrdersApp = {
  name: 'bakery-orders',
  tables: [
    {
      id: 1,
      name: 'orders',
      fields: [{ id: 1, name: 'email', type: 'email', required: true }],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'order',
      title: 'Order a cake',
      submitTo: { table: 'orders' },
      fields: [{ kind: 'table-field', column: 'email' }],
    },
  ],
  pages: [
    {
      name: 'home',
      path: '/',
      meta: {
        lang: 'en-GB',
        title: 'Fernhill Bakery',
        description: 'Cakes to order',
        favicon: './favicon.svg',
      },
      components: [{ type: 'text', element: 'h1', content: 'Fernhill Bakery' }],
    },
  ],
} as const

test.describe('US-FORMS-STANDALONE-FORMS: Standalone Forms', () => {
  // ============================================================================
  // @spec tests — exhaustive coverage of acceptance criteria
  // ============================================================================

  test(
    'APP-FORMS-001: forms is an optional top-level array; non-empty when present',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: A config with a non-empty forms[] array referencing a leads table
      await startServerWithSchema({
        name: 'lead-capture',
        tables: [
          {
            id: 1,
            name: 'leads',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text', required: true },
              { id: 2, name: 'email', type: 'email', required: true },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [
          {
            id: 1,
            name: 'contact',
            title: 'Contact Sales',
            submitTo: { table: 'leads' },
            fields: [
              { kind: 'table-field', column: 'name' },
              { kind: 'table-field', column: 'email' },
            ],
          },
        ],
      })

      // WHEN: The server boots
      // THEN: It accepts the config and exposes the form at /forms/contact
      const response = await request.get('/forms/contact')
      expect(response.status()).toBe(200)
    }
  )

  test(
    'APP-FORMS-002: each form requires id, name, title, submitTo, non-empty fields[]',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A config that omits the required `title` field on a form definition
      // WHEN: The schema validator runs
      // THEN: The boot fails with a validation error naming the missing property
      await expect(
        startServerWithSchema({
          name: 'bad-app',
          tables: [
            {
              id: 1,
              name: 'leads',
              fields: [{ id: 1, name: 'email', type: 'email', required: true }],
            },
          ],
          forms: [
            {
              id: 1,
              name: 'contact',
              // title is omitted on purpose — schema validator must catch it
              submitTo: { table: 'leads' },
              fields: [{ kind: 'table-field', column: 'email' }],
            } as never,
          ],
        })
      ).rejects.toThrow(/title/)
    }
  )

  test(
    'APP-FORMS-003: forms[].name is unique; duplicates fail validation naming both entries',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Two forms with the same name "contact"
      // WHEN: The schema validator runs
      await expect(
        startServerWithSchema({
          name: 'duplicate-name-app',
          tables: [
            {
              id: 1,
              name: 'leads',
              fields: [{ id: 1, name: 'email', type: 'email' }],
            },
          ],
          forms: [
            {
              id: 1,
              name: 'contact',
              title: 'Contact A',
              submitTo: { table: 'leads' },
              fields: [{ kind: 'table-field', column: 'email' }],
            },
            {
              id: 2,
              name: 'contact', // duplicate
              title: 'Contact B',
              submitTo: { table: 'leads' },
              fields: [{ kind: 'table-field', column: 'email' }],
            },
          ],
        })
      ).rejects.toThrow(/forms\[\]\.name 'contact' is duplicated.*forms\[0\].*forms\[1\]/)
      // THEN: The error message names BOTH duplicate occurrences (forms[0] and forms[1])
    }
  )

  test(
    'APP-FORMS-004: forms[].id is unique; duplicates fail validation naming both entries',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Two forms with the same id 1 but different names
      // WHEN: The schema validator runs
      await expect(
        startServerWithSchema({
          name: 'duplicate-id-app',
          tables: [
            {
              id: 1,
              name: 'leads',
              fields: [{ id: 1, name: 'email', type: 'email' }],
            },
          ],
          forms: [
            {
              id: 1,
              name: 'contact',
              title: 'Contact',
              submitTo: { table: 'leads' },
              fields: [{ kind: 'table-field', column: 'email' }],
            },
            {
              id: 1, // duplicate id
              name: 'support',
              title: 'Support',
              submitTo: { table: 'leads' },
              fields: [{ kind: 'table-field', column: 'email' }],
            },
          ],
        })
      ).rejects.toThrow(/forms\[\]\.id 1 is duplicated.*contact.*support/)
      // THEN: The error names BOTH form names that share the conflicting id
    }
  )

  test(
    'APP-FORMS-005: form-only app (no pages[]) validates and serves form HTML',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: A config with forms[] but NO pages[] — the headline use case
      await startServerWithSchema({
        name: 'form-only-app',
        tables: [
          {
            id: 1,
            name: 'leads',
            fields: [{ id: 1, name: 'email', type: 'email', required: true }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [
          {
            id: 1,
            name: 'contact',
            title: 'Contact Sales',
            submitTo: { table: 'leads' },
            fields: [{ kind: 'table-field', column: 'email' }],
          },
        ],
      })

      // WHEN: The server boots and a request hits the canonical route
      const response = await request.get('/forms/contact')

      // THEN: The form HTML is served at /forms/{name} despite no pages[]
      expect(response.status()).toBe(200)
      const html = await response.text()
      expect(html).toContain('Contact Sales')
    }
  )

  test(
    'APP-FORMS-006: submitTo with no destinations fails validation',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A form whose submitTo has all destinations falsy
      // (storeSubmission: false, no table, no automation)
      // WHEN: The schema validator runs
      await expect(
        startServerWithSchema({
          name: 'bad-submitto-app',
          tables: [{ id: 1, name: 'leads', fields: [{ id: 1, name: 'email', type: 'email' }] }],
          forms: [
            {
              id: 1,
              name: 'contact',
              title: 'Contact',
              submitTo: { storeSubmission: false }, // all destinations off
              fields: [{ kind: 'table-field', column: 'email' }],
            },
          ],
        })
      ).rejects.toThrow(/at least one of: table, automation, storeSubmission/)
      // THEN: The validation error names all three destination options
    }
  )

  test(
    'APP-FORMS-007: submitTo.table must reference an existing tables[].name',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A form whose submitTo.table references "ghost_table" which does not exist
      // WHEN: The schema validator runs
      await expect(
        startServerWithSchema({
          name: 'unknown-table-app',
          tables: [{ id: 1, name: 'leads', fields: [{ id: 1, name: 'email', type: 'email' }] }],
          forms: [
            {
              id: 1,
              name: 'contact',
              title: 'Contact',
              submitTo: { table: 'ghost_table' },
              fields: [{ kind: 'table-field', column: 'email' }],
            },
          ],
        })
      ).rejects.toThrow(/contact.*ghost_table.*does not match any tables\[\]\.name/)
      // THEN: The error names the form ('contact') and the missing table ('ghost_table')
    }
  )

  test(
    'APP-FORMS-008: submitTo.automation must reference an existing automations[].name',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A form whose submitTo.automation references "ghost-auto" which does not exist
      // WHEN: The schema validator runs
      await expect(
        startServerWithSchema({
          name: 'unknown-auto-app',
          forms: [
            {
              id: 1,
              name: 'feedback',
              title: 'Feedback',
              submitTo: { automation: 'ghost-auto' },
              fields: [
                { kind: 'standalone', name: 'message', inputType: 'long-text', required: true },
              ],
            },
          ],
        })
      ).rejects.toThrow(/feedback.*ghost-auto.*does not match any automations\[\]\.name/)
      // THEN: The error names the form ('feedback') and the missing automation ('ghost-auto')
    }
  )

  // ============================================================================
  // @regression test — consolidated end-to-end walkthrough of the user story
  // ============================================================================

  test(
    'APP-FORMS-419: a hosted form page links the favicon the app declares, so the browser never asks for an icon the app does not serve',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a bakery whose home page declares its favicon, and a public order form
      await startServerWithSchema(bakeryOrdersApp)

      // Control: the home page links its icon, and the app serves no default at /favicon.ico
      const home = await (await request.get('/')).text()
      const declared = iconHrefOf(home)
      expect(declared).toContain('favicon.svg')
      expect((await request.get('/favicon.ico')).status()).toBe(404)

      // WHEN: the hosted order form is opened
      const form = await request.get('/forms/order')
      expect(form.status()).toBe(200)

      // THEN: its head links the same icon, so the browser has no reason to ask /favicon.ico
      // (each href resolved against its own page's address: the form answers below /forms/)
      const linked = iconHrefOf(await form.text())
      expect(linked).toBeDefined()
      expect(new URL(linked!, 'http://app.test/forms/order').pathname).toBe(
        new URL(declared!, 'http://app.test/').pathname
      )
    }
  )

  test(
    'APP-FORMS-STANDALONE-FORMS-REGRESSION: form-only app captures a real submission',
    { tag: ['@regression', '@domain:forms'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      page,
      browser,
      createAuthenticatedUser,
    }) => {
      // Covers: APP-FORMS-001, APP-FORMS-002, APP-FORMS-003, APP-FORMS-004,
      //         APP-FORMS-005, APP-FORMS-006, APP-FORMS-007, APP-FORMS-008
      await test.step('APP-FORMS-001 / APP-FORMS-002 / APP-FORMS-003 / APP-FORMS-004 / APP-FORMS-005 / APP-FORMS-006 / APP-FORMS-007 / APP-FORMS-008: Boot a form-only app with a single contact form bound to a leads table', async () => {
        await startServerWithSchema({
          name: 'lead-capture',
          tables: [
            {
              id: 1,
              name: 'leads',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text', required: true },
                { id: 2, name: 'email', type: 'email', required: true },
                { id: 3, name: 'company', type: 'single-line-text' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          forms: [
            {
              id: 1,
              name: 'contact',
              title: 'Contact Sales',
              description: 'We will get back to you within one business day.',
              path: '/contact',
              submitTo: { table: 'leads' },
              fields: [
                { kind: 'table-field', column: 'name', label: 'Your name' },
                { kind: 'table-field', column: 'email', label: 'Work email' },
                { kind: 'table-field', column: 'company', label: 'Company' },
              ],
            },
          ],
        })
      })

      await test.step('Fetch the form at the canonical /forms/contact route and assert HTML', async () => {
        const response = await request.get('/forms/contact')
        expect(response.status()).toBe(200)
        const html = await response.text()
        expect(html).toContain('Contact Sales')
        expect(html).toContain('Work email')
      })

      await test.step('Fetch the form at the custom /contact route — same content', async () => {
        const response = await request.get('/contact')
        expect(response.status()).toBe(200)
      })

      await test.step('Submit the form and assert a row landed in the leads table', async () => {
        const submission = await request.post('/api/forms/contact/submissions', {
          data: {
            name: 'Alice Example',
            email: 'alice@example.com',
            company: 'Acme',
          },
        })
        expect(submission.status()).toBe(201)

        const result = await executeQuery(
          'SELECT name, email, company FROM leads WHERE email = $1',
          ['alice@example.com']
        )
        const rows = result.rows as ReadonlyArray<{
          readonly name: string
          readonly email: string
          readonly company: string
        }>
        expect(rows).toHaveLength(1)
        expect(rows[0]?.name).toBe('Alice Example')
        expect(rows[0]?.company).toBe('Acme')
      })

      await test.step('APP-FORMS-STANDALONE-FORMS-ERROR-INK-REGRESSION + APP-FORMS-323: the hosted and the placed form write their field error in the auth form error style', async () => {
        await startServerWithSchema(leadCaptureWithSignIn, { freshDatabase: true })
        const reference = await authEmailErrorInk(page)
        const hosted = await leadNameErrorInk(page, '/forms/contact')
        expect(hosted.line).toEqual(reference)
        expect(hosted.line.color).not.toBe(hosted.label.color)
        const placed = await leadNameErrorInk(page, '/talk-to-sales')
        expect(placed.line).toEqual(reference)
      })

      await test.step('APP-FORMS-419: the hosted form page links the icon the app declares', async () => {
        await startServerWithSchema(bakeryOrdersApp, { freshDatabase: true })
        const declared = iconHrefOf(await (await request.get('/')).text())
        const linked = iconHrefOf(await (await request.get('/forms/order')).text())
        expect(new URL(linked ?? '', 'http://app.test/forms/order').pathname).toBe(
          new URL(declared ?? '', 'http://app.test/').pathname
        )
      })

      await test.step('APP-FORMS-617: a signed-in reader finds a link back to the app and Sign out above the form and its success screen, and Sign out ends her session', async () => {
        await startServerWithSchema(staffSurveyApp, { freshDatabase: true })
        await createAuthenticatedUser(SURVEY_MEMBER)
        await page.goto('/forms/staff-survey')
        await expect(page.getByLabel('How was your week?')).toBeVisible()
        await expectWayOut(page)
        await page.getByLabel('How was your week?').fill('Busy but good')
        await page.getByRole('button', { name: /submit/i }).click()
        await expect(page.getByLabel('How was your week?')).toBeHidden()
        await expect(page.getByText('Thank you, your answer is in')).toBeVisible()
        await expectWayOut(page)
        await page.getByRole('button', { name: 'Sign out' }).click()
        await expect(page).not.toHaveURL(/\/forms\/staff-survey$/)
        const session = await page.request.get('/api/auth/get-session')
        expect(await session.text()).not.toContain(SURVEY_MEMBER.email)
      })

      await test.step('APP-FORMS-618: the "already answered" notice keeps the way out, and a signed-out visitor gets no account control', async () => {
        await startServerWithSchema(staffSurveyApp, { freshDatabase: true })
        await createAuthenticatedUser(SURVEY_MEMBER)
        const answered = await page.request.post('/api/forms/staff-survey/submissions', {
          data: { mood: 'Quiet week' },
        })
        expect([200, 201]).toContain(answered.status())
        await page.goto('/forms/staff-survey')
        await expect(page.getByText(/already answered/i)).toBeVisible()
        await expectWayOut(page)
        await page.context().clearCookies()
        const anonymous = await (await request.get('/forms/staff-survey')).text()
        expect(anonymous).not.toContain('Sign out')
      })

      await test.step('APP-FORMS-619: a second answer sent without scripts is answered with the "already answered" notice and its way out', async () => {
        await startServerWithSchema(staffSurveyApp, { freshDatabase: true })
        await createAuthenticatedUser(SURVEY_MEMBER)
        await page.goto('/forms/staff-survey')
        const noScripts = await browser.newContext({
          javaScriptEnabled: false,
          baseURL: new URL(page.url()).origin,
          storageState: await page.context().storageState(),
        })
        const first = await noScripts.newPage()
        const second = await noScripts.newPage()
        await first.goto('/forms/staff-survey')
        await second.goto('/forms/staff-survey')
        await first.getByLabel('How was your week?').fill('Busy but good')
        await first.getByRole('button', { name: /submit/i }).click()
        await expect(first.getByLabel('How was your week?')).toBeHidden()
        await second.getByLabel('How was your week?').fill('Quiet after all')
        await second.getByRole('button', { name: /submit/i }).click()
        await expect(second.getByText(/already answered/i)).toBeVisible()
        await expectWayOut(second)
        await noScripts.close()
      })

      await test.step('APP-FORMS-620: the results page shows a signed-in reader the way out above the summary', async () => {
        await startServerWithSchema(
          {
            ...staffSurveyApp,
            tables: staffSurveyApp.tables.map((table) => ({
              ...table,
              permissions: { create: 'authenticated' as const, read: 'all' as const },
            })),
            forms: staffSurveyApp.forms.map((form) => ({
              ...form,
              results: {
                audience: ['member'],
                minAnswers: 1,
                questions: [{ name: 'mood', latest: 3 }],
              },
            })),
          },
          { freshDatabase: true }
        )
        await createAuthenticatedUser(SURVEY_MEMBER)
        const answered = await page.request.post('/api/forms/staff-survey/submissions', {
          data: { mood: 'Quiet week' },
        })
        expect([200, 201]).toContain(answered.status())
        await page.goto('/forms/staff-survey/results')
        await expect(page.getByText('Quiet week')).toBeVisible()
        await expectWayOut(page)
      })

      await test.step('APP-FORMS-621: a success page draws its buttonLabel and buttonHref link, with scripts and without', async () => {
        await startServerWithSchema(
          {
            name: 'notebook-shop',
            tables: [
              {
                id: 1,
                name: 'leads',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
                  { id: 2, name: 'email', type: 'email' as const, required: true },
                ],
                permissions: { read: 'all' as const, create: 'all' as const },
              },
            ],
            forms: [
              {
                id: 1,
                name: 'contact',
                title: 'Contact',
                submitTo: { table: 'leads' },
                fields: [
                  { kind: 'table-field' as const, column: 'name', label: 'Name', required: true },
                  { kind: 'table-field' as const, column: 'email', label: 'Email', required: true },
                ],
                onSuccess: {
                  type: 'successPage' as const,
                  title: 'Thanks, we will be in touch',
                  buttonLabel: 'Back to the shop',
                  buttonHref: '/shop',
                },
              },
            ],
            pages: [
              {
                name: 'shop',
                path: '/shop',
                meta: { lang: 'en-GB', title: 'Shop', description: 'The shop' },
                components: [
                  { type: 'text' as const, element: 'h1' as const, content: 'Our notebooks' },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        await page.goto('/forms/contact')
        await page.getByLabel('Name').fill('Noor Haddad')
        await page.getByLabel('Email').fill('noor@haddad.example')
        await page.getByRole('button', { name: /submit/i }).click()
        await expect(
          page.getByRole('heading', { name: 'Thanks, we will be in touch' })
        ).toBeVisible()
        const link = page.getByRole('link', { name: 'Back to the shop' })
        await expect(link).toBeVisible()
        await link.click()
        await expect(page).toHaveURL(/\/shop$/)
        await expect(page.getByRole('heading', { name: 'Our notebooks' })).toBeVisible()
        const noScript = await browser.newContext({
          baseURL: new URL(page.url()).origin,
          javaScriptEnabled: false,
        })
        const plain = await noScript.newPage()
        await plain.goto('/forms/contact')
        await plain.getByLabel('Name').fill('Ilan Mercier')
        await plain.getByLabel('Email').fill('ilan@mercier.example')
        await plain.getByRole('button', { name: /submit/i }).click()
        await expect(
          plain.getByRole('heading', { name: 'Thanks, we will be in touch' })
        ).toBeVisible()
        await expect(plain.getByRole('link', { name: 'Back to the shop' })).toHaveAttribute(
          'href',
          '/shop'
        )
        await noScript.close()
      })
    }
  )
})

test.describe('US-FORMS-STANDALONE-FORMS: a hosted form writes its field errors in the error style', () => {
  test(
    'APP-FORMS-323: a field error on a hosted form, on its own page and placed on a page, has the colour and size of the auth form field error, not those of body text',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a lead form hosted at /forms/contact and placed on /talk-to-sales,
      // and a sign-in page on the same app
      await startServerWithSchema(leadCaptureWithSignIn)

      // AND: the sign-in form error line, the reference the design system draws
      const reference = await authEmailErrorInk(page)

      // WHEN: a visitor submits the hosted form with its name left empty
      const hosted = await leadNameErrorInk(page, '/forms/contact')

      // THEN: the line under the name field has the reference colour and size
      expect(hosted.line).toEqual(reference)

      // AND: it is not drawn like the label above it, which is body text
      expect(hosted.line.color).not.toBe(hosted.label.color)

      // WHEN: the same form, placed on a page, is submitted the same way
      const placed = await leadNameErrorInk(page, '/talk-to-sales')

      // THEN: its error line looks the same
      expect(placed.line).toEqual(reference)
    }
  )
})

// ============================================================================
// A hosted form keeps a signed-in reader's way out (APP-FORMS-617, -618)
//
// A signed-in reader finds, above a hosted form and above every closing screen, a link
// back to the app and Sign out, so a members-only form that takes one answer per
// account never leaves her on "already answered" with nothing to press. A signed-out
// visitor's page and an embedded form carry neither.

const SURVEY_MEMBER = {
  email: 'ines.morel@atelier-nord.example',
  password: 'Atelier-Survey-2026!',
  name: 'Inès Morel',
}

/** A workshop's members-only staff survey, one answer per account. */
const staffSurveyApp = {
  name: 'atelier-nord-survey',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'survey_answers',
      fields: [{ id: 1, name: 'mood', type: 'single-line-text' as const, required: true }],
      permissions: { create: 'authenticated' as const, read: ['admin'] as const },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'staff-survey',
      title: 'Staff survey',
      submitTo: { table: 'survey_answers' },
      access: { require: 'authenticated' as const, redirectTo: '/sign-in' },
      availability: { oneResponsePer: 'account' as const },
      onSuccess: { type: 'successPage' as const, title: 'Thank you, your answer is in' },
      fields: [{ kind: 'table-field' as const, column: 'mood', label: 'How was your week?' }],
    },
  ],
  pages: [
    {
      name: 'home',
      path: '/',
      meta: { lang: 'en-GB', title: 'Atelier Nord', description: 'The workshop app' },
      access: 'authenticated' as const,
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'Atelier Nord' }],
    },
  ],
}

/** The way out a hosted form offers a signed-in reader. */
const expectWayOut = async (page: Page): Promise<void> => {
  const back = page.getByRole('link', { name: /back to atelier-nord-survey|back to the app/i })
  await expect(back).toBeVisible()
  expect(new URL((await back.getAttribute('href')) ?? '', 'http://x/').pathname).toBe('/')
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
}

test.describe('US-FORMS-STANDALONE-FORMS: a hosted form keeps a signed-in reader’s way out', () => {
  test(
    'APP-FORMS-617: a form at its own address shows a signed-in reader a link back to the app and Sign out, above the form and above its success screen, and Sign out ends her session',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, createAuthenticatedUser }) => {
      // GIVEN: Inès, a member, signed in, on the staff survey
      await startServerWithSchema(staffSurveyApp)
      await createAuthenticatedUser(SURVEY_MEMBER)
      await page.goto('/forms/staff-survey')

      // THEN: above the form, a link back to the app and Sign out
      await expect(page.getByLabel('How was your week?')).toBeVisible()
      await expectWayOut(page)

      // WHEN: she answers
      await page.getByLabel('How was your week?').fill('Busy but good')
      await page.getByRole('button', { name: /submit/i }).click()

      // THEN: she no longer sees the form, she sees its success screen, with the same way out
      await expect(page.getByLabel('How was your week?')).toBeHidden()
      await expect(page.getByText('Thank you, your answer is in')).toBeVisible()
      await expectWayOut(page)

      // WHEN: she presses Sign out
      await page.getByRole('button', { name: 'Sign out' }).click()

      // THEN: her session is gone
      await expect(page).not.toHaveURL(/\/forms\/staff-survey$/)
      const session = await page.request.get('/api/auth/get-session')
      expect(await session.text()).not.toContain(SURVEY_MEMBER.email)
    }
  )

  test(
    'APP-FORMS-618: a form that takes one answer per account shows a reader who has answered the "already answered" notice with a link back to the app and Sign out, while a signed-out visitor is offered no account control',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, request, createAuthenticatedUser }) => {
      // GIVEN: Inès has answered the staff survey once
      await startServerWithSchema(staffSurveyApp)
      await createAuthenticatedUser(SURVEY_MEMBER)
      const answered = await page.request.post('/api/forms/staff-survey/submissions', {
        data: { mood: 'Quiet week' },
      })
      expect([200, 201]).toContain(answered.status())

      // WHEN: she opens it again
      await page.goto('/forms/staff-survey')

      // THEN: the notice says she has answered, with the way out above it
      await expect(page.getByText(/already answered/i)).toBeVisible()
      await expectWayOut(page)

      // AND (control): a signed-out visitor gets no account control
      await page.context().clearCookies()
      const anonymous = await (await request.get('/forms/staff-survey')).text()
      expect(anonymous).not.toContain('Sign out')
    }
  )
})

// ============================================================================
// The way out on the remaining screens of a hosted form (APP-FORMS-619, -620)
//
// The answer to a repeated native submission and the results page carry the same link
// back to the app and Sign out for a signed-in reader.

test.describe('US-FORMS-STANDALONE-FORMS: the way out on every screen of a hosted form', () => {
  test(
    'APP-FORMS-619: a second answer sent without scripts, from a form opened before the first was sent, is answered with the "already answered" notice and its link back to the app and Sign out',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, browser, page, createAuthenticatedUser }) => {
      // GIVEN: Inès signed in, the staff survey open twice in a browser that runs no scripts
      await startServerWithSchema(staffSurveyApp)
      await createAuthenticatedUser(SURVEY_MEMBER)
      await page.goto('/forms/staff-survey')
      const noScripts = await browser.newContext({
        javaScriptEnabled: false,
        baseURL: new URL(page.url()).origin,
        storageState: await page.context().storageState(),
      })
      const first = await noScripts.newPage()
      const second = await noScripts.newPage()
      await first.goto('/forms/staff-survey')
      await second.goto('/forms/staff-survey')

      // WHEN: she answers in the first, then sends the second
      await first.getByLabel('How was your week?').fill('Busy but good')
      await first.getByRole('button', { name: /submit/i }).click()
      await expect(first.getByLabel('How was your week?')).toBeHidden()
      await second.getByLabel('How was your week?').fill('Quiet after all')
      await second.getByRole('button', { name: /submit/i }).click()

      // THEN: the answer says she has answered, with the way out above it
      await expect(second.getByText(/already answered/i)).toBeVisible()
      await expectWayOut(second)
      await noScripts.close()
    }
  )

  test(
    'APP-FORMS-620: the results page of a form shows a signed-in reader a link back to the app and Sign out above the summary',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, createAuthenticatedUser }) => {
      // GIVEN: the staff survey publishing its latest answers to every signed-in member
      await startServerWithSchema({
        ...staffSurveyApp,
        tables: staffSurveyApp.tables.map((table) => ({
          ...table,
          permissions: { create: 'authenticated' as const, read: 'all' as const },
        })),
        forms: staffSurveyApp.forms.map((form) => ({
          ...form,
          results: {
            audience: ['member'],
            minAnswers: 1,
            questions: [{ name: 'mood', latest: 3 }],
          },
        })),
      })
      await createAuthenticatedUser(SURVEY_MEMBER)
      const answered = await page.request.post('/api/forms/staff-survey/submissions', {
        data: { mood: 'Quiet week' },
      })
      expect([200, 201]).toContain(answered.status())

      // WHEN: she opens the results
      await page.goto('/forms/staff-survey/results')

      // THEN: the summary is drawn, with the way out above it
      await expect(page.getByText('Quiet week')).toBeVisible()
      await expectWayOut(page)
    }
  )

  test(
    'APP-FORMS-621: a success page declaring buttonLabel and buttonHref draws that link after sending, with scripts and without, and it goes where buttonHref says',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, browser }) => {
      // GIVEN: a contact form whose success page links back to the shop
      await startServerWithSchema({
        name: 'notebook-shop',
        tables: [
          {
            id: 1,
            name: 'leads',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
              { id: 2, name: 'email', type: 'email' as const, required: true },
            ],
            permissions: { read: 'all' as const, create: 'all' as const },
          },
        ],
        forms: [
          {
            id: 1,
            name: 'contact',
            title: 'Contact',
            submitTo: { table: 'leads' },
            fields: [
              { kind: 'table-field' as const, column: 'name', label: 'Name', required: true },
              { kind: 'table-field' as const, column: 'email', label: 'Email', required: true },
            ],
            onSuccess: {
              type: 'successPage' as const,
              title: 'Thanks, we will be in touch',
              buttonLabel: 'Back to the shop',
              buttonHref: '/shop',
            },
          },
        ],
        pages: [
          {
            name: 'shop',
            path: '/shop',
            meta: { lang: 'en-GB', title: 'Shop', description: 'The shop' },
            components: [
              { type: 'text' as const, element: 'h1' as const, content: 'Our notebooks' },
            ],
          },
        ],
      })

      // WHEN: a visitor sends the form in a browser running scripts
      await page.goto('/forms/contact')
      await page.getByLabel('Name').fill('Noor Haddad')
      await page.getByLabel('Email').fill('noor@haddad.example')
      await page.getByRole('button', { name: /submit/i }).click()

      // THEN: the success page shows the link, and it opens the shop
      await expect(page.getByRole('heading', { name: 'Thanks, we will be in touch' })).toBeVisible()
      const link = page.getByRole('link', { name: 'Back to the shop' })
      await expect(link).toBeVisible()
      await link.click()
      await expect(page).toHaveURL(/\/shop$/)
      await expect(page.getByRole('heading', { name: 'Our notebooks' })).toBeVisible()

      // WHEN: another visitor sends it without scripts
      const noScript = await browser.newContext({
        baseURL: new URL(page.url()).origin,
        javaScriptEnabled: false,
      })
      const plain = await noScript.newPage()
      await plain.goto('/forms/contact')
      await plain.getByLabel('Name').fill('Ilan Mercier')
      await plain.getByLabel('Email').fill('ilan@mercier.example')
      await plain.getByRole('button', { name: /submit/i }).click()

      // THEN: the page the post answers with shows the same link to the shop
      await expect(
        plain.getByRole('heading', { name: 'Thanks, we will be in touch' })
      ).toBeVisible()
      await expect(plain.getByRole('link', { name: 'Back to the shop' })).toHaveAttribute(
        'href',
        '/shop'
      )
      await noScript.close()
    }
  )
})
