/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for `GET /api/admin/forms/:formName/submissions/:submissionId`.
 *
 * Source story: docs/user-stories/as-business-admin/forms/forms-submissions-list.md
 * Schemas:
 *   - Detail response — src/domain/models/api/admin/forms/submission-detail.ts
 *   - List item shape  — src/domain/models/api/admin/forms/submissions-list.ts
 *   - Audit emits      — src/domain/models/api/admin/audit-log/action-catalog.ts
 *     (`form.submission.detail.queried`, `form.submission.body.revealed`)
 *
 * Detail endpoint of the forms-submissions
 * trio. Locks ADR-012 D6 (`?audit=N`) and ADR-012 D7
 * (`ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED`). Mirrors the AI body-reveal
 * precedent at `specs/admin/audit-log/ai-body-redaction-and-reveal.spec.ts`.
 *
 * Behavior matrix (D7):
 *
 * | env var       | role     | ?reveal=true | result                                          |
 * |---------------|----------|--------------|-------------------------------------------------|
 * | unset/false   | any      | absent       | body field absent                               |
 * | unset/false   | admin    | true         | 403 `body-capture-disabled`                     |
 * | true          | any      | absent       | body field absent                               |
 * | true          | admin    | true         | 200 with body; emits form.submission.body.revealed (severity critical) |
 * | true          | operator | true         | 403 `body-capture-disabled` (admin-only reveal) |
 *
 * D6: ?audit=N (1-50). Default omitted = field absent. Over-50 returns 400.
 */

import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { adminEnvelopeSchema } from '@/domain/models/api/admin/envelope/admin-envelope'
import {
  bodyCaptureDisabledErrorSchema,
  formSubmissionDetailResponseSchema,
} from '@/domain/models/api/admin/forms/submission-detail'
import { test, expect } from '@/specs/fixtures'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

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

/**
 * Submit a single form via the public endpoint and read the resulting
 * submission id back from the database. Used by every detail spec to obtain
 * a real submission id without depending on a public id-discovery endpoint
 * (the admin list endpoint IS the discovery path, but using it here would couple every
 * detail spec to the list spec).
 */
const submitAndDiscoverId = async (
  page: Page,
  executeQuery: ExecuteQueryFn,
  data: { readonly name: string; readonly email: string; readonly message: string }
): Promise<string> => {
  const response = await page.request.post('/api/forms/contact-us/submissions', {
    data,
  })
  expect(response.status()).toBe(201)
  const result = await executeQuery(
    `SELECT id FROM system.form_submissions
     WHERE form_name = 'contact-us' AND data->>'email' = $1
     ORDER BY submitted_at DESC LIMIT 1`,
    [data.email]
  )
  const rows = result.rows as ReadonlyArray<{ readonly id: string }>
  expect(rows).toHaveLength(1)
  return rows[0]!.id
}

const DETAIL_NOOP_ACTION = {
  name: 'noop',
  type: 'code',
  operator: 'runTypescript',
  props: { code: 'async function execute() { return { ok: true } }' },
} as const

/**
 * The contact form with two automations each submission starts: one on the
 * form itself, one on the lead the submission writes. So one submission is
 * linked to one record and to two runs, and a second submission to two others.
 */
const buildTriagedContactFormSchema = () => ({
  ...buildContactFormSchema(),
  name: 'forms-detail-triage-test',
  automations: [
    {
      name: 'acknowledge-enquiry',
      trigger: { type: 'form' as const, form: 'contact-us' },
      actions: [DETAIL_NOOP_ACTION],
    },
    {
      name: 'route-new-lead',
      trigger: { type: 'record' as const, table: 'leads', events: ['create' as const] },
      actions: [DETAIL_NOOP_ACTION],
    },
  ],
})

/** The `_admin` block of one detail, read raw so a key the schema strips still shows. */
type DetailAdminBlock = {
  readonly submitter?: string
  readonly linkedRecord?: { readonly table: string; readonly id: string } | null
  readonly runs?: ReadonlyArray<{
    readonly id: string
    readonly automation: string
    readonly status: string
  }>
}

const readDetailAdmin = async (page: Page, id: string): Promise<DetailAdminBlock> => {
  const response = await page.request.get(
    `/api/admin/forms/contact-us/submissions/${encodeURIComponent(id)}`
  )
  expect(response.status()).toBe(200)
  const body = (await response.json()) as { readonly _admin: DetailAdminBlock }
  decodeOrThrow(formSubmissionDetailResponseSchema)(body)
  return body._admin
}

/**
 * `-013`: a submission's detail names its sender, the lead it wrote and the
 * two runs it started, each a run the runs read answers for, and none of them
 * another submission's.
 */
async function expectTriagedDetail(
  page: Page,
  ids: { readonly mine: string; readonly other: string },
  sender: string | undefined
): Promise<void> {
  await expect.poll(async () => (await readDetailAdmin(page, ids.mine)).runs?.length).toBe(2)
  const mine = await readDetailAdmin(page, ids.mine)
  if (sender === undefined) {
    expect('submitter' in mine).toBe(false)
  } else {
    expect(mine.submitter).toBe(sender)
  }
  expect(mine.linkedRecord?.table).toBe('leads')
  expect(mine.runs!.map((run) => run.automation).sort()).toEqual([
    'acknowledge-enquiry',
    'route-new-lead',
  ])
  for (const run of mine.runs!) {
    expect((await page.request.get(`/api/admin/automations/runs/${run.id}`)).status()).toBe(200)
  }
  await expect.poll(async () => (await readDetailAdmin(page, ids.other)).runs?.length).toBe(2)
  const other = await readDetailAdmin(page, ids.other)
  const theirs = new Set(other.runs!.map((run) => run.id))
  expect(mine.runs!.filter((run) => theirs.has(run.id))).toEqual([])
  expect(other.linkedRecord?.id).not.toBe(mine.linkedRecord?.id)
}

test.describe('US-ADMIN-FORMS-SUBMISSION-DETAIL: detail endpoint with D6 audit opt-in and D7 body reveal', () => {
  test(
    'ADMIN-FORM-SUBMISSIONS-DETAIL-001: admin role receives 200 with canonical detail shape',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: Admin bootstrapped, one submission inserted, its id captured.
      await startServerWithSchema(buildContactFormSchema(), {
        adminBootstrap: {
          email: 'admin@example.com',
          password: 'AdminPass123!',
          name: 'Forms Admin',
        },
      })
      const id = await submitAndDiscoverId(page, executeQuery, {
        name: 'Detail User',
        email: 'detail@example.com',
        message: 'Detail-test submission.',
      })
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin reads the detail endpoint
      const response = await page.request.get(
        `/api/admin/forms/contact-us/submissions/${encodeURIComponent(id)}`
      )

      // THEN: 200 with the canonical detail shape; no body (default), no
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(formSubmissionDetailResponseSchema)(await response.json())
      expect(parsed.id).toBe(id)
      expect(parsed.formName).toBe('contact-us')
      expect(parsed.body).toBeUndefined()
      decodeOrThrow(adminEnvelopeSchema)(parsed._admin)
    }
  )

  test(
    'ADMIN-FORM-SUBMISSIONS-DETAIL-002: operator role receives 200 with the same canonical shape',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, adminSetRole, executeQuery }) => {
      // GIVEN: Operator promoted; one submission to drill into.
      await startServerWithSchema(buildContactFormSchema(), {
        adminBootstrap: {
          email: 'admin@example.com',
          password: 'AdminPass123!',
          name: 'Forms Admin',
        },
      })
      const opAuth = await signUp({
        email: 'detail-op@example.com',
        password: 'OperatorPass123!',
        name: 'Detail Operator',
      })
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
      await adminSetRole(opAuth.user.id, 'operator')
      const id = await submitAndDiscoverId(page, executeQuery, {
        name: 'Op Detail User',
        email: 'opdetail@example.com',
        message: 'Operator-detail submission.',
      })

      // WHEN: Operator signs in and reads the detail endpoint
      await signIn({ email: 'detail-op@example.com', password: 'OperatorPass123!' })
      const response = await page.request.get(
        `/api/admin/forms/contact-us/submissions/${encodeURIComponent(id)}`
      )

      // THEN: 200 — same canonical shape as admin
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(formSubmissionDetailResponseSchema)(await response.json())
      expect(parsed.id).toBe(id)
      expect(parsed.body).toBeUndefined()
    }
  )

  test(
    'ADMIN-FORM-SUBMISSIONS-DETAIL-004: unauthenticated caller receives 404 (anti-enumeration)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signOut }) => {
      // GIVEN: Auth-enabled app with no signed-in caller. We cannot pre-load
      // a real submission id without an admin session, so we use a syntactically
      // valid UUID — the anti-enum 404 path must trigger before the handler
      // looks up the row, regardless of whether it exists.
      await startServerWithSchema(buildContactFormSchema())
      await signOut()

      // WHEN: Unauthenticated caller hits the detail endpoint
      const response = await page.request.get(
        '/api/admin/forms/contact-us/submissions/00000000-0000-0000-0000-000000000000'
      )

      // THEN: 404 — anti-enum forbids 401/403
      expect(response.status()).toBe(404)
    }
  )

  test(
    'ADMIN-FORM-SUBMISSIONS-DETAIL-005: default detail (no flags) returns _admin block with body absent',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: Admin bootstrapped with env=true (we are explicitly testing
      // that even when the env permits reveal, the DEFAULT response — no
      // ?reveal, no ?audit — still omits both optional fields).
      await startServerWithSchema(buildContactFormSchema(), {
        adminBootstrap: {
          email: 'admin@example.com',
          password: 'AdminPass123!',
          name: 'Forms Admin',
        },
        env: { ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED: 'true' },
      })
      const id = await submitAndDiscoverId(page, executeQuery, {
        name: 'Default Flags User',
        email: 'defaults@example.com',
        message: 'CONFIDENTIAL: must not appear without explicit reveal.',
      })
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin reads detail with NO query parameters
      const response = await page.request.get(
        `/api/admin/forms/contact-us/submissions/${encodeURIComponent(id)}`
      )

      // THEN: 200; body absent; envelope present
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(formSubmissionDetailResponseSchema)(await response.json())
      expect(parsed.body).toBeUndefined()

      // AND: Defence in depth — sensitive marker must not leak into the wire
      // payload even via a schema-stripped optional field.
      const raw = await response.text()
      expect(raw).not.toContain('CONFIDENTIAL')
    }
  )

  test(
    'ADMIN-FORM-SUBMISSIONS-DETAIL-006: ?reveal=true with env=false returns 403 body-capture-disabled (admin role)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: Admin bootstrapped, env explicitly set to 'false'. The admin
      // role is not enough on its own — the operator's policy gate is the env
      // var, and 403 (NOT 404) communicates that distinction to the dashboard.
      await startServerWithSchema(buildContactFormSchema(), {
        adminBootstrap: {
          email: 'admin@example.com',
          password: 'AdminPass123!',
          name: 'Forms Admin',
        },
        env: { ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED: 'false' },
      })
      const id = await submitAndDiscoverId(page, executeQuery, {
        name: 'Cannot Reveal User',
        email: 'norreveal@example.com',
        message: 'Body capture is disabled.',
      })
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin requests the detail with ?reveal=true while env is OFF
      const response = await page.request.get(
        `/api/admin/forms/contact-us/submissions/${encodeURIComponent(id)}?reveal=true`
      )

      // THEN: 403 with the documented body-capture-disabled payload. 403
      // (NOT 404) is intentional: the route exists for the admin's tier; the
      // env-var policy is the gate, not the role.
      // 403 OK: ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED=false — operator-level feature gate against admin caller (caller has list-level visibility of the submission), no resource enumeration risk
      expect(response.status()).toBe(403)
      const body = decodeOrThrow(bodyCaptureDisabledErrorSchema)(await response.json())
      expect(body.error).toBe('body-capture-disabled')
    }
  )

  test(
    'ADMIN-FORM-SUBMISSIONS-DETAIL-007: ?reveal=true with env=true and admin role returns 200 with body; emits form.submission.body.revealed (severity critical)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: Admin bootstrapped with env=true. This is the ONLY combination
      // that produces a populated body. We submit a form with a distinctive
      // marker so the AND step below can prove the marker reached the wire.
      await startServerWithSchema(buildContactFormSchema(), {
        adminBootstrap: {
          email: 'admin@example.com',
          password: 'AdminPass123!',
          name: 'Forms Admin',
        },
        env: { ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED: 'true' },
      })
      const distinctiveMessage = 'REVEAL_MARKER_a1b2c3 — admin can see this'
      const id = await submitAndDiscoverId(page, executeQuery, {
        name: 'Reveal User',
        email: 'reveal@example.com',
        message: distinctiveMessage,
      })
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin requests detail with ?reveal=true
      const response = await page.request.get(
        `/api/admin/forms/contact-us/submissions/${encodeURIComponent(id)}?reveal=true`
      )

      // THEN: 200 with body populated; the distinctive marker is present
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(formSubmissionDetailResponseSchema)(await response.json())
      expect(parsed.body).toBeDefined()
      expect(parsed.body!['email']).toBe('reveal@example.com')
      expect(parsed.body!['message']).toBe(distinctiveMessage)

      // AND: A `form.submission.body.revealed` audit entry is queryable. Per
      // ADR-012 D7, the reveal itself is auditable — severity `critical`,
      // resource scoped to the revealed submission id.
      const auditResp = await page.request.get(
        `/api/admin/audit-log?action=form.submission.body.revealed&limit=10`
      )
      expect(auditResp.status()).toBe(200)
      const auditBody = (await auditResp.json()) as {
        items: Array<{
          action: string
          actor: { role: string }
          resource: { type: string; id: string }
          severity: string
        }>
      }
      const matching = auditBody.items.find(
        (e) => e.action === 'form.submission.body.revealed' && e.resource.id === id
      )
      expect(matching).toBeDefined()
      expect(matching!.actor.role).toBe('admin')
      expect(matching!.resource.type).toBe('form.submission')
      expect(matching!.severity).toBe('critical')
    }
  )

  test(
    'ADMIN-FORM-SUBMISSIONS-DETAIL-008: ?reveal=true with env=true and operator role returns 403 (admin-only reveal)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, adminSetRole, executeQuery }) => {
      // GIVEN: Operator promoted; env=true. Even with the env-var on, reveal
      // remains admin-only — operator gets the same 403 body-capture-disabled
      // as the env-off case so admin UIs render a single banner without
      // leaking which gate failed.
      await startServerWithSchema(buildContactFormSchema(), {
        adminBootstrap: {
          email: 'admin@example.com',
          password: 'AdminPass123!',
          name: 'Forms Admin',
        },
        env: { ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED: 'true' },
      })
      const opAuth = await signUp({
        email: 'reveal-op@example.com',
        password: 'OperatorPass123!',
        name: 'Reveal Operator',
      })
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
      await adminSetRole(opAuth.user.id, 'operator')
      const id = await submitAndDiscoverId(page, executeQuery, {
        name: 'Op No Reveal User',
        email: 'opnoreveal@example.com',
        message: 'Operator must NOT see this on reveal.',
      })

      // WHEN: Operator signs in and tries to reveal
      await signIn({ email: 'reveal-op@example.com', password: 'OperatorPass123!' })
      const response = await page.request.get(
        `/api/admin/forms/contact-us/submissions/${encodeURIComponent(id)}?reveal=true`
      )

      // THEN: 403 body-capture-disabled — operator never gets to body
      // 403 OK: admin-only reveal — operator role intentionally receives the same body-capture-disabled 403 as the env-off case so admin UIs render a single banner without leaking which gate failed (operator has list-level visibility of the submission, no resource enumeration risk)
      expect(response.status()).toBe(403)
      const body = decodeOrThrow(bodyCaptureDisabledErrorSchema)(await response.json())
      expect(body.error).toBe('body-capture-disabled')
    }
  )

  test(
    'ADMIN-FORM-SUBMISSIONS-DETAIL-010: ?audit=51 returns 400 invalid query (max locked at 50)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: Admin bootstrapped, one submission. The ?audit cap is 50; over
      // that the contract is 400 (NOT silent clamping) — operators must know
      // they asked for too many entries so admin UIs can constrain inputs.
      await startServerWithSchema(buildContactFormSchema(), {
        adminBootstrap: {
          email: 'admin@example.com',
          password: 'AdminPass123!',
          name: 'Forms Admin',
        },
      })
      const id = await submitAndDiscoverId(page, executeQuery, {
        name: 'Over Cap User',
        email: 'overcap@example.com',
        message: 'Submission to inspect via excessive ?audit.',
      })
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin requests ?audit=51 (one over the cap)
      const response = await page.request.get(
        `/api/admin/forms/contact-us/submissions/${encodeURIComponent(id)}?audit=51`
      )

      // THEN: 400 — invalid query (silent clamping is forbidden by D6)
      expect(response.status()).toBe(400)
    }
  )

  test(
    'ADMIN-FORM-SUBMISSIONS-DETAIL-011: every successful call emits form.submission.detail.queried',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, adminSetRole, executeQuery }) => {
      // GIVEN: Operator promoted (so the actorId filter on the audit-log
      // lookup below is unambiguous); one submission to drill into.
      await startServerWithSchema(buildContactFormSchema(), {
        adminBootstrap: {
          email: 'admin@example.com',
          password: 'AdminPass123!',
          name: 'Forms Admin',
        },
      })
      const opAuth = await signUp({
        email: 'detail-emit-op@example.com',
        password: 'OperatorPass123!',
        name: 'Detail Emit Operator',
      })
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
      await adminSetRole(opAuth.user.id, 'operator')
      const id = await submitAndDiscoverId(page, executeQuery, {
        name: 'Detail Emit User',
        email: 'detailemit@example.com',
        message: 'Submission to inspect for emit verification.',
      })

      // WHEN: Operator signs in and reads the detail endpoint
      await signIn({ email: 'detail-emit-op@example.com', password: 'OperatorPass123!' })
      const detailResp = await page.request.get(
        `/api/admin/forms/contact-us/submissions/${encodeURIComponent(id)}`
      )
      expect(detailResp.status()).toBe(200)

      // AND: Operator queries audit log filtered by their actorId + the new
      // detail-action code
      const auditResp = await page.request.get(
        `/api/admin/audit-log?actorId=${encodeURIComponent(opAuth.user.id)}&action=form.submission.detail.queried`
      )

      // THEN: 200 with at least one matching entry; resource.type ===
      // 'form.submission' and resource.id === the submission id we read.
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
        (e) =>
          e.action === 'form.submission.detail.queried' &&
          e.actor.id === opAuth.user.id &&
          e.resource.id === id
      )
      expect(matching).toBeDefined()
      expect(matching!.actor.role).toBe('operator')
      expect(matching!.resource.type).toBe('form.submission')
      expect(matching!.severity).toBe('info')
      expect(matching!.result).toBe('success')
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // Two-half regression: env=false (cannot reveal) → env=true (admin reveals,
  // operator denied).
  // ============================================================================
  test(
    'ADMIN-FORM-SUBMISSIONS-DETAIL-REGRESSION: bodies redacted by default; admin reveal works only when env var is set; operator stays redacted',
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
      // Coverage map — this regression exercises the @spec tests in this file
      // that are NOT already covered by the existing test.step labels (the
      // existing labels already mention -001, -002, -003, -011 explicitly):
      //   ADMIN-FORM-SUBMISSIONS-DETAIL-001 (admin 200 canonical detail) — covered by the env=true admin reveal step
      //   ADMIN-FORM-SUBMISSIONS-DETAIL-002 (operator 200 same shape) — covered by the operator default-detail step
      //   ADMIN-FORM-SUBMISSIONS-DETAIL-004 (unauth 404 anti-enum) — anti-enum gate asserted by the dedicated @spec; regression keeps actor authenticated
      //   ADMIN-FORM-SUBMISSIONS-DETAIL-005 (default detail body absent) — covered by the default-detail read step
      //   ADMIN-FORM-SUBMISSIONS-DETAIL-006 (env=false admin ?reveal=true → 403) — covered by Half A (env=false)
      //   ADMIN-FORM-SUBMISSIONS-DETAIL-007 (env=true admin ?reveal=true → 200 + body + critical emit) — covered by Half B admin reveal step
      //   ADMIN-FORM-SUBMISSIONS-DETAIL-008 (env=true operator ?reveal=true → 403) — covered by Half B operator-still-redacted step
      //   ADMIN-FORM-SUBMISSIONS-DETAIL-010 (?audit=51 → 400 over-max) — covered by the over-max-audit step
      //   ADMIN-FORM-SUBMISSIONS-DETAIL-011 (every call emits form.submission.detail.queried) — covered by the audit-log lookup step
      let revealedId = ''

      // ─── Half A: env=false — admin reveal returns 403 ───
      await test.step('GIVEN: admin bootstraps + env=false; one submission queued', async () => {
        await startServerWithSchema(buildContactFormSchema(), {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Forms Admin',
          },
          env: { ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED: 'false' },
        })
        revealedId = await submitAndDiscoverId(page, executeQuery, {
          name: 'Half A User',
          email: 'halfa@example.com',
          message: 'Half-A submission — env disables reveal.',
        })
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
      })

      await test.step('ADMIN-FORM-SUBMISSIONS-DETAIL-006: admin reveal returns 403 body-capture-disabled when env=false', async () => {
        const response = await page.request.get(
          `/api/admin/forms/contact-us/submissions/${encodeURIComponent(revealedId)}?reveal=true`
        )
        // 403 OK: ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED=false — operator-level feature gate against admin caller (caller has list-level visibility of the submission), no resource enumeration risk
        expect(response.status()).toBe(403)
        const body = decodeOrThrow(bodyCaptureDisabledErrorSchema)(await response.json())
        expect(body.error).toBe('body-capture-disabled')
      })

      // ─── Half B: env=true — admin reveals successfully; operator denied ───
      let opUserId = ''
      let revealedIdB = ''
      const halfBMarker = 'REVEAL_OK_b — admin can see this in half B'

      await test.step('GIVEN: server restarts with env=true; operator promoted; new submission queued', async () => {
        await startServerWithSchema(buildContactFormSchema(), {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Forms Admin',
          },
          env: { ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED: 'true' },
        })
        const opAuth = await signUp({
          email: 'regression-op@example.com',
          password: 'OperatorPass123!',
          name: 'Regression Operator',
        })
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
        await adminSetRole(opAuth.user.id, 'operator')
        opUserId = opAuth.user.id

        revealedIdB = await submitAndDiscoverId(page, executeQuery, {
          name: 'Half B User',
          email: 'halfb@example.com',
          message: halfBMarker,
        })
      })

      await test.step('ADMIN-FORM-SUBMISSIONS-DETAIL-001 + ADMIN-FORM-SUBMISSIONS-DETAIL-005: the admin tier reads the detail with NO flags and gets 200 with the canonical shape and the body absent', async () => {
        // Even with the env permitting reveal, the DEFAULT response omits the
        // body — the flag is what opens it, not the role.
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
        const response = await page.request.get(
          `/api/admin/forms/contact-us/submissions/${encodeURIComponent(revealedIdB)}`
        )
        expect(response.status()).toBe(200)
        const parsed = decodeOrThrow(formSubmissionDetailResponseSchema)(await response.json())
        expect(parsed.id).toBe(revealedIdB)
        expect(parsed.formName).toBe('contact-us')
        expect(parsed.body).toBeUndefined()

        // Defence in depth: the marker must not reach the wire at all, not even
        // through a field the schema would strip on the way out.
        expect(await response.text()).not.toContain(halfBMarker)
      })

      await test.step('ADMIN-FORM-SUBMISSIONS-DETAIL-010: ?audit=51 is refused with 400 — the cap is enforced, not silently clamped', async () => {
        const response = await page.request.get(
          `/api/admin/forms/contact-us/submissions/${encodeURIComponent(revealedIdB)}?audit=51`
        )
        // 400 rather than a clamped 200: an operator has to know the request
        // was not honoured, so admin UIs can constrain the input.
        expect(response.status()).toBe(400)
      })

      await test.step('ADMIN-FORM-SUBMISSIONS-DETAIL-007: admin reveal returns 200 with body; emits form.submission.body.revealed', async () => {
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
        const response = await page.request.get(
          `/api/admin/forms/contact-us/submissions/${encodeURIComponent(revealedIdB)}?reveal=true`
        )
        expect(response.status()).toBe(200)
        const parsed = decodeOrThrow(formSubmissionDetailResponseSchema)(await response.json())
        expect(parsed.body).toBeDefined()
        expect(parsed.body!['message']).toBe(halfBMarker)

        const auditResp = await page.request.get(
          `/api/admin/audit-log?action=form.submission.body.revealed&limit=10`
        )
        expect(auditResp.status()).toBe(200)
        const auditBody = (await auditResp.json()) as {
          items: Array<{
            action: string
            actor: { role: string }
            resource: { id: string }
            severity: string
          }>
        }
        const matching = auditBody.items.find(
          (e) => e.action === 'form.submission.body.revealed' && e.resource.id === revealedIdB
        )
        expect(matching).toBeDefined()
        expect(matching!.severity).toBe('critical')
      })

      await test.step('ADMIN-FORM-SUBMISSIONS-DETAIL-008: operator reveal stays denied even with env=true', async () => {
        await signIn({ email: 'regression-op@example.com', password: 'OperatorPass123!' })
        const response = await page.request.get(
          `/api/admin/forms/contact-us/submissions/${encodeURIComponent(revealedIdB)}?reveal=true`
        )
        // 403 OK: admin-only reveal — operator role intentionally receives the same body-capture-disabled 403 as the env-off case so admin UIs render a single banner without leaking which gate failed (operator has list-level visibility of the submission, no resource enumeration risk)
        expect(response.status()).toBe(403)
        const body = decodeOrThrow(bodyCaptureDisabledErrorSchema)(await response.json())
        expect(body.error).toBe('body-capture-disabled')
      })

      await test.step('ADMIN-FORM-SUBMISSIONS-DETAIL-002 + ADMIN-FORM-SUBMISSIONS-DETAIL-011: the operator tier reads the detail without reveal, gets the SAME canonical shape, and the call emits form.submission.detail.queried', async () => {
        const detailResp = await page.request.get(
          `/api/admin/forms/contact-us/submissions/${encodeURIComponent(revealedIdB)}`
        )
        expect(detailResp.status()).toBe(200)
        const operatorParsed = decodeOrThrow(formSubmissionDetailResponseSchema)(
          await detailResp.json()
        )
        expect(operatorParsed.id).toBe(revealedIdB)
        expect(operatorParsed.formName).toBe('contact-us')
        expect(operatorParsed.body).toBeUndefined()

        const auditResp = await page.request.get(
          `/api/admin/audit-log?actorId=${encodeURIComponent(opUserId)}&action=form.submission.detail.queried`
        )
        expect(auditResp.status()).toBe(200)
        const auditBody = (await auditResp.json()) as {
          items: Array<{
            action: string
            actor: { id: string | null; role: string }
            resource: { type: string; id: string }
          }>
        }
        const matching = auditBody.items.find(
          (e) =>
            e.action === 'form.submission.detail.queried' &&
            e.actor.id === opUserId &&
            e.resource.id === revealedIdB
        )
        expect(matching).toBeDefined()
        expect(matching!.resource.type).toBe('form.submission')
      })

      await test.step('ADMIN-FORM-SUBMISSIONS-DETAIL-004: once signed out, the same detail URL answers 404 — never 401/403', async () => {
        // Runs last: signing out ends the session every step above depends on.
        await signOut()
        const anonResp = await page.request.get(
          `/api/admin/forms/contact-us/submissions/${encodeURIComponent(revealedIdB)}`
        )
        expect(anonResp.status()).toBe(404)
      })

      // ── Story: asking not to reveal never reveals ──
      await test.step('ADMIN-FORM-SUBMISSIONS-DETAIL-012: ?reveal=false returns no body, even where reveals are allowed', async () => {
        await startServerWithSchema(buildContactFormSchema(), {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Forms Admin',
          },
          env: { ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED: 'true' },
          freshDatabase: true,
        })
        const marker = 'REGRESSION_HIDDEN_7c6d — declined reveal'
        const id = await submitAndDiscoverId(page, executeQuery, {
          name: 'Discreet Sender',
          email: 'discreet@example.com',
          message: marker,
        })
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
        const declined = await page.request.get(
          `/api/admin/forms/contact-us/submissions/${encodeURIComponent(id)}?reveal=false`
        )
        expect(declined.status()).toBe(200)
        expect(await declined.text()).not.toContain(marker)
      })

      await test.step('ADMIN-FORM-SUBMISSIONS-DETAIL-013: a signed-in sender, the lead and the two runs a submission started', async () => {
        await startServerWithSchema(buildTriagedContactFormSchema(), {
          freshDatabase: true,
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Forms Admin',
          },
        })
        await signUp({
          email: 'alice.mercier@example.com',
          password: 'AlicePass123!',
          name: 'Alice Mercier',
        })
        const mine = await submitAndDiscoverId(page, executeQuery, {
          name: 'Alice Mercier',
          email: 'alice.mercier@example.com',
          message: 'Could you send the enterprise pricing sheet?',
        })
        await signOut()
        const other = await submitAndDiscoverId(page, executeQuery, {
          name: 'Noor Haddad',
          email: 'noor.haddad@example.com',
          message: 'Do you ship to Lebanon?',
        })
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
        await expectTriagedDetail(page, { mine, other }, 'Alice Mercier')
      })
    }
  )
})

test.describe('US-ADMIN-FORMS-SUBMISSION-DETAIL: asking not to reveal never reveals', () => {
  test(
    'ADMIN-FORM-SUBMISSIONS-DETAIL-012: ?reveal=false and ?reveal=0 return no body and write no form.submission.body.revealed event, even for an admin on an instance that permits reveals',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: the one combination that CAN reveal — an admin on an instance
      // with body capture allowed — and a submission carrying a marker
      await startServerWithSchema(buildContactFormSchema(), {
        adminBootstrap: {
          email: 'admin@example.com',
          password: 'AdminPass123!',
          name: 'Forms Admin',
        },
        env: { ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED: 'true' },
      })
      const marker = 'MUST_STAY_HIDDEN_9f8e — the operator asked not to see this'
      const id = await submitAndDiscoverId(page, executeQuery, {
        name: 'Discreet Sender',
        email: 'discreet@example.com',
        message: marker,
      })
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: the detail is read with reveal switched OFF, spelled two ways
      for (const off of ['false', '0']) {
        const response = await page.request.get(
          `/api/admin/forms/contact-us/submissions/${encodeURIComponent(id)}?reveal=${off}`
        )

        // THEN: 200 with no answers — "false" is not a request to reveal
        expect(response.status()).toBe(200)
        const raw = await response.text()
        expect(raw).not.toContain(marker)
        expect(
          decodeOrThrow(formSubmissionDetailResponseSchema)(JSON.parse(raw)).body
        ).toBeUndefined()
      }

      // AND: no critical reveal event was written — the audit trail never
      // records a disclosure that the operator explicitly declined
      const audit = (await (
        await page.request.get('/api/admin/audit-log?action=form.submission.body.revealed&limit=50')
      ).json()) as { readonly items: ReadonlyArray<{ readonly resource: { readonly id: string } }> }
      expect(audit.items.filter((entry) => entry.resource.id === id)).toEqual([])

      // AND: the control — `?reveal=true` on the same submission does reveal,
      // so the two reads above were refused by the flag, not by the gate
      const revealed = await page.request.get(
        `/api/admin/forms/contact-us/submissions/${encodeURIComponent(id)}?reveal=true`
      )
      expect(revealed.status()).toBe(200)
      expect(await revealed.text()).toContain(marker)
    }
  )
})

// ============================================================================
// WHAT A SUBMISSION LED TO — the detail names who sent it, the record it wrote and
// every automation run it started, so the drawer can link to each. The 404 for a
// non-admin caller is pinned by -004.
// ============================================================================

test.describe('US-ADMIN-FORMS-SUBMISSION-DETAIL: the detail names the sender, the record and the runs of a submission', () => {
  test(
    'ADMIN-FORM-SUBMISSIONS-DETAIL-013: the detail names who sent the submission, the record it created and each automation run it started, and never another submission’s runs',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, signOut, executeQuery }) => {
      // GIVEN: the contact form with an automation on the form and one on the
      // lead it writes; one submission from a signed-in account and one from
      // an anonymous visitor
      await startServerWithSchema(buildTriagedContactFormSchema(), {
        adminBootstrap: {
          email: 'admin@example.com',
          password: 'AdminPass123!',
          name: 'Forms Admin',
        },
      })
      await signUp({
        email: 'alice.mercier@example.com',
        password: 'AlicePass123!',
        name: 'Alice Mercier',
      })
      const alice = await submitAndDiscoverId(page, executeQuery, {
        name: 'Alice Mercier',
        email: 'alice.mercier@example.com',
        message: 'Could you send the enterprise pricing sheet?',
      })
      await signOut()
      const noor = await submitAndDiscoverId(page, executeQuery, {
        name: 'Noor Haddad',
        email: 'noor.haddad@example.com',
        message: 'Do you ship to Lebanon?',
      })
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // Control: the two submissions started four runs between them, so a
      // missing run below is the detail's and not the automations'
      await expect
        .poll(async () => {
          const runs = (await (await page.request.get('/api/admin/automations/runs')).json()) as {
            readonly total: number
          }
          return runs.total
        })
        .toBe(4)

      // WHEN: the admin reads both details
      // THEN: Alice's detail names her, the lead she created and the two
      // runs her submission started, each one the runs read answers for, and
      // none of them the anonymous submission's
      await expectTriagedDetail(page, { mine: alice, other: noor }, 'Alice Mercier')

      // AND: the anonymous submission's detail names nobody, and lists its own
      // two runs
      await expectTriagedDetail(page, { mine: noor, other: alice }, undefined)
    }
  )
})
