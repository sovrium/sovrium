/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, getLatestSubmissionByFormName, seedSubmission, test } from '@/specs/fixtures'
import type { FormResults } from '@/domain/models/app/forms'
import type { Page, Route } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Form Analytics & Responses
 *
 * User Story: US-FORMS-ANALYTICS-AND-RESPONSES
 *
 * Covers the admin "Forms Responses" surface: list, paginated submissions,
 * filtering, detail view with signed attachment URLs, CSV export, per-form analytics
 * aggregates with dropOffByStep for multi-step forms, the analytics.enabled opt-out, field-
 * level permission redaction in export, and emission of analytics events.
 */

const leadsTable = {
  id: 1,
  name: 'leads',
  fields: [
    { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'email', type: 'email' as const, required: true },
  ],
}

const ticketsTable = {
  id: 2,
  name: 'tickets',
  fields: [
    { id: 1, name: 'subject', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'screenshot', type: 'attachment' as const },
  ],
}

// Built-in roles (admin, member, viewer) are inferred from `auth` when the
// strategy is configured. AppSchema rejects redeclarations of built-in roles
// with "Custom role names cannot conflict with built-in roles" — so the
// minimal config only declares strategies and lets the built-ins flow.
const authConfig = {
  strategies: [{ type: 'emailAndPassword' as const }] as const,
}

const exportApp = {
  name: 'export-empty-app',
  auth: authConfig,
  tables: [leadsTable],
  forms: [
    {
      id: 1,
      name: 'contact',
      title: 'Contact',
      submitTo: { table: 'leads' },
      fields: [
        { kind: 'table-field' as const, column: 'name', required: true },
        { kind: 'table-field' as const, column: 'email', required: true },
      ],
    },
  ],
}

test.describe('US-FORMS-ANALYTICS-AND-RESPONSES: Form Analytics and Responses', () => {
  // ============================================================================
  // @spec tests — exhaustive coverage of acceptance criteria
  // ============================================================================

  // APP-FORMS-118..127 and the regression exercise two admin routes:
  //
  // - GET /api/admin/forms/:name/submissions/export?format=csv — inline CSV ≤1000 rows;
  //   >1000 rows return 200+CSV+ `X-Sovrium-Truncated: true`.
  //
  // - GET /api/admin/forms/:name/analytics — aggregates + dropOffByStep +
  //   window-filterable. Per-form opt-out via `analytics: { enabled: false }` returns
  //   `{ disabled: true, reason: 'analytics-opted-out' }`.
  //
  // Beside them: field-level `permissions.read: ['admin']` for CSV redaction, and a
  // `system.analytics_events` row on every successful submission (env / app / form
  // three-layer gate). List endpoints answer the canonical `{items, nextCursor}`
  // envelope, and the analytics events table names its time column `timestamp`.
  test(
    'APP-FORMS-118: GET /api/admin/forms returns per-form aggregates; non-admin gets 404 (S1)',
    { tag: ['@spec', '@domain:forms'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signOut,
    }) => {
      // GIVEN: An app with two forms and the auth strategy configured
      await startServerWithSchema({
        name: 'admin-list-app',
        auth: authConfig,
        tables: [leadsTable],
        forms: [
          {
            id: 1,
            name: 'newsletter',
            title: 'Newsletter',
            submitTo: { table: 'leads' },
            fields: [{ kind: 'table-field', column: 'email', required: true }],
          },
          {
            id: 2,
            name: 'contact',
            title: 'Contact',
            submitTo: { table: 'leads' },
            fields: [
              { kind: 'table-field', column: 'name', required: true },
              { kind: 'table-field', column: 'email', required: true },
            ],
          },
        ],
      })

      // WHEN: Authenticated admin fetches /api/admin/forms
      await createAuthenticatedAdmin({
        email: 'admin@example.com',
        password: 'SecurePass123!',
        name: 'Admin',
      })
      const adminResponse = await request.get('/api/admin/forms')
      // THEN: 200 with the canonical `{items, nextCursor}` envelope; both
      // forms appear with `_admin.metadata.submissionCount` aggregates.
      expect(adminResponse.status()).toBe(200)
      const body = (await adminResponse.json()) as {
        readonly items: ReadonlyArray<{
          readonly name: string
          readonly _admin: {
            readonly metadata: { readonly submissionCount: number; readonly fieldCount: number }
          }
        }>
        readonly nextCursor: string | null
      }
      expect(body.items.map((f) => f.name).sort()).toEqual(['contact', 'newsletter'])
      expect(typeof body.items[0]?._admin?.metadata?.submissionCount).toBe('number')

      // WHEN: Authenticated non-admin tries the same endpoint
      await signOut()
      await createAuthenticatedUser({
        email: 'member@example.com',
        password: 'SecurePass123!',
        name: 'Member',
      })
      const memberResponse = await request.get('/api/admin/forms')
      // THEN: 404 (S1 anti-enumeration — hide admin endpoint from non-admin)
      expect(memberResponse.status()).toBe(404)
    }
  )

  test(
    'APP-FORMS-119: GET /api/admin/forms/:name/submissions returns paginated rows newest-first; cursor-based',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: An app with one form, then 60 ledger rows seeded directly
      await startServerWithSchema({
        name: 'paginated-list-app',
        auth: authConfig,
        tables: [leadsTable],
        forms: [
          {
            id: 1,
            name: 'contact',
            title: 'Contact',
            submitTo: { table: 'leads' },
            fields: [
              { kind: 'table-field', column: 'name', required: true },
              { kind: 'table-field', column: 'email', required: true },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin({
        email: 'admin@example.com',
        password: 'SecurePass123!',
        name: 'Admin',
      })
      for (let i = 0; i < 60; i++) {
        await seedSubmission(executeQuery, {
          formName: 'contact',
          data: { name: `User ${i}`, email: `u${i}@x.example` },
          submittedAt: { offsetMinutes: i },
        })
      }

      // WHEN: Page 1 is fetched with limit=50
      const page1 = await request.get('/api/admin/forms/contact/submissions?limit=50')
      // THEN: 50 rows + a non-empty nextCursor
      expect(page1.status()).toBe(200)
      const page1Body = (await page1.json()) as {
        readonly items: ReadonlyArray<{ readonly id: string; readonly submittedAt: string }>
        readonly nextCursor: string | null
      }
      expect(page1Body.items).toHaveLength(50)
      expect(page1Body.nextCursor).toBeTruthy()

      // WHEN: Page 2 is fetched using the cursor
      const page2 = await request.get(
        `/api/admin/forms/contact/submissions?limit=50&cursor=${encodeURIComponent(page1Body.nextCursor ?? '')}`
      )
      // THEN: Remaining 10 rows + null nextCursor
      const page2Body = (await page2.json()) as {
        readonly items: readonly unknown[]
        readonly nextCursor: string | null
      }
      expect(page2Body.items).toHaveLength(10)
      expect(page2Body.nextCursor).toBeNull()
    }
  )

  test(
    'APP-FORMS-120: list filter on status returns matching subset; non-matching rows excluded',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: An app with one form and mixed-status seed data. The list filters on
      // `status`, `from`, `to`, `include_deleted`, and cursor pagination; it does not
      // filter on a field's value.
      await startServerWithSchema({
        name: 'filter-list-app',
        auth: authConfig,
        tables: [leadsTable],
        forms: [
          {
            id: 1,
            name: 'contact',
            title: 'Contact',
            submitTo: { table: 'leads' },
            fields: [
              { kind: 'table-field', column: 'name', required: true },
              { kind: 'table-field', column: 'email', required: true },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin({
        email: 'admin@example.com',
        password: 'SecurePass123!',
        name: 'Admin',
      })
      // Seed: 3 received, 2 done, 1 spam
      const seeds = [
        { status: 'received' as const, email: 'alice@example.com', when: 5 },
        { status: 'received' as const, email: 'alice2@example.com', when: 4 },
        { status: 'received' as const, email: 'bob@other.example', when: 3 },
        { status: 'done' as const, email: 'carol@example.com', when: 2 },
        { status: 'done' as const, email: 'dan@other.example', when: 1 },
        { status: 'spam' as const, email: 'spam@bot.example', when: 6 },
      ]
      for (const s of seeds) {
        await seedSubmission(executeQuery, {
          formName: 'contact',
          status: s.status,
          data: { name: 'Test', email: s.email },
          submittedAt: { offsetMinutes: s.when },
        })
      }

      // WHEN: Filter status=received
      const r = await request.get('/api/admin/forms/contact/submissions?status=received')
      // THEN: 3 rows match, all with status=received
      const body = (await r.json()) as {
        readonly items: ReadonlyArray<{ readonly status: string }>
      }
      expect(body.items).toHaveLength(3)
      for (const item of body.items) {
        expect(item.status).toBe('received')
      }
    }
  )

  test(
    'APP-FORMS-121: detail endpoint returns canonical submission with metadata; body reveal gated on opt-in',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: A form with an attachment field and a seeded submission.
      // Per ADR-012 D7, the body (data) field is reveal-only by default.
      // The detail endpoint returns canonical metadata + the `_admin` envelope.
      await startServerWithSchema({
        name: 'detail-app',
        auth: authConfig,
        buckets: [{ name: 'uploads' }],
        tables: [ticketsTable],
        forms: [
          {
            id: 1,
            name: 'support',
            title: 'Support',
            submitTo: { table: 'tickets' },
            fields: [
              { kind: 'table-field', column: 'subject', required: true },
              { kind: 'table-field', column: 'screenshot' },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin({
        email: 'admin@example.com',
        password: 'SecurePass123!',
        name: 'Admin',
      })
      const seed = await seedSubmission(executeQuery, {
        formName: 'support',
        data: {
          subject: 'Bug',
          screenshot: { url: '/uploads/x.png', name: 'x.png', size: 100, mimeType: 'image/png' },
        },
      })
      const submissionId = seed.id

      // WHEN: Admin fetches the detail endpoint
      const r = await request.get(`/api/admin/forms/support/submissions/${submissionId}`)
      // THEN: 200 with canonical shape; `_admin` envelope present
      expect(r.status()).toBe(200)
      const body = (await r.json()) as {
        readonly id: string
        readonly formName: string
        readonly submittedAt: string
        readonly status: string
        readonly _admin: { readonly lastModifiedBy: unknown }
      }
      expect(body.id).toBe(submissionId)
      expect(body.formName).toBe('support')
      expect(body._admin).toBeDefined()
    }
  )

  test(
    'APP-FORMS-122: export?format=csv returns inline for <=1000 rows; >1000 rows return 200+CSV+X-Sovrium-Truncated header',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: An app with one form and 10 seeded submissions.
      // Beyond 1000 rows the response returns 200 + CSV but emits `X-Sovrium-Truncated:
      // true` so the
      // client can detect truncation and surface a refine-filter UI.
      await startServerWithSchema({
        name: 'export-app',
        auth: authConfig,
        tables: [leadsTable],
        forms: [
          {
            id: 1,
            name: 'contact',
            title: 'Contact',
            submitTo: { table: 'leads' },
            fields: [
              { kind: 'table-field', column: 'name', required: true },
              { kind: 'table-field', column: 'email', required: true },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin({
        email: 'admin@example.com',
        password: 'SecurePass123!',
        name: 'Admin',
      })
      for (let i = 0; i < 10; i++) {
        await seedSubmission(executeQuery, {
          formName: 'contact',
          data: { name: `U${i}`, email: `u${i}@x.example` },
        })
      }

      // WHEN: Export small set inline as CSV
      const small = await request.get('/api/admin/forms/contact/submissions/export?format=csv')
      // THEN: 200 with CSV content type and rows in the body; no truncation marker
      expect(small.status()).toBe(200)
      expect(small.headers()['content-type']).toMatch(/text\/csv/)
      expect(small.headers()['x-sovrium-truncated']).toBeUndefined()
      const csv = await small.text()
      // Header row + 10 data rows = 11; csv-stringify emits CRLF, so split by \n
      // catches both LF-only and CRLF outputs.
      expect(csv.split('\n').length).toBeGreaterThanOrEqual(11)
    }
  )

  test(
    'APP-FORMS-123: GET /api/admin/forms/:name/analytics returns aggregate object; window defaults to 30 days',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: An app with one form and a few seeded submissions across days
      await startServerWithSchema({
        name: 'analytics-aggregate-app',
        auth: authConfig,
        tables: [leadsTable],
        forms: [
          {
            id: 1,
            name: 'contact',
            title: 'Contact',
            submitTo: { table: 'leads' },
            fields: [
              { kind: 'table-field', column: 'name', required: true },
              { kind: 'table-field', column: 'email', required: true },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin({
        email: 'admin@example.com',
        password: 'SecurePass123!',
        name: 'Admin',
      })
      for (let day = 1; day <= 5; day++) {
        for (let i = 0; i < 3; i++) {
          await seedSubmission(executeQuery, {
            formName: 'contact',
            data: { name: `D${day}-${i}`, email: `d${day}-${i}@x.example` },
            // days→minutes: 1 day = 1440 min (NOTE: seedSubmission uses
            // `now() - offset_minutes`, so larger offsets are FURTHER in
            // the past). The default 30d window still covers day 5.
            submittedAt: { offsetMinutes: day * 1440 },
          })
        }
      }

      // WHEN: Fetch the analytics endpoint with default window
      const r = await request.get('/api/admin/forms/contact/analytics')
      // THEN: Aggregate object contains all expected fields
      expect(r.status()).toBe(200)
      const body = (await r.json()) as {
        readonly totalCount: number
        readonly completionRate: number
        readonly dropOffByStep: unknown
        readonly submissionsPerDay: ReadonlyArray<{ day: string; count: number }>
        readonly averageCompletionTime: number
        readonly attachmentCount: number
      }
      expect(body.totalCount).toBeGreaterThanOrEqual(15)
      expect(body.submissionsPerDay.length).toBeGreaterThanOrEqual(5)

      // WHEN: Override the window to 7d
      const small = await request.get('/api/admin/forms/contact/analytics?window=7d')
      const smallBody = (await small.json()) as { readonly totalCount: number }
      // THEN: Returns a different (potentially smaller) totalCount
      expect(typeof smallBody.totalCount).toBe('number')
    }
  )

  test(
    'APP-FORMS-124: dropOffByStep is computed only for layout: multi-step; single-page returns null',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: One single-page form and one multi-step form
      await startServerWithSchema({
        name: 'dropoff-app',
        auth: authConfig,
        tables: [leadsTable],
        forms: [
          {
            id: 1,
            name: 'simple',
            title: 'Simple',
            submitTo: { table: 'leads' },
            fields: [
              { kind: 'table-field', column: 'name', required: true },
              { kind: 'table-field', column: 'email', required: true },
            ],
          },
          {
            id: 2,
            name: 'wizard',
            title: 'Wizard',
            submitTo: { table: 'leads' },
            layout: 'multi-step',
            fields: [
              { kind: 'table-field', column: 'name', required: true },
              { kind: 'table-field', column: 'email', required: true },
            ],
            steps: [
              { id: 'one', fields: ['name'] },
              { id: 'two', fields: ['email'] },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin({
        email: 'admin@example.com',
        password: 'SecurePass123!',
        name: 'Admin',
      })

      // WHEN: Fetch analytics for the single-page form
      const simple = await request.get('/api/admin/forms/simple/analytics')
      const simpleBody = (await simple.json()) as { readonly dropOffByStep: unknown }
      // THEN: dropOffByStep is null
      expect(simpleBody.dropOffByStep).toBeNull()

      // WHEN: Fetch analytics for the multi-step form
      const wizard = await request.get('/api/admin/forms/wizard/analytics')
      const wizardBody = (await wizard.json()) as {
        readonly dropOffByStep: ReadonlyArray<{ stepName: string; droppedCount: number }> | null
      }
      // THEN: dropOffByStep is an array (even if empty)
      expect(Array.isArray(wizardBody.dropOffByStep)).toBe(true)
    }
  )

  test(
    'APP-FORMS-125: form with analytics.enabled: false is excluded from aggregates; per-submission inspection still works',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: A medical-intake form with analytics opt-out
      await startServerWithSchema({
        name: 'analytics-optout-app',
        auth: authConfig,
        tables: [leadsTable],
        forms: [
          {
            id: 1,
            name: 'medical-intake',
            title: 'Medical Intake',
            submitTo: { table: 'leads' },
            analytics: { enabled: false },
            fields: [
              { kind: 'table-field', column: 'name', required: true },
              { kind: 'table-field', column: 'email', required: true },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin({
        email: 'admin@example.com',
        password: 'SecurePass123!',
        name: 'Admin',
      })
      const seed = await seedSubmission(executeQuery, {
        formName: 'medical-intake',
        data: { name: 'Patient', email: 'patient@x.example' },
      })
      const submissionId = seed.id

      // WHEN: Fetch the analytics endpoint
      const analytics = await request.get('/api/admin/forms/medical-intake/analytics')
      // THEN: Body indicates the form is opted out
      expect(analytics.status()).toBe(200)
      const body = (await analytics.json()) as {
        readonly disabled?: boolean
        readonly reason?: string
      }
      expect(body.disabled).toBe(true)

      // WHEN: Fetch the per-submission detail
      const detail = await request.get(
        `/api/admin/forms/medical-intake/submissions/${submissionId}`
      )
      // THEN: Detail still works (per-submission inspection unaffected)
      expect(detail.status()).toBe(200)
    }
  )

  test(
    'APP-FORMS-126: field with permissions.read: [admin] is included in admin export (column retained)',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: A form whose ssn-like field is admin-read-only.
      // The `permissions.read` field-level allowlist is parallel to the table-level
      // `PermissionValueSchema`. When
      // the requesting role is in the allowlist (admin here), the value
      // appears in the CSV. When the role is excluded, the column header
      // is retained but the value is blanked.
      await startServerWithSchema({
        name: 'redaction-app',
        auth: authConfig,
        tables: [
          {
            id: 1,
            name: 'applications',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
              { id: 2, name: 'ssn', type: 'single-line-text' as const },
            ],
          },
        ],
        forms: [
          {
            id: 1,
            name: 'application',
            title: 'Application',
            submitTo: { table: 'applications' },
            fields: [
              { kind: 'table-field', column: 'name', required: true },
              {
                kind: 'table-field',
                column: 'ssn',
                permissions: { read: ['admin'] },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin({
        email: 'admin@example.com',
        password: 'SecurePass123!',
        name: 'Admin',
      })
      await seedSubmission(executeQuery, {
        formName: 'application',
        data: { name: 'Patient', ssn: '000-45-6789' },
      })

      // WHEN: Admin exports
      const adminExport = await request.get(
        '/api/admin/forms/application/submissions/export?format=csv'
      )
      const adminCsv = await adminExport.text()
      // THEN: CSV contains the raw value (admin role is in the allowlist)
      expect(adminExport.status()).toBe(200)
      expect(adminCsv).toContain('000-45-6789')
      // Sanity: the `ssn` column header itself is also present
      expect(adminCsv).toContain('ssn')
    }
  )

  test(
    'APP-FORMS-178: admin export reveals a field whose read allowlist does not name admin (admin override)',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a form with two restricted fields — one allowlisting `admin`
      // (the APP-FORMS-126 case) and one allowlisting only `member`.
      //
      // APP-FORMS-126 proves an admin sees a field when the allowlist NAMES
      // admin. That passes for the uninteresting reason: `perm.includes(role)`
      // is satisfied by membership. It cannot distinguish "admin outranks the
      // allowlist" from "admin happened to be listed".
      //
      // Everywhere else in Sovrium an admin passes a role-array gate by
      // OVERRIDE — `hasReadPermission`, `hasCreatePermission`,
      // `hasCommentPermission`, `canSign`, `canAct` and the chat
      // `triggerRoleAllowed` all short-circuit on admin before consulting the
      // array. The export's field gate is `isFieldReadable`
      // (`src/application/use-cases/admin/form-submissions-csv.ts`), which evaluates
      // the allowlist with the same admin override.
      //
      // A blank column would come with a 200 and the right header row, so nothing in
      // the response shape would say so.
      await startServerWithSchema({
        name: 'export-admin-override-app',
        auth: authConfig,
        tables: [
          {
            id: 1,
            name: 'applications',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
              { id: 2, name: 'ssn', type: 'single-line-text' as const },
              { id: 3, name: 'case_notes', type: 'long-text' as const },
            ],
          },
        ],
        forms: [
          {
            id: 1,
            name: 'application',
            title: 'Application',
            submitTo: { table: 'applications' },
            fields: [
              { kind: 'table-field', column: 'name', required: true },
              // Allowlist NAMES admin — the APP-FORMS-126 shape, carried here
              // as the in-test positive control.
              { kind: 'table-field', column: 'ssn', permissions: { read: ['admin'] } },
              // Allowlist OMITS admin. Admin should still read it by override.
              { kind: 'table-field', column: 'case_notes', permissions: { read: ['member'] } },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin({
        email: 'admin@example.com',
        password: 'SecurePass123!',
        name: 'Admin',
      })
      await seedSubmission(executeQuery, {
        formName: 'application',
        data: { name: 'Patient', ssn: '000-45-6789', case_notes: 'escalated to review' },
      })

      // WHEN: the admin exports the submissions as CSV
      const adminExport = await request.get(
        '/api/admin/forms/application/submissions/export?format=csv'
      )
      const adminCsv = await adminExport.text()
      expect(adminExport.status()).toBe(200)

      // POSITIVE CONTROL: the unrestricted field and the admin-allowlisted
      // field both carry their values, so the export ran, the submission
      // seeded, and redaction is not blanking everything indiscriminately.
      expect(adminCsv).toContain('Patient')
      expect(adminCsv).toContain('000-45-6789')

      // AND: the header row names the field either way — a blank value here
      // is a data loss the response shape does not reveal.
      expect(adminCsv).toContain('case_notes')

      // THEN: the admin-omitting allowlist still yields the value, because an
      // admin outranks a field allowlist on every other read path in the app.
      expect(adminCsv).toContain('escalated to review')
    }
  )

  test(
    "APP-FORMS-127: when app.analytics is configured, every successful submission emits an event_type='form_submission' row",
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: An app with analytics enabled on the full profile, which stores
      // the submission id on the event, and a contact form
      await startServerWithSchema({
        name: 'analytics-event-app',
        analytics: { profile: 'full' },
        tables: [
          {
            ...leadsTable,
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [
          {
            id: 1,
            name: 'contact',
            title: 'Contact',
            submitTo: { table: 'leads' },
            fields: [
              { kind: 'table-field', column: 'name', required: true },
              { kind: 'table-field', column: 'email', required: true },
            ],
          },
        ],
      })

      // WHEN: A successful submission lands
      const r = await request.post('/api/forms/contact/submissions', {
        data: { name: 'Event', email: 'event@x.example' },
      })
      expect(r.status()).toBe(201)

      // THEN: A row exists in system.analytics_events with event_type='form_submission'
      // (column is `timestamp`, not `created_at`)
      const events = await executeQuery(
        `SELECT event_type, properties
         FROM "system"."analytics_events"
         WHERE event_type = $1
         ORDER BY timestamp DESC LIMIT 1`,
        ['form_submission']
      )
      const row = events.rows[0] as {
        readonly event_type: string
        readonly properties: { formName: string; formId: number; submissionId: string }
      }
      expect(row.event_type).toBe('form_submission')
      expect(row.properties.formName).toBe('contact')
      expect(row.properties.formId).toBe(1)
      expect(row.properties.submissionId).toMatch(/^[0-9a-f]{8}-/i)
    }
  )

  test(
    'APP-FORMS-388: under the audience-only analytics profile, a submission event names the form and carries no submission id and one identifier shared by every submitter',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: an app on the audience-only profile with a public contact form
      await startServerWithSchema({
        name: 'audience-only-forms',
        analytics: { profile: 'audience-only' },
        tables: [
          {
            ...leadsTable,
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [
          {
            id: 1,
            name: 'contact',
            title: 'Contact',
            submitTo: { table: 'leads' },
            fields: [
              { kind: 'table-field', column: 'name', required: true },
              { kind: 'table-field', column: 'email', required: true },
            ],
          },
        ],
      })

      // WHEN: two people submit the form, each with their own browser
      for (const [name, email, userAgent] of [
        [
          'Amélie Laurent',
          'amelie.laurent@fr.example',
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
        ],
        [
          'Tomás Rivera',
          'tomas.rivera@es.example',
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:131.0) Gecko/20100101 Firefox/131.0',
        ],
      ] as const) {
        const response = await request.post('/api/forms/contact/submissions', {
          data: { name, email },
          headers: { 'User-Agent': userAgent },
        })
        expect(response.status()).toBe(201)
      }

      // THEN: both submissions are counted on the form, with no submission id
      const events = await executeQuery(
        `SELECT event_name, visitor_hash, session_hash, properties
         FROM "system"."analytics_events"
         WHERE event_type = $1`,
        ['form_submission']
      )
      const rows = events.rows as ReadonlyArray<{
        readonly event_name: string
        readonly visitor_hash: string
        readonly session_hash: string
        readonly properties: Record<string, unknown>
      }>
      expect(rows).toHaveLength(2)
      for (const row of rows) {
        expect(row.event_name).toBe('contact')
        expect(row.properties).toEqual({ formName: 'contact', formId: 1 })
      }

      // AND: they share one identifier, which is not the submitter digest the
      // submission ledger keeps
      expect(rows[1]?.visitor_hash).toBe(rows[0]?.visitor_hash)
      expect(rows[1]?.session_hash).toBe(rows[0]?.session_hash)
      const ledger = await executeQuery(
        `SELECT submitter_ip_hash FROM "system"."form_submissions" WHERE form_name = $1 AND submitter_ip_hash IS NOT NULL`,
        ['contact']
      )
      for (const entry of ledger.rows as ReadonlyArray<{ readonly submitter_ip_hash: string }>) {
        expect(rows[0]?.visitor_hash).not.toBe(entry.submitter_ip_hash)
      }
    }
  )

  test(
    'APP-FORMS-389: a submission sent with Sec-GPC: 1 or DNT: 1 is saved and records no analytics event, on every app',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      const contactForm = {
        id: 1,
        name: 'contact',
        title: 'Contact',
        submitTo: { table: 'leads' },
        fields: [
          { kind: 'table-field' as const, column: 'name', required: true },
          { kind: 'table-field' as const, column: 'email', required: true },
        ],
      }
      const openLeads = {
        ...leadsTable,
        permissions: {
          read: 'all' as const,
          create: 'all' as const,
          update: 'all' as const,
          delete: 'all' as const,
        },
      }
      const submissionEvents = async (): Promise<number> => {
        const result = await executeQuery(
          `SELECT COUNT(*) AS count FROM "system"."analytics_events" WHERE event_type = $1`,
          ['form_submission']
        )
        return Number(result.rows[0].count)
      }
      const ledgerRows = async (): Promise<number> => {
        const result = await executeQuery(
          `SELECT COUNT(*) AS count FROM "system"."form_submissions" WHERE form_name = $1`,
          ['contact']
        )
        return Number(result.rows[0].count)
      }

      // GIVEN: an app with analytics on and a public contact form (no option
      // reaches either signal)
      await startServerWithSchema({
        name: 'privacy-signal-forms',
        analytics: true,
        tables: [openLeads],
        forms: [contactForm],
      })

      // AND (control): a submission carrying no signal records its event, so
      // the absences below cannot pass on a form that never emits one
      const plain = await request.post('/api/forms/contact/submissions', {
        data: { name: 'Hélène Marchand', email: 'helene.marchand@fr.example' },
      })
      expect(plain.status()).toBe(201)
      await expect.poll(submissionEvents).toBe(1)

      // WHEN: a visitor whose browser sends Global Privacy Control submits
      const gpc = await request.post('/api/forms/contact/submissions', {
        data: { name: 'Jonas Weber', email: 'jonas.weber@de.example' },
        headers: { 'Sec-GPC': '1' },
      })
      // AND: a visitor whose browser sends Do Not Track submits
      const dnt = await request.post('/api/forms/contact/submissions', {
        data: { name: 'Sofia Rossi', email: 'sofia.rossi@it.example' },
        headers: { DNT: '1' },
      })

      // THEN: both submissions are saved, since they are the operator's data
      expect(gpc.status()).toBe(201)
      expect(dnt.status()).toBe(201)
      expect(await ledgerRows()).toBe(3)

      // AND: neither records an analytics event
      // A third plain submission is the barrier: once its event lands, any
      // event the two signalled submissions were going to write has landed too.
      const barrier = await request.post('/api/forms/contact/submissions', {
        data: { name: 'Pablo Ortega', email: 'pablo.ortega@es.example' },
      })
      expect(barrier.status()).toBe(201)
      await expect.poll(submissionEvents).toBe(2)
    }
  )

  // ============================================================================
  // @regression test — consolidated end-to-end walkthrough of the user story
  // ============================================================================

  test(
    'APP-FORMS-ANALYTICS-AND-RESPONSES-REGRESSION: admin list + detail + export + analytics + opt-out + analytics events',
    { tag: ['@regression', '@domain:forms'] },
    async ({ page, startServerWithSchema, request, executeQuery, createAuthenticatedAdmin }) => {
      test.setTimeout(60_000)
      const contactSubmissionEvents = async (): Promise<number> => {
        const result = await executeQuery(
          `SELECT COUNT(*) AS count FROM "system"."analytics_events" WHERE event_type = $1 AND event_name = $2`,
          ['form_submission', 'contact']
        )
        return Number(result.rows[0].count)
      }

      await test.step('APP-FORMS-118 + APP-FORMS-119 + APP-FORMS-120 + APP-FORMS-121 + APP-FORMS-122 + APP-FORMS-123 + APP-FORMS-124 + APP-FORMS-125 + APP-FORMS-126 + APP-FORMS-127: Boot an app with analytics enabled, a public contact form and an analytics-opted-out sibling', async () => {
        await startServerWithSchema({
          name: 'analytics-regression',
          auth: authConfig,
          analytics: true,
          tables: [
            {
              id: 1,
              name: 'leads',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
                { id: 2, name: 'email', type: 'email' as const, required: true },
                // Admin-read-only field exercises the CSV-redaction path
                // (APP-FORMS-126): the column header is retained and the value
                // is revealed because the requester (admin) is in the allowlist.
                { id: 3, name: 'ssn', type: 'single-line-text' as const },
              ],
            },
          ],
          forms: [
            {
              id: 1,
              name: 'contact',
              title: 'Contact',
              submitTo: { table: 'leads' },
              // Single-page layout (no `steps`) drives the APP-FORMS-124
              // assertion that `dropOffByStep` is null for non-multi-step forms.
              fields: [
                { kind: 'table-field', column: 'name', required: true },
                { kind: 'table-field', column: 'email', required: true },
                { kind: 'table-field', column: 'ssn', permissions: { read: ['admin'] } },
              ],
            },
            {
              id: 2,
              name: 'medical-intake',
              title: 'Medical Intake',
              submitTo: { table: 'leads' },
              analytics: { enabled: false },
              fields: [
                { kind: 'table-field', column: 'name', required: true },
                { kind: 'table-field', column: 'email', required: true },
              ],
            },
          ],
        })
        await createAuthenticatedAdmin({
          email: 'admin@example.com',
          password: 'SecurePass123!',
          name: 'Admin',
        })
        const booted = await request.get('/api/admin/forms')
        expect(booted.status()).toBe(200)
      })

      await test.step('APP-FORMS-127: submission emits analytics_events row; APP-FORMS-118: admin list shows the form', async () => {
        const submit = await request.post('/api/forms/contact/submissions', {
          data: { name: 'Regression', email: 'regression@x.example', ssn: '000-45-6789' },
        })
        expect(submit.status()).toBe(201)

        const events = await executeQuery(
          `SELECT count(*)::int AS n FROM "system"."analytics_events" WHERE event_type = $1`,
          ['form_submission']
        )
        expect((events.rows[0] as { n: number }).n).toBeGreaterThan(0)

        const list = await request.get('/api/admin/forms')
        expect(list.status()).toBe(200)
        const listBody = (await list.json()) as {
          readonly items: ReadonlyArray<{ readonly name: string }>
        }
        expect(listBody.items.map((f) => f.name)).toContain('contact')
      })

      await test.step('APP-FORMS-388: under the default audience-only profile, submission events name the form, carry no submission id and share one identifier', async () => {
        for (const [name, email, userAgent] of [
          [
            'Amélie Laurent',
            'amelie.laurent@fr.example',
            'Mozilla/5.0 (Macintosh) Safari/605.1.15',
          ],
          [
            'Tomás Rivera',
            'tomas.rivera@es.example',
            'Mozilla/5.0 (Windows NT 10.0) Firefox/131.0',
          ],
        ] as const) {
          const response = await request.post('/api/forms/contact/submissions', {
            data: { name, email },
            headers: { 'User-Agent': userAgent },
          })
          expect(response.status()).toBe(201)
        }
        const events = await executeQuery(
          `SELECT visitor_hash, session_hash, properties FROM "system"."analytics_events"
           WHERE event_type = $1 AND event_name = $2`,
          ['form_submission', 'contact']
        )
        const rows = events.rows as ReadonlyArray<{
          readonly visitor_hash: string
          readonly session_hash: string
          readonly properties: Record<string, unknown>
        }>
        expect(rows.length).toBeGreaterThanOrEqual(3)
        for (const row of rows) {
          expect(row.properties).toEqual({ formName: 'contact', formId: 1 })
          expect(row.visitor_hash).toBe(rows[0]?.visitor_hash)
          expect(row.session_hash).toBe(rows[0]?.session_hash)
        }
      })

      await test.step('APP-FORMS-389: a submission sent with Sec-GPC: 1 or DNT: 1 is saved and records no analytics event', async () => {
        const before = await contactSubmissionEvents()
        for (const [name, email, headers] of [
          ['Jonas Weber', 'jonas.weber@de.example', { 'Sec-GPC': '1' }],
          ['Sofia Rossi', 'sofia.rossi@it.example', { DNT: '1' }],
        ] as const) {
          const response = await request.post('/api/forms/contact/submissions', {
            data: { name, email },
            headers,
          })
          expect(response.status()).toBe(201)
        }
        // A plain submission is the barrier: once its event lands, any event
        // the two signalled submissions were going to write has landed too.
        const barrier = await request.post('/api/forms/contact/submissions', {
          data: { name: 'Pablo Ortega', email: 'pablo.ortega@es.example' },
        })
        expect(barrier.status()).toBe(201)
        await expect.poll(contactSubmissionEvents).toBe(before + 1)
      })

      await test.step('APP-FORMS-120: status filter returns only matching rows', async () => {
        // Seed mixed-status submissions so the `status=received` filter has both
        // a matching subset (received) and a non-matching subset to exclude.
        await seedSubmission(executeQuery, {
          formName: 'contact',
          status: 'received',
          data: { name: 'Received', email: 'received@x.example' },
        })
        await seedSubmission(executeQuery, {
          formName: 'contact',
          status: 'done',
          data: { name: 'Done', email: 'done@x.example' },
        })
        await seedSubmission(executeQuery, {
          formName: 'contact',
          status: 'spam',
          data: { name: 'Spam', email: 'spam@bot.example' },
        })

        const filtered = await request.get('/api/admin/forms/contact/submissions?status=received')
        expect(filtered.status()).toBe(200)
        const body = (await filtered.json()) as {
          readonly items: ReadonlyArray<{ readonly status: string }>
        }
        // At least the explicitly-seeded `received` row is returned; the
        // done/spam seeds must be excluded.
        expect(body.items.length).toBeGreaterThanOrEqual(1)
        for (const item of body.items) {
          expect(item.status).toBe('received')
        }
      })

      await test.step('APP-FORMS-124: single-page form returns dropOffByStep: null', async () => {
        const analytics = await request.get('/api/admin/forms/contact/analytics')
        expect(analytics.status()).toBe(200)
        const body = (await analytics.json()) as { readonly dropOffByStep: unknown }
        // `contact` is a single-page form (no `steps`), so dropOffByStep is null.
        expect(body.dropOffByStep).toBeNull()
      })

      await test.step('APP-FORMS-126: admin export reveals admin-read-only field value', async () => {
        const csv = await request.get('/api/admin/forms/contact/submissions/export?format=csv')
        expect(csv.status()).toBe(200)
        const text = await csv.text()
        // admin is in the `permissions.read` allowlist, so the column header is
        // retained AND the raw value is revealed (not blanked).
        expect(text).toContain('ssn')
        expect(text).toContain('000-45-6789')
      })

      await test.step('APP-FORMS-121: detail endpoint returns the seeded submission', async () => {
        const ledger = await getLatestSubmissionByFormName(executeQuery, 'contact')
        const detail = await request.get(`/api/admin/forms/contact/submissions/${ledger.id}`)
        expect(detail.status()).toBe(200)
      })

      await test.step('APP-FORMS-122: export CSV inline for a small data set', async () => {
        const csv = await request.get('/api/admin/forms/contact/submissions/export?format=csv')
        expect(csv.status()).toBe(200)
        expect(csv.headers()['content-type']).toMatch(/text\/csv/)
      })

      await test.step('APP-FORMS-123: analytics aggregate returns totalCount + window-filtered data', async () => {
        const analytics = await request.get('/api/admin/forms/contact/analytics')
        expect(analytics.status()).toBe(200)
        const body = (await analytics.json()) as { readonly totalCount: number }
        expect(body.totalCount).toBeGreaterThanOrEqual(1)
      })

      await test.step('APP-FORMS-125: an analytics-opted-out form reports disabled while per-submission inspection still works', async () => {
        const analytics = await request.get('/api/admin/forms/medical-intake/analytics')
        expect(analytics.status()).toBe(200)
        const body = (await analytics.json()) as { readonly disabled?: boolean }
        expect(body.disabled).toBe(true)

        const seed = await seedSubmission(executeQuery, {
          formName: 'medical-intake',
          data: { name: 'Patient', email: 'patient@x.example' },
        })
        const detail = await request.get(`/api/admin/forms/medical-intake/submissions/${seed.id}`)
        expect(detail.status()).toBe(200)
      })

      await test.step('APP-FORMS-119: the submissions list pages through a cursor, newest first, without repeating a row', async () => {
        for (let i = 0; i < 60; i++) {
          await seedSubmission(executeQuery, {
            formName: 'contact',
            data: { name: `User ${i}`, email: `u${i}@x.example` },
            submittedAt: { offsetMinutes: i },
          })
        }

        const page1 = await request.get('/api/admin/forms/contact/submissions?limit=50')
        expect(page1.status()).toBe(200)
        const page1Body = (await page1.json()) as {
          readonly items: ReadonlyArray<{ readonly id: string; readonly submittedAt: string }>
          readonly nextCursor: string | null
        }
        expect(page1Body.items).toHaveLength(50)
        expect(page1Body.nextCursor).toBeTruthy()

        // Newest first: each row's timestamp is no later than its predecessor's.
        const timestamps = page1Body.items.map((i) => Date.parse(i.submittedAt))
        for (let i = 1; i < timestamps.length; i++) {
          expect(timestamps[i]!).toBeLessThanOrEqual(timestamps[i - 1]!)
        }

        const page2 = await request.get(
          `/api/admin/forms/contact/submissions?limit=50&cursor=${encodeURIComponent(page1Body.nextCursor ?? '')}`
        )
        expect(page2.status()).toBe(200)
        const page2Body = (await page2.json()) as {
          readonly items: ReadonlyArray<{ readonly id: string }>
          readonly nextCursor: string | null
        }
        expect(page2Body.items.length).toBeGreaterThan(0)
        expect(page2Body.items.length).toBeLessThan(50)
        expect(page2Body.nextCursor).toBeNull()

        // The cursor advanced: no row is served twice.
        const firstIds = new Set(page1Body.items.map((i) => i.id))
        for (const item of page2Body.items) {
          expect(firstIds.has(item.id)).toBe(false)
        }
      })

      // ── Story 1: an admin exports every field, including one whose allowlist omits admin

      {
        await test.step('APP-FORMS-ANALYTICS-REGRESSION-2: an admin exports every field, including one whose allowlist omits admin', async () => {
          await startServerWithSchema(
            {
              name: 'export-admin-override-regression-app',
              auth: authConfig,
              tables: [
                {
                  id: 1,
                  name: 'applications',
                  fields: [
                    { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
                    { id: 2, name: 'ssn', type: 'single-line-text' as const },
                    { id: 3, name: 'case_notes', type: 'long-text' as const },
                  ],
                },
              ],
              forms: [
                {
                  id: 1,
                  name: 'application',
                  title: 'Application',
                  submitTo: { table: 'applications' },
                  fields: [
                    { kind: 'table-field', column: 'name', required: true },
                    { kind: 'table-field', column: 'ssn', permissions: { read: ['admin'] } },
                    {
                      kind: 'table-field',
                      column: 'case_notes',
                      permissions: { read: ['member'] },
                    },
                  ],
                },
              ],
            },
            { freshDatabase: true }
          )
          await createAuthenticatedAdmin({
            email: 'admin@example.com',
            password: 'SecurePass123!',
            name: 'Admin',
          })
          await seedSubmission(executeQuery, {
            formName: 'application',
            data: { name: 'Patient', ssn: '000-45-6789', case_notes: 'escalated to review' },
          })
        })

        await test.step('APP-FORMS-178: admin export reveals a field whose allowlist omits admin', async () => {
          const adminExport = await request.get(
            '/api/admin/forms/application/submissions/export?format=csv'
          )
          expect(adminExport.status()).toBe(200)
          const adminCsv = await adminExport.text()

          // Positive control: unrestricted and admin-allowlisted values present.
          expect(adminCsv).toContain('Patient')
          expect(adminCsv).toContain('000-45-6789')
          expect(adminCsv).toContain('case_notes')

          // The admin override should carry past an allowlist that omits admin.
          expect(adminCsv).toContain('escalated to review')
        })
      }

      // ── Story 2: an operator exports an empty inbox and a populated one, and both save as named CSV files with a header row

      {
        await test.step('APP-FORMS-EXPORT-SHAPE-REGRESSION: an operator exports an empty inbox and a populated one, and both save as named CSV files with a header row', async () => {
          await startServerWithSchema(exportApp, { freshDatabase: true })
          await createAuthenticatedAdmin({
            email: 'admin@example.com',
            password: 'SecurePass123!',
            name: 'Admin',
          })
        })

        await test.step('APP-FORMS-179: the empty inbox exports a header-only table', async () => {
          const res = await request.get('/api/admin/forms/contact/submissions/export?format=csv')
          const body = await res.text()
          expect(body.length).toBeGreaterThan(0)
          expect(body.trim().split('\n')).toHaveLength(1)
          expect(body.split('\n')[0]).toMatch(/email/i)
        })

        await test.step('APP-FORMS-180: the export is a named attachment', async () => {
          const res = await request.get('/api/admin/forms/contact/submissions/export?format=csv')
          expect(res.headers()['content-disposition']).toMatch(/attachment/)
          expect(res.headers()['content-disposition']).toMatch(/contact/)
        })

        await test.step('APP-FORMS-122: a populated inbox still exports header + rows', async () => {
          await seedSubmission(executeQuery, {
            formName: 'contact',
            data: { name: 'Rosa Delgado', email: 'rosa@example.com' },
          })
          const res = await request.get('/api/admin/forms/contact/submissions/export?format=csv')
          const body = await res.text()
          expect(body.split('\n')[0]).toMatch(/email/i)
          expect(body).toContain('rosa@example.com')
        })
      }

      // ── Story 3: a software company's demo request carries its tracking pixels behind consent

      {
        await test.step('APP-FORMS-TRACKING-003: a tracker naming a purpose the app does not declare is refused', async () => {
          await expect(
            startServerWithSchema(trackingApp({ metaPurpose: 'advertising' }))
          ).rejects.toThrow(/demo-request[\s\S]*meta-pixel[\s\S]*advertising/)
        })

        await test.step('APP-FORMS-TRACKING-006: trackers beside an edit link or save and resume are refused', async () => {
          await expect(
            startServerWithSchema(
              trackingApp({ demoExtra: { editAfterSubmit: { window: '48h' } } })
            )
          ).rejects.toThrow(/demo-request[\s\S]*editAfterSubmit/)
          await expect(
            startServerWithSchema(trackingApp({ demoExtra: { saveAndResume: { enabled: true } } }))
          ).rejects.toThrow(/demo-request[\s\S]*saveAndResume/)
        })

        await test.step('APP-FORMS-TRACKING-008: a Tag Manager container is refused, naming the form and the provider', async () => {
          await expect(
            startServerWithSchema(trackingApp({ withTagManager: true }))
          ).rejects.toThrow(/demo-request[\s\S]*google-tag-manager/)
        })

        await test.step('APP-FORMS-TRACKING-001 + APP-FORMS-TRACKING-005: nothing loads before consent, each tracker after, and only this form names their hosts', async () => {
          // Reboot: the demo request app, on a fresh database
          await startServerWithSchema(trackingApp({ withAds: true }), { freshDatabase: true })
          const tracked = (await request.get('/forms/demo-request')).headers()
          expect(tracked['content-security-policy']).toContain('https://connect.facebook.net')
          const plain = (await request.get('/forms/newsletter')).headers()
          expect(plain['content-security-policy'] ?? '').not.toContain('googletagmanager.com')
          const fetched = await stubTrackers(page)
          await page.goto('/forms/demo-request?utm_source=newsletter')
          expect(fetched()).toEqual([])
          await page.getByRole('button', { name: 'Accept all', exact: true }).click()
          await expect.poll(() => fetched().length).toBeGreaterThanOrEqual(2)
          expect(fetched().join(' ')).not.toContain('utm_source')
        })

        await test.step('APP-FORMS-TRACKING-008 + APP-FORMS-TRACKING-009: the pixel configures nothing on its own, and the policy restricts no image', async () => {
          await expect.poll(async () => metaCalls(page)).toContain('["init","000000000000000"]')
          const calls = await metaCalls(page)
          const autoConfig = calls.indexOf('["set","autoConfig",false,"000000000000000"]')
          expect(autoConfig).toBeGreaterThanOrEqual(0)
          expect(autoConfig).toBeLessThan(calls.indexOf('["init","000000000000000"]'))
          const policy =
            (await request.get('/forms/demo-request')).headers()['content-security-policy'] ?? ''
          expect(policy).toMatch(/script-src [^;]*https:\/\/connect\.facebook\.net/)
          expect(policy).toMatch(/connect-src /)
          expect(policy).not.toMatch(/img-src/)
        })

        await test.step('APP-FORMS-TRACKING-002: an accepted submission tells each tracker once, with no answer', async () => {
          await page.getByLabel('Work email').fill('ilse.vogel@kestrel.example')
          await page.getByLabel('Company').fill('Kestrel Freight')
          await page.getByRole('button', { name: 'Request my demo' }).click()
          await expect
            .poll(async () => conversions(page))
            .toEqual({ lead: 1, tagManager: 0, meta: 1, ads: 1 })
          const seen = await trackerTraffic(page)
          expect(seen).not.toContain('ilse.vogel')
          expect(seen).not.toContain('Kestrel Freight')
        })

        await test.step('APP-FORMS-TRACKING-004: no banner and no tracker at ?embed=true', async () => {
          await page.goto('/forms/demo-request?embed=true')
          await expect(page.getByLabel('Work email')).toBeVisible()
          await expect(page.getByRole('button', { name: 'Accept all', exact: true })).toHaveCount(0)
          await expect(page.locator('script[data-form-tracker]')).toHaveCount(0)
        })

        await test.step("APP-FORMS-TRACKING-007: a placing page keeps its address and draws no tracker, the form's own page keeps only lang", async () => {
          const fetched = await stubTrackers(page)
          await page.goto('/?view=table&page=2')
          await expect(page.getByLabel('Work email')).toBeVisible()
          await page.waitForLoadState('load')
          await expect(page.locator('script[data-form-tracker]')).toHaveCount(0)
          expect(new URL(page.url()).search).toBe('?view=table&page=2')
          await page.goto('/forms/demo-request?lang=fr&utm_source=newsletter')
          await expect.poll(() => page.url()).not.toContain('utm_source')
          expect(new URL(page.url()).searchParams.get('lang')).toBe('fr')
          expect(fetched().join(' ')).not.toContain('utm_source')
        })
      }

      // ── Story: a results summary respondents may read
      {
        const sessions = () => summaryOf(page, 'Which session did you prefer?')

        await test.step('APP-FORMS-RESULTS-006: results naming an unknown, an email, a write-only or a latest-on-choice question are refused when the config is read', async () => {
          for (const [questions, named] of [
            [[{ name: 'favourite_teacher' }], 'favourite_teacher'],
            [[{ name: 'email' }], 'email'],
            [[{ name: 'staff_note' }], 'staff_note'],
            [[{ name: 'favourite_session', latest: 3 }], 'favourite_session'],
          ] as const) {
            await expect(startServerWithSchema(withQuestions(questions)), named).rejects.toThrow(
              new RegExp(`workshop-feedback[\\s\\S]*${named}`)
            )
          }
        })

        await test.step('APP-FORMS-RESULTS-003: until minAnswers the page says how many answers are awaited and shows no figure', async () => {
          await startServerWithSchema(feedbackApp(), { freshDatabase: true })
          await sendFeedback(request, FIVE_ANSWERS.slice(0, 3))
          await page.goto('/forms/workshop-feedback/results')
          await expect(
            page.getByText('Results appear once 2 more people have answered')
          ).toBeVisible()
          await expect(page.locator('body')).not.toContainText('terrace')
          await sendFeedback(request, FIVE_ANSWERS.slice(3, 4))
        })

        await test.step('APP-FORMS-RESULTS-001 + APP-FORMS-RESULTS-002: the fifth respondent follows « See the results » and reads the counts, shares, average, shared words and latest answers', async () => {
          await page.goto('/feedback')
          await page.getByRole('textbox', { name: 'Email' }).fill('noah.fischer@example.org')
          await page.getByRole('radio', { name: 'Pottery' }).check()
          await page
            .getByRole('radiogroup', { name: 'Overall, how was it?' })
            .getByRole('radio', { name: '4', exact: true })
            .click()
          await page
            .getByRole('textbox', { name: 'Anything to tell us?' })
            .fill('Clay, clay, CLAY everywhere, worth it')
          await page.getByRole('button', { name: 'Submit' }).click()
          await expect(page.getByText('Thank you for your feedback')).toBeVisible()
          await page.getByRole('link', { name: 'See the results' }).click()
          await expect(page).toHaveURL(/\/feedback\/results$/)
          await expect(sessions().getByRole('row', { name: /Pottery/ })).toContainText('60%')
          await expect(sessions().getByRole('row', { name: /Bookbinding/ })).toContainText('0%')
          await expect(sessions()).toContainText('5 answers')
          await expect(summaryOf(page, 'Overall, how was it?')).toContainText('Average: 4.4')
          expect(new Set(await summaryWords(page, 'Anything to tell us?'))).toEqual(
            new Set(['clay', 'lovely', 'teacher', 'terrace'])
          )
          const comments = summaryOf(page, 'Anything to tell us?')
          await expect(comments.locator('[data-word="clay"]')).toContainText('2')
          await expect(
            comments.getByRole('list', { name: 'Latest answers' }).getByRole('listitem')
          ).toHaveText(['Clay, clay, CLAY everywhere, worth it', 'Add an evening session'])
        })

        await test.step('APP-FORMS-RESULTS-008: the French summary writes its words and decimals the French way, at 320 pixels', async () => {
          await page.setViewportSize({ width: 320, height: 640 })
          await page.goto('/forms/workshop-feedback/results?lang=fr')
          await expect(summaryOf(page, 'Overall, how was it?')).toContainText(/Moyenne\s:\s4,4/)
          await expect(sessions()).toContainText('5 réponses')
          expect(
            await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
          ).toBe(true)
          await page.setViewportSize({ width: 1280, height: 720 })
        })

        await test.step('APP-FORMS-RESULTS-003: a deleted submission stops counting at the next request', async () => {
          await executeQuery(
            `DELETE FROM system.form_submissions WHERE form_name = 'workshop-feedback' AND data->>'email' = 'noah.fischer@example.org'`
          )
          await page.goto('/forms/workshop-feedback/results')
          await expect(
            page.getByText('Results appear once 1 more person has answered')
          ).toBeVisible()
        })

        await test.step('APP-FORMS-RESULTS-004: an audience the reader is outside of answers as an unknown form; an admitted reader is served private, no-store', async () => {
          await startServerWithSchema(
            feedbackApp({
              results: {
                audience: ['member'],
                questions: [{ name: 'favourite_session' }],
                minAnswers: 1,
              },
            }),
            { freshDatabase: true }
          )
          await sendFeedback(request, FIVE_ANSWERS.slice(0, 1))
          const refused = await request.get('/forms/workshop-feedback/results')
          const nothing = await request.get('/forms/no-such-form/results')
          expect(refused.status()).toBe(nothing.status())
          expect(refused.headers()['cache-control']).toBe(nothing.headers()['cache-control'])
        })

        await test.step('APP-FORMS-RESULTS-005: behind a shared password the results address shows the prompt until the password is typed', async () => {
          await startServerWithSchema(
            {
              ...feedbackApp({
                access: { require: 'all' as const, password: '$env.FEEDBACK_PASSWORD' },
                results: {
                  audience: 'all' as const,
                  minAnswers: 1,
                  questions: [{ name: 'favourite_session' }],
                },
              }),
              env: [
                { key: 'FEEDBACK_PASSWORD', description: 'Feedback form password', required: true },
              ],
            },
            { env: { FEEDBACK_PASSWORD: 'glaze-meadow-19' }, freshDatabase: true }
          )
          const form = await request.get('/forms/workshop-feedback')
          const results = await request.get('/forms/workshop-feedback/results')
          expect(results.status()).toBe(form.status())
          expect(await results.text()).not.toContain('Pottery')
          await page.goto('/forms/workshop-feedback')
          await page.getByLabel('Password').fill('glaze-meadow-19')
          await page.getByRole('button', { name: 'Unlock' }).click()
          await sendFeedback(page.request, FIVE_ANSWERS.slice(0, 1))
          await page.goto('/forms/workshop-feedback/results')
          await expect(sessions()).toContainText('1 answer')
        })

        await test.step('APP-FORMS-RESULTS-007: option labels and latest answers are text, and the form’s trackers load nothing', async () => {
          await startServerWithSchema(
            {
              ...feedbackApp({
                analytics: {
                  trackers: [
                    {
                      provider: 'google-analytics' as const,
                      id: 'G-XXXXXXXXXX',
                      consent: 'marketing',
                    },
                  ],
                },
                fields: [
                  { kind: 'table-field' as const, column: 'email', label: 'Email', required: true },
                  {
                    kind: 'standalone' as const,
                    name: 'comments',
                    label: 'Anything to tell us?',
                    inputType: 'long-text' as const,
                  },
                ],
                results: {
                  audience: 'all' as const,
                  minAnswers: 1,
                  questions: [{ name: 'comments', latest: 1 }],
                },
              }),
              consent: {
                purposes: [
                  {
                    id: 'marketing',
                    label: 'Marketing',
                    description: 'Measures which posts bring answers.',
                  },
                ],
                policyHref: '/privacy',
              },
            },
            { freshDatabase: true }
          )
          await sendFeedback(request, [
            {
              email: 'ines.moreau@example.org',
              comments: '<script>window.__pwned = true</script>Great kiln',
            },
          ])
          const fetched = await stubTrackers(page)
          await page.goto('/forms/workshop-feedback/results')
          await expect(
            page.getByText('<script>window.__pwned = true</script>Great kiln')
          ).toBeVisible()
          expect(
            await page.evaluate(() => (window as { __pwned?: boolean }).__pwned)
          ).toBeUndefined()
          expect(fetched()).toEqual([])
        })

        await test.step('APP-FORMS-RESULTS-011: an administrators’ summary of a form on a table read row by row counts every booking', async () => {
          await startServerWithSchema(
            bookingApp(bookingTable(BEGINNERS_ONLY), {
              audience: ['admin'],
              minAnswers: 1,
              questions: [{ name: 'level' }],
            }),
            { freshDatabase: true }
          )
          for (const [email, level] of [
            ['ines.moreau@example.org', 'beginner'],
            ['tom.becker@example.org', 'beginner'],
            ['sara.haddad@example.org', 'advanced'],
          ] as const) {
            const sent = await request.post('/api/forms/workshop-booking/submissions', {
              data: { email, level },
            })
            expect(sent.status()).toBe(201)
          }
          await createAuthenticatedAdmin({ email: 'clara.weiss@pottery-studio.example' })
          const summary = await request.get('/forms/workshop-booking/results')
          expect(summary.status()).toBe(200)
          expect(await summary.text()).toContain('3 answers')
        })

        await test.step('APP-FORMS-RESULTS-009 + APP-FORMS-RESULTS-010: a masked column, and a table read row by row for readers who do not read every row, are refused when the config is read', async () => {
          await expect(
            startServerWithSchema(
              bookingApp(bookingTable(MASKED_NOTES), {
                audience: ['member'],
                questions: [{ name: 'payment_note' }],
              })
            )
          ).rejects.toThrow(/workshop-booking[\s\S]*payment_note[\s\S]*mask/i)
          await expect(
            startServerWithSchema(
              bookingApp(bookingTable(BEGINNERS_ONLY), {
                audience: 'all' as const,
                questions: [{ name: 'level' }],
              })
            )
          ).rejects.toThrow(/workshop-booking[\s\S]*level[\s\S]*row/i)
          await expect(
            startServerWithSchema(
              bookingApp(bookingTable(BEGINNERS_ONLY), {
                audience: ['admin'],
                questions: [{ name: 'comments', latest: 3 }],
              })
            )
          ).rejects.toThrow(/workshop-booking[\s\S]*comments[\s\S]*latest/i)
        })

        await test.step('APP-FORMS-RESULTS-012: a second reading while the answers are unchanged reads no stored answer, and a new answer counts at the next one', async () => {
          // Reboot: the feedback form, the operator's row count on, on a fresh database
          await startServerWithSchema(feedbackApp(), {
            env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
            freshDatabase: true,
          })
          await sendFeedback(request, FIVE_ANSWERS)
          const first = await request.get('/forms/workshop-feedback/results')
          expect(Number(first.headers()['x-sovrium-db-rows'])).toBeGreaterThanOrEqual(5)
          const second = await request.get('/forms/workshop-feedback/results')
          expect(await second.text()).toContain('5 answers')
          expect(Number(second.headers()['x-sovrium-db-rows'])).toBeLessThan(5)
          await sendFeedback(request, [{ ...FIVE_ANSWERS[0], email: 'lina.roussel@example.org' }])
          expect(await (await request.get('/forms/workshop-feedback/results')).text()).toContain(
            '6 answers'
          )
        })

        await test.step('APP-FORMS-RESULTS-014 + APP-FORMS-RESULTS-015 + APP-FORMS-RESULTS-016: each question awaits its own minAnswers, long words and answers are bounded, and Other has its row', async () => {
          await startServerWithSchema(
            feedbackApp({
              fields: feedbackForm().fields.map((field) =>
                'name' in field && field.name === 'favourite_session'
                  ? { ...field, other: {} }
                  : field
              ),
              results: {
                audience: 'all' as const,
                minAnswers: 3,
                questions: [
                  { name: 'favourite_session' },
                  { name: 'overall' },
                  { name: 'comments', latest: 1 },
                ],
              },
            }),
            { freshDatabase: true }
          )
          const longAnswer = `${'The glaze workshop ran long and we loved every minute of it. '.repeat(41)}End`
          await sendFeedback(request, [
            {
              ...FIVE_ANSWERS[0],
              favourite_session: 'Raku firing',
              comments: `${LONG_WORD} is a long word`,
            },
            { ...FIVE_ANSWERS[1], overall: undefined, comments: `A long day, ${LONG_WORD}` },
            { ...FIVE_ANSWERS[2], overall: undefined, comments: longAnswer },
          ])
          await page.goto('/forms/workshop-feedback/results')
          await expect(sessions().getByRole('row', { name: /Other/ })).toContainText('33%')
          const overall = summaryOf(page, 'Overall, how was it?')
          await expect(overall).toContainText('Results appear once 2 more people have answered')
          await expect(overall).not.toContainText('Average')
          const comments = summaryOf(page, 'Anything to tell us?')
          await expect(comments.locator('[data-word="long"]')).toHaveCount(1)
          await expect(comments.locator(`[data-word="${LONG_WORD.toLowerCase()}"]`)).toHaveCount(0)
          const latest = comments
            .getByRole('list', { name: 'Latest answers' })
            .getByRole('listitem')
          expect(((await latest.first().textContent()) ?? '').length).toBeLessThanOrEqual(2001)
        })

        await test.step('APP-FORMS-RESULTS-013: the results under the form’s own path count against the per-address limit', async () => {
          await startServerWithSchema(feedbackApp(), {
            rateLimitWindowSeconds: 60,
            env: { API_IP_RATE_LIMIT: '3' },
            freshDatabase: true,
          })
          const statuses: number[] = []
          for (let reading = 0; reading < 4; reading += 1) {
            statuses.push((await request.get('/feedback/results')).status())
          }
          expect(statuses.slice(0, 3)).not.toContain(429)
          expect(statuses[3]).toBe(429)
        })
      }
    }
  )
})

/**
 * THE CSV EXPORT NAMES ITS FILE AND ALWAYS CARRIES ITS HEADER ROW
 *
 * A filter that matches nothing exports a table with columns and no rows: "Your filter
 * matched nothing" and "the export broke" are different facts, and an unnamed empty
 * file would collapse them. The export is the `forms.submissions.export` registry entry
 * (`src/application/use-cases/admin/forms-read-operations.ts`), which names the
 * download with `buildCsvAttachmentDisposition`.
 *
 * `APP-FORMS-122` covers the populated case by its line count; -179 pins the HEADER for
 * both populations.
 */
test.describe('US-FORMS-ANALYTICS-AND-RESPONSES: a CSV export is always a named, well-formed table', () => {
  test(
    'APP-FORMS-179: an export matching ZERO rows still returns the header row — an empty table, not an empty file',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: a form with NO submissions at all
      await startServerWithSchema(exportApp)
      await createAuthenticatedAdmin({
        email: 'admin@example.com',
        password: 'SecurePass123!',
        name: 'Admin',
      })

      // WHEN: the operator exports
      const res = await request.get('/api/admin/forms/contact/submissions/export?format=csv')

      // THEN: 200 with a real CSV body carrying the column header the caller
      // already knew. A spreadsheet opening this file must show the columns and
      // no rows — which is the true statement — rather than refusing to open a
      // zero-byte file, which reads as a broken export.
      expect(res.status()).toBe(200)
      expect(res.headers()['content-type']).toMatch(/text\/csv/)
      const body = await res.text()
      expect(body.length).toBeGreaterThan(0)
      const [header] = body.split('\n')
      expect(header).toBeTruthy()
      expect(header).toMatch(/name/i)
      expect(header).toMatch(/email/i)
      // AND: no DATA rows — the header is the whole table.
      expect(body.trim().split('\n')).toHaveLength(1)
    }
  )

  test(
    'APP-FORMS-180: every CSV export carries a Content-Disposition attachment filename, so the browser saves it under a name the operator can find again',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a form with one submission, so this is the ORDINARY path and not an edge
      // case
      await startServerWithSchema(exportApp)
      await createAuthenticatedAdmin({
        email: 'admin@example.com',
        password: 'SecurePass123!',
        name: 'Admin',
      })
      await seedSubmission(executeQuery, {
        formName: 'contact',
        data: { name: 'Rosa Delgado', email: 'rosa@example.com' },
      })

      // WHEN: the operator exports
      const res = await request.get('/api/admin/forms/contact/submissions/export?format=csv')

      // THEN: the response names the download. Without this the browser renders
      // the CSV in the tab instead of saving it, and a `window.location.href`
      // export navigates the operator out of the console to look at it.
      expect(res.status()).toBe(200)
      const disposition = res.headers()['content-disposition']
      expect(disposition).toMatch(/attachment/)
      expect(disposition).toMatch(/filename=/)
      // AND: the filename identifies WHICH form was exported — an operator
      // exporting three inboxes must not end up with three same-named files.
      expect(disposition).toMatch(/contact/)
    }
  )
})

test.describe('US-FORMS-ANALYTICS-AND-RESPONSES: tracking pixels under consent', () => {
  // ============================================================================
  // Tracking pixels under consent (APP-FORMS-TRACKING-001 to -005).
  // ============================================================================

  test(
    'APP-FORMS-TRACKING-001: a form with trackers draws the consent banner and loads nothing from a provider until its purpose is accepted, then loads each declared id; refusing loads none',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, browser, startServerWithSchema }) => {
      // GIVEN: The demo request form with Google Analytics and the Meta Pixel behind marketing
      const { url } = await startServerWithSchema(trackingApp())
      const fetched = await stubTrackers(page)

      // WHEN: A visitor opens the form
      await page.goto('/forms/demo-request')

      // THEN: The banner asks, and nothing has been asked of a provider
      const accept = page.getByRole('button', { name: 'Accept all', exact: true })
      await expect(accept).toBeVisible()
      await expect(page.getByRole('heading', { name: 'Request a demo' })).toBeVisible()
      expect(fetched()).toEqual([])

      // WHEN: She accepts
      await accept.click()

      // THEN: Each declared tracker loads with its id, and no other provider script
      await expect.poll(() => fetched().length).toBeGreaterThanOrEqual(2)
      const loaded = fetched()
      expect(loaded.some((address) => address.includes('gtag/js?id=G-XXXXXXXXXX'))).toBe(true)
      expect(loaded.some((address) => address.includes('connect.facebook.net/'))).toBe(true)
      expect(loaded.some((address) => address.includes('gtm.js'))).toBe(false)

      // WHEN: Another visitor refuses, and reloads the form
      const refusing = await browser.newContext({ baseURL: url })
      const other = await refusing.newPage()
      const otherFetched = await stubTrackers(other)
      await other.goto('/forms/demo-request')
      await other.getByRole('button', { name: 'Refuse all', exact: true }).click()
      await other.reload()
      await expect(other.getByRole('heading', { name: 'Request a demo' })).toBeVisible()

      // THEN: No provider was asked for anything
      expect(otherFetched()).toEqual([])
      await refusing.close()
    }
  )

  test(
    'APP-FORMS-TRACKING-002: an accepted submission tells each accepted tracker once, with the form name and no answer, and a refused submission tells none',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: The demo request form with its three trackers accepted, and a company already on file
      await startServerWithSchema(trackingApp({ withAds: true }))
      await executeQuery(
        `INSERT INTO demo_requests (work_email, company) VALUES ('nora.berg@lumen.example', 'Lumen')`
      )
      await stubTrackers(page)
      await page.goto('/forms/demo-request')
      await page.getByRole('button', { name: 'Accept all', exact: true }).click()

      // WHEN: Someone sends an address already on file, which the server refuses
      await page.getByLabel('Work email').fill('nora.berg@lumen.example')
      await page.getByLabel('Company').fill('Lumen Analytics')
      await page.getByRole('button', { name: 'Request my demo' }).click()
      // The visitor may not read the table, so the taken address is refused without naming the
      // field (the engine's anti-enumeration answer for a unique value): the generic refusal shows
      await expect(page.getByText('The submission could not be stored.')).toBeVisible()

      // THEN: No tracker is told of a submission
      expect(await conversions(page)).toEqual({ lead: 0, tagManager: 0, meta: 0, ads: 0 })

      // WHEN: She sends her own address instead
      await page.getByLabel('Work email').fill('ilse.vogel@kestrel.example')
      await page.getByLabel('Company').fill('Kestrel Freight')
      await page.getByRole('button', { name: 'Request my demo' }).click()

      // THEN: Each tracker is told once, Analytics with the form's name
      await expect
        .poll(async () => conversions(page))
        .toEqual({
          lead: 1,
          tagManager: 0,
          meta: 1,
          ads: 1,
        })
      const seen = await trackerTraffic(page)
      expect(seen).toContain('"form_name":"demo-request"')
      expect(seen).toContain('AW-0000000000/abcDEF123')

      // THEN: None of her answers reached a tracker
      expect(seen).not.toContain('ilse.vogel')
      expect(seen).not.toContain('kestrel')
      expect(seen).not.toContain('Kestrel Freight')
    }
  )

  test(
    'APP-FORMS-TRACKING-003: a tracker naming a purpose the app does not declare, or on an app without consent, is refused when the config is read, naming the form, the provider and the purpose',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: The Meta Pixel held behind an advertising purpose the app does not declare
      // WHEN: The config is read
      // THEN: It is refused, naming the form, the provider and the purpose
      await expect(
        startServerWithSchema(trackingApp({ metaPurpose: 'advertising' }))
      ).rejects.toThrow(/demo-request[\s\S]*meta-pixel[\s\S]*advertising/)

      // GIVEN: The same trackers on an app that declares no consent at all
      // THEN: It is refused, naming the form and the purpose
      await expect(startServerWithSchema(trackingApp({ withoutConsent: true }))).rejects.toThrow(
        /demo-request[\s\S]*marketing/
      )

      // GIVEN (control): Every tracker behind the declared marketing purpose
      await startServerWithSchema(trackingApp())

      // THEN: It boots and serves the form
      expect((await request.get('/forms/demo-request')).status()).toBe(200)
    }
  )

  test(
    "APP-FORMS-TRACKING-004: once accepted, the trackers run on the form's own page, but neither a banner nor a tracker is drawn at ?embed=true, nor a tracker on the closed page of a form that declares them",
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The demo request, and a closed webinar form with the same trackers
      await startServerWithSchema(trackingApp())
      const fetched = await stubTrackers(page)

      // WHEN: A visitor accepts on the demo request's own page
      await page.goto('/forms/demo-request')
      await page.getByRole('button', { name: 'Accept all', exact: true }).click()

      // THEN: The form's trackers load there
      await expect.poll(() => fetched().length).toBeGreaterThanOrEqual(2)
      const afterHome = fetched().length

      // WHEN: The same visitor opens the form in a frame, then the closed webinar form
      await page.goto('/forms/demo-request?embed=true')
      await expect(page.getByLabel('Work email')).toBeVisible()

      // THEN: The frame draws no banner and loads no tracker, her stored acceptance notwithstanding
      await expect(page.getByRole('button', { name: 'Accept all', exact: true })).toHaveCount(0)
      await page.goto('/forms/webinar-signup')
      await expect(page.locator('[data-form-closed]')).toBeVisible()

      // THEN: Neither page asked a provider for anything
      expect(fetched()).toHaveLength(afterHome)
    }
  )

  test(
    'APP-FORMS-TRACKING-005: with Global Privacy Control no tracker loads even after acceptance, and only a form that declares trackers names their hosts in its security policy',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, startServerWithSchema }) => {
      // GIVEN: The demo request form, and a visitor whose browser sends Global Privacy Control
      await startServerWithSchema(trackingApp())
      await page.addInitScript(() =>
        Object.defineProperty(Navigator.prototype, 'globalPrivacyControl', { get: () => true })
      )
      const fetched = await stubTrackers(page)

      // WHEN: She accepts the banner
      await page.goto('/forms/demo-request')
      await page.getByRole('button', { name: 'Accept all', exact: true }).click()
      await page.reload()
      await expect(page.getByLabel('Work email')).toBeVisible()

      // THEN: No tracker loads
      expect(fetched()).toEqual([])

      // WHEN: The two forms' pages are asked for
      const tracked = await request.get('/forms/demo-request')
      const plain = await request.get('/forms/newsletter')

      // THEN: Only the form with trackers names their hosts in its policy
      const trackedPolicy = tracked.headers()['content-security-policy'] ?? ''
      expect(trackedPolicy).toContain('https://www.googletagmanager.com')
      expect(trackedPolicy).toContain('https://connect.facebook.net')
      const plainPolicy = plain.headers()['content-security-policy'] ?? ''
      expect(plainPolicy).not.toContain('googletagmanager.com')
      expect(plainPolicy).not.toContain('facebook')
    }
  )

  test(
    'APP-FORMS-TRACKING-006: trackers beside an edit link or save and resume are refused when the config is read, naming the form and the other key, while the same trackers alone validate',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: The demo request with its trackers, once taking edits for two days
      // WHEN: The config is read
      // THEN: It is refused, naming the form and the edit window
      await expect(
        startServerWithSchema(trackingApp({ demoExtra: { editAfterSubmit: { window: '48h' } } }))
      ).rejects.toThrow(/demo-request[\s\S]*editAfterSubmit/)

      // GIVEN: The same form, now offering to save and resume later
      // THEN: It is refused, naming the form and save and resume
      await expect(
        startServerWithSchema(trackingApp({ demoExtra: { saveAndResume: { enabled: true } } }))
      ).rejects.toThrow(/demo-request[\s\S]*saveAndResume/)

      // GIVEN (control): The trackers without either key
      await startServerWithSchema(trackingApp())

      // THEN: It boots and serves the form
      expect((await request.get('/forms/demo-request')).status()).toBe(200)
    }
  )

  test(
    "APP-FORMS-TRACKING-007: a page placing a tracked form draws none of its trackers and keeps its address, while the form's own page takes the query off its address before a provider loads, keeping lang",
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The demo request, also placed on the home page, and a visitor who accepted on the form
      await startServerWithSchema(trackingApp())
      const fetched = await stubTrackers(page)
      await page.goto('/forms/demo-request')
      await page.getByRole('button', { name: 'Accept all', exact: true }).click()
      await expect.poll(() => fetched().length).toBeGreaterThanOrEqual(2)
      const afterForm = fetched().length

      // WHEN: She opens the home page with a view and a page number in its address
      await page.goto('/?view=table&page=2')
      await expect(page.getByLabel('Work email')).toBeVisible()
      await page.waitForLoadState('load')

      // THEN: The placed form brings no tracker, and the page's address keeps its query
      await expect(page.locator('script[data-form-tracker]')).toHaveCount(0)
      expect(new URL(page.url()).search).toBe('?view=table&page=2')
      expect(fetched()).toHaveLength(afterForm)

      // WHEN: She opens the form's own page in French, from a newsletter link
      await page.goto('/forms/demo-request?lang=fr&utm_source=newsletter')

      // THEN: The campaign leaves the address before a provider loads, and the language stays
      await expect.poll(() => page.url()).not.toContain('utm_source')
      expect(new URL(page.url()).searchParams.get('lang')).toBe('fr')
      expect(fetched().join(' ')).not.toContain('utm_source')
    }
  )

  test(
    'APP-FORMS-TRACKING-008: a Tag Manager container is refused when the config is read, naming the form and the provider, and the Meta Pixel is told to configure nothing on its own before it starts',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The demo request with a Tag Manager container beside its other trackers
      // WHEN: The config is read
      // THEN: It is refused, naming the form and the provider
      await expect(startServerWithSchema(trackingApp({ withTagManager: true }))).rejects.toThrow(
        /demo-request[\s\S]*google-tag-manager/
      )

      // GIVEN: The demo request with Google Analytics and the Meta Pixel
      await startServerWithSchema(trackingApp())
      await stubTrackers(page)

      // WHEN: A visitor accepts the banner on the form
      await page.goto('/forms/demo-request')
      await page.getByRole('button', { name: 'Accept all', exact: true }).click()

      // THEN: The pixel was told autoConfig false for its id before it was started
      await expect.poll(async () => metaCalls(page)).toContain('["init","000000000000000"]')
      const calls = await metaCalls(page)
      const autoConfig = calls.indexOf('["set","autoConfig",false,"000000000000000"]')
      expect(autoConfig).toBeGreaterThanOrEqual(0)
      expect(autoConfig).toBeLessThan(calls.indexOf('["init","000000000000000"]'))
    }
  )

  test(
    "APP-FORMS-TRACKING-009: a tracked form's security policy names the providers for scripts and connections and restricts no image",
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: The demo request with its trackers
      await startServerWithSchema(trackingApp())

      // WHEN: Its page is asked for
      const policy =
        (await request.get('/forms/demo-request')).headers()['content-security-policy'] ?? ''

      // THEN: Scripts and connections name the providers
      expect(policy).toMatch(/script-src [^;]*https:\/\/www\.googletagmanager\.com/)
      expect(policy).toMatch(/script-src [^;]*https:\/\/connect\.facebook\.net/)
      expect(policy).toMatch(/connect-src /)

      // THEN: No image source is restricted, so the form's pictures from other sites still load
      expect(policy).not.toMatch(/img-src/)
      expect(policy).not.toMatch(/default-src/)
    }
  )
})

/** Every call the page made to the Meta Pixel, each as one JSON text, in order. */
async function metaCalls(page: Page): Promise<readonly string[]> {
  return page.evaluate(() =>
    ((window as unknown as { __fbq?: unknown[][] }).__fbq ?? []).map((call) => JSON.stringify(call))
  )
}

/**
 * A software company's demo request with third-party trackers behind a
 * marketing purpose (APP-FORMS-TRACKING-001 to -009), a closed webinar form
 * declaring the same trackers, a newsletter form declaring none, and a home
 * page placing the demo request.
 */
const trackingApp = (
  options: {
    readonly withAds?: boolean
    readonly withTagManager?: boolean
    readonly metaPurpose?: string
    readonly withoutConsent?: boolean
    readonly demoExtra?: Record<string, unknown>
  } = {}
) => {
  const trackers = [
    { provider: 'google-analytics' as const, id: 'G-XXXXXXXXXX', consent: 'marketing' },
    ...(options.withTagManager === true
      ? // A provider the list no longer offers, typed as nothing so the config can still name it.
        [{ provider: 'google-tag-manager' as never, id: 'GTM-XXXXXXX', consent: 'marketing' }]
      : []),
    {
      provider: 'meta-pixel' as const,
      id: '000000000000000',
      consent: options.metaPurpose ?? 'marketing',
    },
    ...(options.withAds === true
      ? [
          {
            provider: 'google-ads' as const,
            id: 'AW-0000000000',
            conversionLabel: 'abcDEF123',
            consent: 'marketing',
          },
        ]
      : []),
  ]
  return {
    name: 'kestrel-software',
    ...(options.withoutConsent === true
      ? {}
      : {
          consent: {
            purposes: [
              {
                id: 'marketing',
                label: 'Marketing',
                description: 'Measures which campaigns bring demo requests.',
              },
            ],
            policyHref: '/privacy',
          },
        }),
    tables: [
      {
        id: 1,
        name: 'demo_requests',
        fields: [
          { id: 1, name: 'work_email', type: 'email' as const, unique: true },
          { id: 2, name: 'company', type: 'single-line-text' as const },
        ],
        permissions: {
          read: ['admin'],
          create: 'all',
          update: ['admin'],
          delete: ['admin'],
        } as const,
      },
    ],
    forms: [
      {
        id: 1,
        name: 'demo-request',
        title: 'Request a demo',
        submitTo: { table: 'demo_requests' },
        display: { submitLabel: 'Request my demo' },
        onSuccess: { type: 'reset' as const, message: 'Thanks, we will be in touch.' },
        analytics: { trackers },
        ...options.demoExtra,
        fields: [
          {
            kind: 'table-field' as const,
            column: 'work_email',
            label: 'Work email',
            required: true,
          },
          { kind: 'table-field' as const, column: 'company', label: 'Company', required: true },
        ],
      },
      {
        id: 2,
        name: 'webinar-signup',
        title: 'Webinar sign-up',
        submitTo: { table: 'demo_requests' },
        analytics: { trackers },
        availability: { closesAt: '2020-01-01T00:00:00Z' },
        fields: [{ kind: 'table-field' as const, column: 'work_email', label: 'Work email' }],
      },
      {
        id: 3,
        name: 'newsletter',
        title: 'Newsletter',
        submitTo: { table: 'demo_requests' },
        fields: [{ kind: 'table-field' as const, column: 'work_email', label: 'Work email' }],
      },
    ],
    pages: [
      {
        name: 'home',
        path: '/',
        components: [
          { type: 'text' as const, element: 'h1' as const, content: 'Kestrel Software' },
          { type: 'form' as const, formRef: 'demo-request' },
        ],
      },
      {
        name: 'privacy',
        path: '/privacy',
        components: [{ type: 'text' as const, element: 'h1' as const, content: 'Privacy' }],
      },
    ],
  }
}

/**
 * Answer the providers' scripts locally and list what was asked of them. The
 * Meta stub records every call the standard snippet queues or makes; the
 * Google stubs leave `dataLayer` as the standard snippets fill it.
 */
async function stubTrackers(page: Page): Promise<() => readonly string[]> {
  const asked: string[] = []
  const answer = (body: string) => async (route: Route) => {
    asked.push(route.request().url())
    await route.fulfill({ status: 200, contentType: 'application/javascript', body })
  }
  await page.route('https://www.googletagmanager.com/**', answer('window.__googleLoaded = true'))
  await page.route(
    'https://connect.facebook.net/**',
    answer(
      'window.__fbq = window.__fbq || [];' +
        'window.fbq.callMethod = function () { window.__fbq.push(Array.from(arguments)) };' +
        '(window.fbq.queue || []).forEach(function (call) { window.__fbq.push(Array.from(call)) });'
    )
  )
  return () => [...asked]
}

/** Everything the page handed its trackers, as one JSON text. */
async function trackerTraffic(page: Page): Promise<string> {
  return page.evaluate(() => {
    const layer = ((window as unknown as { dataLayer?: unknown[] }).dataLayer ?? []).map((entry) =>
      typeof entry === 'object' && entry !== null && 'length' in entry
        ? Array.from(entry as ArrayLike<unknown>)
        : entry
    )
    const meta = (window as unknown as { __fbq?: unknown[] }).__fbq ?? []
    return JSON.stringify({ layer, meta })
  })
}

/** How many conversions the page handed each tracker. */
async function conversions(page: Page): Promise<{
  readonly lead: number
  readonly tagManager: number
  readonly meta: number
  readonly ads: number
}> {
  const traffic = JSON.parse(await trackerTraffic(page)) as {
    readonly layer: readonly unknown[]
    readonly meta: readonly unknown[][]
  }
  const calls = traffic.layer.filter(Array.isArray) as readonly unknown[][]
  const pushes = traffic.layer.filter(
    (entry) => !Array.isArray(entry) && typeof entry === 'object' && entry !== null
  ) as readonly { readonly event?: string }[]
  return {
    lead: calls.filter((call) => call[0] === 'event' && call[1] === 'generate_lead').length,
    tagManager: pushes.filter((push) => push.event === 'sovrium.form_submitted').length,
    meta: traffic.meta.filter((call) => call[0] === 'track' && call[1] === 'Lead').length,
    ads: calls.filter((call) => call[0] === 'event' && call[1] === 'conversion').length,
  }
}

// ── A results summary respondents may read (DEC-1460) ────────────────────────
//
// A pottery studio asks its workshop participants what they thought, and shows
// them what everyone said once enough of them have answered.

const feedbackTable = {
  id: 7,
  name: 'workshop_feedback',
  fields: [
    { id: 1, name: 'email', type: 'email' as const, required: true },
    { id: 2, name: 'staff_note', type: 'single-line-text' as const, writeOnly: true },
  ],
  permissions: { read: ['admin'], create: 'all', update: ['admin'], delete: ['admin'] } as const,
}

const SESSION_OPTIONS = [
  { value: 'pottery', label: 'Pottery' },
  { value: 'weaving', label: 'Weaving' },
  { value: 'bookbinding', label: 'Bookbinding' },
]

/** The feedback form, its `results` and any other key replaced by `extra`. */
const feedbackForm = (extra: Readonly<Record<string, unknown>> = {}) => ({
  id: 9,
  name: 'workshop-feedback',
  title: 'How was the workshop?',
  path: '/feedback',
  access: { require: 'all' as const },
  submitTo: { table: 'workshop_feedback' },
  onSuccess: { type: 'message' as const, message: 'Thank you for your feedback' },
  fields: [
    { kind: 'table-field' as const, column: 'email', label: 'Email', required: true },
    {
      kind: 'standalone' as const,
      name: 'favourite_session',
      label: 'Which session did you prefer?',
      inputType: 'radio' as const,
      options: SESSION_OPTIONS,
    },
    {
      kind: 'standalone' as const,
      name: 'overall',
      label: 'Overall, how was it?',
      inputType: 'scale' as const,
      scale: { min: 1, max: 5 },
    },
    {
      kind: 'standalone' as const,
      name: 'comments',
      label: 'Anything to tell us?',
      inputType: 'long-text' as const,
    },
  ],
  results: {
    audience: 'all' as const,
    minAnswers: 5,
    questions: [
      { name: 'favourite_session' },
      { name: 'overall' },
      { name: 'comments', latest: 2 },
    ],
  },
  ...extra,
})

const feedbackApp = (extra: Readonly<Record<string, unknown>> = {}) => ({
  name: 'pottery-studio-feedback',
  auth: authConfig,
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' as const },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
    ],
  },
  tables: [feedbackTable],
  forms: [feedbackForm(extra)],
})

/** Five participants' answers: three chose pottery, two weaving. */
const FIVE_ANSWERS = [
  {
    email: 'ines.moreau@example.org',
    favourite_session: 'pottery',
    overall: 5,
    comments: 'The terrace was lovely and the teacher patient',
  },
  {
    email: 'tom.becker@example.org',
    favourite_session: 'weaving',
    overall: 4,
    comments: 'Lovely teacher, more clay next time please',
  },
  {
    email: 'sara.haddad@example.org',
    favourite_session: 'pottery',
    overall: 4,
    comments: 'Too short, but the terrace made up for it',
  },
  {
    email: 'yuki.tanaka@example.org',
    favourite_session: 'weaving',
    overall: 5,
    comments: 'Add an evening session',
  },
  {
    email: 'noah.fischer@example.org',
    favourite_session: 'pottery',
    overall: 3,
    comments: 'Clay everywhere, worth it',
  },
] as const

type SubmissionPoster = {
  post: (url: string, options: { data: unknown }) => Promise<{ status: () => number }>
}

/** Sends each answer set as a client of the submissions API would. */
async function sendFeedback(
  request: SubmissionPoster,
  answers: ReadonlyArray<Record<string, unknown>>
): Promise<void> {
  for (const data of answers) {
    expect(
      (await request.post('/api/forms/workshop-feedback/submissions', { data })).status()
    ).toBe(201)
  }
}

/** The feedback form with a staff note, summarising `questions`. */
const withQuestions = (questions: ReadonlyArray<{ name: string; latest?: number }>) =>
  feedbackApp({
    fields: [
      ...feedbackForm().fields,
      { kind: 'table-field' as const, column: 'staff_note', label: 'Note for the staff' },
    ],
    results: { audience: 'all' as const, questions },
  })

/** The summary of one question: the region its label names. */
const summaryOf = (page: Page, label: string) => page.getByRole('region', { name: label })

/** The words a text question's summary lists, in order. */
const summaryWords = (page: Page, label: string) =>
  summaryOf(page, label)
    .getByRole('list', { name: 'Words used in at least two answers' })
    .getByRole('listitem')
    .evaluateAll((items) => items.map((item) => item.getAttribute('data-word') ?? ''))

test.describe('US-FORMS-ANALYTICS-AND-RESPONSES: a results summary respondents may read', () => {
  test(
    'APP-FORMS-RESULTS-001: after sending the form, a respondent the audience admits clicks « See the results » and reads the count and share of each choice, the average of a scale and the words of the text answers',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, startServerWithSchema }) => {
      // GIVEN: four participants have answered the feedback form, whose summary
      // shows each question once four answer it
      await startServerWithSchema(
        feedbackApp({ results: { ...feedbackForm().results, minAnswers: 4 } })
      )
      await sendFeedback(request, FIVE_ANSWERS.slice(0, 4))

      // WHEN: the fifth answers in her browser, without rating the workshop
      await page.goto('/feedback')
      await page.getByRole('textbox', { name: 'Email' }).fill('noah.fischer@example.org')
      await page.getByRole('radio', { name: 'Pottery' }).check()
      await page
        .getByRole('textbox', { name: 'Anything to tell us?' })
        .fill('Clay everywhere, worth it')
      await page.getByRole('button', { name: 'Submit' }).click()
      await expect(page.getByText('Thank you for your feedback')).toBeVisible()

      // AND: she follows the link the confirmation offers
      await page.getByRole('link', { name: 'See the results' }).click()

      // THEN: she is on the summary, which counts each choice and its share
      await expect(page).toHaveURL(/\/forms\/workshop-feedback\/results$|\/feedback\/results$/)
      const sessions = summaryOf(page, 'Which session did you prefer?')
      await expect(sessions.getByRole('row', { name: /Pottery/ })).toContainText('3')
      await expect(sessions.getByRole('row', { name: /Pottery/ })).toContainText('60%')
      await expect(sessions.getByRole('row', { name: /Weaving/ })).toContainText('40%')
      await expect(sessions.getByRole('row', { name: /Bookbinding/ })).toContainText('0%')
      await expect(sessions).toContainText('5 answers')

      // AND: the scale shows its average over the four who rated it
      const overall = summaryOf(page, 'Overall, how was it?')
      await expect(overall).toContainText('Average: 4.5')
      await expect(overall).toContainText('4 answers')

      // AND: the text question shows the words used in at least two answers
      expect(new Set(await summaryWords(page, 'Anything to tell us?'))).toEqual(
        new Set(['clay', 'lovely', 'teacher', 'terrace'])
      )
    }
  )

  test(
    'APP-FORMS-RESULTS-002: a text summary lists only words used in at least two answers, counted once per answer, case folded, without stop words; one answer’s own words never appear, and latest lists the newest answers as written',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, startServerWithSchema }) => {
      // GIVEN: five answers, one of them repeating a word within itself
      await startServerWithSchema(feedbackApp())
      await sendFeedback(request, [
        ...FIVE_ANSWERS.slice(0, 4),
        { ...FIVE_ANSWERS[4], comments: 'Clay, clay, CLAY everywhere, worth it' },
      ])

      // WHEN: the summary is read
      await page.goto('/forms/workshop-feedback/results')
      const comments = summaryOf(page, 'Anything to tell us?')

      // THEN: only the shared words are listed, stop words and single-answer words left out
      expect(new Set(await summaryWords(page, 'Anything to tell us?'))).toEqual(
        new Set(['clay', 'lovely', 'teacher', 'terrace'])
      )
      for (const hidden of ['the', 'patient', 'evening', 'everywhere', 'worth']) {
        await expect(comments.locator(`[data-word="${hidden}"]`), hidden).toHaveCount(0)
      }

      // AND: clay counts two answers, not the five times it was written
      await expect(comments.locator('[data-word="clay"]')).toContainText('2')

      // AND: the two newest answers are listed as written, newest first
      await expect(
        comments.getByRole('list', { name: 'Latest answers' }).getByRole('listitem')
      ).toHaveText(['Clay, clay, CLAY everywhere, worth it', 'Add an evening session'])
    }
  )

  test(
    'APP-FORMS-RESULTS-003: until minAnswers accepted answers the page says how many are awaited and shows no figure, and a deleted submission stops counting at the next request',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, startServerWithSchema, executeQuery }) => {
      // GIVEN: three participants have answered a form that needs five
      await startServerWithSchema(feedbackApp())
      await sendFeedback(request, FIVE_ANSWERS.slice(0, 3))

      // WHEN: the summary is read
      await page.goto('/forms/workshop-feedback/results')

      // THEN: it says how many answers are awaited, and shows no figure and no word
      await expect(page.getByText('Results appear once 2 more people have answered')).toBeVisible()
      await expect(page.getByRole('region', { name: 'Which session did you prefer?' })).toHaveCount(
        0
      )
      await expect(page.locator('body')).not.toContainText('terrace')

      // WHEN: two more answer
      await sendFeedback(request, FIVE_ANSWERS.slice(3))
      await page.reload()

      // THEN: the figures appear
      await expect(summaryOf(page, 'Which session did you prefer?')).toContainText('5 answers')

      // WHEN: one submission is deleted
      await executeQuery(
        `DELETE FROM system.form_submissions WHERE form_name = 'workshop-feedback' AND data->>'email' = 'noah.fischer@example.org'`
      )
      await page.reload()

      // THEN: it no longer counts, and the page waits again
      await expect(page.getByText('Results appear once 1 more person has answered')).toBeVisible()
    }
  )

  test(
    'APP-FORMS-RESULTS-004: a form without results, a draft form and a reader the audience does not admit get, at the results address and under the form’s path, exactly what an unknown form returns; an admitted reader is served private, no-store',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, signOut }) => {
      const unknownShape = async (address: string, unknown: string) => {
        const refused = await request.get(address)
        const nothing = await request.get(unknown)
        expect(refused.status(), address).toBe(nothing.status())
        expect(refused.headers()['content-type'], address).toBe(nothing.headers()['content-type'])
        expect(refused.headers()['cache-control'], address).toBe(nothing.headers()['cache-control'])
        expect(
          (await refused.text())
            .split('workshop-feedback')
            .join('<n>')
            .split('/feedback')
            .join('<p>'),
          address
        ).toBe(
          (await nothing.text())
            .split('no-such-form')
            .join('<n>')
            .split('/no-such-path')
            .join('<p>')
        )
      }

      // GIVEN: the feedback form without a results page, already answered five times
      await startServerWithSchema(feedbackApp({ results: undefined }))
      await sendFeedback(request, FIVE_ANSWERS)

      // THEN: its results addresses answer as an unknown form's
      await unknownShape('/forms/workshop-feedback/results', '/forms/no-such-form/results')
      await unknownShape('/feedback/results', '/no-such-path/results')

      // GIVEN: the same form in draft, with its results page
      await startServerWithSchema(feedbackApp({ availability: { draft: true } }), {
        freshDatabase: true,
      })

      // THEN: its results address answers as an unknown form's
      await unknownShape('/forms/workshop-feedback/results', '/forms/no-such-form/results')

      // GIVEN: results read by members only
      await startServerWithSchema(
        feedbackApp({
          results: {
            audience: ['member'],
            questions: [{ name: 'favourite_session' }],
            minAnswers: 1,
          },
        }),
        { freshDatabase: true }
      )
      await sendFeedback(request, FIVE_ANSWERS.slice(0, 1))

      // THEN: a signed-out reader gets the unknown form's answer
      await unknownShape('/forms/workshop-feedback/results', '/forms/no-such-form/results')

      // WHEN: a member signs in and reads them
      await createAuthenticatedUser({
        email: 'clara.weiss@pottery-studio.example',
        password: 'Kiln-Orchard-55!',
        name: 'Clara Weiss',
      })
      const admitted = await request.get('/forms/workshop-feedback/results')

      // THEN: the summary is served, never stored by a cache
      expect(admitted.status()).toBe(200)
      expect(admitted.headers()['cache-control']).toContain('private')
      expect(admitted.headers()['cache-control']).toContain('no-store')
      await signOut()
    }
  )

  test(
    'APP-FORMS-RESULTS-005: behind a shared password the results address answers what the form’s address answers until the password is typed, then the summary',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, browser, startServerWithSchema }) => {
      // GIVEN: the feedback form behind a shared password, answered five times
      await startServerWithSchema(
        {
          ...feedbackApp({
            access: { require: 'all' as const, password: '$env.FEEDBACK_PASSWORD' },
            results: { audience: 'all' as const, questions: [{ name: 'favourite_session' }] },
          }),
          env: [
            { key: 'FEEDBACK_PASSWORD', description: 'Feedback form password', required: true },
          ],
        },
        { env: { FEEDBACK_PASSWORD: 'glaze-meadow-19' } }
      )
      await page.goto('/forms/workshop-feedback')
      await page.getByLabel('Password').fill('glaze-meadow-19')
      await page.getByRole('button', { name: 'Unlock' }).click()
      await sendFeedback(page.request, FIVE_ANSWERS)

      // WHEN: a visitor who never typed the password opens both addresses
      const stranger = await browser.newContext({ baseURL: new URL(page.url()).origin })
      const form = await stranger.request.get('/forms/workshop-feedback')
      const results = await stranger.request.get('/forms/workshop-feedback/results')

      // THEN: the results address answers as the form's address does: the prompt, not the summary
      expect(results.status()).toBe(form.status())
      expect(results.headers()['content-type']).toBe(form.headers()['content-type'])
      expect(await results.text()).not.toContain('Pottery')
      await stranger.close()

      // WHEN: the visitor who typed it opens the results
      await page.goto('/forms/workshop-feedback/results')

      // THEN: she reads the summary
      await expect(summaryOf(page, 'Which session did you prefer?')).toContainText('5 answers')
    }
  )

  test(
    'APP-FORMS-RESULTS-006: results naming an unknown question, an email question, a write-only column, a calculation, or latest on a choice question, is refused when the config is read, naming the form and the question',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: each forbidden question is read
      // WHEN: the config is read when the server starts
      // THEN: each is refused, naming the form and the question
      for (const [questions, named] of [
        [[{ name: 'favourite_teacher' }], 'favourite_teacher'],
        [[{ name: 'email' }], 'email'],
        [[{ name: 'staff_note' }], 'staff_note'],
        [[{ name: 'favourite_session', latest: 3 }], 'favourite_session'],
      ] as const) {
        await expect(startServerWithSchema(withQuestions(questions)), named).rejects.toThrow(
          new RegExp(`workshop-feedback[\\s\\S]*${named}`)
        )
      }

      // GIVEN: a calculation named in results, even one reading only a public answer
      // WHEN: the config is read when the server starts
      // THEN: it is refused, naming the form and the calculation
      await expect(
        startServerWithSchema(
          feedbackApp({
            fields: [
              ...feedbackForm().fields,
              {
                kind: 'calculation' as const,
                name: 'overall_out_of_ten',
                label: 'Out of ten',
                formula: '{{multiply overall 2}}',
              },
            ],
            results: { audience: 'all' as const, questions: [{ name: 'overall_out_of_ten' }] },
          })
        )
      ).rejects.toThrow(/workshop-feedback[\s\S]*overall_out_of_ten/)

      // GIVEN (control): the summary of the session and the comments
      await startServerWithSchema(
        withQuestions([{ name: 'favourite_session' }, { name: 'comments', latest: 3 }])
      )

      // THEN: it boots
      expect((await request.get('/forms/workshop-feedback')).status()).toBe(200)
    }
  )

  test(
    'APP-FORMS-RESULTS-007: option labels and latest answers are shown as text, markup creating no element, and a form’s trackers load nothing on its results page',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, startServerWithSchema }) => {
      // GIVEN: a tracked feedback form whose option label and answers carry markup
      await startServerWithSchema({
        ...feedbackApp({
          analytics: {
            trackers: [
              { provider: 'google-analytics' as const, id: 'G-XXXXXXXXXX', consent: 'marketing' },
            ],
          },
          fields: [
            { kind: 'table-field' as const, column: 'email', label: 'Email', required: true },
            {
              kind: 'standalone' as const,
              name: 'favourite_session',
              label: 'Which session did you prefer?',
              inputType: 'radio' as const,
              options: [
                { value: 'pottery', label: '<img src=x onerror=alert(1)>Pottery' },
                { value: 'weaving', label: 'Weaving' },
              ],
            },
            {
              kind: 'standalone' as const,
              name: 'comments',
              label: 'Anything to tell us?',
              inputType: 'long-text' as const,
            },
          ],
          results: {
            audience: 'all' as const,
            minAnswers: 1,
            questions: [{ name: 'favourite_session' }, { name: 'comments', latest: 1 }],
          },
        }),
        consent: {
          purposes: [
            {
              id: 'marketing',
              label: 'Marketing',
              description: 'Measures which posts bring answers.',
            },
          ],
          policyHref: '/privacy',
        },
      })
      await sendFeedback(request, [
        {
          email: 'ines.moreau@example.org',
          favourite_session: 'pottery',
          comments: '<script>window.__pwned = true</script>Great kiln',
        },
      ])
      const fetched = await stubTrackers(page)

      // WHEN: the results page is read
      await page.goto('/forms/workshop-feedback/results')

      // THEN: the label and the answer are text, and nothing was made of them
      await expect(page.getByText('<img src=x onerror=alert(1)>Pottery')).toBeVisible()
      await expect(page.getByText('<script>window.__pwned = true</script>Great kiln')).toBeVisible()
      await expect(page.locator('img[src="x"]')).toHaveCount(0)
      expect(await page.evaluate(() => (window as { __pwned?: boolean }).__pwned)).toBeUndefined()

      // AND: no consent banner is drawn, and no tracker was asked for
      await expect(page.getByRole('button', { name: 'Accept all', exact: true })).toHaveCount(0)
      expect(fetched()).toEqual([])
    }
  )

  test(
    'APP-FORMS-RESULTS-008: on a French page the summary reads « Voir les résultats », « Moyenne : 4,2 » and « 5 réponses », each figure carries its words for a screen reader, and nothing scrolls sideways at 320 pixels',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, startServerWithSchema }) => {
      // GIVEN: five answers to the feedback form
      await startServerWithSchema(feedbackApp())
      await sendFeedback(request, FIVE_ANSWERS)

      // WHEN: the French summary is read on a 320 pixel screen
      await page.setViewportSize({ width: 320, height: 640 })
      await page.goto('/forms/workshop-feedback/results?lang=fr')

      // THEN: it reads in French, decimals written the French way
      await expect(page.locator('html')).toHaveAttribute('lang', /^fr/)
      const overall = summaryOf(page, 'Overall, how was it?')
      await expect(overall).toContainText(/Moyenne\s:\s4,2/)
      await expect(summaryOf(page, 'Which session did you prefer?')).toContainText('5 réponses')

      // AND: each choice's row carries its count and share as text
      const pottery = summaryOf(page, 'Which session did you prefer?').getByRole('row', {
        name: /Pottery/,
      })
      await expect(pottery).toContainText('3')
      await expect(pottery).toContainText(/60\s?%/)

      // AND: nothing scrolls sideways
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
      ).toBe(true)

      // WHEN: a French respondent sends the form
      await page.goto('/forms/workshop-feedback?lang=fr')
      await page.getByRole('textbox', { name: 'Email' }).fill('lina.roussel@example.org')
      await page.getByRole('button', { name: 'Envoyer' }).click()

      // THEN: the confirmation offers the results in French
      await expect(page.getByRole('link', { name: 'Voir les résultats' })).toBeVisible()
    }
  )
})

// ── A results summary that keeps the table's rules and costs one computation ──
//
// The pottery studio's paid bookings: a table whose payment notes are masked,
// and, in a second version, read row by row. A summary is computed from the
// stored answers, outside the records API, so what the table's rules hide is
// refused when the config is read rather than counted.

/** The studio's paid workshop bookings, readable by everyone column by column. */
const bookingTable = (extra: Readonly<Record<string, unknown>> = {}) => ({
  id: 8,
  name: 'workshop_bookings',
  fields: [
    { id: 1, name: 'email', type: 'email' as const, required: true },
    { id: 2, name: 'level', type: 'single-select' as const, options: ['beginner', 'advanced'] },
    { id: 3, name: 'payment_note', type: 'long-text' as const },
  ],
  permissions: {
    read: 'all' as const,
    create: 'all' as const,
    update: ['admin'],
    delete: ['admin'],
    fields: [
      { field: 'level', read: 'all' as const },
      { field: 'payment_note', read: 'all' as const },
    ],
  },
  ...extra,
})

/** The payment notes masked: an IBAN typed in one is shown whole to the administrators only. */
const MASKED_NOTES = {
  dataProtection: [{ detect: 'iban' as const, fields: ['payment_note'], action: 'mask' as const }],
}

/** Each reader sees only the bookings of the beginners' level. */
const BEGINNERS_ONLY = {
  rowLevelPermissions: {
    read: { when: { field: 'level', operator: 'eq' as const, value: 'beginner' } },
  },
}

/** The booking app: its table as given, its form summarising `results`. */
const bookingApp = (table: ReturnType<typeof bookingTable>, results: FormResults) => ({
  name: 'pottery-studio-bookings',
  auth: authConfig,
  tables: [table],
  forms: [
    {
      id: 10,
      name: 'workshop-booking',
      title: 'Book a workshop',
      access: { require: 'all' as const },
      submitTo: { table: 'workshop_bookings' },
      fields: [
        { kind: 'table-field' as const, column: 'email', label: 'Email', required: true },
        { kind: 'table-field' as const, column: 'level', label: 'Your level' },
        { kind: 'table-field' as const, column: 'payment_note', label: 'Payment note' },
        {
          kind: 'standalone' as const,
          name: 'comments',
          label: 'Anything to tell us?',
          inputType: 'long-text' as const,
        },
      ],
      results,
    },
  ],
})

/** A word of 45 letters, longer than any word a summary lists. */
const LONG_WORD = 'Pneumonoultramicroscopicsilicovolcanoconiosis'

test.describe('US-FORMS-ANALYTICS-AND-RESPONSES: a results summary within the table’s rules and a bounded cost', () => {
  test(
    'APP-FORMS-RESULTS-009: results naming a column masked for anyone its audience admits is refused when the config is read, naming the form, the question and the mask; the same column unmasked boots',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: the bookings' payment notes masked to everyone but the administrators
      // WHEN: a summary open to everyone names them, and the config is read
      // THEN: it is refused, naming the form, the question and the mask
      await expect(
        startServerWithSchema(
          bookingApp(bookingTable(MASKED_NOTES), {
            audience: 'all' as const,
            questions: [{ name: 'payment_note' }],
          })
        )
      ).rejects.toThrow(/workshop-booking[\s\S]*payment_note[\s\S]*mask/i)

      // GIVEN: a summary read by members, who do not read a masked note whole either
      // WHEN: the config is read
      // THEN: it is refused too
      await expect(
        startServerWithSchema(
          bookingApp(bookingTable(MASKED_NOTES), {
            audience: ['member'],
            questions: [{ name: 'payment_note' }],
          })
        )
      ).rejects.toThrow(/workshop-booking[\s\S]*payment_note[\s\S]*mask/i)

      // GIVEN (control): the same summary on a table with no mask
      await startServerWithSchema(
        bookingApp(bookingTable(), {
          audience: 'all' as const,
          minAnswers: 1,
          questions: [{ name: 'payment_note' }],
        })
      )

      // THEN: it boots and serves its results page
      expect((await request.get('/forms/workshop-booking/results')).status()).toBe(200)
    }
  )

  test(
    'APP-FORMS-RESULTS-010: on a table read row by row, latest on any question, and any question for an audience not every reader of which reads every row, is refused when the config is read, naming the form and the row rule; an audience of administrators boots',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: the bookings read row by row, and a summary of the levels open to everyone
      // WHEN: the config is read when the server starts
      // THEN: it is refused, naming the form, the question and the row rule
      await expect(
        startServerWithSchema(
          bookingApp(bookingTable(BEGINNERS_ONLY), {
            audience: 'all' as const,
            questions: [{ name: 'level' }],
          })
        )
      ).rejects.toThrow(/workshop-booking[\s\S]*level[\s\S]*row/i)

      // GIVEN: a summary of a standalone question only, still for everyone
      // WHEN: the config is read
      // THEN: it is refused as well: the answers belong to rows a reader may not read
      await expect(
        startServerWithSchema(
          bookingApp(bookingTable(BEGINNERS_ONLY), {
            audience: ['member'],
            questions: [{ name: 'comments' }],
          })
        )
      ).rejects.toThrow(/workshop-booking[\s\S]*comments[\s\S]*row/i)

      // GIVEN: the newest comments listed for the administrators, who read every row
      // WHEN: the config is read
      // THEN: latest is refused all the same on a table read row by row
      await expect(
        startServerWithSchema(
          bookingApp(bookingTable(BEGINNERS_ONLY), {
            audience: ['admin'],
            questions: [{ name: 'comments', latest: 3 }],
          })
        )
      ).rejects.toThrow(/workshop-booking[\s\S]*comments[\s\S]*latest/i)

      // GIVEN (control): the counts of the levels for the administrators only
      await startServerWithSchema(
        bookingApp(bookingTable(BEGINNERS_ONLY), {
          audience: ['admin'],
          minAnswers: 1,
          questions: [{ name: 'level' }, { name: 'comments' }],
        })
      )

      // THEN: it boots, and a signed-out reader is answered as for an unknown form
      const refused = await request.get('/forms/workshop-booking/results')
      const nothing = await request.get('/forms/no-such-form/results')
      expect(refused.status()).toBe(nothing.status())
    }
  )

  test(
    'APP-FORMS-RESULTS-011: an administrators’ summary of a form on a table read row by row counts every booking, the levels a member could not read included',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: two beginners' bookings and one advanced, summarised for the administrators
      await startServerWithSchema(
        bookingApp(bookingTable(BEGINNERS_ONLY), {
          audience: ['admin'],
          minAnswers: 1,
          questions: [{ name: 'level' }],
        })
      )
      for (const [email, level] of [
        ['ines.moreau@example.org', 'beginner'],
        ['tom.becker@example.org', 'beginner'],
        ['sara.haddad@example.org', 'advanced'],
      ] as const) {
        const sent = await request.post('/api/forms/workshop-booking/submissions', {
          data: { email, level },
        })
        expect(sent.status()).toBe(201)
      }

      // WHEN: an administrator reads the summary
      await createAuthenticatedAdmin({ email: 'clara.weiss@pottery-studio.example' })
      const summary = await request.get('/forms/workshop-booking/results')

      // THEN: it counts the three bookings, the advanced one included
      expect(summary.status()).toBe(200)
      const html = await summary.text()
      expect(html).toContain('3 answers')
      expect(html).toMatch(/advanced[\s\S]*33\s?%/)
    }
  )

  test(
    'APP-FORMS-RESULTS-012: two readings of a summary while the answers are unchanged compute it once, and an answer accepted between two readings shows at the next one',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: forty stored answers to the feedback form, and the operator's
      // instrument on: each response reports the rows the database returned
      // while serving it (X-Sovrium-Db-Rows), the answers a summary reads included
      await startServerWithSchema(feedbackApp(), { env: { SOVRIUM_DB_QUERY_HEADER: 'on' } })
      for (let index = 0; index < 40; index += 1) {
        const answer = FIVE_ANSWERS[index % FIVE_ANSWERS.length]!
        await seedSubmission(executeQuery, {
          formName: 'workshop-feedback',
          formId: 9,
          data: { ...answer, email: `participant-${index}@example.org` },
        })
      }

      // WHEN: the summary is read
      const first = await request.get('/forms/workshop-feedback/results')

      // THEN: the forty answers were read to compute it
      expect(first.status()).toBe(200)
      expect(Number(first.headers()['x-sovrium-db-rows'])).toBeGreaterThanOrEqual(40)
      expect(await first.text()).toContain('40 answers')

      // WHEN: it is read again, nothing having changed
      const second = await request.get('/forms/workshop-feedback/results')

      // THEN: the same summary is served without reading the answers again
      expect(await second.text()).toContain('40 answers')
      expect(Number(second.headers()['x-sovrium-db-rows'])).toBeLessThan(10)

      // WHEN: one more participant answers, and the summary is read
      await sendFeedback(request, [{ ...FIVE_ANSWERS[0], email: 'lina.roussel@example.org' }])
      const third = await request.get('/forms/workshop-feedback/results')

      // THEN: her answer counts at once
      expect(await third.text()).toContain('41 answers')
    }
  )

  test(
    'APP-FORMS-RESULTS-013: the results page under a form’s own path counts against the per-address request limit, as the form’s results address does',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: a ceiling of three requests a minute per address
      const limited = { rateLimitWindowSeconds: 60, env: { API_IP_RATE_LIMIT: '3' } }
      await startServerWithSchema(feedbackApp(), limited)

      // WHEN: one address reads the results address four times
      const canonical: number[] = []
      for (let reading = 0; reading < 4; reading += 1) {
        canonical.push((await request.get('/forms/workshop-feedback/results')).status())
      }

      // THEN (control): the fourth is refused for its rate
      expect(canonical.slice(0, 3)).not.toContain(429)
      expect(canonical[3]).toBe(429)

      // GIVEN: a fresh server with the same ceiling
      await startServerWithSchema(feedbackApp(), { ...limited, freshDatabase: true })

      // WHEN: one address reads the results under the form's own path four times
      const ownPath: number[] = []
      for (let reading = 0; reading < 4; reading += 1) {
        ownPath.push((await request.get('/feedback/results')).status())
      }

      // THEN: the fourth is refused for its rate too
      expect(ownPath.slice(0, 3)).not.toContain(429)
      expect(ownPath[3]).toBe(429)
    }
  )

  test(
    'APP-FORMS-RESULTS-014: a question answered fewer than minAnswers times shows how many answers it still awaits and no figure, while the questions answered often enough show theirs',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, startServerWithSchema }) => {
      // GIVEN: five participants answered, only two of whom rated the workshop
      await startServerWithSchema(feedbackApp())
      await sendFeedback(
        request,
        FIVE_ANSWERS.map((answer, index) =>
          index < 2 ? answer : { ...answer, overall: undefined }
        )
      )

      // WHEN: the summary is read
      await page.goto('/forms/workshop-feedback/results')

      // THEN: the sessions show their figures
      await expect(summaryOf(page, 'Which session did you prefer?')).toContainText('5 answers')

      // AND: the rating awaits three more answers and shows no average
      const overall = summaryOf(page, 'Overall, how was it?')
      await expect(overall).toContainText('Results appear once 3 more people have answered')
      await expect(overall).not.toContainText('Average')
    }
  )

  test(
    'APP-FORMS-RESULTS-015: a word longer than 40 characters is never listed, and an answer listed by latest is cut at 2,000 characters',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, startServerWithSchema }) => {
      // GIVEN: two answers sharing a 45-letter word, and a newest answer of 2,500 characters
      const longAnswer = `${'The glaze workshop ran long and we loved every minute of it. '.repeat(41)}End`
      await startServerWithSchema(
        feedbackApp({
          results: {
            audience: 'all' as const,
            minAnswers: 1,
            questions: [{ name: 'comments', latest: 1 }],
          },
        })
      )
      await sendFeedback(request, [
        { ...FIVE_ANSWERS[0], comments: `${LONG_WORD} is a long word to teach` },
        { ...FIVE_ANSWERS[1], comments: `A long day, and ${LONG_WORD} to look up` },
        { ...FIVE_ANSWERS[2], comments: longAnswer },
      ])

      // WHEN: the summary is read
      await page.goto('/forms/workshop-feedback/results')
      const comments = summaryOf(page, 'Anything to tell us?')

      // THEN: the shared word of 45 letters is not listed, while a short shared word is
      await expect(comments.locator('[data-word="long"]')).toHaveCount(1)
      await expect(comments.locator(`[data-word="${LONG_WORD.toLowerCase()}"]`)).toHaveCount(0)

      // AND: the newest answer is listed cut at 2,000 characters
      const latest = comments.getByRole('list', { name: 'Latest answers' }).getByRole('listitem')
      const text = (await latest.first().textContent()) ?? ''
      expect(longAnswer.length).toBeGreaterThan(2400)
      expect(text.startsWith(longAnswer.slice(0, 1990))).toBe(true)
      expect(text.length).toBeLessThanOrEqual(2001)
    }
  )

  test(
    'APP-FORMS-RESULTS-016: a choice question offering Other shows a row of its typed answers, so the shares of its rows add up to the whole',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, startServerWithSchema }) => {
      // GIVEN: the sessions question offers Other, and two of five participants typed their own
      await startServerWithSchema(
        feedbackApp({
          fields: feedbackForm().fields.map((field) =>
            'name' in field && field.name === 'favourite_session' ? { ...field, other: {} } : field
          ),
        })
      )
      await sendFeedback(request, [
        { ...FIVE_ANSWERS[0], favourite_session: 'pottery' },
        { ...FIVE_ANSWERS[1], favourite_session: 'pottery' },
        { ...FIVE_ANSWERS[2], favourite_session: 'weaving' },
        { ...FIVE_ANSWERS[3], favourite_session: 'Glass blowing' },
        { ...FIVE_ANSWERS[4], favourite_session: 'Raku firing' },
      ])

      // WHEN: the summary is read
      await page.goto('/forms/workshop-feedback/results')
      const sessions = summaryOf(page, 'Which session did you prefer?')

      // THEN: an Other row counts the two typed answers and their share
      const other = sessions.getByRole('row', { name: /Other/ })
      await expect(other).toContainText('2')
      await expect(other).toContainText('40%')

      // AND: the written choices keep their own shares
      await expect(sessions.getByRole('row', { name: /Pottery/ })).toContainText('40%')
      await expect(sessions.getByRole('row', { name: /Weaving/ })).toContainText('20%')
    }
  )
})
