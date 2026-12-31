/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  request as playwrightRequest,
  type APIRequestContext,
  type APIResponse,
  type Page,
} from '@playwright/test'
import { countSubmissionsByFormName, expect, getLatestSubmissionByFormName } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
// The suite's `test`, with `startReloadableServer` for the count kept across a reload (APP-FORMS-610)
import { test } from '@/specs/fixtures/config-reload'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Form Access Control
 *
 * User Story: US-FORMS-ACCESS-CONTROL
 *
 * Covers form-intrinsic `access: { require, redirectTo }` independent of host
 * page rules. Public, authenticated, and role-restricted gates; $user prefill
 * coupling; ledger submitter_user_id capture; composition with host page access.
 *
 * APP-FORMS-170..173 cover the routes that reach the SAME form without going
 * through the canonical `GET /forms/:name` handler — the custom `path` alias
 * and the two multi-step endpoints. Each of those is its own doorway into the
 * form, and each has to make the same access decision.
 */

const leadsTable = {
  id: 1,
  name: 'leads',
  fields: [
    { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'email', type: 'email' as const, required: true },
  ],
}

const partnerApplicationsTable = {
  id: 2,
  name: 'partner_applications',
  fields: [
    { id: 1, name: 'company_name', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'deal_size', type: 'single-line-text' as const },
  ],
}

const authConfig = {
  strategies: [{ type: 'emailAndPassword' as const }] as const,
  // `admin`, `member`, and `viewer` are built-in roles and MUST NOT be
  // redeclared (AppSchema rejects "Custom role names cannot conflict with
  // built-in roles"). Only the custom `partner` role is declared here.
  roles: [{ name: 'partner', level: 20 }],
}

/**
 * The delivery log of APP-FORMS-418: a record form for any signed-in visitor
 * and a partner form, both sending a signed-out visitor to sign in, and a
 * feedback form naming no `redirectTo`.
 */
const deliveryLogApp = {
  name: 'delivery-log',
  auth: authConfig,
  tables: [leadsTable, partnerApplicationsTable],
  forms: [
    {
      id: 1,
      name: 'record-delivery',
      title: 'Record a delivery',
      submitTo: { table: 'leads' },
      access: { require: 'authenticated', redirectTo: '/sign-in' },
      fields: [{ kind: 'table-field', column: 'name', required: true }],
    },
    {
      id: 2,
      name: 'partner-application',
      title: 'Partner application',
      submitTo: { table: 'partner_applications' },
      access: { require: ['partner'], redirectTo: '/sign-in' },
      fields: [{ kind: 'table-field', column: 'company_name', required: true }],
    },
    {
      id: 3,
      name: 'feedback',
      title: 'Feedback',
      submitTo: { table: 'leads' },
      access: { require: 'authenticated' },
      fields: [{ kind: 'table-field', column: 'name', required: true }],
    },
  ],
  pages: [
    {
      name: 'sign-in',
      path: '/sign-in',
      meta: { lang: 'en-US', title: 'Sign in', description: 'Sign in' },
      components: [{ type: 'text', element: 'h1', content: 'Sign in' }],
    },
  ],
} as const

/**
 * The shared-password app of APP-FORMS-459..465: a board survey and an audit
 * survey behind two passwords, a multi-step retreat form behind the board's,
 * an open feedback form as the control, and a press-kit page behind its own.
 * Each password is read from a variable the app declares, with no default.
 */
const BOARD_PASSWORD = 'tulip-harbour-42'
const AUDIT_PASSWORD = 'quiet-lantern-17'
const PRESS_PASSWORD = 'press-room-2026'
const sharedPasswordEnv = {
  BOARD_SURVEY_PASSWORD: BOARD_PASSWORD,
  AUDIT_SURVEY_PASSWORD: AUDIT_PASSWORD,
  PRESS_KIT_PASSWORD: PRESS_PASSWORD,
}
const boardAnswersTable = {
  id: 3,
  name: 'board_answers',
  fields: [
    { id: 1, name: 'member_name', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'comment', type: 'long-text' as const },
  ],
  permissions: { read: ['admin'], create: 'all', update: ['admin'], delete: ['admin'] } as const,
}
const boardSurveyForm = {
  id: 1,
  name: 'board-survey',
  title: 'Board survey',
  description: 'Your views ahead of the March meeting.',
  submitTo: { table: 'board_answers' },
  access: { require: 'all' as const, password: '$env.BOARD_SURVEY_PASSWORD' },
  fields: [
    { kind: 'table-field' as const, column: 'member_name', required: true },
    { kind: 'table-field' as const, column: 'comment' },
  ],
}
const pressKitPage = {
  name: 'press-kit',
  path: '/press-kit',
  access: { require: 'all' as const, password: '$env.PRESS_KIT_PASSWORD' },
  components: [
    { type: 'text' as const, element: 'h1' as const, content: 'Press kit' },
    { type: 'text' as const, element: 'p' as const, content: 'Logo files and founder photos' },
  ],
}
const sharedPasswordApp = {
  name: 'board-portal',
  env: [
    { key: 'BOARD_SURVEY_PASSWORD', description: 'Board survey password', required: true },
    { key: 'AUDIT_SURVEY_PASSWORD', description: 'Audit survey password', required: true },
    { key: 'PRESS_KIT_PASSWORD', description: 'Press kit password', required: true },
  ],
  tables: [boardAnswersTable],
  forms: [
    boardSurveyForm,
    {
      id: 2,
      name: 'audit-survey',
      title: 'Audit committee survey',
      submitTo: { table: 'board_answers' },
      access: { require: 'all' as const, password: '$env.AUDIT_SURVEY_PASSWORD' },
      fields: [{ kind: 'table-field' as const, column: 'member_name', required: true }],
    },
    {
      id: 3,
      name: 'board-retreat',
      title: 'Board retreat',
      submitTo: { table: 'board_answers' },
      access: { require: 'all' as const, password: '$env.BOARD_SURVEY_PASSWORD' },
      layout: 'multi-step' as const,
      steps: [
        { id: 'who', fields: ['member_name'] },
        { id: 'views', fields: ['comment'] },
      ],
      fields: [
        { kind: 'table-field' as const, column: 'member_name', required: true },
        { kind: 'table-field' as const, column: 'comment' },
      ],
    },
    {
      id: 4,
      name: 'open-feedback',
      title: 'Open feedback',
      submitTo: { table: 'board_answers' },
      fields: [{ kind: 'table-field' as const, column: 'member_name', required: true }],
    },
  ],
  pages: [
    pressKitPage,
    {
      name: 'about',
      path: '/about',
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'About the board' }],
    },
  ],
}

/** The board portal with a members' lounge page placing `formRef` (APP-FORMS-493). */
const withMembersLounge = (formRef: string) => ({
  ...sharedPasswordApp,
  pages: [
    ...sharedPasswordApp.pages,
    {
      name: 'members-lounge',
      path: '/members-lounge',
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Members lounge' },
        { type: 'form' as const, formRef },
      ],
    },
  ],
})

/** The press kit behind its password, in an app written in English and French (APP-FORMS-496). */
const bilingualPressApp = {
  name: 'press-room',
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' as const },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
    ],
  },
  env: [{ key: 'PRESS_KIT_PASSWORD', description: 'Press kit password', required: true }],
  pages: [pressKitPage],
}

/**
 * Press releases readable by `read`, a `release-list` template listing them,
 * and the press kit behind its password shaped by `reach` (APP-FORMS-497).
 */
const pressKitReaching = (
  read: 'all' | readonly ['admin'],
  reach: Readonly<Record<string, unknown>>
) => ({
  name: 'press-room',
  env: [{ key: 'PRESS_KIT_PASSWORD', description: 'Press kit password', required: true }],
  tables: [
    {
      id: 1,
      name: 'press_releases',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'slug', type: 'single-line-text' as const, required: true },
      ],
      permissions: { read, create: ['admin'], update: ['admin'], delete: ['admin'] },
    },
  ],
  components: [
    {
      name: 'release-list',
      type: 'list',
      props: { 'aria-label': 'Press releases' },
      dataSource: { table: 'press_releases' },
      children: [{ type: 'text', content: '$record.title' }],
    },
  ],
  pages: [
    {
      name: 'press-kit',
      path: '/press-kit',
      access: { require: 'all' as const, password: '$env.PRESS_KIT_PASSWORD' },
      ...reach,
    },
  ],
})

const pressApp = (read: 'all' | 'authenticated' | readonly ['admin']) => ({
  name: 'press-room',
  env: [{ key: 'PRESS_KIT_PASSWORD', description: 'Press kit password', required: true }],
  tables: [
    {
      id: 1,
      name: 'press_releases',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const, required: true }],
      permissions: { read, create: ['admin'], update: ['admin'], delete: ['admin'] },
    },
  ],
  pages: [
    {
      name: 'press-kit',
      path: '/press-kit',
      access: { require: 'all' as const, password: '$env.PRESS_KIT_PASSWORD' },
      components: [
        {
          type: 'list' as const,
          props: { 'aria-label': 'Press releases' },
          dataSource: { table: 'press_releases' },
          children: [{ type: 'text' as const, content: '$record.title' }],
        },
      ],
    },
  ],
})

/** The board portal written in English and French (APP-FORMS-544). */
const bilingualBoardApp = {
  ...sharedPasswordApp,
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' as const },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
    ],
  },
}

/**
 * The board portal (no `auth`) with its survey also answered at a custom
 * address, so a password can be typed on three roads (APP-FORMS-555).
 */
const boardAtItsOwnPath = {
  ...sharedPasswordApp,
  forms: [{ ...boardSurveyForm, path: '/board/survey' }, ...sharedPasswordApp.forms.slice(1)],
}

/** Post one password the way the prompt posts it, to `address`. */
async function postPassword(
  request: APIRequestContext,
  address: string,
  password: string
): Promise<APIResponse> {
  return request.post(address, { form: { password }, maxRedirects: 0 })
}

/** The board portal with its about page reworded: a save that changes the configuration. */
const sharedPasswordAppReworded = {
  ...sharedPasswordApp,
  pages: sharedPasswordApp.pages.map((page) =>
    page.name === 'about'
      ? {
          ...page,
          components: [
            {
              type: 'text' as const,
              element: 'h1' as const,
              content: 'About the board of trustees',
            },
          ],
        }
      : page
  ),
}

/** Type a password into the prompt the page shows, and press Unlock. */
async function unlockWith(page: Page, password: string): Promise<void> {
  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', { name: 'Unlock' }).click()
}

test.describe('US-FORMS-ACCESS-CONTROL: Form Access Control', () => {
  // ============================================================================
  // @spec tests — exhaustive coverage of acceptance criteria
  // ============================================================================

  test(
    'APP-FORMS-086: form without access is publicly accessible (anonymous GET 200, anonymous POST accepted)',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: A newsletter form with no `access` block (default = public)
      await startServerWithSchema({
        name: 'public-form-app',
        tables: [
          {
            ...leadsTable,
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [
          {
            id: 1,
            name: 'newsletter',
            title: 'Subscribe',
            submitTo: { table: 'leads' },
            fields: [
              { kind: 'table-field', column: 'name', required: true },
              { kind: 'table-field', column: 'email', required: true },
            ],
          },
        ],
      })

      // WHEN: An unauthenticated visitor fetches the form page
      const pageResponse = await request.get('/forms/newsletter')
      // THEN: The form HTML is served
      expect(pageResponse.status()).toBe(200)

      // WHEN: An anonymous submission is posted
      const submission = await request.post('/api/forms/newsletter/submissions', {
        data: { name: 'Anon Visitor', email: 'anon@example.com' },
      })
      // THEN: Submission is accepted (201) and a ledger row is written
      expect(submission.status()).toBe(201)
      expect(await countSubmissionsByFormName(executeQuery, 'newsletter')).toBe(1)
    }
  )

  test(
    "APP-FORMS-087: access: 'authenticated' returns 401 to anonymous on GET and POST citing form name + access level",
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: A feedback form with access.require = 'authenticated'
      await startServerWithSchema({
        name: 'auth-form-app',
        auth: authConfig,
        tables: [leadsTable],
        forms: [
          {
            id: 1,
            name: 'feedback',
            title: 'Feedback',
            submitTo: { table: 'leads' },
            access: { require: 'authenticated' },
            fields: [{ kind: 'table-field', column: 'email', required: true }],
          },
        ],
      })

      // WHEN: An anonymous visitor fetches the form page
      const pageResponse = await request.get('/forms/feedback')
      // THEN: 401 with body referencing form name and required access level
      expect(pageResponse.status()).toBe(401)
      const pageBody = await pageResponse.text()
      expect(pageBody).toMatch(/feedback/)
      expect(pageBody).toMatch(/authenticated/)

      // WHEN: An anonymous POST is attempted
      const submission = await request.post('/api/forms/feedback/submissions', {
        data: { email: 'a@x.example' },
      })
      // THEN: 401 with the same body shape
      expect(submission.status()).toBe(401)
    }
  )

  test(
    "APP-FORMS-088: access.require: ['partner'] — non-partner authenticated user gets 404; partner gets 201",
    { tag: ['@spec', '@domain:forms'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedUser,
      executeQuery,
      signOut,
      signIn,
    }) => {
      // GIVEN: A partners-only form
      await startServerWithSchema({
        name: 'role-form-app',
        auth: authConfig,
        tables: [partnerApplicationsTable],
        forms: [
          {
            id: 1,
            name: 'partner-application',
            title: 'Apply as a Partner',
            submitTo: { table: 'partner_applications' },
            access: { require: ['partner'] },
            fields: [
              { kind: 'table-field', column: 'company_name', required: true },
              { kind: 'table-field', column: 'deal_size' },
            ],
          },
        ],
      })

      // WHEN: An authenticated member (NOT in roles list) attempts to submit
      await createAuthenticatedUser({
        email: 'member@example.com',
        password: 'SecurePass123!',
        name: 'Member',
      })
      const memberAttempt = await request.post('/api/forms/partner-application/submissions', {
        // 404 OK: anti-enumeration hides the partner-only form from non-partner users
        data: { company_name: 'Acme', deal_size: '$10k' },
      })
      // THEN: 404 (S1 anti-enumeration — hide partner-only form from non-partner users)
      expect(memberAttempt.status()).toBe(404)

      // WHEN: Sign out the member, sign up a separate user, upgrade to 'partner'
      // (mirrors createAuthenticatedAdmin's role-update pattern but for the
      // custom 'partner' role declared in authConfig.roles).
      await signOut()

      const partnerSignUp = await createAuthenticatedUser({
        email: 'partner@example.com',
        password: 'SecurePass123!',
        name: 'Partner User',
      })

      // Direct DB update to set the custom 'partner' role on the user.
      await executeQuery(`UPDATE auth.user SET role = 'partner' WHERE id = $1`, [
        partnerSignUp.user.id,
      ])

      // Re-sign-in so the new session reflects the upgraded role.
      await signOut()
      await signIn({ email: 'partner@example.com', password: 'SecurePass123!' })

      const partnerAttempt = await request.post('/api/forms/partner-application/submissions', {
        data: { company_name: 'Beta Co', deal_size: '$50k' },
      })
      // THEN: 201 (success — role matched)
      expect([200, 201]).toContain(partnerAttempt.status())

      // THEN: The partner_applications row landed (DB-state assertion)
      const partnerRow = await executeQuery(
        'SELECT count(*)::int AS n FROM partner_applications WHERE company_name = $1 AND deal_size = $2',
        ['Beta Co', '$50k']
      )
      expect((partnerRow.rows[0] as { n: number }).n).toBe(1)

      // THEN: The member-attempt did NOT create a partner_applications row (denial side-effect-free)
      const memberRow = await executeQuery(
        'SELECT count(*)::int AS n FROM partner_applications WHERE company_name = $1',
        ['Acme']
      )
      expect((memberRow.rows[0] as { n: number }).n).toBe(0)
    }
  )

  test(
    'APP-FORMS-089: access schema reuses PermissionValueSchema; invalid shape rejected with helpful error',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A form with an invalid access shape (number instead of permission value)
      // WHEN: The schema validator runs
      await expect(
        startServerWithSchema({
          name: 'bad-access-app',
          tables: [leadsTable],
          forms: [
            {
              id: 1,
              name: 'contact',
              title: 'Contact',
              submitTo: { table: 'leads' },
              access: { require: 42 } as never,
              fields: [{ kind: 'table-field', column: 'email' }],
            },
          ],
        })
      ).rejects.toThrow(/access|PermissionValue|all.*authenticated/)
      // THEN: Error message references the access field and expected shape
    }
  )

  test(
    'APP-FORMS-090: $user.* prefill on a public form fails validation naming the form and field',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A public form whose defaultValue references $user.email
      // WHEN: The schema validator runs
      await expect(
        startServerWithSchema({
          name: 'bad-public-form-app',
          tables: [leadsTable],
          forms: [
            {
              id: 1,
              name: 'bad-public-form',
              title: 'Bad Public Form',
              submitTo: { table: 'leads' },
              fields: [
                {
                  kind: 'table-field',
                  column: 'email',
                  defaultValue: '$user.email',
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/bad-public-form.*defaultValue.*\$user/)
      // THEN: Error names the form and the offending field path
    }
  )

  test(
    'APP-FORMS-091: authenticated form with $user.email prefill resolves to session email at render time',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: An authenticated form with email = $user.email default
      await startServerWithSchema({
        name: 'prefill-auth-app',
        auth: authConfig,
        tables: [leadsTable],
        forms: [
          {
            id: 1,
            name: 'profile-update',
            title: 'Update profile',
            submitTo: { table: 'leads' },
            access: { require: 'authenticated' },
            fields: [
              {
                kind: 'table-field',
                column: 'email',
                defaultValue: '$user.email',
              },
              { kind: 'table-field', column: 'name' },
            ],
          },
        ],
      })

      // WHEN: A user logs in and fetches the form
      await createAuthenticatedUser({
        email: 'session-user@example.com',
        password: 'SecurePass123!',
        name: 'Session User',
      })
      const pageResponse = await request.get('/forms/profile-update')

      // THEN: The rendered HTML contains the session user's email as the field value
      expect(pageResponse.status()).toBe(200)
      const html = await pageResponse.text()
      expect(html).toContain('session-user@example.com')
    }
  )

  test(
    'APP-FORMS-092: ledger records submitter_user_id for authenticated submissions; null for public',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: One public form and one authenticated form, both bound to leads
      await startServerWithSchema({
        name: 'ledger-context-app',
        auth: authConfig,
        tables: [leadsTable],
        forms: [
          {
            id: 1,
            name: 'public-contact',
            title: 'Public Contact',
            submitTo: { table: 'leads' },
            fields: [
              { kind: 'table-field', column: 'name', required: true },
              { kind: 'table-field', column: 'email', required: true },
            ],
          },
          {
            id: 2,
            name: 'private-contact',
            title: 'Private Contact',
            submitTo: { table: 'leads' },
            access: { require: 'authenticated' },
            fields: [
              { kind: 'table-field', column: 'name', required: true },
              { kind: 'table-field', column: 'email', required: true },
            ],
          },
        ],
      })

      // WHEN: Anonymous user submits the public form
      const publicSubmission = await request.post('/api/forms/public-contact/submissions', {
        data: { name: 'Anon', email: 'anon@x.example' },
      })
      expect(publicSubmission.status()).toBe(201)

      // WHEN: Authenticated user submits the private form
      const { user } = await createAuthenticatedUser({
        email: 'private-user@example.com',
        password: 'SecurePass123!',
        name: 'Private User',
      })
      const privateSubmission = await request.post('/api/forms/private-contact/submissions', {
        data: { name: 'Private', email: 'private-user@example.com' },
      })
      expect(privateSubmission.status()).toBe(201)

      // THEN: Public submission has submitter_user_id = null
      const publicLedger = await getLatestSubmissionByFormName(executeQuery, 'public-contact')
      expect(publicLedger.submitter_user_id ?? null).toBeNull()

      // THEN: Private submission has submitter_user_id = session user's id
      const privateLedger = await getLatestSubmissionByFormName(executeQuery, 'private-contact')
      expect(privateLedger.submitter_user_id).toBe(user.id)
    }
  )

  test(
    'APP-FORMS-093: formRef inside a host page composes both gates; failure of either gate short-circuits',
    { tag: ['@spec', '@domain:forms'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      signOut,
    }) => {
      // GIVEN: An authenticated page that embeds an admin-only form via formRef
      await startServerWithSchema({
        name: 'composed-gates-app',
        auth: authConfig,
        tables: [leadsTable],
        forms: [
          {
            id: 1,
            name: 'admin-contact',
            title: 'Admin Contact',
            submitTo: { table: 'leads' },
            access: { require: ['admin'] },
            fields: [
              { kind: 'table-field', column: 'name', required: true },
              { kind: 'table-field', column: 'email', required: true },
            ],
          },
        ],
        pages: [
          {
            name: 'private-page',
            path: '/private',
            access: { require: 'authenticated' },
            components: [{ type: 'form', formRef: 'admin-contact' }],
          },
          {
            // The same form, reached through a dialog nested in a container:
            // every component kind that can carry `formRef` is gated alike.
            name: 'private-dialog-page',
            path: '/private-dialog',
            access: { require: 'authenticated' },
            components: [
              {
                type: 'container',
                children: [
                  {
                    type: 'dialog',
                    props: { id: 'admin-contact-dialog', title: 'Contact' },
                    formRef: 'admin-contact',
                  },
                ],
              },
            ],
          },
        ],
      })

      // WHEN: Authenticated member visits the private page (passes page gate, fails form gate)
      await createAuthenticatedUser({
        email: 'member-user@example.com',
        password: 'SecurePass123!',
        name: 'Member',
      })
      const memberPage = await request.get('/private')
      // THEN: Form gate denies (404 — S1 anti-enumeration — hide admin-only form from non-admin) — both gates evaluated
      // 404 OK: anti-enumeration hides the admin-only embedded form from members
      expect(memberPage.status()).toBe(404)
      // THEN: A dialog nested in a container embedding the same form 404s too
      const memberDialogPage = await request.get('/private-dialog')
      // 404 OK: anti-enumeration — the dialog's admin-only form is as hidden as a bare form
      expect(memberDialogPage.status()).toBe(404)

      // Sign out before becoming the admin so the second request uses a fresh session
      await signOut()

      // WHEN: Authenticated admin visits the same page
      await createAuthenticatedAdmin({
        email: 'admin-user@example.com',
        password: 'SecurePass123!',
        name: 'Admin',
      })
      const adminPage = await request.get('/private')
      // THEN: Both gates pass — page is rendered
      expect(adminPage.status()).toBe(200)
      const adminDialogPage = await request.get('/private-dialog')
      expect(adminDialogPage.status()).toBe(200)
    }
  )

  test(
    'APP-FORMS-170: a form custom `path` applies the same access decision as the canonical route',
    { tag: ['@spec', '@domain:forms'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      signOut,
    }) => {
      // GIVEN: An admin-only form published at BOTH the canonical route and a
      // friendly marketing path. This combination — `path` together with
      // `access` — is what the gate has to survive.
      await startServerWithSchema({
        name: 'gated-custom-path-app',
        auth: authConfig,
        tables: [partnerApplicationsTable],
        forms: [
          {
            id: 1,
            name: 'partner-order',
            title: 'Partner Order',
            path: '/partner-order',
            submitTo: { table: 'partner_applications' },
            access: { require: ['admin'] },
            fields: [
              { kind: 'table-field', column: 'company_name', required: true },
              { kind: 'table-field', column: 'deal_size' },
            ],
          },
        ],
      })

      // WHEN: An anonymous visitor probes both routes
      const anonCanonical = await request.get('/forms/partner-order')
      const anonCustom = await request.get('/partner-order')
      const anonCustomBody = await anonCustom.text()

      // WHEN: An authenticated user who lacks the role probes the custom path
      await createAuthenticatedUser({
        email: 'member-order@example.com',
        password: 'SecurePass123!',
        name: 'Member',
      })
      const memberCustom = await request.get('/partner-order')

      // WHEN: An authenticated user who HAS the role probes the custom path
      await signOut()
      await createAuthenticatedAdmin({
        email: 'admin-order@example.com',
        password: 'SecurePass123!',
        name: 'Admin',
      })
      const adminCustom = await request.get('/partner-order')
      const adminCustomBody = await adminCustom.text()

      // THEN: The custom path returns exactly what the canonical route returns
      // for every caller. The last cell is the one that matters most: the gate
      // must reach the custom path WITH the caller's session attached, so an
      // allowed user still gets the form. A gate that never saw the session would 404
      // everyone and satisfy the first three cells.
      expect({
        anonCanonical: anonCanonical.status(),
        anonCustom: anonCustom.status(),
        memberCustom: memberCustom.status(),
        adminCustom: adminCustom.status(),
      }).toEqual({
        anonCanonical: 404,
        anonCustom: 404,
        memberCustom: 404,
        adminCustom: 200,
      })

      // THEN: The denied response disclosed no part of the form — not the
      // field names, and not the anti-spam honeypot's input name (a honeypot
      // a bot can read is a honeypot a bot can step around)
      expect(anonCustomBody).not.toContain('data-form-name="partner-order"')
      expect(anonCustomBody).not.toContain('company_name')
      expect(anonCustomBody).not.toContain('name="_hp"')

      // THEN: The allowed response DID render the real form, honeypot included
      expect(adminCustomBody).toContain('data-form-name="partner-order"')
      expect(adminCustomBody).toContain('company_name')
      expect(adminCustomBody).toContain('name="_hp"')
    }
  )

  test(
    "APP-FORMS-171: a custom `path` on an access: 'authenticated' form returns 401 to anonymous visitors",
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: An authenticated-only form published at a custom path. The
      // denial shape differs from the role gate (401 challenge, not a 404
      // hide), so it exercises a distinct branch of the same decision.
      await startServerWithSchema({
        name: 'authenticated-custom-path-app',
        auth: authConfig,
        tables: [leadsTable],
        forms: [
          {
            id: 1,
            name: 'members-feedback',
            title: 'Members Feedback',
            path: '/members-feedback',
            submitTo: { table: 'leads' },
            access: { require: 'authenticated' },
            fields: [{ kind: 'table-field', column: 'email', required: true }],
          },
        ],
      })

      // WHEN: An anonymous visitor fetches the custom path
      const anonCustom = await request.get('/members-feedback')
      const anonBody = await anonCustom.text()

      // WHEN: A signed-in visitor fetches the same custom path
      await createAuthenticatedUser({
        email: 'member-feedback@example.com',
        password: 'SecurePass123!',
        name: 'Member',
      })
      const authedCustom = await request.get('/members-feedback')
      const authedBody = await authedCustom.text()

      // THEN: The custom path challenges the anonymous caller and admits the
      // signed-in one. Asserted together so a gate that 401s BOTH is visible in one
      // diff rather than hidden behind the first failing assertion.
      expect({
        anonCustom: anonCustom.status(),
        authedCustom: authedCustom.status(),
      }).toEqual({
        anonCustom: 401,
        authedCustom: 200,
      })

      // THEN: The challenge names the form and the required access level, and
      // discloses none of the form itself
      expect(anonBody).toMatch(/members-feedback/)
      expect(anonBody).toMatch(/authenticated/)
      expect(anonBody).not.toContain('data-form-name="members-feedback"')

      // THEN: The admitted caller got the real form
      expect(authedBody).toContain('data-form-name="members-feedback"')
    }
  )

  test(
    'APP-FORMS-172: `$user.*` prefill resolves at a form custom `path`, not only at the canonical route',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: An authenticated form that prefills the signed-in user's email,
      // published at both routes
      await startServerWithSchema({
        name: 'prefill-custom-path-app',
        auth: authConfig,
        tables: [leadsTable],
        forms: [
          {
            id: 1,
            name: 'profile-update',
            title: 'Update profile',
            path: '/profile-update',
            submitTo: { table: 'leads' },
            access: { require: 'authenticated' },
            fields: [
              { kind: 'table-field', column: 'email', defaultValue: '$user.email' },
              { kind: 'table-field', column: 'name' },
            ],
          },
        ],
      })

      // WHEN: A signed-in user fetches both routes
      await createAuthenticatedUser({
        email: 'prefill-user@example.com',
        password: 'SecurePass123!',
        name: 'Prefill User',
      })
      const canonical = await request.get('/forms/profile-update')
      const custom = await request.get('/profile-update')

      // THEN: The canonical route resolves the prefill (control)
      expect(canonical.status()).toBe(200)
      expect(await canonical.text()).toContain('prefill-user@example.com')

      // THEN: The custom path resolves it too. This is the assertion that
      // proves the request's session actually reaches the custom path, and it
      // fails independently of the access gate.
      expect(custom.status()).toBe(200)
      expect(await custom.text()).toContain('prefill-user@example.com')
    }
  )

  test(
    'APP-FORMS-173: the multi-step step API enforces the form access gate on both endpoints',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: An admin-only multi-step form. Its per-step endpoints render
      // and advance the same gated content the canonical route protects.
      await startServerWithSchema({
        name: 'gated-multi-step-app',
        auth: authConfig,
        tables: [partnerApplicationsTable],
        forms: [
          {
            id: 1,
            name: 'partner-intake',
            title: 'Partner Intake',
            submitTo: { table: 'partner_applications' },
            access: { require: ['admin'] },
            layout: 'multi-step',
            fields: [
              { kind: 'table-field', column: 'company_name', required: true },
              { kind: 'table-field', column: 'deal_size' },
            ],
            steps: [
              { id: 'identify', title: 'Company', fields: ['company_name'] },
              { id: 'size', title: 'Deal size', fields: ['deal_size'] },
            ],
          },
        ],
      })

      // WHEN: An anonymous caller requests the first step's HTML fragment
      const anonFragment = await request.get('/api/forms/partner-intake/steps/identify')
      const anonFragmentBody = await anonFragment.text()

      // WHEN: An anonymous caller posts an advance for the same step
      const anonAdvance = await request.post('/api/forms/partner-intake/steps/identify/advance', {
        data: { company_name: 'Acme' },
      })
      const anonAdvanceBody = await anonAdvance.text()

      // WHEN: An admin does the same two calls
      await createAuthenticatedAdmin({
        email: 'admin-intake@example.com',
        password: 'SecurePass123!',
        name: 'Admin',
      })
      const adminFragment = await request.get('/api/forms/partner-intake/steps/identify')
      const adminFragmentBody = await adminFragment.text()
      const adminAdvance = await request.post('/api/forms/partner-intake/steps/identify/advance', {
        data: { company_name: 'Acme' },
      })

      // THEN: Both step endpoints hide the gated form from the anonymous
      // caller, and serve it to the admin
      expect({
        anonFragment: anonFragment.status(),
        anonAdvance: anonAdvance.status(),
        adminFragment: adminFragment.status(),
        adminAdvance: adminAdvance.status(),
      }).toEqual({
        anonFragment: 404,
        anonAdvance: 404,
        adminFragment: 200,
        adminAdvance: 200,
      })

      // THEN: The denied fragment carried none of the step's inputs. Status
      // alone is not enough here — the endpoint answers with a bare HTML
      // fragment, so an empty 200 body would sail past a status-only check.
      expect(anonFragmentBody).not.toMatch(/<input[^>]+name="company_name"/)
      // THEN: The denied advance did not reveal the flow's step graph
      expect(anonAdvanceBody).not.toContain('nextStepId')

      // THEN: The admin's fragment DID carry the step's input, and the
      // advance resolved the next step — the gate did not blanket-404 the
      // endpoints into uselessness
      expect(adminFragmentBody).toMatch(/<input[^>]+name="company_name"/)
      expect((await adminAdvance.json()).nextStepId).toBe('size')
    }
  )

  test(
    "APP-FORMS-297: a role-restricted form accepts a submission made with an API key of a user who holds the role, and records it as that user's",
    { tag: ['@spec', '@domain:forms'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedViewer,
    }) => {
      // GIVEN: a "new workspace" form open to members, writing into a table that
      // records who created each row — the shape a hosting console uses to let
      // a command-line tool create an app with the user's key
      await startServerWithSchema({
        name: 'workspace-console',
        auth: { ...authConfig, apiKeys: true },
        tables: [
          {
            id: 1,
            name: 'workspaces',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
              { id: 2, name: 'slug', type: 'single-line-text' as const, required: true },
              { id: 3, name: 'created_by', type: 'created-by' as const },
            ],
          },
        ],
        forms: [
          {
            id: 1,
            name: 'new-workspace',
            title: 'New workspace',
            access: { require: ['member', 'admin'] },
            submitTo: { table: 'workspaces' },
            fields: [
              { kind: 'table-field', column: 'name', required: true },
              { kind: 'table-field', column: 'slug', required: true },
            ],
          },
        ],
      })
      const baseURL = new URL((await request.get('/')).url()).origin
      const keyOf = async (): Promise<string> => {
        const minted = await request.post('/api/auth/api-key/create', { data: { name: 'Laptop' } })
        expect(minted.status()).toBe(200)
        return ((await minted.json()) as { readonly key: string }).key
      }

      // GIVEN: a member's API key, and a viewer's
      const { user: member } = await createAuthenticatedMember({
        email: 'imani.okafor@example.com',
      })
      const memberKey = await keyOf()
      await createAuthenticatedViewer({ email: 'lucas.moreau@example.com' })
      const viewerKey = await keyOf()

      // WHEN: a client holding no session posts to the form with the member's key
      const withMemberKey = await playwrightRequest.newContext({
        baseURL,
        extraHTTPHeaders: { 'x-api-key': memberKey },
      })
      const withViewerKey = await playwrightRequest.newContext({
        baseURL,
        extraHTTPHeaders: { 'x-api-key': viewerKey },
      })
      const anonymous = await playwrightRequest.newContext({ baseURL })
      try {
        const accepted = await withMemberKey.post('/api/forms/new-workspace/submissions', {
          data: { name: 'Atelier CRM', slug: 'atelier-crm' },
        })

        // THEN: the submission is accepted and the row is the member's
        expect(accepted.status()).toBe(201)
        const { rows } = await executeQuery('SELECT slug, created_by FROM workspaces ORDER BY id')
        expect(rows).toEqual([{ slug: 'atelier-crm', created_by: member.id }])
        const ledger = await getLatestSubmissionByFormName(executeQuery, 'new-workspace')
        expect(ledger.submitter_user_id).toBe(member.id)

        // WHEN: the viewer's key, and no key at all, post the same form
        const viewerAttempt = await withViewerKey.post('/api/forms/new-workspace/submissions', {
          data: { name: 'Viewer Shop', slug: 'viewer-shop' },
        })
        const anonymousAttempt = await anonymous.post('/api/forms/new-workspace/submissions', {
          data: { name: 'Nobody Shop', slug: 'nobody-shop' },
        })

        // THEN: the viewer is told the form does not exist, the anonymous caller is
        // refused, and neither wrote a row — the key carries its user's role, not more
        expect(viewerAttempt.status()).toBe(404)
        expect(anonymousAttempt.status()).not.toBe(201)
        expect(await countSubmissionsByFormName(executeQuery, 'new-workspace')).toBe(1)
        expect(
          (await executeQuery('SELECT slug FROM workspaces ORDER BY id')).rows.map(
            (row) => (row as { readonly slug: string }).slug
          )
        ).toEqual(['atelier-crm'])
      } finally {
        await withMemberKey.dispose()
        await withViewerKey.dispose()
        await anonymous.dispose()
      }
    }
  )

  test(
    'APP-FORMS-418: redirectTo sends a signed-out visitor to sign in with the form as the way back; a signed-in reader without the role gets 404, and the API keeps its status',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: a delivery log whose record form asks for a signed-in visitor, a
      // partner form reserved to partners, both sending visitors to sign in, and the sign-in page
      await startServerWithSchema(deliveryLogApp)

      // WHEN: a signed-out visitor opens each form
      const delivery = await request.get('/forms/record-delivery', { maxRedirects: 0 })
      const partner = await request.get('/forms/partner-application', { maxRedirects: 0 })

      // THEN: each sends her to sign in, with the form she asked for as the way back
      expect(delivery.status()).toBe(302)
      expect(delivery.headers()['location']).toBe('/sign-in?redirect=%2Fforms%2Frecord-delivery')
      expect(partner.status()).toBe(302)
      expect(partner.headers()['location']).toBe('/sign-in?redirect=%2Fforms%2Fpartner-application')

      // AND (control): a form declaring no redirectTo still answers 401
      expect((await request.get('/forms/feedback', { maxRedirects: 0 })).status()).toBe(401)

      // AND: the submission endpoint keeps its status for a signed-out caller
      const posted = await request.post('/api/forms/record-delivery/submissions', {
        data: { name: 'Pallet 14' },
        maxRedirects: 0,
      })
      expect(posted.status()).toBe(401)

      // WHEN: a signed-in member, who holds no partner role, opens the partner form
      await createAuthenticatedMember({ email: 'joel.martin@example.com' })
      const denied = await page.goto('/forms/partner-application')

      // THEN: she is answered 404, never sent to a sign-in she has done
      expect(denied?.status()).toBe(404)
      await expect(page).toHaveURL(/\/forms\/partner-application$/)

      // AND (control): the delivery form is hers
      const allowed = await page.goto('/forms/record-delivery')
      expect(allowed?.status()).toBe(200)
    }
  )

  test(
    'APP-FORMS-459: a form with access.password shows a signed-out visitor a password prompt and nothing of the form, with a noindex robots tag',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A board survey behind a shared password, and an open feedback form
      await startServerWithSchema(sharedPasswordApp, { env: sharedPasswordEnv })

      // WHEN (control): A visitor opens the open feedback form
      await page.goto('/forms/open-feedback')

      // THEN: Its title and fields are drawn, as for any public form
      await expect(page.getByRole('heading', { name: 'Open feedback' })).toBeVisible()

      // WHEN: The same visitor opens the board survey
      await page.goto('/forms/board-survey')

      // THEN: A password prompt is drawn: one password input and an Unlock button
      await expect(page.getByLabel('Password')).toBeVisible()
      await expect(page.getByLabel('Password')).toHaveAttribute('type', 'password')
      await expect(page.getByRole('button', { name: 'Unlock' })).toBeVisible()

      // THEN: Nothing of the form reaches the page: no title, no description,
      // no field name or label
      const html = await page.content()
      expect(html).not.toContain('Board survey')
      expect(html).not.toContain('Your views ahead of the March meeting.')
      expect(html).not.toContain('member_name')
      expect(html).not.toMatch(/Member name/i)

      // THEN: The prompt keeps itself out of search results
      await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/)
    }
  )

  test(
    'APP-FORMS-460: the right password opens the form, a submission made then is filed, and the cookie it sets is HTTP-only',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: A board survey behind a shared password
      await startServerWithSchema(sharedPasswordApp, { env: sharedPasswordEnv })
      await page.goto('/forms/board-survey')
      const before = new Set((await page.context().cookies()).map((cookie) => cookie.name))

      // WHEN: A board member types the right password
      await unlockWith(page, BOARD_PASSWORD)

      // THEN: The survey itself is drawn
      await expect(page.getByRole('heading', { name: 'Board survey' })).toBeVisible()
      await expect(page.getByText('Your views ahead of the March meeting.')).toBeVisible()

      // THEN: The cookie that opened it is out of reach of the page's scripts
      const added = (await page.context().cookies()).filter((cookie) => !before.has(cookie.name))
      expect(added.length).toBeGreaterThan(0)
      for (const cookie of added) expect(cookie.httpOnly).toBe(true)

      // WHEN: She answers and submits
      await page.locator('input[name="member_name"]').fill('Hélène Dufour')
      await page.locator('textarea[name="comment"]').fill('Move the meeting to April.')
      await page.locator('button[type="submit"]').click()

      // THEN: Her answer is filed in the bound table
      await expect
        .poll(
          async () =>
            (
              await executeQuery(
                `SELECT member_name FROM board_answers WHERE comment = 'Move the meeting to April.'`
              )
            ).rows
        )
        .toEqual([{ member_name: 'Hélène Dufour' }])
    }
  )

  test(
    'APP-FORMS-461: a wrong password shows the prompt again with an alert, and ten wrong passwords lock the prompt with 429 and Retry-After, the right one included',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: A board survey behind a shared password
      await startServerWithSchema(sharedPasswordApp, { env: sharedPasswordEnv })
      await page.goto('/forms/board-survey')

      // WHEN: A visitor types a wrong password
      await unlockWith(page, 'tulip-harbour-41')

      // THEN: The prompt is drawn again, with an alert, and the form stays hidden
      await expect(page.getByRole('alert')).toContainText(/not right/i)
      await expect(page.getByLabel('Password')).toBeVisible()
      expect(await page.content()).not.toContain('Board survey')

      // WHEN: Nine more wrong passwords are posted the way the prompt posts them
      const prompt = page.locator('form:has(input[type="password"])')
      const action = new URL((await prompt.getAttribute('action')) ?? page.url(), page.url()).href
      const field = (await prompt.locator('input[type="password"]').getAttribute('name')) ?? ''
      expect(field).not.toBe('')
      for (let attempt = 2; attempt <= 10; attempt += 1) {
        const wrong = await page.request.post(action, {
          form: { [field]: `guess-${attempt}` },
          maxRedirects: 0,
        })
        // THEN: Each of the first ten is only a wrong guess, never a lockout
        expect(wrong.status()).not.toBe(429)
      }

      // WHEN: The eleventh attempt is the right password
      const locked = await page.request.post(action, {
        form: { [field]: BOARD_PASSWORD },
        maxRedirects: 0,
      })

      // THEN: The prompt is locked, telling when to try again
      expect(locked.status()).toBe(429)
      expect(Number(locked.headers()['retry-after'])).toBeGreaterThan(0)

      // THEN: Nothing was stored along the way
      expect((await executeQuery(`SELECT COUNT(*)::int AS count FROM board_answers`)).count).toBe(0)
    }
  )

  test(
    'APP-FORMS-462: without the unlock cookie, a submission or a step request to a locked form is answered 404 and stores nothing',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, startServerWithSchema, executeQuery }) => {
      // GIVEN: A board survey and a multi-step retreat form behind the board's password
      await startServerWithSchema(sharedPasswordApp, { env: sharedPasswordEnv })

      // WHEN: A script posts an answer straight to the survey's submission endpoint
      const submitted = await request.post('/api/forms/board-survey/submissions', {
        data: { member_name: 'Mallory', comment: 'Bypassed the prompt' },
      })

      // THEN: It is answered as an unknown form would be
      expect(submitted.status()).toBe(404)

      // WHEN: It asks for the retreat form's second step, and posts its first
      const step = await request.get('/api/forms/board-retreat/steps/views')
      const advanced = await request.post('/api/forms/board-retreat/steps/who/advance', {
        data: { member_name: 'Mallory' },
      })

      // THEN: Both are answered 404, with none of the step's fields
      expect(step.status()).toBe(404)
      expect(await step.text()).not.toContain('comment')
      expect(advanced.status()).toBe(404)

      // THEN: Nothing reached the table or the submission ledger
      expect((await executeQuery(`SELECT COUNT(*)::int AS count FROM board_answers`)).count).toBe(0)
      expect(await countSubmissionsByFormName(executeQuery, 'board-survey')).toBe(0)

      // WHEN (control): A visitor who typed the password posts the same answer
      await page.goto('/forms/board-survey')
      await unlockWith(page, BOARD_PASSWORD)
      await expect(page.getByRole('heading', { name: 'Board survey' })).toBeVisible()
      const unlocked = await page.request.post('/api/forms/board-survey/submissions', {
        data: { member_name: 'Hélène Dufour', comment: 'Through the door' },
      })

      // THEN: It is filed, so the 404 above came from the lock
      expect(unlocked.status()).toBe(201)
      expect(await countSubmissionsByFormName(executeQuery, 'board-survey')).toBe(1)
    }
  )

  test(
    'APP-FORMS-463: the unlock cookie of one form opens no other form, and after the password changes the same cookie shows the prompt again',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Two surveys behind two passwords, and a board member who opened the board survey
      await startServerWithSchema(sharedPasswordApp, { env: sharedPasswordEnv })
      await page.goto('/forms/board-survey')
      await unlockWith(page, BOARD_PASSWORD)
      await expect(page.getByRole('heading', { name: 'Board survey' })).toBeVisible()

      // WHEN: She opens the audit committee's survey with the same browser
      await page.goto('/forms/audit-survey')

      // THEN: It asks for its own password
      await expect(page.getByLabel('Password')).toBeVisible()
      expect(await page.content()).not.toContain('Audit committee survey')

      // WHEN (control): She opens the board survey again
      await page.goto('/forms/board-survey')

      // THEN: It is still open to her
      await expect(page.getByRole('heading', { name: 'Board survey' })).toBeVisible()

      // WHEN: The operator changes the board password and restarts the app
      await startServerWithSchema(sharedPasswordApp, {
        env: { ...sharedPasswordEnv, BOARD_SURVEY_PASSWORD: 'new-tide-88' },
      })
      await page.goto('/forms/board-survey')

      // THEN: Her cookie no longer opens it, and the old password is refused
      await expect(page.getByLabel('Password')).toBeVisible()
      await unlockWith(page, BOARD_PASSWORD)
      await expect(page.getByRole('alert')).toContainText(/not right/i)

      // WHEN: She types the new password
      await unlockWith(page, 'new-tide-88')

      // THEN: The survey opens
      await expect(page.getByRole('heading', { name: 'Board survey' })).toBeVisible()
    }
  )

  test(
    'APP-FORMS-464: a page with access.password shows the same prompt in place of its content, and the right password opens it',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A press-kit page behind a password, and an open about page
      await startServerWithSchema(sharedPasswordApp, { env: sharedPasswordEnv })

      // WHEN (control): A journalist opens the about page
      await page.goto('/about')

      // THEN: It is drawn with no prompt
      await expect(page.getByRole('heading', { name: 'About the board' })).toBeVisible()
      await expect(page.getByLabel('Password')).toHaveCount(0)

      // WHEN: She opens the press kit
      await page.goto('/press-kit')

      // THEN: The prompt is drawn in its place, and none of its content
      await expect(page.getByLabel('Password')).toBeVisible()
      await expect(page.getByRole('heading', { name: 'Press kit' })).toHaveCount(0)
      expect(await page.content()).not.toContain('Logo files and founder photos')

      // WHEN: She types the password she was given
      await unlockWith(page, PRESS_PASSWORD)

      // THEN: The press kit is drawn
      await expect(page).toHaveURL(/\/press-kit$/)
      await expect(page.getByRole('heading', { name: 'Press kit' })).toBeVisible()
      await expect(page.getByText('Logo files and founder photos')).toBeVisible()
    }
  )

  test(
    'APP-FORMS-465: a page with access.password that draws the records of a table everyone may read is refused when the config is read, naming the page and the table',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: Press releases everyone may read, drawn on a page behind a password

      // WHEN: The config is read
      // THEN: It is refused, naming the page and the table whose records stay public
      await expect(
        startServerWithSchema(pressApp('all'), { env: { PRESS_KIT_PASSWORD: PRESS_PASSWORD } })
      ).rejects.toThrow(/press-kit[\s\S]*press_releases|press_releases[\s\S]*press-kit/)

      // GIVEN (control): The same page, the table readable by admins only
      await startServerWithSchema(pressApp(['admin']), {
        env: { PRESS_KIT_PASSWORD: PRESS_PASSWORD },
      })

      // THEN: It boots, and the page answers its prompt
      expect((await request.get('/press-kit')).status()).toBeLessThan(500)
    }
  )

  test(
    'APP-FORMS-466: a literal access.password, on a form or a page, is refused when the config is read, asking for $env.NAME',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: A form whose password is written in the config
      // WHEN: The config is read
      // THEN: The config is refused, asking for a variable reference
      await expect(
        startServerWithSchema({
          name: sharedPasswordApp.name,
          env: sharedPasswordApp.env,
          tables: sharedPasswordApp.tables,
          forms: [
            {
              ...boardSurveyForm,
              access: { require: 'all' as const, password: BOARD_PASSWORD },
            },
          ],
        })
      ).rejects.toThrow(/\$env\.NAME/)

      // GIVEN: A page whose password is written in the config

      // WHEN: The config is read
      // THEN: The same refusal
      await expect(
        startServerWithSchema({
          name: sharedPasswordApp.name,
          env: sharedPasswordApp.env,
          pages: [
            {
              ...pressKitPage,
              access: { require: 'all' as const, password: PRESS_PASSWORD },
            },
          ],
        })
      ).rejects.toThrow(/\$env\.NAME/)

      // GIVEN (control): Both passwords read from declared variables
      await startServerWithSchema(sharedPasswordApp, { env: sharedPasswordEnv })

      // THEN: The app boots
      expect((await request.get('/about')).status()).toBe(200)
    }
  )

  test(
    'APP-FORMS-467: an access.password naming a variable the app does not declare, or one that declares a default, is refused when the config is read, naming the variable',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A survey whose password names a variable missing from env
      // WHEN: The config is read
      // THEN: The config is refused, naming that variable
      await expect(
        startServerWithSchema(
          {
            name: sharedPasswordApp.name,
            env: sharedPasswordApp.env,
            tables: sharedPasswordApp.tables,
            forms: [
              {
                ...boardSurveyForm,
                access: { require: 'all' as const, password: '$env.UNDECLARED_PASSWORD' },
              },
            ],
          },
          { env: sharedPasswordEnv }
        )
      ).rejects.toThrow(/UNDECLARED_PASSWORD/)

      // GIVEN: A survey whose password variable declares a default

      // WHEN: The config is read
      // THEN: The config is refused, naming that variable
      await expect(
        startServerWithSchema(
          {
            ...sharedPasswordApp,
            env: [
              {
                key: 'BOARD_SURVEY_PASSWORD',
                description: 'Board survey password',
                default: 'changeme',
              },
              {
                key: 'AUDIT_SURVEY_PASSWORD',
                description: 'Audit survey password',
                required: true,
              },
              { key: 'PRESS_KIT_PASSWORD', description: 'Press kit password', required: true },
            ],
          },
          { env: sharedPasswordEnv }
        )
      ).rejects.toThrow(/BOARD_SURVEY_PASSWORD/)
    }
  )

  test(
    'APP-FORMS-493: a page that embeds a form with access.password is refused when the config is read, naming the page and the form',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The board portal, with a members' lounge page that places the
      // board survey, which stands behind a password
      // WHEN: The config is read
      // THEN: It is refused, naming the page, the form and its password
      await expect(
        startServerWithSchema(withMembersLounge('board-survey'), { env: sharedPasswordEnv })
      ).rejects.toThrow(
        /^(?=[\s\S]*members-lounge)(?=[\s\S]*board-survey)(?=[\s\S]*access\.password)/
      )

      // GIVEN (control): The same lounge placing the open feedback form
      await startServerWithSchema(withMembersLounge('open-feedback'), { env: sharedPasswordEnv })

      // THEN: It boots, and the lounge draws the form it places
      await page.goto('/members-lounge')
      await expect(page.getByRole('heading', { name: 'Members lounge' })).toBeVisible()
      await expect(page.locator('input[name="member_name"]')).toBeVisible()
    }
  )

  test(
    'APP-FORMS-494: a page with access.password that draws a table any signed-in account may read is refused when the config is read, naming the page and the table, while a table readable by a role validates',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: Press releases any signed-in account may read, drawn on the
      // press kit behind a password, in an app where anyone can open an account
      const auth = { strategies: [{ type: 'emailAndPassword' as const }] }

      // WHEN: The config is read
      // THEN: It is refused, naming the page and the table whose records any
      // account reads without the password
      await expect(
        startServerWithSchema(
          { ...pressApp('authenticated'), auth },
          { env: { PRESS_KIT_PASSWORD: PRESS_PASSWORD } }
        )
      ).rejects.toThrow(/press-kit[\s\S]*press_releases|press_releases[\s\S]*press-kit/)

      // GIVEN (control): The same page, the table readable by admins only
      await startServerWithSchema(
        { ...pressApp(['admin']), auth },
        { env: { PRESS_KIT_PASSWORD: PRESS_PASSWORD } }
      )

      // THEN: It boots, and the page answers its prompt
      const prompt = await request.get('/press-kit')
      expect(prompt.status()).toBe(401)
      expect(await prompt.text()).toContain('type="password"')
    }
  )

  test(
    'APP-FORMS-495: a password variable holding only spaces keeps the door shut: the same spaces typed at the prompt are refused like a wrong password',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: The board portal, the board's password variable set to three spaces
      await startServerWithSchema(sharedPasswordApp, {
        env: { ...sharedPasswordEnv, BOARD_SURVEY_PASSWORD: '   ' },
      })
      await page.goto('/forms/board-survey')

      // WHEN: A visitor types the same three spaces
      await unlockWith(page, '   ')

      // THEN: The prompt is drawn again with its alert, and the survey stays hidden
      await expect(page.getByRole('alert')).toContainText(/not right/i)
      await expect(page.getByLabel('Password')).toBeVisible()
      expect(await page.content()).not.toContain('Board survey')

      // THEN: Her browser holds no unlock, so a submission is answered as for an unknown form
      const submitted = await page.request.post('/api/forms/board-survey/submissions', {
        data: { member_name: 'Blank Guess' },
      })
      expect(submitted.status()).toBe(404)
      expect((await executeQuery(`SELECT COUNT(*)::int AS count FROM board_answers`)).count).toBe(0)

      // WHEN (control): She opens the audit survey, whose variable holds a real password
      await page.goto('/forms/audit-survey')
      await unlockWith(page, AUDIT_PASSWORD)

      // THEN: It opens, so the refusal above came from the blank value
      await expect(page.getByRole('heading', { name: 'Audit committee survey' })).toBeVisible()
    }
  )

  test(
    'APP-FORMS-496: on an app in two languages, /fr/<page> draws the password prompt in French, a wrong password draws it again in French, and the page stays locked at every language address',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, startServerWithSchema }) => {
      // GIVEN: The press kit behind a password, in an app written in English and French
      await startServerWithSchema(bilingualPressApp, {
        env: { PRESS_KIT_PASSWORD: PRESS_PASSWORD },
      })

      // WHEN: A journalist opens the French address of the press kit
      await page.goto('/fr/press-kit')

      // THEN: The prompt is in French, in a French document
      await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
      await expect(page.getByLabel('Mot de passe')).toBeVisible()
      await expect(page.getByRole('button', { name: 'Déverrouiller' })).toBeVisible()
      expect(await page.content()).not.toContain('Logo files and founder photos')

      // WHEN: She types a wrong password
      await page.getByLabel('Mot de passe').fill('mauvais-mot-de-passe')
      await page.getByRole('button', { name: 'Déverrouiller' }).click()

      // THEN: The prompt is drawn again in French, with its alert in French
      await expect(page.getByRole('alert')).toContainText(/n’est pas le bon/)
      await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
      await expect(page.getByLabel('Mot de passe')).toBeVisible()

      // THEN: Every address of the page, in either language, shows a prompt and none of the kit
      for (const address of ['/press-kit', '/en/press-kit', '/fr/press-kit']) {
        const locked = await request.get(address)
        expect(locked.status(), address).toBe(401)
        const html = await locked.text()
        expect(html, address).toContain('type="password"')
        expect(html, address).not.toContain('Logo files and founder photos')
      }

      // WHEN: She types the right password at the French address
      await page.getByLabel('Mot de passe').fill(PRESS_PASSWORD)
      await page.getByRole('button', { name: 'Déverrouiller' }).click()

      // THEN: The French press kit is drawn
      await expect(page).toHaveURL(/\/fr\/press-kit$/)
      await expect(page.getByText('Logo files and founder photos')).toBeVisible()
    }
  )

  test(
    'APP-FORMS-497: a page with access.password that reaches a table everyone may read through a $ref template, a component reference, its own dataSource or its collection is refused when the config is read, naming the page and the table',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: Press releases everyone may read, a template listing them, and
      // the press kit behind a password reaching them four other ways
      const reaches: ReadonlyArray<Readonly<Record<string, unknown>>> = [
        { components: [{ $ref: 'release-list' }] },
        { components: [{ component: 'release-list' }] },
        {
          path: '/press-kit/:slug',
          dataSource: { table: 'press_releases', mode: 'single', param: 'slug' },
          components: [{ type: 'text', content: '$record.title' }],
        },
        {
          path: '/press-kit/:slug',
          collection: { table: 'press_releases', slugField: 'slug' },
          components: [{ type: 'text', content: '$record.title' }],
        },
      ]

      for (const reach of reaches) {
        // WHEN: The config is read
        // THEN: It is refused, naming the page and the table
        await expect(
          startServerWithSchema(pressKitReaching('all', reach) as never, {
            env: { PRESS_KIT_PASSWORD: PRESS_PASSWORD },
          })
        ).rejects.toThrow(/press-kit[\s\S]*press_releases|press_releases[\s\S]*press-kit/)
      }

      // GIVEN (control): The template reached by $ref, the table readable by admins only
      await startServerWithSchema(
        pressKitReaching(['admin'], { components: [{ $ref: 'release-list' }] }) as never,
        { env: { PRESS_KIT_PASSWORD: PRESS_PASSWORD } }
      )

      // THEN: It boots, and the page answers its prompt
      expect((await request.get('/press-kit')).status()).toBe(401)
    }
  )

  test(
    'APP-FORMS-498: a password page on a dynamic path locks every address it renders, its markdown twin included, while robots.txt, the sitemap, the feed, the stylesheet and the console stay reachable',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: Member notes served at /:slug behind the press password
      await startServerWithSchema(
        {
          name: 'member-notes',
          env: [{ key: 'PRESS_KIT_PASSWORD', description: 'Notes password', required: true }],
          pages: [
            {
              name: 'member-note',
              path: '/:slug',
              access: { require: 'all' as const, password: '$env.PRESS_KIT_PASSWORD' },
              components: [
                { type: 'text' as const, element: 'p' as const, content: 'Minutes of the board' },
              ],
            },
          ],
        },
        { env: { PRESS_KIT_PASSWORD: PRESS_PASSWORD } }
      )

      // WHEN: A visitor asks for a note and for its markdown twin
      for (const address of ['/annual-meeting', '/annual-meeting.md']) {
        const locked = await request.get(address)

        // THEN: Each answers the prompt and none of the note
        expect(locked.status(), address).toBe(401)
        const html = await locked.text()
        expect(html, address).toContain('type="password"')
        expect(html, address).not.toContain('Minutes of the board')
      }

      // WHEN: A crawler and a reader ask for the engine's own addresses
      const prompt = await (await request.get('/annual-meeting')).text()
      const stylesheet = /<link[^>]+rel="stylesheet"[^>]+href="([^"]+)"/.exec(prompt)?.[1]
      expect(stylesheet).toBeDefined()
      for (const address of ['/robots.txt', '/sitemap.xml', '/feed.xml', stylesheet ?? '']) {
        const answer = await request.get(address)

        // THEN: None of them is the prompt
        expect(answer.status(), address).not.toBe(401)
        expect(await answer.text(), address).not.toContain('This address is protected')
      }
      const robots = await request.get('/robots.txt')
      expect(robots.status()).toBe(200)
      expect(robots.headers()['content-type']).toMatch(/text\/plain/)

      // WHEN: The operator opens the console
      const consoleAnswer = await request.get('/_admin', { maxRedirects: 0 })

      // THEN: The console answers for itself, not the note's prompt
      expect(consoleAnswer.status()).not.toBe(401)
      expect(await consoleAnswer.text()).not.toContain('This address is protected')
    }
  )

  test(
    'APP-FORMS-499: two pages sharing a name and a password are two doors: unlocking one leaves the other asking for the password',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The press kit and its archive, both named press-kit, behind one password
      await startServerWithSchema(
        {
          name: 'press-room',
          env: [{ key: 'PRESS_KIT_PASSWORD', description: 'Press kit password', required: true }],
          pages: [
            pressKitPage,
            {
              ...pressKitPage,
              path: '/press-kit-archive',
              components: [
                { type: 'text' as const, element: 'h1' as const, content: 'Press archive' },
              ],
            },
          ],
        },
        { env: { PRESS_KIT_PASSWORD: PRESS_PASSWORD } }
      )

      // WHEN: A journalist unlocks the press kit
      await page.goto('/press-kit')
      await unlockWith(page, PRESS_PASSWORD)
      await expect(page.getByRole('heading', { name: 'Press kit' })).toBeVisible()

      // WHEN: She opens the archive with the same browser
      await page.goto('/press-kit-archive')

      // THEN: The archive asks for the password, and shows nothing of itself
      await expect(page.getByLabel('Password')).toBeVisible()
      expect(await page.content()).not.toContain('Press archive')

      // WHEN: She types the password there
      await unlockWith(page, PRESS_PASSWORD)

      // THEN: The archive opens, at its own address
      await expect(page).toHaveURL(/\/press-kit-archive$/)
      await expect(page.getByRole('heading', { name: 'Press archive' })).toBeVisible()
    }
  )

  test(
    'APP-FORMS-500: the unlock cookie carries its issue time sealed with the password and expires seven days after the password is typed, and a copy naming another issue time opens nothing',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A board survey behind a shared password, and a member who types it
      const { url } = await startServerWithSchema(sharedPasswordApp, { env: sharedPasswordEnv })
      await page.goto('/forms/board-survey')
      const typedAt = Math.floor(Date.now() / 1000)
      await unlockWith(page, BOARD_PASSWORD)
      await expect(page.getByRole('heading', { name: 'Board survey' })).toBeVisible()

      // THEN: Her cookie names the second the password was typed, sealed
      const [unlock] = (await page.context().cookies()).filter((c) => c.name.includes('unlock'))
      expect(unlock).toBeDefined()
      const [issued, seal] = (unlock?.value ?? '').split('.')
      expect(seal).toMatch(/^[0-9a-f]{64}$/)
      expect(Math.abs(Number(issued) - typedAt)).toBeLessThan(120)
      expect(unlock?.value ?? '').not.toContain(BOARD_PASSWORD)

      // THEN: It expires seven days later, whatever password guards the form
      const week = 7 * 24 * 60 * 60
      expect(Math.abs((unlock?.expires ?? 0) - (typedAt + week))).toBeLessThan(120)

      // WHEN: Her cookie is replaced by a copy claiming to be issued a day later
      // (that a seal past seven days opens nothing is held by the seal's unit
      // test, shared-password-seal.test.ts, which owns the clock)
      await page.context().clearCookies()
      await page.context().addCookies([
        {
          name: unlock?.name ?? '',
          value: `${Number(issued) + 86_400}.${seal ?? ''}`,
          url,
          httpOnly: true,
        },
      ])
      await page.goto('/forms/board-survey')

      // THEN: The copy opens nothing: the prompt is drawn again
      await expect(page.getByLabel('Password')).toBeVisible()
      expect(await page.content()).not.toContain('Board survey')
    }
  )

  test(
    'APP-FORMS-610: the wrong passwords typed on a page are still counted after a reload of the configuration, so the attempt that meets the limit after it locks the prompt',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startReloadableServer }) => {
      // GIVEN: the board portal started from its config file, its press kit behind a password
      const server = await startReloadableServer(sharedPasswordApp, { env: sharedPasswordEnv })
      // The address the press kit's prompt posts to
      const pressKit = `${server.url}/api/pages/unlock?page=%2Fpress-kit`

      // WHEN: nine wrong passwords are typed on the press kit page
      for (let attempt = 1; attempt <= 9; attempt += 1) {
        expect((await postPassword(request, pressKit, `guess-${attempt}`)).status()).toBe(401)
      }

      // AND: the file is saved with the about page reworded, and the reload serves it
      await server.reloadSchema(sharedPasswordAppReworded)
      expect(await (await request.get(`${server.url}/about`)).text()).toContain(
        'About the board of trustees'
      )

      // AND: a tenth wrong password is typed, which is still answered as a wrong guess
      expect((await postPassword(request, pressKit, 'guess-10')).status()).toBe(401)

      // THEN: the next attempt, the right password, finds the prompt locked
      const locked = await postPassword(request, pressKit, PRESS_PASSWORD)
      expect(locked.status()).toBe(429)
      expect(Number(locked.headers()['retry-after'])).toBeGreaterThan(0)
    }
  )

  // ============================================================================
  // @regression test — consolidated end-to-end walkthrough of the user story
  // ============================================================================

  test(
    'APP-FORMS-544: a form’s password prompt follows ?lang, names the app and nothing of the form, ties its error to the field, keeps the form’s own address in the address bar, and when locked says how many minutes to wait with the field disabled',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the board portal written in English and French, its survey behind a shared password
      await startServerWithSchema(bilingualBoardApp, { env: sharedPasswordEnv })

      // WHEN: a French visitor opens the survey
      await page.goto('/forms/board-survey?lang=fr')

      // THEN: the prompt is French and names the app, nothing of the survey
      await expect(page.locator('html')).toHaveAttribute('lang', /^fr/)
      await expect(page.getByRole('heading', { name: 'Saisissez le mot de passe' })).toBeVisible()
      await expect(
        page.getByText(
          'board-portal protège cette adresse. Saisissez le mot de passe qui vous a été donné pour l’ouvrir.'
        )
      ).toBeVisible()
      await expect(page.getByRole('button', { name: 'Déverrouiller' })).toBeVisible()
      expect(await page.content()).not.toContain('Board survey')

      // WHEN: an English visitor types a wrong password
      await page.goto('/forms/board-survey')
      await expect(
        page.getByText(
          'board-portal protects this address. Type the password you were given to open it.'
        )
      ).toBeVisible()
      await unlockWith(page, 'tulip-harbour-41')

      // THEN: the address bar still shows the survey's address
      await expect(page.getByRole('alert')).toContainText(/not right/i)
      expect(new URL(page.url()).pathname).toBe('/forms/board-survey')

      // THEN: the field is marked invalid and described by the alert's words
      const field = page.getByLabel('Password')
      await expect(field).toHaveAttribute('aria-invalid', 'true')
      await expect(field).toHaveAccessibleDescription(
        'That password is not right. Check it and try again.'
      )

      // WHEN: nine more wrong passwords are posted the way the prompt posts them
      const prompt = page.locator('form:has(input[type="password"])')
      const action = new URL((await prompt.getAttribute('action')) ?? page.url(), page.url()).href
      const name = (await prompt.locator('input[type="password"]').getAttribute('name')) ?? ''
      for (let attempt = 2; attempt <= 10; attempt += 1) {
        await page.request.post(action, { form: { [name]: `guess-${attempt}` }, maxRedirects: 0 })
      }

      // AND: she tries once more from the page
      await unlockWith(page, BOARD_PASSWORD)

      // THEN: the prompt says how many minutes to wait, as the Retry-After says, and the field is disabled
      const locked = page.getByRole('alert')
      await expect(locked).toHaveText(/^Too many attempts\. Try again in \d+ minutes?\.$/)
      const minutes = Number(/in (\d+) minute/.exec((await locked.innerText()) ?? '')?.[1])
      expect(minutes).toBeGreaterThanOrEqual(14)
      expect(minutes).toBeLessThanOrEqual(15)
      await expect(page.getByLabel('Password')).toBeDisabled()
      await expect(page.getByRole('button', { name: 'Unlock' })).toBeDisabled()
      expect(new URL(page.url()).pathname).toBe('/forms/board-survey')
    }
  )

  test(
    'APP-FORMS-555: on an app without auth, a password typed at the form’s address, at its own path or at the API counts against one per-address ceiling, and each wrong one is counted once whichever road took it',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: The board portal, which declares no auth, its survey also at /board/survey,
      // and a per-address ceiling of 12 requests a minute
      await startServerWithSchema(boardAtItsOwnPath, {
        rateLimitWindowSeconds: 60,
        env: { ...sharedPasswordEnv, API_IP_RATE_LIMIT: '12' },
      })
      const roads = ['/forms/board-survey', '/api/forms/board-survey/unlock', '/board/survey']

      // WHEN: One address types ten wrong passwords, spread over the three roads
      const wrong: number[] = []
      for (let attempt = 1; attempt <= 10; attempt += 1) {
        const road = roads[attempt % 3] as string
        wrong.push((await postPassword(request, road, `guess-${attempt}`)).status())
      }

      // THEN: Each is only a wrong guess: the prompt again, never a refusal for rate
      expect(wrong).toEqual(Array.from({ length: 10 }, () => 401))

      // WHEN: The eleventh is the right password, typed at the custom path
      const eleventh = await postPassword(request, '/board/survey', BOARD_PASSWORD)

      // THEN: The prompt is locked, after exactly ten wrong ones counted across the roads
      expect(eleventh.status()).toBe(429)
      expect(eleventh.headers()['content-type']).toContain('text/html')
      expect(await eleventh.text()).toContain('Too many attempts')

      // WHEN: The twelfth goes to the form's address
      const twelfth = await postPassword(request, '/forms/board-survey', BOARD_PASSWORD)

      // THEN: It is the locked prompt still: twelve requests sit within the ceiling
      expect(twelfth.status()).toBe(429)
      expect(twelfth.headers()['content-type']).toContain('text/html')

      // WHEN: The thirteenth goes to the API road
      const thirteenth = await postPassword(request, '/api/forms/board-survey/unlock', 'guess-13')

      // THEN: The per-address ceiling refuses it before the prompt is reached, telling when to retry
      expect(thirteenth.status()).toBe(429)
      expect(thirteenth.headers()['content-type']).toContain('application/json')
      expect(Number(thirteenth.headers()['retry-after'])).toBeGreaterThan(0)
    }
  )

  test(
    'APP-FORMS-556: a password prompt drawn with ?lang=<declared language> is drawn again in that language after a wrong password, the query kept in the address',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The board portal written in English and French, its survey behind a shared password
      await startServerWithSchema(bilingualBoardApp, { env: sharedPasswordEnv })

      // WHEN: A French visitor opens the survey with ?lang=fr and types a wrong password
      await page.goto('/forms/board-survey?lang=fr')
      await page.getByLabel('Mot de passe').fill('tulip-harbour-41')
      await page.getByRole('button', { name: 'Déverrouiller' }).click()

      // THEN: The prompt is drawn again in French, with the French alert
      await expect(page.getByRole('alert')).toHaveText(
        'Ce mot de passe n’est pas le bon. Vérifiez-le et réessayez.'
      )
      await expect(page.locator('html')).toHaveAttribute('lang', /^fr/)
      await expect(page.getByRole('heading', { name: 'Saisissez le mot de passe' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Déverrouiller' })).toBeVisible()

      // THEN: The address still carries the survey's address and its ?lang
      const address = new URL(page.url())
      expect(address.pathname).toBe('/forms/board-survey')
      expect(address.searchParams.get('lang')).toBe('fr')
    }
  )

  test(
    'APP-FORMS-ACCESS-CONTROL-REGRESSION: full access-control matrix across public, authenticated, and role-restricted forms',
    { tag: ['@regression', '@domain:forms'] },
    async ({
      page,
      startServerWithSchema,
      request,
      executeQuery,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      signOut,
    }) => {
      await test.step('APP-FORMS-086 + APP-FORMS-087 + APP-FORMS-088 + APP-FORMS-091 + APP-FORMS-092 + APP-FORMS-093: Boot a multi-form app exercising the full access matrix', async () => {
        await startServerWithSchema({
          name: 'access-regression',
          auth: authConfig,
          tables: [leadsTable, partnerApplicationsTable],
          forms: [
            {
              id: 1,
              name: 'newsletter',
              title: 'Newsletter',
              submitTo: { table: 'leads' },
              fields: [
                { kind: 'table-field', column: 'name', required: true },
                { kind: 'table-field', column: 'email', required: true },
              ],
            },
            {
              id: 2,
              name: 'feedback',
              title: 'Feedback',
              submitTo: { table: 'leads' },
              access: { require: 'authenticated' },
              fields: [
                { kind: 'table-field', column: 'name', required: true },
                { kind: 'table-field', column: 'email', required: true },
              ],
            },
            {
              id: 3,
              name: 'partner-application',
              title: 'Apply as Partner',
              submitTo: { table: 'partner_applications' },
              access: { require: ['partner'] },
              fields: [
                { kind: 'table-field', column: 'company_name', required: true },
                { kind: 'table-field', column: 'deal_size' },
              ],
            },
            {
              id: 4,
              name: 'regression-gated',
              title: 'Gated At A Custom Path',
              path: '/regression-gated',
              submitTo: { table: 'partner_applications' },
              access: { require: ['admin'] },
              layout: 'multi-step',
              fields: [
                { kind: 'table-field', column: 'company_name', required: true },
                { kind: 'table-field', column: 'deal_size' },
              ],
              steps: [
                { id: 'identify', title: 'Company', fields: ['company_name'] },
                { id: 'size', title: 'Deal size', fields: ['deal_size'] },
              ],
            },
            {
              id: 5,
              name: 'regression-authed',
              title: 'Authenticated At A Custom Path',
              path: '/regression-authed',
              submitTo: { table: 'leads' },
              access: { require: 'authenticated' },
              fields: [
                { kind: 'table-field', column: 'email', defaultValue: '$user.email' },
                { kind: 'table-field', column: 'name' },
              ],
            },
            {
              id: 6,
              name: 'regression-admin-only',
              title: 'Admin Only',
              submitTo: { table: 'leads' },
              access: { require: ['admin'] },
              fields: [
                { kind: 'table-field', column: 'name', required: true },
                { kind: 'table-field', column: 'email', required: true },
              ],
            },
          ],
          pages: [
            {
              name: 'composed',
              path: '/composed',
              access: { require: 'authenticated' },
              components: [{ type: 'form', formRef: 'regression-admin-only' }],
            },
          ],
        })
        const booted = await request.get('/forms/newsletter')
        expect(booted.status()).toBe(200)
      })

      await test.step('APP-FORMS-086: a form with no access block serves and accepts anonymous submissions', async () => {
        const r = await request.post('/api/forms/newsletter/submissions', {
          data: { name: 'Anon Reader', email: 'reader@example.com' },
        })
        expect(r.status()).toBe(201)
        expect(await countSubmissionsByFormName(executeQuery, 'newsletter')).toBe(1)
      })

      await test.step('APP-FORMS-087: Authenticated feedback rejects anonymous (401)', async () => {
        const r = await request.post('/api/forms/feedback/submissions', {
          data: { name: 'Anon', email: 'a@x.example' },
        })
        expect(r.status()).toBe(401)
      })

      await test.step('APP-FORMS-170 / APP-FORMS-171 / APP-FORMS-173: a form custom path and the step API deny anonymous callers exactly as the canonical route does', async () => {
        const gatedCustom = await request.get('/regression-gated')
        expect(gatedCustom.status()).toBe(404)
        expect(await gatedCustom.text()).not.toContain('data-form-name="regression-gated"')

        const authedCustom = await request.get('/regression-authed')
        expect(authedCustom.status()).toBe(401)

        const stepFragment = await request.get('/api/forms/regression-gated/steps/identify')
        expect(stepFragment.status()).toBe(404)
        expect(await stepFragment.text()).not.toMatch(/<input[^>]+name="company_name"/)
      })

      await test.step('APP-FORMS-088 + APP-FORMS-093: a non-partner member is 404d by the form gate, on the canonical route and through a host page that it passes', async () => {
        await createAuthenticatedUser({
          email: 'r-member@example.com',
          password: 'SecurePass123!',
          name: 'Member',
        })
        const memberR = await request.post('/api/forms/partner-application/submissions', {
          // 404 OK: anti-enumeration hides the partner-only form from members
          data: { company_name: 'Member Co', deal_size: '$0' },
        })
        expect(memberR.status()).toBe(404)

        // The member passes the page's `authenticated` gate but fails the
        // embedded form's `admin` gate — both gates are evaluated.
        const composed = await request.get('/composed')
        // 404 OK: anti-enumeration hides the admin-only embedded form from members
        expect(composed.status()).toBe(404)

        const memberRow = await executeQuery(
          'SELECT count(*)::int AS n FROM partner_applications WHERE company_name = $1',
          ['Member Co']
        )
        expect((memberRow.rows[0] as { n: number }).n).toBe(0)
      })

      await test.step('APP-FORMS-088: a caller carrying the required custom role is accepted and its row lands', async () => {
        await signOut()
        const partnerSignUp = await createAuthenticatedUser({
          email: 'r-partner@example.com',
          password: 'SecurePass123!',
          name: 'Partner User',
        })
        await executeQuery(`UPDATE auth.user SET role = 'partner' WHERE id = $1`, [
          partnerSignUp.user.id,
        ])
        // Re-sign-in so the session reflects the upgraded role.
        await signOut()
        await signIn({ email: 'r-partner@example.com', password: 'SecurePass123!' })

        const partnerR = await request.post('/api/forms/partner-application/submissions', {
          data: { company_name: 'Beta Co', deal_size: '$50k' },
        })
        expect([200, 201]).toContain(partnerR.status())

        const partnerRow = await executeQuery(
          'SELECT count(*)::int AS n FROM partner_applications WHERE company_name = $1 AND deal_size = $2',
          ['Beta Co', '$50k']
        )
        expect((partnerRow.rows[0] as { n: number }).n).toBe(1)

        await signOut()
      })

      await test.step('APP-FORMS-092: Authenticated submission records submitter_user_id on the ledger', async () => {
        const { user } = await createAuthenticatedAdmin({
          email: 'r-admin@example.com',
          password: 'SecurePass123!',
          name: 'Admin',
        })
        const r = await request.post('/api/forms/feedback/submissions', {
          data: { name: 'A', email: 'r-admin@example.com' },
        })
        expect(r.status()).toBe(201)
        const ledger = await getLatestSubmissionByFormName(executeQuery, 'feedback')
        expect(ledger.submitter_user_id).toBe(user.id)
      })

      await test.step('APP-FORMS-093: with both gates satisfied the admin reaches the host page and its embedded form', async () => {
        const composed = await request.get('/composed')
        expect(composed.status()).toBe(200)
        expect(await composed.text()).toContain('data-form-name="regression-admin-only"')
      })

      await test.step('APP-FORMS-091 / APP-FORMS-170 / APP-FORMS-172: an allowed caller still reaches the custom path, session and prefill intact', async () => {
        // Runs as the admin created by the previous step.
        const gatedCustom = await request.get('/regression-gated')
        expect(gatedCustom.status()).toBe(200)
        expect(await gatedCustom.text()).toContain('data-form-name="regression-gated"')

        const stepFragment = await request.get('/api/forms/regression-gated/steps/identify')
        expect(stepFragment.status()).toBe(200)
        expect(await stepFragment.text()).toMatch(/<input[^>]+name="company_name"/)

        // The session reaches the custom path, so `$user.email` resolves there
        const authedCustom = await request.get('/regression-authed')
        expect(authedCustom.status()).toBe(200)
        expect(await authedCustom.text()).toContain('r-admin@example.com')
      })

      await test.step('APP-FORMS-297: a member submits a role-restricted form with an API key and no session', async () => {
        await startServerWithSchema(
          {
            name: 'access-regression-api-key',
            auth: { ...authConfig, apiKeys: true },
            tables: [
              {
                id: 1,
                name: 'workspaces',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
                  { id: 2, name: 'slug', type: 'single-line-text' as const, required: true },
                  { id: 3, name: 'created_by', type: 'created-by' as const },
                ],
              },
            ],
            forms: [
              {
                id: 1,
                name: 'new-workspace',
                title: 'New workspace',
                access: { require: ['member', 'admin'] },
                submitTo: { table: 'workspaces' },
                fields: [
                  { kind: 'table-field', column: 'name', required: true },
                  { kind: 'table-field', column: 'slug', required: true },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        const { user: member } = await createAuthenticatedMember({
          email: 'r-member@example.com',
        })
        const minted = await request.post('/api/auth/api-key/create', { data: { name: 'Laptop' } })
        const { key } = (await minted.json()) as { readonly key: string }
        const baseURL = new URL((await request.get('/')).url()).origin
        const withKey = await playwrightRequest.newContext({
          baseURL,
          extraHTTPHeaders: { 'x-api-key': key },
        })
        try {
          const accepted = await withKey.post('/api/forms/new-workspace/submissions', {
            data: { name: 'Atelier CRM', slug: 'atelier-crm' },
          })
          expect(accepted.status()).toBe(201)
          const { rows } = await executeQuery('SELECT slug, created_by FROM workspaces')
          expect(rows).toEqual([{ slug: 'atelier-crm', created_by: member.id }])
        } finally {
          await withKey.dispose()
        }
      })

      await test.step('APP-FORMS-418: redirectTo sends a signed-out visitor to sign in; a signed-in reader without the role gets 404', async () => {
        await startServerWithSchema(deliveryLogApp, { freshDatabase: true })
        await signOut()
        const delivery = await request.get('/forms/record-delivery', { maxRedirects: 0 })
        expect(delivery.status()).toBe(302)
        expect(delivery.headers()['location']).toBe('/sign-in?redirect=%2Fforms%2Frecord-delivery')
        const partner = await request.get('/forms/partner-application', { maxRedirects: 0 })
        expect(partner.headers()['location']).toBe(
          '/sign-in?redirect=%2Fforms%2Fpartner-application'
        )
        expect((await request.get('/forms/feedback', { maxRedirects: 0 })).status()).toBe(401)
        const posted = await request.post('/api/forms/record-delivery/submissions', {
          data: { name: 'Pallet 14' },
        })
        expect(posted.status()).toBe(401)
        await createAuthenticatedMember({ email: 'joel.martin@example.com' })
        const denied = await request.get('/forms/partner-application', { maxRedirects: 0 })
        expect(denied.status()).toBe(404)
      })

      await test.step('APP-FORMS-495: a password variable holding only spaces refuses those same spaces', async () => {
        await startServerWithSchema(sharedPasswordApp, {
          env: { ...sharedPasswordEnv, BOARD_SURVEY_PASSWORD: '   ' },
          freshDatabase: true,
        })
        await page.goto('/forms/board-survey')
        await unlockWith(page, '   ')
        await expect(page.getByRole('alert')).toContainText(/not right/i)
        expect(await page.content()).not.toContain('Board survey')
        const submitted = await page.request.post('/api/forms/board-survey/submissions', {
          data: { member_name: 'Blank Guess' },
        })
        expect(submitted.status()).toBe(404)
        await page.context().clearCookies()
      })

      await test.step('APP-FORMS-459: a form behind a shared password shows a prompt and nothing of the form', async () => {
        await startServerWithSchema(sharedPasswordApp, {
          env: sharedPasswordEnv,
          freshDatabase: true,
        })
        await page.goto('/forms/board-survey')
        await expect(page.getByLabel('Password')).toHaveAttribute('type', 'password')
        await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/)
        const html = await page.content()
        expect(html).not.toContain('Board survey')
        expect(html).not.toContain('member_name')
      })

      await test.step('APP-FORMS-462: without the unlock cookie, a submission and a step request answer 404', async () => {
        const submitted = await request.post('/api/forms/board-survey/submissions', {
          data: { member_name: 'Mallory' },
        })
        expect(submitted.status()).toBe(404)
        expect((await request.get('/api/forms/board-retreat/steps/views')).status()).toBe(404)
        expect(await countSubmissionsByFormName(executeQuery, 'board-survey')).toBe(0)
      })

      await test.step('APP-FORMS-460: the right password opens the form through an HTTP-only cookie, and the answer is filed', async () => {
        await page.getByLabel('Password').fill(BOARD_PASSWORD)
        await page.getByRole('button', { name: 'Unlock' }).click()
        await expect(page.getByRole('heading', { name: 'Board survey' })).toBeVisible()
        const unlock = (await page.context().cookies()).filter((c) => c.name.includes('unlock'))
        expect(unlock.map((cookie) => cookie.httpOnly)).toEqual([true])
        const filed = await page.request.post('/api/forms/board-survey/submissions', {
          data: { member_name: 'Hélène Dufour', comment: 'Through the door' },
        })
        expect(filed.status()).toBe(201)
      })

      await test.step('APP-FORMS-463: the cookie of one form opens no other', async () => {
        await page.goto('/forms/audit-survey')
        await expect(page.getByLabel('Password')).toBeVisible()
        expect(await page.content()).not.toContain('Audit committee survey')
      })

      await test.step('APP-FORMS-500: the unlock cookie seals its issue time, lasts seven days, and a copy naming another time opens nothing', async () => {
        const [unlock] = (await page.context().cookies()).filter((c) => c.name.includes('unlock'))
        const [issued, seal] = (unlock?.value ?? '').split('.')
        expect(seal).toMatch(/^[0-9a-f]{64}$/)
        const week = 7 * 24 * 60 * 60
        expect(Math.abs((unlock?.expires ?? 0) - (Number(issued) + week))).toBeLessThan(120)
        await page.context().clearCookies()
        await page.context().addCookies([
          {
            name: unlock?.name ?? '',
            value: `${Number(issued) + 86_400}.${seal ?? ''}`,
            url: page.url(),
            httpOnly: true,
          },
        ])
        await page.goto('/forms/board-survey')
        await expect(page.getByLabel('Password')).toBeVisible()
        // Back to the audit survey's prompt, where the next step guesses
        await page.goto('/forms/audit-survey')
      })

      await test.step('APP-FORMS-461: a wrong password draws an alert, and ten lock the prompt with 429', async () => {
        await page.getByLabel('Password').fill('wrong-lantern-1')
        await page.getByRole('button', { name: 'Unlock' }).click()
        await expect(page.getByRole('alert')).toContainText(/not right/i)
        for (let attempt = 2; attempt <= 10; attempt += 1) {
          const wrong = await page.request.post('/api/forms/audit-survey/unlock', {
            form: { password: `guess-${attempt}` },
            maxRedirects: 0,
          })
          expect(wrong.status()).not.toBe(429)
        }
        const locked = await page.request.post('/api/forms/audit-survey/unlock', {
          form: { password: AUDIT_PASSWORD },
          maxRedirects: 0,
        })
        expect(locked.status()).toBe(429)
        expect(Number(locked.headers()['retry-after'])).toBeGreaterThan(0)
      })

      await test.step('APP-FORMS-544: the prompt posts to its own address and a lockout gives the minutes, the field disabled', async () => {
        expect(new URL(page.url()).pathname).toBe('/forms/audit-survey')
        await page.getByLabel('Password').fill(AUDIT_PASSWORD)
        await page.getByRole('button', { name: 'Unlock' }).click()
        await expect(page.getByRole('alert')).toHaveText(
          /^Too many attempts\. Try again in \d+ minutes?\.$/
        )
        await expect(page.getByLabel('Password')).toBeDisabled()
        await expect(page.getByRole('button', { name: 'Unlock' })).toBeDisabled()
        expect(new URL(page.url()).pathname).toBe('/forms/audit-survey')
      })

      await test.step('APP-FORMS-544: the prompt follows ?lang, names the app, and ties its error to the field', async () => {
        await startServerWithSchema(bilingualBoardApp, {
          env: sharedPasswordEnv,
          freshDatabase: true,
        })
        await page.goto('/forms/board-survey?lang=fr')
        await expect(
          page.getByText(
            'board-portal protège cette adresse. Saisissez le mot de passe qui vous a été donné pour l’ouvrir.'
          )
        ).toBeVisible()
        expect(await page.content()).not.toContain('Board survey')
        await page.goto('/forms/board-survey')
        await unlockWith(page, 'tulip-harbour-41')
        const field = page.getByLabel('Password')
        await expect(field).toHaveAttribute('aria-invalid', 'true')
        await expect(field).toHaveAccessibleDescription(
          'That password is not right. Check it and try again.'
        )
        expect(new URL(page.url()).pathname).toBe('/forms/board-survey')
      })

      await test.step('APP-FORMS-556: a wrong password at a prompt drawn with ?lang=fr draws it again in French', async () => {
        await page.goto('/forms/board-survey?lang=fr')
        await page.getByLabel('Mot de passe').fill('tulip-harbour-40')
        await page.getByRole('button', { name: 'Déverrouiller' }).click()
        await expect(page.getByRole('alert')).toHaveText(
          'Ce mot de passe n’est pas le bon. Vérifiez-le et réessayez.'
        )
        await expect(page.locator('html')).toHaveAttribute('lang', /^fr/)
        expect(new URL(page.url()).searchParams.get('lang')).toBe('fr')
      })

      await test.step('APP-FORMS-464: a page behind a password shows the prompt in place of its content', async () => {
        await page.goto('/press-kit')
        await expect(page.getByRole('heading', { name: 'Press kit' })).toHaveCount(0)
        await page.getByLabel('Password').fill(PRESS_PASSWORD)
        await page.getByRole('button', { name: 'Unlock' }).click()
        await expect(page).toHaveURL(/\/press-kit$/)
        await expect(page.getByText('Logo files and founder photos')).toBeVisible()
      })

      await test.step('APP-FORMS-499: two pages sharing a name and a password are two doors', async () => {
        await startServerWithSchema(
          {
            name: 'press-room',
            env: [{ key: 'PRESS_KIT_PASSWORD', description: 'Press kit password', required: true }],
            pages: [
              pressKitPage,
              {
                ...pressKitPage,
                path: '/press-kit-archive',
                components: [
                  { type: 'text' as const, element: 'h1' as const, content: 'Press archive' },
                ],
              },
            ],
          },
          { env: { PRESS_KIT_PASSWORD: PRESS_PASSWORD }, freshDatabase: true }
        )
        await page.context().clearCookies()
        await page.goto('/press-kit')
        await unlockWith(page, PRESS_PASSWORD)
        await expect(page.getByRole('heading', { name: 'Press kit' })).toBeVisible()
        await page.goto('/press-kit-archive')
        await expect(page.getByLabel('Password')).toBeVisible()
        expect(await page.content()).not.toContain('Press archive')
      })

      await test.step('APP-FORMS-496: the French address draws the prompt and its alert in French', async () => {
        await startServerWithSchema(bilingualPressApp, {
          env: { PRESS_KIT_PASSWORD: PRESS_PASSWORD },
          freshDatabase: true,
        })
        await page.context().clearCookies()
        await page.goto('/fr/press-kit')
        await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
        await page.getByLabel('Mot de passe').fill('mauvais-mot-de-passe')
        await page.getByRole('button', { name: 'Déverrouiller' }).click()
        await expect(page.getByRole('alert')).toContainText(/n’est pas le bon/)
        for (const address of ['/press-kit', '/en/press-kit']) {
          expect((await request.get(address)).status(), address).toBe(401)
        }
      })

      await test.step('APP-FORMS-498: a password page on a dynamic path locks its notes, not the engine’s own addresses', async () => {
        await startServerWithSchema(
          {
            name: 'member-notes',
            env: [{ key: 'PRESS_KIT_PASSWORD', description: 'Notes password', required: true }],
            pages: [
              {
                name: 'member-note',
                path: '/:slug',
                access: { require: 'all' as const, password: '$env.PRESS_KIT_PASSWORD' },
                components: [
                  { type: 'text' as const, element: 'p' as const, content: 'Minutes of the board' },
                ],
              },
            ],
          },
          { env: { PRESS_KIT_PASSWORD: PRESS_PASSWORD }, freshDatabase: true }
        )
        for (const address of ['/annual-meeting', '/annual-meeting.md']) {
          expect((await request.get(address)).status(), address).toBe(401)
        }
        for (const address of ['/robots.txt', '/sitemap.xml', '/feed.xml']) {
          const answer = await request.get(address)
          expect(answer.status(), address).not.toBe(401)
          expect(await answer.text(), address).not.toContain('This address is protected')
        }
      })

      await test.step('APP-FORMS-615 + APP-FORMS-616: a form open to a group serves its page, its submission and its free times to a member, and 404 to an account outside it', async () => {
        await bootTastings({
          startServerWithSchema: (app) => startServerWithSchema(app, { freshDatabase: true }),
          request,
          createAuthenticatedAdmin,
          createAuthenticatedUser,
          signIn,
        })
        const window = nextWeekWindow()
        const opened = await request.get('/forms/tasting-note')
        expect(opened.status()).toBe(200)
        expect(await opened.text()).toContain('Taste a loaf')
        const sent = await request.post('/api/forms/tasting-note/submissions', {
          data: { loaf: 'Winter rye', verdict: 'Crust a shade too dark' },
        })
        expect([200, 201]).toContain(sent.status())
        const kept = await executeQuery(
          "SELECT COUNT(*) AS n FROM tasting_notes WHERE loaf = 'Winter rye'"
        )
        expect(Number(kept.n)).toBe(1)
        expect((await request.get(`/api/forms/tasting-slot/slots?${window}`)).status()).toBe(200)

        await signIn(OUTSIDER)
        // 404 OK: anti-enumeration hides a group-only form from an account outside the group
        expect((await request.get('/forms/tasting-note')).status()).toBe(404)
        expect(
          (
            await request.post('/api/forms/tasting-note/submissions', {
              data: { loaf: 'Spelt', verdict: 'Fine' },
            })
          ).status()
        ).toBe(404)
        expect((await request.get(`/api/forms/tasting-slot/slots?${window}`)).status()).toBe(404)
      })

      await test.step('APP-FORMS-465: a page password beside a table everyone may read refuses the boot', async () => {
        await expect(
          startServerWithSchema(pressApp('all'), { env: { PRESS_KIT_PASSWORD: PRESS_PASSWORD } })
        ).rejects.toThrow(/press-kit[\s\S]*press_releases|press_releases[\s\S]*press-kit/)
      })

      await test.step('APP-FORMS-497: a page password reaching a public table through a template or its collection refuses the boot', async () => {
        for (const reach of [
          { components: [{ $ref: 'release-list' }] },
          { components: [{ component: 'release-list' }] },
          {
            path: '/press-kit/:slug',
            collection: { table: 'press_releases', slugField: 'slug' },
            components: [{ type: 'text', content: '$record.title' }],
          },
        ]) {
          await expect(
            startServerWithSchema(pressKitReaching('all', reach) as never, {
              env: { PRESS_KIT_PASSWORD: PRESS_PASSWORD },
            })
          ).rejects.toThrow(/press-kit[\s\S]*press_releases|press_releases[\s\S]*press-kit/)
        }
      })

      await test.step('APP-FORMS-494: a page password beside a table any signed-in account may read refuses the boot', async () => {
        await expect(
          startServerWithSchema(
            { ...pressApp('authenticated'), auth: { strategies: [{ type: 'emailAndPassword' }] } },
            { env: { PRESS_KIT_PASSWORD: PRESS_PASSWORD } }
          )
        ).rejects.toThrow(/press-kit[\s\S]*press_releases|press_releases[\s\S]*press-kit/)
      })

      await test.step('APP-FORMS-493: a page placing a password form refuses the boot, naming the page and the form', async () => {
        await expect(
          startServerWithSchema(withMembersLounge('board-survey'), { env: sharedPasswordEnv })
        ).rejects.toThrow(
          /^(?=[\s\S]*members-lounge)(?=[\s\S]*board-survey)(?=[\s\S]*access\.password)/
        )
      })

      await test.step('APP-FORMS-467: a password variable that declares a default refuses the boot', async () => {
        await expect(
          startServerWithSchema(
            {
              ...sharedPasswordApp,
              env: [
                {
                  key: 'BOARD_SURVEY_PASSWORD',
                  description: 'Board survey password',
                  default: 'x',
                },
                { key: 'AUDIT_SURVEY_PASSWORD', description: 'Audit survey', required: true },
                { key: 'PRESS_KIT_PASSWORD', description: 'Press kit password', required: true },
              ],
            },
            { env: sharedPasswordEnv }
          )
        ).rejects.toThrow(/BOARD_SURVEY_PASSWORD/)
      })

      await test.step('APP-FORMS-089: an access.require value outside the permission vocabulary is rejected at boot', async () => {
        await expect(
          startServerWithSchema({
            name: 'access-regression-bad-shape',
            tables: [leadsTable],
            forms: [
              {
                id: 1,
                name: 'contact',
                title: 'Contact',
                submitTo: { table: 'leads' },
                access: { require: 42 } as never,
                fields: [{ kind: 'table-field', column: 'email' }],
              },
            ],
          })
        ).rejects.toThrow(/access|PermissionValue|all.*authenticated/)
      })

      await test.step('APP-FORMS-090: a $user.* prefill on a form with no access gate is rejected at boot', async () => {
        await expect(
          startServerWithSchema({
            name: 'access-regression-public-user-prefill',
            tables: [leadsTable],
            forms: [
              {
                id: 1,
                name: 'bad-public-form',
                title: 'Bad Public Form',
                submitTo: { table: 'leads' },
                fields: [{ kind: 'table-field', column: 'email', defaultValue: '$user.email' }],
              },
            ],
          })
        ).rejects.toThrow(/bad-public-form.*defaultValue.*\$user/)
      })

      await test.step('APP-FORMS-466: a literal shared password on a form or a page refuses the boot', async () => {
        await expect(
          startServerWithSchema({
            name: sharedPasswordApp.name,
            env: sharedPasswordApp.env,
            tables: sharedPasswordApp.tables,
            forms: [
              {
                ...boardSurveyForm,
                access: { require: 'all' as const, password: BOARD_PASSWORD },
              },
            ],
          })
        ).rejects.toThrow(/\$env\.NAME/)
        await expect(
          startServerWithSchema({
            name: sharedPasswordApp.name,
            env: sharedPasswordApp.env,
            pages: [
              {
                ...pressKitPage,
                access: { require: 'all' as const, password: PRESS_PASSWORD },
              },
            ],
          })
        ).rejects.toThrow(/\$env\.NAME/)
      })
    }
  )

  // REGRESSION-SPLIT: suite-perf 22s — the access-control regression already runs 22 s alone over more than fifteen boots; the one-ceiling-across-three-roads check needs its own config (a custom path and a low ceiling), so it boots here instead of growing that regression, with the watched portal whose page keeps its count across a reload
  test(
    'APP-FORMS-ACCESS-CONTROL-PASSWORD-ROADS-REGRESSION: on an app without auth, the three roads a password can be typed on share one attempt limit and one per-address ceiling, and a page keeps its count across a reload',
    { tag: ['@regression', '@domain:forms'] },
    async ({ request, startServerWithSchema, startReloadableServer }) => {
      await startServerWithSchema(boardAtItsOwnPath, {
        rateLimitWindowSeconds: 60,
        env: { ...sharedPasswordEnv, API_IP_RATE_LIMIT: '12' },
      })
      const roads = ['/forms/board-survey', '/api/forms/board-survey/unlock', '/board/survey']

      await test.step('APP-FORMS-555: ten wrong passwords over three roads lock the prompt, and the thirteenth request meets the ceiling', async () => {
        for (let attempt = 1; attempt <= 10; attempt += 1) {
          const road = roads[attempt % 3] as string
          expect((await postPassword(request, road, `guess-${attempt}`)).status()).toBe(401)
        }
        const locked = await postPassword(request, '/board/survey', BOARD_PASSWORD)
        expect(locked.status()).toBe(429)
        expect(locked.headers()['content-type']).toContain('text/html')
        const stillLocked = await postPassword(request, '/forms/board-survey', BOARD_PASSWORD)
        expect(stillLocked.headers()['content-type']).toContain('text/html')
        const ceiling = await postPassword(request, '/api/forms/board-survey/unlock', 'guess-13')
        expect(ceiling.status()).toBe(429)
        expect(ceiling.headers()['content-type']).toContain('application/json')
        expect(Number(ceiling.headers()['retry-after'])).toBeGreaterThan(0)
      })

      // A watched portal on a database of its own: the reload path
      const watched = await startReloadableServer(sharedPasswordApp, { env: sharedPasswordEnv })
      const pressKit = `${watched.url}/api/pages/unlock?page=%2Fpress-kit`

      await test.step('APP-FORMS-610: wrong passwords typed before a reload still count after it', async () => {
        for (let attempt = 1; attempt <= 9; attempt += 1) {
          expect((await postPassword(request, pressKit, `guess-${attempt}`)).status()).toBe(401)
        }
        await watched.reloadSchema(sharedPasswordAppReworded)
        expect((await postPassword(request, pressKit, 'guess-10')).status()).toBe(401)
        expect((await postPassword(request, pressKit, PRESS_PASSWORD)).status()).toBe(429)
      })
    }
  )

  // ============================================================================
  // Limited to email domains (APP-FORMS-567 to APP-FORMS-571). The domain flow has a
  // regression of its own.
  // ============================================================================

  // REGRESSION-SPLIT: suite-perf 12s — the access-control regression already runs 22 s alone over more than fifteen boots; the email-domain gate needs its own intranet config and three accounts, so it boots here instead of growing that regression
  test(
    'APP-FORMS-ACCESS-CONTROL-EMAIL-DOMAINS-REGRESSION: a form and a page limited to email domains admit a confirmed account of a listed domain and answer every other account 404 on every road',
    { tag: ['@regression', '@domain:forms'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      signIn,
      signOut,
      executeQuery,
    }) => {
      const fixtures = { createAuthenticatedUser, signIn, signOut, executeQuery }
      const insider = {
        email: 'Ines.Marceau@Atelier-Marceau.EXAMPLE',
        password: 'InesDomain2026!',
        name: 'Inès Marceau',
      }
      const outsider = {
        email: 'paul.renard@other-studio.example',
        password: 'PaulDomain2026!',
        name: 'Paul Renard',
      }
      const issued = { editUrl: '' }

      await test.step('APP-FORMS-569: domains on an open form or page, or over a table any account may read, are refused', async () => {
        await expect(startServerWithSchema(domainGateApp({ formRequire: 'all' }))).rejects.toThrow(
          /equipment-request[\s\S]*emailDomains/
        )
        await expect(startServerWithSchema(domainGateApp({ pageRequire: 'all' }))).rejects.toThrow(
          /team[\s\S]*emailDomains/
        )
        await expect(
          startServerWithSchema(domainGateApp({ notesRead: 'authenticated' }))
        ).rejects.toThrow(/team[\s\S]*team_notes/)
      })

      await test.step('APP-FORMS-567: a signed-out visitor is sent to sign in', async () => {
        await startServerWithSchema(domainGateApp())
        const signedOut = await request.get('/forms/equipment-request', { maxRedirects: 0 })
        expect(signedOut.status()).toBe(302)
        expect(signedOut.headers()['location']).toBe(
          '/sign-in?redirect=%2Fforms%2Fequipment-request'
        )
      })

      await test.step('APP-FORMS-568: an unconfirmed address of the domain is answered 404', async () => {
        await confirmedAccount(
          fixtures,
          {
            email: 'mallory@atelier-marceau.example',
            password: 'MalloryDomain2026!',
            name: 'Mallory',
          },
          false
        )
        expect((await page.request.get('/forms/equipment-request')).status()).toBe(404)
        await signOut()
      })

      await test.step('APP-FORMS-567 + APP-FORMS-570 + APP-FORMS-571: a confirmed account of the domain answers the form and reads the page', async () => {
        await confirmedAccount(fixtures, insider, true)
        for (const address of ['/forms/equipment-request', '/equipment', '/team']) {
          expect((await page.request.get(address)).status(), address).toBe(200)
        }
        const filed = await page.request.post('/api/forms/equipment-request/submissions', {
          data: { item: 'A second monitor for the colour work' },
        })
        expect(filed.status()).toBe(201)
        const answered = await page.request.post('/api/forms/onboarding-checklist/submissions', {
          data: { item: 'Badge collected', needed_by: 'Monday' },
        })
        expect(answered.status()).toBe(201)
        issued.editUrl = ((await answered.json()) as { editUrl: string }).editUrl
        await page.goto('/')
        await expect(page.locator('form[data-form-name="equipment-request"]')).toHaveCount(1)
        await signOut()
      })

      await test.step('APP-FORMS-567 + APP-FORMS-570 + APP-FORMS-571: an account of another domain is answered 404 on every road', async () => {
        await confirmedAccount(fixtures, outsider, true)
        const unknown = await page.request.get('/forms/no-such-request')
        for (const address of [
          '/forms/equipment-request',
          '/equipment',
          '/team',
          '/forms/onboarding-checklist?embed=true',
          '/api/forms/onboarding-checklist/steps/when',
          issued.editUrl,
        ]) {
          const refused = await page.request.get(address)
          expect(refused.status(), address).toBe(404)
          expect(await refused.text(), address).not.toContain('Badge collected')
        }
        expect((await page.request.get('/forms/equipment-request')).headers()['content-type']).toBe(
          unknown.headers()['content-type']
        )
        const posted = await page.request.post('/api/forms/equipment-request/submissions', {
          data: { item: 'A laptop for the weekend' },
        })
        expect(posted.status()).toBe(404)
        await page.goto('/')
        await expect(page.getByRole('heading', { name: 'Atelier Marceau intranet' })).toBeVisible()
        await expect(page.locator('form[data-form-name="equipment-request"]')).toHaveCount(0)
        expect(
          (await executeQuery(`SELECT COUNT(*)::int AS count FROM equipment_requests`)).count
        ).toBe(2)
      })

      await test.step("APP-FORMS-578: a post to the form's own path from outside the domains answers as a path nothing declares", async () => {
        const request = { item: 'A laptop for the weekend' }
        const toForm = await page.request.post('/equipment', { form: request })
        const toNothing = await page.request.post('/storeroom', { form: request })
        expect(toForm.status()).toBe(toNothing.status())
        expect(toForm.headers()['content-type']).toBe(toNothing.headers()['content-type'])
        expect((await toForm.text()).split('/equipment').join('<path>')).toBe(
          (await toNothing.text()).split('/storeroom').join('<path>')
        )
        expect(
          (await executeQuery(`SELECT COUNT(*)::int AS count FROM equipment_requests`)).count
        ).toBe(2)
      })
    }
  )

  test(
    'APP-FORMS-567: with access.emailDomains, a confirmed account of a listed domain answers the form in any letter case, another domain or a subdomain gets the unknown form 404 on every address, and a signed-out visitor is sent to sign in',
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
      // GIVEN: The studio's equipment request, limited to its two domains
      await startServerWithSchema(domainGateApp())

      // WHEN: A signed-out visitor opens it
      const signedOut = await request.get('/forms/equipment-request', { maxRedirects: 0 })

      // THEN: She is sent to sign in, the form as the way back
      expect(signedOut.status()).toBe(302)
      expect(signedOut.headers()['location']).toBe('/sign-in?redirect=%2Fforms%2Fequipment-request')

      // WHEN: Inès, whose confirmed address is in the studio's domain written in capitals, answers it
      await confirmedAccount(
        { createAuthenticatedUser, signIn, signOut, executeQuery },
        {
          email: 'Ines.Marceau@Atelier-Marceau.EXAMPLE',
          password: 'InesDomain2026!',
          name: 'Inès Marceau',
        },
        true
      )
      for (const address of ['/forms/equipment-request', '/equipment']) {
        expect((await page.request.get(address)).status(), address).toBe(200)
      }
      const filed = await page.request.post('/api/forms/equipment-request/submissions', {
        data: { item: 'A second monitor for the colour work' },
      })

      // THEN: Her request is filed
      expect(filed.status()).toBe(201)
      expect(
        (await executeQuery(`SELECT COUNT(*)::int AS count FROM equipment_requests`)).count
      ).toBe(1)

      for (const outsider of [
        { email: 'paul.renard@other-studio.example', label: 'another domain' },
        { email: 'lea.roux@paris.atelier-marceau.example', label: 'a subdomain' },
      ]) {
        // WHEN: A confirmed account of another domain, or of a subdomain, tries every address
        await signOut()
        await confirmedAccount(
          { createAuthenticatedUser, signIn, signOut, executeQuery },
          { email: outsider.email, password: 'OutsiderDomain2026!', name: 'Outsider' },
          true
        )
        const unknown = await page.request.get('/forms/no-such-request')
        for (const address of ['/forms/equipment-request', '/equipment']) {
          const refused = await page.request.get(address)

          // THEN: Each answers as a form that does not exist, with nothing of the form
          expect(refused.status(), `${outsider.label} ${address}`).toBe(404)
          expect(refused.headers()['content-type']).toBe(unknown.headers()['content-type'])
          expect(await refused.text(), outsider.label).not.toContain('Equipment request')
        }
        const posted = await page.request.post('/api/forms/equipment-request/submissions', {
          data: { item: 'A laptop for the weekend' },
        })
        expect(posted.status(), outsider.label).toBe(404)
      }

      // THEN: Only Inès's request was filed
      expect(
        (await executeQuery(`SELECT COUNT(*)::int AS count FROM equipment_requests`)).count
      ).toBe(1)
    }
  )

  test(
    'APP-FORMS-568: an account whose address is in the domain but not confirmed is answered 404 on every address, and let in once its address is confirmed',
    { tag: ['@spec', '@domain:forms'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedUser,
      signIn,
      signOut,
      executeQuery,
    }) => {
      // GIVEN: The equipment request, and an account that typed a studio address it has not confirmed
      await startServerWithSchema(domainGateApp())
      const unconfirmed = {
        email: 'mallory@atelier-marceau.example',
        password: 'MalloryDomain2026!',
        name: 'Mallory',
      }
      await confirmedAccount(
        { createAuthenticatedUser, signIn, signOut, executeQuery },
        unconfirmed,
        false
      )

      // WHEN: It opens the form and posts to it
      const opened = await page.request.get('/forms/equipment-request')
      const posted = await page.request.post('/api/forms/equipment-request/submissions', {
        data: { item: 'Studio keys' },
      })

      // THEN: Both are answered as for a form that does not exist, and nothing is filed
      expect(opened.status()).toBe(404)
      expect(await opened.text()).not.toContain('Equipment request')
      expect(posted.status()).toBe(404)
      expect(
        (await executeQuery(`SELECT COUNT(*)::int AS count FROM equipment_requests`)).count
      ).toBe(0)

      // WHEN: The address is confirmed and the account signs in again
      await executeQuery(
        `UPDATE auth.user SET email_verified = true WHERE email = '${unconfirmed.email}'`
      )
      await signOut()
      await signIn({ email: unconfirmed.email, password: unconfirmed.password })

      // THEN: The form is drawn for it
      expect((await page.request.get('/forms/equipment-request')).status()).toBe(200)
    }
  )

  test(
    'APP-FORMS-569: emailDomains on a form or a page everyone may open, or on a page drawing a table any signed-in account may read, is refused when the config is read, while the same gates behind a sign-in over a table read by a role validate',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: The equipment request opened to everyone, still limited to the studio's domains
      // WHEN: The config is read
      // THEN: It is refused, naming the form and the key
      await expect(startServerWithSchema(domainGateApp({ formRequire: 'all' }))).rejects.toThrow(
        /equipment-request[\s\S]*emailDomains/
      )

      // GIVEN: The team page opened to everyone, still limited to the studio's domains
      // THEN: It is refused, naming the page and the key
      await expect(startServerWithSchema(domainGateApp({ pageRequire: 'all' }))).rejects.toThrow(
        /team[\s\S]*emailDomains/
      )

      // GIVEN: The team page, limited to the domains, drawing notes any signed-in account may read
      // THEN: It is refused, naming the page and the table
      await expect(
        startServerWithSchema(domainGateApp({ notesRead: 'authenticated' }))
      ).rejects.toThrow(/team[\s\S]*team_notes|team_notes[\s\S]*team/)

      // GIVEN (control): Both gates behind a sign-in, the notes read by members
      await startServerWithSchema(domainGateApp())

      // THEN: It boots, and each gate sends a signed-out visitor to sign in
      expect((await request.get('/forms/equipment-request', { maxRedirects: 0 })).status()).toBe(
        302
      )
      expect((await request.get('/team', { maxRedirects: 0 })).status()).toBe(302)
    }
  )

  test(
    'APP-FORMS-570: a page limited to domains is drawn for an account of the domain and answers 404 to another; the limited form placed on an open page draws nothing for an account outside, whose post is answered 404',
    { tag: ['@spec', '@domain:forms'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedUser,
      signIn,
      signOut,
      executeQuery,
    }) => {
      // GIVEN: The team page and the home page placing the equipment request, and Inès of the studio
      await startServerWithSchema(domainGateApp())
      await confirmedAccount(
        { createAuthenticatedUser, signIn, signOut, executeQuery },
        {
          email: 'ines.marceau@atelier-marceau.example',
          password: 'InesDomain2026!',
          name: 'Inès Marceau',
        },
        true
      )

      // WHEN: She opens the team page and the home page
      await page.goto('/team')

      // THEN: The team page is hers, and the request form is drawn on the home page
      await expect(page.getByRole('heading', { name: 'Team notes' })).toBeVisible()
      await page.goto('/')
      await expect(page.locator('form[data-form-name="equipment-request"]')).toHaveCount(1)

      // WHEN: Paul, of another studio, opens the same two pages
      await signOut()
      await confirmedAccount(
        { createAuthenticatedUser, signIn, signOut, executeQuery },
        {
          email: 'paul.renard@other-studio.example',
          password: 'PaulDomain2026!',
          name: 'Paul Renard',
        },
        true
      )
      const team = await page.goto('/team')

      // THEN: The team page answers 404 with none of its notes
      expect(team?.status()).toBe(404)
      await expect(page.getByRole('heading', { name: 'Team notes' })).toHaveCount(0)

      // THEN: The home page draws, without the request form or its title
      await page.goto('/')
      await expect(page.getByRole('heading', { name: 'Atelier Marceau intranet' })).toBeVisible()
      await expect(page.locator('form[data-form-name="equipment-request"]')).toHaveCount(0)
      await expect(page.getByText('Equipment request')).toHaveCount(0)

      // WHEN: He posts to the form anyway
      const posted = await page.request.post('/api/forms/equipment-request/submissions', {
        data: { item: 'A drawing tablet' },
      })

      // THEN: It is answered 404, and nothing is filed
      expect(posted.status()).toBe(404)
      expect(
        (await executeQuery(`SELECT COUNT(*)::int AS count FROM equipment_requests`)).count
      ).toBe(0)
    }
  )

  test(
    'APP-FORMS-571: the domains hold on the other roads of the form: a step request, the form in a frame and an edit link issued to an account of the domain are answered 404 to an account outside it',
    { tag: ['@spec', '@domain:forms'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedUser,
      signIn,
      signOut,
      executeQuery,
    }) => {
      // GIVEN: The multi-step onboarding checklist limited to the studio, answered by Inès with an edit link
      await startServerWithSchema(domainGateApp())
      await confirmedAccount(
        { createAuthenticatedUser, signIn, signOut, executeQuery },
        {
          email: 'ines.marceau@atelier-marceau.example',
          password: 'InesDomain2026!',
          name: 'Inès Marceau',
        },
        true
      )
      const answered = await page.request.post('/api/forms/onboarding-checklist/submissions', {
        data: { item: 'Badge collected', needed_by: 'Monday' },
      })
      expect(answered.status()).toBe(201)
      const { editUrl } = (await answered.json()) as { editUrl: string }
      expect(editUrl).toMatch(/^\/forms\/onboarding-checklist\/edit\//)
      expect((await page.request.get(editUrl)).status()).toBe(200)

      // WHEN: Paul, of another studio, asks for a step, the framed form and Inès's edit link
      await signOut()
      await confirmedAccount(
        { createAuthenticatedUser, signIn, signOut, executeQuery },
        {
          email: 'paul.renard@other-studio.example',
          password: 'PaulDomain2026!',
          name: 'Paul Renard',
        },
        true
      )
      const step = await page.request.get('/api/forms/onboarding-checklist/steps/when')
      const advanced = await page.request.post(
        '/api/forms/onboarding-checklist/steps/what/advance',
        { data: { item: 'A drawing tablet' } }
      )
      const framed = await page.request.get('/forms/onboarding-checklist?embed=true')
      const edit = await page.request.get(editUrl)

      // THEN: Each is answered 404, with nothing of the form or of her answer
      for (const [label, answer] of [
        ['step', step],
        ['advance', advanced],
        ['frame', framed],
        ['edit link', edit],
      ] as const) {
        expect(answer.status(), label).toBe(404)
        expect(await answer.text(), label).not.toContain('Badge collected')
      }
    }
  )

  test(
    "APP-FORMS-578: an account outside the domains posting to the form's own path is answered as a post to a path nothing declares",
    { tag: ['@spec', '@domain:forms'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedUser,
      signIn,
      signOut,
      executeQuery,
    }) => {
      // GIVEN: The studio's equipment request at /equipment, and Paul, confirmed at another studio
      await startServerWithSchema(domainGateApp())
      await confirmedAccount(
        { createAuthenticatedUser, signIn, signOut, executeQuery },
        {
          email: 'paul.renard@other-studio.example',
          password: 'PaulDomain2026!',
          name: 'Paul Renard',
        },
        true
      )

      // WHEN: He posts a request to the form's path, and to a path nothing declares
      const request = { item: 'A laptop for the weekend' }
      const toForm = await page.request.post('/equipment', { form: request })
      const toNothing = await page.request.post('/storeroom', { form: request })

      // THEN: The form's path answers exactly as the undeclared one
      expect(toForm.status()).toBe(toNothing.status())
      for (const header of ['content-type', 'cache-control', 'x-eco-index']) {
        expect(toForm.headers()[header], header).toBe(toNothing.headers()[header])
      }
      expect((await toForm.text()).split('/equipment').join('<path>')).toBe(
        (await toNothing.text()).split('/storeroom').join('<path>')
      )

      // THEN: Nothing was filed
      expect(
        (await executeQuery(`SELECT COUNT(*)::int AS count FROM equipment_requests`)).count
      ).toBe(0)
    }
  )
})

/**
 * The studio's intranet for the email-domain gate (APP-FORMS-567 to
 * APP-FORMS-571): an equipment request and a multi-step onboarding checklist
 * limited to the studio's two domains, a team page limited the same way, and a
 * home page open to every signed-in account that places the request form.
 */
const domainGateApp = (
  options: {
    readonly formRequire?: 'all' | 'authenticated'
    readonly pageRequire?: 'all' | 'authenticated'
    readonly notesRead?: 'authenticated' | readonly ['member', 'admin']
  } = {}
) => ({
  name: 'atelier-marceau-intranet',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'equipment_requests',
      fields: [
        { id: 1, name: 'item', type: 'single-line-text' as const },
        { id: 2, name: 'needed_by', type: 'single-line-text' as const },
      ],
      permissions: {
        read: ['admin'],
        create: 'authenticated',
        update: ['admin'],
        delete: ['admin'],
      } as const,
    },
    {
      id: 2,
      name: 'team_notes',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
      permissions: {
        read: options.notesRead ?? (['member', 'admin'] as const),
        create: ['admin'],
        update: ['admin'],
        delete: ['admin'],
      },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'equipment-request',
      title: 'Equipment request',
      path: '/equipment',
      submitTo: { table: 'equipment_requests' },
      access: {
        require: options.formRequire ?? ('authenticated' as const),
        emailDomains: ['atelier-marceau.example', 'marceau-studio.example'],
        redirectTo: '/sign-in',
      },
      fields: [{ kind: 'table-field' as const, column: 'item', required: true }],
    },
    {
      id: 2,
      name: 'onboarding-checklist',
      title: 'Onboarding checklist',
      layout: 'multi-step' as const,
      submitTo: { table: 'equipment_requests' },
      access: {
        require: 'authenticated' as const,
        emailDomains: ['atelier-marceau.example'],
      },
      editAfterSubmit: { window: '48h' },
      steps: [
        { id: 'what', title: 'What you need', fields: ['item'] },
        { id: 'when', title: 'When you need it', fields: ['needed_by'] },
      ],
      fields: [
        { kind: 'table-field' as const, column: 'item', required: true },
        { kind: 'table-field' as const, column: 'needed_by' },
      ],
    },
  ],
  pages: [
    {
      name: 'sign-in',
      path: '/sign-in',
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'Sign in' }],
    },
    {
      name: 'home',
      path: '/',
      access: { require: 'authenticated' as const, redirectTo: '/sign-in' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Atelier Marceau intranet' },
        { type: 'form' as const, formRef: 'equipment-request' },
      ],
    },
    {
      name: 'team',
      path: '/team',
      access: {
        require: options.pageRequire ?? ('authenticated' as const),
        emailDomains: ['atelier-marceau.example'],
        redirectTo: '/sign-in',
      },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Team notes' },
        {
          type: 'list' as const,
          props: { 'aria-label': 'Notes' },
          dataSource: { table: 'team_notes' },
          children: [{ type: 'text' as const, content: '$record.title' }],
        },
      ],
    },
  ],
})

/**
 * Open an account, set whether its address is confirmed, and sign it in again
 * so the session reads the address as it now stands.
 */
async function confirmedAccount(
  fixtures: {
    readonly createAuthenticatedUser: (data: {
      email: string
      password: string
      name: string
    }) => Promise<unknown>
    readonly signIn: (data: { email: string; password: string }) => Promise<unknown>
    readonly signOut: () => Promise<unknown>
    readonly executeQuery: (sql: string) => Promise<unknown>
  },
  account: { readonly email: string; readonly password: string; readonly name: string },
  confirmed: boolean
): Promise<void> {
  await fixtures.createAuthenticatedUser({ ...account })
  await fixtures.executeQuery(
    `UPDATE auth.user SET email_verified = ${String(confirmed)} WHERE lower(email) = '${account.email.toLowerCase()}'`
  )
  await fixtures.signOut()
  await fixtures.signIn({ email: account.email, password: account.password })
}

// ============================================================================
// Every form of an instance behind a sign-in (APP-FORMS-593 to -595,
// DEC-1444). The operator of a cooperative's instance sets one variable, and
// the instance refuses to serve any form everyone could answer, naming each.
// ============================================================================

const coopAuth = {
  strategies: [{ type: 'emailAndPassword' as const }] as const,
}

const coopTable = {
  id: 1,
  name: 'requests',
  fields: [
    { id: 1, name: 'member_name', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'request', type: 'long-text' as const },
  ],
  permissions: { read: ['admin'], create: 'all', update: ['admin'], delete: ['admin'] } as const,
}

/** The cooperative's forms: a supply request for members, and two forms open to everyone unless `gated`. */
const coopApp = (gated: boolean) =>
  ({
    name: 'coop-garden',
    auth: coopAuth,
    tables: [coopTable],
    forms: [
      {
        id: 1,
        name: 'supply-request',
        title: 'Request supplies',
        submitTo: { table: 'requests' },
        access: { require: 'authenticated' },
        fields: [{ kind: 'table-field', column: 'member_name', required: true }],
      },
      {
        id: 2,
        name: 'volunteer-signup',
        title: 'Volunteer for a harvest',
        submitTo: { table: 'requests' },
        ...(gated ? { access: { require: 'authenticated' as const } } : {}),
        fields: [{ kind: 'table-field', column: 'member_name', required: true }],
      },
      {
        id: 3,
        name: 'seed-swap',
        title: 'Swap seeds',
        submitTo: { table: 'requests' },
        access: { require: gated ? (['member'] as const) : ('all' as const) },
        fields: [{ kind: 'table-field', column: 'member_name', required: true }],
      },
    ],
  }) as const

const AUDIENCE_LOCK = { SOVRIUM_FORMS_AUDIENCE: 'signed-in' }

/** `sovrium validate` on a config written to a temporary file, in a chosen environment. */
const validateCoop = async (
  app: unknown,
  env: Record<string, string> = {}
): Promise<{ stdout: string; stderr: string; exitCode: number | null }> => {
  const configPath = await createTempConfigFile(JSON.stringify(app), 'json')
  try {
    return await captureCliCommand('validate', [configPath], { env })
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

/** APP-FORMS-593: the lock refuses the open forms by name, and lets a gated config start. */
const expectOpenFormsRefusedUnderTheLock = async (
  bootLocked: (gated: boolean) => Promise<unknown>,
  request: APIRequestContext
): Promise<void> => {
  const refusal = bootLocked(false)
  await expect(refusal).rejects.toThrow(/SOVRIUM_FORMS_AUDIENCE/)
  await expect(refusal).rejects.toThrow(
    /volunteer-signup[\s\S]*seed-swap|seed-swap[\s\S]*volunteer-signup/
  )
  await expect(refusal).rejects.not.toThrow(/supply-request/)

  await bootLocked(true)
  const signedOut = await request.get('/forms/volunteer-signup', { maxRedirects: 0 })
  expect([302, 303, 401, 404]).toContain(signedOut.status())
  expect(await signedOut.text()).not.toContain('Volunteer for a harvest')
}

test.describe('US-FORMS-ACCESS-CONTROL: every form of an instance behind a sign-in', () => {
  test(
    'APP-FORMS-593: with SOVRIUM_FORMS_AUDIENCE=signed-in, a config holding open forms is refused at start naming each and the variable, while a config of gated forms starts and serves them',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: The operator locks the instance to signed-in respondents
      // WHEN: A config with two forms open to everyone boots
      // THEN: It is refused, naming both open forms and the variable, not the gated one;
      // and once both ask for a sign-in, it starts and a signed-out visitor is kept out
      await expectOpenFormsRefusedUnderTheLock(
        (gated) => startServerWithSchema(coopApp(gated), { env: AUDIENCE_LOCK, mode: 'spawn' }),
        request
      )

      // WHEN: A member signs in and opens the volunteer form
      await createAuthenticatedUser({
        email: 'lucie.garnier@coop-garden.example',
        password: 'LucieHarvest2026!',
        name: 'Lucie Garnier',
      })
      await page.goto('/forms/volunteer-signup')

      // THEN: She sees it and can answer it
      await expect(page.getByRole('heading', { name: 'Volunteer for a harvest' })).toBeVisible()
    }
  )

  test(
    'APP-FORMS-594: sovrium validate refuses the open forms when the variable is in its environment and accepts them when it is not, and an embeddable form is refused naming both reasons',
    { tag: ['@spec', '@domain:forms'] },
    async () => {
      // GIVEN: The cooperative's config with two open forms
      // WHEN: It is validated without the variable
      const unlocked = await validateCoop(coopApp(false))

      // THEN: It is valid
      expect(unlocked.exitCode).toBe(0)

      // WHEN: It is validated with the variable set
      const locked = await validateCoop(coopApp(false), AUDIENCE_LOCK)

      // THEN: It is refused, naming both open forms and the variable
      expect(locked.exitCode).not.toBe(0)
      const lockedOutput = `${locked.stdout}${locked.stderr}`
      expect(lockedOutput).toContain('SOVRIUM_FORMS_AUDIENCE')
      expect(lockedOutput).toContain('volunteer-signup')
      expect(lockedOutput).toContain('seed-swap')
      expect(lockedOutput).not.toContain('supply-request')

      // WHEN: An embeddable open form is validated under the variable
      const embeddable = await validateCoop(
        {
          ...coopApp(true),
          forms: [
            ...coopApp(true).forms,
            {
              id: 4,
              name: 'garden-newsletter',
              title: 'Garden newsletter',
              submitTo: { table: 'requests' },
              embed: { enabled: true },
              fields: [{ kind: 'table-field', column: 'member_name', required: true }],
            },
          ],
        },
        AUDIENCE_LOCK
      )

      // THEN: It is refused, the message naming the variable and the embedding
      expect(embeddable.exitCode).not.toBe(0)
      const embeddableOutput = `${embeddable.stdout}${embeddable.stderr}`
      expect(embeddableOutput).toContain('garden-newsletter')
      expect(embeddableOutput).toContain('SOVRIUM_FORMS_AUDIENCE')
      expect(embeddableOutput).toContain('embed')
    }
  )

  test(
    'APP-FORMS-595: a value of SOVRIUM_FORMS_AUDIENCE other than everyone or signed-in stops the start, naming the variable and its two values',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: An operator who typed a value the variable does not take
      // WHEN: The cooperative's gated config boots with it
      const refusal = startServerWithSchema(coopApp(true), {
        env: { SOVRIUM_FORMS_AUDIENCE: 'members-only' },
        mode: 'spawn',
      })

      // THEN: The start stops, naming the variable and its two values
      await expect(refusal).rejects.toThrow(/SOVRIUM_FORMS_AUDIENCE/)
      await expect(refusal).rejects.toThrow(/everyone[\s\S]*signed-in/)
    }
  )

  // REGRESSION-SPLIT: suite-perf 22s — the access-control regression already runs 22 s alone over more than fifteen boots; the lock needs spawned servers that read the operator's variable, so it boots here instead of growing that regression
  test(
    'APP-FORMS-ACCESS-CONTROL-AUDIENCE-REGRESSION: an operator locks an instance to signed-in respondents and is told which forms to change',
    { tag: ['@regression', '@domain:forms'] },
    async ({ request, startServerWithSchema }) => {
      await test.step('APP-FORMS-593: the open forms are refused by name, the gated config starts', async () => {
        await expectOpenFormsRefusedUnderTheLock(
          (gated) => startServerWithSchema(coopApp(gated), { env: AUDIENCE_LOCK, mode: 'spawn' }),
          request
        )
      })

      await test.step('APP-FORMS-594: sovrium validate refuses the open forms only with the variable in its environment', async () => {
        expect((await validateCoop(coopApp(false))).exitCode).toBe(0)
        const locked = await validateCoop(coopApp(false), AUDIENCE_LOCK)
        expect(locked.exitCode).not.toBe(0)
        expect(`${locked.stdout}${locked.stderr}`).toContain('volunteer-signup')
      })

      await test.step('APP-FORMS-595: a value the variable does not take stops the start, naming its two values', async () => {
        const refusal = startServerWithSchema(coopApp(true), {
          env: { SOVRIUM_FORMS_AUDIENCE: 'members-only' },
          mode: 'spawn',
        })
        await expect(refusal).rejects.toThrow(/everyone[\s\S]*signed-in/)
      })
    }
  )
})

// ============================================================================
// A form restricted to a group (APP-FORMS-615, -616)
//
// `group:<name>` in a form's `access.require` admits the group's members, as it
// does on a page and on a table. The form's own roads read the caller's memberships as
// well as her role.
// ============================================================================

const REVIEWERS_ADMIN = { email: 'ines@larch-street.example', password: 'Larch-Admin-2026!' }
const REVIEWER = {
  email: 'noah@larch-street.example',
  password: 'Larch-Reviewer-2026!',
  name: 'Noah Petit',
}
const OUTSIDER = {
  email: 'lea@larch-street.example',
  password: 'Larch-Member-2026!',
  name: 'Léa Roux',
}

/** A shop's tasting reviews, open to its `tasters` group only, and a booking of a tasting slot. */
const tastingApp = {
  name: 'larch-street-tastings',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    groups: [{ name: 'tasters' }],
  },
  tables: [
    {
      id: 1,
      name: 'tasting_notes',
      fields: [
        { id: 1, name: 'loaf', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'verdict', type: 'long-text' as const },
      ],
    },
    {
      id: 2,
      name: 'tasting_slots',
      fields: [
        { id: 1, name: 'visitor_name', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'email', type: 'email' as const, required: true },
        { id: 3, name: 'starts_at', type: 'datetime' as const },
        { id: 4, name: 'ends_at', type: 'datetime' as const },
        { id: 5, name: 'seat', type: 'integer' as const },
        {
          id: 6,
          name: 'status',
          type: 'single-select' as const,
          options: ['confirmed', 'cancelled'],
        },
      ],
      unique: [{ fields: ['starts_at', 'seat'] }],
    },
  ],
  forms: [
    {
      id: 1,
      name: 'tasting-note',
      title: 'Taste a loaf',
      submitTo: { table: 'tasting_notes' },
      access: { require: ['group:tasters'] },
      fields: [
        { kind: 'table-field' as const, column: 'loaf', required: true },
        { kind: 'table-field' as const, column: 'verdict' },
      ],
    },
    ...(['tasting-slot', 'open-tasting-slot'] as const).map((name, index) => ({
      id: 2 + index,
      name,
      title: 'Book a tasting',
      submitTo: { table: 'tasting_slots' },
      ...(name === 'tasting-slot' ? { access: { require: ['group:tasters'] } } : {}),
      fields: [
        { kind: 'table-field' as const, column: 'visitor_name', required: true },
        { kind: 'table-field' as const, column: 'email', required: true },
        {
          kind: 'appointment' as const,
          name: 'slot',
          label: 'Tasting',
          bind: { start: 'starts_at', end: 'ends_at', seat: 'seat', status: 'status' },
          email: 'email',
          timezone: 'Europe/Paris',
          duration: '30m',
          weeklyHours: Object.fromEntries(
            ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'].map((day) => [
              day,
              [{ from: '09:00', to: '17:00' }],
            ])
          ),
        },
      ],
    })),
  ],
}

/** The id of a declared group, read from the native team list. */
const teamIdOf = async (request: APIRequestContext, name: string): Promise<string> => {
  const teams = (await (await request.get('/api/auth/organization/list-teams')).json()) as {
    readonly teams: readonly { readonly id: string; readonly name: string }[]
  }
  return teams.teams.find((team) => team.name === name)?.id ?? ''
}

/** Boot the shop, make Noah a taster and Léa a plain member, and sign Noah in. */
const bootTastings = async ({
  startServerWithSchema,
  request,
  createAuthenticatedAdmin,
  createAuthenticatedUser,
  signIn,
}: {
  readonly startServerWithSchema: (app: typeof tastingApp) => Promise<unknown>
  readonly request: APIRequestContext
  readonly createAuthenticatedAdmin: (data: typeof REVIEWERS_ADMIN) => Promise<unknown>
  readonly createAuthenticatedUser: (
    data: typeof REVIEWER
  ) => Promise<{ readonly user: { readonly id: string } }>
  readonly signIn: (data: { readonly email: string; readonly password: string }) => Promise<unknown>
}): Promise<void> => {
  await startServerWithSchema(tastingApp)
  await createAuthenticatedAdmin(REVIEWERS_ADMIN)
  const { user: noah } = await createAuthenticatedUser(REVIEWER)
  await createAuthenticatedUser(OUTSIDER)
  await signIn(REVIEWERS_ADMIN)
  const added = await request.post('/api/auth/organization/add-team-member', {
    data: { teamId: await teamIdOf(request, 'tasters'), userId: noah.id },
  })
  expect(added.status()).toBe(200)
  await signIn(REVIEWER)
}

/** A week from now, as the slots route reads a window. */
const nextWeekWindow = (): string => {
  const day = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
  return `question=slot&from=${day}&to=${day}`
}

test.describe('US-FORMS-ACCESS-CONTROL: a form restricted to a group', () => {
  test(
    "APP-FORMS-615: a form whose access names `group:tasters` opens for a member of the group and takes her answer, while a signed-in account outside the group gets 404 on the form's page and on its submission",
    { tag: ['@spec', '@domain:forms'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
    }) => {
      // GIVEN: Noah, a member of the tasters group, signed in
      await bootTastings({
        startServerWithSchema,
        request,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        signIn,
      })

      // WHEN: he opens the tasting form, then sends his note
      const opened = await request.get('/forms/tasting-note')
      const sent = await request.post('/api/forms/tasting-note/submissions', {
        data: { loaf: 'Winter rye', verdict: 'Crust a shade too dark' },
      })

      // THEN: the form is served, and his note is kept
      expect(opened.status()).toBe(200)
      expect(await opened.text()).toContain('Taste a loaf')
      expect([200, 201]).toContain(sent.status())
      const kept = await executeQuery(
        "SELECT COUNT(*) AS n FROM tasting_notes WHERE loaf = 'Winter rye'"
      )
      expect(Number(kept.n)).toBe(1)

      // WHEN: Léa, signed in but outside the group, tries the same
      await signIn(OUTSIDER)
      const hidden = await request.get('/forms/tasting-note')
      const refused = await request.post('/api/forms/tasting-note/submissions', {
        // 404 OK: anti-enumeration hides a group-only form from an account outside the group
        data: { loaf: 'Spelt', verdict: 'Fine' },
      })

      // THEN: both answer 404, and nothing of hers is kept
      expect(hidden.status()).toBe(404)
      expect(refused.status()).toBe(404)
      const none = await executeQuery(
        "SELECT COUNT(*) AS n FROM tasting_notes WHERE loaf = 'Spelt'"
      )
      expect(Number(none.n)).toBe(0)
    }
  )

  test(
    'APP-FORMS-616: the appointment question of a form whose access names `group:tasters` offers its free times to a member of the group, and answers 404 to a signed-in account outside it',
    { tag: ['@spec', '@domain:forms'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
    }) => {
      // GIVEN: Noah, a taster, signed in, and the same booking form open to anyone as a control
      await bootTastings({
        startServerWithSchema,
        request,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        signIn,
      })
      const window = nextWeekWindow()
      expect((await request.get(`/api/forms/open-tasting-slot/slots?${window}`)).status()).toBe(200)

      // WHEN: he reads the free times of the group's booking form
      const offered = await request.get(`/api/forms/tasting-slot/slots?${window}`)

      // THEN: they are served to him
      expect(offered.status()).toBe(200)

      // WHEN: Léa, outside the group, reads them
      await signIn(OUTSIDER)
      // 404 OK: anti-enumeration hides a group-only form from an account outside the group
      const hidden = await request.get(`/api/forms/tasting-slot/slots?${window}`)

      // THEN: the route answers as for a form that does not exist
      expect(hidden.status()).toBe(404)
    }
  )
})
