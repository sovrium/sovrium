/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures'
import { extractUrlFromEmail, type MailpitHelper } from '@/specs/fixtures/email'
import { TEST_INTERNAL_SCHEDULER_TOKEN } from '@/specs/fixtures/test-constants'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Form Save and Resume
 *
 * User Story: US-FORMS-SAVE-AND-RESUME
 * Schema: src/domain/models/app/forms/save-and-resume.ts
 *
 * A form declaring `saveAndResume: { enabled: true }` lets a submitter keep a
 * partial answer: `POST /api/forms/{name}/drafts` with `{ email, data }`
 * stores the answers as a ledger row in status `draft` and mails a resume link
 * `/forms/{name}?resume=<token>` to the address. The token travels ONLY in the
 * mail (never in the response) and is stored only as a hash. Submitting with
 * `?resume=<token>` consumes the draft. A link older than `expiresIn`, already
 * used, or unknown opens the form empty with the same notice, so the three
 * cannot be told apart.

 */

const applicationsTable = {
  id: 1,
  name: 'applications',
  fields: [
    { id: 1, name: 'organisation', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'project_summary', type: 'long-text' as const, required: true },
    { id: 3, name: 'budget', type: 'integer' as const, required: true },
  ],
}

const grantForm = (saveAndResume?: { readonly enabled: boolean; readonly expiresIn?: string }) => ({
  id: 1,
  name: 'grant-application',
  title: 'Community Grant 2026',
  submitTo: { table: 'applications' },
  ...(saveAndResume === undefined ? {} : { saveAndResume }),
  fields: [
    { kind: 'table-field' as const, column: 'organisation', required: true },
    { kind: 'table-field' as const, column: 'project_summary', required: true },
    { kind: 'table-field' as const, column: 'budget', required: true },
  ],
})

/** The subject every resume mail carries, matched whole. */
const RESUME_SUBJECT = /\bresume\b|continue/i

/**
 * Wait for the resume mail sent to `address` and return the link's path +
 * query, so it is followed on the test server's own origin.
 */
async function expectResumeLinkMailedTo(
  mailpit: MailpitHelper,
  address: string,
  formName = 'grant-application'
): Promise<string> {
  const email = await mailpit.waitForEmail(
    (e) => e.To[0]?.Address === address && RESUME_SUBJECT.test(e.Subject)
  )
  const href = extractUrlFromEmail(email.HTML, new RegExp(`/forms/${formName}\\?resume=`))
  expect(href).not.toBeNull()
  const link = new URL((href ?? '').replaceAll('&amp;', '&'))
  expect(link.searchParams.get('resume')).toBeTruthy()
  return `${link.pathname}${link.search}`
}

/**
 * A form's markup with its submission key blanked. Every render of a form
 * carries its own fresh key, so two renders of the same page differ there and
 * only there.
 */
const withoutSubmissionKey = (html: string): string =>
  html.replace(/<input\b[^>]*\bname="_idempotency"[^>]*>/g, (input) =>
    input.replace(/\bvalue="[^"]*"/, 'value=""')
  )

/**
 * The same grant application on two more layouts (APP-FORMS-SAVE-RESUME-009..011):
 * in two steps, and one question at a time.
 */
const grantInSteps = {
  ...grantForm({ enabled: true }),
  id: 3,
  name: 'grant-steps',
  title: 'Community Grant in steps',
  layout: 'multi-step' as const,
  steps: [
    { id: 'organisation', title: 'Your organisation', fields: ['organisation'] },
    { id: 'project', title: 'Your project', fields: ['project_summary', 'budget'] },
  ],
}
const grantOneQuestion = {
  ...grantForm({ enabled: true }),
  id: 4,
  name: 'grant-quick',
  title: 'Community Grant, one question at a time',
  layout: 'one-question' as const,
}
const everyLayoutApp = {
  name: 'save-resume-every-layout-app',
  tables: [
    {
      ...applicationsTable,
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  forms: [grantInSteps, grantOneQuestion],
}

/**
 * A member onboarding form that keeps a signed-in member's answers as she types
 * (APP-FORMS-SAVE-RESUME-012..014).
 */
const membersTable = {
  id: 2,
  name: 'members',
  fields: [
    { id: 1, name: 'full_name', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'company', type: 'single-line-text' as const },
    { id: 3, name: 'goals', type: 'long-text' as const, required: true },
  ],
  permissions: {
    read: ['admin'],
    create: 'authenticated',
    update: ['admin'],
    delete: ['admin'],
  } as const,
}
const onboardingForm = (access: { readonly require: 'all' | 'authenticated' }) => ({
  id: 5,
  name: 'member-onboarding',
  title: 'Member onboarding',
  submitTo: { table: 'members' },
  access,
  saveAndResume: { enabled: true, autosave: true },
  fields: [
    { kind: 'table-field' as const, column: 'full_name', required: true },
    { kind: 'table-field' as const, column: 'company' },
    { kind: 'table-field' as const, column: 'goals', required: true },
    {
      kind: 'standalone' as const,
      name: 'welcome_rating',
      label: 'How did your welcome go?',
      inputType: 'matrix' as const,
      matrix: {
        rows: [
          { value: 'call', label: 'Welcome call' },
          { value: 'access', label: 'Access to the workspace' },
        ],
        columns: [
          { value: 'poor', label: 'Poor' },
          { value: 'fair', label: 'Fair' },
          { value: 'good', label: 'Good' },
        ],
      },
    },
    {
      kind: 'standalone' as const,
      name: 'first_help',
      label: 'What should we help with first?',
      inputType: 'ranking' as const,
      options: [
        { value: 'mentor', label: 'A mentor' },
        { value: 'desk', label: 'A desk' },
        { value: 'tools', label: 'Software licences' },
      ],
    },
  ],
})
const autosaveApp = {
  name: 'save-resume-autosave-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [membersTable],
  forms: [onboardingForm({ require: 'authenticated' })],
}

/** The notice a resumed autosaved form shows. */
const RESTORED = /restored/i

/** The answers a member's autosaved draft holds, read from the ledger. */
const autosavedFullName = async (executeQuery: ExecuteQueryFn): Promise<unknown> =>
  (
    await executeQuery(
      `SELECT data->>'full_name' AS full_name FROM system.form_submissions
       WHERE form_name = 'member-onboarding' AND status = 'draft'`
    )
  ).rows[0]?.full_name

/** Press "Save and continue later" where the respondent stands, and send the link to `address`. */
async function saveForLaterTo(page: Page, address: string): Promise<void> {
  await page.getByRole('button', { name: /save and continue later/i }).click()
  await page.getByLabel('Your email address').fill(address)
  await page.getByRole('button', { name: 'Send me the link' }).click()
  await expect(page.locator('[data-save-later-status]')).toBeVisible()
}

/** Answer the welcome grid and move Software licences to the top of the ranking. */
async function answerGridAndRanking(page: Page): Promise<void> {
  await page
    .getByRole('radiogroup', { name: 'Welcome call' })
    .getByRole('radio', { name: 'Good', exact: true })
    .click()
  await page
    .getByRole('radiogroup', { name: 'Access to the workspace' })
    .getByRole('radio', { name: 'Fair', exact: true })
    .click()
  await page.getByRole('button', { name: 'Move Software licences up' }).click()
  await page.getByRole('button', { name: 'Move Software licences up' }).click()
}

/** The welcome grid and the ranking an autosaved draft holds, read from the ledger. */
const autosavedShapes = async (executeQuery: ExecuteQueryFn): Promise<unknown> => {
  const row = (
    await executeQuery(
      `SELECT data FROM system.form_submissions
       WHERE form_name = 'member-onboarding' AND status = 'draft'`
    )
  ).rows[0] as { data?: unknown } | undefined
  const data = (typeof row?.data === 'string' ? JSON.parse(row.data) : row?.data) as
    Readonly<Record<string, unknown>> | undefined
  return { welcome_rating: data?.['welcome_rating'], first_help: data?.['first_help'] }
}

/** The grid answered and the ranking set, as the reopened form draws them. */
async function expectGridAndRankingRestored(page: Page): Promise<void> {
  await expect(
    page
      .getByRole('radiogroup', { name: 'Welcome call' })
      .getByRole('radio', { name: 'Good', exact: true })
  ).toBeChecked()
  await expect(
    page
      .getByRole('radiogroup', { name: 'Access to the workspace' })
      .getByRole('radio', { name: 'Fair', exact: true })
  ).toBeChecked()
  await expect(
    page.getByRole('list', { name: 'What should we help with first?' }).getByRole('listitem')
  ).toHaveText([/Software licences/, /A mentor/, /A desk/])
  await expect(page.getByRole('checkbox', { name: 'Keep this order' })).toBeChecked()
}

test.describe('US-FORMS-SAVE-AND-RESUME: a submitter saves a long form and finishes it later', () => {
  // ============================================================================
  // @spec tests
  // ============================================================================

  test(
    'APP-FORMS-SAVE-RESUME-001: a form with saveAndResume enabled offers a save-and-continue-later action, and one without it does not',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Two forms over the same table, one with save and resume enabled
      await startServerWithSchema({
        name: 'save-resume-action-app',
        tables: [
          {
            ...applicationsTable,
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [
          grantForm({ enabled: true }),
          { ...grantForm(), id: 2, name: 'quick-application', title: 'Quick Application' },
        ],
      })

      // WHEN: A visitor opens the form with save and resume
      await page.goto('/forms/grant-application')

      // THEN: A save-and-continue-later action sits beside the submit button
      await expect(page.locator('button[type="submit"]')).toBeVisible()
      await expect(page.getByRole('button', { name: /save and continue later/i })).toBeVisible()

      // WHEN: The same visitor opens the form without it
      await page.goto('/forms/quick-application')

      // THEN: Only the submit button is offered (positive control: it renders)
      await expect(page.locator('button[type="submit"]')).toBeVisible()
      await expect(page.getByRole('button', { name: /save and continue later/i })).toHaveCount(0)
    }
  )

  test(
    'APP-FORMS-SAVE-RESUME-002: saving a half-filled form keeps the answers as a draft, mails a resume link, and writes nothing to the bound table',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: A grant form with save and resume enabled
      await startServerWithSchema({
        name: 'save-resume-draft-app',
        tables: [
          {
            ...applicationsTable,
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [grantForm({ enabled: true, expiresIn: '14d' })],
      })
      const address = mailpit.email('amina.draft')

      // WHEN: The applicant saves with the required budget still empty
      const response = await request.post('/api/forms/grant-application/drafts', {
        data: {
          email: address,
          data: { organisation: 'Jardins Partagés de Belleville', project_summary: 'Rooftop beds' },
        },
      })

      // THEN: The draft is accepted despite the missing required field, and the
      // response states when it expires but never carries the token itself
      expect(response.status()).toBe(201)
      const body = (await response.json()) as Record<string, unknown>
      expect(typeof body.expiresAt).toBe('string')
      expect(JSON.stringify(body)).not.toMatch(/resume=|token/i)

      // THEN: A resume link reaches the address the applicant gave
      await expectResumeLinkMailedTo(mailpit, address)

      // THEN: The answers sit in one draft ledger row and nowhere else
      const drafts = await executeQuery(
        `SELECT status, data->>'organisation' AS organisation FROM system.form_submissions
         WHERE form_name = 'grant-application'`
      )
      expect(drafts.rows).toEqual([
        { status: 'draft', organisation: 'Jardins Partagés de Belleville' },
      ])
      const rows = await executeQuery(`SELECT COUNT(*)::int AS count FROM applications`)
      expect(rows.count).toBe(0)
    }
  )

  test(
    'APP-FORMS-SAVE-RESUME-003: opening the resume link reopens the form with the saved answers filled in',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, startServerWithSchema, mailpit }) => {
      // GIVEN: A draft saved for a grant application
      await startServerWithSchema({
        name: 'save-resume-reopen-app',
        tables: [
          {
            ...applicationsTable,
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [grantForm({ enabled: true })],
      })
      const address = mailpit.email('bastien.reopen')
      const saved = await request.post('/api/forms/grant-application/drafts', {
        data: {
          email: address,
          data: {
            organisation: 'Atelier Vélo Solidaire',
            project_summary: 'Repair cafe, twice a month',
          },
        },
      })
      expect(saved.status()).toBe(201)
      const link = await expectResumeLinkMailedTo(mailpit, address)

      // WHEN: The applicant opens the link (another device, no cookie in common)
      await page.context().clearCookies()
      await page.goto(link)

      // THEN: The saved answers are back in their inputs, and the empty one stays empty
      await expect(page.locator('input[name="organisation"]')).toHaveValue('Atelier Vélo Solidaire')
      await expect(page.locator('[name="project_summary"]')).toHaveValue(
        'Repair cafe, twice a month'
      )
      await expect(page.locator('input[name="budget"]')).toHaveValue('')
    }
  )

  test(
    'APP-FORMS-SAVE-RESUME-004: submitting a resumed form creates the record and consumes the draft, so the same link no longer reopens the answers',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: A saved draft and its resume link
      await startServerWithSchema({
        name: 'save-resume-consume-app',
        tables: [
          {
            ...applicationsTable,
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [grantForm({ enabled: true })],
      })
      const address = mailpit.email('chloe.consume')
      await request.post('/api/forms/grant-application/drafts', {
        data: { email: address, data: { organisation: 'Ressourcerie du Canal' } },
      })
      const link = await expectResumeLinkMailedTo(mailpit, address)
      const token = new URL(link, 'http://x').searchParams.get('resume')

      // WHEN: The applicant completes the form and submits it from the link
      const submitted = await request.post(
        `/api/forms/grant-application/submissions?resume=${token}`,
        {
          data: {
            organisation: 'Ressourcerie du Canal',
            project_summary: 'Collect and resell furniture',
            budget: 4200,
          },
        }
      )

      // THEN: The record is created once and the ledger holds the submission, not the draft
      expect(submitted.status()).toBe(201)
      const created = await executeQuery(
        `SELECT organisation, budget FROM applications WHERE organisation = 'Ressourcerie du Canal'`
      )
      expect(created.rows).toEqual([{ organisation: 'Ressourcerie du Canal', budget: 4200 }])
      const statuses = await executeQuery(
        `SELECT status FROM system.form_submissions WHERE form_name = 'grant-application'`
      )
      expect(statuses.rows.map((r: { status: string }) => r.status)).not.toContain('draft')

      // WHEN: The same link is opened again
      await page.goto(link)

      // THEN: The form opens empty, with the notice that the saved answers are gone
      await expect(page.getByText(/saved answers are no longer available/i)).toBeVisible()
      await expect(page.locator('input[name="organisation"]')).toHaveValue('')
    }
  )

  test(
    'APP-FORMS-SAVE-RESUME-005: an expired link and a made-up link open the same empty form with the same notice, and the expired draft is deleted',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: A form whose drafts last three days, and a draft saved for it
      await startServerWithSchema({
        name: 'save-resume-expiry-app',
        tables: [
          {
            ...applicationsTable,
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [grantForm({ enabled: true, expiresIn: '3d' })],
      })
      const address = mailpit.email('driss.expiry')
      await request.post('/api/forms/grant-application/drafts', {
        data: { email: address, data: { organisation: 'Compost Collectif' } },
      })
      const link = await expectResumeLinkMailedTo(mailpit, address)

      // GIVEN: The draft was saved four days ago
      await executeQuery(
        `UPDATE system.form_submissions SET submitted_at = NOW() - INTERVAL '4 days'
         WHERE form_name = 'grant-application' AND status = 'draft'`
      )

      // WHEN: The applicant opens the expired link
      await page.goto(link)

      // THEN: The form is empty and says the saved answers are no longer available
      const notice = page.getByText(/saved answers are no longer available/i)
      await expect(notice).toBeVisible()
      await expect(page.locator('input[name="organisation"]')).toHaveValue('')
      const expiredHtml = withoutSubmissionKey(await page.locator('form').innerHTML())

      // THEN: The expired draft no longer exists
      const left = await executeQuery(
        `SELECT COUNT(*)::int AS count FROM system.form_submissions
         WHERE form_name = 'grant-application' AND status = 'draft'`
      )
      expect(left.count).toBe(0)

      // WHEN: Someone opens a link with a token that was never issued
      await page.goto('/forms/grant-application?resume=9f1c2e7a4b6d8e0f1a3c5e7b9d1f3a5c')

      // THEN: The page is the same as for the expired link — nothing tells the two apart
      await expect(notice).toBeVisible()
      expect(withoutSubmissionKey(await page.locator('form').innerHTML())).toBe(expiredHtml)
    }
  )

  test(
    'APP-FORMS-SAVE-RESUME-006: the resume token is stored only as a hash, so the token from the mail appears nowhere in the database row',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: A saved draft
      await startServerWithSchema({
        name: 'save-resume-hash-app',
        tables: [
          {
            ...applicationsTable,
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [grantForm({ enabled: true })],
      })
      const address = mailpit.email('elsa.hash')
      await request.post('/api/forms/grant-application/drafts', {
        data: { email: address, data: { organisation: 'Fablab des Lilas' } },
      })
      const link = await expectResumeLinkMailedTo(mailpit, address)
      const token = new URL(link, 'http://x').searchParams.get('resume') ?? ''
      expect(token.length).toBeGreaterThanOrEqual(32)

      // WHEN: The whole draft row is read back as text
      const row = await executeQuery(
        `SELECT row_to_json(s)::text AS json FROM system.form_submissions s
         WHERE form_name = 'grant-application' AND status = 'draft'`
      )

      // THEN: The row exists (positive control) and the raw token is not in it
      expect(row.json).toContain('Fablab des Lilas')
      expect(row.json).not.toContain(token)
    }
  )

  test(
    'APP-FORMS-SAVE-RESUME-007: a form without saveAndResume answers 404 to a draft request and keeps nothing',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: A grant form that does not declare save and resume
      await startServerWithSchema({
        name: 'save-resume-off-app',
        tables: [
          {
            ...applicationsTable,
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [grantForm()],
      })

      // WHEN: A client posts a draft to it anyway
      const response = await request.post('/api/forms/grant-application/drafts', {
        data: { email: 'someone@example.org', data: { organisation: 'Anything' } },
      })

      // THEN: The endpoint does not exist for this form, and no ledger row is written
      expect(response.status()).toBe(404)
      const count = await executeQuery(
        `SELECT COUNT(*)::int AS count FROM system.form_submissions WHERE form_name = 'grant-application'`
      )
      expect(count.count).toBe(0)
    }
  )

  test(
    'APP-FORMS-SAVE-RESUME-008: erasing an account deletes the drafts saved under its address and keeps the drafts of other addresses',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery, mailpit }) => {
      // GIVEN: An app with email sign-in and a grant form with save and resume
      await startServerWithSchema({
        name: 'save-resume-erasure-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [applicationsTable],
        forms: [grantForm({ enabled: true })],
      })
      const gaelle = mailpit.email('gaelle.erasure')
      const other = mailpit.email('hugo.keeps')

      // GIVEN: Two drafts saved under two different addresses
      for (const [email, organisation] of [
        [gaelle, 'Cantine Solidaire'],
        [other, 'Bibliothèque de Rue'],
      ] as const) {
        const saved = await request.post('/api/forms/grant-application/drafts', {
          data: { email, data: { organisation } },
        })
        expect(saved.status()).toBe(201)
      }

      // GIVEN: Gaëlle holds an account under her address and asks to delete it
      await createAuthenticatedUser({
        email: gaelle,
        password: 'GaellePassword123!',
        name: 'Gaëlle Martin',
      })
      const asked = await request.post('/api/auth/delete-user', {
        data: { callbackURL: '/goodbye' },
      })
      expect(asked.status()).toBe(200)
      const mail = await mailpit.waitForEmail(
        (e) => e.To[0]?.Address === gaelle && /deletion/i.test(e.Subject)
      )
      const href = extractUrlFromEmail(mail.HTML, /delete-user\/callback/) ?? ''
      const deletion = new URL(href.replaceAll('&amp;', '&'))

      // WHEN: She confirms the erasure from the mailed link
      const confirmed = await request.get(`${deletion.pathname}${deletion.search}`, {
        maxRedirects: 0,
      })
      expect(confirmed.status()).toBe(302)

      // THEN: Her draft is gone, and the other address's draft is untouched
      const left = await executeQuery(
        `SELECT data->>'organisation' AS organisation FROM system.form_submissions
         WHERE form_name = 'grant-application' AND status = 'draft'`
      )
      expect(left.rows).toEqual([{ organisation: 'Bibliothèque de Rue' }])
    }
  )

  test(
    'APP-FORMS-SAVE-RESUME-009: a multi-step form offers the save action on each step, and the mailed link reopens it at the step it was saved on with every answer kept',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, mailpit }) => {
      // GIVEN: The grant application in two steps, with save and resume enabled
      await startServerWithSchema(everyLayoutApp)
      const address = mailpit.email('chloe.steps')
      await page.goto('/forms/grant-steps')

      // THEN: The first step offers the save action
      await expect(page.getByRole('button', { name: /save and continue later/i })).toBeVisible()

      // WHEN: The applicant fills the first step and moves on
      await page.locator('input[name="organisation"]').fill('Les Ruches du Canal')
      await page.getByRole('button', { name: 'Next' }).click()
      await expect(page.locator('[name="project_summary"]')).toBeVisible()

      // THEN: The second step offers it too
      await expect(page.getByRole('button', { name: /save and continue later/i })).toBeVisible()

      // WHEN: She writes part of the second step and saves from there
      await page.locator('[name="project_summary"]').fill('Twelve hives on the canal roofs')
      await saveForLaterTo(page, address)
      const link = await expectResumeLinkMailedTo(mailpit, address, 'grant-steps')

      // WHEN: She opens the link on another device, with no cookie in common
      await page.context().clearCookies()
      await page.goto(link)

      // THEN: The form reopens on the second step with what she wrote there
      await expect(page.locator('[name="project_summary"]')).toHaveValue(
        'Twelve hives on the canal roofs'
      )
      await expect(page.locator('input[name="organisation"]')).toBeHidden()

      // THEN: Going back shows the first step's answer kept
      await page.getByRole('button', { name: /previous/i }).click()
      await expect(page.locator('input[name="organisation"]')).toHaveValue('Les Ruches du Canal')
    }
  )

  test(
    'APP-FORMS-SAVE-RESUME-010: a one-question form offers the save action on each question, and the mailed link reopens it at that question with the earlier answers kept',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, mailpit }) => {
      // GIVEN: The grant application, one question at a time, with save and resume enabled
      await startServerWithSchema(everyLayoutApp)
      const address = mailpit.email('dario.questions')
      await page.goto('/forms/grant-quick')

      // THEN: The first question offers the save action
      await expect(page.getByRole('button', { name: /save and continue later/i })).toBeVisible()

      // WHEN: The applicant answers the first question and goes on to the second
      await page.locator('input[name="organisation"]').fill('Cuisine Partagée Pantin')
      await page.getByRole('button', { name: 'OK', exact: true }).click()
      await expect(page.locator('[name="project_summary"]')).toBeVisible()

      // WHEN: He starts the second answer and saves from that question
      await page.locator('[name="project_summary"]').fill('A shared kitchen for ten caterers')
      await saveForLaterTo(page, address)
      const link = await expectResumeLinkMailedTo(mailpit, address, 'grant-quick')

      // WHEN: He opens the link with no cookie in common
      await page.context().clearCookies()
      await page.goto(link)

      // THEN: The second question is the one shown, with his words in it
      await expect(page.locator('[name="project_summary"]')).toHaveValue(
        'A shared kitchen for ten caterers'
      )
      await expect(page.locator('input[name="organisation"]')).toBeHidden()

      // THEN: The first answer is kept behind it
      await page.getByRole('button', { name: /previous/i }).click()
      await expect(page.locator('input[name="organisation"]')).toHaveValue(
        'Cuisine Partagée Pantin'
      )
    }
  )

  test(
    'APP-FORMS-SAVE-RESUME-011: once a multi-step form is submitted through its link, the link reopens the first step empty with the notice, and a link issued for one form reopens nothing on another',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, startServerWithSchema, mailpit }) => {
      // GIVEN: A draft of the grant application in steps, saved on its second step
      await startServerWithSchema(everyLayoutApp)
      const address = mailpit.email('eloise.replay')
      const saved = await request.post('/api/forms/grant-steps/drafts', {
        data: {
          email: address,
          data: { organisation: 'Vélo-École des Nuages', project_summary: 'Cycling lessons' },
          step: 'project',
        },
      })
      expect(saved.status()).toBe(201)
      const link = await expectResumeLinkMailedTo(mailpit, address, 'grant-steps')
      const token = new URL(link, 'http://placeholder.invalid').searchParams.get('resume') ?? ''

      // WHEN: The token is opened on the other form, one question at a time
      await page.goto(`/forms/grant-quick?resume=${token}`)

      // THEN: It reopens nothing there: the notice, and an empty first question
      await expect(page.getByText(/saved answers are no longer available/i)).toBeVisible()
      await expect(page.locator('input[name="organisation"]')).toHaveValue('')

      // WHEN: The applicant submits the grant application through her link
      const submitted = await request.post(`/api/forms/grant-steps/submissions?resume=${token}`, {
        data: {
          organisation: 'Vélo-École des Nuages',
          project_summary: 'Cycling lessons for forty adults',
          budget: 4200,
        },
      })
      expect(submitted.status()).toBe(201)

      // WHEN: The same link is opened again
      await page.goto(link)

      // THEN: It reopens the first step, empty, with the notice
      await expect(page.getByText(/saved answers are no longer available/i)).toBeVisible()
      await expect(page.locator('input[name="organisation"]')).toBeVisible()
      await expect(page.locator('input[name="organisation"]')).toHaveValue('')
      await expect(page.locator('[name="project_summary"]')).toBeHidden()
    }
  )

  test(
    "APP-FORMS-SAVE-RESUME-012: with autosave, a signed-in member's answers are kept as she types, and her account finds them restored in a new session that shares no browser storage",
    { tag: ['@spec', '@domain:forms'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedUser,
      signIn,
      signOut,
      executeQuery,
    }) => {
      // GIVEN: A member onboarding form that autosaves, and Amara signed in
      await startServerWithSchema(autosaveApp)
      const amara = { email: 'amara.diallo@studio.example', password: 'AmaraOnboard2026!' }
      await createAuthenticatedUser({ ...amara, name: 'Amara Diallo' })
      await page.goto('/forms/member-onboarding')

      // WHEN: She types two answers and presses nothing
      await page.locator('input[name="full_name"]').fill('Amara Diallo')
      await page.locator('input[name="company"]').fill('Studio Exemple')
      await page.locator('input[name="company"]').blur()

      // THEN: Her answers are kept as a draft on the server
      await expect.poll(async () => autosavedFullName(executeQuery)).toBe('Amara Diallo')

      // WHEN: She signs out, everything her browser stored for the page is
      // wiped, and she signs in again, as she would on her laptop
      await page.evaluate(() => {
        localStorage.clear()
        sessionStorage.clear()
      })
      await signOut()
      await signIn(amara)
      await page.goto('/forms/member-onboarding')

      // THEN: The form reopens with her answers, saying they were restored
      await expect(page.locator('input[name="full_name"]')).toHaveValue('Amara Diallo')
      await expect(page.locator('input[name="company"]')).toHaveValue('Studio Exemple')
      await expect(page.getByText(RESTORED)).toBeVisible()
    }
  )

  test(
    'APP-FORMS-SAVE-RESUME-013: an autosaved draft belongs to its account: another account opens the form empty, and once the owner submits the form opens empty for her too',
    { tag: ['@spec', '@domain:forms'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedUser,
      signIn,
      signOut,
      executeQuery,
    }) => {
      // GIVEN: Amara's answers autosaved on the onboarding form
      await startServerWithSchema(autosaveApp)
      const amara = { email: 'amara.owner@studio.example', password: 'AmaraOwner2026!' }
      await createAuthenticatedUser({ ...amara, name: 'Amara Diallo' })
      await page.goto('/forms/member-onboarding')
      await page.locator('input[name="full_name"]').fill('Amara Diallo')
      await page.locator('input[name="full_name"]').blur()
      await expect.poll(async () => autosavedFullName(executeQuery)).toBe('Amara Diallo')

      // WHEN: Bruno, another member, opens the same form
      await signOut()
      await createAuthenticatedUser({
        email: 'bruno.costa@studio.example',
        password: 'BrunoMember2026!',
        name: 'Bruno Costa',
      })
      await page.goto('/forms/member-onboarding')

      // THEN: He finds it empty, with no restored notice
      await expect(page.locator('input[name="full_name"]')).toHaveValue('')
      await expect(page.getByText(RESTORED)).toHaveCount(0)
      expect(await page.content()).not.toContain('Amara Diallo')

      // WHEN: Amara comes back and submits
      await signOut()
      await signIn(amara)
      await page.goto('/forms/member-onboarding')
      await expect(page.locator('input[name="full_name"]')).toHaveValue('Amara Diallo')
      await page.locator('[name="goals"]').fill('Meet other founders in Lyon')
      await page.locator('button[type="submit"]').click()
      await expect
        .poll(
          async () =>
            (
              await executeQuery(
                `SELECT full_name FROM members WHERE goals = 'Meet other founders in Lyon'`
              )
            ).rows
        )
        .toEqual([{ full_name: 'Amara Diallo' }])

      // THEN: The draft is consumed, and the form opens empty for her
      expect(await autosavedFullName(executeQuery)).toBeUndefined()
      await page.goto('/forms/member-onboarding')
      await expect(page.locator('input[name="full_name"]')).toHaveValue('')
      await expect(page.getByText(RESTORED)).toHaveCount(0)
    }
  )

  test(
    'APP-FORMS-SAVE-RESUME-014: autosave on a form everyone may answer is refused when the config is read, naming the form; behind a sign-in it validates',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: The onboarding form autosaving, open to everyone
      // WHEN: The config is read
      // THEN: The config is refused, naming the form and the key
      await expect(
        startServerWithSchema({
          ...autosaveApp,
          forms: [onboardingForm({ require: 'all' })],
        })
      ).rejects.toThrow(/member-onboarding[\s\S]*saveAndResume\.autosave/)

      // GIVEN (control): The same form behind a sign-in
      await startServerWithSchema(autosaveApp)

      // THEN: It boots, and asks a signed-out visitor to sign in
      expect((await request.get('/forms/member-onboarding')).status()).toBe(401)
    }
  )

  test(
    'APP-FORMS-SAVE-RESUME-015: past 120 autosaves of one account on one form within a minute, the next is answered 429 with Retry-After, and another account still autosaves',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, signOut }) => {
      // GIVEN: The onboarding form that autosaves, and Amara signed in
      await startServerWithSchema(autosaveApp)
      await createAuthenticatedUser({
        email: 'amara.diallo@studio.example',
        password: 'AmaraOnboard2026!',
        name: 'Amara Diallo',
      })

      // WHEN: A script replays her autosave 120 times in a row
      for (let save = 1; save <= 120; save += 1) {
        const kept = await page.request.put('/api/forms/member-onboarding/autosave', {
          data: { data: { full_name: `Amara Diallo ${save}` } },
        })
        // THEN: Each of them is kept
        expect(kept.status(), `save ${save}`).toBe(204)
      }

      // WHEN: It sends one more within the same minute
      const over = await page.request.put('/api/forms/member-onboarding/autosave', {
        data: { data: { full_name: 'Amara Diallo 121' } },
      })

      // THEN: It is refused, telling when to save again
      expect(over.status()).toBe(429)
      expect(Number(over.headers()['retry-after'])).toBeGreaterThan(0)

      // WHEN: A colleague signs in and his answers autosave
      await signOut()
      await createAuthenticatedUser({
        email: 'kofi.mensah@studio.example',
        password: 'KofiOnboard2026!',
        name: 'Kofi Mensah',
      })
      const colleague = await page.request.put('/api/forms/member-onboarding/autosave', {
        data: { data: { full_name: 'Kofi Mensah' } },
      })

      // THEN: The ceiling is Amara's alone: his save is kept
      expect(colleague.status()).toBe(204)
    }
  )

  test(
    'APP-FORMS-SAVE-RESUME-016: an autosaved draft is part of its account’s data export, with the answers it holds',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: Amara's answers autosaved on the onboarding form
      await startServerWithSchema(autosaveApp)
      await createAuthenticatedUser({
        email: 'amara.diallo@studio.example',
        password: 'AmaraOnboard2026!',
        name: 'Amara Diallo',
      })
      await page.goto('/forms/member-onboarding')
      await page.locator('input[name="full_name"]').fill('Amara Diallo')
      await page.locator('input[name="company"]').fill('Studio Exemple')
      await page.locator('input[name="company"]').blur()
      await expect.poll(async () => autosavedFullName(executeQuery)).toBe('Amara Diallo')

      // WHEN: She asks for a copy of her data
      const exported = await page.request.get('/api/account/export')
      expect(exported.status()).toBe(200)
      const body = (await exported.json()) as {
        readonly formSubmissions?: ReadonlyArray<{
          readonly formName?: string
          readonly status?: string
          readonly data?: Readonly<Record<string, unknown>>
        }>
      }

      // THEN: The copy holds the draft, with the answers she typed
      const drafts = (body.formSubmissions ?? []).filter(
        (entry) => entry.formName === 'member-onboarding'
      )
      expect(drafts).toHaveLength(1)
      expect(drafts[0]?.status).toBe('draft')
      expect(drafts[0]?.data?.['full_name']).toBe('Amara Diallo')
      expect(drafts[0]?.data?.['company']).toBe('Studio Exemple')
    }
  )

  test(
    'APP-FORMS-SAVE-RESUME-017: once an account is erased, no submission-ledger row of that account remains, its autosaved draft and its submitted answer alike, while another account keeps its draft',
    { tag: ['@spec', '@domain:forms'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      signIn,
      signOut,
      executeQuery,
    }) => {
      // GIVEN: Amara, who answered the alumni survey and holds an autosaved
      // onboarding draft, and Kofi, who holds a draft of his own
      await startServerWithSchema({
        ...autosaveApp,
        tables: [membersTable, { ...membersTable, id: 3, name: 'alumni' }],
        forms: [
          onboardingForm({ require: 'authenticated' }),
          {
            ...onboardingForm({ require: 'authenticated' }),
            id: 6,
            name: 'alumni-survey',
            title: 'Alumni survey',
            submitTo: { table: 'alumni' },
            saveAndResume: undefined,
          },
        ],
      })
      const amaraCredentials = {
        email: 'amara.diallo@studio.example',
        password: 'AmaraOnboard2026!',
      }
      const amara = await createAuthenticatedUser({ ...amaraCredentials, name: 'Amara Diallo' })
      const submitted = await page.request.post('/api/forms/alumni-survey/submissions', {
        data: { full_name: 'Amara Diallo', goals: 'Meet the 2024 cohort again' },
      })
      expect(submitted.status()).toBe(201)
      const drafted = await page.request.put('/api/forms/member-onboarding/autosave', {
        data: { data: { full_name: 'Amara Diallo', company: 'Studio Exemple' } },
      })
      expect(drafted.status()).toBe(204)
      await signOut()
      const kofi = await createAuthenticatedUser({
        email: 'kofi.mensah@studio.example',
        password: 'KofiOnboard2026!',
        name: 'Kofi Mensah',
      })
      const kept = await page.request.put('/api/forms/member-onboarding/autosave', {
        data: { data: { full_name: 'Kofi Mensah' } },
      })
      expect(kept.status()).toBe(204)
      const rowsOf = async (userId: string) =>
        (
          await executeQuery(
            `SELECT status FROM system.form_submissions
             WHERE submitter_user_id = '${userId}' ORDER BY status`
          )
        ).rows
      expect(await rowsOf(amara.user.id)).toHaveLength(2)

      // WHEN: Amara asks for her account to be erased, and the grace period has passed
      await signOut()
      await signIn(amaraCredentials)
      const scheduled = await page.request.post('/api/account/delete', {
        headers: { 'Content-Type': 'application/json' },
        data: { confirm: true },
      })
      expect(scheduled.status()).toBe(202)
      await executeQuery(
        `UPDATE auth.user SET "scheduledErasureAt" = now() - INTERVAL '1 day'
         WHERE id = '${amara.user.id}'`
      )
      const swept = await request.post('/api/account/purge-due', {
        headers: { 'X-Internal-Scheduler-Token': TEST_INTERNAL_SCHEDULER_TOKEN },
      })
      expect(swept.status()).toBe(200)

      // THEN: No ledger row of hers remains, whatever its status
      expect(await rowsOf(amara.user.id)).toEqual([])

      // THEN: Kofi's draft is untouched
      expect(await rowsOf(kofi.user.id)).toEqual([{ status: 'draft' }])
    }
  )

  test(
    'APP-FORMS-SAVE-RESUME-018: an autosaved draft of a form with a matrix and a ranking reopens with each statement answered and the ranking in the order she left it, still set',
    { tag: ['@spec', '@domain:forms'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedUser,
      signIn,
      signOut,
      executeQuery,
    }) => {
      // GIVEN: The member onboarding form that autosaves, asking a welcome grid and a ranking, and Amara signed in
      await startServerWithSchema(autosaveApp)
      const amara = { email: 'amara.shapes@studio.example', password: 'AmaraShapes2026!' }
      await createAuthenticatedUser({ ...amara, name: 'Amara Diallo' })
      await page.goto('/forms/member-onboarding')

      // WHEN: She answers both statements and moves Software licences to the top, pressing nothing else
      // (the second move lands while the first move's autosave may still be in flight)
      await answerGridAndRanking(page)

      // THEN: The draft on the server holds the grid and the order
      await expect
        .poll(async () => autosavedShapes(executeQuery))
        .toEqual({
          welcome_rating: { call: 'good', access: 'fair' },
          first_help: ['tools', 'mentor', 'desk'],
        })

      // WHEN: She signs out, signs in again and reopens the form
      await signOut()
      await signIn(amara)
      await page.goto('/forms/member-onboarding')

      // THEN: The grid is answered and the ranking is in her order, its Keep this order box ticked
      await expectGridAndRankingRestored(page)
    }
  )

  test(
    'APP-FORMS-SAVE-RESUME-019: the save toggle says whether its panel is open, an empty address is refused in the browser on the field, a failure is an alert on the field, and after the link is sent the focus moves to the message saying so',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, mailpit }) => {
      // GIVEN: The grant application with save and resume enabled
      await startServerWithSchema({
        name: 'save-resume-feedback-app',
        tables: [
          {
            ...applicationsTable,
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [grantForm({ enabled: true })],
      })
      const drafts: string[] = []
      page.on('request', (request) => {
        if (request.method() === 'POST' && request.url().includes('/drafts'))
          drafts.push(request.url())
      })
      await page.goto('/forms/grant-application')
      await page.locator('input[name="organisation"]').fill('Les Ruches du Canal')

      // THEN: The toggle says its panel is closed
      const toggle = page.getByRole('button', { name: /save and continue later/i })
      await expect(toggle).toHaveAttribute('aria-expanded', 'false')

      // WHEN: The applicant opens it
      await toggle.click()

      // THEN: It says its panel is open
      await expect(toggle).toHaveAttribute('aria-expanded', 'true')

      // WHEN: She asks for the link without typing an address
      await page.getByRole('button', { name: 'Send me the link' }).click()

      // THEN: Nothing is sent, and the address field is marked invalid with the reason
      const address = page.getByLabel('Your email address')
      await expect(address).toHaveAttribute('aria-invalid', 'true')
      await expect(address).toHaveAccessibleDescription('Enter your email address.')
      expect(drafts).toEqual([])

      // WHEN: She types an address and the server fails to save
      await page.route('**/api/forms/grant-application/drafts', (route) =>
        route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: '{"error":"internal"}',
        })
      )
      await address.fill(mailpit.email('chloe.feedback'))
      await page.getByRole('button', { name: 'Send me the link' }).click()

      // THEN: The refusal is an alert describing the field, never a polite status
      await expect(page.getByRole('alert')).toContainText(
        'Your answers could not be saved. Check the email address and try again.'
      )
      await expect(address).toHaveAttribute('aria-invalid', 'true')
      await expect(address).toHaveAccessibleDescription(
        /Your answers could not be saved\. Check the email address and try again\./
      )

      // WHEN: The server is back and she sends it again
      await page.unroute('**/api/forms/grant-application/drafts')
      const mailbox = mailpit.email('chloe.feedback')
      await page.getByRole('button', { name: 'Send me the link' }).click()

      // THEN: The focus moves to the message saying the link was sent, and the field is valid again
      const sent = page.getByText(
        'Your answers are saved. A link to continue has been sent to your email address.'
      )
      await expect(sent).toBeFocused()
      await expect(address).not.toHaveAttribute('aria-invalid', 'true')
      await expectResumeLinkMailedTo(mailpit, mailbox)
    }
  )

  test(
    'APP-FORMS-SAVE-RESUME-020: an answer typed less than the pause before the page is hidden, or before it is closed, still reaches her autosaved draft',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: The member onboarding form that autosaves, Amara signed in, and the page's
      // clock held still, so the pause in typing never ends on its own
      await startServerWithSchema(autosaveApp)
      await createAuthenticatedUser({
        email: 'amara.away@studio.example',
        password: 'AmaraAway2026!',
        name: 'Amara Diallo',
      })
      await page.clock.install()
      await page.goto('/forms/member-onboarding')
      await page.clock.pauseAt(new Date(Date.now() + 60_000))

      // WHEN: She types her name and, without leaving the field, puts the page away
      await page.locator('input[name="full_name"]').fill('Amara Diallo')
      await page.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', {
          configurable: true,
          get: () => 'hidden',
        })
        document.dispatchEvent(new Event('visibilitychange'))
      })

      // THEN: Her draft holds the name
      await expect.poll(async () => autosavedFullName(executeQuery)).toBe('Amara Diallo')

      // WHEN: In another tab, held still the same way, she corrects it and closes the tab at once
      const second = await page.context().newPage()
      await second.clock.install()
      await second.goto(new URL('/forms/member-onboarding', page.url()).href)
      await second.clock.pauseAt(new Date(Date.now() + 60_000))
      await second.locator('input[name="full_name"]').fill('Amara N. Diallo')
      await second.close({ runBeforeUnload: true })

      // THEN: Her draft holds the corrected name
      await expect.poll(async () => autosavedFullName(executeQuery)).toBe('Amara N. Diallo')
    }
  )

  test(
    'APP-FORMS-SAVE-RESUME-021: the page a resume link opens sends no referrer, nor does the page an unknown link opens, and the resumed form sent without JavaScript comes back to the form without the spent link, its answers stored',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, browser, request, startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: A grant application saved half-filled, and its mailed resume link
      await startServerWithSchema({
        name: 'save-resume-no-referrer-app',
        tables: [
          {
            ...applicationsTable,
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [grantForm({ enabled: true })],
      })
      const address = mailpit.email('ines.referrer')
      const saved = await request.post('/api/forms/grant-application/drafts', {
        data: {
          email: address,
          data: {
            organisation: 'Jardins Partagés de Belleville',
            project_summary: 'Seed library and composting workshops',
          },
        },
      })
      expect(saved.status()).toBe(201)
      const link = await expectResumeLinkMailedTo(mailpit, address)

      // WHEN: The applicant opens the link
      await page.context().clearCookies()
      const opened = await page.goto(link)

      // THEN: The page carrying the token in its address tells the browser to send no
      // referrer, so the next page she opens, here or elsewhere, never learns the link
      expect(opened?.headers()['referrer-policy']).toBe('no-referrer')
      await expect(page.locator('input[name="organisation"]')).toHaveValue(
        'Jardins Partagés de Belleville'
      )

      // THEN: A link that was never issued opens a page that sends none either
      const unknown = await request.get(
        '/forms/grant-application?resume=bm90LWEtcmVhbC1yZXN1bWUtdG9rZW4tYXQtYWxs'
      )
      expect(unknown.status()).toBe(200)
      expect(unknown.headers()['referrer-policy']).toBe('no-referrer')

      // THEN: The same form opened without a link keeps the app's usual policy
      const plain = await request.get('/forms/grant-application')
      expect(plain.headers()['referrer-policy']).toBe('strict-origin-when-cross-origin')

      // WHEN: She finishes the form in a browser that runs no script, and sends it
      const noScript = await browser.newContext({
        baseURL: new URL(page.url()).origin,
        javaScriptEnabled: false,
      })
      try {
        const still = await noScript.newPage()
        await still.goto(link)
        await still.locator('input[name="budget"]').fill('3600')
        await still.getByRole('button', { name: 'Submit' }).click()
        await still.waitForURL((url) => !url.pathname.startsWith('/api/'))

        // THEN: Her answers are stored once
        const created = await executeQuery(
          `SELECT organisation, budget FROM applications WHERE organisation = 'Jardins Partagés de Belleville'`
        )
        expect(created.rows).toEqual([
          { organisation: 'Jardins Partagés de Belleville', budget: 3600 },
        ])

        // THEN: The browser is back on the form, not on the home page, and its address no
        // longer carries the link she spent
        const landed = new URL(still.url())
        expect(landed.pathname).toBe('/forms/grant-application')
        expect(landed.searchParams.has('resume')).toBe(false)
      } finally {
        await noScript.close()
      }
    }
  )

  // ============================================================================
  // @regression test
  // ============================================================================

  test(
    'APP-FORMS-SAVE-RESUME-REGRESSION: an applicant saves a half-filled grant form, reopens it from the mailed link, submits it, and the link then reopens nothing',
    { tag: ['@regression', '@domain:forms'] },
    async ({
      page,
      browser,
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      signIn,
      signOut,
      executeQuery,
      mailpit,
    }) => {
      await startServerWithSchema({
        name: 'save-resume-regression-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [applicationsTable],
        forms: [
          grantForm({ enabled: true, expiresIn: '14d' }),
          { ...grantForm(), id: 2, name: 'quick-application', title: 'Quick Application' },
        ],
      })
      const address = mailpit.email('farah.regression')
      let link = ''
      let token = ''

      await test.step('APP-FORMS-SAVE-RESUME-001: the action is offered only where it is declared', async () => {
        await page.goto('/forms/grant-application')
        await expect(page.getByRole('button', { name: /save and continue later/i })).toBeVisible()
        await page.goto('/forms/quick-application')
        await expect(page.locator('button[type="submit"]')).toBeVisible()
        await expect(page.getByRole('button', { name: /save and continue later/i })).toHaveCount(0)
      })

      await test.step('APP-FORMS-SAVE-RESUME-002: a half-filled save becomes a draft and a mailed link', async () => {
        const response = await request.post('/api/forms/grant-application/drafts', {
          data: { email: address, data: { organisation: 'Maison des Voisins' } },
        })
        expect(response.status()).toBe(201)
        expect(JSON.stringify(await response.json())).not.toMatch(/resume=|token/i)
        link = await expectResumeLinkMailedTo(mailpit, address)
        token = new URL(link, 'http://x').searchParams.get('resume') ?? ''
        const rows = await executeQuery(`SELECT COUNT(*)::int AS count FROM applications`)
        expect(rows.count).toBe(0)
      })

      await test.step('APP-FORMS-SAVE-RESUME-006: the token is stored only as a hash', async () => {
        const row = await executeQuery(
          `SELECT row_to_json(s)::text AS json FROM system.form_submissions s
           WHERE form_name = 'grant-application' AND status = 'draft'`
        )
        expect(row.json).toContain('Maison des Voisins')
        expect(row.json).not.toContain(token)
      })

      await test.step('APP-FORMS-SAVE-RESUME-003: the link reopens the saved answers', async () => {
        await page.goto(link)
        await expect(page.locator('input[name="organisation"]')).toHaveValue('Maison des Voisins')
      })

      await test.step('APP-FORMS-SAVE-RESUME-004: submitting consumes the draft', async () => {
        const submitted = await request.post(
          `/api/forms/grant-application/submissions?resume=${token}`,
          {
            data: {
              organisation: 'Maison des Voisins',
              project_summary: 'Shared tools',
              budget: 900,
            },
          }
        )
        expect(submitted.status()).toBe(201)
        await page.goto(link)
        await expect(page.getByText(/saved answers are no longer available/i)).toBeVisible()
      })

      await test.step('APP-FORMS-SAVE-RESUME-005: a never-issued token reads the same notice', async () => {
        await page.goto('/forms/grant-application?resume=0a1b2c3d4e5f60718293a4b5c6d7e8f9')
        await expect(page.getByText(/saved answers are no longer available/i)).toBeVisible()
      })

      await test.step('APP-FORMS-SAVE-RESUME-021: a resume link page sends no referrer, nor does an unknown link, and a resumed form sent without JavaScript comes back to the form without the spent link', async () => {
        const referrerAddress = mailpit.email('ines.referrer')
        const saved = await request.post('/api/forms/grant-application/drafts', {
          data: {
            email: referrerAddress,
            data: {
              organisation: 'Jardins Partagés de Belleville',
              project_summary: 'Seed library and composting workshops',
            },
          },
        })
        expect(saved.status()).toBe(201)
        const resumeLink = await expectResumeLinkMailedTo(mailpit, referrerAddress)
        const opened = await page.goto(resumeLink)
        expect(opened?.headers()['referrer-policy']).toBe('no-referrer')
        await expect(page.locator('input[name="organisation"]')).toHaveValue(
          'Jardins Partagés de Belleville'
        )
        const unknown = await request.get(
          '/forms/grant-application?resume=bm90LWEtcmVhbC1yZXN1bWUtdG9rZW4tYXQtYWxs'
        )
        expect(unknown.status()).toBe(200)
        expect(unknown.headers()['referrer-policy']).toBe('no-referrer')
        const plain = await request.get('/forms/grant-application')
        expect(plain.headers()['referrer-policy']).toBe('strict-origin-when-cross-origin')
        const noScript = await browser.newContext({
          baseURL: new URL(page.url()).origin,
          javaScriptEnabled: false,
        })
        try {
          const still = await noScript.newPage()
          await still.goto(resumeLink)
          await still.locator('input[name="budget"]').fill('3600')
          await still.getByRole('button', { name: 'Submit' }).click()
          await still.waitForURL((url) => !url.pathname.startsWith('/api/'))
          const created = await executeQuery(
            `SELECT organisation, budget FROM applications WHERE organisation = 'Jardins Partagés de Belleville'`
          )
          expect(created.rows).toEqual([
            { organisation: 'Jardins Partagés de Belleville', budget: 3600 },
          ])
          const landed = new URL(still.url())
          expect(landed.pathname).toBe('/forms/grant-application')
          expect(landed.searchParams.has('resume')).toBe(false)
        } finally {
          await noScript.close()
        }
      })

      await test.step('APP-FORMS-SAVE-RESUME-007: a form without the block answers 404', async () => {
        const response = await request.post('/api/forms/quick-application/drafts', {
          data: { email: address, data: { organisation: 'Anything' } },
        })
        expect(response.status()).toBe(404)
      })

      await test.step('APP-FORMS-SAVE-RESUME-008: erasing the account deletes its drafts only', async () => {
        const keeper = mailpit.email('ines.keeps')
        for (const [email, organisation] of [
          [address, 'Repair Café Ménilmontant'],
          [keeper, 'Jardin des Couronnes'],
        ] as const) {
          const saved = await request.post('/api/forms/grant-application/drafts', {
            data: { email, data: { organisation } },
          })
          expect(saved.status()).toBe(201)
        }
        await createAuthenticatedUser({
          email: address,
          password: 'FarahPassword123!',
          name: 'Farah Haddad',
        })
        expect(
          (
            await request.post('/api/auth/delete-user', { data: { callbackURL: '/goodbye' } })
          ).status()
        ).toBe(200)
        const mail = await mailpit.waitForEmail(
          (e) => e.To[0]?.Address === address && /deletion/i.test(e.Subject)
        )
        const deletion = new URL(
          (extractUrlFromEmail(mail.HTML, /delete-user\/callback/) ?? '').replaceAll('&amp;', '&')
        )
        const confirmed = await request.get(`${deletion.pathname}${deletion.search}`, {
          maxRedirects: 0,
        })
        expect(confirmed.status()).toBe(302)
        const left = await executeQuery(
          `SELECT data->>'organisation' AS organisation FROM system.form_submissions
           WHERE form_name = 'grant-application' AND status = 'draft'`
        )
        expect(left.rows).toEqual([{ organisation: 'Jardin des Couronnes' }])
      })

      await test.step('APP-FORMS-SAVE-RESUME-019: the toggle says it is open, an empty address is refused on the field, and the focus follows the sent link', async () => {
        await page.context().clearCookies()
        await page.goto('/forms/grant-application')
        await page.locator('input[name="organisation"]').fill('Les Ruches du Canal')
        const toggle = page.getByRole('button', { name: /save and continue later/i })
        await expect(toggle).toHaveAttribute('aria-expanded', 'false')
        await toggle.click()
        await expect(toggle).toHaveAttribute('aria-expanded', 'true')
        await page.getByRole('button', { name: 'Send me the link' }).click()
        const field = page.getByLabel('Your email address')
        await expect(field).toHaveAttribute('aria-invalid', 'true')
        await expect(field).toHaveAccessibleDescription('Enter your email address.')
        await field.fill(mailpit.email('chloe.regression'))
        await page.getByRole('button', { name: 'Send me the link' }).click()
        await expect(
          page.getByText(
            'Your answers are saved. A link to continue has been sent to your email address.'
          )
        ).toBeFocused()
        await expect(field).not.toHaveAttribute('aria-invalid', 'true')
      })

      await test.step('APP-FORMS-SAVE-RESUME-011: a multi-step link reopens nothing on another form, nor once submitted', async () => {
        await startServerWithSchema(everyLayoutApp, { freshDatabase: true })
        const stepper = mailpit.email('eloise.regression')
        const saved = await request.post('/api/forms/grant-steps/drafts', {
          data: {
            email: stepper,
            data: { organisation: 'Vélo-École des Nuages', project_summary: 'Cycling lessons' },
            step: 'project',
          },
        })
        expect(saved.status()).toBe(201)
        const stepLink = await expectResumeLinkMailedTo(mailpit, stepper, 'grant-steps')
        const stepToken =
          new URL(stepLink, 'http://placeholder.invalid').searchParams.get('resume') ?? ''
        await page.goto(`/forms/grant-quick?resume=${stepToken}`)
        await expect(page.getByText(/saved answers are no longer available/i)).toBeVisible()
        await expect(page.locator('input[name="organisation"]')).toHaveValue('')
        const submitted = await request.post(
          `/api/forms/grant-steps/submissions?resume=${stepToken}`,
          {
            data: {
              organisation: 'Vélo-École des Nuages',
              project_summary: 'Cycling lessons for forty adults',
              budget: 4200,
            },
          }
        )
        expect(submitted.status()).toBe(201)
        await page.goto(stepLink)
        await expect(page.getByText(/saved answers are no longer available/i)).toBeVisible()
        await expect(page.locator('input[name="organisation"]')).toHaveValue('')
      })

      await test.step('APP-FORMS-SAVE-RESUME-009: a multi-step link reopens at the step it was saved on', async () => {
        const address = mailpit.email('chloe.regression')
        await page.context().clearCookies()
        await page.goto('/forms/grant-steps')
        await page.locator('input[name="organisation"]').fill('Les Ruches du Canal')
        await page.getByRole('button', { name: 'Next' }).click()
        await page.locator('[name="project_summary"]').fill('Twelve hives on the canal roofs')
        await saveForLaterTo(page, address)
        const link = await expectResumeLinkMailedTo(mailpit, address, 'grant-steps')
        await page.context().clearCookies()
        await page.goto(link)
        await expect(page.locator('[name="project_summary"]')).toHaveValue(
          'Twelve hives on the canal roofs'
        )
        await page.getByRole('button', { name: /previous/i }).click()
        await expect(page.locator('input[name="organisation"]')).toHaveValue('Les Ruches du Canal')
      })

      await test.step('APP-FORMS-SAVE-RESUME-010: a one-question link reopens at the question it was saved on', async () => {
        const address = mailpit.email('dario.regression')
        await page.goto('/forms/grant-quick')
        await page.locator('input[name="organisation"]').fill('Cuisine Partagée Pantin')
        await page.getByRole('button', { name: 'OK', exact: true }).click()
        await page.locator('[name="project_summary"]').fill('A shared kitchen for ten caterers')
        await saveForLaterTo(page, address)
        const link = await expectResumeLinkMailedTo(mailpit, address, 'grant-quick')
        await page.context().clearCookies()
        await page.goto(link)
        await expect(page.locator('[name="project_summary"]')).toHaveValue(
          'A shared kitchen for ten caterers'
        )
        await expect(page.locator('input[name="organisation"]')).toBeHidden()
      })

      await test.step('APP-FORMS-SAVE-RESUME-012: an autosaved draft is restored to its account in a new session', async () => {
        await startServerWithSchema(autosaveApp, { freshDatabase: true })
        const amara = { email: 'amara.regression@studio.example', password: 'AmaraOnboard2026!' }
        await createAuthenticatedUser({ ...amara, name: 'Amara Diallo' })
        await page.goto('/forms/member-onboarding')
        await page.locator('input[name="full_name"]').fill('Amara Diallo')
        await page.locator('input[name="full_name"]').blur()
        await expect.poll(async () => autosavedFullName(executeQuery)).toBe('Amara Diallo')
        await signOut()
        await signIn(amara)
        await page.goto('/forms/member-onboarding')
        await expect(page.locator('input[name="full_name"]')).toHaveValue('Amara Diallo')
        await expect(page.getByText(RESTORED)).toBeVisible()
      })

      await test.step('APP-FORMS-SAVE-RESUME-013: submitting consumes the autosaved draft', async () => {
        await page.locator('[name="goals"]').fill('Meet other founders in Lyon')
        await page.locator('button[type="submit"]').click()
        await expect
          .poll(
            async () =>
              (
                await executeQuery(
                  `SELECT full_name FROM members WHERE goals = 'Meet other founders in Lyon'`
                )
              ).rows
          )
          .toEqual([{ full_name: 'Amara Diallo' }])
        expect(await autosavedFullName(executeQuery)).toBeUndefined()
      })

      await test.step('APP-FORMS-SAVE-RESUME-016: a new autosaved draft is part of her data export', async () => {
        const drafted = await page.request.put('/api/forms/member-onboarding/autosave', {
          data: { data: { full_name: 'Amara Diallo', company: 'Studio Exemple' } },
        })
        expect(drafted.status()).toBe(204)
        const body = (await (await page.request.get('/api/account/export')).json()) as {
          readonly formSubmissions?: ReadonlyArray<{
            readonly status?: string
            readonly data?: Readonly<Record<string, unknown>>
          }>
        }
        const drafts = (body.formSubmissions ?? []).filter((entry) => entry.status === 'draft')
        expect(drafts.map((entry) => entry.data?.['company'])).toEqual(['Studio Exemple'])
      })

      await test.step('APP-FORMS-SAVE-RESUME-015: past 120 autosaves in a minute, the next is answered 429', async () => {
        // Her typing above already saved within this minute, so the ceiling
        // arrives no later than the 120th save from here
        let refused: Awaited<ReturnType<typeof page.request.put>> | undefined
        for (let save = 1; save <= 120 && refused === undefined; save += 1) {
          const answer = await page.request.put('/api/forms/member-onboarding/autosave', {
            data: { data: { full_name: `Amara Diallo ${save}` } },
          })
          if (answer.status() === 429) refused = answer
          else expect(answer.status(), `save ${save}`).toBe(204)
        }
        expect(refused?.status()).toBe(429)
        expect(Number(refused?.headers()['retry-after'])).toBeGreaterThan(0)
      })

      await test.step('APP-FORMS-SAVE-RESUME-017: once her account is erased, no ledger row of hers remains, draft or submitted', async () => {
        const amaraId = (
          await executeQuery(
            `SELECT id FROM auth.user WHERE email = 'amara.regression@studio.example'`
          )
        ).rows[0]?.id as string
        const rowsOf = async () =>
          (
            await executeQuery(
              `SELECT status FROM system.form_submissions WHERE submitter_user_id = '${amaraId}'`
            )
          ).rows
        expect((await rowsOf()).length).toBeGreaterThanOrEqual(2)
        const scheduled = await page.request.post('/api/account/delete', {
          headers: { 'Content-Type': 'application/json' },
          data: { confirm: true },
        })
        expect(scheduled.status()).toBe(202)
        await executeQuery(
          `UPDATE auth.user SET "scheduledErasureAt" = now() - INTERVAL '1 day' WHERE id = '${amaraId}'`
        )
        const swept = await request.post('/api/account/purge-due', {
          headers: { 'X-Internal-Scheduler-Token': TEST_INTERNAL_SCHEDULER_TOKEN },
        })
        expect(swept.status()).toBe(200)
        expect(await rowsOf()).toEqual([])
      })

      await test.step('APP-FORMS-SAVE-RESUME-018: an autosaved grid and ranking reopen as she left them, the order still set', async () => {
        const kemi = { email: 'kemi.shapes@studio.example', password: 'KemiShapes2026!' }
        await createAuthenticatedUser({ ...kemi, name: 'Kemi Adeyemi' })
        await page.goto('/forms/member-onboarding')
        await answerGridAndRanking(page)
        await expect
          .poll(async () => autosavedShapes(executeQuery))
          .toEqual({
            welcome_rating: { call: 'good', access: 'fair' },
            first_help: ['tools', 'mentor', 'desk'],
          })
        await signOut()
        await signIn(kemi)
        await page.goto('/forms/member-onboarding')
        await expectGridAndRankingRestored(page)
      })

      await test.step('APP-FORMS-SAVE-RESUME-020: an answer typed just before the page is hidden or closed reaches the draft', async () => {
        await page.clock.install()
        await page.goto('/forms/member-onboarding')
        await page.clock.pauseAt(new Date(Date.now() + 60_000))
        await page.locator('input[name="full_name"]').fill('Kemi Adeyemi')
        await page.evaluate(() => {
          Object.defineProperty(document, 'visibilityState', {
            configurable: true,
            get: () => 'hidden',
          })
          document.dispatchEvent(new Event('visibilitychange'))
        })
        await expect.poll(async () => autosavedFullName(executeQuery)).toBe('Kemi Adeyemi')
        const second = await page.context().newPage()
        await second.goto(new URL('/forms/member-onboarding', page.url()).href)
        await second.clock.pauseAt(new Date(Date.now() + 120_000))
        await second.locator('input[name="full_name"]').fill('Kemi O. Adeyemi')
        await second.close({ runBeforeUnload: true })
        await expect.poll(async () => autosavedFullName(executeQuery)).toBe('Kemi O. Adeyemi')
      })

      // A boot refusal, last, so it cannot disturb the steps above.
      await test.step('APP-FORMS-SAVE-RESUME-014: autosave on a form everyone may answer refuses the boot', async () => {
        await expect(
          startServerWithSchema({
            ...autosaveApp,
            forms: [onboardingForm({ require: 'all' })],
          })
        ).rejects.toThrow(/member-onboarding[\s\S]*saveAndResume\.autosave/)
      })
    }
  )
})
