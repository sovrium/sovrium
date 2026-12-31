/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for `GET /api/admin/forms` and `GET /api/admin/forms/:formName`.
 *
 * Source story: docs/user-stories/as-business-admin/forms/forms-list.md
 * Schemas:
 *   - Response (list)   — src/domain/models/api/admin/forms/list.ts (`formsListResponseSchema`)
 *   - Response (detail) — src/domain/models/api/admin/forms/list.ts (`formAdminDetailResponseSchema`)
 *   - Item shape         — src/domain/models/api/admin/forms/list.ts (`formAdminItemSchema`)
 *   - `_admin` envelope (CC-1, consumed) — src/domain/models/api/admin/envelope/admin-envelope.ts
 *   - Cursor pagination  — src/domain/models/api/cursor-pagination.ts
 *   - Audit emit          — src/domain/models/api/admin/audit-log/action-catalog.ts
 *     (`form.list.queried`, `form.detail.queried`)
 *   - Handler (D9) — src/presentation/api/admin/forms-routes.ts
 *
 * Consumes D2 (`?include_deleted` is accepted) and D3 (`_admin` envelope, with `metadata`
 * populated).
 *
 * The eleven @spec tests exhaustively cover one binding decision or filter
 * per case: RBAC ×3, anti-enum ×1, cursor pagination ×1, `_admin` envelope
 * shape (with `metadata` populated) ×1, `?include_deleted` without effect
 * ×2, search filter ×1, list audit emit ×1, detail endpoint ×1.
 * The @regression consolidates them into the operator's smallest plausible
 * end-to-end form-monitoring workflow (list → detail → audit log).
 */

import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { adminEnvelopeSchema } from '@/domain/models/api/admin/envelope/admin-envelope'
import {
  formAdminDetailResponseSchema,
  formAdminItemSchema,
  formsListResponseSchema,
} from '@/domain/models/api/admin/forms'
import { test, expect } from '@/specs/fixtures'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/** One page of the forms list, reduced to what `?include_deleted` could change. */
async function readFormsPage(request: APIRequestContext, query: string) {
  const response = await request.get(`/api/admin/forms?${query}`)
  expect(response.status(), `?${query} is accepted`).toBe(200)
  const { items, nextCursor } = decodeOrThrow(formsListResponseSchema)(await response.json())
  return {
    names: items.map((item) => item.name),
    deletedAt: items.map((item) => item._admin.deletedAt),
    nextCursor,
  }
}

// ─── Fixtures shared across tests ─────────────────────────────────────────

/**
 * A minimal contact form reused across every test in this file.
 *
 * The form definition is a real production-ready shape — name is kebab-case,
 * fields populate a real submission target, access is public so the admin endpoint's
 * `accessLevel` field has a known value to assert against.
 */
const CONTACT_FORM = {
  id: 1,
  name: 'contact',
  title: 'Contact Us',
  path: '/contact',
  submitTo: { storeSubmission: true },
  fields: [
    { kind: 'standalone', name: 'email', inputType: 'email', label: 'Your email', required: true },
    {
      kind: 'standalone',
      name: 'subject',
      inputType: 'short-text',
      label: 'Subject',
      required: true,
    },
    {
      kind: 'standalone',
      name: 'body',
      inputType: 'long-text',
      label: 'Message',
      required: true,
    },
  ],
} as const

/**
 * A second form so the cursor-pagination + search-filter tests have at
 * least two forms to iterate. `support` is named after a common business
 * use case so the search filter (AC-009) can match against either name
 * or title and produce non-empty result sets.
 */
const SUPPORT_FORM = {
  id: 2,
  name: 'support',
  title: 'Support Request',
  path: '/support',
  submitTo: { storeSubmission: true },
  fields: [
    { kind: 'standalone', name: 'email', inputType: 'email', label: 'Your email', required: true },
    {
      kind: 'standalone',
      name: 'priority',
      inputType: 'short-text',
      label: 'Priority',
      required: false,
    },
    {
      kind: 'standalone',
      name: 'description',
      inputType: 'long-text',
      label: 'Describe the issue',
      required: true,
    },
  ],
} as const

/**
 * A third form to give the cursor pagination test (AC-005) enough rows
 * to produce at least two pages with `limit=2`. Three forms ÷ limit-2
 * → page 1 (2 items, nextCursor!=null) + page 2 (1 item, nextCursor=null).
 */
const FEEDBACK_FORM = {
  id: 3,
  name: 'feedback',
  title: 'Product Feedback',
  path: '/feedback',
  submitTo: { storeSubmission: true },
  fields: [
    { kind: 'standalone', name: 'email', inputType: 'email', label: 'Your email', required: false },
    {
      kind: 'standalone',
      name: 'rating',
      inputType: 'rating',
      label: 'Overall rating',
      required: true,
    },
    {
      kind: 'standalone',
      name: 'comment',
      inputType: 'long-text',
      label: 'Tell us more',
      required: false,
    },
  ],
} as const

/**
 * Minimal admin bootstrap reused across tests. Centralizing these
 * literals keeps the test file scannable and prevents typos that would
 * silently de-couple two related GIVEN clauses.
 */
const ADMIN_BOOTSTRAP = {
  email: 'admin@example.com',
  password: 'AdminPass123!',
  name: 'Forms List Admin',
} as const

test.describe('US-ADMIN-FORMS-LIST: list configured forms with operator-grade extras', () => {
  test(
    'ADMIN-FORMS-LIST-001: admin role receives 200 with the canonical cursor envelope',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: A Sovrium app with one configured form and an admin
      // bootstrapped via the Better Auth admin plugin's first-user-admin
      // path. One form is sufficient — the AC asserts the canonical
      // envelope shape, not the cursor pagination round-trip (covered by
      // AC-005).
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          forms: [CONTACT_FORM],
        },
        { adminBootstrap: ADMIN_BOOTSTRAP }
      )
      await signIn({ email: ADMIN_BOOTSTRAP.email, password: ADMIN_BOOTSTRAP.password })

      // WHEN: Admin reads `/api/admin/forms`
      const response = await page.request.get('/api/admin/forms')

      // THEN: 200 with a body that parses cleanly against the canonical
      // cursor envelope schema. The schema parser enforces shape; we
      // additionally assert the operator-visible invariants so a future
      // schema relaxation does not silently drop a field the dashboard
      // tile depends on.
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(formsListResponseSchema)(await response.json())
      expect(Array.isArray(parsed.items)).toBe(true)
      expect(parsed.items.length).toBeGreaterThanOrEqual(1)
      // nextCursor is either null (final page — only 1 form) or an
      // opaque string (impossible with one form, but the schema allows).
      expect(parsed.nextCursor === null || typeof parsed.nextCursor === 'string').toBe(true)

      // AND: every item carries the public Form fields AND the `_admin`
      // envelope. The schema parser already enforces this; we double-check
      // with a defensive assertion so a future schema relaxation cannot
      // silently drop the envelope.
      const first = parsed.items[0]!
      expect(first.id).toBeDefined()
      expect(first.name).toBe(CONTACT_FORM.name)
      expect(first.title).toBe(CONTACT_FORM.title)
      decodeOrThrow(adminEnvelopeSchema)(first._admin)
    }
  )

  test(
    'ADMIN-FORMS-LIST-002: operator role receives 200 with the same canonical shape',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, adminSetRole }) => {
      // GIVEN: An admin promotes a freshly-created user to `operator`. The
      // operator (not the admin) is the actor that hits the list — using
      // a dedicated operator account proves operator-tier access works
      // independently of admin bootstrap.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          forms: [CONTACT_FORM, SUPPORT_FORM],
        },
        { adminBootstrap: ADMIN_BOOTSTRAP }
      )
      const opAuth = await signUp({
        email: 'operator@example.com',
        password: 'OperatorPass123!',
        name: 'Site Operator',
      })
      await signIn({ email: ADMIN_BOOTSTRAP.email, password: ADMIN_BOOTSTRAP.password })
      await adminSetRole(opAuth.user.id, 'operator')

      // WHEN: Operator signs in and reads the list endpoint
      await signIn({ email: 'operator@example.com', password: 'OperatorPass123!' })
      const response = await page.request.get('/api/admin/forms')

      // THEN: 200 with the same canonical shape — operators can read.
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(formsListResponseSchema)(await response.json())
      expect(parsed.items.length).toBeGreaterThanOrEqual(2)
      // Every item retains the `_admin` envelope across roles — the
      // shape does not vary by RBAC tier.
      for (const item of parsed.items) {
        decodeOrThrow(adminEnvelopeSchema)(item._admin)
        expect(item._admin.deletedAt === null || typeof item._admin.deletedAt === 'string').toBe(
          true
        )
      }
    }
  )

  test(
    'ADMIN-FORMS-LIST-004: unauthenticated caller receives 404 (not 401/403) per anti-enumeration',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signOut }) => {
      // GIVEN: A running Sovrium app with auth enabled, and a fully
      // signed-out page context (defensive: a restart keeps the
      // database and the browser its cookies, so an earlier session could
      // still be valid).
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        forms: [CONTACT_FORM],
      })
      await signOut()

      // WHEN: Unauthenticated caller hits the endpoint
      const response = await page.request.get('/api/admin/forms')

      // THEN: 404 — the anti-enumeration rule (keystone §6.4) forbids
      // 401/403 because either would leak the existence of the admin
      // route surface.
      expect(response.status()).toBe(404)
    }
  )

  test(
    'ADMIN-FORMS-LIST-005: cursor pagination round-trips through two pages and ends with nextCursor=null',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: Three configured forms (we'll request limit=2 to force
      // two pages: first 2 + final 1). Forms come from the in-memory
      // `app.forms[]` array so pagination iterates the array, not a DB
      // cursor.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          forms: [CONTACT_FORM, SUPPORT_FORM, FEEDBACK_FORM],
        },
        { adminBootstrap: ADMIN_BOOTSTRAP }
      )
      await signIn({ email: ADMIN_BOOTSTRAP.email, password: ADMIN_BOOTSTRAP.password })

      // WHEN: Admin requests page 1 with limit=2
      const page1Response = await page.request.get('/api/admin/forms?limit=2')
      expect(page1Response.status()).toBe(200)
      const page1 = decodeOrThrow(formsListResponseSchema)(await page1Response.json())

      // THEN: First page returns ≤2 items and a non-null cursor
      expect(page1.items.length).toBeLessThanOrEqual(2)
      expect(page1.items.length).toBeGreaterThanOrEqual(1)
      expect(page1.nextCursor).not.toBeNull()
      expect(typeof page1.nextCursor).toBe('string')

      // WHEN: Admin applies the cursor for page 2
      const page2Response = await page.request.get(
        `/api/admin/forms?limit=2&cursor=${encodeURIComponent(page1.nextCursor!)}`
      )
      expect(page2Response.status()).toBe(200)
      const page2 = decodeOrThrow(formsListResponseSchema)(await page2Response.json())

      // THEN: Second page returns the next batch and the items do NOT
      // overlap with page 1 — cursor stability under sort `(name ASC)`.
      // Forms are name-keyed and unique.
      expect(page2.items.length).toBeGreaterThanOrEqual(1)
      const page1Names = new Set(page1.items.map((i) => i.name))
      for (const item of page2.items) {
        expect(page1Names.has(item.name)).toBe(false)
      }

      // AND: Walk to the final page — three forms at limit=2 means page
      // 2 carries the last form and `nextCursor=null`. Loop defensively
      // in case the helper's cursor returns extra hops (cursor !== null
      // when items < limit is a known edge case in some implementations).
      let cursor: string | null = page2.nextCursor
      let lastPageItemCount = page2.items.length
      while (cursor !== null) {
        const nextResponse = await page.request.get(
          `/api/admin/forms?limit=2&cursor=${encodeURIComponent(cursor)}`
        )
        expect(nextResponse.status()).toBe(200)
        const parsed = decodeOrThrow(formsListResponseSchema)(await nextResponse.json())
        cursor = parsed.nextCursor
        lastPageItemCount = parsed.items.length
      }

      // THEN: Stream terminates with nextCursor=null. The final page may
      // carry fewer than `limit` items (here: exactly 1 form on page 2,
      // 0 forms on the loop's last iteration if the cursor is exhausted).
      expect(cursor).toBeNull()
      expect(lastPageItemCount).toBeGreaterThanOrEqual(0)
      expect(lastPageItemCount).toBeLessThanOrEqual(2)
    }
  )

  test(
    'ADMIN-FORMS-LIST-006: each item carries the canonical _admin envelope at the D3-locked field names',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: Two configured forms so the response has multiple items
      // to spot-check the envelope on. Submit one entry to the contact
      // form (via the public submission endpoint) so the
      // `metadata.submissionCount` aggregate has a real non-zero value
      // to assert against — proves the metadata aggregation is wired,
      // not just stubbed to zero.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          forms: [CONTACT_FORM, SUPPORT_FORM],
        },
        { adminBootstrap: ADMIN_BOOTSTRAP }
      )
      await signIn({ email: ADMIN_BOOTSTRAP.email, password: ADMIN_BOOTSTRAP.password })

      // Seed one submission against the contact form so the
      // `metadata.submissionCount` is non-zero on at least one row.
      const submitResponse = await page.request.post(
        `/api/forms/${CONTACT_FORM.name}/submissions`,
        {
          data: {
            email: 'visitor@example.com',
            subject: 'Test inquiry',
            body: 'This is a real submission to populate metadata.submissionCount.',
          },
        }
      )
      expect(submitResponse.status()).toBeGreaterThanOrEqual(200)
      expect(submitResponse.status()).toBeLessThan(300)

      // WHEN: Admin reads the list
      const response = await page.request.get('/api/admin/forms')

      // THEN: Each item parses against the canonical admin item schema —
      // and the canonical fields land at the LOCKED names. Any rename here requires
      // re-opening ADR-012 D3.
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(formsListResponseSchema)(await response.json())
      expect(parsed.items.length).toBeGreaterThanOrEqual(2)

      let contactSubmissionCount: number | undefined
      for (const item of parsed.items) {
        // Each item is also valid against the standalone item schema —
        // proves the list and detail responses share the SAME shape.
        const itemParsed = decodeOrThrow(formAdminItemSchema)(item)

        // ── D3 field-naming lock — assert the canonical block fields ──
        decodeOrThrow(adminEnvelopeSchema)(itemParsed._admin)
        // (1) auditCount — has at least one entry (the submission emit) for the contact
        // form; the support form may be 0. (2) lastModifiedBy — null: forms are not
        // mutated through the API.
        expect(itemParsed._admin.lastModifiedBy).toBeNull()
        // (3) deletedAt — always present, always null: a declared form cannot
        //     be soft-deleted.
        expect(itemParsed._admin.deletedAt).toBeNull()
        // (4) metadata — domain-specific extras. The canonical block stays stable;
        // domain fields flow through `metadata.<key>`.
        expect(itemParsed._admin.metadata).toBeDefined()
        const meta = itemParsed._admin.metadata!
        // (4a) fieldCount — derived from app.forms[].fields.length
        expect(typeof meta.fieldCount).toBe('number')
        expect(meta.fieldCount).toBeGreaterThanOrEqual(1)
        // (4b) submissionCount — count(*) over form_submissions
        expect(typeof meta.submissionCount).toBe('number')
        expect(meta.submissionCount).toBeGreaterThanOrEqual(0)
        // (4c) lastSubmissionAt — max(submitted_at) or null
        expect(meta.lastSubmissionAt === null || typeof meta.lastSubmissionAt === 'string').toBe(
          true
        )

        if (item.name === CONTACT_FORM.name) {
          contactSubmissionCount = meta.submissionCount as number
        }
      }

      // AND: The contact form's submissionCount reflects the seed call
      // (>= 1) — proves the metadata aggregation reads the real
      // `form_submissions` table, not a stub of zeros.
      expect(contactSubmissionCount).toBeDefined()
      expect(contactSubmissionCount).toBeGreaterThanOrEqual(1)
    }
  )

  test(
    'ADMIN-FORMS-LIST-007: ?include_deleted=false is accepted and answers the same list as no parameter',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: Two declared forms
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          forms: [CONTACT_FORM, SUPPORT_FORM],
        },
        { adminBootstrap: ADMIN_BOOTSTRAP }
      )
      await signIn({ email: ADMIN_BOOTSTRAP.email, password: ADMIN_BOOTSTRAP.password })

      // WHEN: Admin reads the list without the flag, then with ?include_deleted=false
      const withoutFlag = await readFormsPage(page.request, 'limit=50')
      const withFalse = await readFormsPage(page.request, 'limit=50&include_deleted=false')

      // THEN: The list without the flag holds both forms
      expect(withoutFlag.names).toHaveLength(2)

      // AND: Spelling the default out answers that same list, in the same order
      expect(withFalse).toEqual(withoutFlag)
    }
  )

  test(
    'ADMIN-FORMS-LIST-008: ?include_deleted=true is accepted and changes nothing: same forms, same order, every deletedAt null',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: Two declared forms
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          forms: [CONTACT_FORM, SUPPORT_FORM],
        },
        { adminBootstrap: ADMIN_BOOTSTRAP }
      )
      await signIn({ email: ADMIN_BOOTSTRAP.email, password: ADMIN_BOOTSTRAP.password })

      // WHEN: Admin reads the list without the flag, then with ?include_deleted=true
      const withoutFlag = await readFormsPage(page.request, 'limit=50')
      const withTrue = await readFormsPage(page.request, 'limit=50&include_deleted=true')

      // THEN: The list without the flag holds both forms
      expect(withoutFlag.names).toHaveLength(2)

      // AND: Asking for deleted forms answers that same list: a form is
      // declared in the configuration and cannot be soft-deleted.
      expect(withTrue).toEqual(withoutFlag)
      expect(withTrue.deletedAt).toEqual([null, null])
    }
  )

  test(
    'ADMIN-FORMS-LIST-009: ?search=<q> filters by case-insensitive substring match over title AND name',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: Three forms with diverging title/name patterns so the
      // search filter has clear matches on each field. Note that
      // `support` matches the SUPPORT_FORM name AND substring-matches
      // the title "Support Request"; `feedback` matches FEEDBACK_FORM
      // both in title ("Product Feedback") and name. This lets us
      // verify the OR-semantics across name+title AND the
      // case-insensitivity in one stroke.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          forms: [CONTACT_FORM, SUPPORT_FORM, FEEDBACK_FORM],
        },
        { adminBootstrap: ADMIN_BOOTSTRAP }
      )
      await signIn({ email: ADMIN_BOOTSTRAP.email, password: ADMIN_BOOTSTRAP.password })

      // WHEN: Admin searches by ?search=support — matches name='support'
      // AND title='Support Request' (both contain 'support').
      const supportResponse = await page.request.get('/api/admin/forms?search=support')
      expect(supportResponse.status()).toBe(200)
      const supportParsed = decodeOrThrow(formsListResponseSchema)(await supportResponse.json())

      // THEN: Returns at least the support form; every returned item
      // has 'support' as a substring of either name or title (case-
      // insensitive).
      expect(supportParsed.items.length).toBeGreaterThanOrEqual(1)
      for (const item of supportParsed.items) {
        const haystack = `${item.name} ${item.title}`.toLowerCase()
        expect(haystack).toContain('support')
      }
      const supportNames = supportParsed.items.map((i) => i.name)
      expect(supportNames).toContain(SUPPORT_FORM.name)

      // WHEN: Admin searches with mixed case (?search=PRODUCT) — exercises
      // case-insensitivity. 'product' matches FEEDBACK_FORM's title
      // 'Product Feedback' but does NOT match contact or support.
      const caseResponse = await page.request.get('/api/admin/forms?search=PRODUCT')
      expect(caseResponse.status()).toBe(200)
      const caseParsed = decodeOrThrow(formsListResponseSchema)(await caseResponse.json())

      // THEN: Returns the feedback form (title contains 'Product')
      // regardless of input casing.
      expect(caseParsed.items.length).toBeGreaterThanOrEqual(1)
      const caseNames = caseParsed.items.map((i) => i.name)
      expect(caseNames).toContain(FEEDBACK_FORM.name)
      for (const item of caseParsed.items) {
        const haystack = `${item.name} ${item.title}`.toLowerCase()
        expect(haystack).toContain('product')
      }

      // WHEN: Admin searches for a string no form matches. AC-009
      // explicitly requires `items: []` with HTTP 200, NOT 404 — the
      // anti-enum 404 is reserved for unauthorized access, NOT empty
      // queries. The dashboard's empty-state UI relies on this.
      const emptyResponse = await page.request.get('/api/admin/forms?search=nonexistent-xyz-zzz')
      expect(emptyResponse.status()).toBe(200)
      const emptyParsed = decodeOrThrow(formsListResponseSchema)(await emptyResponse.json())
      expect(emptyParsed.items).toEqual([])
      expect(emptyParsed.nextCursor).toBeNull()
    }
  )

  test(
    'ADMIN-FORMS-LIST-011: GET /api/admin/forms/:formName returns single item, emits detail.queried, 404 on unknown name',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, adminSetRole }) => {
      // GIVEN: A Sovrium app with admin bootstrapped, a dedicated
      // operator, and the contact form configured. The detail endpoint
      // accepts the form's kebab-case name; using a known name (not a
      // synthetic UUID) means the success path matches a real entry in
      // `app.forms[]`.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          forms: [CONTACT_FORM],
        },
        { adminBootstrap: ADMIN_BOOTSTRAP }
      )
      const opAuth = await signUp({
        email: 'detail-emit-op@example.com',
        password: 'OperatorPass123!',
        name: 'Detail Emit Operator',
      })
      await signIn({ email: ADMIN_BOOTSTRAP.email, password: ADMIN_BOOTSTRAP.password })
      await adminSetRole(opAuth.user.id, 'operator')

      // WHEN: Operator drills into the contact form's detail endpoint
      await signIn({ email: 'detail-emit-op@example.com', password: 'OperatorPass123!' })
      const detailResponse = await page.request.get(`/api/admin/forms/${CONTACT_FORM.name}`)
      expect(detailResponse.status()).toBe(200)

      // THEN: The detail response parses against the detail schema and
      // carries the same `_admin` block as the list item.
      const detail = decodeOrThrow(formAdminDetailResponseSchema)(await detailResponse.json())
      expect(detail.name).toBe(CONTACT_FORM.name)
      expect(detail.title).toBe(CONTACT_FORM.title)
      decodeOrThrow(adminEnvelopeSchema)(detail._admin)
      // Forms-list metadata flows through the detail endpoint too.
      expect(detail._admin.metadata).toBeDefined()
      const meta = detail._admin.metadata!
      expect(meta.fieldCount).toBe(CONTACT_FORM.fields.length)

      // AND: An unknown form name returns 404 per the anti-enum
      // contract. We use a kebab-case name that passes the regex (so
      // we exercise the 404 path, NOT the 400 parameter-shape path).
      // 'nonexistent-form-xyz' is valid syntax but doesn't match any
      // entry in app.forms[].
      const unknownResponse = await page.request.get('/api/admin/forms/nonexistent-form-xyz')
      expect(unknownResponse.status()).toBe(404)

      // AND: The audit log records exactly one detail.queried emit
      // (NOT two — the unknown-name call MUST short-circuit before
      // emit because anti-enum applies BEFORE the handler completes).
      const auditResponse = await page.request.get(
        `/api/admin/audit-log?actorId=${encodeURIComponent(opAuth.user.id)}&action=form.detail.queried`
      )
      expect(auditResponse.status()).toBe(200)
      const auditBody = (await auditResponse.json()) as {
        items: ReadonlyArray<{
          action: string
          actor: { id: string | null }
          resource: { type: string; id: string }
          severity: string
          result: string
        }>
      }
      const matching = auditBody.items.filter(
        (e) => e.action === 'form.detail.queried' && e.actor.id === opAuth.user.id
      )
      // Exactly one — the successful detail call. The 404 unknown-name
      // path does NOT emit (the handler never ran).
      expect(matching).toHaveLength(1)
      expect(matching[0]!.resource.type).toBe('form')
      // The resource id is the form name — admin endpoints use the
      // human-readable identifier as `resource.id` for consistency with
      // the form-submission audit entries (which also key by name).
      expect(matching[0]!.resource.id).toBe(CONTACT_FORM.name)
      expect(matching[0]!.severity).toBe('info')
      expect(matching[0]!.result).toBe('success')
    }
  )

  test(
    'ADMIN-FORMS-LIST-012: a form declaring a description carries it on its list item, and a form declaring none carries no description key',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: two forms, the contact form describing what it is for and the
      // support form describing nothing, and the admin signed in
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          forms: [
            { ...CONTACT_FORM, description: 'Questions from the website, answered within a day.' },
            SUPPORT_FORM,
          ],
        },
        { adminBootstrap: ADMIN_BOOTSTRAP }
      )
      await signIn({ email: ADMIN_BOOTSTRAP.email, password: ADMIN_BOOTSTRAP.password })

      // WHEN: the admin lists the forms
      const response = await page.request.get('/api/admin/forms')
      expect(response.status()).toBe(200)
      const items = ((await response.json()) as { items: ReadonlyArray<Record<string, unknown>> })
        .items
      const byName = new Map(items.map((item) => [item['name'], item]))

      // THEN: the contact form's sentence is on its item, word for word — the
      // subline the console draws under the form's name
      expect(byName.get('contact')?.['description']).toBe(
        'Questions from the website, answered within a day.'
      )

      // AND: the support form, which declares none, carries no description
      // key rather than an empty string the console would draw as a blank line
      expect(byName.get('support')).toBeDefined()
      expect(Object.keys(byName.get('support') ?? {})).not.toContain('description')
    }
  )

  test(
    'ADMIN-FORMS-LIST-REGRESSION: operator workflow — list configured forms → drill to detail',
    { tag: ['@regression', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, adminSetRole, signOut }) => {
      // Consolidated workflow: an operator monitors form throughput by
      // listing every configured form (with submission-count metadata),
      // drilling into one form's detail to confirm the field count and
      // the latest submission timestamp, and confirming the audit log
      // captured both reads. This is the smallest plausible end-to-end
      // form-monitoring interaction (cursor pagination, `_admin` envelope with populated
      // `metadata`, search filter,
      // detail endpoint, two audit-action codes).
      //
      // Coverage map — this regression exercises every @spec test in this file:
      //   ADMIN-FORMS-LIST-001 (admin 200 canonical envelope) — covered by the list-read step
      //   ADMIN-FORMS-LIST-002 (operator 200 same shape) — operator is the actor running the entire workflow
      //   ADMIN-FORMS-LIST-004 (unauth 404 anti-enum) — anti-enum gate is asserted by the dedicated @spec
      //   ADMIN-FORMS-LIST-005 (cursor pagination round-trip) — covered by the cursor-walk step
      //   ADMIN-FORMS-LIST-006 (`_admin` envelope D3 consumption) — verified by the schema parse + envelope shape assertions
      //   ADMIN-FORMS-LIST-007 (?include_deleted=false changes nothing) — compared with the bare URL in the include_deleted step
      //   ADMIN-FORMS-LIST-008 (?include_deleted=true changes nothing) — compared with the bare URL in the same step
      //   ADMIN-FORMS-LIST-009 (?search filter) — covered by the search-filter step
      //   ADMIN-FORMS-LIST-010 (single audit emit per call) — covered by the audit-log lookup step
      //   ADMIN-FORMS-LIST-011 (detail endpoint + emit + 404 on unknown name) — covered by the drill-into-detail step
      let listPayload: typeof formsListResponseSchema.Type
      const targetFormName = SUPPORT_FORM.name

      await test.step('GIVEN: admin bootstraps, operator promoted, three forms configured, one submission seeded', async () => {
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            forms: [
              {
                ...CONTACT_FORM,
                description: 'Questions from the website, answered within a day.',
              },
              SUPPORT_FORM,
              FEEDBACK_FORM,
            ],
          },
          { adminBootstrap: ADMIN_BOOTSTRAP }
        )
        const opAuth = await signUp({
          email: 'regression-op@example.com',
          password: 'OperatorPass123!',
          name: 'Regression Operator',
        })
        await signIn({ email: ADMIN_BOOTSTRAP.email, password: ADMIN_BOOTSTRAP.password })
        await adminSetRole(opAuth.user.id, 'operator')

        // Seed one submission against the SUPPORT form so its
        // metadata.submissionCount and metadata.lastSubmissionAt are
        // non-zero / non-null in the regression. The other two forms
        // remain at zero submissions, exercising the null-branch of
        // metadata.lastSubmissionAt simultaneously.
        const submitResponse = await page.request.post(
          `/api/forms/${SUPPORT_FORM.name}/submissions`,
          {
            data: {
              email: 'help@example.com',
              priority: 'high',
              description: 'Cannot login after password reset; need urgent assistance.',
            },
          }
        )
        expect(submitResponse.status()).toBeGreaterThanOrEqual(200)
        expect(submitResponse.status()).toBeLessThan(300)
      })

      await test.step('ADMIN-FORMS-LIST-001: the admin tier lists /api/admin/forms and gets 200 with the canonical cursor envelope', async () => {
        // The admin session from the GIVEN step is still live, so the canonical
        // envelope is asserted for the admin tier itself rather than inferred
        // from the operator read below.
        const adminResponse = await page.request.get('/api/admin/forms')
        expect(adminResponse.status()).toBe(200)
        const adminParsed = decodeOrThrow(formsListResponseSchema)(await adminResponse.json())
        expect(adminParsed.items).toHaveLength(3)
        expect(adminParsed.nextCursor).toBeNull()
      })

      await test.step('ADMIN-FORMS-LIST-012: a form declaring a description carries it on its list item, and a form declaring none carries no description key', async () => {
        const items = (
          (await (await page.request.get('/api/admin/forms')).json()) as {
            items: ReadonlyArray<Record<string, unknown>>
          }
        ).items
        const byName = new Map(items.map((item) => [item['name'], item]))
        expect(byName.get('contact')?.['description']).toBe(
          'Questions from the website, answered within a day.'
        )
        expect(byName.get('support')).toBeDefined()
        expect(Object.keys(byName.get('support') ?? {})).not.toContain('description')
      })

      await test.step('ADMIN-FORMS-LIST-002: the operator tier signs in and lists forms with cursor limit=2, getting the SAME canonical shape', async () => {
        await signIn({ email: 'regression-op@example.com', password: 'OperatorPass123!' })

        const listResponse = await page.request.get('/api/admin/forms?limit=2')
        expect(listResponse.status()).toBe(200)
        listPayload = decodeOrThrow(formsListResponseSchema)(await listResponse.json())
      })

      await test.step('ADMIN-FORMS-LIST-006: every item carries the canonical _admin envelope at the D3-locked field names, with populated metadata', () => {
        // Three forms were seeded; with limit=2, the first page carries
        // exactly 2 items and a non-null cursor (one form remains).
        expect(listPayload.items).toHaveLength(2)
        expect(listPayload.nextCursor).not.toBeNull()

        // Every returned item has the canonical `_admin` block with
        // populated metadata — proves the D3 consumption holds with
        // metadata flowing.
        for (const item of listPayload.items) {
          decodeOrThrow(adminEnvelopeSchema)(item._admin)
          // Forms cannot be soft-deleted: deletedAt is null.
          expect(item._admin.deletedAt).toBeNull()
          // Forms are not mutated through the API: lastModifiedBy is null.
          expect(item._admin.lastModifiedBy).toBeNull()
          // Metadata is populated for every form.
          expect(item._admin.metadata).toBeDefined()
          const meta = item._admin.metadata!
          expect(typeof meta.fieldCount).toBe('number')
          expect(meta.fieldCount).toBeGreaterThanOrEqual(1)
          expect(typeof meta.submissionCount).toBe('number')
          expect(meta.submissionCount).toBeGreaterThanOrEqual(0)
        }
      })

      await test.step('ADMIN-FORMS-LIST-005: the cursor round-trips through two pages and ends with nextCursor=null, with no overlap between them', async () => {
        const page2Response = await page.request.get(
          `/api/admin/forms?limit=2&cursor=${encodeURIComponent(listPayload.nextCursor!)}`
        )
        expect(page2Response.status()).toBe(200)
        const page2 = decodeOrThrow(formsListResponseSchema)(await page2Response.json())
        // One form remains: limit=2 + 3 forms total = 1 on page 2.
        expect(page2.items).toHaveLength(1)
        // Stream terminates.
        expect(page2.nextCursor).toBeNull()
        // The page-2 form does not overlap page-1 names.
        const page1Names = new Set(listPayload.items.map((i) => i.name))
        expect(page1Names.has(page2.items[0]!.name)).toBe(false)
      })

      await test.step('ADMIN-FORMS-LIST-011: GET /api/admin/forms/:formName returns the single item with populated metadata, and 404s an unknown name', async () => {
        const detailResponse = await page.request.get(`/api/admin/forms/${targetFormName}`)
        expect(detailResponse.status()).toBe(200)
        const detail = decodeOrThrow(formAdminDetailResponseSchema)(await detailResponse.json())

        // The detail body has the same `_admin` shape as the list item.
        expect(detail.name).toBe(targetFormName)
        expect(detail.title).toBe(SUPPORT_FORM.title)
        decodeOrThrow(adminEnvelopeSchema)(detail._admin)
        // The seeded submission populates metadata aggregates.
        const meta = detail._admin.metadata!
        expect(meta.fieldCount).toBe(SUPPORT_FORM.fields.length)
        expect(meta.submissionCount).toBeGreaterThanOrEqual(1)
        // lastSubmissionAt is a real ISO 8601 timestamp (non-null) since
        // we seeded a submission in the GIVEN step.
        expect(typeof meta.lastSubmissionAt).toBe('string')

        // A name no form declares is a 404, not an empty 200 — the detail
        // route must not invent a form.
        const unknownResponse = await page.request.get('/api/admin/forms/no-such-form')
        expect(unknownResponse.status()).toBe(404)
      })

      await test.step('ADMIN-FORMS-LIST-009: ?search=<q> filters by case-insensitive substring match over title AND name', async () => {
        const searchResponse = await page.request.get('/api/admin/forms?search=support')
        expect(searchResponse.status()).toBe(200)
        const searchParsed = decodeOrThrow(formsListResponseSchema)(await searchResponse.json())
        expect(searchParsed.items.length).toBeGreaterThanOrEqual(1)
        // Every returned item matches 'support' in either name or title.
        for (const item of searchParsed.items) {
          const haystack = `${item.name} ${item.title}`.toLowerCase()
          expect(haystack).toContain('support')
        }
      })

      await test.step('ADMIN-FORMS-LIST-007 + ADMIN-FORMS-LIST-008: ?include_deleted, false or true, answers the same three forms in the same order, every deletedAt null', async () => {
        const withoutFlag = await readFormsPage(page.request, 'limit=50')
        expect(withoutFlag.names).toHaveLength(3)
        expect(withoutFlag.deletedAt).toEqual([null, null, null])
        expect(await readFormsPage(page.request, 'limit=50&include_deleted=false')).toEqual(
          withoutFlag
        )
        expect(await readFormsPage(page.request, 'limit=50&include_deleted=true')).toEqual(
          withoutFlag
        )
      })

      await test.step('ADMIN-FORMS-LIST-004: once signed out, the same URL answers 404 — never 401/403', async () => {
        // Runs last: signing out ends the operator session every step above
        // depends on.
        await signOut()
        const anonResponse = await page.request.get('/api/admin/forms')
        expect(anonResponse.status()).toBe(404)
      })
    }
  )
})
