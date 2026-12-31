/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for `GET /api/admin/forms/:formName/submissions`.
 *
 * Source story: docs/user-stories/as-business-admin/forms/forms-submissions-list.md
 * Schemas:
 *   - List response — src/domain/models/api/admin/forms/submissions-list.ts
 *   - Audit emit — src/domain/models/api/admin/audit-log/action-catalog.ts
 *     (`form.submission.list.queried`)
 *   - Shared envelope — src/domain/models/api/admin/envelope/admin-envelope.ts
 *   - Shared cursor — src/domain/models/api/cursor-pagination.ts
 *
 * List endpoint of the forms-submissions trio.
 * Without `?reveal=true` the body field is never present in list responses.
 * Since DEC-612 the list honours `?reveal=true` under EXACTLY the detail
 * endpoint's ADR-012 D7 gate (see -016 .. -021); `q` still never searches it.
 *
 * Two RBAC tiers — admin / operator.
 * Unauthorized callers receive 404, never 401/403.
 */

import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { adminEnvelopeSchema } from '@/domain/models/api/admin/envelope/admin-envelope'
import { formsSubmissionsListResponseSchema } from '@/domain/models/api/admin/forms/submissions-list'
import { test, expect } from '@/specs/fixtures'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * Build a minimal app schema with one top-level form bound to a `leads` table.
 *
 * Centralised so every spec in this file can rebuild the same baseline
 * configuration without copy-paste drift. Returns the schema literally —
 * specs pass it to `startServerWithSchema`.
 */
const buildContactFormSchema = () => ({
  name: 'phase-0-test',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  tables: [
    {
      id: 1,
      name: 'leads',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'email', type: 'email' as const, required: true },
        { id: 3, name: 'message', type: 'long-text' as const },
      ],
    },
  ],
  forms: [
    {
      id: 1,
      name: 'contact-us',
      title: 'Contact Us',
      description: 'Tell us how we can help.',
      path: '/contact',
      submitTo: { table: 'leads' as const },
      fields: [
        { kind: 'table-field' as const, column: 'name', label: 'Your name' },
        { kind: 'table-field' as const, column: 'email', label: 'Work email' },
        { kind: 'table-field' as const, column: 'message', label: 'Message' },
      ],
    },
  ],
})

const TRIAGE_NOOP_ACTION = {
  name: 'noop',
  type: 'code',
  operator: 'runTypescript',
  props: { code: 'async function execute() { return { ok: true } }' },
} as const

/**
 * The contact form with two automations each submission starts: one on the
 * form itself, one on the record the submission writes into `leads`. So a
 * single submission is linked to one record and to two runs.
 */
const buildTriagedContactFormSchema = () => ({
  ...buildContactFormSchema(),
  name: 'forms-triage-test',
  automations: [
    {
      name: 'acknowledge-enquiry',
      trigger: { type: 'form' as const, form: 'contact-us' },
      actions: [TRIAGE_NOOP_ACTION],
    },
    {
      name: 'route-new-lead',
      trigger: { type: 'record' as const, table: 'leads', events: ['create' as const] },
      actions: [TRIAGE_NOOP_ACTION],
    },
  ],
})

/** The `_admin` block of one list item, read raw so a key the schema strips still shows. */
type TriageAdminBlock = {
  readonly submitter?: string
  readonly linkedRecord?: { readonly table: string; readonly id: string } | null
  readonly runCount?: number
  readonly answersPreview?: string
}

/** The inbox as the admin reads it, items keyed by the email each one carried. */
const readTriageInbox = async (
  page: Page,
  suffix = ''
): Promise<{
  readonly text: string
  readonly items: ReadonlyArray<{ readonly id: string; readonly _admin: TriageAdminBlock }>
}> => {
  const response = await page.request.get(`/api/admin/forms/contact-us/submissions${suffix}`)
  expect(response.status()).toBe(200)
  const text = await response.text()
  decodeOrThrow(formsSubmissionsListResponseSchema)(JSON.parse(text))
  return { text, ...(JSON.parse(text) as { items: [] }) }
}

/** The submission id each email was sent with, read from the ledger. */
const submissionIdByEmail = async (
  executeQuery: ExecuteQueryFn,
  email: string
): Promise<string> => {
  const result = await executeQuery(
    `SELECT id FROM system.form_submissions WHERE form_name = 'contact-us' AND data->>'email' = $1`,
    [email]
  )
  const rows = result.rows as ReadonlyArray<{ readonly id: string }>
  expect(rows).toHaveLength(1)
  return rows[0]!.id
}

/** The masked preview: the form's three labels, none of what was sent. */
const MASKED_PREVIEW = 'Your name: ••• · Work email: ••• · Message: •••'

/** A value as the preview cuts it: 40 characters, then an ellipsis. */
const previewValue = (value: string): string =>
  value.length > 40 ? `${value.slice(0, 40)}…` : value

test.describe('US-ADMIN-FORMS-SUBMISSIONS-LIST: list submissions for a single form', () => {
  test(
    'ADMIN-FORM-SUBMISSIONS-LIST-001: admin role receives 200 with cursor-paginated envelope',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: A Sovrium app with an admin bootstrapped and one realistic
      // submission already in the form_submissions ledger so the list has
      // something to render.
      await startServerWithSchema(buildContactFormSchema(), {
        adminBootstrap: {
          email: 'admin@example.com',
          password: 'AdminPass123!',
          name: 'Forms Admin',
        },
      })
      await page.request.post('/api/forms/contact-us/submissions', {
        data: {
          name: 'Alice Johnson',
          email: 'alice@example.com',
          message: 'Hello, I have a question about pricing.',
        },
      })
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin reads the submissions list
      const response = await page.request.get('/api/admin/forms/contact-us/submissions')

      // THEN: 200 with a cursor-paginated envelope that parses against the
      // canonical schema. The submission we created above appears in items[].
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(formsSubmissionsListResponseSchema)(await response.json())
      expect(Array.isArray(parsed.items)).toBe(true)
      expect(parsed.items.length).toBeGreaterThanOrEqual(1)
      expect(parsed.nextCursor === null || typeof parsed.nextCursor === 'string').toBe(true)
      const first = parsed.items[0]!
      expect(first.formName).toBe('contact-us')
      expect(first.id).toMatch(/^[0-9a-f-]{36}$/)
    }
  )

  test(
    'ADMIN-FORM-SUBMISSIONS-LIST-002: operator role receives 200 with the same canonical shape',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, adminSetRole }) => {
      // GIVEN: Admin bootstraps; operator promoted; one submission queued.
      await startServerWithSchema(buildContactFormSchema(), {
        adminBootstrap: {
          email: 'admin@example.com',
          password: 'AdminPass123!',
          name: 'Forms Admin',
        },
      })
      const opAuth = await signUp({
        email: 'operator@example.com',
        password: 'OperatorPass123!',
        name: 'Site Operator',
      })
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
      await adminSetRole(opAuth.user.id, 'operator')
      await page.request.post('/api/forms/contact-us/submissions', {
        data: {
          name: 'Bob Smith',
          email: 'bob@example.com',
          message: 'Operator-test submission.',
        },
      })

      // WHEN: Operator signs in and reads the list
      await signIn({ email: 'operator@example.com', password: 'OperatorPass123!' })
      const response = await page.request.get('/api/admin/forms/contact-us/submissions')

      // THEN: 200 — operators can read the list
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(formsSubmissionsListResponseSchema)(await response.json())
      expect(parsed.items.length).toBeGreaterThanOrEqual(1)
    }
  )

  test(
    'ADMIN-FORM-SUBMISSIONS-LIST-004: unauthenticated caller receives 404 (anti-enumeration)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signOut }) => {
      // GIVEN: A Sovrium app with auth enabled and a fully signed-out page
      // context (required because server restarts within a worker reuse the
      // database, so a stale cookie could otherwise leak admin authority into
      // this test).
      await startServerWithSchema(buildContactFormSchema())
      await signOut()

      // WHEN: Unauthenticated caller hits the list endpoint
      const response = await page.request.get('/api/admin/forms/contact-us/submissions')

      // THEN: 404 — anti-enum forbids 401/403 because either would leak the
      // existence of the admin route surface (keystone §6.4).
      expect(response.status()).toBe(404)
    }
  )

  test(
    'ADMIN-FORM-SUBMISSIONS-LIST-005: cursor pagination returns nextCursor on full pages and traverses correctly',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: Admin bootstrapped, and SIX distinct submissions queued so a
      // ?limit=3 query produces a `nextCursor` and a second page reachable via
      // ?cursor=…. Six is enough to prove the cursor seeks correctly without
      // burning test wall-clock with hundreds of inserts.
      await startServerWithSchema(buildContactFormSchema(), {
        adminBootstrap: {
          email: 'admin@example.com',
          password: 'AdminPass123!',
          name: 'Forms Admin',
        },
      })
      const submitters = [
        'one@example.com',
        'two@example.com',
        'three@example.com',
        'four@example.com',
        'five@example.com',
        'six@example.com',
      ]
      for (const email of submitters) {
        await page.request.post('/api/forms/contact-us/submissions', {
          data: {
            name: email.split('@')[0],
            email,
            message: `Submission from ${email}`,
          },
        })
      }
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin requests page 1 with limit=3
      const page1 = await page.request.get('/api/admin/forms/contact-us/submissions?limit=3')
      expect(page1.status()).toBe(200)
      const page1Body = decodeOrThrow(formsSubmissionsListResponseSchema)(await page1.json())

      // THEN: Page 1 returns exactly 3 items and a non-null nextCursor.
      expect(page1Body.items).toHaveLength(3)
      expect(page1Body.nextCursor).not.toBeNull()

      // WHEN: Admin requests page 2 using the returned cursor
      const cursor = encodeURIComponent(page1Body.nextCursor!)
      const page2 = await page.request.get(
        `/api/admin/forms/contact-us/submissions?limit=3&cursor=${cursor}`
      )
      expect(page2.status()).toBe(200)
      const page2Body = decodeOrThrow(formsSubmissionsListResponseSchema)(await page2.json())

      // THEN: Page 2 returns the remaining 3 items; the union of page 1 and
      // page 2 ids covers every submission (no duplicates, no skips).
      expect(page2Body.items).toHaveLength(3)
      const allIds = new Set([
        ...page1Body.items.map((it) => it.id),
        ...page2Body.items.map((it) => it.id),
      ])
      expect(allIds.size).toBe(6)
    }
  )

  test(
    'ADMIN-FORM-SUBMISSIONS-LIST-006: ?status=failed filters to only failed submissions',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: Admin bootstrapped, two submissions inserted via the public
      // path (status=`received`), and one row force-flagged as `failed` via a
      // direct database write so the test data exercises both states. Direct
      // DB write is appropriate here because no public path produces `failed`
      // status reliably without engineering an automation crash.
      await startServerWithSchema(buildContactFormSchema(), {
        adminBootstrap: {
          email: 'admin@example.com',
          password: 'AdminPass123!',
          name: 'Forms Admin',
        },
      })
      await page.request.post('/api/forms/contact-us/submissions', {
        data: {
          name: 'Healthy User',
          email: 'healthy@example.com',
          message: 'Default-state submission.',
        },
      })
      await page.request.post('/api/forms/contact-us/submissions', {
        data: {
          name: 'Another Healthy User',
          email: 'healthy2@example.com',
          message: 'Second default-state submission.',
        },
      })
      // Insert a row that the engine never produces via the public path: a
      // failed-state row representing an automation crash post-insert.
      await executeQuery(
        `INSERT INTO system.form_submissions
         (id, form_name, status, status_reason, data, submitted_at)
         VALUES (gen_random_uuid(), 'contact-us', 'failed', 'automation crashed',
                 '{"name":"Failed User","email":"failed@example.com","message":"crash"}'::jsonb,
                 NOW())`
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin filters by ?status=failed
      const response = await page.request.get(
        '/api/admin/forms/contact-us/submissions?status=failed'
      )

      // THEN: 200 with exactly one item, and that item's status === 'failed'
      expect(response.status()).toBe(200)
      const body = decodeOrThrow(formsSubmissionsListResponseSchema)(await response.json())
      expect(body.items).toHaveLength(1)
      expect(body.items[0]!.status).toBe('failed')
    }
  )

  test(
    'ADMIN-FORM-SUBMISSIONS-LIST-007: ?include_deleted controls visibility of soft-deleted submissions',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: Admin bootstrapped, one active submission, one soft-deleted
      // submission. The soft-delete is performed via direct DB write because
      // the public form endpoint does not expose a delete path.
      await startServerWithSchema(buildContactFormSchema(), {
        adminBootstrap: {
          email: 'admin@example.com',
          password: 'AdminPass123!',
          name: 'Forms Admin',
        },
      })
      await page.request.post('/api/forms/contact-us/submissions', {
        data: {
          name: 'Active User',
          email: 'active@example.com',
          message: 'Active submission.',
        },
      })
      await executeQuery(
        `INSERT INTO system.form_submissions
         (id, form_name, status, data, submitted_at, deleted_at)
         VALUES (gen_random_uuid(), 'contact-us', 'received',
                 '{"name":"Deleted User","email":"deleted@example.com","message":"soft-deleted"}'::jsonb,
                 NOW(), NOW())`
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin reads with default (include_deleted=false)
      const defaultResp = await page.request.get('/api/admin/forms/contact-us/submissions')
      expect(defaultResp.status()).toBe(200)
      const defaultBody = decodeOrThrow(formsSubmissionsListResponseSchema)(
        await defaultResp.json()
      )

      // THEN: Soft-deleted row is hidden — only the one active submission
      expect(defaultBody.items).toHaveLength(1)
      expect(defaultBody.items[0]!._admin.deletedAt).toBeNull()

      // WHEN: Admin reads with include_deleted=true
      const includeResp = await page.request.get(
        '/api/admin/forms/contact-us/submissions?include_deleted=true'
      )
      expect(includeResp.status()).toBe(200)
      const includeBody = decodeOrThrow(formsSubmissionsListResponseSchema)(
        await includeResp.json()
      )

      // THEN: Both rows present — at least one carries a non-null deletedAt
      expect(includeBody.items).toHaveLength(2)
      const deletedItem = includeBody.items.find((it) => it._admin.deletedAt !== null)
      expect(deletedItem).toBeDefined()
    }
  )

  /**
   * `?include_deleted=false` IS READ AS TRUE
   *
   * `include_deleted` decodes through `coercedBoolean`
   * (`src/domain/kernel/config-parsing/coerce.ts`), which is `Boolean(input)`: every
   * NON-EMPTY string is true, `"false"` and `"0"` included. Omitting the parameter is
   * how the opt-out is written.
   *
   * This spec pins that behaviour, so a change of it is a deliberate one. DEC-112
   * (`docs/user-stories/decisions.md`) records the proposed change.
   */
  test(
    'ADMIN-FORM-SUBMISSIONS-LIST-015: any value given to ?include_deleted is read as true, false included, and shows soft-deleted rows',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: the same fixture as -007 — one active submission and one real
      // tombstone. A tombstone must actually exist, or every assertion below
      // would compare two identical single-row lists and prove nothing.
      await startServerWithSchema(buildContactFormSchema(), {
        adminBootstrap: {
          email: 'admin@example.com',
          password: 'AdminPass123!',
          name: 'Forms Admin',
        },
      })
      await page.request.post('/api/forms/contact-us/submissions', {
        data: {
          name: 'Active User',
          email: 'active@example.com',
          message: 'Active submission.',
        },
      })
      await executeQuery(
        `INSERT INTO system.form_submissions
         (id, form_name, status, data, submitted_at, deleted_at)
         VALUES (gen_random_uuid(), 'contact-us', 'received',
                 '{"name":"Deleted User","email":"deleted@example.com","message":"soft-deleted"}'::jsonb,
                 NOW(), NOW())`
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      const countFor = async (url: string): Promise<number> => {
        const response = await page.request.get(url)
        expect(response.status()).toBe(200)
        return decodeOrThrow(formsSubmissionsListResponseSchema)(await response.json()).items.length
      }

      // WHEN: the admin reads the same list four ways — flag omitted, opted
      // in, and the opt-OUT spelled out as `false` and as `0`.

      // CONTROL: omitting the flag hides the tombstone. Without this the
      // assertion below could pass on an endpoint that ignores the parameter
      // entirely and always returns everything.
      expect(await countFor('/api/admin/forms/contact-us/submissions')).toBe(1)

      // CONTROL: the opt-in genuinely surfaces the tombstone, so the row is
      // reachable and the difference between 1 and 2 is real.
      expect(await countFor('/api/admin/forms/contact-us/submissions?include_deleted=true')).toBe(2)

      // THEN: spelling the opt-OUT out reads like the opt-IN. If the coercion changes
      // under DEC-112, both expectations below become 1.
      expect(await countFor('/api/admin/forms/contact-us/submissions?include_deleted=false')).toBe(
        2
      )

      // AND: `"0"` too — the other spelling an operator reaches for. Both are
      // non-empty strings, so both are `true`.
      expect(await countFor('/api/admin/forms/contact-us/submissions?include_deleted=0')).toBe(2)
    }
  )

  test(
    'ADMIN-FORM-SUBMISSIONS-LIST-008: each item carries _admin envelope; body field is absent on every list item',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: Admin bootstrapped AND ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED=true.
      // Even with the env var ON, list responses must NEVER include the body
      // field — a read that does not ask for the answers gets none (ADR-012 D7). This
      // spec verifies the unconditional list redaction.
      await startServerWithSchema(buildContactFormSchema(), {
        adminBootstrap: {
          email: 'admin@example.com',
          password: 'AdminPass123!',
          name: 'Forms Admin',
        },
        env: { ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED: 'true' },
      })
      await page.request.post('/api/forms/contact-us/submissions', {
        data: {
          name: 'Sensitive User',
          email: 'sensitive@example.com',
          message: 'CONFIDENTIAL: must NEVER appear in list responses.',
        },
      })
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin reads the list without asking for the answers
      const response = await page.request.get('/api/admin/forms/contact-us/submissions')

      // THEN: 200; every item has the envelope; NO item carries a body field
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(formsSubmissionsListResponseSchema)(await response.json())
      expect(parsed.items.length).toBeGreaterThanOrEqual(1)
      for (const item of parsed.items) {
        // Envelope is present and canonical
        decodeOrThrow(adminEnvelopeSchema)(item._admin)
        // Body is unconditionally absent
        expect(item.body).toBeUndefined()
      }

      // AND: A raw-text scan of the response body confirms the sensitive
      // marker never leaked into the wire payload (defence in depth — the parsed object
      // cannot show a key the schema strips).
      const raw = await response.text()
      expect(raw).not.toContain('CONFIDENTIAL')
    }
  )

  test(
    'ADMIN-FORM-SUBMISSIONS-LIST-009: successful call emits form.submission.list.queried with resource.type === form.submission',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, adminSetRole }) => {
      // GIVEN: An operator promoted (so the actor.id filter is unambiguous —
      // we filter audit-log queries by the operator's user id, not the
      // bootstrap admin's, to avoid mixing in setup-time audit entries).
      await startServerWithSchema(buildContactFormSchema(), {
        adminBootstrap: {
          email: 'admin@example.com',
          password: 'AdminPass123!',
          name: 'Forms Admin',
        },
      })
      const opAuth = await signUp({
        email: 'list-op@example.com',
        password: 'OperatorPass123!',
        name: 'List Operator',
      })
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
      await adminSetRole(opAuth.user.id, 'operator')

      // WHEN: Operator reads the submissions list
      await signIn({ email: 'list-op@example.com', password: 'OperatorPass123!' })
      const listResp = await page.request.get('/api/admin/forms/contact-us/submissions')
      expect(listResp.status()).toBe(200)

      // AND: Operator queries the audit log filtered by their actor id and
      // the new action code
      const auditResp = await page.request.get(
        `/api/admin/audit-log?actorId=${encodeURIComponent(opAuth.user.id)}&action=form.submission.list.queried`
      )

      // THEN: 200 with at least one matching entry whose canonical shape
      // includes resource.type === 'form.submission'.
      expect(auditResp.status()).toBe(200)
      const auditBody = (await auditResp.json()) as {
        items: Array<{
          action: string
          actor: { id: string | null; type: string; role: string }
          resource: { type: string; id: string; name?: string }
          severity: string
          result: string
        }>
      }
      const matching = auditBody.items.filter(
        (e) => e.action === 'form.submission.list.queried' && e.actor.id === opAuth.user.id
      )
      expect(matching.length).toBeGreaterThanOrEqual(1)

      const emit = matching[0]!
      expect(emit.actor.type).toBe('user')
      expect(emit.actor.role).toBe('operator')
      // The dotted compound — submission is a sub-resource of form. Every submission
      // emit uses the same resource.type.
      expect(emit.resource.type).toBe('form.submission')
      expect(emit.severity).toBe('info')
      expect(emit.result).toBe('success')
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // Consolidates the LIST endpoint behaviours into one operator-perspective
  // workflow: submit publicly → list as operator → see the entry with envelope
  // and no body → confirm the audit emit landed.
  // ============================================================================
  test(
    'ADMIN-FORM-SUBMISSIONS-LIST-REGRESSION: operator can list submissions and find their query in the audit log',
    { tag: ['@regression', '@domain:admin'] },
    async ({
      page,
      startServerWithSchema,
      signIn,
      signUp,
      adminSetRole,
      executeQuery,
      signOut,
    }) => {
      test.setTimeout(60_000)

      // Coverage map — this regression exercises every @spec test in this file:
      //   ADMIN-FORM-SUBMISSIONS-LIST-001 (admin 200 cursor envelope) — covered by the list-read step (admin tier shape uniform across all 3 tiers)
      //   ADMIN-FORM-SUBMISSIONS-LIST-002 (operator 200 same shape) — operator is the actor running the entire workflow
      //   ADMIN-FORM-SUBMISSIONS-LIST-004 (unauth 404 anti-enum) — anti-enum gate asserted by the dedicated @spec
      //   ADMIN-FORM-SUBMISSIONS-LIST-005 (cursor pagination round-trip) — covered by the cursor-walk step
      //   ADMIN-FORM-SUBMISSIONS-LIST-006 (?status=failed filter) — covered by the status-filter step
      //   ADMIN-FORM-SUBMISSIONS-LIST-007 (?include_deleted toggle) — covered by the include_deleted opt-in step
      //   ADMIN-FORM-SUBMISSIONS-LIST-008 (`_admin` envelope present, `body` absent on every list item) — verified by the schema parse + envelope shape assertions
      //   ADMIN-FORM-SUBMISSIONS-LIST-009 (audit emit `form.submission.list.queried`, resource.type `form.submission`) — covered by the audit-log lookup step
      //   ADMIN-FORM-SUBMISSIONS-LIST-015 (?include_deleted=false coerces to TRUE, DEC-112) —
      //   covered by the explicit-opt-out step, reusing the -007 tombstone
      //   ADMIN-FORM-SUBMISSIONS-LIST-016..019, -021 (answers under the reveal gate, one critical
      //   audit event per read, a viewer gets none, reveal=false reveals nothing, q never matches
      //   an answer) — covered by the reveal story block
      let opUserId = ''
      let listBody: typeof formsSubmissionsListResponseSchema.Type

      await test.step('GIVEN: admin bootstraps + operator promoted + one submission queued via public form', async () => {
        await startServerWithSchema(buildContactFormSchema(), {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Forms Admin',
          },
        })
        const opAuth = await signUp({
          email: 'regression-list-op@example.com',
          password: 'OperatorPass123!',
          name: 'Regression List Operator',
        })
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
        await adminSetRole(opAuth.user.id, 'operator')
        await page.request.post('/api/forms/contact-us/submissions', {
          data: {
            name: 'Regression Tester',
            email: 'regression@example.com',
            message: 'End-to-end submission for the list regression flow.',
          },
        })
        opUserId = opAuth.user.id
      })

      await test.step('ADMIN-FORM-SUBMISSIONS-LIST-001: the admin tier reads the inbox and gets 200 with the cursor-paginated envelope', async () => {
        // The admin session from the GIVEN step is still live, so the envelope
        // is asserted for the admin tier itself rather than inferred from the
        // operator read below.
        const adminResp = await page.request.get('/api/admin/forms/contact-us/submissions')
        expect(adminResp.status()).toBe(200)
        const adminBody = decodeOrThrow(formsSubmissionsListResponseSchema)(await adminResp.json())
        expect(adminBody.items.length).toBeGreaterThanOrEqual(1)
        expect(adminBody.nextCursor).toBeNull()
      })

      await test.step('ADMIN-FORM-SUBMISSIONS-LIST-002: the operator tier reads /api/admin/forms/contact-us/submissions and gets the SAME canonical shape', async () => {
        await signIn({
          email: 'regression-list-op@example.com',
          password: 'OperatorPass123!',
        })

        const listResp = await page.request.get('/api/admin/forms/contact-us/submissions')
        expect(listResp.status()).toBe(200)
        listBody = decodeOrThrow(formsSubmissionsListResponseSchema)(await listResp.json())
      })

      await test.step('ADMIN-FORM-SUBMISSIONS-LIST-008: every list item carries the _admin envelope and NO body field', () => {
        expect(listBody.items.length).toBeGreaterThanOrEqual(1)
        const submission = listBody.items[0]!
        expect(submission.formName).toBe('contact-us')
        decodeOrThrow(adminEnvelopeSchema)(submission._admin)
        expect(submission.body).toBeUndefined()
      })

      await test.step('ADMIN-FORM-SUBMISSIONS-LIST-009: the form.submission.list.queried entry is queryable and carries resource.type === form.submission', async () => {
        const auditResp = await page.request.get(
          `/api/admin/audit-log?actorId=${encodeURIComponent(opUserId)}&action=form.submission.list.queried`
        )
        expect(auditResp.status()).toBe(200)
        const auditBody = (await auditResp.json()) as {
          items: Array<{
            action: string
            actor: { id: string | null; role: string }
            resource: { type: string; id: string }
            severity: string
            result: string
          }>
        }
        const matching = auditBody.items.find(
          (e) => e.action === 'form.submission.list.queried' && e.actor.id === opUserId
        )
        expect(matching).toBeDefined()
        expect(matching!.actor.role).toBe('operator')
        expect(matching!.resource.type).toBe('form.submission')
        expect(matching!.severity).toBe('info')
        expect(matching!.result).toBe('success')
      })

      // The filter and pagination criteria need rows the public path never
      // produces (a failed row, a tombstoned row) or more rows than the inbox
      // holds, so they seed as they go. They run after the assertions above,
      // which are stated against the single seeded submission.
      await test.step('ADMIN-FORM-SUBMISSIONS-LIST-006: ?status=failed narrows the inbox to the failed row alone', async () => {
        // No public path produces `failed` without engineering an automation
        // crash, so the row is written directly.
        await executeQuery(
          `INSERT INTO system.form_submissions
             (id, form_name, status, status_reason, data, submitted_at)
           VALUES (gen_random_uuid(), 'contact-us', 'failed', 'automation crashed',
                   '{"name":"Failed User","email":"failed@example.com","message":"crash"}'::jsonb,
                   NOW())`
        )
        const response = await page.request.get(
          '/api/admin/forms/contact-us/submissions?status=failed'
        )
        expect(response.status()).toBe(200)
        const body = decodeOrThrow(formsSubmissionsListResponseSchema)(await response.json())
        expect(body.items).toHaveLength(1)
        expect(body.items[0]!.status).toBe('failed')
      })

      await test.step('ADMIN-FORM-SUBMISSIONS-LIST-007: ?include_deleted hides the tombstoned row by default and surfaces it on opt-in', async () => {
        const beforeResp = await page.request.get('/api/admin/forms/contact-us/submissions')
        const beforeBody = decodeOrThrow(formsSubmissionsListResponseSchema)(
          await beforeResp.json()
        )

        await executeQuery(
          `INSERT INTO system.form_submissions
             (id, form_name, status, data, submitted_at, deleted_at)
           VALUES (gen_random_uuid(), 'contact-us', 'received',
                   '{"name":"Deleted User","email":"deleted@example.com","message":"soft-deleted"}'::jsonb,
                   NOW(), NOW())`
        )

        // Default view is unchanged by the tombstone, and carries no tombstones.
        const defaultResp = await page.request.get('/api/admin/forms/contact-us/submissions')
        expect(defaultResp.status()).toBe(200)
        const defaultBody = decodeOrThrow(formsSubmissionsListResponseSchema)(
          await defaultResp.json()
        )
        expect(defaultBody.items).toHaveLength(beforeBody.items.length)
        for (const item of defaultBody.items) {
          expect(item._admin.deletedAt).toBeNull()
        }

        // Opting in surfaces exactly the one extra row, and it is the tombstone.
        const includeResp = await page.request.get(
          '/api/admin/forms/contact-us/submissions?include_deleted=true'
        )
        expect(includeResp.status()).toBe(200)
        const includeBody = decodeOrThrow(formsSubmissionsListResponseSchema)(
          await includeResp.json()
        )
        expect(includeBody.items).toHaveLength(beforeBody.items.length + 1)
        const liveIds = new Set(defaultBody.items.map((it) => it.id))
        const extras = includeBody.items.filter((it) => !liveIds.has(it.id))
        expect(extras).toHaveLength(1)
        expect(extras[0]!._admin.deletedAt).not.toBeNull()
      })

      await test.step('ADMIN-FORM-SUBMISSIONS-LIST-015: any value given to ?include_deleted is read as true, false included, and shows the deleted row', async () => {
        // The tombstone inserted by the -007 step above is still present, and that step
        // already proved the OMITTED flag hides it. Spelling the opt-OUT out loud
        // behaves like the opt-IN, because `coercedBoolean` is `Boolean("false") ===
        // true` — see the @spec header.
        const explicitFalse = await page.request.get(
          '/api/admin/forms/contact-us/submissions?include_deleted=false'
        )
        expect(explicitFalse.status()).toBe(200)
        const falseBody = decodeOrThrow(formsSubmissionsListResponseSchema)(
          await explicitFalse.json()
        )
        expect(falseBody.items.some((it) => it._admin.deletedAt !== null)).toBe(true)
      })

      await test.step('ADMIN-FORM-SUBMISSIONS-LIST-005: a full page returns a nextCursor, and following it reaches the rest with no duplicates and no skips', async () => {
        // Top the inbox up to six live rows so ?limit=3 produces two full pages.
        for (const email of [
          'one@example.com',
          'two@example.com',
          'three@example.com',
          'four@example.com',
          'five@example.com',
        ]) {
          await page.request.post('/api/forms/contact-us/submissions', {
            data: {
              name: email.split('@')[0],
              email,
              message: `Submission from ${email}`,
            },
          })
        }

        const page1 = await page.request.get('/api/admin/forms/contact-us/submissions?limit=3')
        expect(page1.status()).toBe(200)
        const page1Body = decodeOrThrow(formsSubmissionsListResponseSchema)(await page1.json())
        expect(page1Body.items).toHaveLength(3)
        expect(page1Body.nextCursor).not.toBeNull()

        const page2 = await page.request.get(
          `/api/admin/forms/contact-us/submissions?limit=3&cursor=${encodeURIComponent(page1Body.nextCursor!)}`
        )
        expect(page2.status()).toBe(200)
        const page2Body = decodeOrThrow(formsSubmissionsListResponseSchema)(await page2.json())
        expect(page2Body.items).toHaveLength(3)
        // Six distinct ids across the two pages — the cursor seeks rather than
        // re-reading from the top.
        const allIds = new Set([
          ...page1Body.items.map((it) => it.id),
          ...page2Body.items.map((it) => it.id),
        ])
        expect(allIds.size).toBe(6)
      })

      await test.step('ADMIN-FORM-SUBMISSIONS-LIST-004: once signed out, the same URL answers 404 — never 401/403', async () => {
        await signOut()
        const anonResp = await page.request.get('/api/admin/forms/contact-us/submissions')
        expect(anonResp.status()).toBe(404)
      })

      // ── Story: ADMIN-FORM-SUBMISSIONS-LIST-REGRESSION-2 ──
      {
        const { get } =
          await test.step('ADMIN-FORM-SUBMISSIONS-LIST-REGRESSION-2: an operator answers “did Alice ever contact us?” from an inbox longer than one page, without ever reading a body', async () => {
            await startServerWithSchema(buildContactFormSchema(), {
              freshDatabase: true,
              adminBootstrap: SEARCH_ADMIN_BOOTSTRAP,
            })

            await signUp({
              email: 'alice.mercier@example.com',
              password: 'AlicePass123!',
              name: 'Alice Mercier',
            })
            await page.request.post('/api/forms/contact-us/submissions', {
              data: {
                name: 'Alice Mercier',
                email: 'alice.mercier@example.com',
                message: 'My reference number is peregrine-falcon-9931.',
              },
            })
            await signOut()
            for (let index = 0; index < 30; index += 1) {
              await page.request.post('/api/forms/contact-us/submissions', {
                data: {
                  name: `Visitor ${index}`,
                  email: `visitor-${index}@example.com`,
                  message: 'Generic enquiry.',
                },
              })
            }
            await signIn({
              email: SEARCH_ADMIN_BOOTSTRAP.email,
              password: SEARCH_ADMIN_BOOTSTRAP.password,
            })

            const get = async (suffix: string) =>
              decodeOrThrow(formsSubmissionsListResponseSchema)(
                await (
                  await page.request.get(`/api/admin/forms/contact-us/submissions${suffix}`)
                ).json()
              )
            return { get }
          })

        await test.step('ADMIN-FORM-SUBMISSIONS-LIST-010: the submission is past page one, and the submitter search reaches it', async () => {
          const firstPage = await get('?limit=25')
          expect(firstPage.items).toHaveLength(25)
          const found = await get('?q=alice.mercier&limit=25')
          expect(found.items).toHaveLength(1)
          expect(firstPage.items.map((s) => s.id)).not.toContain(found.items[0]!.id)
        })

        await test.step('ADMIN-FORM-SUBMISSIONS-LIST-011: the same row is reachable by an id fragment pasted from a ticket', async () => {
          const found = await get('?q=alice.mercier')
          const fragment = found.items[0]!.id.slice(0, 8)
          const byId = await get(`?q=${encodeURIComponent(fragment)}`)
          expect(byId.items.map((s) => s.id)).toEqual([found.items[0]!.id])
        })

        await test.step('ADMIN-FORM-SUBMISSIONS-LIST-012: clearing the box restores the inbox, with appliedQuery back to null', async () => {
          const cleared = await get('?q=&limit=25')
          expect(cleared.appliedQuery).toBeNull()
          expect(cleared.items).toHaveLength(25)
        })

        await test.step('ADMIN-FORM-SUBMISSIONS-LIST-013: a string that exists only in a body still matches nothing', async () => {
          const probe = await get('?q=peregrine-falcon')
          expect(probe.items).toEqual([])
          expect(probe.appliedQuery).toBe('peregrine-falcon')
        })

        await test.step('ADMIN-FORM-SUBMISSIONS-LIST-014: the term intersects with ?status, and the endpoint stays shut once the session is gone', async () => {
          expect((await get('?status=spam&q=alice.mercier')).items).toEqual([])
          // Signing out LAST — every step above needs the session.
          await signOut()
          const res = await page.request.get(
            '/api/admin/forms/contact-us/submissions?q=alice.mercier'
          )
          expect(res.status()).toBe(404)
        })
      }

      // ── Story: answers under the reveal gate, audited once per read ──
      {
        const get = async (suffix: string) =>
          decodeOrThrow(formsSubmissionsListResponseSchema)(
            await (
              await page.request.get(`/api/admin/forms/contact-us/submissions${suffix}`)
            ).json()
          )

        await test.step('GIVEN: body capture allowed, thirty submissions, an admin and a console viewer', async () => {
          await startServerWithSchema(buildContactFormSchema(), {
            freshDatabase: true,
            adminBootstrap: REVEAL_ADMIN_BOOTSTRAP,
            env: { ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED: 'true' },
          })
          const viewer = await signUp({
            email: 'regression-viewer@example.com',
            password: 'ViewerPass123!',
            name: 'Regression Viewer',
          })
          await signIn({
            email: REVEAL_ADMIN_BOOTSTRAP.email,
            password: REVEAL_ADMIN_BOOTSTRAP.password,
          })
          await adminSetRole(viewer.user.id, 'admin-viewer')
          for (let index = 0; index < 30; index += 1) {
            await page.request.post('/api/forms/contact-us/submissions', {
              data: {
                name: `Visitor ${index}`,
                email: `visitor-${index}@example.com`,
                message: index === 0 ? 'Reference quetzal-7781 on my order.' : 'Generic enquiry.',
              },
            })
          }
        })

        await test.step('ADMIN-FORM-SUBMISSIONS-LIST-016: the admin reads each row answers', async () => {
          const revealed = await get('?reveal=true&limit=25')
          expect(revealed.bodiesRevealed).toBe(true)
          expect(revealed.items.every((item) => typeof item.body?.['email'] === 'string')).toBe(
            true
          )
        })

        await test.step('ADMIN-FORM-SUBMISSIONS-LIST-017: that read wrote one critical event naming the form', async () => {
          const audit = (await (
            await page.request.get('/api/admin/audit-log?action=form.submission.bodies.revealed')
          ).json()) as { readonly items: ReadonlyArray<RevealAuditItem> }
          expect(audit.items).toHaveLength(1)
          expect(audit.items[0]!.severity).toBe('critical')
          expect(audit.items[0]!.resource.id).toBe('contact-us')
        })

        await test.step('ADMIN-FORM-SUBMISSIONS-LIST-021: a revealed search never matches an answer', async () => {
          const searched = await get('?reveal=true&q=quetzal-7781')
          expect(searched.items).toEqual([])
          expect(searched.total).toBe(0)
        })

        await test.step('ADMIN-FORM-SUBMISSIONS-LIST-019: reveal=false reveals nothing', async () => {
          const off = await get('?reveal=false&limit=5')
          expect(off.bodiesRevealed).toBe(false)
          expect(off.items.every((item) => item.body === undefined)).toBe(true)
        })

        await test.step('ADMIN-FORM-SUBMISSIONS-LIST-020: total is 30 on both pages and follows the status filter', async () => {
          const first = await get('?limit=25')
          expect(first.total).toBe(30)
          const second = await get(`?limit=25&cursor=${encodeURIComponent(first.nextCursor!)}`)
          expect(second.items).toHaveLength(5)
          expect(second.total).toBe(30)
          await executeQuery([
            `UPDATE system.form_submissions SET status = 'received' WHERE form_name = 'contact-us'`,
            `UPDATE system.form_submissions SET status = 'spam' WHERE id IN (SELECT id FROM system.form_submissions WHERE form_name = 'contact-us' ORDER BY submitted_at ASC LIMIT 3)`,
          ])
          expect((await get('?status=spam')).total).toBe(3)
        })

        await test.step('ADMIN-FORM-SUBMISSIONS-LIST-018: the viewer reads the inbox without a single answer', async () => {
          await signIn({ email: 'regression-viewer@example.com', password: 'ViewerPass123!' })
          const response = await page.request.get(
            '/api/admin/forms/contact-us/submissions?reveal=true&limit=30'
          )
          expect(response.status()).toBe(200)
          const text = await response.text()
          expect(text).not.toContain('quetzal-7781')
          const parsed = decodeOrThrow(formsSubmissionsListResponseSchema)(JSON.parse(text))
          expect(parsed.bodiesRevealed).toBe(false)
          expect(parsed.items).toHaveLength(30)
        })
      }

      // ── Story: who sent it, what it created, and a preview under the gate ──
      {
        await test.step('GIVEN: body capture allowed, the triaged form, one submission from a signed-in account', async () => {
          await startServerWithSchema(buildTriagedContactFormSchema(), {
            freshDatabase: true,
            adminBootstrap: REVEAL_ADMIN_BOOTSTRAP,
            env: { ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED: 'true' },
          })
          await signUp({
            email: 'alice.mercier@example.com',
            password: 'AlicePass123!',
            name: 'Alice Mercier',
          })
          await page.request.post('/api/forms/contact-us/submissions', {
            data: {
              name: 'Alice Mercier',
              email: 'alice.mercier@example.com',
              message: 'Could you send the enterprise pricing sheet?',
            },
          })
          await signOut()
          await signIn({
            email: REVEAL_ADMIN_BOOTSTRAP.email,
            password: REVEAL_ADMIN_BOOTSTRAP.password,
          })
        })

        await test.step('ADMIN-FORM-SUBMISSIONS-LIST-022: the row names its sender, the lead it created and the two runs it started', async () => {
          await expect
            .poll(async () => (await readTriageInbox(page)).items[0]?._admin.runCount)
            .toBe(2)
          const [item] = (await readTriageInbox(page)).items
          expect(item!._admin.submitter).toBe('Alice Mercier')
          expect(item!._admin.linkedRecord?.table).toBe('leads')
        })

        await test.step('ADMIN-FORM-SUBMISSIONS-LIST-023: the preview is masked until the admin reveals, and then reads the answers', async () => {
          const masked = await readTriageInbox(page)
          expect(masked.items[0]!._admin.answersPreview).toBe(MASKED_PREVIEW)
          expect(masked.text).not.toContain('enterprise pricing')
          const revealed = await readTriageInbox(page, '?reveal=true')
          expect(revealed.items[0]!._admin.answersPreview).toBe(
            `Your name: Alice Mercier · Work email: alice.mercier@example.com · Message: ${previewValue('Could you send the enterprise pricing sheet?')}`
          )
        })
      }
    }
  )
})

// ============================================================================
// SERVER-SIDE SUBMISSION SEARCH — `GET /api/admin/forms/:name/submissions?q=`
//
// NOT the `?search` at `admin/forms-routes.ts` — that one belongs to the forms CATALOG
// endpoint (`GET /api/admin/forms`) and filters form names and titles. It does not
// touch submissions.
//
// The inbox is cursor-paginated and its grid renders exactly two columns
// (Status, Received), so a client-side filter over the page it holds can answer almost
// nothing. An operator asked "did Alice ever contact us?" needs the server to answer
// it.
//
// The grid draws a search box only with BOTH `search: { enabled: true, … }` AND
// `toolbar: { search: true }`, and a box without the server-side term would search page
// one alone.
//
// THE HAYSTACK IS A SECURITY DECISION, not a scoping preference. See
// ADMIN-FORM-SUBMISSIONS-LIST-013 — the body is never searched, because a `q` that
// matched body content would answer questions about content the D7 gate withholds.
// ============================================================================

const SEARCH_ADMIN_BOOTSTRAP = {
  email: 'forms-search-admin@example.com',
  password: 'AdminPass123!',
  name: 'Forms Search Admin',
} as const

test.describe('US-ADMIN-FORMS-SUBMISSIONS-LIST: the submissions inbox searches server-side', () => {
  test(
    'ADMIN-FORM-SUBMISSIONS-LIST-010: ?q= finds a submission beyond the first page by its SUBMITTER, whom no column renders',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, signOut }) => {
      // GIVEN: an inbox whose oldest submission came from a signed-in account,
      // buried under thirty later ones. Ordering is `submitted_at DESC`, so at
      // the grid's page size of 25 that submission sits at position 31 — absent
      // from every page the client ever holds.
      //
      // The seed size is the point. A needle on page one would be found by the
      // in-memory filter and this spec would prove nothing.
      await startServerWithSchema(buildContactFormSchema(), {
        adminBootstrap: SEARCH_ADMIN_BOOTSTRAP,
      })

      await signUp({
        email: 'alice.mercier@example.com',
        password: 'AlicePass123!',
        name: 'Alice Mercier',
      })
      await page.request.post('/api/forms/contact-us/submissions', {
        data: {
          name: 'Alice Mercier',
          email: 'alice.mercier@example.com',
          message: 'Could you send the enterprise pricing sheet?',
        },
      })
      await signOut()

      for (let index = 0; index < 30; index += 1) {
        await page.request.post('/api/forms/contact-us/submissions', {
          data: {
            name: `Visitor ${index}`,
            email: `visitor-${index}@example.com`,
            message: 'Generic enquiry from the contact form.',
          },
        })
      }

      await signIn({
        email: SEARCH_ADMIN_BOOTSTRAP.email,
        password: SEARCH_ADMIN_BOOTSTRAP.password,
      })

      // Control: the submission really is out of reach on page one. Without it
      // the spec could pass for the wrong reason.
      const firstPage = decodeOrThrow(formsSubmissionsListResponseSchema)(
        await (await page.request.get('/api/admin/forms/contact-us/submissions?limit=25')).json()
      )
      expect(firstPage.items).toHaveLength(25)
      expect(firstPage.nextCursor).not.toBeNull()
      const aliceOnPageOne = firstPage.items.map((s) => s.id)

      // WHEN: the operator searches by the submitter's e-mail address.
      const response = await page.request.get(
        '/api/admin/forms/contact-us/submissions?q=alice.mercier&limit=25'
      )

      // THEN: exactly the one submission Alice sent comes back, and it is NOT
      // one of the 25 the client was holding — the search ran over the whole
      // inbox, over a field (the submitter account behind `submitter_user_id`)
      // that appears in no cell of the grid.
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(formsSubmissionsListResponseSchema)(await response.json())
      expect(parsed.items).toHaveLength(1)
      expect(aliceOnPageOne).not.toContain(parsed.items[0]!.id)
      expect(parsed.appliedQuery).toBe('alice.mercier')
    }
  )

  test(
    'ADMIN-FORM-SUBMISSIONS-LIST-011: ?q= also matches the submission id an operator pastes from a ticket or an audit entry',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: three anonymous submissions. Anonymous is the common case for a
      // public marketing form, and it is the case where the submitter haystack
      // is empty — so the `id` route has to work on its own.
      await startServerWithSchema(buildContactFormSchema(), {
        adminBootstrap: SEARCH_ADMIN_BOOTSTRAP,
      })
      for (const name of ['Bruno Lang', 'Carla Diaz', 'Dan Osei']) {
        await page.request.post('/api/forms/contact-us/submissions', {
          data: { name, email: `${name.split(' ')[0]!.toLowerCase()}@example.com`, message: 'Hi.' },
        })
      }
      await signIn({
        email: SEARCH_ADMIN_BOOTSTRAP.email,
        password: SEARCH_ADMIN_BOOTSTRAP.password,
      })

      const all = decodeOrThrow(formsSubmissionsListResponseSchema)(
        await (await page.request.get('/api/admin/forms/contact-us/submissions')).json()
      )
      expect(all.items).toHaveLength(3)
      const target = all.items[1]!

      // WHEN: the operator pastes the id fragment from a support ticket — the
      // same value the audit log records as `resource.id`.
      const fragment = target.id.slice(0, 8)
      const response = await page.request.get(
        `/api/admin/forms/contact-us/submissions?q=${encodeURIComponent(fragment)}`
      )

      // THEN: that submission, and only that submission, comes back.
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(formsSubmissionsListResponseSchema)(await response.json())
      expect(parsed.items.map((s) => s.id)).toEqual([target.id])
      expect(parsed.appliedQuery).toBe(fragment)
    }
  )

  test(
    'ADMIN-FORM-SUBMISSIONS-LIST-012: appliedQuery is present on EVERY response and null when no term applied',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an admin and an inbox holding exactly two anonymous submissions,
      // so "the unfiltered page" has a countable size the assertions can pin.
      await startServerWithSchema(buildContactFormSchema(), {
        adminBootstrap: SEARCH_ADMIN_BOOTSTRAP,
      })
      for (const name of ['Bruno Lang', 'Carla Diaz']) {
        await page.request.post('/api/forms/contact-us/submissions', {
          data: { name, email: `${name.split(' ')[0]!.toLowerCase()}@example.com`, message: 'Hi.' },
        })
      }
      await signIn({
        email: SEARCH_ADMIN_BOOTSTRAP.email,
        password: SEARCH_ADMIN_BOOTSTRAP.password,
      })

      const raw = async (suffix: string): Promise<Record<string, unknown>> =>
        (await (
          await page.request.get(`/api/admin/forms/contact-us/submissions${suffix}`)
        ).json()) as Record<string, unknown>

      // WHEN: the list is read four ways — no `q` at all, an empty `q`, a
      // whitespace-only `q`, and a padded real term.

      // THEN: the KEY is present with a null value when no term was supplied.
      // Presence — not truthiness — is what tells the grid this endpoint filters
      // server-side. Omitting it on a no-term request collapses the three states
      // into two and silently re-arms the in-memory filter the moment an
      // operator CLEARS the box.
      const none = await raw('')
      expect('appliedQuery' in none).toBe(true)
      expect(none['appliedQuery']).toBeNull()

      // AND: empty and whitespace-only both mean "no search" — the full inbox —
      // never "match nothing". An operator who deletes their term expects their
      // submissions back, not a blank table.
      for (const suffix of ['?q=', '?q=%20%20']) {
        const body = await raw(suffix)
        expect(body['appliedQuery']).toBeNull()
        expect(body['items'] as ReadonlyArray<unknown>).toHaveLength(2)
      }

      // AND: a real term is echoed TRIMMED — what the server applied, not what
      // was typed.
      const padded = await raw('?q=%20bruno%20')
      expect(padded['appliedQuery']).toBe('bruno')
    }
  )

  test(
    'ADMIN-FORM-SUBMISSIONS-LIST-013: the submitted body is never searched: a term only a body holds matches no row',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, adminSetRole }) => {
      // GIVEN: one submission carrying a distinctive string that exists ONLY in
      // its body — not in any submitter account, not in any id.
      await startServerWithSchema(buildContactFormSchema(), {
        adminBootstrap: SEARCH_ADMIN_BOOTSTRAP,
      })
      await page.request.post('/api/forms/contact-us/submissions', {
        data: {
          name: 'Erik Nyman',
          email: 'erik@example.com',
          message: 'My account recovery phrase is peregrine-falcon-9931.',
        },
      })

      // An OPERATOR is the caller that matters here: the operator tier can LIST
      // submissions but the D7 reveal gate is admin-only, so this is a caller
      // who may see that a submission exists and may not read what it says.
      const op = await signUp({
        email: 'operator@example.com',
        password: 'OperatorPass123!',
        name: 'Site Operator',
      })
      await signIn({
        email: SEARCH_ADMIN_BOOTSTRAP.email,
        password: SEARCH_ADMIN_BOOTSTRAP.password,
      })
      await adminSetRole(op.user.id, 'operator')
      await signIn({ email: 'operator@example.com', password: 'OperatorPass123!' })

      // Control: the operator CAN list the submission — so a zero-row answer
      // below means the term was excluded from the haystack, not that the
      // caller was blocked or the fixture empty.
      const unfiltered = decodeOrThrow(formsSubmissionsListResponseSchema)(
        await (await page.request.get('/api/admin/forms/contact-us/submissions')).json()
      )
      expect(unfiltered.items).toHaveLength(1)
      expect(unfiltered.items[0]!.body).toBeUndefined()

      // WHEN: the caller probes for a string that lives only inside the body.
      const response = await page.request.get(
        '/api/admin/forms/contact-us/submissions?q=peregrine-falcon'
      )

      // THEN: zero rows. A hit would be an answer to a question the D7 gate
      // exists to refuse: it would confirm that a submission contains that
      // exact string, one substring at a time, without ever calling the
      // endpoint that gates reveal. Widening the haystack to `body` is an
      // ADR-012 D7 change, not an implementation convenience.
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(formsSubmissionsListResponseSchema)(await response.json())
      expect(parsed.items).toEqual([])
      expect(parsed.appliedQuery).toBe('peregrine-falcon')
    }
  )

  test(
    'ADMIN-FORM-SUBMISSIONS-LIST-014: ?q= composes with ?status rather than replacing it, and a member still gets the anti-enumeration 404 with a term present',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, signOut }) => {
      // GIVEN: one submission from a signed-in account, so the term below has
      // exactly one row it can select and the intersection has something to
      // exclude.
      await startServerWithSchema(buildContactFormSchema(), {
        adminBootstrap: SEARCH_ADMIN_BOOTSTRAP,
      })
      await signUp({
        email: 'frida.holm@example.com',
        password: 'FridaPass123!',
        name: 'Frida Holm',
      })
      await page.request.post('/api/forms/contact-us/submissions', {
        data: { name: 'Frida Holm', email: 'frida.holm@example.com', message: 'Question.' },
      })
      await signOut()
      await signIn({
        email: SEARCH_ADMIN_BOOTSTRAP.email,
        password: SEARCH_ADMIN_BOOTSTRAP.password,
      })

      // Control: the term alone selects the row, so the empty result below can
      // only come from intersecting with a status that does not hold.
      const byTerm = decodeOrThrow(formsSubmissionsListResponseSchema)(
        await (
          await page.request.get('/api/admin/forms/contact-us/submissions?q=frida.holm')
        ).json()
      )
      expect(byTerm.items).toHaveLength(1)

      // WHEN + THEN: combined with a status the row does not carry, the answer
      // is empty — AND, not OR, and not "the last filter wins".
      const conflicting = decodeOrThrow(formsSubmissionsListResponseSchema)(
        await (
          await page.request.get('/api/admin/forms/contact-us/submissions?status=spam&q=frida.holm')
        ).json()
      )
      expect(conflicting.items).toEqual([])
      expect(conflicting.appliedQuery).toBe('frida.holm')

      // THEN (second half): a plain member calling WITH a term still gets 404. A new query
      // parameter must not open a new path into the endpoint (S1).
      await signIn({ email: 'frida.holm@example.com', password: 'FridaPass123!' })
      const member = await page.request.get('/api/admin/forms/contact-us/submissions?q=frida.holm')
      expect(member.status()).toBe(404)
    }
  )
})

// ANSWERS IN THE LIST, AND A TOTAL — `?reveal=true` on the list
//
// DEC-612: the list honours the detail endpoint's reveal gate, unchanged:
// `?reveal=true` ∧ `ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED=true` ∧ an admin role. What
// differs is the cost model of the audit trail (ONE critical event per revealed read,
// not one per row) and the failure shape: the list does not refuse a caller who fails
// the gate, it answers as if no reveal was asked.
//
// `total` is the other half: the inbox's pager reads the total from the server rather
// than inferring it from the rows it holds.

const REVEAL_ADMIN_BOOTSTRAP = {
  email: 'forms-reveal-admin@example.com',
  password: 'AdminPass123!',
  name: 'Forms Reveal Admin',
} as const

/** The rows a critical list reveal wrote to the audit log for this form. */
type RevealAuditItem = {
  readonly action: string
  readonly severity: string
  readonly resource: { readonly type: string; readonly id: string }
  readonly actor: { readonly role: string }
}

test.describe('US-ADMIN-FORMS-SUBMISSIONS-LIST: the inbox carries answers under the reveal gate, and a total', () => {
  test(
    'ADMIN-FORM-SUBMISSIONS-LIST-016: an admin who reveals reads each submission answers in the list, where body capture is allowed',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an instance that allows body capture, and two submissions whose
      // answers are distinct enough to be told apart on the wire.
      await startServerWithSchema(buildContactFormSchema(), {
        adminBootstrap: REVEAL_ADMIN_BOOTSTRAP,
        env: { ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED: 'true' },
      })
      await page.request.post('/api/forms/contact-us/submissions', {
        data: {
          name: 'Inès Garnier',
          email: 'ines.garnier@example.com',
          message: 'Do you offer a non-profit discount?',
        },
      })
      await page.request.post('/api/forms/contact-us/submissions', {
        data: {
          name: 'Tomás Rivera',
          email: 'tomas.rivera@example.com',
          message: 'Our invoice shows the wrong VAT number.',
        },
      })
      await signIn({
        email: REVEAL_ADMIN_BOOTSTRAP.email,
        password: REVEAL_ADMIN_BOOTSTRAP.password,
      })

      // WHEN: the admin lists the inbox asking for the answers.
      const response = await page.request.get('/api/admin/forms/contact-us/submissions?reveal=true')

      // THEN: every item carries its own submitted body — the answers of THAT
      // submission, not a shared or empty object — and the page says so.
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(formsSubmissionsListResponseSchema)(await response.json())
      expect(parsed.bodiesRevealed).toBe(true)
      expect(parsed.items).toHaveLength(2)
      const byEmail = new Map(parsed.items.map((item) => [item.body?.['email'], item.body]))
      expect(byEmail.get('ines.garnier@example.com')?.['message']).toBe(
        'Do you offer a non-profit discount?'
      )
      expect(byEmail.get('tomas.rivera@example.com')?.['name']).toBe('Tomás Rivera')
    }
  )

  test(
    'ADMIN-FORM-SUBMISSIONS-LIST-017: a revealed list read writes ONE critical audit event naming the form, however many rows it returns',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: five submissions on an instance that allows body capture. Five
      // rows is the point — one event per ROW would read five here.
      await startServerWithSchema(buildContactFormSchema(), {
        adminBootstrap: REVEAL_ADMIN_BOOTSTRAP,
        env: { ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED: 'true' },
      })
      for (const name of ['Ana Costa', 'Ben Okafor', 'Chloé Martin', 'Dev Patel', 'Eva Novak']) {
        await page.request.post('/api/forms/contact-us/submissions', {
          data: { name, email: `${name.split(' ')[0]!.toLowerCase()}@example.com`, message: 'Hi.' },
        })
      }
      await signIn({
        email: REVEAL_ADMIN_BOOTSTRAP.email,
        password: REVEAL_ADMIN_BOOTSTRAP.password,
      })
      const revealEvents = async (): Promise<ReadonlyArray<RevealAuditItem>> =>
        (
          (await (
            await page.request.get(
              '/api/admin/audit-log?action=form.submission.bodies.revealed&limit=50'
            )
          ).json()) as { readonly items: ReadonlyArray<RevealAuditItem> }
        ).items

      // Control: an UNREVEALED read writes no reveal event at all, so the count
      // below can only come from the revealed read.
      await page.request.get('/api/admin/forms/contact-us/submissions')
      expect(await revealEvents()).toHaveLength(0)

      // WHEN: the admin reads the five rows with their answers.
      const revealed = decodeOrThrow(formsSubmissionsListResponseSchema)(
        await (await page.request.get('/api/admin/forms/contact-us/submissions?reveal=true')).json()
      )
      expect(revealed.items).toHaveLength(5)

      // THEN: exactly one event, critical, on the form-submission resource type,
      // naming the FORM it revealed — and the admin who did it.
      const events = await revealEvents()
      expect(events).toHaveLength(1)
      expect(events[0]!.severity).toBe('critical')
      expect(events[0]!.resource.type).toBe('form.submission')
      expect(events[0]!.resource.id).toBe('contact-us')
      expect(events[0]!.actor.role).toBe('admin')
    }
  )

  test(
    'ADMIN-FORM-SUBMISSIONS-LIST-018: a caller who fails the reveal gate gets the list without answers, never a 403 and never a reveal event',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, adminSetRole }) => {
      // GIVEN: body capture allowed, one submission, and a read-only console
      // viewer — a tier that reaches the inbox but may never read an answer.
      await startServerWithSchema(buildContactFormSchema(), {
        adminBootstrap: REVEAL_ADMIN_BOOTSTRAP,
        env: { ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED: 'true' },
      })
      const viewer = await signUp({
        email: 'console-viewer@example.com',
        password: 'ViewerPass123!',
        name: 'Console Viewer',
      })
      await signIn({
        email: REVEAL_ADMIN_BOOTSTRAP.email,
        password: REVEAL_ADMIN_BOOTSTRAP.password,
      })
      await adminSetRole(viewer.user.id, 'admin-viewer')
      await page.request.post('/api/forms/contact-us/submissions', {
        data: {
          name: 'Lena Fischer',
          email: 'lena.fischer@example.com',
          message: 'My passport number is X1234567.',
        },
      })

      // WHEN: the viewer asks the list for the answers.
      await signIn({ email: 'console-viewer@example.com', password: 'ViewerPass123!' })
      const response = await page.request.get('/api/admin/forms/contact-us/submissions?reveal=true')

      // THEN: the inbox answers — the viewer may read it — but no item carries a
      // body, the page says the answers were not revealed, and nothing in the
      // payload carries the withheld text.
      expect(response.status()).toBe(200)
      const text = await response.text()
      expect(text).not.toContain('X1234567')
      const parsed = decodeOrThrow(formsSubmissionsListResponseSchema)(JSON.parse(text))
      expect(parsed.items).toHaveLength(1)
      expect(parsed.items[0]!.body).toBeUndefined()
      expect(parsed.bodiesRevealed).toBe(false)

      // AND: no critical reveal event was written for a reveal that did not
      // happen — read back by the admin, who may read the audit log.
      await signIn({
        email: REVEAL_ADMIN_BOOTSTRAP.email,
        password: REVEAL_ADMIN_BOOTSTRAP.password,
      })
      const audit = (await (
        await page.request.get('/api/admin/audit-log?action=form.submission.bodies.revealed')
      ).json()) as { readonly items: ReadonlyArray<RevealAuditItem> }
      expect(audit.items).toHaveLength(0)

      // AND: the admin HERSELF, on the same instance with capture allowed, does
      // get the answer — so the absence above is the gate, not a broken reveal.
      const control = decodeOrThrow(formsSubmissionsListResponseSchema)(
        await (await page.request.get('/api/admin/forms/contact-us/submissions?reveal=true')).json()
      )
      expect(control.items[0]!.body?.['message']).toBe('My passport number is X1234567.')
    }
  )

  test(
    'ADMIN-FORM-SUBMISSIONS-LIST-019: an admin on an instance that disallows body capture gets the list without answers, and reveal=false reveals nothing',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: body capture explicitly OFF, one submission, the admin signed in.
      await startServerWithSchema(buildContactFormSchema(), {
        adminBootstrap: REVEAL_ADMIN_BOOTSTRAP,
        env: { ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED: 'false' },
      })
      await page.request.post('/api/forms/contact-us/submissions', {
        data: {
          name: 'Marco Bianchi',
          email: 'marco.bianchi@example.com',
          message: 'Please call me back on +44 7700 900567.',
        },
      })
      await signIn({
        email: REVEAL_ADMIN_BOOTSTRAP.email,
        password: REVEAL_ADMIN_BOOTSTRAP.password,
      })

      // WHEN: the admin asks for the answers.
      const asked = await page.request.get('/api/admin/forms/contact-us/submissions?reveal=true')

      // THEN: the inbox still answers — the admin can read it — without a body.
      // The detail endpoint refuses this case by name; the LIST does not, so an
      // inbox that asks for answers keeps rendering where the instance forbids
      // them, and reads `bodiesRevealed` to say why the column is empty.
      expect(asked.status()).toBe(200)
      const parsed = decodeOrThrow(formsSubmissionsListResponseSchema)(await asked.json())
      expect(parsed.bodiesRevealed).toBe(false)
      expect(parsed.items[0]!.body).toBeUndefined()

      // AND: the literal `reveal=false` is read as false, not as the non-empty
      // string it is — so a client that writes its toggle's state verbatim never
      // reveals by turning the toggle OFF.
      const off = decodeOrThrow(formsSubmissionsListResponseSchema)(
        await (
          await page.request.get('/api/admin/forms/contact-us/submissions?reveal=false')
        ).json()
      )
      expect(off.bodiesRevealed).toBe(false)
      expect(off.items[0]!.body).toBeUndefined()
    }
  )

  test(
    'ADMIN-FORM-SUBMISSIONS-LIST-020: total counts every submission the filters match, the same on every page, and narrows with status and q',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: thirty submissions, three of which are then marked spam — so the
      // inbox holds more rows than one page and a status filter has a known
      // smaller answer.
      await startServerWithSchema(buildContactFormSchema(), {
        adminBootstrap: REVEAL_ADMIN_BOOTSTRAP,
      })
      for (let index = 0; index < 30; index += 1) {
        await page.request.post('/api/forms/contact-us/submissions', {
          data: {
            name: `Visitor ${index}`,
            email: `visitor-${index}@example.com`,
            message: 'Generic enquiry from the contact form.',
          },
        })
      }
      // Thirty posts from one address trip the form's default per-address rate
      // limit, which stores the overflow as spam. Reset every row to `received`
      // first, so the three marked below are the only spam rows.
      await executeQuery([
        `UPDATE system.form_submissions SET status = 'received' WHERE form_name = 'contact-us'`,
        `UPDATE system.form_submissions SET status = 'spam' WHERE id IN (SELECT id FROM system.form_submissions WHERE form_name = 'contact-us' ORDER BY submitted_at ASC LIMIT 3)`,
      ])
      await signIn({
        email: REVEAL_ADMIN_BOOTSTRAP.email,
        password: REVEAL_ADMIN_BOOTSTRAP.password,
      })
      const get = async (suffix: string) =>
        decodeOrThrow(formsSubmissionsListResponseSchema)(
          await (await page.request.get(`/api/admin/forms/contact-us/submissions${suffix}`)).json()
        )

      // WHEN: the admin reads the first page of 25, then the next one.
      const first = await get('?limit=25')
      const second = await get(`?limit=25&cursor=${encodeURIComponent(first.nextCursor!)}`)

      // THEN: both pages report the whole inbox — 30 — while holding 25 and 5.
      expect(first.items).toHaveLength(25)
      expect(first.total).toBe(30)
      expect(second.items).toHaveLength(5)
      expect(second.total).toBe(30)

      // AND: the total follows the filters, not the inbox: three spam rows, and
      // one row for a term matching a single submission id.
      expect((await get('?status=spam')).total).toBe(3)
      const fragment = first.items[0]!.id.slice(0, 8)
      expect((await get(`?q=${encodeURIComponent(fragment)}`)).total).toBe(1)
    }
  )

  test(
    'ADMIN-FORM-SUBMISSIONS-LIST-021: with answers revealed, q still never matches an answer',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an admin who may reveal, and an anonymous submission whose
      // message holds a distinctive word that appears nowhere else — not in a
      // submitter account, not in an id.
      await startServerWithSchema(buildContactFormSchema(), {
        adminBootstrap: REVEAL_ADMIN_BOOTSTRAP,
        env: { ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED: 'true' },
      })
      await page.request.post('/api/forms/contact-us/submissions', {
        data: {
          name: 'Noor Haddad',
          email: 'noor.haddad@example.com',
          message: 'Reference quetzal-7781 on my order, please.',
        },
      })
      await signIn({
        email: REVEAL_ADMIN_BOOTSTRAP.email,
        password: REVEAL_ADMIN_BOOTSTRAP.password,
      })

      // Control: the word really is in a revealed answer the admin can read, so
      // the empty search below is the haystack rule and not a missing row.
      const revealed = decodeOrThrow(formsSubmissionsListResponseSchema)(
        await (await page.request.get('/api/admin/forms/contact-us/submissions?reveal=true')).json()
      )
      expect(revealed.items[0]!.body?.['message']).toContain('quetzal-7781')

      // WHEN: the same admin searches for that word with the answers revealed.
      const searched = decodeOrThrow(formsSubmissionsListResponseSchema)(
        await (
          await page.request.get(
            '/api/admin/forms/contact-us/submissions?reveal=true&q=quetzal-7781'
          )
        ).json()
      )

      // THEN: nothing matches — revealing the answers shows them, it does not
      // widen what the list searches.
      expect(searched.items).toEqual([])
      expect(searched.total).toBe(0)
      expect(searched.appliedQuery).toBe('quetzal-7781')
    }
  )
})

// ============================================================================
// TRIAGE COLUMNS — who sent a submission, what it created, what it started
//
// The list carries, under `_admin`, the sender as a person reads them, the record the
// submission wrote, how many automation runs it started, and a short answers preview
// held to the body's own reveal gate. The 404 for a non-admin caller is pinned by -004
// (anonymous) and -014 (member).
// ============================================================================

test.describe('US-ADMIN-FORMS-SUBMISSIONS-LIST: the inbox names the sender, the record and the runs of each submission', () => {
  test(
    'ADMIN-FORM-SUBMISSIONS-LIST-022: each submission names who sent it, the record it created and how many automation runs it started, and an anonymous one names no sender',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, signOut, executeQuery }) => {
      // GIVEN: the contact form with an automation on the form and one on the
      // lead each submission writes; one submission from a signed-in account
      // and one from an anonymous visitor
      await startServerWithSchema(buildTriagedContactFormSchema(), {
        adminBootstrap: REVEAL_ADMIN_BOOTSTRAP,
      })
      await signUp({
        email: 'alice.mercier@example.com',
        password: 'AlicePass123!',
        name: 'Alice Mercier',
      })
      await page.request.post('/api/forms/contact-us/submissions', {
        data: {
          name: 'Alice Mercier',
          email: 'alice.mercier@example.com',
          message: 'Could you send the enterprise pricing sheet?',
        },
      })
      await signOut()
      await page.request.post('/api/forms/contact-us/submissions', {
        data: {
          name: 'Noor Haddad',
          email: 'noor.haddad@example.com',
          message: 'Do you ship to Lebanon?',
        },
      })
      await signIn({
        email: REVEAL_ADMIN_BOOTSTRAP.email,
        password: REVEAL_ADMIN_BOOTSTRAP.password,
      })
      const aliceId = await submissionIdByEmail(executeQuery, 'alice.mercier@example.com')
      const noorId = await submissionIdByEmail(executeQuery, 'noor.haddad@example.com')

      // Control: the two submissions really did start four runs between them,
      // two per automation, so a missing count below is the list's and not the
      // automations'
      await expect
        .poll(async () => {
          const runs = (await (await page.request.get('/api/admin/automations/runs')).json()) as {
            readonly total: number
          }
          return runs.total
        })
        .toBe(4)

      // WHEN: the admin lists the inbox, once both submissions' runs have started
      await expect
        .poll(async () =>
          (await readTriageInbox(page)).items.map((item) => item._admin.runCount ?? -1)
        )
        .toEqual([2, 2])
      const { text, items } = await readTriageInbox(page)
      const alice = items.find((item) => item.id === aliceId)!
      const noor = items.find((item) => item.id === noorId)!

      // THEN: Alice's row names her as her account reads, and the anonymous
      // row names nobody
      expect(alice._admin.submitter).toBe('Alice Mercier')
      expect('submitter' in noor._admin).toBe(false)

      // AND: each row names the lead its submission created, a real record of
      // `leads` and not the other row's
      const leads = (await (await page.request.get('/api/tables/leads/records')).json()) as {
        readonly records: ReadonlyArray<{
          readonly id: string | number
          readonly fields: Readonly<Record<string, unknown>>
        }>
      }
      const leadIdOf = (email: string) =>
        String(leads.records.find((record) => record.fields['email'] === email)!.id)
      expect(alice._admin.linkedRecord).toEqual({
        table: 'leads',
        id: leadIdOf('alice.mercier@example.com'),
      })
      expect(noor._admin.linkedRecord).toEqual({
        table: 'leads',
        id: leadIdOf('noor.haddad@example.com'),
      })

      // AND: no row carries an address or a hash of one
      expect(text).not.toMatch(/\b\d{1,3}(\.\d{1,3}){3}\b/)
      expect(text).not.toContain('ipHash')
    }
  )

  test(
    'ADMIN-FORM-SUBMISSIONS-LIST-023: each submission carries a preview of its first three answers, masked to the form labels until an admin reveals, and the revealing read is still audited once',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an instance that allows body capture, and two submissions, one
      // whose message is longer than a preview holds
      await startServerWithSchema(buildContactFormSchema(), {
        adminBootstrap: REVEAL_ADMIN_BOOTSTRAP,
        env: { ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED: 'true' },
      })
      const longMessage = 'Our invoice for March shows the wrong VAT number and the wrong address.'
      for (const data of [
        {
          name: 'Inès Garnier',
          email: 'ines.garnier@example.com',
          message: 'Is there a discount?',
        },
        { name: 'Tomás Rivera', email: 'tomas.rivera@example.com', message: longMessage },
      ]) {
        await page.request.post('/api/forms/contact-us/submissions', { data })
      }
      await signIn({
        email: REVEAL_ADMIN_BOOTSTRAP.email,
        password: REVEAL_ADMIN_BOOTSTRAP.password,
      })

      // WHEN: the admin lists the inbox without revealing
      const masked = await readTriageInbox(page)

      // THEN: every preview reads the form's three labels and none of the
      // answers, and no answer is anywhere in the response
      expect(masked.items.map((item) => item._admin.answersPreview)).toEqual([
        MASKED_PREVIEW,
        MASKED_PREVIEW,
      ])
      for (const answer of ['Inès Garnier', 'tomas.rivera', 'VAT number']) {
        expect(masked.text).not.toContain(answer)
      }

      // WHEN: the admin reveals the answers
      const revealed = await readTriageInbox(page, '?reveal=true')

      // THEN: each preview reads that submission's own answers in the form's
      // order, the long one cut at 40 characters
      expect(revealed.items.map((item) => item._admin.answersPreview).sort()).toEqual(
        [
          'Your name: Inès Garnier · Work email: ines.garnier@example.com · Message: Is there a discount?',
          `Your name: Tomás Rivera · Work email: tomas.rivera@example.com · Message: ${previewValue(longMessage)}`,
        ].sort()
      )

      // AND: the revealing read still wrote exactly one critical event
      const audit = (await (
        await page.request.get('/api/admin/audit-log?action=form.submission.bodies.revealed')
      ).json()) as { readonly items: ReadonlyArray<RevealAuditItem> }
      expect(audit.items).toHaveLength(1)
    }
  )
})
