/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures'
import { instantOf } from '@/specs/fixtures/settled-values'
import type { AppEncoded } from '@/domain/models/app'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext, Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

// ── The design system's Select, driven as a reader drives it ──
//
// A choice field is the Select: a combobox trigger (`data-name` = the field)
// opening a listbox whose options carry their stored value in `data-value`,
// and a hidden input carrying the field's `name`, its value and its
// `required` — the value the form submits and the browser validates.

/** A choice field's Select trigger, found by the name of the field it answers. */
const choiceTrigger = (scope: Page | Locator, name: string): Locator =>
  scope.locator(`[role="combobox"][data-name="${name}"]`)

/** The value a choice field submits: the hidden input carrying the field's name. */
const choiceValue = (scope: Page | Locator, name: string): Locator =>
  scope.locator(`input[name="${name}"]`)

/**
 * E2E Tests for Form Prefill
 *
 * User Story: US-FORMS-PREFILL
 *
 * Covers per-form prefill defaults: optional block, $-rooted reference regex
 * (only $query and $user roots permitted), literal-value passthrough,
 * $query.<name> URL-param resolution, and the auth-gated $user.<prop>
 * resolution that returns empty on unauthenticated forms rather than leaking
 * session state.
 */

const feedbackTable = {
  id: 1,
  name: 'feedback',
  fields: [
    { id: 1, name: 'email', type: 'email' as const, required: true },
    { id: 2, name: 'campaign', type: 'single-line-text' as const },
    { id: 3, name: 'priority', type: 'single-line-text' as const },
    { id: 4, name: 'message', type: 'long-text' as const, required: true },
  ],
}

const authConfig = {
  strategies: [{ type: 'emailAndPassword' as const }] as const,
}

const callLogApp = {
  name: 'call-log',
  auth: authConfig,
  tables: [
    {
      id: 1,
      name: 'calls',
      fields: [
        { id: 1, name: 'summary', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'logged_by', type: 'user' as const },
      ],
      permissions: { read: ['admin'] },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'log-call',
      title: 'Log a call',
      access: { require: 'authenticated' as const },
      submitTo: { table: 'calls' },
      prefill: { logged_by: '$user.id' },
      fields: [
        { kind: 'table-field' as const, column: 'summary', label: 'Summary', required: true },
        { kind: 'table-field' as const, column: 'logged_by', hidden: true },
      ],
    },
  ],
}

// ── A hidden field with a default, filled by what the server renders ──
//
// A field declared `hidden: true` with a `defaultValue` files the value its prefill
// resolves to, and the default only when nothing fills it. A newsletter sign-up
// therefore files each lead under the campaign or the page it came from.

/** A newsletter's leads: who signed up, and where they came from. */
const leadsTable = {
  id: 1,
  name: 'leads',
  fields: [
    { id: 1, name: 'email', type: 'email' as const, required: true },
    { id: 2, name: 'lead_source', type: 'single-line-text' as const },
  ],
}

/** The sign-up form: a visible email and a hidden source that defaults to `direct`. */
const signupForm = {
  id: 1,
  name: 'signup',
  title: 'Get the newsletter',
  submitTo: { table: 'leads' },
  fields: [
    { kind: 'table-field' as const, column: 'email', required: true },
    { kind: 'table-field' as const, column: 'lead_source', hidden: true, defaultValue: 'direct' },
  ],
}

/**
 * The sign-up embedded on two landing pages: the spring campaign's, open to
 * everyone, and the partners' page, open only to signed-in partners. Each page
 * files its leads under its own source.
 */
const campaignLandingApp = {
  name: 'newsletter-landings',
  auth: authConfig,
  tables: [leadsTable],
  forms: [signupForm],
  pages: [
    {
      name: 'spring-campaign',
      path: '/spring',
      components: [
        {
          type: 'form' as const,
          formRef: 'signup',
          inlinePrefill: { prefill: { lead_source: 'campaign-x' } },
        },
      ],
    },
    {
      name: 'partners',
      path: '/partners',
      access: { require: 'authenticated' as const, redirectTo: '/login' },
      components: [
        {
          type: 'form' as const,
          formRef: 'signup',
          inlinePrefill: { prefill: { lead_source: 'partner-referral' } },
        },
      ],
    },
  ],
}

/** Post one sign-up straight to the form's endpoint, as a hand-made request would. */
const postSignup = (request: APIRequestContext, email: string, leadSource: string | undefined) =>
  request.post('/api/forms/signup/submissions', {
    data: leadSource === undefined ? { email } : { email, lead_source: leadSource },
  })

/**
 * A client portal's request form. Each request is filed under a project through a
 * hidden link that defaults to the shared "Inbox" (id 1). The form is embedded on the
 * portal page, open only to signed-in clients, whose `inlinePrefill` fills the link
 * from `?p=`. Clients read only the projects marked `shared` — the table's row-level
 * rule — so an internal project is neither offered nor accepted, whatever the query
 * string says.
 */
const clientPortalApp = {
  name: 'client-portal',
  auth: authConfig,
  tables: [
    {
      id: 1,
      name: 'projects',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'visibility', type: 'single-line-text' as const },
      ],
      permissions: { read: 'all' as const },
      rowLevelPermissions: {
        read: { when: { field: 'visibility', operator: 'eq' as const, value: 'shared' } },
      },
    },
    {
      id: 2,
      name: 'requests',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'project',
          type: 'relationship' as const,
          relatedTable: 'projects',
          displayField: 'name',
        },
      ],
    },
  ],
  forms: [
    {
      id: 1,
      name: 'file-request',
      title: 'File a request',
      submitTo: { table: 'requests' },
      fields: [
        { kind: 'table-field' as const, column: 'title', required: true },
        { kind: 'table-field' as const, column: 'project', hidden: true, defaultValue: 1 },
      ],
    },
  ],
  pages: [
    {
      name: 'client-portal',
      path: '/portal',
      access: { require: 'authenticated' as const, redirectTo: '/login' },
      components: [
        {
          type: 'form' as const,
          formRef: 'file-request',
          inlinePrefill: { prefill: { project: '$query.p' } },
        },
      ],
    },
  ],
}

/** The Inbox and a relaunch are shared with clients; the due diligence is internal. */
const seedPortalProjects = (executeQuery: ExecuteQueryFn) =>
  executeQuery(
    "INSERT INTO projects (id, name, visibility) VALUES (1, 'Inbox', 'shared'), (2, 'Website relaunch', 'shared'), (3, 'Acquisition due diligence', 'internal')"
  )

/** Post one portal request straight to the form's endpoint, as a hand-made request would. */
const postRequest = (via: APIRequestContext, title: string, project: string) =>
  via.post('/api/forms/file-request/submissions', { data: { title, project } })

/** Every stored request, as `title` and the project id it links. */
const storedRequests = async (executeQuery: ExecuteQueryFn) =>
  (await executeQuery('SELECT title, project FROM requests ORDER BY id')).rows.map((row) => ({
    title: row.title,
    project: String(row.project),
  }))

/** The source stored for the lead signed up as `email`, or null. */
const storedSourceOf = async (executeQuery: ExecuteQueryFn, email: string): Promise<unknown> => {
  const { rows } = await executeQuery('SELECT lead_source FROM leads WHERE email = $1', [email])
  return rows[0]?.lead_source ?? null
}

test.describe('US-FORMS-PREFILL: Prefill Field Defaults from URL or User Context', () => {
  // ============================================================================
  // @spec tests — exhaustive coverage of acceptance criteria
  // ============================================================================

  test(
    'APP-FORMS-146: prefill is optional; omitted falls back to schema-level field defaults',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: A feedback form with NO `prefill` block at all
      await startServerWithSchema({
        name: 'prefill-omitted-app',
        tables: [
          {
            ...feedbackTable,
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [
          {
            id: 1,
            name: 'feedback',
            title: 'Share Feedback',
            submitTo: { table: 'feedback' },
            fields: [
              { kind: 'standalone', name: 'message', inputType: 'long-text', required: true },
            ],
          },
        ],
      })

      // WHEN: An anonymous visitor renders the form page
      const response = await request.get('/forms/feedback')

      // THEN: The form renders successfully with no prefilled values
      expect(response.status()).toBe(200)
      const body = await response.text()
      expect(body).not.toContain('value="$query')
      expect(body).not.toContain('value="$user')
    }
  )

  test(
    'APP-FORMS-147: unknown $-rooted prefill references pass through as literal strings',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: A form whose prefill references an unknown $-root (`$env.SECRET`).
      // PrefillSourceSchema intentionally falls through to a Schema.String union
      // member so unknown $-references pass through as literals (documented
      // forward-compat design — see prefill.test.ts "treats unknown $-reference
      // like a literal string"). This lets authors safely introduce new ref
      // namespaces additively without breaking older configs.
      await startServerWithSchema({
        name: 'prefill-literal-fallback-app',
        // Declared so the app boots: every `$env.NAME` in a config must name a
        // declared variable, even where (as in prefill) it is never resolved.
        env: [{ key: 'SECRET', required: false, default: 'never-shown' }],
        tables: [
          {
            ...feedbackTable,
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [
          {
            id: 1,
            name: 'feedback',
            title: 'Feedback',
            submitTo: { table: 'feedback' },
            fields: [
              { kind: 'standalone', name: 'message', inputType: 'long-text', required: true },
            ],
            prefill: { message: '$env.SECRET' },
          },
        ],
      })

      // WHEN: A visitor renders the form
      const response = await request.get('/forms/feedback')

      // THEN: The form renders successfully and the unknown $-ref is treated as
      // a literal string (the raw "$env.SECRET" appears in the prefilled value,
      // never expanded against a process.env lookup)
      expect(response.status()).toBe(200)
      const body = await response.text()
      expect(body).toContain('$env.SECRET')
    }
  )

  test(
    'APP-FORMS-148: literal string / number / boolean prefill values render verbatim',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: A form whose prefill mixes literal string, number, and boolean defaults
      await startServerWithSchema({
        name: 'prefill-literals-app',
        tables: [
          {
            ...feedbackTable,
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [
          {
            id: 1,
            name: 'feedback',
            title: 'Feedback',
            submitTo: { table: 'feedback' },
            fields: [
              { kind: 'standalone', name: 'priority', inputType: 'short-text' },
              { kind: 'standalone', name: 'rating', inputType: 'number' },
              { kind: 'standalone', name: 'subscribed', inputType: 'checkbox' },
            ],
            prefill: { priority: 'Medium', rating: 5, subscribed: true },
          },
        ],
      })

      // WHEN: A visitor renders the form
      const response = await request.get('/forms/feedback')

      // THEN: Each literal value appears verbatim in the rendered HTML
      expect(response.status()).toBe(200)
      const body = await response.text()
      expect(body).toContain('value="Medium"')
      expect(body).toContain('value="5"')
    }
  )

  test(
    'APP-FORMS-149: $query.<name> resolves from URL query at render; absent param renders empty',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: A form whose `campaign` field is prefilled from `$query.utm_campaign`
      await startServerWithSchema({
        name: 'prefill-query-app',
        tables: [
          {
            ...feedbackTable,
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [
          {
            id: 1,
            name: 'feedback',
            title: 'Feedback',
            submitTo: { table: 'feedback' },
            fields: [{ kind: 'standalone', name: 'campaign', inputType: 'short-text' }],
            prefill: { campaign: '$query.utm_campaign' },
          },
        ],
      })

      // WHEN: A visitor arrives with `?utm_campaign=spring-2026` in the URL
      const present = await request.get('/forms/feedback?utm_campaign=spring-2026')
      const presentBody = await present.text()

      // THEN: The campaign field is prefilled with the URL parameter value
      expect(presentBody).toContain('value="spring-2026"')

      // WHEN (negative case): A visitor arrives with no `utm_campaign` parameter
      const absent = await request.get('/forms/feedback')
      const absentBody = await absent.text()

      // THEN: The campaign field renders empty (NOT the literal `$query.utm_campaign`)
      expect(absentBody).not.toContain('$query.utm_campaign')
    }
  )

  test(
    'APP-FORMS-150: $user.<prop> resolves only when access requires auth AND a session is present',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: An authenticated form prefilled from `$user.email`
      await startServerWithSchema({
        name: 'prefill-user-app',
        tables: [feedbackTable],
        auth: authConfig,
        forms: [
          {
            id: 1,
            name: 'authenticated-feedback',
            title: 'Member Feedback',
            access: { require: 'authenticated' },
            submitTo: { table: 'feedback' },
            fields: [{ kind: 'standalone', name: 'email', inputType: 'email', required: true }],
            prefill: { email: '$user.email' },
          },
        ],
      })

      // WHEN: An anonymous visitor requests the form (no session cookie)
      const anonymous = await request.get('/forms/authenticated-feedback')

      // THEN: The renderer redirects to login OR returns 401 — `$user.email` does
      // not leak. Neither the literal `$user.email` nor any session value appears.
      const anonBody = await anonymous.text()
      expect(anonBody).not.toContain('$user.email')
    }
  )

  test(
    'APP-FORMS-156: $query prefill into a hidden field is carried into the submitted record',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a form whose HIDDEN `campaign` column prefills from $query.ref, so a
      // campaign-tracking value rides along on the record without a visible input.
      // A dedicated table (email + campaign only) is used rather than the shared
      // `feedbackTable`, whose required `message` column is not a form field and
      // would make the bound-table INSERT fail NOT-NULL before the record lands.
      await startServerWithSchema({
        name: 'prefill-hidden-query-app',
        tables: [
          {
            id: 1,
            name: 'feedback',
            fields: [
              { id: 1, name: 'email', type: 'email' as const, required: true },
              { id: 2, name: 'campaign', type: 'single-line-text' as const },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [
          {
            id: 1,
            name: 'feedback',
            title: 'Feedback',
            submitTo: { table: 'feedback' },
            fields: [
              { kind: 'table-field', column: 'email', required: true },
              { kind: 'table-field', column: 'campaign', hidden: true },
            ],
            prefill: { campaign: '$query.ref' },
          },
        ],
      })

      // WHEN: a visitor loads the form with ?ref=partnerX and submits (only the
      // visible email is typed — the hidden campaign must carry the query value).
      await page.goto('/forms/feedback?ref=partnerX')
      await page.getByLabel(/email/i).fill('lead@example.com')
      const [submitResponse] = await Promise.all([
        page.waitForResponse(
          (r) =>
            r.url().includes('/api/forms/feedback/submissions') && r.request().method() === 'POST'
        ),
        page.getByRole('button', { name: /submit/i }).click(),
      ])
      // The submission itself always succeeds (email is valid); the question is
      // whether the hidden field's $query value rode along on the record.
      expect(submitResponse.ok()).toBe(true)

      // THEN: the stored record carries the hidden field's resolved $query value.
      await expect
        .poll(
          async () => {
            const result = await executeQuery(
              "SELECT campaign FROM feedback WHERE email = 'lead@example.com'"
            )
            return (result.rows[0]?.campaign as string | undefined) ?? null
          },
          { timeout: 10_000 }
        )
        .toBe('partnerX')
    }
  )

  test(
    'APP-FORMS-364: a $query prefill into a hidden field with a defaultValue stores the query value, and the default when the parameter is absent or the value empty',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, request, executeQuery }) => {
      // GIVEN: the newsletter sign-up, whose hidden source defaults to `direct`
      // and is prefilled by the form from the `src` query parameter
      await startServerWithSchema({
        name: 'newsletter-query-source',
        tables: [
          {
            ...leadsTable,
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [{ ...signupForm, prefill: { lead_source: '$query.src' } }],
      })

      // WHEN: a reader arrives from the newsletter, `?src=newsletter`
      await page.goto('/forms/signup?src=newsletter')

      // THEN (control): the hidden input carries the query value
      await expect(page.locator('input[name="lead_source"][type="hidden"]')).toHaveValue(
        'newsletter'
      )

      // WHEN: she signs up
      await page.getByLabel(/email/i).fill('ada@example.com')
      const fromNewsletter = page.waitForResponse(
        (r) => r.url().includes('/api/forms/signup/submissions') && r.request().method() === 'POST'
      )
      await page.getByRole('button', { name: /submit/i }).click()

      // THEN: her lead is filed under the newsletter
      expect((await fromNewsletter).status()).toBe(201)
      expect(await storedSourceOf(executeQuery, 'ada@example.com')).toBe('newsletter')

      // WHEN: another reader arrives with no `src` and signs up
      await page.goto('/forms/signup')
      await page.getByLabel(/email/i).fill('grace@example.com')
      const direct = page.waitForResponse(
        (r) => r.url().includes('/api/forms/signup/submissions') && r.request().method() === 'POST'
      )
      await page.getByRole('button', { name: /submit/i }).click()

      // THEN: his lead keeps the default
      expect((await direct).status()).toBe(201)
      expect(await storedSourceOf(executeQuery, 'grace@example.com')).toBe('direct')

      // WHEN: a sign-up arrives with an empty source, and another with none
      expect((await postSignup(request, 'empty@example.com', '')).status()).toBe(201)
      expect((await postSignup(request, 'missing@example.com', undefined)).status()).toBe(201)

      // THEN: both keep the default
      expect(await storedSourceOf(executeQuery, 'empty@example.com')).toBe('direct')
      expect(await storedSourceOf(executeQuery, 'missing@example.com')).toBe('direct')
    }
  )

  // ============================================================================
  // @regression test — happy-path workflow combining literal + $query + $user
  // ============================================================================

  test(
    'APP-FORMS-PREFILL-REGRESSION: full prefill workflow with literal, $query, and $user references',
    { tag: ['@regression', '@domain:forms'] },
    async ({
      startServerWithSchema,
      request,
      page,
      executeQuery,
      createAuthenticatedUser,
      createAuthenticatedMember,
    }) => {
      test.setTimeout(150_000)

      await test.step('APP-FORMS-146 + APP-FORMS-147 + APP-FORMS-148 + APP-FORMS-150: Boot an authenticated form mixing literal, $query and $user prefill alongside a no-prefill, a literal-only and an unknown-$-root sibling', async () => {
        await startServerWithSchema({
          name: 'prefill-regression-app',
          env: [{ key: 'SECRET', required: false, default: 'never-shown' }],
          tables: [feedbackTable],
          auth: authConfig,
          forms: [
            {
              id: 1,
              name: 'member-feedback',
              title: 'Member Feedback',
              access: { require: 'authenticated' },
              submitTo: { table: 'feedback' },
              fields: [
                { kind: 'standalone', name: 'email', inputType: 'email', required: true },
                { kind: 'standalone', name: 'campaign', inputType: 'short-text' },
                { kind: 'standalone', name: 'priority', inputType: 'short-text' },
                { kind: 'standalone', name: 'message', inputType: 'long-text', required: true },
              ],
              prefill: {
                email: '$user.email',
                campaign: '$query.utm_campaign',
                priority: 'Medium',
              },
            },
            {
              id: 2,
              name: 'public-feedback',
              title: 'Public Feedback',
              submitTo: { table: 'feedback' },
              fields: [{ kind: 'standalone', name: 'email', inputType: 'email' }],
              prefill: { email: '$user.email' },
            },
            {
              id: 3,
              name: 'no-prefill-feedback',
              title: 'No Prefill',
              submitTo: { table: 'feedback' },
              fields: [
                { kind: 'standalone', name: 'message', inputType: 'long-text', required: true },
              ],
            },
            {
              id: 4,
              name: 'literal-fallback-feedback',
              title: 'Literal Fallback',
              submitTo: { table: 'feedback' },
              fields: [
                { kind: 'standalone', name: 'message', inputType: 'long-text', required: true },
              ],
              prefill: { message: '$env.SECRET' },
            },
            {
              id: 5,
              name: 'literals-feedback',
              title: 'Literals',
              submitTo: { table: 'feedback' },
              fields: [
                { kind: 'standalone', name: 'priority', inputType: 'short-text' },
                { kind: 'standalone', name: 'rating', inputType: 'number' },
                { kind: 'standalone', name: 'subscribed', inputType: 'checkbox' },
              ],
              prefill: { priority: 'Medium', rating: 5, subscribed: true },
            },
          ],
        })
        const booted = await request.get('/forms/public-feedback')
        expect(booted.status()).toBe(200)
      })

      await test.step('APP-FORMS-146: a form with no prefill block renders with no unresolved reference tokens', async () => {
        const response = await request.get('/forms/no-prefill-feedback')
        expect(response.status()).toBe(200)
        const body = await response.text()
        expect(body).not.toContain('value="$query')
        expect(body).not.toContain('value="$user')
      })

      await test.step('APP-FORMS-147: an unknown $-rooted reference is carried through as a literal, never expanded', async () => {
        const response = await request.get('/forms/literal-fallback-feedback')
        expect(response.status()).toBe(200)
        expect(await response.text()).toContain('$env.SECRET')
      })

      await test.step('APP-FORMS-148: literal string and number prefill values render verbatim', async () => {
        const response = await request.get('/forms/literals-feedback')
        expect(response.status()).toBe(200)
        const body = await response.text()
        expect(body).toContain('value="Medium"')
        expect(body).toContain('value="5"')
      })

      await test.step('APP-FORMS-150: $user.* resolves to nothing for a caller with no session, and never leaks the raw reference', async () => {
        const publicResponse = await request.get('/forms/public-feedback?utm_campaign=q2')
        expect(publicResponse.status()).toBe(200)
        expect(await publicResponse.text()).not.toContain('$user.email')

        const gated = await request.get('/forms/member-feedback')
        expect([200, 302, 401]).toContain(gated.status())
        expect(await gated.text()).not.toContain('$user.email')
      })

      await test.step('APP-FORMS-149 + APP-FORMS-156: $query prefill into a hidden field renders a hidden input carrying the value', async () => {
        // Reuse the shared `feedbackTable` shape (same columns as the first boot)
        // so the re-boot is a no-op migration — this step is a GET-only render
        // check (no bound-table write), so the extra columns are irrelevant.
        await startServerWithSchema({
          name: 'prefill-regression-hidden-app',
          tables: [
            {
              ...feedbackTable,
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          forms: [
            {
              id: 1,
              name: 'feedback',
              title: 'Feedback',
              submitTo: { table: 'feedback' },
              fields: [
                { kind: 'table-field', column: 'email', required: true },
                { kind: 'table-field', column: 'campaign', hidden: true },
              ],
              prefill: { campaign: '$query.ref' },
            },
          ],
        })
        // The hidden `campaign` field carries the resolved $query value as a hidden
        // input so the runtime submits it with the record (rather than dropping it).
        const body = await (await request.get('/forms/feedback?ref=partnerX')).text()
        expect(body).toMatch(/<input[^>]+type="hidden"[^>]+value="partnerX"/)
        // With no ref param the hidden field carries no value token.
        const absent = await (await request.get('/forms/feedback')).text()
        expect(absent).not.toContain('$query.ref')
      })

      await test.step('APP-FORMS-364: a $query prefill into a hidden field with a defaultValue stores the query value, and the default when the parameter is absent or the value empty', async () => {
        // GIVEN: the newsletter sign-up, whose hidden source defaults to `direct`
        // and is prefilled by the form from the `src` query parameter
        await startServerWithSchema(
          {
            name: 'newsletter-query-source',
            tables: [
              {
                ...leadsTable,
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              },
            ],
            forms: [{ ...signupForm, prefill: { lead_source: '$query.src' } }],
          },
          { freshDatabase: true }
        )

        // WHEN: a reader arrives from the newsletter, `?src=newsletter`
        await page.goto('/forms/signup?src=newsletter')

        // THEN (control): the hidden input carries the query value
        await expect(page.locator('input[name="lead_source"][type="hidden"]')).toHaveValue(
          'newsletter'
        )

        // WHEN: she signs up
        await page.getByLabel(/email/i).fill('ada@example.com')
        const fromNewsletter = page.waitForResponse(
          (r) =>
            r.url().includes('/api/forms/signup/submissions') && r.request().method() === 'POST'
        )
        await page.getByRole('button', { name: /submit/i }).click()

        // THEN: her lead is filed under the newsletter
        expect((await fromNewsletter).status()).toBe(201)
        expect(await storedSourceOf(executeQuery, 'ada@example.com')).toBe('newsletter')

        // WHEN: another reader arrives with no `src` and signs up
        await page.goto('/forms/signup')
        await page.getByLabel(/email/i).fill('grace@example.com')
        const direct = page.waitForResponse(
          (r) =>
            r.url().includes('/api/forms/signup/submissions') && r.request().method() === 'POST'
        )
        await page.getByRole('button', { name: /submit/i }).click()

        // THEN: his lead keeps the default
        expect((await direct).status()).toBe(201)
        expect(await storedSourceOf(executeQuery, 'grace@example.com')).toBe('direct')

        // WHEN: a sign-up arrives with an empty source, and another with none
        expect((await postSignup(request, 'empty@example.com', '')).status()).toBe(201)
        expect((await postSignup(request, 'missing@example.com', undefined)).status()).toBe(201)

        // THEN: both keep the default
        expect(await storedSourceOf(executeQuery, 'empty@example.com')).toBe('direct')
        expect(await storedSourceOf(executeQuery, 'missing@example.com')).toBe('direct')
      })

      // ── Story 1: $now and $user.* resolve inside an embedded form inline prefill

      {
        const { before, after } =
          await test.step('APP-FORMS-INLINE-PREFILL-TOKENS-REGRESSION: $now and $user.* resolve inside an embedded form inline prefill', async () => {
            // GIVEN: an account page stamping both the time and the signed-in viewer
            await startServerWithSchema(
              accountPageEmbedding('inline-prefill-tokens-regression', {
                account_id: '$parent.id',
                happened_at: '$now',
                logged_by: '$user.email',
              }),
              { freshDatabase: true }
            )
            await executeQuery("INSERT INTO accounts (id, company) VALUES (3, 'Northwind Traders')")
            await createAuthenticatedUser({ email: 'priya.shah@example.com', name: 'Priya Shah' })
            const before = Date.now()
            await page.goto('/accounts/3')
            const after = Date.now()
            return { before, after }
          })

        await test.step('APP-FORMS-242: $now in an inlinePrefill resolves to the date and time the page was rendered', async () => {
          const stamped = await page
            .locator('input[name="happened_at"][type="hidden"]')
            .inputValue()
          const stampedAt = Date.parse(stamped)
          expect(Number.isNaN(stampedAt)).toBe(false)
          expect(stampedAt).toBeGreaterThanOrEqual(before - 60_000)
          expect(stampedAt).toBeLessThanOrEqual(after + 60_000)
        })

        await test.step('APP-FORMS-243: $user.<prop> in an inlinePrefill resolves to the signed-in viewer', async () => {
          await expect(page.locator('input[name="logged_by"][type="hidden"]')).toHaveValue(
            'priya.shah@example.com'
          )
          await page.locator('input[name="summary"]').fill('Renewal check-in')
          const submitted = page.waitForResponse(
            (r) =>
              r.url().includes('/api/forms/log-touch/submissions') &&
              r.request().method() === 'POST'
          )
          await page.locator('button[type="submit"]').click()
          expect((await submitted).status()).toBe(201)
          const rows = await executeQuery(
            "SELECT logged_by FROM account_touches WHERE summary = 'Renewal check-in'"
          )
          expect(rows.rows).toEqual([{ logged_by: 'priya.shah@example.com' }])
        })
      }

      // ── Story 2: a rep logs calls only in their own name

      {
        const { marc, priya } =
          await test.step('APP-FORMS-PREFILL-REGRESSION-2: a rep logs calls only in their own name', async () => {
            await startServerWithSchema(callLogApp, { freshDatabase: true })
            const { user: marc } = await createAuthenticatedUser({
              email: 'marc.dupont@example.com',
              password: 'SecurePass123!',
              name: 'Marc Dupont',
            })
            const { user: priya } = await createAuthenticatedUser({
              email: 'priya.shah@example.com',
              password: 'SecurePass123!',
              name: 'Priya Shah',
            })
            return { marc, priya }
          })

        await test.step('APP-FORMS-245: a hidden user column prefilled with $user.id accepts only the submitter and answers any other account as a missing one', async () => {
          const own = await request.post('/api/forms/log-call/submissions', {
            data: { summary: 'Northwind renewal, sent the quote', logged_by: priya.id },
          })
          expect(own.status()).toBe(201)
          const missing = await request.post('/api/forms/log-call/submissions', {
            data: { summary: 'Probe', logged_by: 'no-such-account-7f3a' },
          })
          expect(missing.status()).toBe(400)
          const colleague = await request.post('/api/forms/log-call/submissions', {
            data: { summary: 'Contoso churn call', logged_by: marc.id },
          })
          expect(colleague.status()).toBe(missing.status())
          expect(await colleague.json()).toEqual(await missing.json())
          const { rows } = await executeQuery('SELECT summary FROM calls ORDER BY id')
          expect(rows).toEqual([{ summary: 'Northwind renewal, sent the quote' }])
        })

        await test.step('APP-FORMS-365: a hidden field with a defaultValue accepts only a value the server could have rendered into it for the submitter, and stores the default for anything else', async () => {
          // GIVEN: the sign-up embedded on the spring campaign's page, which files
          // its leads under `campaign-x`, and on the partners' page, open only to
          // signed-in partners, which files them under `partner-referral`
          await startServerWithSchema(campaignLandingApp, { freshDatabase: true })

          // WHEN: a visitor signs up from the spring campaign's page
          await page.goto('/spring')
          await expect(page.locator('input[name="lead_source"][type="hidden"]')).toHaveValue(
            'campaign-x'
          )
          await page.getByLabel(/email/i).fill('ada@example.com')
          const fromCampaign = page.waitForResponse(
            (r) =>
              r.url().includes('/api/forms/signup/submissions') && r.request().method() === 'POST'
          )
          await page.getByRole('button', { name: /submit/i }).click()

          // THEN: her lead is filed under the campaign the page rendered
          expect((await fromCampaign).status()).toBe(201)
          expect(await storedSourceOf(executeQuery, 'ada@example.com')).toBe('campaign-x')

          // WHEN: a visitor replaces the hidden value with text no page renders
          const spoofed = await postSignup(request, 'mallory@example.com', 'billboard-launch')

          // THEN: the sign-up is accepted, and filed under the default, never her text
          expect(spoofed.status()).toBe(201)
          expect(await storedSourceOf(executeQuery, 'mallory@example.com')).toBe('direct')

          // WHEN: a visitor who is not signed in posts the partners' page value
          const notAPartner = await postSignup(request, 'eve@example.com', 'partner-referral')

          // THEN: that page does not admit her, so its value is not hers to send
          expect(notAPartner.status()).toBe(201)
          expect(await storedSourceOf(executeQuery, 'eve@example.com')).toBe('direct')

          // WHEN: a signed-in partner signs up with the partners' page value
          await createAuthenticatedUser({
            email: 'nora.partner@example.com',
            password: 'SecurePass123!',
            name: 'Nora Lind',
          })
          const partner = await postSignup(request, 'nora.lead@example.com', 'partner-referral')

          // THEN: the page admits her, so her lead is filed under the partners' source
          expect(partner.status()).toBe(201)
          expect(await storedSourceOf(executeQuery, 'nora.lead@example.com')).toBe(
            'partner-referral'
          )
        })

        await test.step('APP-FORMS-366: a hidden relationship with a literal defaultValue, embedded on a record page with $parent.id, links the page record, and an id no page reads is answered as a missing row', async () => {
          // GIVEN: a contacts book whose add-contact form files a new contact under
          // the "Unassigned" company (id 1) unless told otherwise, embedded on each
          // company's page with `$parent.id`
          await startServerWithSchema(
            {
              name: 'contacts-by-company',
              tables: [
                {
                  id: 1,
                  name: 'companies',
                  fields: [
                    { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
                  ],
                  permissions: { read: 'all' as const },
                },
                {
                  id: 2,
                  name: 'contacts',
                  fields: [
                    { id: 1, name: 'full_name', type: 'single-line-text' as const, required: true },
                    {
                      id: 2,
                      name: 'company',
                      type: 'relationship' as const,
                      relatedTable: 'companies',
                      displayField: 'name',
                    },
                  ],
                  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                },
              ],
              forms: [
                {
                  id: 1,
                  name: 'add-contact',
                  title: 'Add a contact',
                  submitTo: { table: 'contacts' },
                  fields: [
                    { kind: 'table-field' as const, column: 'full_name', required: true },
                    {
                      kind: 'table-field' as const,
                      column: 'company',
                      hidden: true,
                      defaultValue: 1,
                    },
                  ],
                },
              ],
              pages: [
                {
                  name: 'company-detail',
                  path: '/companies/:id',
                  dataSource: { table: 'companies', mode: 'single' as const, param: 'id' },
                  components: [
                    {
                      type: 'form' as const,
                      formRef: 'add-contact',
                      inlinePrefill: { prefill: { company: '$parent.id' } },
                    },
                  ],
                },
              ],
            },
            { freshDatabase: true }
          )
          await executeQuery(
            "INSERT INTO companies (id, name) VALUES (1, 'Unassigned'), (2, 'Northwind Traders')"
          )

          // WHEN: Northwind's page is opened
          await page.goto('/companies/2')

          // THEN (control): the page renders Northwind's id into the hidden link
          await expect(page.locator('input[name="company"][type="hidden"]')).toHaveValue('2')

          // WHEN: a contact is added from that page
          await page.locator('input[name="full_name"]').fill('Andrew Fuller')
          const fromCompanyPage = page.waitForResponse(
            (r) =>
              r.url().includes('/api/forms/add-contact/submissions') &&
              r.request().method() === 'POST'
          )
          await page.locator('button[type="submit"]').click()

          // THEN: the contact is linked to Northwind, not the default company
          expect((await fromCompanyPage).status()).toBe(201)
          const linked = await executeQuery('SELECT full_name, company FROM contacts')
          expect(linked.rows).toHaveLength(1)
          expect(String(linked.rows[0]?.company)).toBe('2')

          // WHEN: a hand-made request names a company no page reads
          const forged = await request.post('/api/forms/add-contact/submissions', {
            data: { full_name: 'Probe Contact', company: '999' },
          })

          // THEN: it is answered as a company that does not exist, and nothing is stored
          expect(forged.status()).toBe(400)
          const after = await executeQuery('SELECT full_name FROM contacts ORDER BY id')
          expect(after.rows).toEqual([{ full_name: 'Andrew Fuller' }])
        })

        await test.step('APP-FORMS-367: a hidden relationship a page fills from $query links any row the submitter reads when that page admits her, answers a row the row-level rule hides as a missing row, and refuses a non-default id when no such page admits her', async () => {
          await startServerWithSchema(clientPortalApp, { freshDatabase: true })
          await seedPortalProjects(executeQuery)

          // A visitor the portal does not admit: the default only
          expect((await postRequest(request, 'Where do I send invoices?', '1')).status()).toBe(201)
          expect((await postRequest(request, 'Move the launch date', '2')).status()).toBe(400)

          // A client the portal admits: any project she reads, never a hidden one
          await createAuthenticatedMember({
            email: 'lena.okafor@example.com',
            password: 'ClientPass123!',
            name: 'Lena Okafor',
          })
          expect((await postRequest(page.request, 'Add a careers page', '2')).status()).toBe(201)
          const missing = await postRequest(page.request, 'Probe', '999')
          expect(missing.status()).toBe(400)
          const hidden = await postRequest(page.request, 'Share the data room', '3')
          expect(hidden.status()).toBe(missing.status())
          expect(await hidden.json()).toEqual(await missing.json())
          expect(await storedRequests(executeQuery)).toEqual([
            { title: 'Where do I send invoices?', project: '1' },
            { title: 'Add a careers page', project: '2' },
          ])
        })

        await test.step('APP-FORMS-368: a page inlinePrefill of $query.<name> renders the query value into the embedded form, so a hidden field submitted from that page stores it', async () => {
          // Same boot, same signed-in client: the portal for the relaunch
          await page.goto('/portal?p=2')
          await expect(page.locator('input[name="project"][type="hidden"]')).toHaveValue('2')
          await page.locator('input[name="title"]').fill('Send the sitemap')
          const fromPortal = page.waitForResponse(
            (r) =>
              r.url().includes('/api/forms/file-request/submissions') &&
              r.request().method() === 'POST'
          )
          await page.locator('button[type="submit"]').click()
          expect((await fromPortal).status()).toBe(201)
          expect(await storedRequests(executeQuery)).toEqual([
            { title: 'Where do I send invoices?', project: '1' },
            { title: 'Add a careers page', project: '2' },
            { title: 'Send the sitemap', project: '2' },
          ])
        })
      }

      // ── Story 3: a visitor's browser fills her own details, never her colleague's

      {
        await test.step('APP-FORMS-PREFILL-REGRESSION-3 + APP-FORMS-292: typed fields carry their derived hint, a text field none', async () => {
          await startServerWithSchema(newsletterApp, { freshDatabase: true })
          await page.goto('/forms/newsletter')
          expect(await hintOf(page, 'Email')).toBe('email')
          expect(await hintOf(page, 'Phone')).toBe('tel')
          expect(await hintOf(page, 'Portfolio')).toBe('url')
          expect(await hintOf(page, 'Display name')).toBeNull()
        })

        await test.step('APP-FORMS-293: named hints and off, on the form page and embedded', async () => {
          expect(await hintOf(page, 'First name')).toBe('given-name')
          expect(await hintOf(page, "A colleague's email")).toBe('off')
          await page.goto('/')
          expect(await hintOf(page, 'Company')).toBe('organization')
        })

        await test.step('APP-FORMS-294: a misspelt hint is refused at load, naming the form and the field', async () => {
          await expect(
            startServerWithSchema(newsletterWithWorkEmailHint('e-mail'), { freshDatabase: true })
          ).rejects.toThrow(/newsletter[\s\S]*work_email[\s\S]*e-mail/)
        })
      }

      await test.step('APP-FORMS-337: a lookup default on the wrong table is refused at load, naming the field', async () => {
        await expect(
          startServerWithSchema(
            timesheetApp({
              lookup: {
                table: 'time_entries',
                where: { field: 'hours', operator: 'eq', value: 1 },
              },
            }),
            { freshDatabase: true }
          )
        ).rejects.toThrow(/product.*lookup.*products/)
      })

      await test.step('APP-FORMS-336: a lookup default that finds no row leaves the field empty', async () => {
        await startServerWithSchema(timesheetApp(TEMPS_LOOKUP), { freshDatabase: true })
        await executeQuery(
          "INSERT INTO products (id, name) VALUES (100, 'Conseil'), (101, 'Formation'), (102, 'Temps passé')"
        )
        await page.goto('/forms/log-time')
        await expect(choiceValue(page, 'product')).toHaveValue('')
      })

      await test.step('APP-FORMS-335: once a row matches, the form starts on it and the record saves it', async () => {
        await executeQuery("UPDATE products SET name = 'Temps' WHERE id = 102")
        await page.goto('/forms/log-time')
        await expect(choiceValue(page, 'product')).toHaveValue('102')
        await page.locator('input[name="hours"]').fill('2')
        const [response] = await Promise.all([
          page.waitForResponse(
            (r) =>
              r.url().includes('/api/forms/log-time/submissions') && r.request().method() === 'POST'
          ),
          page.getByRole('button', { name: /submit/i }).click(),
        ])
        expect(response.ok()).toBe(true)
        const saved = await executeQuery('SELECT product FROM time_entries')
        expect(
          (saved.rows as ReadonlyArray<{ product: number | string }>).map((r) => Number(r.product))
        ).toEqual([102])
      })

      await test.step('APP-FORMS-346: a datetime field defaulting to $now opens on the render time, written as a datetime-local value in the field time zone, and submitting it unchanged stores that minute', async () => {
        await startServerWithSchema(answersApp({ received_at: '$now' }), { freshDatabase: true })
        const before = Date.now()
        await page.goto('/forms/new-answer')
        const after = Date.now()
        const shown = await page.locator('input[name="received_at"]').inputValue()
        expect(shown).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/)
        expect([parisMinute(before), parisMinute(after)]).toContain(shown)
        await page.locator('input[name="label"]').fill('Printer feedback')
        const submitted = page.waitForResponse(
          (r) =>
            r.url().includes('/api/forms/new-answer/submissions') && r.request().method() === 'POST'
        )
        await page.locator('button[type="submit"]').click()
        expect((await submitted).status()).toBe(201)
        const { rows } = await executeQuery(
          `SELECT received_at FROM answers WHERE label = 'Printer feedback'`
        )
        expect(parisMinute(instantOf(rows[0]?.received_at).getTime())).toBe(shown)
      })

      await test.step('APP-FORMS-347: a prefilled datetime is shown at its own instant offset in the field time zone, whatever today offset is, and submitting it unchanged stores the same instant', async () => {
        await startServerWithSchema(
          answersApp({
            received_at: '2026-11-04T09:00:00Z',
            followed_up_at: '2027-07-05T09:00:00Z',
          }),
          { freshDatabase: true }
        )
        await page.goto('/forms/new-answer')
        await expect(page.locator('input[name="received_at"]')).toHaveValue('2026-11-04T10:00')
        await expect(page.locator('input[name="followed_up_at"]')).toHaveValue('2027-07-05T11:00')
        await page.locator('input[name="label"]').fill('Badge reader feedback')
        const submitted = page.waitForResponse(
          (r) =>
            r.url().includes('/api/forms/new-answer/submissions') && r.request().method() === 'POST'
        )
        await page.locator('button[type="submit"]').click()
        expect((await submitted).status()).toBe(201)
        const { rows } = await executeQuery(
          `SELECT received_at, followed_up_at FROM answers WHERE label = 'Badge reader feedback'`
        )
        expect(instantOf(rows[0]?.received_at).toISOString()).toBe('2026-11-04T09:00:00.000Z')
        expect(instantOf(rows[0]?.followed_up_at).toISOString()).toBe('2027-07-05T09:00:00.000Z')
      })

      await test.step('APP-FORMS-353: a date and time the visitor types is stored as the instant it means in the field time zone, in winter and in summer, and as UTC in a field with no zone; an automation started by the submission reads it as an instant in UTC', async () => {
        await expectTypedReadingsStoredAsInstants({ page, startServerWithSchema, executeQuery })
      })

      await test.step('APP-FORMS-380: a hidden default filled from a translatable column keeps the text its page rendered, in either language, and a spoofed one stores the default', async () => {
        await startServerWithSchema(bilingualJournalApp, { freshDatabase: true })
        await executeQuery(
          `INSERT INTO articles (slug, title, code)
           VALUES ('{"fr":"bonjour","en":"hello"}', '{"fr":"Bonjour","en":"Hello"}', 'ABC')`
        )
        await page.goto('/en/posts/hello')
        await expect(page.locator('input[name="via_title"][type="hidden"]')).toHaveValue('Hello')
        await page.locator('input[name="email"]').fill('grace@example.com')
        const fromEnglish = page.waitForResponse(
          (r) =>
            r.url().includes('/api/forms/signup/submissions') && r.request().method() === 'POST'
        )
        await page.locator('button[type="submit"]').click()
        expect((await fromEnglish).status()).toBe(201)
        const spoofed = await request.post(
          '/api/forms/signup/submissions?surface=embed&lang=en-US',
          { data: { email: 'mallory@example.com', via_title: 'Free gift', via_code: 'ABC' } }
        )
        expect(spoofed.status()).toBe(201)
        const { rows } = await executeQuery('SELECT email, via_title FROM signups ORDER BY email')
        expect(rows).toEqual([
          { email: 'grace@example.com', via_title: 'Hello' },
          { email: 'mallory@example.com', via_title: 'none' },
        ])
      })

      await test.step('APP-FORMS-402: a $query prefill on the second step of a multi-step form shows the link values there, and they are filed', async () => {
        await startServerWithSchema(prefilledStepsApp, { freshDatabase: true })
        await page.goto(PREFILLED_LINK)
        await expect(page.getByLabel('Name')).toHaveValue('Ann')
        await page.getByRole('button', { name: 'Next' }).click()
        await expect(page.getByRole('combobox', { name: 'Size' })).toContainText('Large')
        await expect(page.getByLabel('Note')).toHaveValue('hello')
        await expect(page.getByLabel('Urgent')).toBeChecked()
      })

      await test.step('APP-FORMS-403: an answer the visitor changes on a prefilled later step is kept over the link after Previous and Next, and is the one filed', async () => {
        await page.getByLabel('Note').fill('Delivery after 5 pm')
        await page.getByRole('button', { name: 'Previous' }).click()
        await expect(page.getByLabel('Name')).toHaveValue('Ann')
        await page.getByRole('button', { name: 'Next' }).click()
        await expect(page.getByLabel('Note')).toHaveValue('Delivery after 5 pm')
        await page.locator('form button[type="submit"]').click()
        await expect
          .poll(
            async () => (await executeQuery('SELECT name, size, note, urgent FROM requests')).rows
          )
          .toEqual([{ name: 'Ann', size: 'l', note: 'Delivery after 5 pm', urgent: true }])
      })

      await test.step('APP-FORMS-420: a hidden field prefilled from the reader on a later step is rendered there and filed', async () => {
        await page.context().clearCookies()
        await startServerWithSchema(stepCallLogApp, { freshDatabase: true })
        const { user } = await createAuthenticatedMember({ email: 'yasmine.haddad@example.com' })
        await page.goto('/forms/log-call')
        await page.getByLabel('Summary').fill('Supplier called about the late flour delivery')
        await page.getByRole('button', { name: 'Next' }).click()
        await expect(page.locator('input[type="hidden"][name="logged_by"]')).toHaveValue(
          String(user.id)
        )
        await page.locator('form button[type="submit"]').click()
        await expect(page.getByText('Call logged')).toBeVisible()
        await expect
          .poll(async () => (await executeQuery('SELECT logged_by FROM calls')).rows)
          .toEqual([{ logged_by: String(user.id) }])
      })

      await test.step('APP-FORMS-PREFETCH-001 + APP-FORMS-PREFETCH-002 + APP-FORMS-PREFETCH-003: her own row fills the form, privately; a choice not offered stays empty', async () => {
        await page.context().clearCookies()
        await startServerWithSchema(eventSignupApp(), { freshDatabase: true })
        await seedMember(executeQuery, {
          email: 'amara@kiln.example',
          phone: '+33 6 39 98 33 44',
          company: 'Weaving Collective',
        })
        await createAuthenticatedUser({ email: 'amara@kiln.example', name: 'Amara Okafor' })
        const served = await page.request.get('/forms/event-signup')
        expect(await served.text()).toContain('+33 6 39 98 33 44')
        expect(served.headers()['cache-control']).toBe('private, no-store')
        await page.goto('/forms/event-signup')
        await expect(page.getByRole('textbox', { name: 'Phone' })).toHaveValue('+33 6 39 98 33 44')
        await expect(choiceTrigger(page, 'company')).not.toContainText('Weaving Collective')
      })

      await test.step('APP-FORMS-PREFETCH-004 + APP-FORMS-PREFETCH-007: a prefetch where it cannot be read for her is refused at load', async () => {
        await expect(
          startServerWithSchema(eventSignupApp(undefined, { access: { require: 'all' as const } }))
        ).rejects.toThrow(/event-signup[\s\S]*prefetch[\s\S]*signed/)
        await expect(
          startServerWithSchema(eventSignupApp({ earlierSubmission: { labelField: 'venue' } }))
        ).rejects.toThrow(/event-signup[\s\S]*labelField[\s\S]*venue/)
      })

      await test.step('APP-FORMS-PREFETCH-005 + APP-FORMS-PREFETCH-006: her earlier answers start a new submission; another person’s fill nothing', async () => {
        await page.context().clearCookies()
        await startServerWithSchema(earlierApp(), { freshDatabase: true })
        await createAuthenticatedUser({ email: 'leo@kiln.example', name: 'Leo Brandt' })
        await signUpFor(page.request, 'Leo Private Workshop', 'halal')
        await createAuthenticatedUser({ email: 'amara@kiln.example', name: 'Amara Okafor' })
        await signUpFor(page.request, 'Spring Fair', 'vegetarian')
        const leoId = String(
          (
            await executeQuery(
              `SELECT id FROM system.form_submissions WHERE data->>'event_name' = 'Leo Private Workshop'`
            )
          ).rows[0]?.id
        )
        await page.goto('/forms/event-signup')
        const earlier = page.getByRole('navigation', { name: 'Your earlier answers' })
        await earlier.getByRole('link', { name: /Spring Fair/ }).click()
        await expect(page.getByRole('textbox', { name: 'Dietary needs' })).toHaveValue('vegetarian')
        await page.getByRole('textbox', { name: 'Event' }).fill('Autumn Glaze Day')
        await page.getByRole('button', { name: 'Submit' }).click()
        await expect(page.getByText('You are signed up.')).toBeVisible()
        await page.goto(`/forms/event-signup?from=${leoId}`)
        await expect(page.getByRole('textbox', { name: 'Dietary needs' })).toHaveValue('')
        await expect(page.locator('main')).not.toContainText('Leo Private Workshop')
      })

      await test.step('APP-FORMS-PREFETCH-008: on the edit link the hidden tier keeps its stored value', async () => {
        await page.context().clearCookies()
        await startServerWithSchema(
          eventSignupApp(
            {
              record: {
                table: 'members',
                match: { email: '$user.email' },
                fields: { phone: 'phone', tier: 'tier' },
              },
            },
            {
              editAfterSubmit: { window: '24h' },
              fields: [
                { kind: 'table-field' as const, column: 'event_name', label: 'Event' },
                { kind: 'table-field' as const, column: 'phone', label: 'Phone' },
                { kind: 'table-field' as const, column: 'tier', hidden: true },
              ],
            }
          ),
          { freshDatabase: true }
        )
        await seedMember(executeQuery, {
          email: 'amara@kiln.example',
          phone: '+33 6 39 98 33 44',
          company: 'Kiln Works',
          tier: 'founding',
        })
        await createAuthenticatedUser({ email: 'amara@kiln.example', name: 'Amara Okafor' })
        const sent = await page.request.post('/api/forms/event-signup/submissions', {
          data: { event_name: 'Spring Fair', phone: '+33 6 39 98 33 44', tier: 'founding' },
        })
        const edit = `/api/forms/event-signup/submissions/edit/${((await sent.json()) as { editUrl: string }).editUrl.split('/').pop()}`
        const forged = await page.request.put(edit, {
          data: { event_name: 'Summer Fair', phone: '+33 6 39 98 33 44', tier: 'staff' },
        })
        expect(forged.status()).toBe(400)
        const honest = await page.request.put(edit, {
          data: { event_name: 'Summer Fair', phone: '+33 6 39 98 33 44' },
        })
        expect(honest.status()).toBe(200)
        expect((await executeQuery('SELECT event_name, tier FROM event_signups')).rows).toEqual([
          { event_name: 'Summer Fair', tier: 'founding' },
        ])
      })

      await test.step('APP-FORMS-PREFETCH-009: a later step of a multi-step form carries her fetched value', async () => {
        await page.context().clearCookies()
        await startServerWithSchema(
          eventSignupApp(undefined, {
            layout: 'multi-step' as const,
            steps: [
              { id: 'event', fields: ['event_name'] },
              { id: 'contact', fields: ['phone', 'company', 'diet'] },
            ],
          }),
          { freshDatabase: true }
        )
        await seedMember(executeQuery, {
          email: 'amara@kiln.example',
          phone: '+33 6 39 98 33 44',
          company: 'Kiln Works',
        })
        await createAuthenticatedUser({ email: 'amara@kiln.example', name: 'Amara Okafor' })
        await page.request.post('/api/forms/event-signup/steps/event/advance', {
          data: { event_name: 'Spring Fair' },
        })
        const contact = await page.request.get('/api/forms/event-signup/steps/contact')
        expect(await contact.text()).toContain('+33 6 39 98 33 44')
        expect(contact.headers()['cache-control']).toBe('private, no-store')
      })

      await test.step('APP-FORMS-PREFETCH-010: a second account on the same browser gets none of the first account’s step answers, and its own fetched values', async () => {
        // Same boot: Amara is still signed in, past the first step of the sign-up.
        await seedMember(executeQuery, {
          email: 'ben@glaze.example',
          phone: '+44 20 7946 0000',
          company: 'Glaze Studio',
        })
        const contact = await page.request.post('/api/forms/event-signup/steps/contact/advance', {
          data: { phone: '+33 6 39 98 64 32', company: 'Kiln Works' },
        })
        expect(contact.ok()).toBe(true)
        const hers = await page.request.get('/api/forms/event-signup/steps/contact')
        expect(await hers.text()).toContain('+33 6 39 98 64 32')

        await createAuthenticatedUser({ email: 'ben@glaze.example', name: 'Ben Hollis' })
        const firstStep = await page.request.get('/api/forms/event-signup/steps/event')
        const contactStep = await page.request.get('/api/forms/event-signup/steps/contact')
        expect(await firstStep.text()).not.toContain('Spring Fair')
        const contactHtml = await contactStep.text()
        expect(contactHtml).not.toContain('+33 6 39 98 64 32')
        expect(contactHtml).not.toContain('+33 6 39 98 33 44')
        expect(contactHtml).toContain('+44 20 7946 0000')
      })

      await test.step('APP-FORMS-654: on an instance in Auckland, a $now prefill into a date field, with or without its time, and a $record prefill of an instant into a date field open on the Auckland day and are stored as that day', async () => {
        await startServerWithSchema(siteVisitsApp, {
          env: { SOVRIUM_TIMEZONE: 'Pacific/Auckland', SOVRIUM_DEV_CLOCK: AUCKLAND_MORNING },
          freshDatabase: true,
        })
        await executeQuery(
          `INSERT INTO site_visits (id, site, visited_at) VALUES (7, 'North quay', '${VISIT_AT}')`
        )
        await createAuthenticatedUser({ email: 'hana.inspector@example.com', name: 'Hana Ruru' })
        await page.goto('/visits/7')
        const prefilled = (name: string) =>
          page.locator(`input[name="${name}"][type="hidden"]`).inputValue()
        expect(await prefilled('noted_on')).toBe(AUCKLAND_DAY)
        expect((await prefilled('noted_at')).slice(0, 10)).toBe(AUCKLAND_DAY)
        expect(await prefilled('visit_day')).toBe(AUCKLAND_DAY)
        await page.locator('input[name="summary"]').fill('Bollard 4 cracked at the base')
        const submitted = page.waitForResponse(
          (r) =>
            r.url().includes('/api/forms/file-note/submissions') && r.request().method() === 'POST'
        )
        await page.locator('button[type="submit"]').click()
        expect((await submitted).status()).toBe(201)
        const { rows } = await executeQuery(
          `SELECT CAST(noted_on AS TEXT) AS noted_on, CAST(noted_at AS TEXT) AS noted_at,
                  CAST(visit_day AS TEXT) AS visit_day
             FROM visit_notes WHERE summary = 'Bollard 4 cracked at the base'`
        )
        expect(String(rows[0]?.noted_on).slice(0, 10)).toBe(AUCKLAND_DAY)
        expect(String(rows[0]?.noted_at).slice(0, 10)).toBe(AUCKLAND_DAY)
        expect(String(rows[0]?.visit_day).slice(0, 10)).toBe(AUCKLAND_DAY)
      })

      await test.step('APP-FORMS-658: a hidden field filled from the page address answers as one filled from the query string: a hidden text keeps the value sent, and a hidden account stores an account of the app and answers an id naming none as a missing account', async () => {
        await startServerWithSchema(referralDeskApp, { freshDatabase: true })
        const { user: marc } = await createAuthenticatedUser({
          email: 'marc.dupont@example.com',
          password: 'SecurePass123!',
          name: 'Marc Dupont',
        })
        await createAuthenticatedUser({
          email: 'priya.shah@example.com',
          password: 'SecurePass123!',
          name: 'Priya Shah',
        })
        for (const [form, path] of [
          ['refer-by-address', `/refer/partner-x/${marc.id}`],
          ['refer-by-link', `/refer?channel=partner-x&owner=${marc.id}`],
        ] as const) {
          await page.goto(path)
          await expect(page.locator('input[name="credited_to"][type="hidden"]')).toHaveValue(
            marc.id
          )
          const client = `Northwind via ${form}`
          await page.getByLabel('Client').fill(client)
          const submitted = page.waitForResponse(
            (r) =>
              r.request().method() === 'POST' && r.url().includes(`/api/forms/${form}/submissions`)
          )
          await page.getByRole('button', { name: /submit/i }).click()
          expect((await submitted).status(), form).toBe(201)
          expect(await storedReferral(executeQuery, client), form).toEqual([
            { channel: 'partner-x', credited_to: marc.id },
          ])
          const ownChannel = await request.post(`/api/forms/${form}/submissions`, {
            data: { client: `Contoso via ${form}`, channel: 'billboard', credited_to: marc.id },
          })
          expect(ownChannel.status(), form).toBe(201)
          expect(await storedReferral(executeQuery, `Contoso via ${form}`), form).toEqual([
            { channel: 'billboard', credited_to: marc.id },
          ])
          const noAccount = await request.post(`/api/forms/${form}/submissions`, {
            data: {
              client: `Fabrikam via ${form}`,
              channel: 'partner-x',
              credited_to: 'no-such-account-7f3a',
            },
          })
          expect(noAccount.status(), form).toBe(400)
          expect(await noAccount.text(), form).toContain('credited_to')
          expect(await storedReferral(executeQuery, `Fabrikam via ${form}`), form).toEqual([])
        }
      })

      await test.step('APP-FORMS-657: a reading posted with no zone for a datetime column kept on the reader own clock is stored as the instant it names on the operator clock, and a reading that names its zone is stored as it is', async () => {
        await startServerWithSchema(frontDeskApp, {
          env: { SOVRIUM_TIMEZONE: 'Europe/Paris' },
          freshDatabase: true,
        })
        const typed = await request.post('/api/forms/sign-in/submissions', {
          form: { visitor: 'Ada Lovelace', arrived_at: '2026-11-04T10:00' },
          maxRedirects: 0,
        })
        const zoned = await request.post('/api/forms/sign-in/submissions', {
          data: { visitor: 'Grace Hopper', arrived_at: '2026-11-04T10:00:00-05:00' },
        })
        expect(typed.status()).toBeLessThan(400)
        expect(zoned.status()).toBe(201)
        const { rows } = await executeQuery('SELECT visitor, arrived_at FROM visits ORDER BY id')
        expect(rows.map((row) => [row['visitor'], instant(row['arrived_at'])])).toEqual([
          ['Ada Lovelace', '2026-11-04T09:00:00.000Z'],
          ['Grace Hopper', '2026-11-04T15:00:00.000Z'],
        ])
      })
    }
  )

  // ──────────────────────────────────────────────────────────────────────────
  // `$now` and `$user.*` inside an embedded form's `inlinePrefill`
  //
  // An `inlinePrefill` map resolves `$parent.*` / `$record.*` against the host
  // page's record. Two more tokens belong to the same map: `$now`, the moment
  // the page is rendered, and `$user.<prop>`, the signed-in viewer. Neither is
  // ever sent as the literal token text.
  // ──────────────────────────────────────────────────────────────────────────

  const interactionTables = [
    {
      id: 41,
      name: 'accounts',
      fields: [{ id: 1, name: 'company', type: 'single-line-text' as const, required: true }],
    },
    {
      id: 42,
      name: 'account_touches',
      fields: [
        { id: 1, name: 'summary', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'account_id', type: 'single-line-text' as const },
        { id: 3, name: 'happened_at', type: 'single-line-text' as const },
        { id: 4, name: 'logged_by', type: 'single-line-text' as const },
      ],
    },
  ]

  const logTouchForm = {
    id: 41,
    name: 'log-touch',
    title: 'Log a touch',
    submitTo: { table: 'account_touches' },
    fields: [
      { kind: 'table-field' as const, column: 'summary', required: true },
      { kind: 'table-field' as const, column: 'account_id' },
      { kind: 'table-field' as const, column: 'happened_at' },
      { kind: 'table-field' as const, column: 'logged_by' },
    ],
  }

  /** The account page, `/accounts/:id`, embedding `log-touch` with `prefill`. */
  function accountPageEmbedding(name: string, prefill: Record<string, string>) {
    return {
      name,
      auth: authConfig,
      tables: interactionTables,
      forms: [logTouchForm],
      pages: [
        {
          name: 'account-detail',
          path: '/accounts/:id',
          access: 'authenticated' as const,
          dataSource: { table: 'accounts', mode: 'single' as const, param: 'id' },
          components: [
            {
              type: 'form',
              formRef: 'log-touch',
              inlinePrefill: { prefill, lockPrefill: true },
            } as never,
          ],
        },
      ],
    }
  }

  test(
    'APP-FORMS-242: $now in an inlinePrefill resolves to the date and time the page was rendered',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: an account page whose embedded touch log stamps `happened_at`
      // with `$now`
      await startServerWithSchema(
        accountPageEmbedding('inline-prefill-now-app', {
          account_id: '$parent.id',
          happened_at: '$now',
        })
      )
      await executeQuery("INSERT INTO accounts (id, company) VALUES (3, 'Northwind Traders')")
      await createAuthenticatedUser({ email: 'sales@example.com', name: 'Sam Sales' })

      // WHEN: the account page is opened
      const before = Date.now()
      await page.goto('/accounts/3')
      const after = Date.now()

      // THEN: the locked `happened_at` input carries a real timestamp taken
      // while the page rendered — never the literal token
      const stamped = await page.locator('input[name="happened_at"][type="hidden"]').inputValue()
      expect(stamped).not.toContain('$now')
      const stampedAt = Date.parse(stamped)
      expect(Number.isNaN(stampedAt)).toBe(false)
      expect(stampedAt).toBeGreaterThanOrEqual(before - 60_000)
      expect(stampedAt).toBeLessThanOrEqual(after + 60_000)
    }
  )

  test(
    'APP-FORMS-243: $user.<prop> in an inlinePrefill resolves to the signed-in viewer',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: an account page whose embedded touch log records who logged it
      // from `$user.email`
      await startServerWithSchema(
        accountPageEmbedding('inline-prefill-user-app', {
          account_id: '$parent.id',
          logged_by: '$user.email',
        })
      )
      await executeQuery("INSERT INTO accounts (id, company) VALUES (3, 'Northwind Traders')")
      await createAuthenticatedUser({ email: 'priya.shah@example.com', name: 'Priya Shah' })

      // WHEN: Priya opens the account page
      await page.goto('/accounts/3')

      // THEN: the locked `logged_by` input carries Priya's email
      await expect(page.locator('input[name="logged_by"][type="hidden"]')).toHaveValue(
        'priya.shah@example.com'
      )

      // WHEN: she logs a touch
      await page.locator('input[name="summary"]').fill('Renewal check-in')
      const submitted = page.waitForResponse(
        (r) =>
          r.url().includes('/api/forms/log-touch/submissions') && r.request().method() === 'POST'
      )
      await page.locator('button[type="submit"]').click()

      // THEN: the stored touch names her, never the token
      expect((await submitted).status()).toBe(201)
      const rows = await executeQuery(
        "SELECT account_id, logged_by FROM account_touches WHERE summary = 'Renewal check-in'"
      )
      expect(rows.rows).toEqual([{ account_id: '3', logged_by: 'priya.shah@example.com' }])
    }
  )
})

/**
 * A hidden `user` column prefilled from the session is pinned to the submitter
 * (`APP-FORMS-245`, DEC-240).
 *
 * A sales team logs calls through one form; who logged the call is taken from
 * the session into a hidden `logged_by` user column. The hidden input is
 * posted like any other value, and the submission judges it like any other link.
 *
 * `$user.<prop>` is re-derivable at submission, so the value a hidden field
 * accepts is the one the server would render for this submitter: their own id.
 * Any other account is answered exactly as an account that does not exist,
 * and nothing is stored.
 */
test.describe('US-FORMS-PREFILL: a hidden user column names its submitter', () => {
  test(
    'APP-FORMS-245: a hidden user column prefilled with $user.id accepts only the submitter and answers any other account as a missing one',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: two reps, Marc and Priya, and Priya signed in
      await startServerWithSchema(callLogApp)
      const { user: marc } = await createAuthenticatedUser({
        email: 'marc.dupont@example.com',
        password: 'SecurePass123!',
        name: 'Marc Dupont',
      })
      const { user: priya } = await createAuthenticatedUser({
        email: 'priya.shah@example.com',
        password: 'SecurePass123!',
        name: 'Priya Shah',
      })

      // AND (control): her form carries her own id in the hidden input
      await page.goto('/forms/log-call')
      await expect(page.locator('input[name="logged_by"][type="hidden"]')).toHaveValue(priya.id)

      // WHEN (control): she logs a call as herself
      const own = await request.post('/api/forms/log-call/submissions', {
        data: { summary: 'Northwind renewal, sent the quote', logged_by: priya.id },
      })

      // THEN: the call is stored in her name
      expect(own.status()).toBe(201)

      // WHEN: she posts an account id that does not exist
      const missing = await request.post('/api/forms/log-call/submissions', {
        data: { summary: 'Probe', logged_by: 'no-such-account-7f3a' },
      })
      expect(missing.status()).toBe(400)

      // WHEN: she replaces the hidden value with Marc's id
      const colleague = await request.post('/api/forms/log-call/submissions', {
        data: { summary: 'Contoso churn call', logged_by: marc.id },
      })

      // THEN: the answer is exactly the missing account's, status and body
      expect(colleague.status()).toBe(missing.status())
      expect(await colleague.json()).toEqual(await missing.json())

      // AND: only the call logged in her own name exists
      const { rows } = await executeQuery('SELECT summary, logged_by FROM calls ORDER BY id')
      expect(rows).toEqual([{ summary: 'Northwind renewal, sent the quote', logged_by: priya.id }])
    }
  )

  test(
    'APP-FORMS-365: a hidden field with a defaultValue accepts only a value the server could have rendered into it for the submitter, and stores the default for anything else',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, request, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the sign-up embedded on the spring campaign's page, which files
      // its leads under `campaign-x`, and on the partners' page, open only to
      // signed-in partners, which files them under `partner-referral`
      await startServerWithSchema(campaignLandingApp)

      // WHEN: a visitor signs up from the spring campaign's page
      await page.goto('/spring')
      await expect(page.locator('input[name="lead_source"][type="hidden"]')).toHaveValue(
        'campaign-x'
      )
      await page.getByLabel(/email/i).fill('ada@example.com')
      const fromCampaign = page.waitForResponse(
        (r) => r.url().includes('/api/forms/signup/submissions') && r.request().method() === 'POST'
      )
      await page.getByRole('button', { name: /submit/i }).click()

      // THEN: her lead is filed under the campaign the page rendered
      expect((await fromCampaign).status()).toBe(201)
      expect(await storedSourceOf(executeQuery, 'ada@example.com')).toBe('campaign-x')

      // WHEN: a visitor replaces the hidden value with text no page renders
      const spoofed = await postSignup(request, 'mallory@example.com', 'billboard-launch')

      // THEN: the sign-up is accepted, and filed under the default, never her text
      expect(spoofed.status()).toBe(201)
      expect(await storedSourceOf(executeQuery, 'mallory@example.com')).toBe('direct')

      // WHEN: a visitor who is not signed in posts the partners' page value
      const notAPartner = await postSignup(request, 'eve@example.com', 'partner-referral')

      // THEN: that page does not admit her, so its value is not hers to send
      expect(notAPartner.status()).toBe(201)
      expect(await storedSourceOf(executeQuery, 'eve@example.com')).toBe('direct')

      // WHEN: a signed-in partner signs up with the partners' page value
      await createAuthenticatedUser({
        email: 'nora.partner@example.com',
        password: 'SecurePass123!',
        name: 'Nora Lind',
      })
      const partner = await postSignup(request, 'nora.lead@example.com', 'partner-referral')

      // THEN: the page admits her, so her lead is filed under the partners' source
      expect(partner.status()).toBe(201)
      expect(await storedSourceOf(executeQuery, 'nora.lead@example.com')).toBe('partner-referral')
    }
  )

  test(
    'APP-FORMS-366: a hidden relationship with a literal defaultValue, embedded on a record page with $parent.id, links the page record, and an id no page reads is answered as a missing row',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, request, executeQuery }) => {
      // GIVEN: a contacts book whose add-contact form files a new contact under
      // the "Unassigned" company (id 1) unless told otherwise, embedded on each
      // company's page with `$parent.id`
      await startServerWithSchema({
        name: 'contacts-by-company',
        tables: [
          {
            id: 1,
            name: 'companies',
            fields: [{ id: 1, name: 'name', type: 'single-line-text' as const, required: true }],
            permissions: { read: 'all' as const },
          },
          {
            id: 2,
            name: 'contacts',
            fields: [
              { id: 1, name: 'full_name', type: 'single-line-text' as const, required: true },
              {
                id: 2,
                name: 'company',
                type: 'relationship' as const,
                relatedTable: 'companies',
                displayField: 'name',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [
          {
            id: 1,
            name: 'add-contact',
            title: 'Add a contact',
            submitTo: { table: 'contacts' },
            fields: [
              { kind: 'table-field' as const, column: 'full_name', required: true },
              { kind: 'table-field' as const, column: 'company', hidden: true, defaultValue: 1 },
            ],
          },
        ],
        pages: [
          {
            name: 'company-detail',
            path: '/companies/:id',
            dataSource: { table: 'companies', mode: 'single' as const, param: 'id' },
            components: [
              {
                type: 'form' as const,
                formRef: 'add-contact',
                inlinePrefill: { prefill: { company: '$parent.id' } },
              },
            ],
          },
        ],
      })
      await executeQuery(
        "INSERT INTO companies (id, name) VALUES (1, 'Unassigned'), (2, 'Northwind Traders')"
      )

      // WHEN: Northwind's page is opened
      await page.goto('/companies/2')

      // THEN (control): the page renders Northwind's id into the hidden link
      await expect(page.locator('input[name="company"][type="hidden"]')).toHaveValue('2')

      // WHEN: a contact is added from that page
      await page.locator('input[name="full_name"]').fill('Andrew Fuller')
      const fromCompanyPage = page.waitForResponse(
        (r) =>
          r.url().includes('/api/forms/add-contact/submissions') && r.request().method() === 'POST'
      )
      await page.locator('button[type="submit"]').click()

      // THEN: the contact is linked to Northwind, not the default company
      expect((await fromCompanyPage).status()).toBe(201)
      const linked = await executeQuery('SELECT full_name, company FROM contacts')
      expect(linked.rows).toHaveLength(1)
      expect(String(linked.rows[0]?.company)).toBe('2')

      // WHEN: a hand-made request names a company no page reads
      const forged = await request.post('/api/forms/add-contact/submissions', {
        data: { full_name: 'Probe Contact', company: '999' },
      })

      // THEN: it is answered as a company that does not exist, and nothing is stored
      expect(forged.status()).toBe(400)
      const after = await executeQuery('SELECT full_name FROM contacts ORDER BY id')
      expect(after.rows).toEqual([{ full_name: 'Andrew Fuller' }])
    }
  )

  test(
    'APP-FORMS-367: a hidden relationship a page fills from $query links any row the submitter reads when that page admits her, answers a row the row-level rule hides as a missing row, and refuses a non-default id when no such page admits her',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, request, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a client portal, open only to signed-in clients, embedding the
      // request form with `project` filled from `?p=`; the Inbox (the default)
      // and the website relaunch are shared with clients, the due diligence is not
      await startServerWithSchema(clientPortalApp)
      await seedPortalProjects(executeQuery)

      // WHEN (control): a visitor who is not signed in files a request under the default
      const underDefault = await request.post('/api/forms/file-request/submissions', {
        data: { title: 'Where do I send invoices?', project: '1' },
      })

      // THEN: it is accepted, so the form itself takes anonymous requests
      expect(underDefault.status()).toBe(201)

      // WHEN: the same visitor names the website relaunch, a project she could
      // read, but the only page filling the link from the query does not admit her
      const notAdmitted = await request.post('/api/forms/file-request/submissions', {
        data: { title: 'Move the launch date', project: '2' },
      })

      // THEN: it is answered as a project that does not exist, and nothing is stored
      expect(notAdmitted.status()).toBe(400)
      expect(await storedRequests(executeQuery)).toEqual([
        { title: 'Where do I send invoices?', project: '1' },
      ])

      // WHEN: a signed-in client, whom the portal admits, files a request under
      // the website relaunch
      await createAuthenticatedMember({
        email: 'lena.okafor@example.com',
        password: 'ClientPass123!',
        name: 'Lena Okafor',
      })
      const shared = await page.request.post('/api/forms/file-request/submissions', {
        data: { title: 'Add a careers page', project: '2' },
      })

      // THEN: the request is linked to the relaunch, not the Inbox
      expect(shared.status()).toBe(201)
      expect(await storedRequests(executeQuery)).toEqual([
        { title: 'Where do I send invoices?', project: '1' },
        { title: 'Add a careers page', project: '2' },
      ])

      // WHEN (control): she posts a project id that does not exist
      const missing = await page.request.post('/api/forms/file-request/submissions', {
        data: { title: 'Probe', project: '999' },
      })

      // THEN: it is refused as a reference to nothing
      expect(missing.status()).toBe(400)

      // WHEN: she names the internal due diligence, which the row-level rule hides from her
      const hidden = await page.request.post('/api/forms/file-request/submissions', {
        data: { title: 'Share the data room', project: '3' },
      })

      // THEN: the answer is exactly the missing project's, status and body
      expect(hidden.status()).toBe(missing.status())
      expect(await hidden.json()).toEqual(await missing.json())

      // AND: nothing new is stored
      expect(await storedRequests(executeQuery)).toEqual([
        { title: 'Where do I send invoices?', project: '1' },
        { title: 'Add a careers page', project: '2' },
      ])
    }
  )

  test(
    'APP-FORMS-368: a page inlinePrefill of $query.<name> renders the query value into the embedded form, so a hidden field submitted from that page stores it',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the client portal embedding the request form with `project`
      // filled from `?p=`, and a signed-in client
      await startServerWithSchema(clientPortalApp)
      await seedPortalProjects(executeQuery)
      await createAuthenticatedMember({
        email: 'lena.okafor@example.com',
        password: 'ClientPass123!',
        name: 'Lena Okafor',
      })

      // WHEN: she opens the portal for the website relaunch
      await page.goto('/portal?p=2')

      // THEN: the page renders the relaunch's id into the hidden link, not the
      // Inbox default
      await expect(page.locator('input[name="project"][type="hidden"]')).toHaveValue('2')

      // WHEN: she files a request from that page
      await page.locator('input[name="title"]').fill('Add a careers page')
      const fromPortal = page.waitForResponse(
        (r) =>
          r.url().includes('/api/forms/file-request/submissions') && r.request().method() === 'POST'
      )
      await page.locator('button[type="submit"]').click()

      // THEN: the request is linked to the relaunch
      expect((await fromPortal).status()).toBe(201)
      expect(await storedRequests(executeQuery)).toEqual([
        { title: 'Add a careers page', project: '2' },
      ])
    }
  )
})

// ─────────────────────────────────────────────────────────────────────────────
// Browser autofill hints (APP-FORMS-292..294, DEC-411)
//
// Each field carries the hint its TYPE implies (never its name), the author may name
// another, and `off` turns autofill off for one field.
// ─────────────────────────────────────────────────────────────────────────────

/** A studio's newsletter sign-ups: who signed up, and who they invite. */
const subscribersTable = {
  id: 1,
  name: 'subscribers',
  permissions: { create: 'all' as const, read: 'all' as const },
  fields: [
    { id: 1, name: 'name', type: 'single-line-text' as const },
    { id: 2, name: 'email', type: 'email' as const },
    { id: 3, name: 'phone', type: 'phone-number' as const },
    { id: 4, name: 'website', type: 'url' as const },
  ],
}

/**
 * The newsletter sign-up. `name` is bound to a column called `name` and
 * declares no hint: it must get none from its name. The standalone fields
 * mirror the three typed columns. `first_name` and `company` name their hint;
 * `colleague_email` turns autofill off.
 */
const newsletterForm = {
  id: 1,
  name: 'newsletter',
  title: 'Join the newsletter',
  submitTo: { table: 'subscribers', storeSubmission: true },
  fields: [
    { kind: 'table-field' as const, column: 'name', label: 'Display name' },
    { kind: 'table-field' as const, column: 'email', label: 'Email' },
    { kind: 'table-field' as const, column: 'phone', label: 'Phone' },
    { kind: 'table-field' as const, column: 'website', label: 'Website' },
    {
      kind: 'standalone' as const,
      name: 'first_name',
      inputType: 'short-text' as const,
      label: 'First name',
      autocomplete: 'given-name',
    },
    {
      kind: 'standalone' as const,
      name: 'company',
      inputType: 'short-text' as const,
      label: 'Company',
      autocomplete: 'organization',
    },
    {
      kind: 'standalone' as const,
      name: 'work_email',
      inputType: 'email' as const,
      label: 'Work email',
    },
    {
      kind: 'standalone' as const,
      name: 'mobile',
      inputType: 'phone' as const,
      label: 'Mobile',
    },
    {
      kind: 'standalone' as const,
      name: 'portfolio',
      inputType: 'url' as const,
      label: 'Portfolio',
    },
    {
      kind: 'standalone' as const,
      name: 'colleague_email',
      inputType: 'email' as const,
      label: "A colleague's email",
      autocomplete: 'off',
    },
  ],
  onSuccess: { type: 'toast' as const, message: 'Welcome aboard' },
}

const newsletterApp = {
  name: 'studio-mailing-list',
  tables: [subscribersTable],
  forms: [newsletterForm],
  pages: [
    {
      name: 'home',
      path: '/',
      meta: { lang: 'en-US', title: 'Studio', description: 'Our studio' },
      components: [{ type: 'form' as const, formRef: 'newsletter' }],
    },
  ],
}

/** The newsletter sign-up with `autocomplete` set on its work email field. */
const newsletterWithWorkEmailHint = (autocomplete: string) => ({
  ...newsletterApp,
  forms: [
    {
      ...newsletterForm,
      fields: newsletterForm.fields.map((field) =>
        'name' in field && field.name === 'work_email' ? { ...field, autocomplete } : field
      ),
    },
  ],
})

/** The `autocomplete` attribute of the control labelled `label`, or null. */
const hintOf = (page: Page, label: string): Promise<string | null> =>
  page.getByLabel(label, { exact: true }).getAttribute('autocomplete')

test.describe('US-FORMS-PREFILL: browser autofill hints', () => {
  test(
    'APP-FORMS-292: an email, a phone and a link field on a hosted form carry the autofill hint their type implies, standalone or bound to a column, and a text field carries none whatever its name',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the public newsletter sign-up
      await startServerWithSchema(newsletterApp)

      // WHEN: a visitor opens it
      await page.goto('/forms/newsletter')
      await expect(page.getByLabel('Email', { exact: true })).toBeVisible()

      // THEN: the bound email, phone-number and url columns carry their hints
      expect(await hintOf(page, 'Email')).toBe('email')
      expect(await hintOf(page, 'Phone')).toBe('tel')
      expect(await hintOf(page, 'Website')).toBe('url')

      // AND: so do the standalone email, phone and url fields
      expect(await hintOf(page, 'Work email')).toBe('email')
      expect(await hintOf(page, 'Mobile')).toBe('tel')
      expect(await hintOf(page, 'Portfolio')).toBe('url')

      // AND: a text column called `name` gets no hint from its name
      expect(await hintOf(page, 'Display name')).toBeNull()
    }
  )

  test(
    'APP-FORMS-293: autocomplete gives a field the hint the author names, and autocomplete off turns autofill off for that field only, wherever the form is shown',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the newsletter sign-up, on its own page and embedded on the home page
      await startServerWithSchema(newsletterApp)

      for (const path of ['/forms/newsletter', '/']) {
        // WHEN: a visitor opens the form there
        await page.goto(path)
        await expect(page.getByLabel('First name', { exact: true }), path).toBeVisible()

        // THEN: the named hints are written as declared
        expect(await hintOf(page, 'First name'), path).toBe('given-name')
        expect(await hintOf(page, 'Company'), path).toBe('organization')

        // AND: the colleague's address is never filled with her own
        expect(await hintOf(page, "A colleague's email"), path).toBe('off')

        // AND (control): her own work email keeps its derived hint
        expect(await hintOf(page, 'Work email'), path).toBe('email')
      }
    }
  )

  test(
    'APP-FORMS-294: an autocomplete value that is not an autofill detail of the HTML standard is refused when the config is loaded, naming the form, the field and the value',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the newsletter sign-up with a misspelt hint on its work email
      // WHEN/THEN: `e-mail` is refused, naming the form and the field by name —
      // not by their positions — and the value (the app's own name carries
      // neither word, so the match cannot come from the boot banner)
      await expect(startServerWithSchema(newsletterWithWorkEmailHint('e-mail'))).rejects.toThrow(
        /newsletter[\s\S]*work_email|work_email[\s\S]*newsletter/
      )
      await expect(startServerWithSchema(newsletterWithWorkEmailHint('e-mail'))).rejects.toThrow(
        /e-mail/
      )

      // AND: a detail in the wrong order is refused too
      await expect(
        startServerWithSchema(newsletterWithWorkEmailHint('email work'))
      ).rejects.toThrow(/email work/)

      // AND (control): a full standard detail is accepted
      await startServerWithSchema(newsletterWithWorkEmailHint('section-team work email'))
    }
  )
})

// ── A relationship default named by what the row is ───────────
//
// A related row's id is minted by the database, different in every environment and
// changed by a re-seed, so a "Log time" form that starts on the product named "Temps"
// cannot hard-code it. `{ lookup: { table, where } }` names the row by a stable
// attribute and is found on the server each time the form is served.

/** A lookup default: the related row meeting one condition. */
type LookupDefault = {
  readonly lookup: {
    readonly table: string
    readonly where: {
      readonly field: string
      readonly operator: 'eq'
      readonly value: string | number
    }
  }
}

const timesheetApp = (defaultValue?: LookupDefault) => ({
  name: 'timesheet',
  tables: [
    {
      id: 30,
      name: 'products',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const, required: true }],
      permissions: { read: 'all' as const },
    },
    {
      id: 31,
      name: 'time_entries',
      fields: [
        { id: 1, name: 'hours', type: 'decimal' as const, required: true },
        {
          id: 2,
          name: 'product',
          type: 'relationship' as const,
          relatedTable: 'products',
          relationType: 'many-to-one' as const,
          displayField: 'name',
        },
      ],
      permissions: { read: 'all' as const },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'log-time',
      title: 'Log time',
      submitTo: { table: 'time_entries' },
      fields: [
        { kind: 'table-field' as const, column: 'hours', required: true },
        { kind: 'table-field' as const, column: 'product', defaultValue },
      ],
    },
  ],
})

/** Ids from 100, and "Temps" not first, so neither an id guess nor the first row passes. */
const PRODUCTS =
  "INSERT INTO products (id, name) VALUES (100, 'Conseil'), (101, 'Formation'), (102, 'Temps')"

const TEMPS_LOOKUP = {
  lookup: { table: 'products', where: { field: 'name', operator: 'eq', value: 'Temps' } },
} as const

test.describe('US-FORMS-PREFILL: a relationship default found by a lookup', () => {
  test(
    'APP-FORMS-335: a relationship field whose defaultValue is a lookup starts on the row meeting the condition, and the record saves that row',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a "Log time" form whose product starts on the product named
      // "Temps", which is the third product, with id 102
      await startServerWithSchema(timesheetApp(TEMPS_LOOKUP))
      await executeQuery(PRODUCTS)

      // WHEN: a person opens the form
      await page.goto('/forms/log-time')

      // THEN: the product select arrives on "Temps"
      await expect(choiceValue(page, 'product')).toHaveValue('102')
      await expect(choiceTrigger(page, 'product')).toHaveText(/Temps/)

      // WHEN: she logs two hours without touching the product, and submits
      await page.locator('input[name="hours"]').fill('2')
      const [response] = await Promise.all([
        page.waitForResponse(
          (r) =>
            r.url().includes('/api/forms/log-time/submissions') && r.request().method() === 'POST'
        ),
        page.getByRole('button', { name: /submit/i }).click(),
      ])
      expect(response.ok()).toBe(true)

      // THEN: the time entry is saved against "Temps"
      const saved = await executeQuery('SELECT product FROM time_entries')
      expect(
        (saved.rows as ReadonlyArray<{ product: number | string }>).map((r) => Number(r.product))
      ).toEqual([102])
    }
  )

  test(
    'APP-FORMS-336: a lookup default follows the data — a renamed row is found on the next load, and no matching row leaves the field empty without failing the form',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the "Log time" form, and no product named "Temps" yet
      await startServerWithSchema(timesheetApp(TEMPS_LOOKUP))
      await executeQuery(
        "INSERT INTO products (id, name) VALUES (100, 'Conseil'), (101, 'Formation'), (102, 'Temps passé')"
      )

      // WHEN: a person opens the form
      await page.goto('/forms/log-time')

      // THEN: the form is served, with the product on its empty choice
      const product = choiceValue(page, 'product')
      await expect(choiceTrigger(page, 'product')).toBeVisible()
      await expect(product).toHaveValue('')

      // WHEN: an admin renames the product to "Temps" — a row change, no redeploy
      await executeQuery("UPDATE products SET name = 'Temps' WHERE id = 102")
      await page.reload()

      // THEN: the form now starts on it
      await expect(product).toHaveValue('102')
    }
  )

  test(
    'APP-FORMS-337: a lookup default is refused when the configuration is read if its column is not a relationship or its table is not the related one, naming the field',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: a lookup naming a table the product column does not point at
      // THEN: refused at boot, naming the field and the table it should name
      await expect(
        startServerWithSchema(
          timesheetApp({
            lookup: { table: 'time_entries', where: { field: 'hours', operator: 'eq', value: 1 } },
          })
        )
      ).rejects.toThrow(/product.*lookup.*products/)

      // GIVEN/WHEN: a lookup on the hours column, which is not a relationship
      // THEN: refused at boot, naming the field
      const onHours = timesheetApp(undefined)
      await expect(
        startServerWithSchema({
          ...onHours,
          forms: [
            {
              ...onHours.forms[0]!,
              fields: [
                { kind: 'table-field' as const, column: 'hours', defaultValue: TEMPS_LOOKUP },
                { kind: 'table-field' as const, column: 'product' },
              ],
            },
          ],
        })
      ).rejects.toThrow(/hours.*lookup.*relationship/)

      // AND (control): the same lookup on the product column boots
      await startServerWithSchema(timesheetApp(TEMPS_LOOKUP))
    }
  )

  test(
    'APP-FORMS-346: a datetime field defaulting to $now opens on the render time, written as a datetime-local value in the field time zone, and submitting it unchanged stores that minute',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a public feedback-entry form whose `received_at` (Paris time)
      // defaults to `$now`
      await startServerWithSchema(answersApp({ received_at: '$now' }))

      // WHEN: the form is opened
      const before = Date.now()
      await page.goto('/forms/new-answer')
      const after = Date.now()

      // THEN: the input holds a `datetime-local` value — no zone suffix, no
      // seconds — reading the render time on Paris clocks
      const input = page.locator('input[name="received_at"]')
      const shown = await input.inputValue()
      expect(shown).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/)
      expect([parisMinute(before), parisMinute(after)]).toContain(shown)

      // WHEN: the visitor submits without touching it
      await page.locator('input[name="label"]').fill('Printer feedback')
      const submitted = page.waitForResponse(
        (r) =>
          r.url().includes('/api/forms/new-answer/submissions') && r.request().method() === 'POST'
      )
      await page.locator('button[type="submit"]').click()
      expect((await submitted).status()).toBe(201)

      // THEN: the stored instant is the minute that was shown, read in Paris
      const { rows } = await executeQuery(
        `SELECT received_at FROM answers WHERE label = 'Printer feedback'`
      )
      expect(parisMinute(instantOf(rows[0]?.received_at).getTime())).toBe(shown)
    }
  )

  test(
    'APP-FORMS-347: a prefilled datetime is shown at its own instant offset in the field time zone, whatever today offset is, and submitting it unchanged stores the same instant',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a form prefilling one winter and one summer instant into two
      // Paris-time fields — one of them is always on the other side of a
      // daylight-saving change from the day the spec runs
      await startServerWithSchema(
        answersApp({ received_at: '2026-11-04T09:00:00Z', followed_up_at: '2027-07-05T09:00:00Z' })
      )

      // WHEN: the form is opened
      await page.goto('/forms/new-answer')

      // THEN: each shows its own Paris wall-clock time: 10:00 on winter time,
      // 11:00 on summer time — never both at today's offset
      await expect(page.locator('input[name="received_at"]')).toHaveValue('2026-11-04T10:00')
      await expect(page.locator('input[name="followed_up_at"]')).toHaveValue('2027-07-05T11:00')

      // WHEN: the form is submitted unchanged
      await page.locator('input[name="label"]').fill('Badge reader feedback')
      const submitted = page.waitForResponse(
        (r) =>
          r.url().includes('/api/forms/new-answer/submissions') && r.request().method() === 'POST'
      )
      await page.locator('button[type="submit"]').click()
      expect((await submitted).status()).toBe(201)

      // THEN: the stored instants are the prefilled ones, not moved by an hour
      const { rows } = await executeQuery(
        `SELECT received_at, followed_up_at FROM answers WHERE label = 'Badge reader feedback'`
      )
      expect(instantOf(rows[0]?.received_at).toISOString()).toBe('2026-11-04T09:00:00.000Z')
      expect(instantOf(rows[0]?.followed_up_at).toISOString()).toBe('2027-07-05T09:00:00.000Z')
    }
  )

  test(
    'APP-FORMS-353: a date and time the visitor types is stored as the instant it means in the field time zone, in winter and in summer, and as UTC in a field with no zone; an automation started by the submission reads it as an instant in UTC',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a public booking form with two Paris-time fields and one with no
      // zone of its own, on an app that sets no SOVRIUM_TIMEZONE — on each engine
      // WHEN: the visitor types 10:00 in each field and submits
      // THEN: Paris 10:00 is stored as 09:00Z in November and 08:00Z in July,
      // the zoneless field as 10:00Z, and the automation's copy ends in Z
      await expectTypedReadingsStoredAsInstants({ page, startServerWithSchema, executeQuery })
    }
  )
})

/**
 * A public room-booking form: the start and end are read on Paris clocks, the
 * check-in on no clock of its own, and an automation started by each booking
 * copies the start, as it receives it, into a text column.
 */
const roomBookingApp = {
  name: 'room-booking-app',
  tables: [
    {
      id: 1,
      name: 'bookings',
      fields: [
        { id: 1, name: 'label', type: 'single-line-text' as const },
        { id: 2, name: 'starts_at', type: 'datetime' as const, timeZone: 'Europe/Paris' },
        { id: 3, name: 'ends_at', type: 'datetime' as const, timeZone: 'Europe/Paris' },
        { id: 4, name: 'checked_in_at', type: 'datetime' as const },
        { id: 5, name: 'start_as_received', type: 'single-line-text' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  forms: [
    {
      id: 1,
      name: 'book-room',
      title: 'Book the meeting room',
      access: { require: 'all' as const },
      submitTo: { table: 'bookings' },
      fields: [
        { kind: 'table-field' as const, column: 'label', label: 'Label' },
        { kind: 'table-field' as const, column: 'starts_at', label: 'Starts at' },
        { kind: 'table-field' as const, column: 'ends_at', label: 'Ends at' },
        { kind: 'table-field' as const, column: 'checked_in_at', label: 'Checked in at' },
      ],
    },
  ],
  automations: [
    {
      name: 'copy-booking-start',
      trigger: { type: 'record' as const, table: 'bookings', events: ['create' as const] },
      actions: [
        {
          name: 'copyStart',
          type: 'record' as const,
          operator: 'update' as const,
          props: {
            table: 'bookings',
            data: { start_as_received: '{{trigger.data.record.starts_at}}' },
            filter: {
              conditions: [
                { field: 'id', operator: 'equals', value: '{{trigger.data.record.id}}' },
              ],
            },
          },
        },
      ],
    },
  ],
}

/** A stored date-and-time, as its ISO instant in UTC, whatever text the engine returns. */
const instant = (value: unknown): string => instantOf(value).toISOString()

/** APP-FORMS-353 */
async function expectTypedReadingsStoredAsInstants({
  page,
  startServerWithSchema,
  executeQuery,
}: {
  readonly page: Page
  readonly startServerWithSchema: (
    app: typeof roomBookingApp,
    options: Record<string, unknown>
  ) => Promise<unknown>
  readonly executeQuery: (sql: string) => Promise<{ rows: Record<string, unknown>[] }>
}): Promise<void> {
  for (const dialect of ['postgres', 'sqlite'] as const) {
    // GIVEN: the booking form on this engine (SQLite boots its own server)
    await startServerWithSchema(roomBookingApp, {
      freshDatabase: true,
      databaseEngine: dialect,
      ...(dialect === 'sqlite' && { mode: 'spawn' }),
    })

    // WHEN: the visitor types a winter start, a summer end and a check-in, all
    // at 10:00 on the wall clock, and submits
    await page.goto('/forms/book-room')
    await page.locator('input[name="label"]').fill('Quarterly review')
    await page.locator('input[name="starts_at"]').fill('2026-11-04T10:00')
    await page.locator('input[name="ends_at"]').fill('2026-07-04T10:00')
    await page.locator('input[name="checked_in_at"]').fill('2026-11-04T10:00')
    const submitted = page.waitForResponse(
      (r) => r.url().includes('/api/forms/book-room/submissions') && r.request().method() === 'POST'
    )
    await page.locator('button[type="submit"]').click()
    expect((await submitted).status(), dialect).toBe(201)

    // THEN: Paris 10:00 is 09:00 UTC in November and 08:00 UTC in July, and the
    // field with no zone (none set for the app either) stores 10:00 UTC
    const { rows } = await executeQuery(
      `SELECT starts_at, ends_at, checked_in_at FROM bookings WHERE label = 'Quarterly review'`
    )
    expect(
      {
        starts_at: instant(rows[0]?.starts_at),
        ends_at: instant(rows[0]?.ends_at),
        checked_in_at: instant(rows[0]?.checked_in_at),
      },
      dialect
    ).toEqual({
      starts_at: '2026-11-04T09:00:00.000Z',
      ends_at: '2026-07-04T08:00:00.000Z',
      checked_in_at: '2026-11-04T10:00:00.000Z',
    })

    // AND: the automation the submission started received the start as an
    // ISO instant in UTC
    await expect
      .poll(
        async () =>
          (
            await executeQuery(
              `SELECT start_as_received FROM bookings WHERE label = 'Quarterly review'`
            )
          ).rows[0]?.start_as_received,
        { message: dialect }
      )
      .toMatch(/^2026-11-04T09:00:00(\.000)?Z$/)
  }
}

/** The minute `epochMs` reads on Paris clocks, as a `datetime-local` value. */
const parisMinute = (epochMs: number): string => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Paris',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(epochMs))
  const part = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((p) => p.type === type)?.value ?? ''
  return `${part('year')}-${part('month')}-${part('day')}T${part('hour')}:${part('minute')}`
}

/**
 * A public feedback-entry form over two Paris-time datetime columns, each
 * field's `defaultValue` taken from `defaults`.
 */
const answersApp = (defaults: {
  readonly received_at: string
  readonly followed_up_at?: string
}) => ({
  name: 'answers-app',
  tables: [
    {
      id: 1,
      name: 'answers',
      fields: [
        { id: 1, name: 'label', type: 'single-line-text' as const },
        { id: 2, name: 'received_at', type: 'datetime' as const, timeZone: 'Europe/Paris' },
        { id: 3, name: 'followed_up_at', type: 'datetime' as const, timeZone: 'Europe/Paris' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  forms: [
    {
      id: 1,
      name: 'new-answer',
      title: 'New answer',
      access: { require: 'all' as const },
      submitTo: { table: 'answers' },
      fields: [
        { kind: 'table-field' as const, column: 'label', label: 'Label' },
        {
          kind: 'table-field' as const,
          column: 'received_at',
          label: 'Received at',
          defaultValue: defaults.received_at,
        },
        {
          kind: 'table-field' as const,
          column: 'followed_up_at',
          label: 'Followed up at',
          ...(defaults.followed_up_at === undefined
            ? {}
            : { defaultValue: defaults.followed_up_at }),
        },
      ],
    },
  ],
})

// ─────────────────────────────────────────────────────────────────────────────
// A hidden default filled from a translatable column (APP-FORMS-380)
//
// An article page renders its title in the page's language into the embedded form's
// hidden `via_title`, and the submission keeps it: the re-check accepts a title any
// language of the article holds.
// ─────────────────────────────────────────────────────────────────────────────

/** A bilingual journal: each article page embeds the sign-up, filed under the article it came from. */
const bilingualJournalApp = {
  name: 'bilingual-journal',
  languages: {
    default: 'fr',
    supported: [
      { code: 'fr', locale: 'fr-FR', label: 'Français' },
      { code: 'en', locale: 'en-US', label: 'English' },
    ],
  },
  tables: [
    {
      id: 1,
      name: 'articles',
      permissions: { read: 'all' as const },
      fields: [
        { id: 1, name: 'slug', type: 'single-line-text' as const, translatable: true },
        { id: 2, name: 'title', type: 'single-line-text' as const, translatable: true },
        { id: 3, name: 'code', type: 'single-line-text' as const },
      ],
    },
    {
      id: 2,
      name: 'signups',
      fields: [
        { id: 1, name: 'email', type: 'email' as const, required: true },
        { id: 2, name: 'via_title', type: 'single-line-text' as const },
        { id: 3, name: 'via_code', type: 'single-line-text' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  forms: [
    {
      id: 1,
      name: 'signup',
      title: 'Sign up',
      submitTo: { table: 'signups' },
      fields: [
        { kind: 'table-field' as const, column: 'email', required: true },
        { kind: 'table-field' as const, column: 'via_title', hidden: true, defaultValue: 'none' },
        { kind: 'table-field' as const, column: 'via_code', hidden: true, defaultValue: 'none' },
      ],
    },
  ],
  pages: [
    {
      name: 'article',
      path: { fr: '/articles/:slug', en: '/posts/:slug' },
      access: 'all' as const,
      collection: { table: 'articles', slugField: 'slug' },
      components: [
        {
          type: 'form' as const,
          formRef: 'signup',
          inlinePrefill: {
            prefill: { via_title: '$record.title', via_code: '$record.code' },
            lockPrefill: true,
          },
        },
      ],
    },
  ],
}

test.describe('US-FORMS-PREFILL: a hidden default filled from a translatable column', () => {
  test(
    'APP-FORMS-380: a hidden field with a defaultValue, filled by inlinePrefill from a translatable column, stores the value its page rendered in its own language',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, request, executeQuery }) => {
      // GIVEN: the bilingual journal and one article, « Bonjour » in French and « Hello » in English
      await startServerWithSchema(bilingualJournalApp)
      await executeQuery(
        `INSERT INTO articles (slug, title, code)
         VALUES ('{"fr":"bonjour","en":"hello"}', '{"fr":"Bonjour","en":"Hello"}', 'ABC')`
      )

      // WHEN: a reader of the English article signs up from it
      await page.goto('/en/posts/hello')
      await expect(page.locator('input[name="via_title"][type="hidden"]')).toHaveValue('Hello')
      await page.locator('input[name="email"]').fill('grace@example.com')
      const fromEnglish = page.waitForResponse(
        (r) => r.url().includes('/api/forms/signup/submissions') && r.request().method() === 'POST'
      )
      await page.locator('button[type="submit"]').click()
      expect((await fromEnglish).status()).toBe(201)

      // WHEN: a reader of the French article signs up from it
      await page.goto('/fr/articles/bonjour')
      await expect(page.locator('input[name="via_title"][type="hidden"]')).toHaveValue('Bonjour')
      await page.locator('input[name="email"]').fill('camille@example.com')
      const fromFrench = page.waitForResponse(
        (r) => r.url().includes('/api/forms/signup/submissions') && r.request().method() === 'POST'
      )
      await page.locator('button[type="submit"]').click()
      expect((await fromFrench).status()).toBe(201)

      // WHEN: a script posts a title no language of the article holds
      const spoofed = await request.post('/api/forms/signup/submissions?surface=embed&lang=en-US', {
        data: { email: 'mallory@example.com', via_title: 'Free gift', via_code: 'ABC' },
      })
      expect(spoofed.status()).toBe(201)

      // THEN: each sign-up keeps the title its page rendered, exactly as the
      // untranslated code is kept, and the spoofed one stores the default
      const { rows } = await executeQuery(
        'SELECT email, via_title, via_code FROM signups ORDER BY email'
      )
      expect(rows).toEqual([
        { email: 'camille@example.com', via_title: 'Bonjour', via_code: 'ABC' },
        { email: 'grace@example.com', via_title: 'Hello', via_code: 'ABC' },
        { email: 'mallory@example.com', via_title: 'none', via_code: 'ABC' },
      ])
    }
  )
})

// ── $query prefill on a step that is not the first ───────────────────────────
//
// A multi-step form resolves its `$query` prefill on every step. Each later step is
// fetched by the browser with the page's query string, so a link carrying the answers
// of a seven-step quote ("Modifier mes réponses") refills them all.

/** A two-step request form prefilled from the link it was opened with. */
const prefilledStepsApp = {
  name: 'prefilled-steps-app',
  tables: [
    {
      id: 1,
      name: 'requests',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'color',
          type: 'single-select' as const,
          options: [
            { value: 'red', label: 'Red' },
            { value: 'blue', label: 'Blue' },
          ],
        },
        {
          id: 3,
          name: 'size',
          type: 'single-select' as const,
          options: [
            { value: 's', label: 'Small' },
            { value: 'l', label: 'Large' },
          ],
        },
        { id: 4, name: 'note', type: 'single-line-text' as const },
        { id: 5, name: 'urgent', type: 'checkbox' as const, default: false },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  forms: [
    {
      id: 1,
      name: 'request',
      title: 'Request',
      layout: 'multi-step' as const,
      access: { require: 'all' as const },
      submitTo: { table: 'requests' },
      prefill: {
        name: '$query.name',
        color: '$query.color',
        size: '$query.size',
        note: '$query.note',
        urgent: '$query.urgent',
      },
      fields: [
        { kind: 'table-field' as const, column: 'name', label: 'Name' },
        { kind: 'table-field' as const, column: 'color', label: 'Color' },
        { kind: 'table-field' as const, column: 'size', label: 'Size' },
        { kind: 'table-field' as const, column: 'note', label: 'Note' },
        { kind: 'table-field' as const, column: 'urgent', label: 'Urgent' },
      ],
      steps: [
        { id: 'one', title: 'One', fields: ['name', 'color'] },
        { id: 'two', title: 'Two', fields: ['size', 'note', 'urgent'] },
      ],
    },
  ],
}

const PREFILLED_LINK = '/forms/request?name=Ann&color=blue&size=l&note=hello&urgent=true'

test.describe('US-FORMS-PREFILL: $query prefill on every step of a multi-step form', () => {
  test(
    'APP-FORMS-402: a $query prefill of a select, a text and a checkbox on the second step of a multi-step form shows the link’s values there, and they are filed',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the two-step request form, opened from a link carrying every answer
      await startServerWithSchema(prefilledStepsApp)
      await page.goto(PREFILLED_LINK)

      // THEN (control): the first step shows the link's name and colour
      await expect(page.getByLabel('Name')).toHaveValue('Ann')
      await expect(page.getByRole('combobox', { name: 'Color' })).toContainText('Blue')

      // WHEN: the visitor moves on to the second step
      await page.getByRole('button', { name: 'Next' }).click()

      // THEN: the second step shows the link's size, note and urgency
      await expect(page.getByRole('combobox', { name: 'Size' })).toContainText('Large')
      await expect(page.getByLabel('Note')).toHaveValue('hello')
      await expect(page.getByLabel('Urgent')).toBeChecked()

      // WHEN: the visitor files the form as it stands
      await page.locator('form button[type="submit"]').click()

      // THEN: the request holds every value the link carried
      await expect
        .poll(async () => {
          const { rows } = await executeQuery(
            'SELECT name, color, size, note, urgent FROM requests'
          )
          return rows
        })
        .toEqual([{ name: 'Ann', color: 'blue', size: 'l', note: 'hello', urgent: true }])
    }
  )

  test(
    'APP-FORMS-403: an answer the visitor changes on a prefilled later step is kept over the link’s value after Previous and Next, and is the one filed',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the two-step request form, opened from the link and walked to step 2
      await startServerWithSchema(prefilledStepsApp)
      await page.goto(PREFILLED_LINK)
      await page.getByRole('button', { name: 'Next' }).click()
      await expect(page.getByLabel('Note')).toHaveValue('hello')

      // WHEN: the visitor rewrites the note, goes back to step 1, then returns
      await page.getByLabel('Note').fill('Delivery after 5 pm')
      await page.getByRole('button', { name: 'Previous' }).click()
      await expect(page.getByLabel('Name')).toHaveValue('Ann')
      await page.getByRole('button', { name: 'Next' }).click()

      // THEN: her own note is shown, not the link's
      await expect(page.getByLabel('Note')).toHaveValue('Delivery after 5 pm')

      // WHEN: she files the form
      await page.locator('form button[type="submit"]').click()

      // THEN: her note is the one filed, beside the link's other answers
      await expect
        .poll(async () => {
          const { rows } = await executeQuery('SELECT name, size, note FROM requests')
          return rows
        })
        .toEqual([{ name: 'Ann', size: 'l', note: 'Delivery after 5 pm' }])
    }
  )
})

/**
 * The call log as two steps (APP-FORMS-420): the hidden `logged_by`, filled
 * by `prefill` from the signed-in user, sits on the SECOND step, beside the
 * call's details, rather than on the first step it does not belong with.
 */
const stepCallLogApp = {
  name: 'call-log-steps',
  auth: authConfig,
  tables: [
    {
      id: 1,
      name: 'calls',
      fields: [
        { id: 1, name: 'summary', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'details', type: 'long-text' as const },
        { id: 3, name: 'logged_by', type: 'user' as const },
      ],
      permissions: { read: ['admin'] },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'log-call',
      title: 'Log a call',
      access: { require: 'authenticated' as const },
      submitTo: { table: 'calls' },
      layout: 'multi-step' as const,
      prefill: { logged_by: '$user.id' },
      fields: [
        { kind: 'table-field' as const, column: 'summary', label: 'Summary', required: true },
        { kind: 'table-field' as const, column: 'details', label: 'Details' },
        { kind: 'table-field' as const, column: 'logged_by', hidden: true },
      ],
      steps: [
        { id: 'call', title: 'The call', fields: ['summary'] },
        { id: 'details', title: 'Details', fields: ['details', 'logged_by'] },
      ],
      onSuccess: { type: 'message' as const, message: 'Call logged' },
    },
  ],
}

test.describe('US-FORMS-PREFILL: a prefilled hidden field on a later step', () => {
  test(
    'APP-FORMS-420: a hidden field filled by prefill on a step after the first is rendered on that step and filed with the submission',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: the two-step call log, its hidden logged_by on the second step, read by a signed-in member
      await startServerWithSchema(stepCallLogApp)
      const { user } = await createAuthenticatedMember({ email: 'yasmine.haddad@example.com' })
      await page.goto('/forms/log-call')

      // WHEN: she logs a call through both steps
      await page.getByLabel('Summary').fill('Supplier called about the late flour delivery')
      await page.getByRole('button', { name: 'Next' }).click()
      await expect(page.getByLabel('Details')).toBeVisible()

      // THEN: the second step carries the hidden logged_by, filled with her id
      await expect(page.locator('input[type="hidden"][name="logged_by"]')).toHaveValue(
        String(user.id)
      )

      // WHEN: she sends the form
      await page.getByLabel('Details').fill('Delivery moved to Thursday morning')
      await page.locator('form button[type="submit"]').click()
      await expect(page.getByText('Call logged')).toBeVisible()

      // THEN: the call is filed as hers
      await expect
        .poll(async () => (await executeQuery('SELECT logged_by FROM calls')).rows)
        .toEqual([{ logged_by: String(user.id) }])
    }
  )
})

// ── A record or an earlier submission fetched for a signed-in respondent ──
//
// DEC-1479: a record or an earlier submission fetched for a signed-in respondent.

/** The pottery club's members, each readable by any signed-in account. */
const membersTable = (extra: Readonly<Record<string, unknown>> = {}) => ({
  id: 1,
  name: 'members',
  fields: [
    { id: 1, name: 'email', type: 'email' as const, required: true },
    { id: 2, name: 'phone', type: 'single-line-text' as const },
    { id: 3, name: 'company_name', type: 'single-line-text' as const },
    { id: 4, name: 'tier', type: 'single-line-text' as const },
  ],
  permissions: { read: 'authenticated' as const, create: ['admin'], update: ['admin'] },
  ...extra,
})

/** The club's event sign-ups, one per submission. */
const signupsTable = {
  id: 2,
  name: 'event_signups',
  fields: [
    { id: 1, name: 'event_name', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'phone', type: 'single-line-text' as const },
    {
      id: 3,
      name: 'company',
      type: 'single-select' as const,
      options: ['Kiln Works', 'Glaze Studio'],
    },
    { id: 4, name: 'diet', type: 'single-line-text' as const },
    { id: 5, name: 'tier', type: 'single-line-text' as const },
  ],
  permissions: { read: ['admin'], create: 'authenticated' as const },
}

type PrefetchFormEncoded = NonNullable<AppEncoded['forms']>[number]

const eventSignupApp = (
  prefetch: NonNullable<PrefetchFormEncoded['prefetch']> = {
    record: {
      table: 'members',
      match: { email: '$user.email' },
      fields: { phone: 'phone', company: 'company_name' },
    },
  },
  extra: Partial<PrefetchFormEncoded> = {},
  members: ReturnType<typeof membersTable> = membersTable()
): AppEncoded => ({
  name: 'pottery-club',
  auth: authConfig,
  tables: [members, signupsTable],
  forms: [
    {
      id: 1,
      name: 'event-signup',
      title: 'Sign up for an event',
      access: { require: 'authenticated' as const },
      submitTo: { table: 'event_signups' },
      prefetch,
      fields: [
        { kind: 'table-field' as const, column: 'event_name', label: 'Event' },
        { kind: 'table-field' as const, column: 'phone', label: 'Phone' },
        { kind: 'table-field' as const, column: 'company', label: 'Company' },
        { kind: 'table-field' as const, column: 'diet', label: 'Dietary needs' },
      ],
      onSuccess: { type: 'message' as const, message: 'You are signed up.' },
      ...extra,
    },
  ],
})

const seedMember = (
  executeQuery: ExecuteQueryFn,
  member: {
    readonly email: string
    readonly phone: string
    readonly company: string
    readonly tier?: string
  }
) =>
  executeQuery('INSERT INTO members (email, phone, company_name, tier) VALUES ($1, $2, $3, $4)', [
    member.email,
    member.phone,
    member.company,
    member.tier ?? 'standard',
  ])

const earlierApp = () =>
  eventSignupApp({ earlierSubmission: { limit: 5, labelField: 'event_name' } })

const signUpFor = (request: APIRequestContext, event: string, diet: string) =>
  request.post('/api/forms/event-signup/submissions', {
    data: { event_name: event, phone: '+33 6 39 98 56 78', company: 'Kiln Works', diet },
  })

test.describe('US-FORMS-PREFILL: a record or an earlier submission fetched for a signed-in respondent', () => {
  test(
    'APP-FORMS-PREFETCH-001: a signed-in member finds her phone and company filled from her own row; she changes the phone and sends, a new record holds her answers and her row is unchanged',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the club's sign-up form, prefetching the member's row by her email
      await startServerWithSchema(eventSignupApp(), { freshDatabase: true })
      await seedMember(executeQuery, {
        email: 'amara@kiln.example',
        phone: '+33 6 39 98 33 44',
        company: 'Kiln Works',
      })
      await createAuthenticatedUser({ email: 'amara@kiln.example', name: 'Amara Okafor' })

      // WHEN: she opens the form
      await page.goto('/forms/event-signup')

      // THEN: her phone and company are filled from her row
      await expect(page.getByRole('textbox', { name: 'Phone' })).toHaveValue('+33 6 39 98 33 44')
      await expect(choiceTrigger(page, 'company')).toContainText('Kiln Works')

      // WHEN: she changes the phone and sends
      await page.getByRole('textbox', { name: 'Event' }).fill('Spring Fair')
      await page.getByRole('textbox', { name: 'Phone' }).fill('+33 6 39 98 77 66')
      await page.getByRole('button', { name: 'Submit' }).click()
      await expect(page.getByText('You are signed up.')).toBeVisible()

      // THEN: the sign-up holds her answers, and her member row is unchanged
      expect(
        (await executeQuery('SELECT event_name, phone, company FROM event_signups')).rows
      ).toEqual([{ event_name: 'Spring Fair', phone: '+33 6 39 98 77 66', company: 'Kiln Works' }])
      expect((await executeQuery('SELECT phone FROM members')).rows).toEqual([
        { phone: '+33 6 39 98 33 44' },
      ])
    }
  )

  test(
    'APP-FORMS-PREFETCH-002: a member with no matching row, and one matching two rows, get the questions empty with no sentence, and a page carrying a fetched value is private, no-store',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the form, Noah listed twice, Leo not at all, Amara once
      await startServerWithSchema(eventSignupApp(), { freshDatabase: true })
      await seedMember(executeQuery, {
        email: 'noah@glaze.example',
        phone: '+33 6 39 98 00 01',
        company: 'Glaze Studio',
      })
      await seedMember(executeQuery, {
        email: 'noah@glaze.example',
        phone: '+33 6 39 98 00 02',
        company: 'Kiln Works',
      })
      await seedMember(executeQuery, {
        email: 'amara@kiln.example',
        phone: '+33 6 39 98 33 44',
        company: 'Kiln Works',
      })

      // WHEN: Leo, then Noah, open the form
      // THEN: each finds the phone empty, and neither page says why
      for (const email of ['leo@kiln.example', 'noah@glaze.example']) {
        await createAuthenticatedUser({ email, name: email.split('@')[0] })
        await page.goto('/forms/event-signup')
        await expect(page.getByRole('textbox', { name: 'Phone' })).toHaveValue('')
        await expect(page.getByText(/not found|no record|several/i)).toHaveCount(0)
      }

      // WHEN: Amara reads the form page
      await createAuthenticatedUser({ email: 'amara@kiln.example', name: 'Amara Okafor' })
      const served = await page.request.get('/forms/event-signup')

      // THEN: the page carrying her phone is private and not stored
      expect(await served.text()).toContain('+33 6 39 98 33 44')
      expect(served.headers()['cache-control']).toBe('private, no-store')
    }
  )

  test(
    'APP-FORMS-PREFETCH-003: a value the question does not offer is left out, a value holding markup is written as text, and a hidden question filled by the prefetch accepts only the value fetched for the sender',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the form also filling a hidden tier from the member's row
      await startServerWithSchema(
        eventSignupApp(
          {
            record: {
              table: 'members',
              match: { email: '$user.email' },
              fields: { phone: 'phone', company: 'company_name', tier: 'tier' },
            },
          },
          {
            fields: [
              { kind: 'table-field' as const, column: 'event_name', label: 'Event' },
              { kind: 'table-field' as const, column: 'phone', label: 'Phone' },
              { kind: 'table-field' as const, column: 'company', label: 'Company' },
              { kind: 'table-field' as const, column: 'tier', hidden: true },
            ],
          }
        ),
        { freshDatabase: true }
      )
      await seedMember(executeQuery, {
        email: 'amara@kiln.example',
        phone: '<b>+33</b><img src=x onerror="window.__pwned=1">',
        company: 'Weaving Collective',
        tier: 'founding',
      })
      await createAuthenticatedUser({ email: 'amara@kiln.example', name: 'Amara Okafor' })

      // WHEN: she opens the form
      await page.goto('/forms/event-signup')

      // THEN: the phone holds her text as written, no element of it exists, and the company is left empty
      await expect(page.getByRole('textbox', { name: 'Phone' })).toHaveValue(
        '<b>+33</b><img src=x onerror="window.__pwned=1">'
      )
      await expect(page.locator('main b, main img[src="x"]')).toHaveCount(0)
      expect(await page.evaluate(() => (window as { __pwned?: number }).__pwned)).toBeUndefined()
      await expect(choiceTrigger(page, 'company')).not.toContainText('Weaving Collective')

      // WHEN: she sends a tier other than the one fetched for her
      const forged = await page.request.post('/api/forms/event-signup/submissions', {
        data: { event_name: 'Spring Fair', phone: '+33 6 39 98 33 44', tier: 'staff' },
      })

      // THEN: it is refused and nothing is stored; the fetched tier is accepted
      expect(forged.status()).toBe(400)
      expect(
        Number((await executeQuery('SELECT count(*) AS n FROM event_signups')).rows[0]?.n)
      ).toBe(0)
      const honest = await page.request.post('/api/forms/event-signup/submissions', {
        data: { event_name: 'Spring Fair', phone: '+33 6 39 98 33 44', tier: 'founding' },
      })
      expect(honest.status()).toBe(201)
    }
  )

  test(
    'APP-FORMS-PREFETCH-004: a prefetch on a form open to everyone, from an unknown table or column, reading a write-only, masked or role-restricted column, or on a form a page places is refused when the config is read',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the sign-up form, its prefetch wrong one way at a time
      const restricted = membersTable({
        permissions: {
          read: 'authenticated' as const,
          create: ['admin'],
          update: ['admin'],
          fields: [{ field: 'phone', read: ['admin'] }],
        },
      })
      const writeOnly = membersTable({
        fields: membersTable().fields.map((field) =>
          field.name === 'phone' ? { ...field, writeOnly: true } : field
        ),
      })
      const masked = membersTable({
        dataProtection: [{ detect: 'iban' as const, fields: ['phone'], action: 'mask' as const }],
      })
      const unknownTable = {
        record: { table: 'guests', match: { email: '$user.email' }, fields: { phone: 'phone' } },
      }
      const unknownColumn = {
        record: { table: 'members', match: { email: '$user.email' }, fields: { phone: 'mobile' } },
      }
      const refusals: ReadonlyArray<readonly [AppEncoded, RegExp]> = [
        [
          eventSignupApp(undefined, { access: { require: 'all' as const } }),
          /event-signup[\s\S]*prefetch[\s\S]*signed/,
        ],
        [eventSignupApp(unknownTable), /event-signup[\s\S]*guests/],
        [eventSignupApp(unknownColumn), /event-signup[\s\S]*mobile/],
        [eventSignupApp(undefined, {}, writeOnly), /event-signup[\s\S]*phone[\s\S]*write-only/i],
        [eventSignupApp(undefined, {}, masked), /event-signup[\s\S]*phone[\s\S]*mask/i],
        [eventSignupApp(undefined, {}, restricted), /event-signup[\s\S]*phone[\s\S]*read/i],
        [
          {
            ...eventSignupApp(),
            pages: [
              {
                name: 'club',
                path: '/club',
                components: [{ type: 'form' as const, formRef: 'event-signup' }],
              },
            ],
          },
          /event-signup[\s\S]*prefetch[\s\S]*club/,
        ],
      ]

      // WHEN: each is read
      // THEN: each is refused, naming the form and the column or page
      for (const [app, message] of refusals) {
        await expect(startServerWithSchema(app)).rejects.toThrow(message)
      }
    }
  )

  test(
    'APP-FORMS-PREFETCH-005: a signed-in respondent sees her own earlier submissions newest first; choosing one fills the form, and sending files a new submission leaving the earlier ones unchanged',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the form listing earlier submissions, and Amara's two sign-ups
      await startServerWithSchema(earlierApp(), { freshDatabase: true })
      await createAuthenticatedUser({ email: 'amara@kiln.example', name: 'Amara Okafor' })
      await signUpFor(page.request, 'Spring Fair', 'vegetarian')
      await signUpFor(page.request, 'Summer Kiln Night', 'no nuts')

      // WHEN: she opens the form
      await page.goto('/forms/event-signup')

      // THEN: her two sign-ups are listed, the newest first
      const earlier = page.getByRole('navigation', { name: 'Your earlier answers' })
      await expect(earlier.getByRole('link')).toHaveText([/Summer Kiln Night/, /Spring Fair/])

      // WHEN: she starts from the Summer Kiln Night sign-up, renames the event and sends
      await earlier.getByRole('link', { name: /Summer Kiln Night/ }).click()
      await expect(page).toHaveURL(/\/forms\/event-signup\?from=/)
      await expect(page.getByRole('textbox', { name: 'Dietary needs' })).toHaveValue('no nuts')
      await page.getByRole('textbox', { name: 'Event' }).fill('Autumn Glaze Day')
      await page.getByRole('button', { name: 'Submit' }).click()
      await expect(page.getByText('You are signed up.')).toBeVisible()

      // THEN: three sign-ups exist, the two earlier ones unchanged
      expect(
        (await executeQuery('SELECT event_name, diet FROM event_signups ORDER BY id')).rows
      ).toEqual([
        { event_name: 'Spring Fair', diet: 'vegetarian' },
        { event_name: 'Summer Kiln Night', diet: 'no nuts' },
        { event_name: 'Autumn Glaze Day', diet: 'no nuts' },
      ])
    }
  )

  test(
    'APP-FORMS-PREFETCH-006: opening the form from another person’s, a deleted or an unknown submission gives the same page with nothing filled, and her list never names another person’s submission',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Leo's sign-up, then Amara signed in
      await startServerWithSchema(earlierApp(), { freshDatabase: true })
      await createAuthenticatedUser({ email: 'leo@kiln.example', name: 'Leo Brandt' })
      await signUpFor(page.request, 'Leo Private Workshop', 'halal')
      const leoId = String(
        (
          await executeQuery(
            `SELECT id FROM system.form_submissions WHERE form_name = 'event-signup' LIMIT 1`
          )
        ).rows[0]?.id
      )
      await createAuthenticatedUser({ email: 'amara@kiln.example', name: 'Amara Okafor' })
      await signUpFor(page.request, 'Spring Fair', 'vegetarian')
      const amaraId = String(
        (
          await executeQuery(
            `SELECT id FROM system.form_submissions WHERE form_name = 'event-signup' AND data->>'event_name' = 'Spring Fair'`
          )
        ).rows[0]?.id
      )
      const visibleText = () => page.evaluate(() => document.querySelector('main')?.innerText ?? '')

      // WHEN (control): she opens the form from her own submission
      await page.goto(`/forms/event-signup?from=${amaraId}`)

      // THEN: her own answers fill it
      await expect(page.getByRole('textbox', { name: 'Dietary needs' })).toHaveValue('vegetarian')

      // WHEN: she opens the form from Leo's submission, and from an id that does not exist
      await page.goto('/forms/event-signup?from=00000000-0000-0000-0000-000000000000')
      const unknownPage = await visibleText()
      await page.goto(`/forms/event-signup?from=${leoId}`)

      // THEN: nothing of Leo's is filled or listed, and both pages read alike
      await expect(page.getByRole('textbox', { name: 'Dietary needs' })).toHaveValue('')
      await expect(page.locator('main')).not.toContainText('Leo Private Workshop')
      expect(await visibleText()).toBe(unknownPage)
    }
  )

  test(
    'APP-FORMS-PREFETCH-007: earlierSubmission on a form open to everyone, a labelField that is not a question of the form, or a question written to a write-only column is refused when the config is read',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the form listing earlier submissions, wrong one way at a time
      const writeOnlyDiet = {
        ...signupsTable,
        fields: signupsTable.fields.map((field) =>
          field.name === 'diet' ? { ...field, writeOnly: true } : field
        ),
      }
      const listing = { earlierSubmission: { labelField: 'event_name' } }

      // WHEN: each is read
      // THEN: each is refused, naming the form and the question
      await expect(
        startServerWithSchema(eventSignupApp(listing, { access: { require: 'all' as const } }))
      ).rejects.toThrow(/event-signup[\s\S]*earlierSubmission[\s\S]*signed/)
      await expect(
        startServerWithSchema(eventSignupApp({ earlierSubmission: { labelField: 'venue' } }))
      ).rejects.toThrow(/event-signup[\s\S]*labelField[\s\S]*venue/)
      await expect(
        startServerWithSchema({
          ...eventSignupApp(listing),
          tables: [membersTable(), writeOnlyDiet],
        })
      ).rejects.toThrow(/event-signup[\s\S]*diet[\s\S]*write-only/i)
    }
  )

  test(
    'APP-FORMS-PREFETCH-008: on the edit link a hidden question filled from her record keeps the stored value, and an edit posting another value is refused',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the form filling a hidden tier from the member's row, editable for a day
      await startServerWithSchema(
        eventSignupApp(
          {
            record: {
              table: 'members',
              match: { email: '$user.email' },
              fields: { phone: 'phone', tier: 'tier' },
            },
          },
          {
            editAfterSubmit: { window: '24h' },
            fields: [
              { kind: 'table-field' as const, column: 'event_name', label: 'Event' },
              { kind: 'table-field' as const, column: 'phone', label: 'Phone' },
              { kind: 'table-field' as const, column: 'tier', hidden: true },
            ],
          }
        ),
        { freshDatabase: true }
      )
      await seedMember(executeQuery, {
        email: 'amara@kiln.example',
        phone: '+33 6 39 98 33 44',
        company: 'Kiln Works',
        tier: 'founding',
      })
      await createAuthenticatedUser({ email: 'amara@kiln.example', name: 'Amara Okafor' })
      const sent = await page.request.post('/api/forms/event-signup/submissions', {
        data: { event_name: 'Spring Fair', phone: '+33 6 39 98 33 44', tier: 'founding' },
      })
      expect(sent.status()).toBe(201)
      const token = ((await sent.json()) as { editUrl: string }).editUrl.split('/').pop()

      // WHEN: an edit through her link posts another tier
      const forged = await page.request.put(`/api/forms/event-signup/submissions/edit/${token}`, {
        data: { event_name: 'Summer Fair', phone: '+33 6 39 98 33 44', tier: 'staff' },
      })

      // THEN: it is refused, and her sign-up keeps the event and the tier it had
      expect(forged.status()).toBe(400)
      expect((await executeQuery('SELECT event_name, tier FROM event_signups')).rows).toEqual([
        { event_name: 'Spring Fair', tier: 'founding' },
      ])

      // WHEN: an edit posts no tier at all
      const honest = await page.request.put(`/api/forms/event-signup/submissions/edit/${token}`, {
        data: { event_name: 'Summer Fair', phone: '+33 6 39 98 33 44' },
      })

      // THEN: it is saved, the tier kept as stored
      expect(honest.status()).toBe(200)
      expect((await executeQuery('SELECT event_name, tier FROM event_signups')).rows).toEqual([
        { event_name: 'Summer Fair', tier: 'founding' },
      ])
    }
  )

  test(
    'APP-FORMS-PREFETCH-009: on a multi-step form the step fragment holding a prefetched question carries her value and is private, no-store',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the sign-up in two steps, the event first and her contact details second
      await startServerWithSchema(
        eventSignupApp(undefined, {
          layout: 'multi-step' as const,
          steps: [
            { id: 'event', fields: ['event_name'] },
            { id: 'contact', fields: ['phone', 'company', 'diet'] },
          ],
        }),
        { freshDatabase: true }
      )
      await seedMember(executeQuery, {
        email: 'amara@kiln.example',
        phone: '+33 6 39 98 33 44',
        company: 'Kiln Works',
      })
      await createAuthenticatedUser({ email: 'amara@kiln.example', name: 'Amara Okafor' })

      // WHEN: she passes the first step and the second step's fragment is served
      const advanced = await page.request.post('/api/forms/event-signup/steps/event/advance', {
        data: { event_name: 'Spring Fair' },
      })
      expect(advanced.ok()).toBe(true)
      const contact = await page.request.get('/api/forms/event-signup/steps/contact')

      // THEN: it carries her phone from her row, and is kept by no shared cache
      expect(contact.status()).toBe(200)
      expect(await contact.text()).toContain('+33 6 39 98 33 44')
      expect(contact.headers()['cache-control']).toBe('private, no-store')
    }
  )

  test(
    'APP-FORMS-PREFETCH-010: on a shared browser a second account opening a multi-step form gets none of the answers the first account advanced through, and its own fetched values',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the sign-up in three steps, and two members of the club with their own rows
      await startServerWithSchema(
        eventSignupApp(undefined, {
          layout: 'multi-step' as const,
          steps: [
            { id: 'event', fields: ['event_name'] },
            { id: 'contact', fields: ['phone', 'company'] },
            { id: 'extras', fields: ['diet'] },
          ],
        }),
        { freshDatabase: true }
      )
      await seedMember(executeQuery, {
        email: 'amara@kiln.example',
        phone: '+33 6 39 98 33 44',
        company: 'Kiln Works',
      })
      await seedMember(executeQuery, {
        email: 'ben@glaze.example',
        phone: '+44 20 7946 0000',
        company: 'Glaze Studio',
      })

      // GIVEN: Amara advances through the first two steps, typing a private number
      await createAuthenticatedUser({ email: 'amara@kiln.example', name: 'Amara Okafor' })
      const event = await page.request.post('/api/forms/event-signup/steps/event/advance', {
        data: { event_name: 'Raku Night' },
      })
      expect(event.ok()).toBe(true)
      const contact = await page.request.post('/api/forms/event-signup/steps/contact/advance', {
        data: { phone: '+33 6 39 98 64 32', company: 'Kiln Works' },
      })
      expect(contact.ok()).toBe(true)
      const hers = await page.request.get('/api/forms/event-signup/steps/contact')
      expect(await hers.text()).toContain('+33 6 39 98 64 32')

      // WHEN: Ben signs in on the same browser and opens the same steps
      await createAuthenticatedUser({ email: 'ben@glaze.example', name: 'Ben Hollis' })
      const firstStep = await page.request.get('/api/forms/event-signup/steps/event')
      const contactStep = await page.request.get('/api/forms/event-signup/steps/contact')

      // THEN: nothing Amara advanced through is shown to him, and his own number is
      expect(await firstStep.text()).not.toContain('Raku Night')
      const contactHtml = await contactStep.text()
      expect(contactHtml).not.toContain('+33 6 39 98 64 32')
      expect(contactHtml).not.toContain('+33 6 39 98 33 44')
      expect(contactHtml).toContain('+44 20 7946 0000')
    }
  )
})

// ─────────────────────────────────────────────────────────────────────────────
// A day taken in the operator's time zone (APP-FORMS-654, DEC-1778 A1)
//
// A `$now` or `$record.<instant>` prefill fills a `date` field with a day: an instance
// in Auckland files a note taken at 10:30 on the 25th under the 25th, though it is
// still the 24th in UTC. The day a date field receives is the calendar day of the
// operator timezone (`SOVRIUM_TIMEZONE`), as every other "today" of the engine is.
// ─────────────────────────────────────────────────────────────────────────────

/** 22:30 UTC on 24 September 2026: already 10:30 on the 25th in Auckland (UTC+12). */
const AUCKLAND_MORNING = '2026-09-24T22:30:00Z'

/** The site visit, at 21:00 UTC on the 24th: 09:00 on the 25th in Auckland. */
const VISIT_AT = '2026-09-24T21:00:00Z'

/** The day both instants fall on in Auckland. */
const AUCKLAND_DAY = '2026-09-25'

/** An inspector's visits, and the notes she files from a visit's page. */
const siteVisitsApp = {
  name: 'site-visit-notes',
  auth: authConfig,
  tables: [
    {
      id: 61,
      name: 'site_visits',
      fields: [
        { id: 1, name: 'site', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'visited_at', type: 'datetime' as const },
      ],
    },
    {
      id: 62,
      name: 'visit_notes',
      fields: [
        { id: 1, name: 'summary', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'visit_id', type: 'single-line-text' as const },
        { id: 3, name: 'noted_on', type: 'date' as const },
        { id: 4, name: 'noted_at', type: 'date' as const, includeTime: true },
        { id: 5, name: 'visit_day', type: 'date' as const },
      ],
    },
  ],
  forms: [
    {
      id: 61,
      name: 'file-note',
      title: 'File a note',
      submitTo: { table: 'visit_notes' },
      fields: [
        { kind: 'table-field' as const, column: 'summary', required: true },
        { kind: 'table-field' as const, column: 'visit_id' },
        { kind: 'table-field' as const, column: 'noted_on' },
        { kind: 'table-field' as const, column: 'noted_at' },
        { kind: 'table-field' as const, column: 'visit_day' },
      ],
    },
  ],
  pages: [
    {
      name: 'site-visit',
      path: '/visits/:id',
      access: 'authenticated' as const,
      dataSource: { table: 'site_visits', mode: 'single' as const, param: 'id' },
      components: [
        {
          type: 'form',
          formRef: 'file-note',
          inlinePrefill: {
            prefill: {
              visit_id: '$parent.id',
              noted_on: '$now',
              noted_at: '$now',
              visit_day: '$record.visited_at',
            },
            lockPrefill: true,
          },
        } as never,
      ],
    },
  ],
}

test.describe('US-FORMS-PREFILL: a day taken in the operator time zone', () => {
  test(
    'APP-FORMS-654: on an instance in Auckland, a $now prefill into a date field, with or without its time, and a $record prefill of an instant into a date field open on the Auckland day and are stored as that day',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: an instance whose operator timezone is Auckland, its clock at
      // 10:30 on 25 September there (still the 24th in UTC), and a visit to
      // the north quay at 09:00 that morning
      await startServerWithSchema(siteVisitsApp, {
        env: { SOVRIUM_TIMEZONE: 'Pacific/Auckland', SOVRIUM_DEV_CLOCK: AUCKLAND_MORNING },
      })
      await executeQuery(
        `INSERT INTO site_visits (id, site, visited_at) VALUES (7, 'North quay', '${VISIT_AT}')`
      )
      await createAuthenticatedUser({ email: 'hana.inspector@example.com', name: 'Hana Ruru' })

      // WHEN: the inspector opens the visit's page
      await page.goto('/visits/7')

      // THEN: the note opens on the Auckland day, for the day it is noted and for the visit
      const prefilled = (name: string) =>
        page.locator(`input[name="${name}"][type="hidden"]`).inputValue()
      expect(await prefilled('noted_on')).toBe(AUCKLAND_DAY)
      expect((await prefilled('noted_at')).slice(0, 10)).toBe(AUCKLAND_DAY)
      expect(await prefilled('visit_day')).toBe(AUCKLAND_DAY)

      // WHEN: she files the note
      await page.locator('input[name="summary"]').fill('Bollard 4 cracked at the base')
      const submitted = page.waitForResponse(
        (r) =>
          r.url().includes('/api/forms/file-note/submissions') && r.request().method() === 'POST'
      )
      await page.locator('button[type="submit"]').click()
      expect((await submitted).status()).toBe(201)

      // THEN: the note is stored under the Auckland day, never the UTC one
      const { rows } = await executeQuery(
        `SELECT CAST(noted_on AS TEXT) AS noted_on, CAST(noted_at AS TEXT) AS noted_at,
                CAST(visit_day AS TEXT) AS visit_day
           FROM visit_notes WHERE summary = 'Bollard 4 cracked at the base'`
      )
      expect(String(rows[0]?.noted_on).slice(0, 10)).toBe(AUCKLAND_DAY)
      expect(String(rows[0]?.noted_at).slice(0, 10)).toBe(AUCKLAND_DAY)
      expect(String(rows[0]?.visit_day).slice(0, 10)).toBe(AUCKLAND_DAY)
    }
  )
})

/**
 * A referral desk whose "Refer a client" form is reached from a link that
 * names the channel and the account the referral is credited to. The same
 * form is declared twice: `refer-by-address` is placed on
 * `/refer/:channel/:owner` and filled from the page address (`$param`), and
 * `refer-by-link` is placed on `/refer` and filled from the query string
 * (`$query`). Both hide the channel, which defaults to `direct`, and the
 * credited account.
 *
 * The page address and the query string are both written by the visitor, so a
 * hidden field either one fills is answered the same way: a hidden text keeps
 * what is sent, and a hidden account accepts an account of the app and answers
 * an id naming none as an account that does not exist.
 */
const referralForm = (name: string) => ({
  name,
  title: 'Refer a client',
  access: { require: 'authenticated' as const },
  submitTo: { table: 'referrals' },
  fields: [
    { kind: 'table-field' as const, column: 'client', label: 'Client', required: true },
    { kind: 'table-field' as const, column: 'channel', hidden: true, defaultValue: 'direct' },
    { kind: 'table-field' as const, column: 'credited_to', hidden: true },
  ],
})

/** The channel and credited account stored for the referral of `client`. */
async function storedReferral(
  executeQuery: (sql: string) => Promise<{ readonly rows: readonly Record<string, unknown>[] }>,
  client: string
) {
  return (
    await executeQuery(`SELECT channel, credited_to FROM referrals WHERE client = '${client}'`)
  ).rows
}

const referralDeskApp = {
  name: 'referral-desk',
  auth: authConfig,
  tables: [
    {
      id: 1,
      name: 'referrals',
      fields: [
        { id: 1, name: 'client', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'channel', type: 'single-line-text' as const },
        { id: 3, name: 'credited_to', type: 'user' as const },
      ],
      permissions: { read: ['admin'] },
    },
  ],
  forms: [
    { id: 1, ...referralForm('refer-by-address') },
    { id: 2, ...referralForm('refer-by-link') },
  ],
  pages: [
    {
      name: 'refer-by-address',
      path: '/refer/:channel/:owner',
      access: 'authenticated' as const,
      components: [
        {
          type: 'form' as const,
          formRef: 'refer-by-address',
          inlinePrefill: {
            prefill: { channel: '$param.channel', credited_to: '$param.owner' },
            lockPrefill: true,
          },
        },
      ],
    },
    {
      name: 'refer-by-link',
      path: '/refer',
      access: 'authenticated' as const,
      components: [
        {
          type: 'form' as const,
          formRef: 'refer-by-link',
          inlinePrefill: {
            prefill: { channel: '$query.channel', credited_to: '$query.owner' },
            lockPrefill: true,
          },
        },
      ],
    },
  ],
}

test.describe('US-FORMS-PREFILL: a hidden field filled from the page address or the query string', () => {
  test(
    'APP-FORMS-658: a hidden field filled from the page address answers as one filled from the query string: a hidden text with a default keeps the value sent, and a hidden account stores an account of the app and answers an id naming none as a missing account',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Marc, who referrals are credited to, and Priya signed in
      await startServerWithSchema(referralDeskApp)
      const { user: marc } = await createAuthenticatedUser({
        email: 'marc.dupont@example.com',
        password: 'SecurePass123!',
        name: 'Marc Dupont',
      })
      await createAuthenticatedUser({
        email: 'priya.shah@example.com',
        password: 'SecurePass123!',
        name: 'Priya Shah',
      })
      const stored = async (client: string) =>
        (
          await executeQuery(
            `SELECT channel, credited_to FROM referrals WHERE client = '${client}'`
          )
        ).rows

      for (const [form, path] of [
        ['refer-by-address', `/refer/partner-x/${marc.id}`],
        ['refer-by-link', `/refer?channel=partner-x&owner=${marc.id}`],
      ] as const) {
        // WHEN: Priya opens the form from a link naming the partner channel
        // and Marc, and refers a client
        await page.goto(path)
        // AND (control): the link fills both hidden inputs
        await expect(page.locator('input[name="channel"][type="hidden"]')).toHaveValue('partner-x')
        await expect(page.locator('input[name="credited_to"][type="hidden"]')).toHaveValue(marc.id)
        const client = `Northwind via ${form}`
        await page.getByLabel('Client').fill(client)
        const submitted = page.waitForResponse(
          (r) =>
            r.request().method() === 'POST' && r.url().includes(`/api/forms/${form}/submissions`)
        )
        await page.getByRole('button', { name: /submit/i }).click()

        // THEN: the referral is stored on the partner channel, credited to Marc
        expect((await submitted).status(), form).toBe(201)
        expect(await stored(client), form).toEqual([{ channel: 'partner-x', credited_to: marc.id }])

        // WHEN: a link names a channel no page draws, still crediting Marc
        const ownChannel = await request.post(`/api/forms/${form}/submissions`, {
          data: { client: `Contoso via ${form}`, channel: 'billboard', credited_to: marc.id },
        })

        // THEN: the channel sent is kept, as the visitor wrote it
        expect(ownChannel.status(), form).toBe(201)
        expect(await stored(`Contoso via ${form}`), form).toEqual([
          { channel: 'billboard', credited_to: marc.id },
        ])

        // WHEN: a link credits an id naming no account
        const noAccount = await request.post(`/api/forms/${form}/submissions`, {
          data: {
            client: `Fabrikam via ${form}`,
            channel: 'partner-x',
            credited_to: 'no-such-account-7f3a',
          },
        })

        // THEN: it is refused naming the field, and nothing is stored
        expect(noAccount.status(), form).toBe(400)
        expect(await noAccount.text(), form).toContain('credited_to')
        expect(await stored(`Fabrikam via ${form}`), form).toEqual([])
      }
    }
  )
})

/**
 * A front desk run from Paris (`SOVRIUM_TIMEZONE=Europe/Paris`) whose visitor
 * log keeps each arrival on the reader's own clock (`timeZone: local`). A form
 * posted by the browser sends the reading the visitor typed, with no zone, and
 * the server cannot know the visitor's zone: it reads the reading on the
 * operator clock, as the page that drew the control did.
 */
const frontDeskApp = {
  name: 'front-desk',
  tables: [
    {
      id: 1,
      name: 'visits',
      fields: [
        { id: 1, name: 'visitor', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'arrived_at', type: 'datetime' as const, timeZone: 'local' },
      ],
      permissions: { read: 'all', create: 'all' } as const,
    },
  ],
  forms: [
    {
      id: 1,
      name: 'sign-in',
      title: 'Sign the visitor log',
      access: { require: 'all' as const },
      submitTo: { table: 'visits' },
      fields: [
        { kind: 'table-field' as const, column: 'visitor', label: 'Visitor', required: true },
        { kind: 'table-field' as const, column: 'arrived_at', label: 'Arrived at' },
      ],
    },
  ],
}

test.describe('US-FORMS-PREFILL: a date and time on the reader own clock, posted with no zone', () => {
  test(
    'APP-FORMS-657: a reading posted with no zone for a datetime column kept on the reader own clock is stored as the instant it names on the operator clock, and a reading that names its zone is stored as it is',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the Paris front desk
      await startServerWithSchema(frontDeskApp, { env: { SOVRIUM_TIMEZONE: 'Europe/Paris' } })

      // WHEN: a visitor's browser posts 10:00 on 4 November, as typed, with no zone
      const typed = await request.post('/api/forms/sign-in/submissions', {
        form: { visitor: 'Ada Lovelace', arrived_at: '2026-11-04T10:00' },
        maxRedirects: 0,
      })

      // AND: a client that names the zone posts 10:00 in New York the same day
      const zoned = await request.post('/api/forms/sign-in/submissions', {
        data: { visitor: 'Grace Hopper', arrived_at: '2026-11-04T10:00:00-05:00' },
      })

      // THEN: both are accepted
      expect(typed.status()).toBeLessThan(400)
      expect(zoned.status()).toBe(201)

      // AND: the reading with no zone is 10:00 in Paris, 09:00 UTC, and the
      // zoned one is 15:00 UTC
      const { rows } = await executeQuery('SELECT visitor, arrived_at FROM visits ORDER BY id')
      expect(rows.map((row) => [row['visitor'], instant(row['arrived_at'])])).toEqual([
        ['Ada Lovelace', '2026-11-04T09:00:00.000Z'],
        ['Grace Hopper', '2026-11-04T15:00:00.000Z'],
      ])
    }
  )
})
