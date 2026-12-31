/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for `POST /api/admin/forms/:formName/submissions/_bulk`.
 *
 * Source story: docs/user-stories/as-business-admin/forms/forms-submissions-list.md
 * Schemas:
 *   - Bulk request/response — src/domain/models/api/admin/forms/submissions-bulk.ts
 *   - Audit emit — src/domain/models/api/admin/audit-log/action-catalog.ts
 *     (`form.submission.bulk.queried`)
 *
 * Bulk endpoint of the forms-submissions
 * trio. Locks ADR-012 D8 — the `_bulk` URL convention (POST under the
 * `/_bulk` segment), the `{ ids: string[] }` request shape, the
 * order-preserving response, the silent drop of missing ids, and the
 * 100-cap with `too-many-ids` stable error code.
 *
 * Exactly ONE `form.submission.bulk.queried` per
 * call (NOT one per id). Prevents log-storm on bulk reads.
 *
 * The `body` field is NEVER included in bulk responses, regardless of env
 * or reveal flags — bulk does not honour `?reveal=true`.
 */

import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { adminEnvelopeSchema } from '@/domain/models/api/admin/envelope/admin-envelope'
import {
  formsSubmissionsBulkResponseSchema,
  tooManyIdsErrorSchema,
} from '@/domain/models/api/admin/forms/submissions-bulk'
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
 * Submit N forms via the public endpoint and return their submission ids in
 * the order they were submitted. Used by every bulk spec to seed realistic
 * data without depending on the admin list endpoint for id discovery.
 */
const submitNAndDiscoverIds = async (
  page: Page,
  executeQuery: ExecuteQueryFn,
  count: number
): Promise<ReadonlyArray<string>> => {
  const ids: string[] = []
  for (let i = 0; i < count; i++) {
    const email = `bulk${i}@example.com`

    const submitResp = await page.request.post('/api/forms/contact-us/submissions', {
      data: {
        name: `Bulk User ${i}`,
        email,
        message: `Bulk submission #${i}`,
      },
    })
    expect(submitResp.status()).toBe(201)

    const result = await executeQuery(
      `SELECT id FROM system.form_submissions
       WHERE form_name = 'contact-us' AND data->>'email' = $1
       ORDER BY submitted_at DESC LIMIT 1`,
      [email]
    )
    const rows = result.rows as ReadonlyArray<{ readonly id: string }>
    expect(rows).toHaveLength(1)
    ids.push(rows[0]!.id)
  }
  return ids
}

test.describe('US-ADMIN-FORMS-SUBMISSIONS-BULK: bulk read endpoint locks ADR-012 D8 _bulk URL convention', () => {
  test(
    'ADMIN-FORM-SUBMISSIONS-BULK-001: admin role receives 200 with { items: [...] } for a valid id array',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: Admin bootstrapped, three submissions queued via the public path.
      await startServerWithSchema(buildContactFormSchema(), {
        adminBootstrap: {
          email: 'admin@example.com',
          password: 'AdminPass123!',
          name: 'Forms Admin',
        },
      })
      const ids = await submitNAndDiscoverIds(page, executeQuery, 3)
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin POSTs the three ids to the _bulk endpoint
      const response = await page.request.post('/api/admin/forms/contact-us/submissions/_bulk', {
        data: { ids },
      })

      // THEN: 200 with three items returned; each carries the canonical
      // envelope; body is unconditionally absent.
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(formsSubmissionsBulkResponseSchema)(await response.json())
      expect(parsed.items).toHaveLength(3)
      for (const item of parsed.items) {
        decodeOrThrow(adminEnvelopeSchema)(item._admin)
        expect(item.body).toBeUndefined()
      }
    }
  )

  test(
    'ADMIN-FORM-SUBMISSIONS-BULK-002: operator role receives 200 with the same shape',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, adminSetRole, executeQuery }) => {
      // GIVEN: Operator promoted; two submissions to bulk-read.
      await startServerWithSchema(buildContactFormSchema(), {
        adminBootstrap: {
          email: 'admin@example.com',
          password: 'AdminPass123!',
          name: 'Forms Admin',
        },
      })
      const opAuth = await signUp({
        email: 'bulk-op@example.com',
        password: 'OperatorPass123!',
        name: 'Bulk Operator',
      })
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
      await adminSetRole(opAuth.user.id, 'operator')
      const ids = await submitNAndDiscoverIds(page, executeQuery, 2)

      // WHEN: Operator signs in and POSTs the bulk request
      await signIn({ email: 'bulk-op@example.com', password: 'OperatorPass123!' })
      const response = await page.request.post('/api/admin/forms/contact-us/submissions/_bulk', {
        data: { ids },
      })

      // THEN: 200 — operator can read in bulk
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(formsSubmissionsBulkResponseSchema)(await response.json())
      expect(parsed.items).toHaveLength(2)
    }
  )

  test(
    'ADMIN-FORM-SUBMISSIONS-BULK-004: unauthenticated caller receives 404 (anti-enumeration)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signOut }) => {
      // GIVEN: Auth-enabled app, fully signed-out caller.
      await startServerWithSchema(buildContactFormSchema())
      await signOut()

      // WHEN: Unauthenticated caller POSTs the bulk endpoint
      const response = await page.request.post('/api/admin/forms/contact-us/submissions/_bulk', {
        data: { ids: ['00000000-0000-0000-0000-000000000000'] },
      })

      // THEN: 404 — anti-enum forbids 401/403
      expect(response.status()).toBe(404)
    }
  )

  test(
    'ADMIN-FORM-SUBMISSIONS-BULK-005: items appear in REQUEST order; missing ids drop silently',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: Three real submission ids + one made-up UUID that does not
      // exist. The bulk contract preserves request order and drops missing
      // ids silently — the response items[] is NOT a sparse array; operators
      // detect drops via length comparison.
      await startServerWithSchema(buildContactFormSchema(), {
        adminBootstrap: {
          email: 'admin@example.com',
          password: 'AdminPass123!',
          name: 'Forms Admin',
        },
      })
      const realIds = await submitNAndDiscoverIds(page, executeQuery, 3)
      const fakeId = '11111111-1111-4111-8111-111111111111'
      // Request order: [real0, fake, real1, real2] — fake should drop, others
      // should appear in their request positions (real0 first, real1 second,
      // real2 third — i.e. preserved request order with the fake removed).
      const requestIds = [realIds[0]!, fakeId, realIds[1]!, realIds[2]!]
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin POSTs the four-id array
      const response = await page.request.post('/api/admin/forms/contact-us/submissions/_bulk', {
        data: { ids: requestIds },
      })

      // THEN: 200 with three items in request order. Length comparison
      // (request.ids.length - response.items.length === 1) tells operators a
      // drop happened.
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(formsSubmissionsBulkResponseSchema)(await response.json())
      expect(parsed.items).toHaveLength(3)
      expect(parsed.items[0]!.id).toBe(realIds[0])
      expect(parsed.items[1]!.id).toBe(realIds[1])
      expect(parsed.items[2]!.id).toBe(realIds[2])
    }
  )

  test(
    'ADMIN-FORM-SUBMISSIONS-BULK-006: empty ids array returns 400',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: Admin bootstrapped. A meaningful bulk read needs at least one
      // id; passing zero is a client bug we surface as 400 (NOT 200 with an
      // empty items[]). 400 disambiguates from "all my ids dropped".
      await startServerWithSchema(buildContactFormSchema(), {
        adminBootstrap: {
          email: 'admin@example.com',
          password: 'AdminPass123!',
          name: 'Forms Admin',
        },
      })
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin POSTs with an empty ids array
      const response = await page.request.post('/api/admin/forms/contact-us/submissions/_bulk', {
        data: { ids: [] },
      })

      // THEN: 400 — the schema's minimum of one id
      expect(response.status()).toBe(400)
    }
  )

  test(
    'ADMIN-FORM-SUBMISSIONS-BULK-007: 101+ ids return 400 { error: too-many-ids }',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: Admin bootstrapped. We do NOT need real submissions — the
      // 100-cap check fires before the handler queries the database. Use 101
      // syntactically valid UUIDs.
      await startServerWithSchema(buildContactFormSchema(), {
        adminBootstrap: {
          email: 'admin@example.com',
          password: 'AdminPass123!',
          name: 'Forms Admin',
        },
      })
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // Generate 101 distinct UUIDs deterministically.
      const tooManyIds = Array.from({ length: 101 }, (_, i) => {
        const hex = i.toString(16).padStart(12, '0')
        return `00000000-0000-4000-8000-${hex}`
      })

      // WHEN: Admin POSTs the 101-id array
      const response = await page.request.post('/api/admin/forms/contact-us/submissions/_bulk', {
        data: { ids: tooManyIds },
      })

      // THEN: 400 with the documented `too-many-ids` error code
      expect(response.status()).toBe(400)
      const body = decodeOrThrow(tooManyIdsErrorSchema)(await response.json())
      expect(body.error).toBe('too-many-ids')
    }
  )

  test(
    'ADMIN-FORM-SUBMISSIONS-BULK-008: single form.submission.bulk.queried audit entry per call (NOT one per id)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, adminSetRole, executeQuery }) => {
      // GIVEN: Operator promoted (so the actorId filter on the audit lookup
      // is unambiguous); five submissions queued. The bulk emit policy is
      // ONE per call, NOT one per id — preventing log-storm on bulk reads.
      await startServerWithSchema(buildContactFormSchema(), {
        adminBootstrap: {
          email: 'admin@example.com',
          password: 'AdminPass123!',
          name: 'Forms Admin',
        },
      })
      const opAuth = await signUp({
        email: 'bulk-emit-op@example.com',
        password: 'OperatorPass123!',
        name: 'Bulk Emit Operator',
      })
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
      await adminSetRole(opAuth.user.id, 'operator')
      const ids = await submitNAndDiscoverIds(page, executeQuery, 5)

      // WHEN: Operator signs in and POSTs a single bulk request with all 5 ids
      await signIn({ email: 'bulk-emit-op@example.com', password: 'OperatorPass123!' })
      const bulkResp = await page.request.post('/api/admin/forms/contact-us/submissions/_bulk', {
        data: { ids },
      })
      expect(bulkResp.status()).toBe(200)

      // AND: Operator queries the audit log filtered by their actorId + the
      // bulk action code.
      const auditResp = await page.request.get(
        `/api/admin/audit-log?actorId=${encodeURIComponent(opAuth.user.id)}&action=form.submission.bulk.queried`
      )

      // THEN: 200 with EXACTLY ONE matching entry (despite the 5-id request).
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
      const matching = auditBody.items.filter(
        (e) => e.action === 'form.submission.bulk.queried' && e.actor.id === opAuth.user.id
      )
      expect(matching).toHaveLength(1)
      const emit = matching[0]!
      expect(emit.actor.role).toBe('operator')
      // For bulk emits, resource.type is still `form.submission` (the
      // collection-class consistent with list/detail) — the dotted compound
      // is locked across all three shapes.
      expect(emit.resource.type).toBe('form.submission')
      expect(emit.severity).toBe('info')
      expect(emit.result).toBe('success')
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // Operator submits three forms and bulk-reads them; verifies request-order
  // preservation, envelope shape, and the single-emit-per-call contract.
  // ============================================================================
  test(
    'ADMIN-FORM-SUBMISSIONS-BULK-REGRESSION: operator can bulk-fetch three submissions in request order with envelope and exactly one audit emit',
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
      // Coverage map — this regression exercises every @spec test in this file:
      //   ADMIN-FORM-SUBMISSIONS-BULK-001 (admin 200 with `{ items: [...] }`) — covered by the bulk-fetch step
      //   ADMIN-FORM-SUBMISSIONS-BULK-002 (operator 200 same shape) — operator is the actor running the entire workflow
      //   ADMIN-FORM-SUBMISSIONS-BULK-004 (unauth 404 anti-enum) — anti-enum gate asserted by the dedicated @spec
      //   ADMIN-FORM-SUBMISSIONS-BULK-005 (request-order preservation + silent drop of unknowns) — covered by the order-and-drop assertion step
      //   ADMIN-FORM-SUBMISSIONS-BULK-006 (empty `ids` → 400) — covered by the empty-array step
      //   ADMIN-FORM-SUBMISSIONS-BULK-007 (101+ ids → 400 too-many-ids) — covered by the over-max step
      //   ADMIN-FORM-SUBMISSIONS-BULK-008 (single audit emit per call, NOT one-per-id) — covered by the audit-log lookup step
      let opUserId = ''
      let ids: ReadonlyArray<string> = []
      let bulkBody: typeof formsSubmissionsBulkResponseSchema.Type

      await test.step('GIVEN: admin bootstraps + operator promoted + three submissions queued via public form', async () => {
        await startServerWithSchema(buildContactFormSchema(), {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Forms Admin',
          },
        })
        const opAuth = await signUp({
          email: 'regression-bulk-op@example.com',
          password: 'OperatorPass123!',
          name: 'Regression Bulk Operator',
        })
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
        await adminSetRole(opAuth.user.id, 'operator')
        opUserId = opAuth.user.id

        ids = await submitNAndDiscoverIds(page, executeQuery, 3)
      })

      await test.step('ADMIN-FORM-SUBMISSIONS-BULK-001: the admin tier POSTs a valid id array and gets 200 with { items: [...] }', async () => {
        // The admin session from the GIVEN step is still live, so the response
        // shape is asserted for the admin tier itself rather than inferred from
        // the operator call below.
        const adminResponse = await page.request.post(
          '/api/admin/forms/contact-us/submissions/_bulk',
          { data: { ids } }
        )
        expect(adminResponse.status()).toBe(200)
        const adminBody = decodeOrThrow(formsSubmissionsBulkResponseSchema)(
          await adminResponse.json()
        )
        expect(adminBody.items).toHaveLength(3)
      })

      await test.step('ADMIN-FORM-SUBMISSIONS-BULK-002: the operator tier POSTs the same three ids to /_bulk and gets the SAME shape', async () => {
        await signIn({
          email: 'regression-bulk-op@example.com',
          password: 'OperatorPass123!',
        })

        const response = await page.request.post('/api/admin/forms/contact-us/submissions/_bulk', {
          data: { ids },
        })
        expect(response.status()).toBe(200)
        bulkBody = decodeOrThrow(formsSubmissionsBulkResponseSchema)(await response.json())
      })

      await test.step('ADMIN-FORM-SUBMISSIONS-BULK-005: items come back in REQUEST order, each with the _admin envelope and no body field', () => {
        expect(bulkBody.items).toHaveLength(3)
        expect(bulkBody.items[0]!.id).toBe(ids[0])
        expect(bulkBody.items[1]!.id).toBe(ids[1])
        expect(bulkBody.items[2]!.id).toBe(ids[2])
        for (const item of bulkBody.items) {
          decodeOrThrow(adminEnvelopeSchema)(item._admin)
          expect(item.body).toBeUndefined()
        }
      })

      await test.step('ADMIN-FORM-SUBMISSIONS-BULK-008: exactly ONE form.submission.bulk.queried entry was emitted for the call — not one per id', async () => {
        const auditResp = await page.request.get(
          `/api/admin/audit-log?actorId=${encodeURIComponent(opUserId)}&action=form.submission.bulk.queried`
        )
        expect(auditResp.status()).toBe(200)
        const auditBody = (await auditResp.json()) as {
          items: Array<{
            action: string
            actor: { id: string | null; role: string }
            resource: { type: string }
            severity: string
            result: string
          }>
        }
        const matching = auditBody.items.filter(
          (e) => e.action === 'form.submission.bulk.queried' && e.actor.id === opUserId
        )
        expect(matching).toHaveLength(1)
        expect(matching[0]!.actor.role).toBe('operator')
        expect(matching[0]!.resource.type).toBe('form.submission')
        expect(matching[0]!.severity).toBe('info')
        expect(matching[0]!.result).toBe('success')
      })

      // The remaining criteria issue FURTHER bulk calls, so they run after the
      // single-emit assertion above — which counts the operator's emits and
      // would otherwise be counting these too.
      await test.step('ADMIN-FORM-SUBMISSIONS-BULK-005: an id that matches no submission drops silently, and the surviving ids keep their request positions', async () => {
        const fakeId = '11111111-1111-4111-8111-111111111111'
        const response = await page.request.post('/api/admin/forms/contact-us/submissions/_bulk', {
          data: { ids: [ids[0]!, fakeId, ids[1]!, ids[2]!] },
        })
        // 200, not 404 — items[] is dense, and the operator detects the drop by
        // comparing lengths rather than by hunting for a hole.
        expect(response.status()).toBe(200)
        const parsed = decodeOrThrow(formsSubmissionsBulkResponseSchema)(await response.json())
        expect(parsed.items).toHaveLength(3)
        expect(parsed.items[0]!.id).toBe(ids[0])
        expect(parsed.items[1]!.id).toBe(ids[1])
        expect(parsed.items[2]!.id).toBe(ids[2])
      })

      await test.step('ADMIN-FORM-SUBMISSIONS-BULK-006: an empty ids array is 400, not a 200 with an empty items[]', async () => {
        // 400 is what disambiguates "you sent nothing" from "all your ids
        // dropped" — a 200 would read as the latter.
        const response = await page.request.post('/api/admin/forms/contact-us/submissions/_bulk', {
          data: { ids: [] },
        })
        expect(response.status()).toBe(400)
      })

      await test.step('ADMIN-FORM-SUBMISSIONS-BULK-007: 101 ids are refused with 400 { error: too-many-ids }', async () => {
        const tooManyIds = Array.from({ length: 101 }, (_, i) => {
          const hex = i.toString(16).padStart(12, '0')
          return `00000000-0000-4000-8000-${hex}`
        })
        const response = await page.request.post('/api/admin/forms/contact-us/submissions/_bulk', {
          data: { ids: tooManyIds },
        })
        expect(response.status()).toBe(400)
        const body = decodeOrThrow(tooManyIdsErrorSchema)(await response.json())
        expect(body.error).toBe('too-many-ids')
      })

      await test.step('ADMIN-FORM-SUBMISSIONS-BULK-004: once signed out, the same URL answers 404 — never 401/403', async () => {
        await signOut()
        const anonResponse = await page.request.post(
          '/api/admin/forms/contact-us/submissions/_bulk',
          { data: { ids } }
        )
        expect(anonResponse.status()).toBe(404)
      })
    }
  )
})
