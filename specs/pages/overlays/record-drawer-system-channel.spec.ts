/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { Locator, Page, Request } from '@playwright/test'

/**
 * E2E specs for a system-bound sheet following a channel
 *
 * User Story: US-PAGES-OVERLAYS-RECORD-DRAWER-SYSTEM-CHANNEL
 * Source: src/domain/models/app/pages/components/system-detail-source.ts
 *         → SystemDetailSourceSchema.bindTo, .sharedFilter (SharedFilterBindingSchema by reference)
 *
 * A contact form's inbox, built by the app itself over the admin submissions
 * endpoints: a search box and a Reveal answers switch publish on one channel,
 * the grid lists the submissions, and a sheet opens one. The sheet takes
 * `reveal` from the channel and nothing else, so it shows a submission's
 * answers exactly while the switch is on — and the search text never reaches
 * its read. The instance allows body capture, and the reader is an admin, so a
 * missing answer can only mean the sheet did not ask for it.
 */

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Inbox Admin' }
const CHANNEL = 'inbox-filter'
const INES = { email: 'ines.garnier@example.com', message: 'Do you offer a non-profit rate?' }

const inboxApp = {
  name: 'contact-inbox',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'leads',
      fields: [
        { id: 1, name: 'email', type: 'single-line-text' as const },
        { id: 2, name: 'message', type: 'long-text' as const },
      ],
    },
  ],
  forms: [
    {
      id: 1,
      name: 'contact',
      title: 'Contact',
      submitTo: { table: 'leads' },
      fields: [
        { kind: 'table-field' as const, column: 'email', required: true },
        { kind: 'table-field' as const, column: 'message' },
      ],
    },
  ],
  pages: [
    {
      name: 'inbox',
      path: '/inbox',
      meta: { lang: 'en-GB', title: 'Inbox', description: 'Contact form submissions' },
      components: [
        {
          type: 'search-input',
          placeholder: 'Search submissions',
          props: { 'aria-label': 'Search submissions' },
          publishes: { bindTo: CHANNEL, param: 'q' },
        },
        {
          type: 'switch',
          props: { id: 'reveal', 'aria-label': 'Reveal answers' },
          publishes: { bindTo: CHANNEL, param: 'reveal' },
        },
        {
          type: 'table',
          props: { 'aria-label': 'Submissions' },
          dataSource: {
            system: {
              endpoint: '/api/admin/forms/contact/submissions',
              rowsKey: 'items',
              idKey: 'id',
              bindTo: CHANNEL,
              sharedFilter: {},
            },
          },
          columns: [
            { field: 'status', label: 'Status' },
            { field: 'submittedAt', label: 'Received', format: 'datetime' as const },
          ],
          onRowClick: { action: 'openSheet' as const, component: 'submission' },
        },
        {
          type: 'sheet',
          id: 'submission',
          role: 'region' as const,
          props: { title: 'Submission' },
          canEdit: false,
          dataSource: {
            system: {
              endpoint: '/api/admin/forms/contact/submissions/:id',
              bindTo: CHANNEL,
              sharedFilter: { params: ['reveal'] },
            },
          },
          recordFields: [
            { name: 'status', type: 'single-line-text', label: 'Status' },
            { name: 'body', type: 'json', renderAs: 'key-value' as const, label: 'Answers' },
          ],
        },
      ],
    },
  ],
}

/**
 * The same inbox whose sheet also lists `reviewedAt`, a date-time the
 * submission endpoint never returns — the shape of a detail envelope missing
 * one of the fields its sheet declares.
 */
const inboxAppWithReviewed: typeof inboxApp = {
  ...inboxApp,
  pages: inboxApp.pages.map((inboxPage) => ({
    ...inboxPage,
    components: inboxPage.components.map((component) =>
      'recordFields' in component && component.recordFields !== undefined
        ? {
            ...component,
            recordFields: [
              ...component.recordFields,
              { name: 'reviewedAt', type: 'datetime', label: 'Reviewed' },
            ],
          }
        : component
    ),
  })) as typeof inboxApp.pages,
}

/**
 * Boot the inbox on an instance that allows body capture, as the admin, with
 * one submission, and answer that submission's id — the one thing the inbox's
 * search matches on an anonymous submission (it never searches the answers).
 */
async function bootInbox(
  startServerWithSchema: (app: typeof inboxApp, options: object) => Promise<unknown>,
  signIn: (credentials: { email: string; password: string }) => Promise<unknown>,
  page: Page,
  app: typeof inboxApp = inboxApp
): Promise<string> {
  await startServerWithSchema(app, {
    adminBootstrap: ADMIN,
    env: { ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED: 'true' },
  })
  await signIn({ email: ADMIN.email, password: ADMIN.password })
  const submitted = await page.request.post('/api/forms/contact/submissions', { data: INES })
  expect(submitted.ok()).toBe(true)
  const listed = await page.request.get('/api/admin/forms/contact/submissions')
  expect(listed.ok()).toBe(true)
  const { items } = (await listed.json()) as { items: ReadonlyArray<{ id: string }> }
  expect(items).toHaveLength(1)
  return items[0]!.id
}

/** Every request the page sends to ONE submission's detail endpoint, in order. */
function recordDetailReads(page: Page): URL[] {
  const reads: URL[] = []
  page.on('request', (request: Request) => {
    const url = new URL(request.url())
    if (/^\/api\/admin\/forms\/contact\/submissions\/[^/]+$/.test(url.pathname)) reads.push(url)
  })
  return reads
}

/**
 * Open the only submission's sheet from its row; resolves once its status is
 * in the sheet. A submission from the public form is stored `done`.
 */
async function openSubmission(page: Page): Promise<Locator> {
  const grid = page.getByRole('table', { name: 'Submissions' })
  await expect(grid.locator('tbody tr[data-row-id]')).toHaveCount(1)
  await grid.locator('tbody tr[data-row-id]').first().click()
  const sheet = page.getByRole('region', { name: 'Submission' })
  // Positive control: the record is in the sheet before an answer is said absent.
  await expect(sheet.getByText('Status', { exact: true })).toBeVisible()
  await expect(sheet.locator('[data-field="status"]')).toHaveText('done')
  return sheet
}

test.describe('US-PAGES-OVERLAYS-RECORD-DRAWER-SYSTEM-CHANNEL: Record drawer system channel', () => {
  test(
    'APP-PAGES-DRAWER-SYSTEM-CHANNEL-001: should add the params its channel publishes to the detail read, so with Reveal answers on the sheet shows the answers',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: the inbox, one submission, an admin on an instance allowing capture
      await bootInbox(startServerWithSchema, signIn, page)
      const reads = recordDetailReads(page)
      await page.goto('/inbox')

      // WHEN: the admin turns on Reveal answers, then opens the submission
      await page.getByRole('switch', { name: 'Reveal answers' }).click()
      const sheet = await openSubmission(page)

      // THEN: the sheet lists the submission's answers
      await expect(sheet).toContainText(INES.message)
      await expect(sheet).toContainText(INES.email)

      // AND: the detail read carried the channel's reveal
      expect(reads.some((url) => url.searchParams.get('reveal') === 'true')).toBe(true)
    }
  )

  test(
    'APP-PAGES-DRAWER-SYSTEM-CHANNEL-002: should read without the param while nothing is published, and read with it on the same row once it is',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: the inbox with Reveal answers off
      await bootInbox(startServerWithSchema, signIn, page)
      const reads = recordDetailReads(page)
      await page.goto('/inbox')

      // WHEN: the admin opens the submission
      const closed = await openSubmission(page)

      // THEN: no answer is in the sheet, and its read asked for none
      await expect(closed).not.toContainText(INES.message)
      expect(reads.length).toBeGreaterThan(0)
      expect(reads.every((url) => !url.searchParams.has('reveal'))).toBe(true)

      // WHEN: the admin closes it, turns on Reveal answers and opens the same row
      await closed.getByRole('button', { name: 'Close' }).click()
      await expect(closed).toBeHidden()
      await page.getByRole('switch', { name: 'Reveal answers' }).click()
      const revealed = await openSubmission(page)

      // THEN: the sheet reads the record again, with the param, and shows the answers
      await expect(revealed).toContainText(INES.message)
      expect(reads.at(-1)?.searchParams.get('reveal')).toBe('true')
    }
  )

  test(
    'APP-PAGES-DRAWER-SYSTEM-CHANNEL-003: should leave out of the detail read a param the channel publishes and sharedFilter.params does not name',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: the inbox, the admin searching for the submission by its id and revealing answers
      const submissionId = await bootInbox(startServerWithSchema, signIn, page)
      const reads = recordDetailReads(page)
      await page.goto('/inbox')
      await page
        .getByRole('searchbox', { name: 'Search submissions' })
        .fill(submissionId.slice(0, 8))
      await page.getByRole('switch', { name: 'Reveal answers' }).click()

      // WHEN: the admin opens the submission the search found
      const sheet = await openSubmission(page)

      // THEN: the sheet took the reveal it names — the answers are there …
      await expect(sheet).toContainText(INES.message)
      expect(reads.some((url) => url.searchParams.get('reveal') === 'true')).toBe(true)

      // AND: … and the search text, which the grid's read carries, never reached its read
      expect(reads.every((url) => !url.searchParams.has('q'))).toBe(true)
    }
  )

  test(
    'APP-PAGES-DRAWER-SYSTEM-CHANNEL-004: should read a refused record once and say it could not be read, instead of drawing its fields empty',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: the inbox on an instance that does NOT allow body capture, so a
      // detail read asking for the answers is refused 403 — the endpoint's own
      // rule, which the sheet does not second-guess
      await startServerWithSchema(inboxApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      expect((await page.request.post('/api/forms/contact/submissions', { data: INES })).ok()).toBe(
        true
      )
      const refused: number[] = []
      page.on('response', (response) => {
        const url = new URL(response.url())
        if (/^\/api\/admin\/forms\/contact\/submissions\/[^/]+$/.test(url.pathname)) {
          refused.push(response.status())
        }
      })
      await page.goto('/inbox')

      // WHEN: the admin turns on Reveal answers and opens the submission
      await page.getByRole('switch', { name: 'Reveal answers' }).click()
      const grid = page.getByRole('table', { name: 'Submissions' })
      await expect(grid.locator('tbody tr[data-row-id]')).toHaveCount(1)
      await grid.locator('tbody tr[data-row-id]').first().click()
      const sheet = page.getByRole('region', { name: 'Submission' })

      // THEN: the sheet says the record could not be read
      await expect(sheet.getByText('This record couldn’t be read.', { exact: true })).toBeVisible()

      // AND: it draws none of the record's fields — no Status heading over an
      // empty value, no Answers
      await expect(sheet.getByText('Status', { exact: true })).toHaveCount(0)
      await expect(sheet.locator('[data-field="status"]')).toHaveCount(0)
      await expect(sheet).not.toContainText('undefined')

      // AND: the refusal was asked ONCE. A 403 is an answer, not a failure to
      // reach the server, so asking again only repeats it. The wait spans the
      // query client's first retry, which would fire after one second.
      await page.waitForTimeout(2500)
      // 403 OK: an instance policy refusing the reveal of a submission this admin may read — not an access check hiding a record
      expect(refused).toEqual([403])
    }
  )

  test(
    'APP-PAGES-DRAWER-SYSTEM-CHANNEL-005: should draw a date-time field the record does not carry as the empty marker, never as undefined',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: the inbox whose sheet also lists a "Reviewed" date-time the
      // submission endpoint never returns
      await bootInbox(startServerWithSchema, signIn, page, inboxAppWithReviewed)
      await page.goto('/inbox')

      // WHEN: the admin opens the submission
      const sheet = await openSubmission(page)

      // THEN: the missing date-time reads the empty marker the grid uses
      await expect(sheet.locator('[data-field="reviewedAt"]')).toHaveText('—')

      // AND: nowhere in the sheet is a missing value printed as `undefined`
      // or as an invalid date
      await expect(sheet).not.toContainText('undefined')
      await expect(sheet).not.toContainText('Invalid Date')
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — one workflow over every criterion above
  // ==========================================================================
  test(
    'APP-PAGES-DRAWER-SYSTEM-CHANNEL-REGRESSION: an admin opens a submission, turns on Reveal answers and reads its answers, while the search text stays out of the read',
    { tag: '@regression' },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: the inbox, one submission, an admin on an instance allowing capture
      const submissionId = await bootInbox(startServerWithSchema, signIn, page)
      const reads = recordDetailReads(page)
      await page.goto('/inbox')

      await test.step('APP-PAGES-DRAWER-SYSTEM-CHANNEL-002: with nothing published the sheet reads no answers', async () => {
        const sheet = await openSubmission(page)
        await expect(sheet).not.toContainText(INES.message)
        expect(reads.every((url) => !url.searchParams.has('reveal'))).toBe(true)
        await sheet.getByRole('button', { name: 'Close' }).click()
        await expect(sheet).toBeHidden()
      })

      await test.step('APP-PAGES-DRAWER-SYSTEM-CHANNEL-001: with Reveal answers on the sheet shows the answers', async () => {
        await page
          .getByRole('searchbox', { name: 'Search submissions' })
          .fill(submissionId.slice(0, 8))
        await page.getByRole('switch', { name: 'Reveal answers' }).click()
        const sheet = await openSubmission(page)
        await expect(sheet).toContainText(INES.message)
        expect(reads.at(-1)?.searchParams.get('reveal')).toBe('true')
      })

      await test.step('APP-PAGES-DRAWER-SYSTEM-CHANNEL-003: the search text never reaches the detail read', async () => {
        expect(reads.every((url) => !url.searchParams.has('q'))).toBe(true)
      })

      await test.step('APP-PAGES-DRAWER-SYSTEM-CHANNEL-005: a date-time the record does not carry reads the empty marker', async () => {
        await startServerWithSchema(inboxAppWithReviewed, {
          adminBootstrap: ADMIN,
          env: { ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED: 'true' },
          freshDatabase: true,
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        expect(
          (await page.request.post('/api/forms/contact/submissions', { data: INES })).ok()
        ).toBe(true)
        await page.goto('/inbox')
        const sheet = await openSubmission(page)
        await expect(sheet.locator('[data-field="reviewedAt"]')).toHaveText('—')
        await expect(sheet).not.toContainText('undefined')
      })

      await test.step('APP-PAGES-DRAWER-SYSTEM-CHANNEL-004: a refused read is made once and the sheet says the record could not be read', async () => {
        await startServerWithSchema(inboxApp, { adminBootstrap: ADMIN, freshDatabase: true })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        expect(
          (await page.request.post('/api/forms/contact/submissions', { data: INES })).ok()
        ).toBe(true)
        const refused: number[] = []
        page.on('response', (response) => {
          const url = new URL(response.url())
          if (/^\/api\/admin\/forms\/contact\/submissions\/[^/]+$/.test(url.pathname)) {
            refused.push(response.status())
          }
        })
        await page.goto('/inbox')
        await page.getByRole('switch', { name: 'Reveal answers' }).click()
        const grid = page.getByRole('table', { name: 'Submissions' })
        await expect(grid.locator('tbody tr[data-row-id]')).toHaveCount(1)
        await grid.locator('tbody tr[data-row-id]').first().click()
        const sheet = page.getByRole('region', { name: 'Submission' })
        await expect(
          sheet.getByText('This record couldn’t be read.', { exact: true })
        ).toBeVisible()
        await expect(sheet).not.toContainText('undefined')
        await page.waitForTimeout(2500)
        // 403 OK: the refusal is the body-capture policy, not an access check.
        expect(refused).toEqual([403])
      })
    }
  )
})
