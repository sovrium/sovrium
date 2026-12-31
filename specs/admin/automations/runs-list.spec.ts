/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for `GET /api/admin/automations/runs` and `GET /api/admin/automations/runs/:runId`.
 *
 * Source story: docs/user-stories/as-business-admin/automations/automations-runs-list.md
 * Schemas:
 *   - Response (list)   — src/domain/models/api/admin/automations/runs-list.ts (`automationsRunsListResponseSchema`)
 *   - Response (detail) — src/domain/models/api/admin/automations/runs-list.ts (`automationsRunsDetailResponseSchema`)
 *   - Item shape         — src/domain/models/api/admin/automations/runs-list.ts (`automationRunAdminItemSchema`)
 *   - `_admin` envelope (CC-1) — src/domain/models/api/admin/envelope/admin-envelope.ts
 *   - Cursor pagination  — src/domain/models/api/cursor-pagination.ts
 *   - Audit emit          — src/domain/models/api/admin/audit-log/action-catalog.ts
 *     (`automation.runs.list.queried`, `automation.runs.detail.queried`)
 *   - Handler (D9) — src/presentation/api/admin/automations-routes.ts
 *
 * The keystone of the admin list-endpoint
 * pattern. Locks ADR-012 D2 (`?include_deleted` is accepted) and D3 (`_admin` envelope shape).
 *
 * Two-tier RBAC (admin / operator). Locked.
 * Anti-enumeration 404 for non-admin tiers, unauthenticated, and
 *            unknown run ids on the detail endpoint.
 * Schema reuse rule — admin item is `runSchema.extend({ _admin })`.
 *
 * The twelve @spec tests exhaustively cover one binding decision or filter
 * per case: RBAC ×3, anti-enum ×1, cursor pagination ×1, status filter ×1,
 * automationName filter ×1, `_admin` envelope shape ×1, `?include_deleted`
 * without effect ×2, list audit emit ×1, detail endpoint ×1.
 * The @regression consolidates them into the operator's smallest plausible
 * end-to-end automation incident-triage workflow (list → detail → audit log).
 */

import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  automationRunAdminItemSchema,
  automationsRunsDetailResponseSchema,
  automationsRunsListResponseSchema,
} from '@/domain/models/api/admin/automations'
import { saveConsoleLanguage } from '@/specs/admin/console/_helpers'
import { test, expect, freshOnFirstBoot, type ExecuteQueryFn } from '@/specs/fixtures'
import { defaultDialect } from '@/specs/fixtures/default-database'
import { lit, sqlFor } from '@/specs/helpers/account-erasure'
import type { APIRequestContext, Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

// ─── Fixtures shared across tests ─────────────────────────────────────────

/**
 * A minimal automation definition reused across every test in this file.
 *
 * The trigger and action are real, production-ready shapes — the action returns a deterministic
 * payload so trigger calls produce `status: completed` runs (NOT failed),
 * letting AC-006 (status filter) flip a separate automation to failure.
 */
const HAPPY_AUTOMATION = {
  name: 'happy-path-automation',
  trigger: { type: 'webhook', method: 'POST' },
  actions: [
    {
      name: 'noop',
      type: 'code',
      operator: 'runTypescript',
      props: { code: 'async function execute() { return { ok: true } }' },
    },
  ],
} as const

/**
 * A second automation that throws — produces `status: failed` runs so the
 * `?status=failed` filter (AC-006) has at least one matching row in the
 * result set without depending on flake.
 */
const FAILING_AUTOMATION = {
  name: 'failing-automation',
  trigger: { type: 'webhook', method: 'POST' },
  actions: [
    {
      // Step name must be alphanumeric + underscore per the canonical Action
      // base schema (`src/domain/models/app/automations/actions/base.ts`
      // line 17 — `/^[a-zA-Z][a-zA-Z0-9_]*$/`). Hyphens are not allowed.
      name: 'alwaysThrows',
      type: 'code',
      operator: 'runTypescript',
      props: {
        code: 'async function execute() { throw new Error("intentional failure for AC-006") }',
      },
    },
  ],
} as const

/**
 * Minimal admin bootstrap reused across tests. Centralizing these literals
 * keeps the test file scannable and prevents typos that would silently
 * de-couple two related GIVEN clauses.
 */
/**
 * `-042`: a contact form that writes a lead, an automation on the form and
 * one on the lead each submission writes, and a third automation started by a
 * webhook, so the history holds runs no submission started.
 */
const SUBMISSION_RUNS_NOOP = {
  name: 'noop',
  type: 'code',
  operator: 'runTypescript',
  props: { code: 'async function execute() { return { ok: true } }' },
} as const

const SUBMISSION_RUNS_APP = {
  name: 'runs-by-submission',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'leads',
      fields: [
        { id: 1, name: 'email', type: 'email' as const, required: true },
        { id: 2, name: 'message', type: 'long-text' as const },
      ],
    },
  ],
  forms: [
    {
      id: 1,
      name: 'contact-us',
      title: 'Contact Us',
      submitTo: { table: 'leads' as const },
      fields: [
        { kind: 'table-field' as const, column: 'email', label: 'Work email' },
        { kind: 'table-field' as const, column: 'message', label: 'Message' },
      ],
    },
  ],
  automations: [
    {
      name: 'acknowledge-enquiry',
      trigger: { type: 'form' as const, form: 'contact-us' },
      actions: [SUBMISSION_RUNS_NOOP],
    },
    {
      name: 'route-new-lead',
      trigger: { type: 'record' as const, table: 'leads', events: ['create' as const] },
      actions: [SUBMISSION_RUNS_NOOP],
    },
  ],
}

/**
 * Sends two contact submissions, waits for their four runs, and answers the
 * two submission ids as the ledger holds them.
 */
async function seedTwoSubmissionsWithRuns(
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn
): Promise<{ readonly first: string; readonly second: string }> {
  for (const email of ['ines.garnier@example.com', 'tomas.rivera@example.com']) {
    const sent = await request.post('/api/forms/contact-us/submissions', {
      data: { email, message: 'Could you send a quote?' },
    })
    expect(sent.status()).toBe(201)
  }
  await expect
    .poll(async () => {
      const body = (await (await request.get('/api/admin/automations/runs')).json()) as {
        readonly total: number
      }
      return body.total
    })
    .toBe(4)
  const idOf = async (email: string): Promise<string> => {
    const result = await executeQuery(
      `SELECT id FROM system.form_submissions WHERE form_name = 'contact-us' AND data->>'email' = $1`,
      [email]
    )
    return (result.rows as ReadonlyArray<{ readonly id: string }>)[0]!.id
  }
  return {
    first: await idOf('ines.garnier@example.com'),
    second: await idOf('tomas.rivera@example.com'),
  }
}

/** The runs `?submissionId=` answers, as (automation, run id) pairs, with the status. */
async function runsOfSubmission(
  request: APIRequestContext,
  query: string
): Promise<{
  readonly status: number
  readonly items: ReadonlyArray<{ readonly id: string; readonly automationName: string }>
}> {
  const response = await request.get(`/api/admin/automations/runs?${query}`)
  if (response.status() !== 200) return { status: response.status(), items: [] }
  const body = (await response.json()) as {
    readonly items: ReadonlyArray<{ readonly id: string; readonly automationName: string }>
  }
  return { status: 200, items: body.items }
}

const ADMIN_BOOTSTRAP = {
  email: 'admin@example.com',
  password: 'AdminPass123!',
  name: 'Runs List Admin',
} as const

/**
 * A two-step stock check whose first step logs at three levels and whose second
 * logs nothing — the pair ADMIN-AUTOMATIONS-RUNS-LIST-019 reads back from the
 * admin run detail. Both steps complete, so the run is a plain success and the
 * logs are the only thing under test.
 */
const STOCK_CHECK_AUTOMATION = {
  name: 'stock-check',
  trigger: { type: 'webhook', method: 'POST' },
  actions: [
    {
      name: 'checkStock',
      type: 'code',
      operator: 'runTypescript',
      props: {
        code: "async function execute(context: CodeContext) { context.log.info('checking SKU-4471'); context.log.warn('3 units left, below the reorder point of 10'); context.log.error('supplier feed unreachable, reorder not placed'); return { units: 3 } }",
      },
    },
    {
      name: 'recordCheck',
      type: 'code',
      operator: 'runTypescript',
      props: { code: 'async function execute() { return { recorded: true } }' },
    },
  ],
} as const

/**
 * Trigger N runs of the given automation by POSTing to its webhook. The
 * webhook fires the automation synchronously (per `triggerResponseSchema`)
 * so by the time this function returns, every run is persisted in
 * `automation_runs` with a `started_at` timestamp.
 *
 * Returns the array of triggered run ids so the caller can correlate
 * with the admin list response.
 *
 * Typed against Playwright's `APIRequestContext` rather than a structural
 * type so the helper accepts `page.request` directly without callers
 * having to cast at every call site.
 */
async function triggerRuns(
  request: APIRequestContext,
  automationName: string,
  count: number
): Promise<ReadonlyArray<string>> {
  const ids: Array<string> = []
  for (let i = 0; i < count; i += 1) {
    const response = await request.post(`/api/automations/${automationName}/webhook`, {
      data: { invocation: i, ts: new Date().toISOString() },
    })

    expect(response.status()).toBeGreaterThanOrEqual(200)
    const body = (await response.json()) as { readonly id?: string }
    if (body.id) {
      ids.push(body.id)
    }
  }
  return ids
}

/** One page of the run history, reduced to what `?include_deleted` could change. */
async function readRunsPage(request: APIRequestContext, query: string) {
  const response = await request.get(`/api/admin/automations/runs?${query}`)
  expect(response.status(), `?${query} is accepted`).toBe(200)
  const { items, total, nextCursor } = decodeOrThrow(automationsRunsListResponseSchema)(
    await response.json()
  )
  return {
    ids: items.map((item) => item.id),
    deletedAt: items.map((item) => item._admin.deletedAt),
    total,
    nextCursor,
  }
}

/**
 * A stock sync that starts two ways, each entry NAMED with a word that is not
 * its type: `?triggerName=webhook` must not find the `warehouse` run, so a
 * filter that matched on the type, or ignored the parameter, cannot pass.
 */
const SYNC_STOCK_AUTOMATION = {
  name: 'sync-stock',
  triggers: [
    { type: 'webhook', method: 'POST', name: 'warehouse' },
    { type: 'manual', name: 'on-demand' },
  ],
  actions: [
    {
      name: 'countStock',
      type: 'code',
      operator: 'runTypescript',
      props: { code: 'async function execute() { return { synced: 42 } }' },
    },
  ],
} as const

/**
 * Seed one run per road: the warehouse webhook and the manual entry of
 * `sync-stock`, and the unnamed webhook of {@link HAPPY_AUTOMATION}. Resolves
 * once all three are recorded, so a filter assertion never races the writes.
 */
async function seedOneRunPerTrigger(request: APIRequestContext): Promise<void> {
  const warehouse = await request.post('/api/automations/sync-stock/webhook', {
    data: { sku: 'CHAIR-OAK-01' },
  })
  expect(warehouse.status()).toBe(200)
  const onDemand = await request.post('/api/automations/sync-stock/trigger', { data: {} })
  expect(onDemand.ok()).toBe(true)
  await triggerRuns(request, HAPPY_AUTOMATION.name, 1)
  await expect
    .poll(async () => {
      const response = await request.get('/api/admin/automations/runs')
      if (!response.ok()) return 0
      return ((await response.json()) as { readonly items?: readonly unknown[] }).items?.length ?? 0
    })
    .toBe(3)
}

/** The runs `?triggerName=` (plus any other filters) leaves, decoded against the contract. */
async function runsByTrigger(
  request: APIRequestContext,
  query: Readonly<Record<string, string>>
): Promise<
  ReadonlyArray<{
    readonly automationName: string
    readonly triggerType: string
    readonly triggerName: string
  }>
> {
  const response = await request.get(
    `/api/admin/automations/runs?${new URLSearchParams(query).toString()}`
  )
  expect(response.status()).toBe(200)
  return decodeOrThrow(automationsRunsListResponseSchema)(await response.json()).items
}

test.describe('US-ADMIN-AUTOMATIONS-RUNS-LIST: list automation runs with operator-grade extras', () => {
  test(
    'ADMIN-AUTOMATIONS-RUNS-LIST-001: admin role receives 200 with the canonical cursor envelope',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: A Sovrium app with one configured automation and an admin
      // bootstrapped via the Better Auth admin plugin's first-user-admin
      // path. We trigger one run so the response carries at least one item
      // and the `_admin` envelope assertion has real data to check.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [HAPPY_AUTOMATION],
        },
        { adminBootstrap: ADMIN_BOOTSTRAP }
      )
      await signIn({ email: ADMIN_BOOTSTRAP.email, password: ADMIN_BOOTSTRAP.password })
      await triggerRuns(page.request, HAPPY_AUTOMATION.name, 1)

      // WHEN: Admin reads `/api/admin/automations/runs`
      const response = await page.request.get('/api/admin/automations/runs')

      // THEN: 200 with a body that parses cleanly against the canonical
      // cursor envelope schema. The schema parser enforces shape; we
      // additionally assert the operator-visible invariants so a future
      // schema relaxation does not silently drop a field the dashboard
      // tile depends on.
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(automationsRunsListResponseSchema)(await response.json())
      expect(Array.isArray(parsed.items)).toBe(true)
      expect(parsed.items.length).toBeGreaterThanOrEqual(1)
      // nextCursor is either null (final page) or an opaque string.
      expect(parsed.nextCursor === null || typeof parsed.nextCursor === 'string').toBe(true)

      // AND: every item carries the public Run fields AND the `_admin`
      // envelope. The schema parser already enforces this; we double-check
      // with a defensive assertion so a future schema relaxation cannot
      // silently drop the envelope.
      const first = parsed.items[0]!
      expect(first.id).toBeDefined()
      expect(first.status).toBeDefined()
      expect(first.startedAt).toBeDefined()
      expect(first._admin).toBeDefined()
    }
  )

  test(
    'ADMIN-AUTOMATIONS-RUNS-LIST-002: operator role receives 200 with the same canonical shape',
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
          automations: [HAPPY_AUTOMATION],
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
      await triggerRuns(page.request, HAPPY_AUTOMATION.name, 2)

      // WHEN: Operator signs in and reads the list endpoint
      await signIn({ email: 'operator@example.com', password: 'OperatorPass123!' })
      const response = await page.request.get('/api/admin/automations/runs')

      // THEN: 200 with the same canonical shape — operators can read.
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(automationsRunsListResponseSchema)(await response.json())
      expect(parsed.items.length).toBeGreaterThanOrEqual(2)
      // Every item retains the `_admin` envelope across roles — the
      // shape does not vary by RBAC tier.
      for (const item of parsed.items) {
        expect(item._admin).toBeDefined()
        expect(item._admin.deletedAt === null || typeof item._admin.deletedAt === 'string').toBe(
          true
        )
      }
    }
  )

  test(
    'ADMIN-AUTOMATIONS-RUNS-LIST-004: unauthenticated caller receives 404 (not 401/403) per anti-enumeration',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signOut }) => {
      // GIVEN: A running Sovrium app with auth enabled, and a fully signed-out
      // page context (defensive: a restart keeps the database and the browser its
      // cookies, so an earlier session could still be valid).
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [HAPPY_AUTOMATION],
      })
      await signOut()

      // WHEN: Unauthenticated caller hits the endpoint
      const response = await page.request.get('/api/admin/automations/runs')

      // THEN: 404 — the anti-enumeration rule (keystone §6.4) forbids 401/403
      // because either would leak the existence of the admin route surface.
      expect(response.status()).toBe(404)
    }
  )

  test(
    'ADMIN-AUTOMATIONS-RUNS-LIST-005: cursor pagination round-trips through three pages and ends with nextCursor=null',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: Five runs persisted (we'll request limit=2 to force three
      // pages: first 2 + next 2 + final 1). Triggering 5 webhook calls is
      // a real user pattern — operators do not rely on synthetic data, so
      // this seeds via the same public endpoint a real client would.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [HAPPY_AUTOMATION],
        },
        { adminBootstrap: ADMIN_BOOTSTRAP }
      )
      await signIn({ email: ADMIN_BOOTSTRAP.email, password: ADMIN_BOOTSTRAP.password })
      await triggerRuns(page.request, HAPPY_AUTOMATION.name, 5)

      // WHEN: Admin requests page 1 with limit=2
      const page1Response = await page.request.get('/api/admin/automations/runs?limit=2')
      expect(page1Response.status()).toBe(200)
      const page1 = decodeOrThrow(automationsRunsListResponseSchema)(await page1Response.json())

      // THEN: First page returns ≤2 items and a non-null cursor
      expect(page1.items.length).toBeLessThanOrEqual(2)
      expect(page1.items.length).toBeGreaterThanOrEqual(1)
      expect(page1.nextCursor).not.toBeNull()
      expect(typeof page1.nextCursor).toBe('string')

      // WHEN: Admin applies the cursor for page 2
      const page2Response = await page.request.get(
        `/api/admin/automations/runs?limit=2&cursor=${encodeURIComponent(page1.nextCursor!)}`
      )
      expect(page2Response.status()).toBe(200)
      const page2 = decodeOrThrow(automationsRunsListResponseSchema)(await page2Response.json())

      // THEN: Second page returns the next batch and the items do NOT
      // overlap with page 1 — cursor stability under sort `(startedAt DESC,
      // id ASC)`.
      expect(page2.items.length).toBeGreaterThanOrEqual(1)
      const page1Ids = new Set(page1.items.map((i) => i.id))
      for (const item of page2.items) {
        expect(page1Ids.has(item.id)).toBe(false)
      }

      // WHEN: Admin walks to the final page (we keep paginating until
      // nextCursor=null; with 5 runs at limit=2 this is page 3).
      let cursor: string | null = page2.nextCursor
      let lastPageItemCount = page2.items.length
      while (cursor !== null) {
        const nextResponse = await page.request.get(
          `/api/admin/automations/runs?limit=2&cursor=${encodeURIComponent(cursor)}`
        )
        expect(nextResponse.status()).toBe(200)
        const parsed = decodeOrThrow(automationsRunsListResponseSchema)(await nextResponse.json())
        cursor = parsed.nextCursor
        lastPageItemCount = parsed.items.length
      }

      // THEN: Stream terminates with nextCursor=null. The final page may
      // carry fewer than `limit` items.
      expect(cursor).toBeNull()
      expect(lastPageItemCount).toBeGreaterThanOrEqual(0)
      expect(lastPageItemCount).toBeLessThanOrEqual(2)
    }
  )

  test(
    'ADMIN-AUTOMATIONS-RUNS-LIST-006: ?status=failed returns only items whose status field equals failed',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: A mix of one happy + one failing automation. Each is
      // triggered twice so the status filter has multiple rows on each
      // side and the assertion is not a single-row coincidence.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [HAPPY_AUTOMATION, FAILING_AUTOMATION],
        },
        { adminBootstrap: ADMIN_BOOTSTRAP }
      )
      await signIn({ email: ADMIN_BOOTSTRAP.email, password: ADMIN_BOOTSTRAP.password })
      await triggerRuns(page.request, HAPPY_AUTOMATION.name, 2)
      await triggerRuns(page.request, FAILING_AUTOMATION.name, 2)

      // WHEN: Admin filters by ?status=failed
      const response = await page.request.get('/api/admin/automations/runs?status=failed')

      // THEN: 200 with at least the two failing-automation runs, and
      // every returned item has status === 'failed'.
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(automationsRunsListResponseSchema)(await response.json())
      expect(parsed.items.length).toBeGreaterThanOrEqual(2)
      for (const item of parsed.items) {
        expect(item.status).toBe('failed')
      }
    }
  )

  test(
    'ADMIN-AUTOMATIONS-RUNS-LIST-007: ?automationName=<name> scopes to one automation; AND-combines with ?status=',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: Two automations with different names, each triggered. The
      // ?automationName filter must narrow to one set; combining with
      // ?status further narrows.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [HAPPY_AUTOMATION, FAILING_AUTOMATION],
        },
        { adminBootstrap: ADMIN_BOOTSTRAP }
      )
      await signIn({ email: ADMIN_BOOTSTRAP.email, password: ADMIN_BOOTSTRAP.password })
      await triggerRuns(page.request, HAPPY_AUTOMATION.name, 1)
      await triggerRuns(page.request, FAILING_AUTOMATION.name, 1)

      // WHEN: Admin filters by ?automationName=happy-path-automation
      const happyResponse = await page.request.get(
        `/api/admin/automations/runs?automationName=${HAPPY_AUTOMATION.name}`
      )
      expect(happyResponse.status()).toBe(200)
      const happyParsed = decodeOrThrow(automationsRunsListResponseSchema)(
        await happyResponse.json()
      )

      // THEN: Every returned item belongs to the happy automation; none
      // belong to the failing automation.
      expect(happyParsed.items.length).toBeGreaterThanOrEqual(1)
      for (const item of happyParsed.items) {
        expect(item.automationName).toBe(HAPPY_AUTOMATION.name)
      }

      // WHEN: Admin AND-combines with ?status=completed (which should
      // narrow further — the failing automation never produces 'completed'
      // runs so this is the same set as above).
      const andResponse = await page.request.get(
        `/api/admin/automations/runs?automationName=${HAPPY_AUTOMATION.name}&status=completed`
      )
      expect(andResponse.status()).toBe(200)
      const andParsed = decodeOrThrow(automationsRunsListResponseSchema)(await andResponse.json())

      // THEN: Every item satisfies BOTH filters.
      expect(andParsed.items.length).toBeGreaterThanOrEqual(1)
      for (const item of andParsed.items) {
        expect(item.automationName).toBe(HAPPY_AUTOMATION.name)
        expect(item.status).toBe('completed')
      }
    }
  )

  test(
    'ADMIN-AUTOMATIONS-RUNS-LIST-008: each item carries the canonical _admin envelope at the D3-locked field names',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: A handful of runs across both automations so the response
      // has multiple items to spot-check the envelope on.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [HAPPY_AUTOMATION, FAILING_AUTOMATION],
        },
        { adminBootstrap: ADMIN_BOOTSTRAP }
      )
      await signIn({ email: ADMIN_BOOTSTRAP.email, password: ADMIN_BOOTSTRAP.password })
      await triggerRuns(page.request, HAPPY_AUTOMATION.name, 2)
      await triggerRuns(page.request, FAILING_AUTOMATION.name, 1)

      // WHEN: Admin reads the list
      const response = await page.request.get('/api/admin/automations/runs')

      // THEN: Each item parses against the canonical admin item schema —
      // and the canonical fields land at the LOCKED names. Per ADR-012
      // any rename here requires re-opening ADR-012 D3.
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(automationsRunsListResponseSchema)(await response.json())
      expect(parsed.items.length).toBeGreaterThanOrEqual(3)

      for (const item of parsed.items) {
        // Each item is also valid against the standalone item schema —
        // proves the list and detail responses share the SAME shape.
        const itemParsed = decodeOrThrow(automationRunAdminItemSchema)(item)

        // ── D3 field-naming lock — assert the canonical block fields ─────
        expect(itemParsed._admin).toBeDefined()
        //     `eventCount` / `_audit_count`. This locks the field name.
        // (2) lastModifiedBy — actor block or null. NOT a string user id.
        if (itemParsed._admin.lastModifiedBy !== null) {
          expect(itemParsed._admin.lastModifiedBy.type).toMatch(
            /^(user|system|api-token|automation)$/
          )
          expect(itemParsed._admin.lastModifiedBy.role).toMatch(/^(admin|operator|system)$/)
        }
        // (3) deletedAt — always present, always null: a run is never
        //     soft-deleted.
        expect(itemParsed._admin.deletedAt).toBeNull()
      }
    }
  )

  test(
    'ADMIN-AUTOMATIONS-RUNS-LIST-009: ?include_deleted=false is accepted and answers the same list as no parameter',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: Five runs of two automations, read three at a time, so a flag
      // that added, dropped or reordered a run would change the page or `total`.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [HAPPY_AUTOMATION, FAILING_AUTOMATION],
        },
        { adminBootstrap: ADMIN_BOOTSTRAP }
      )
      await signIn({ email: ADMIN_BOOTSTRAP.email, password: ADMIN_BOOTSTRAP.password })
      await triggerRuns(page.request, HAPPY_AUTOMATION.name, 3)
      await triggerRuns(page.request, FAILING_AUTOMATION.name, 2)

      // WHEN: Admin reads the list without the flag, then with ?include_deleted=false
      const withoutFlag = await readRunsPage(page.request, 'limit=3')
      const withFalse = await readRunsPage(page.request, 'limit=3&include_deleted=false')

      // THEN: The page without the flag holds three of the five runs
      expect(withoutFlag.ids).toHaveLength(3)
      expect(withoutFlag.total).toBe(5)

      // AND: Spelling the default out answers that same page, in the same order
      expect(withFalse).toEqual(withoutFlag)
    }
  )

  test(
    'ADMIN-AUTOMATIONS-RUNS-LIST-010: ?include_deleted=true is accepted and changes nothing: same runs, same order, same total, every deletedAt null',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: Five runs of two automations, read three at a time, so a flag
      // that added, dropped or reordered a run would change the page or `total`.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [HAPPY_AUTOMATION, FAILING_AUTOMATION],
        },
        { adminBootstrap: ADMIN_BOOTSTRAP }
      )
      await signIn({ email: ADMIN_BOOTSTRAP.email, password: ADMIN_BOOTSTRAP.password })
      await triggerRuns(page.request, HAPPY_AUTOMATION.name, 3)
      await triggerRuns(page.request, FAILING_AUTOMATION.name, 2)

      // WHEN: Admin reads the list without the flag, then with ?include_deleted=true
      const withoutFlag = await readRunsPage(page.request, 'limit=3')
      const withTrue = await readRunsPage(page.request, 'limit=3&include_deleted=true')

      // THEN: The page without the flag holds three of the five runs
      expect(withoutFlag.ids).toHaveLength(3)
      expect(withoutFlag.total).toBe(5)

      // AND: Asking for deleted runs answers that same page: a run is never
      // soft-deleted, so the flag has nothing to add.
      expect(withTrue).toEqual(withoutFlag)
      expect(withTrue.deletedAt).toEqual([null, null, null])
    }
  )

  test(
    'ADMIN-AUTOMATIONS-RUNS-LIST-011: each successful list call emits exactly one automation.runs.list.queried audit-log entry',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, adminSetRole }) => {
      // GIVEN: A Sovrium app with admin bootstrapped and a dedicated
      // operator promoted via the auth admin plugin. Using a dedicated
      // operator (not the bootstrapped admin) keeps the actorId filter
      // unambiguous when we query the audit log below.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [HAPPY_AUTOMATION],
        },
        { adminBootstrap: ADMIN_BOOTSTRAP }
      )
      const opAuth = await signUp({
        email: 'list-emit-op@example.com',
        password: 'OperatorPass123!',
        name: 'List Emit Operator',
      })
      await signIn({ email: ADMIN_BOOTSTRAP.email, password: ADMIN_BOOTSTRAP.password })
      await adminSetRole(opAuth.user.id, 'operator')
      await triggerRuns(page.request, HAPPY_AUTOMATION.name, 1)

      // WHEN: Operator reads the list endpoint exactly once
      await signIn({ email: 'list-emit-op@example.com', password: 'OperatorPass123!' })
      const listResponse = await page.request.get('/api/admin/automations/runs')
      expect(listResponse.status()).toBe(200)

      // AND: Operator queries the audit log filtered by their actorId so
      // the assertion does not depend on what other audit entries the test
      // setup produced (signups, role changes, sign-ins).
      const auditResponse = await page.request.get(
        `/api/admin/audit-log?actorId=${encodeURIComponent(opAuth.user.id)}&action=automation.runs.list.queried`
      )

      // THEN: 200 with exactly one matching entry — the audit-log
      // pagination de-dupe rule means a single emit per HTTP call, NOT
      // one-per-cursor (this call had no cursor, but the rule applies
      // either way).
      expect(auditResponse.status()).toBe(200)
      const auditBody = (await auditResponse.json()) as {
        items: ReadonlyArray<{
          action: string
          actor: { id: string | null; type: string; role: string }
          resource: { type: string; id?: string }
          severity: string
          result: string
        }>
      }
      const matching = auditBody.items.filter(
        (e) => e.action === 'automation.runs.list.queried' && e.actor.id === opAuth.user.id
      )
      expect(matching).toHaveLength(1)

      // AND: The emitted entry has the canonical shape.
      const emit = matching[0]!
      expect(emit.actor.type).toBe('user')
      expect(emit.actor.role).toBe('operator')
      expect(emit.resource.type).toBe('automation.run')
      expect(emit.severity).toBe('info')
      expect(emit.result).toBe('success')
    }
  )

  test(
    'ADMIN-AUTOMATIONS-RUNS-LIST-012: GET /api/admin/automations/runs/:runId returns single item, emits detail.queried, 404 on unknown id',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, adminSetRole }) => {
      // GIVEN: A Sovrium app with admin bootstrapped, a dedicated
      // operator, and one run persisted. We capture the run id from the
      // list endpoint so the detail call has a real id (NOT a synthetic
      // UUID that may not exist in the DB).
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [HAPPY_AUTOMATION],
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
      await triggerRuns(page.request, HAPPY_AUTOMATION.name, 1)

      // WHEN: Operator reads the list to capture a real run id
      await signIn({ email: 'detail-emit-op@example.com', password: 'OperatorPass123!' })
      const listResponse = await page.request.get('/api/admin/automations/runs')
      expect(listResponse.status()).toBe(200)
      const list = decodeOrThrow(automationsRunsListResponseSchema)(await listResponse.json())
      expect(list.items.length).toBeGreaterThanOrEqual(1)
      const runId = list.items[0]!.id

      // AND: Operator drills into the detail endpoint with the real id
      const detailResponse = await page.request.get(`/api/admin/automations/runs/${runId}`)
      expect(detailResponse.status()).toBe(200)

      // THEN: The detail response parses against the detail schema and
      // carries the same `_admin` block as the list item.
      const detail = decodeOrThrow(automationsRunsDetailResponseSchema)(await detailResponse.json())
      expect(detail.id).toBe(runId)
      expect(detail._admin).toBeDefined()

      // AND: An unknown UUID returns 404 per the anti-enum contract.
      // Use a syntactically valid UUID that does not exist in the DB so
      // the test exercises the 404 path (NOT the 400 / parameter-shape
      // path). UUIDs are 16 hex chars × 8 segments, so 'ffffffff-ffff-...'
      // is valid syntax that no real run will match.
      const unknownId = 'ffffffff-ffff-4fff-ffff-ffffffffffff'
      const unknownResponse = await page.request.get(`/api/admin/automations/runs/${unknownId}`)
      expect(unknownResponse.status()).toBe(404)

      // AND: The audit log records exactly one detail.queried emit (NOT
      // two — the unknown-id call MUST short-circuit before emit because
      // anti-enum applies BEFORE the handler completes). We filter by
      // the operator's actor id to scope the assertion.
      const auditResponse = await page.request.get(
        `/api/admin/audit-log?actorId=${encodeURIComponent(opAuth.user.id)}&action=automation.runs.detail.queried`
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
        (e) => e.action === 'automation.runs.detail.queried' && e.actor.id === opAuth.user.id
      )
      // Exactly one — the successful detail call. The 404 unknown-id
      // path does NOT emit (the handler never ran).
      expect(matching).toHaveLength(1)
      expect(matching[0]!.resource.type).toBe('automation.run')
      expect(matching[0]!.resource.id).toBe(runId)
      expect(matching[0]!.severity).toBe('info')
      expect(matching[0]!.result).toBe('success')
    }
  )

  test(
    'ADMIN-AUTOMATIONS-RUNS-LIST-019: the run detail gives every step a logs array — code-step entries in call order, an empty array for a step that logged nothing, and a malformed stored entry dropped rather than failing the read',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: an admin-bootstrapped app whose automation runs TWO steps — a
      // code step that logs at three levels while it checks a stock level, and
      // a second code step that writes nothing to its log.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [STOCK_CHECK_AUTOMATION],
        },
        { adminBootstrap: ADMIN_BOOTSTRAP, databaseEngine: 'postgres' }
      )
      await signIn({ email: ADMIN_BOOTSTRAP.email, password: ADMIN_BOOTSTRAP.password })
      const [runId] = await triggerRuns(page.request, STOCK_CHECK_AUTOMATION.name, 1)
      expect(runId).toBeDefined()

      // WHEN: the operator opens that run's ADMIN detail — the read the console
      // draws, as opposed to the public run read that already carries logs.
      const readSteps = async () => {
        const response = await page.request.get(`/api/admin/automations/runs/${runId}`)
        expect(response.status()).toBe(200)
        const body = (await response.json()) as {
          readonly steps: ReadonlyArray<{ readonly name: string; readonly logs?: unknown }>
        }
        return body.steps
      }
      const steps = await readSteps()

      // THEN: the logging step carries its three entries, in call order, each a
      // `{ level, message }` pair whose level is the engine's own word.
      expect(steps.map((step) => step.name)).toEqual(['checkStock', 'recordCheck'])
      expect(steps[0]!.logs).toEqual([
        { level: 'info', message: 'checking SKU-4471' },
        { level: 'warn', message: '3 units left, below the reorder point of 10' },
        { level: 'error', message: 'supplier feed unreachable, reorder not placed' },
      ])

      // AND: the silent step carries an EMPTY array — not an absent key, not
      // null — so a console can list it and show its own "nothing logged" line.
      expect(steps[1]!.logs).toEqual([])

      // WHEN: the stored log column of the first step holds entries the engine
      // would never write — an unknown level, a bare string, an entry with no
      // level — alongside one well-formed entry.
      await executeQuery(
        `UPDATE system.automation_run_steps
            SET logs = $1::jsonb
          WHERE run_id = $2 AND step_index = 0`,
        [
          JSON.stringify([
            { level: 'trace', message: 'not a level the engine writes' },
            'not an entry',
            { level: 'warn', message: 'stock re-checked after the feed recovered' },
            { message: 'an entry with no level' },
          ]),
          runId,
        ]
      )

      // THEN: the read still succeeds, and returns only the well-formed entry.
      const reread = await readSteps()
      expect(reread[0]!.logs).toEqual([
        { level: 'warn', message: 'stock re-checked after the feed recovered' },
      ])
      expect(reread[1]!.logs).toEqual([])
    }
  )

  test(
    'ADMIN-AUTOMATIONS-RUNS-LIST-REGRESSION: operator workflow — list → drill into detail → audit log shows both query events',
    { tag: ['@regression', '@domain:admin'] },
    async ({
      page,
      startServerWithSchema,
      signIn,
      signUp,
      adminSetRole,
      signOut,
      executeQuery,
    }) => {
      test.setTimeout(120_000)

      // Consolidated workflow: an operator triages an automation incident
      // by listing failed runs, drilling into a specific run's detail, and
      // confirming the audit log captured both reads. This is the smallest
      // plausible end-to-end automation incident-triage interaction with
      // the keystone primitives PLUS the list-shape primitives this story
      // locks (cursor pagination, `_admin` envelope, status filter,
      // detail endpoint, two new audit-action codes).
      //
      // Coverage map — this regression exercises every @spec test in this file:
      //   ADMIN-AUTOMATIONS-RUNS-LIST-001 (admin 200 canonical envelope) — covered by the list-read step
      //   ADMIN-AUTOMATIONS-RUNS-LIST-002 (operator 200 same shape) — operator is the actor running the entire workflow
      //   ADMIN-AUTOMATIONS-RUNS-LIST-004 (unauth 404) — anti-enum gate is asserted by the dedicated @spec; regression keeps operator authenticated
      //   ADMIN-AUTOMATIONS-RUNS-LIST-005 (cursor pagination round-trip) — covered by the cursor-walk step (first page → nextCursor → end)
      //   ADMIN-AUTOMATIONS-RUNS-LIST-006 (?status=failed filter) — covered by the failed-runs filter step
      //   ADMIN-AUTOMATIONS-RUNS-LIST-007 (?automationName + AND combine) — covered by combining filters in the failed-runs step
      //   ADMIN-AUTOMATIONS-RUNS-LIST-008 (`_admin` envelope D3 lock) — covered by the schema parse + envelope shape assertions
      //   ADMIN-AUTOMATIONS-RUNS-LIST-009 (?include_deleted=false changes nothing) — compared with the bare URL in the include_deleted step
      //   ADMIN-AUTOMATIONS-RUNS-LIST-010 (?include_deleted=true changes nothing) — compared with the bare URL in the same step
      //   ADMIN-AUTOMATIONS-RUNS-LIST-011 (single audit emit per HTTP call) — covered by the audit-log lookup step
      //   ADMIN-AUTOMATIONS-RUNS-LIST-012 (detail endpoint anti-enum + emit) — covered by the drill-into-detail step
      //   ADMIN-AUTOMATIONS-RUNS-LIST-037..041 (routine runs) — two reboot steps at the end: ticks, the Show routine runs switch, failures and ?routine on one app, the every-minute schedule on another
      let opUserId = ''
      let listPayload: typeof automationsRunsListResponseSchema.Type
      let detailRunId = ''

      await test.step('GIVEN: admin bootstraps, operator promoted, mix of happy + failing runs', async () => {
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [HAPPY_AUTOMATION, FAILING_AUTOMATION],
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
        opUserId = opAuth.user.id

        // Seed three happy + two failing runs so the list has enough data
        // to demonstrate cursor pagination AND status filtering.
        await triggerRuns(page.request, HAPPY_AUTOMATION.name, 3)
        await triggerRuns(page.request, FAILING_AUTOMATION.name, 2)
      })

      await test.step('ADMIN-AUTOMATIONS-RUNS-LIST-001: the admin tier lists /api/admin/automations/runs and gets 200 with the canonical cursor envelope', async () => {
        // The admin session from the GIVEN step is still live, so the canonical
        // envelope is asserted for the admin tier itself rather than inferred
        // from the operator read below.
        const adminResponse = await page.request.get('/api/admin/automations/runs')
        expect(adminResponse.status()).toBe(200)
        const adminParsed = decodeOrThrow(automationsRunsListResponseSchema)(
          await adminResponse.json()
        )
        expect(adminParsed.items.length).toBeGreaterThanOrEqual(5)
        for (const item of adminParsed.items) {
          expect(item._admin).toBeDefined()
        }
      })

      await test.step('ADMIN-AUTOMATIONS-RUNS-LIST-002: the operator tier lists failed runs with cursor limit=2 and gets the SAME canonical shape', async () => {
        await signIn({ email: 'regression-op@example.com', password: 'OperatorPass123!' })

        const listResponse = await page.request.get(
          '/api/admin/automations/runs?status=failed&limit=2'
        )
        expect(listResponse.status()).toBe(200)
        listPayload = decodeOrThrow(automationsRunsListResponseSchema)(await listResponse.json())
      })

      await test.step('THEN: response carries the canonical cursor envelope with _admin block on every item (D3 lock — ADMIN-AUTOMATIONS-RUNS-LIST-006 + ADMIN-AUTOMATIONS-RUNS-LIST-008)', () => {
        // Two failing runs were seeded; with limit=2, the first page
        // carries up to 2 items and nextCursor may or may not be null
        // depending on whether more failed runs exist (none in this
        // setup, so nextCursor should be null).
        expect(listPayload.items.length).toBeGreaterThanOrEqual(1)
        expect(listPayload.items.length).toBeLessThanOrEqual(2)

        // Every returned item has status === 'failed' (status filter
        // applied) AND the canonical `_admin` block.
        for (const item of listPayload.items) {
          expect(item.status).toBe('failed')
          expect(item.automationName).toBe(FAILING_AUTOMATION.name)
          expect(item._admin).toBeDefined()
          // A run is never soft-deleted.
          expect(item._admin.deletedAt).toBeNull()
        }

        // Capture the first run id for the detail step.
        detailRunId = listPayload.items[0]!.id
      })

      await test.step('ADMIN-AUTOMATIONS-RUNS-LIST-012: the detail endpoint returns the single run behind the captured id', async () => {
        const detailResponse = await page.request.get(`/api/admin/automations/runs/${detailRunId}`)
        expect(detailResponse.status()).toBe(200)
        const detail = decodeOrThrow(automationsRunsDetailResponseSchema)(
          await detailResponse.json()
        )

        // The detail body has the same `_admin` shape as the list item.
        expect(detail.id).toBe(detailRunId)
        expect(detail.status).toBe('failed')
        expect(detail._admin).toBeDefined()
      })

      await test.step('AND: audit log shows both list.queried and detail.queried events scoped to the operator (ADMIN-AUTOMATIONS-RUNS-LIST-011)', async () => {
        // List.queried — exactly one (single emit per HTTP call, NOT
        // one-per-cursor; the list call had no cursor anyway).
        const listAuditResponse = await page.request.get(
          `/api/admin/audit-log?actorId=${encodeURIComponent(opUserId)}&action=automation.runs.list.queried`
        )
        expect(listAuditResponse.status()).toBe(200)
        const listAuditBody = (await listAuditResponse.json()) as {
          items: ReadonlyArray<{
            action: string
            actor: { id: string | null; role: string }
            resource: { type: string }
            severity: string
            result: string
          }>
        }
        const listMatching = listAuditBody.items.filter(
          (e) => e.action === 'automation.runs.list.queried' && e.actor.id === opUserId
        )
        expect(listMatching).toHaveLength(1)
        expect(listMatching[0]!.actor.role).toBe('operator')
        expect(listMatching[0]!.resource.type).toBe('automation.run')
        expect(listMatching[0]!.severity).toBe('info')
        expect(listMatching[0]!.result).toBe('success')

        // Detail.queried — exactly one for the successful drill.
        const detailAuditResponse = await page.request.get(
          `/api/admin/audit-log?actorId=${encodeURIComponent(opUserId)}&action=automation.runs.detail.queried`
        )
        expect(detailAuditResponse.status()).toBe(200)
        const detailAuditBody = (await detailAuditResponse.json()) as {
          items: ReadonlyArray<{
            action: string
            actor: { id: string | null; role: string }
            resource: { type: string; id: string }
            severity: string
            result: string
          }>
        }
        const detailMatching = detailAuditBody.items.filter(
          (e) => e.action === 'automation.runs.detail.queried' && e.actor.id === opUserId
        )
        expect(detailMatching).toHaveLength(1)
        expect(detailMatching[0]!.actor.role).toBe('operator')
        expect(detailMatching[0]!.resource.type).toBe('automation.run')
        expect(detailMatching[0]!.resource.id).toBe(detailRunId)
        expect(detailMatching[0]!.severity).toBe('info')
        expect(detailMatching[0]!.result).toBe('success')
      })

      await test.step('ADMIN-AUTOMATIONS-RUNS-LIST-009 + ADMIN-AUTOMATIONS-RUNS-LIST-010: ?include_deleted, false or true, answers the same five runs in the same order with the same total, every deletedAt null', async () => {
        const withoutFlag = await readRunsPage(page.request, 'limit=50')
        expect(withoutFlag.total).toBe(5)
        expect(withoutFlag.deletedAt).toEqual([null, null, null, null, null])
        expect(await readRunsPage(page.request, 'limit=50&include_deleted=false')).toEqual(
          withoutFlag
        )
        expect(await readRunsPage(page.request, 'limit=50&include_deleted=true')).toEqual(
          withoutFlag
        )
      })

      await test.step('ADMIN-AUTOMATIONS-RUNS-LIST-005: the cursor round-trips through three pages of the five seeded runs and ends with nextCursor=null', async () => {
        const seen = new Set<string>()
        let cursor: string | null = null
        let pages = 0
        do {
          const url: string =
            cursor === null
              ? '/api/admin/automations/runs?limit=2'
              : `/api/admin/automations/runs?limit=2&cursor=${encodeURIComponent(cursor)}`
          const response = await page.request.get(url)
          expect(response.status()).toBe(200)
          const parsed = decodeOrThrow(automationsRunsListResponseSchema)(await response.json())
          for (const item of parsed.items) {
            // No id is served twice — the cursor seeks rather than re-reading
            // from the top.
            expect(seen.has(item.id)).toBe(false)
            seen.add(item.id)
          }
          cursor = parsed.nextCursor
          pages++
        } while (cursor !== null && pages < 10)

        // Five runs at two per page: three pages, then an explicit end of
        // stream rather than an endless cursor.
        expect(pages).toBe(3)
        expect(cursor).toBeNull()
        expect(seen.size).toBe(5)
      })

      await test.step('ADMIN-AUTOMATIONS-RUNS-LIST-007: ?automationName scopes the list to one automation and AND-combines with ?status rather than replacing it', async () => {
        const scoped = await page.request.get(
          `/api/admin/automations/runs?automationName=${encodeURIComponent(HAPPY_AUTOMATION.name)}`
        )
        expect(scoped.status()).toBe(200)
        const scopedParsed = decodeOrThrow(automationsRunsListResponseSchema)(await scoped.json())
        expect(scopedParsed.items.length).toBeGreaterThanOrEqual(1)
        for (const item of scopedParsed.items) {
          expect(item.automationName).toBe(HAPPY_AUTOMATION.name)
        }

        // AND, not OR: the happy automation has no failed runs, so combining
        // the two filters must empty the page rather than fall back to either
        // filter alone.
        const combined = await page.request.get(
          `/api/admin/automations/runs?automationName=${encodeURIComponent(HAPPY_AUTOMATION.name)}&status=failed`
        )
        expect(combined.status()).toBe(200)
        const combinedParsed = decodeOrThrow(automationsRunsListResponseSchema)(
          await combined.json()
        )
        expect(combinedParsed.items).toHaveLength(0)
      })

      await test.step('ADMIN-AUTOMATIONS-RUNS-LIST-012: an id no run carries is 404, not an empty 200', async () => {
        const unknown = await page.request.get(
          '/api/admin/automations/runs/11111111-1111-4111-8111-111111111111'
        )
        expect(unknown.status()).toBe(404)
      })

      await test.step('ADMIN-AUTOMATIONS-RUNS-LIST-004: once signed out, the same URL answers 404 — never 401/403', async () => {
        await signOut()
        const anonResponse = await page.request.get('/api/admin/automations/runs')
        expect(anonResponse.status()).toBe(404)
      })

      // ── Story: ADMIN-AUTOMATIONS-RUNS-LIST-REGRESSION-3 ──
      {
        const { runId, readSteps } =
          await test.step('ADMIN-AUTOMATIONS-RUNS-LIST-REGRESSION-3: an operator reads what each step of a run logged, from the same detail the console draws', async () => {
            await startServerWithSchema(
              {
                name: 'test-app',
                auth: { strategies: [{ type: 'emailAndPassword' }] },
                automations: [STOCK_CHECK_AUTOMATION],
              },
              { freshDatabase: true, adminBootstrap: ADMIN_BOOTSTRAP, databaseEngine: 'postgres' }
            )
            await signIn({ email: ADMIN_BOOTSTRAP.email, password: ADMIN_BOOTSTRAP.password })
            const [runId] = await triggerRuns(page.request, STOCK_CHECK_AUTOMATION.name, 1)

            const readSteps = async () => {
              const response = await page.request.get(`/api/admin/automations/runs/${runId}`)
              expect(response.status()).toBe(200)
              return (
                (await response.json()) as {
                  readonly steps: ReadonlyArray<{ readonly name: string; readonly logs?: unknown }>
                }
              ).steps
            }
            return { runId, readSteps }
          })

        await test.step('ADMIN-AUTOMATIONS-RUNS-LIST-019: each step carries its logs in call order, a silent step an empty array, and a malformed stored entry is dropped', async () => {
          const steps = await readSteps()
          expect(steps[0]!.logs).toEqual([
            { level: 'info', message: 'checking SKU-4471' },
            { level: 'warn', message: '3 units left, below the reorder point of 10' },
            { level: 'error', message: 'supplier feed unreachable, reorder not placed' },
          ])
          expect(steps[1]!.logs).toEqual([])

          await executeQuery(
            `UPDATE system.automation_run_steps
              SET logs = $1::jsonb
            WHERE run_id = $2 AND step_index = 0`,
            [
              JSON.stringify([
                'not an entry',
                { level: 'warn', message: 'stock re-checked after the feed recovered' },
              ]),
              runId,
            ]
          )
          expect((await readSteps())[0]!.logs).toEqual([
            { level: 'warn', message: 'stock re-checked after the feed recovered' },
          ])
        })
      }

      // ── Story: ADMIN-AUTOMATIONS-RUNS-LIST-REGRESSION-2 ──
      {
        const { get } =
          await test.step('ADMIN-AUTOMATIONS-RUNS-LIST-REGRESSION-2: an operator finds last night’s failure by its error text, out of a history far longer than one page', async () => {
            await startServerWithSchema(
              {
                name: 'test-app',
                auth: { strategies: [{ type: 'emailAndPassword' }] },
                automations: [SEARCH_ERROR_AUTOMATION, SEARCH_BULK_AUTOMATION],
              },
              { freshDatabase: true, adminBootstrap: SEARCH_ADMIN }
            )
            await signIn({ email: SEARCH_ADMIN.email, password: SEARCH_ADMIN.password })

            // The failure happened FIRST; thirty routine runs have buried it since.
            await triggerRuns(page.request, SEARCH_ERROR_AUTOMATION.name, 1)
            await triggerRuns(page.request, SEARCH_BULK_AUTOMATION.name, 30)

            const get = async (suffix: string) =>
              decodeOrThrow(automationsRunsListResponseSchema)(
                await (await page.request.get(`/api/admin/automations/runs${suffix}`)).json()
              )
            return { get }
          })

        await test.step('ADMIN-AUTOMATIONS-RUNS-LIST-013: the run is beyond page one, and ?q= reaches it anyway', async () => {
          const firstPage = await get('?limit=25')
          expect(firstPage.items).toHaveLength(25)
          expect(firstPage.items.some((r) => r.automationName === 'invoice-dispatch')).toBe(false)

          const found = await get('?q=invoice&limit=25')
          expect(found.items.map((r) => r.automationName)).toEqual(['invoice-dispatch'])
        })

        await test.step('ADMIN-AUTOMATIONS-RUNS-LIST-014: the same run is reachable by its error text, which no column renders', async () => {
          const byError = await get('?q=ECONNREFUSED')
          expect(byError.items).toHaveLength(1)
          expect(byError.items[0]!.automationName).toBe('invoice-dispatch')
          expect(byError.appliedQuery).toBe('ECONNREFUSED')
        })

        await test.step('ADMIN-AUTOMATIONS-RUNS-LIST-015: clearing the box restores the full history, with appliedQuery back to null', async () => {
          const cleared = await get('?q=&limit=25')
          expect(cleared.appliedQuery).toBeNull()
          expect(cleared.items).toHaveLength(25)
        })

        await test.step('ADMIN-AUTOMATIONS-RUNS-LIST-016: the term intersects with ?status instead of replacing it', async () => {
          expect((await get('?status=failed&q=invoice')).items).toHaveLength(1)
          expect((await get('?status=completed&q=invoice')).items).toEqual([])
        })

        await test.step('ADMIN-AUTOMATIONS-RUNS-LIST-017: a status word typed into the box matches nothing — status is not in the haystack', async () => {
          expect((await get('?q=completed')).items).toEqual([])
        })

        await test.step('ADMIN-AUTOMATIONS-RUNS-LIST-018: the search parameter opens no new path once the session is gone', async () => {
          // Re-run inside the workflow so a regression that only ever exercises
          // an authorized session cannot certify the gate. Signed out, the term
          // must not change the answer: 404, never 401/403 (S1). This step runs
          // LAST because it destroys the session every step above depends on.
          await signOut()
          const res = await page.request.get('/api/admin/automations/runs?q=invoice')
          expect(res.status()).toBe(404)
        })
      }

      // ── Story: ADMIN-AUTOMATIONS-RUNS-LIST-REGRESSION-4 ──
      await test.step('ADMIN-AUTOMATIONS-RUNS-LIST-REGRESSION-4: an operator narrows the run history to the runs one trigger started', async () => {
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [SYNC_STOCK_AUTOMATION, HAPPY_AUTOMATION],
          },
          { freshDatabase: true, adminBootstrap: ADMIN_BOOTSTRAP }
        )
        await signIn({ email: ADMIN_BOOTSTRAP.email, password: ADMIN_BOOTSTRAP.password })
        await seedOneRunPerTrigger(page.request)
      })

      await test.step('ADMIN-AUTOMATIONS-RUNS-LIST-020: ?triggerName scopes the list by the trigger name and AND-combines with ?automationName', async () => {
        const onDemand = await runsByTrigger(page.request, { triggerName: 'on-demand' })
        expect(onDemand).toHaveLength(1)
        expect(onDemand[0]).toMatchObject({
          automationName: 'sync-stock',
          triggerType: 'manual',
          triggerName: 'on-demand',
        })
        const webhook = await runsByTrigger(page.request, { triggerName: 'webhook' })
        expect(webhook.map((run) => run.automationName)).toEqual([HAPPY_AUTOMATION.name])
        const crossed = await runsByTrigger(page.request, {
          triggerName: 'on-demand',
          automationName: HAPPY_AUTOMATION.name,
        })
        expect(crossed).toHaveLength(0)
      })

      // ── Story: a run row says what it concerned and how far it got ──
      await test.step('ADMIN-AUTOMATIONS-RUNS-LIST-021: a record-triggered run names its record; a webhook run names none', async () => {
        await startServerWithSchema(ORDERS_APP, {
          adminBootstrap: ADMIN_BOOTSTRAP,
          freshDatabase: true,
        })
        await signIn({ email: ADMIN_BOOTSTRAP.email, password: ADMIN_BOOTSTRAP.password })
        const created = await page.request.post('/api/tables/orders/records', {
          data: { fields: { reference: 'ORD-3307', customer: 'Maison Vidal' } },
        })
        expect(created.status()).toBe(201)
        const orderId = String(((await created.json()) as { readonly id: string | number }).id)
        await triggerRuns(page.request, HAPPY_AUTOMATION.name, 1)
        await expect
          .poll(async () => (await listRunGlances(page.request, 'fulfil-order')).length)
          .toBe(1)
        const [fulfil] = await listRunGlances(page.request, 'fulfil-order')
        expect(fulfil).toMatchObject({ recordTable: 'orders', recordId: orderId })
        const [webhookRun] = await listRunGlances(page.request, HAPPY_AUTOMATION.name)
        expect(webhookRun).toMatchObject({ recordTable: null, recordId: null })
      })

      await test.step('ADMIN-AUTOMATIONS-RUNS-LIST-022: a run that failed on its second of three steps reads 2 of 3', async () => {
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [NIGHTLY_EXPORT_AUTOMATION],
          },
          { adminBootstrap: ADMIN_BOOTSTRAP, freshDatabase: true }
        )
        await signIn({ email: ADMIN_BOOTSTRAP.email, password: ADMIN_BOOTSTRAP.password })
        await page.request.post('/api/automations/nightly-export/webhook', {
          data: { night: '2026-10-15' },
        })
        await expect
          .poll(async () => (await listRunGlances(page.request, 'nightly-export'))[0]?.status)
          .toBe('failed')
        const [exportRun] = await listRunGlances(page.request, 'nightly-export')
        expect(exportRun).toMatchObject({ stepsRun: 2, stepCount: 3 })
      })

      await test.step('ADMIN-AUTOMATIONS-RUNS-LIST-023: the same run reads "2 of 3", and "2 sur 3" for a French operator', async () => {
        const [exportRun] = await listRunGlances(page.request, 'nightly-export')
        expect(exportRun?.stepsLabel).toBe('2 of 3')
        const origin = new URL(
          (await page.request.get('/api/admin/automations/runs?limit=1')).url()
        ).origin
        await page.context().addCookies([{ name: 'sovrium_language', value: 'fr', url: origin }])
        const [exportRunFr] = await listRunGlances(page.request, 'nightly-export')
        expect(exportRunFr?.stepsLabel).toBe('2 sur 3')
      })

      await test.step('ADMIN-AUTOMATIONS-RUNS-LIST-024: an operator whose account is French reads "2 sur 3" with no cookie', async () => {
        await saveAccountLanguageOnly(page, 'fr-FR')
        const [exportRun] = await listRunGlances(page.request, 'nightly-export')
        expect(exportRun?.stepsLabel).toBe('2 sur 3')
      })

      await test.step('ADMIN-AUTOMATIONS-RUNS-LIST-025: the account language wins over an English cookie', async () => {
        const origin = new URL(page.url()).origin
        await page.context().addCookies([{ name: 'sovrium_language', value: 'en', url: origin }])
        const [exportRun] = await listRunGlances(page.request, 'nightly-export')
        expect(exportRun?.stepsLabel).toBe('2 sur 3')
      })

      // ── Story: the run detail names the automation and its steps as declared ──
      await test.step('ADMIN-AUTOMATIONS-RUNS-LIST-026: the run detail reads the declared automation and step labels, falling back to the name made readable', async () => {
        const labelledExport = {
          ...NIGHTLY_EXPORT_AUTOMATION,
          label: 'Nightly accounting export',
          actions: [
            { ...NIGHTLY_EXPORT_AUTOMATION.actions[0], label: 'Collect the invoices' },
            { ...NIGHTLY_EXPORT_AUTOMATION.actions[1], label: 'Upload to accounting' },
            NIGHTLY_EXPORT_AUTOMATION.actions[2],
          ],
        }
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [labelledExport, HAPPY_AUTOMATION],
          },
          { adminBootstrap: ADMIN_BOOTSTRAP, freshDatabase: true }
        )
        await signIn({ email: ADMIN_BOOTSTRAP.email, password: ADMIN_BOOTSTRAP.password })
        await runNightlyExportToFailure(page, '2026-10-17')
        await triggerRuns(page.request, HAPPY_AUTOMATION.name, 1)

        const [exportRun] = await listRunGlances(page.request, 'nightly-export')
        const response = await page.request.get(`/api/admin/automations/runs/${exportRun!.id}`)
        expect(response.status()).toBe(200)
        const detail = (await response.json()) as {
          readonly automationName: string
          readonly automationLabel?: unknown
          readonly steps: ReadonlyArray<{ readonly name: string; readonly label?: unknown }>
        }
        expect(detail.automationName).toBe('nightly-export')
        expect(detail.automationLabel).toBe('Nightly accounting export')
        expect(detail.steps.map((step) => [step.name, step.label])).toEqual([
          ['collectInvoices', 'Collect the invoices'],
          ['uploadToAccounting', 'Upload to accounting'],
          ['emailSummary', 'Email summary'],
        ])

        const [happyRun] = await listRunGlances(page.request, HAPPY_AUTOMATION.name)
        const happy = (await (
          await page.request.get(`/api/admin/automations/runs/${happyRun!.id}`)
        ).json()) as { readonly automationLabel?: unknown }
        expect(happy.automationLabel).toBe('Happy path automation')
      })

      await test.step('ADMIN-AUTOMATIONS-RUNS-LIST-027: the automation and status filters are dashed toolbar facets on the search box’s row, keeping their names with their captions unpainted, the trigger filter waits in the Filters panel, and a status still narrows the grid', async () => {
        // GIVEN: an operator on Runs › History with one successful and one
        // failed run, at desktop width
        await openRunHistory(page, startServerWithSchema, signIn, true)
        const search = page
          .getByRole('searchbox', { name: 'Find a run' })
          .or(page.getByRole('textbox', { name: 'Find a run' }))
        await expect(search).toBeVisible()

        for (const name of FACET_NAMES) {
          // THEN: each filter keeps its accessible name…
          const facet = page.getByRole('combobox', { name, exact: true })
          await expect(facet, name).toBeVisible()

          // …drawn as a dashed facet, the way shadcn's data-table toolbar draws one.
          // Retrying, not one read: the History tab set is an island that re-renders
          // its panel after load, so the select first found may be replaced mid-read
          await expect(facet, `${name} is a dashed facet`).toHaveCSS('border-top-style', 'dashed')

          // …whose caption is not painted: it names the control for a screen
          // reader and takes no room on the toolbar
          const paintedCaptions = await page.evaluate((caption) => {
            return [...document.querySelectorAll('body *')]
              .filter(
                (element) =>
                  element.children.length === 0 &&
                  element.tagName !== 'OPTION' &&
                  element.textContent?.trim() === caption
              )
              .filter((element) => {
                const box = element.getBoundingClientRect()
                return box.width > 1 && box.height > 1
              }).length
          }, name)
          expect(paintedCaptions, `${name} caption painted`).toBe(0)

          // …and sits on the same row as the search box (polled, for the same reason):
          // its vertical middle falls inside the search box's height. Read as the row
          // rather than as equal tops, so a 48px control row still passes with the
          // facets a few pixels off the box's top
          await expect
            .poll(
              async () => {
                const [searchBox, facetBox] = [
                  await search.boundingBox(),
                  await facet.boundingBox(),
                ]
                return searchBox && facetBox
                  ? Math.abs(
                      facetBox.y + facetBox.height / 2 - (searchBox.y + searchBox.height / 2)
                    ) /
                      (searchBox.height / 2)
                  : Number.POSITIVE_INFINITY
              },
              { message: `${name} middle off the search box's row` }
            )
            .toBeLessThan(1)
        }

        // AND: the trigger filter is not on that row: it waits in the Filters panel
        await expectTriggerFilterInFiltersPanel(page)

        // WHEN: the operator picks the Failed status
        const grid = page.getByRole('table', { name: 'Run history', exact: true })
        await expect(
          grid.getByRole('row').filter({ hasText: 'Happy path automation' })
        ).toHaveCount(1)
        await page
          .getByRole('combobox', { name: 'Filter by status', exact: true })
          .selectOption({ label: 'Failed' })

        // THEN: the grid narrows to the failed run
        await expect(
          grid.getByRole('row').filter({ hasText: 'Happy path automation' })
        ).toHaveCount(0)
        await expect(grid.getByRole('row').filter({ hasText: 'Failing automation' })).toHaveCount(1)
      })

      await test.step('ADMIN-AUTOMATIONS-RUNS-LIST-028: the History Duration cell reads in the sans face with tabular figures, like Started — not in a monospace face', async () => {
        // GIVEN: an operator on Runs › History with recorded runs
        await openRunHistory(page, startServerWithSchema, signIn, true)
        const grid = page.getByRole('table', { name: 'Run history', exact: true })
        await expect(
          grid.getByRole('row').filter({ hasText: 'Happy path automation' })
        ).toHaveCount(1)

        // WHEN: the Duration and Started cells of the same row are read
        const duration = await typeOf(await cellUnder(grid, 'Duration'))
        const started = await typeOf(await cellUnder(grid, 'Started'))

        // THEN: the duration is set in the console's sans face, as Started is —
        // a number column is aligned by its figures, not by a code font
        expect(duration.family).not.toMatch(/mono/i)
        expect(duration.family).toBe(started.family)
        // AND: its figures are tabular, so durations stack digit over digit
        expect(duration.numeric).toContain('tabular-nums')
        expect(started.numeric).toContain('tabular-nums')
      })

      // ── Story: each step is timed, and a schedule run by hand says so ──
      await test.step('ADMIN-AUTOMATIONS-RUNS-LIST-033: every step of the run detail carries when it started, when it ended and how long it took, inside the run and in the order the steps ran', async () => {
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [STOCK_CHECK_AUTOMATION, NIGHTLY_EXPORT_AUTOMATION],
          },
          { adminBootstrap: ADMIN_BOOTSTRAP, freshDatabase: true }
        )
        await signIn({ email: ADMIN_BOOTSTRAP.email, password: ADMIN_BOOTSTRAP.password })
        const [runId] = await triggerRuns(page.request, STOCK_CHECK_AUTOMATION.name, 1)
        const run = (await (
          await page.request.get(`/api/admin/automations/runs/${runId}`)
        ).json()) as {
          readonly startedAt: string
          readonly completedAt: string | null
          readonly steps: ReadonlyArray<TimedStep>
        }
        const [check, record] = run.steps.map(expectTimed)
        for (const timing of [check!, record!]) {
          expect(timing.end).toBeGreaterThanOrEqual(timing.start)
          expect(timing.ms).toBeLessThanOrEqual(timing.end - timing.start + 1)
        }
        expect(record!.start).toBeGreaterThanOrEqual(check!.end)
        expect(check!.start).toBeGreaterThanOrEqual(Date.parse(run.startedAt))
        expect(record!.end).toBeLessThanOrEqual(Date.parse(run.completedAt as string))
        await runNightlyExportToFailure(page, '2026-10-20')
        const [failed] = await listRunGlances(page.request, NIGHTLY_EXPORT_AUTOMATION.name)
        const failedRun = (await (
          await page.request.get(`/api/admin/automations/runs/${failed!.id}`)
        ).json()) as { readonly steps: ReadonlyArray<TimedStep> }
        const upload = failedRun.steps.find((step) => step.name === 'uploadToAccounting')
        expect(upload?.status).toBe('failed')
        expectTimed(upload!)
      })

      await test.step('ADMIN-AUTOMATIONS-RUNS-LIST-032: a run that failed on one of its steps names that step in failedStep — its index and its label, as the steps list carries them — and a completed run carries failedStep null', async () => {
        // Still booted on the stock check + nightly export app above, with one
        // completed stock check and one nightly export failed on its upload.
        const [failed] = await listRunGlances(page.request, NIGHTLY_EXPORT_AUTOMATION.name)
        const run = (await (
          await page.request.get(`/api/admin/automations/runs/${failed!.id}`)
        ).json()) as {
          readonly failedStep?: unknown
          readonly steps: ReadonlyArray<{
            readonly index: number
            readonly name: string
            readonly label?: string
          }>
        }
        const upload = run.steps.find((step) => step.name === 'uploadToAccounting')
        expect(run.failedStep).toMatchObject({ index: upload!.index, label: upload!.label })
        expect(run.failedStep).toMatchObject({ index: 1, label: 'Upload to accounting' })
        const [completed] = await listRunGlances(page.request, STOCK_CHECK_AUTOMATION.name)
        const done = (await (
          await page.request.get(`/api/admin/automations/runs/${completed!.id}`)
        ).json()) as Readonly<Record<string, unknown>>
        expect(done['status']).toBe('completed')
        expect(done['failedStep']).toBeNull()
      })

      await test.step('ADMIN-AUTOMATIONS-RUNS-LIST-036: failedStep counts the failed step from 1 in number, beside its index and its label', async () => {
        const [failed] = await listRunGlances(page.request, NIGHTLY_EXPORT_AUTOMATION.name)
        const run = (await (
          await page.request.get(`/api/admin/automations/runs/${failed!.id}`)
        ).json()) as { readonly failedStep?: unknown }
        expect(run.failedStep).toEqual({ index: 1, number: 2, label: 'Upload to accounting' })
      })

      const byHand: string[] = []

      await test.step('ADMIN-AUTOMATIONS-RUNS-LIST-030: a schedule started by hand reads its schedule and "run on demand" as its trigger, and carries invokedOnDemand, while a run the trigger started carries it false', async () => {
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [PUBLISH_SCHEDULED_AUTOMATION, HAPPY_AUTOMATION],
          },
          { adminBootstrap: ADMIN_BOOTSTRAP, freshDatabase: true }
        )
        await signIn({ email: ADMIN_BOOTSTRAP.email, password: ADMIN_BOOTSTRAP.password })
        byHand.push(await runScheduleNow(page.request))
        await triggerRuns(page.request, HAPPY_AUTOMATION.name, 1)
        await expect.poll(async () => (await triggerGlances(page.request)).length).toBe(2)
        const runs = await triggerGlances(page.request)
        const started = runs.find((run) => run.id === byHand[0])
        const webhook = runs.find((run) => run.automationName === HAPPY_AUTOMATION.name)
        expect(started?.triggerLabel).toBe('Schedule · daily 03:00 · run on demand')
        expect(started?.invokedOnDemand).toBe(true)
        expect(webhook?.triggerLabel).toBe('Webhook')
        expect(webhook?.invokedOnDemand).toBe(false)
        await saveAccountLanguageOnly(page, 'fr-FR')
        const [french] = (await triggerGlances(page.request)).filter((run) => run.id === byHand[0])
        expect(french?.triggerLabel).toMatch(/ · lancée à la demande$/)
      })

      await test.step('ADMIN-AUTOMATIONS-RUNS-LIST-031: ?onDemand=true keeps only the runs an operator started by hand, ?onDemand=false only the others, and either AND-combines with ?automationName', async () => {
        byHand.push(await runScheduleNow(page.request))
        await triggerRuns(page.request, HAPPY_AUTOMATION.name, 1)
        await expect.poll(async () => (await triggerGlances(page.request)).length).toBe(4)
        const onDemand = await triggerGlances(page.request, '?onDemand=true')
        expect(onDemand.map((run) => run.id).toSorted()).toEqual([...byHand].toSorted())
        const others = await triggerGlances(page.request, '?onDemand=false')
        expect(others.map((run) => run.automationName)).toEqual([
          HAPPY_AUTOMATION.name,
          HAPPY_AUTOMATION.name,
        ])
        expect(
          await triggerGlances(
            page.request,
            `?onDemand=true&automationName=${HAPPY_AUTOMATION.name}`
          )
        ).toHaveLength(0)
        const bad = await page.request.get('/api/admin/automations/runs?onDemand=sometimes')
        expect(bad.status()).toBe(400)
      })

      // ── Story: a failed run says whose fault it is ──
      await test.step('ADMIN-AUTOMATIONS-RUNS-LIST-029: a failed run detail says defect when the engine stopped it and step when its own step failed, matching the run report read', async () => {
        await startServerWithSchema(failureKindApp, {
          mode: 'spawn',
          adminBootstrap: ADMIN_BOOTSTRAP,
          freshDatabase: true,
          env: { SOVRIUM_FAULT_INJECTION: 'action:stock-sync' },
        })
        await signIn({ email: ADMIN_BOOTSTRAP.email, password: ADMIN_BOOTSTRAP.password })
        await page.request.post('/api/automations/stock-sync/webhook', {
          data: { sku: 'SKU-4471' },
        })
        await page.request.post('/api/automations/price-check/webhook', {
          data: { sku: 'SKU-4471' },
        })
        await triggerRuns(page.request, HAPPY_AUTOMATION.name, 1)
        const defectRun = await finishedRunId(page.request, 'stock-sync')
        const stepRun = await finishedRunId(page.request, 'price-check')
        const happyRun = await finishedRunId(page.request, HAPPY_AUTOMATION.name)
        const kindOf = async (runId: string): Promise<Record<string, unknown>> =>
          (await (await page.request.get(`/api/admin/automations/runs/${runId}`)).json()) as Record<
            string,
            unknown
          >
        expect(await kindOf(defectRun)).toMatchObject({ status: 'failed', failureKind: 'defect' })
        expect((await page.request.get(`/api/admin/reports/runs/${defectRun}`)).status()).toBe(200)
        expect(await kindOf(stepRun)).toMatchObject({ status: 'failed', failureKind: 'step' })
        expect((await page.request.get(`/api/admin/reports/runs/${stepRun}`)).status()).toBe(404)
        const happy = await kindOf(happyRun)
        expect(happy['status']).toBe('completed')
        expect(Object.keys(happy)).not.toContain('failureKind')
      })

      // ── Story: the history reads a period of whole days ──
      await test.step('ADMIN-AUTOMATIONS-RUNS-LIST-034: ?from and ?to take calendar days, both included; a date-time to stays exclusive; a period ending before it starts is 400', async () => {
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [NIGHTLY_REPORT_AUTOMATION],
          },
          { freshDatabase: true, adminBootstrap: ADMIN_BOOTSTRAP, databaseEngine: 'postgres' }
        )
        await signIn({ email: ADMIN_BOOTSTRAP.email, password: ADMIN_BOOTSTRAP.password })
        await insertDayBoundaryRuns(executeQuery)
        expect(await startedAtOf(page.request, 'from=2026-10-17&to=2026-10-17')).toEqual([
          '2026-10-17T00:00:00.000Z',
          '2026-10-17T23:59:59.500Z',
        ])
        expect(
          await startedAtOf(page.request, 'from=2026-10-17T00:00:00Z&to=2026-10-18T00:00:00Z')
        ).toEqual(['2026-10-17T00:00:00.000Z', '2026-10-17T23:59:59.500Z'])
        const backwards = await page.request.get(
          '/api/admin/automations/runs?from=2026-10-17&to=2026-10-16'
        )
        expect(backwards.status()).toBe(400)
      })

      await test.step('ADMIN-AUTOMATIONS-RUNS-LIST-035: with SOVRIUM_TIMEZONE=Europe/Paris a calendar day is the Paris day', async () => {
        // Reboot, spawned: the operator timezone is read at boot
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [NIGHTLY_REPORT_AUTOMATION],
          },
          {
            mode: 'spawn',
            freshDatabase: true,
            adminBootstrap: ADMIN_BOOTSTRAP,
            databaseEngine: 'postgres',
            env: { SOVRIUM_TIMEZONE: 'Europe/Paris' },
          }
        )
        await signIn({ email: ADMIN_BOOTSTRAP.email, password: ADMIN_BOOTSTRAP.password })
        await insertDayBoundaryRuns(executeQuery)
        expect(await startedAtOf(page.request, 'from=2026-10-17&to=2026-10-17')).toEqual([
          '2026-10-16T22:30:00.000Z',
          '2026-10-17T00:00:00.000Z',
        ])
      })

      // ── Story: routine runs stay out of the default history ──
      await test.step('ADMIN-AUTOMATIONS-RUNS-LIST-037: the history leaves out the completed runs of a minimal tick unless ?routine=true asks for them, echoes appliedRoutine, and the public run list lists every run', async () => {
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [
              UPTIME_TICK_AUTOMATION,
              DOWN_PROBE_AUTOMATION,
              PRICE_PULL_AUTOMATION,
              HAPPY_AUTOMATION,
            ],
          },
          { adminBootstrap: ADMIN_BOOTSTRAP, freshDatabase: true }
        )
        await signIn({ email: ADMIN_BOOTSTRAP.email, password: ADMIN_BOOTSTRAP.password })
        await triggerRuns(page.request, UPTIME_TICK_AUTOMATION.name, 3)
        await triggerRuns(page.request, HAPPY_AUTOMATION.name, 1)
        await expect
          .poll(async () => (await routineRead(page.request, '?routine=true')).items.length)
          .toBe(4)
        const byDefault = await routineRead(page.request)
        expect(countByAutomation(byDefault.items)).toEqual({ [HAPPY_AUTOMATION.name]: 1 })
        expect(byDefault.total).toBe(1)
        expect(byDefault.appliedRoutine).toBe(false)
        const explicitOff = await routineRead(page.request, '?routine=false')
        expect(countByAutomation(explicitOff.items)).toEqual({ [HAPPY_AUTOMATION.name]: 1 })
        const everything = await routineRead(page.request, '?routine=true')
        expect(countByAutomation(everything.items)).toEqual({
          [UPTIME_TICK_AUTOMATION.name]: 3,
          [HAPPY_AUTOMATION.name]: 1,
        })
        expect(everything.total).toBe(4)
        expect(everything.appliedRoutine).toBe(true)
        const publicList = await page.request.get('/api/automations/runs')
        expect(publicList.status()).toBe(200)
        const publicRuns = (
          (await publicList.json()) as { readonly runs: ReadonlyArray<RoutineGlance> }
        ).runs
        expect(countByAutomation(publicRuns)).toEqual({
          [UPTIME_TICK_AUTOMATION.name]: 3,
          [HAPPY_AUTOMATION.name]: 1,
        })
      })

      // Same boot as 037: three ticks and one webhook run, before 038 adds failures
      await test.step('ADMIN-AUTOMATIONS-RUNS-LIST-041: Runs › History hides routine runs behind a Show routine runs switch, off by default; turning it on lists them, writes the choice in the page address, and a reload keeps it', async () => {
        await page.setViewportSize({ width: 1440, height: 900 })
        await page.goto('/_admin/runs')
        const grid = page.getByRole('table', { name: 'Run history', exact: true })
        const ticks = grid.getByRole('row').filter({ hasText: 'Uptime tick' })
        await expect(
          grid.getByRole('row').filter({ hasText: 'Happy path automation' })
        ).toHaveCount(1)
        await expect(ticks).toHaveCount(0)
        const routineSwitch = (await openFiltersPanel(page)).getByRole('switch', {
          name: 'Show routine runs',
        })
        await expect(routineSwitch).not.toBeChecked()
        await routineSwitch.click()
        await expect(ticks).toHaveCount(3)
        await expect(page).toHaveURL(/[?&]automation-runs-filter\.routine=true(&|$)/)
        await page.reload()
        await expect(ticks).toHaveCount(3)
        await expect(
          (await openFiltersPanel(page)).getByRole('switch', { name: 'Show routine runs' })
        ).toBeChecked()
      })

      await test.step('ADMIN-AUTOMATIONS-RUNS-LIST-038: a failed run is never routine — the default history lists the failures of a minimal tick and of a history none pull, and ?status=failed counts them with routine runs hidden', async () => {
        await triggerRuns(page.request, DOWN_PROBE_AUTOMATION.name, 2)
        await triggerRuns(page.request, PRICE_PULL_AUTOMATION.name, 1)
        await expect
          .poll(async () => (await routineRead(page.request, '?routine=true')).items.length)
          .toBe(7)
        const byDefault = await routineRead(page.request)
        expect(countByAutomation(byDefault.items)).toEqual({
          [HAPPY_AUTOMATION.name]: 1,
          [DOWN_PROBE_AUTOMATION.name]: 2,
          [PRICE_PULL_AUTOMATION.name]: 1,
        })
        const failedResponse = await page.request.get('/api/admin/automations/runs?status=failed')
        expect(failedResponse.status()).toBe(200)
        const failed = (await failedResponse.json()) as {
          readonly items: ReadonlyArray<RoutineGlance>
          readonly counts: { readonly failed: number }
          readonly appliedRoutine: unknown
        }
        expect(failed.items).toHaveLength(3)
        expect(failed.counts.failed).toBe(3)
        expect(failed.appliedRoutine).toBe(false)
      })

      await test.step('ADMIN-AUTOMATIONS-RUNS-LIST-040: ?routine takes exactly true or false — any other value is a 400 — and a signed-out caller asking for routine runs receives the anti-enumeration 404', async () => {
        const bad = await page.request.get('/api/admin/automations/runs?routine=all')
        expect(bad.status()).toBe(400)
        await page.request.post('/api/auth/sign-out')
        const signedOut = await page.request.get('/api/admin/automations/runs?routine=true')
        expect(signedOut.status()).toBe(404)
      })

      await test.step('ADMIN-AUTOMATIONS-RUNS-LIST-039: the completed runs of an every-minute schedule are routine, those of a quarter-hourly one are not, and a failed or hand-started run of the every-minute schedule stays listed', async () => {
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [HEARTBEAT_SCHEDULE, QUARTER_HOUR_SYNC_SCHEDULE],
          },
          { adminBootstrap: ADMIN_BOOTSTRAP, freshDatabase: true }
        )
        await signIn({ email: ADMIN_BOOTSTRAP.email, password: ADMIN_BOOTSTRAP.password })
        await insertScheduleRuns(executeQuery, {
          automation: HEARTBEAT_SCHEDULE.name,
          count: 10,
          status: 'completed',
          triggerData: '{}',
        })
        await insertScheduleRuns(executeQuery, {
          automation: HEARTBEAT_SCHEDULE.name,
          count: 1,
          status: 'failed',
          triggerData: '{}',
        })
        await insertScheduleRuns(executeQuery, {
          automation: HEARTBEAT_SCHEDULE.name,
          count: 1,
          status: 'completed',
          triggerData: '{"type":"cron","invokedOnDemand":true}',
        })
        await insertScheduleRuns(executeQuery, {
          automation: QUARTER_HOUR_SYNC_SCHEDULE.name,
          count: 2,
          status: 'completed',
          triggerData: '{}',
        })
        const byDefault = await routineRead(page.request)
        expect(countByAutomation(byDefault.items)).toEqual({
          [HEARTBEAT_SCHEDULE.name]: 2,
          [QUARTER_HOUR_SYNC_SCHEDULE.name]: 2,
        })
        expect(byDefault.total).toBe(4)
        expect((await routineRead(page.request, '?routine=true')).total).toBe(14)
      })

      await test.step('ADMIN-AUTOMATIONS-RUNS-LIST-042: ?submissionId keeps the two runs one submission started and an unknown id reads empty', async () => {
        await startServerWithSchema(SUBMISSION_RUNS_APP, {
          freshDatabase: true,
          adminBootstrap: ADMIN_BOOTSTRAP,
        })
        await signIn({ email: ADMIN_BOOTSTRAP.email, password: ADMIN_BOOTSTRAP.password })
        const ids = await seedTwoSubmissionsWithRuns(page.request, executeQuery)
        const first = await runsOfSubmission(page.request, `submissionId=${ids.first}`)
        expect(first.items.map((run) => run.automationName).sort()).toEqual([
          'acknowledge-enquiry',
          'route-new-lead',
        ])
        const unknown = await runsOfSubmission(
          page.request,
          'submissionId=00000000-0000-4000-8000-000000000000'
        )
        expect(unknown).toEqual({ status: 200, items: [] })
      })

      await test.step('ADMIN-AUTOMATIONS-RUNS-LIST-043: the search reads the failure text as the list shows it', async () => {
        await expectSearchReadsWhatTheListShows({
          page,
          startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
          signIn,
          executeQuery,
        })
      })
    }
  )
})

// ============================================================================
// SERVER-SIDE RUN SEARCH — `GET /api/admin/automations/runs?q=`
//
// The endpoint is cursor-paginated and the run-history grid holds ONE page, so an
// in-memory filter could only see that page. `?q=` is answered by the server, over the
// whole history: a run further down is found, not reported as absent.
//
// Two facts go with it:
//
//   1. `automation-runs-surface.ts` gives the runs grid BOTH `search: { enabled: true,
//      placeholder: … }` AND `toolbar: { search: true }`: the render guard is
//      `showSearch && searchConfig`, so the toolbar flag alone draws no box.
//   2. The response echoes `appliedQuery`, which tells the client the term is applied,
//      so it does not narrow the page it holds a second time.
//
// The decisive spec is ADMIN-AUTOMATIONS-RUNS-LIST-013. A search whose match sits on
// the FIRST page would prove nothing at all.
// ============================================================================

/**
 * Two automations whose names share no substring with any run STATUS value
 * (`pending` / `running` / `completed` / `failed` / `skipped` / `cancelled` /
 * `retrying`). That separation is load-bearing for
 * ADMIN-AUTOMATIONS-RUNS-LIST-017, which proves status is NOT in the haystack:
 * an automation named `nightly-sync-failed` would make that spec pass for the
 * wrong reason.
 */
const SEARCH_NEEDLE_AUTOMATION = {
  name: 'quarterly-reconciliation',
  trigger: { type: 'webhook', method: 'POST' },
  actions: [
    {
      name: 'noop',
      type: 'code',
      operator: 'runTypescript',
      props: { code: 'async function execute() { return { ok: true } }' },
    },
  ],
} as const

const SEARCH_BULK_AUTOMATION = {
  name: 'nightly-inventory-sync',
  trigger: { type: 'webhook', method: 'POST' },
  actions: [
    {
      name: 'noop',
      type: 'code',
      operator: 'runTypescript',
      props: { code: 'async function execute() { return { ok: true } }' },
    },
  ],
} as const

/**
 * A failing automation whose thrown message carries a token found NOWHERE in
 * any automation name — so a hit can only have come from matching the `error`
 * column, which the run-history grid does not render.
 */
const SEARCH_ERROR_AUTOMATION = {
  name: 'invoice-dispatch',
  trigger: { type: 'webhook', method: 'POST' },
  actions: [
    {
      name: 'callBillingApi',
      type: 'code',
      operator: 'runTypescript',
      props: {
        code: 'async function execute() { throw new Error("connect ECONNREFUSED 10.0.0.7:5432") }',
      },
    },
  ],
} as const

/**
 * A second failing automation whose error text is unrelated — the control that
 * stops "search the error column" from degenerating into "return every failed
 * run", which would look identical on a fixture with only one failure.
 */
const SEARCH_OTHER_ERROR_AUTOMATION = {
  name: 'payout-reconcile',
  trigger: { type: 'webhook', method: 'POST' },
  actions: [
    {
      name: 'callLedger',
      type: 'code',
      operator: 'runTypescript',
      props: {
        code: 'async function execute() { throw new Error("ledger returned HTTP 429 rate limited") }',
      },
    },
  ],
} as const

const SEARCH_ADMIN = {
  email: 'search-admin@example.com',
  password: 'AdminPass123!',
  name: 'Runs Search Admin',
} as const

test.describe('US-ADMIN-AUTOMATIONS-RUNS-LIST: the run history searches server-side', () => {
  test(
    'ADMIN-AUTOMATIONS-RUNS-LIST-013: ?q= finds a run that lies beyond the first page — the case the grid filter cannot reach',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an admin, and a run history where the ONE run of the automation
      // the operator is looking for was fired FIRST. The endpoint orders
      // `createdAt DESC`, so that run is the OLDEST — it sits at position 31,
      // past the grid's page size of 25, and is therefore absent from every
      // page the client ever holds.
      //
      // The seed size is the entire point of this spec. A needle on page one
      // would be found by the in-memory filter and this test would prove nothing.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [SEARCH_NEEDLE_AUTOMATION, SEARCH_BULK_AUTOMATION],
        },
        { adminBootstrap: SEARCH_ADMIN }
      )
      await signIn({ email: SEARCH_ADMIN.email, password: SEARCH_ADMIN.password })

      await triggerRuns(page.request, SEARCH_NEEDLE_AUTOMATION.name, 1)
      await triggerRuns(page.request, SEARCH_BULK_AUTOMATION.name, 30)

      // Control: establish that the needle really is out of reach. Without it
      // the spec could pass for the wrong reason — a needle that happened to be
      // on page one all along — which is precisely the trap it exists to avoid.
      const firstPage = decodeOrThrow(automationsRunsListResponseSchema)(
        await (await page.request.get('/api/admin/automations/runs?limit=25')).json()
      )
      expect(firstPage.items).toHaveLength(25)
      expect(firstPage.items.some((r) => r.automationName === 'quarterly-reconciliation')).toBe(
        false
      )
      expect(firstPage.nextCursor).not.toBeNull()

      // WHEN: the operator searches for that automation by name, at the same
      // page size the grid uses.
      const response = await page.request.get('/api/admin/automations/runs?q=quarterly&limit=25')

      // THEN: the run is found. The search ran over the whole history rather
      // than over the page the caller happened to be holding, so a run six
      // pages down is reachable in one query.
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(automationsRunsListResponseSchema)(await response.json())
      expect(parsed.items.map((r) => r.automationName)).toEqual(['quarterly-reconciliation'])
      expect(parsed.appliedQuery).toBe('quarterly')
    }
  )

  test(
    'ADMIN-AUTOMATIONS-RUNS-LIST-014: ?q= matches the failure error text — a column the grid never renders, which is why appliedQuery must be echoed',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: two automations that both fail, with unrelated error messages.
      // The run-history grid renders Automation / Status / Started / Duration —
      // the error text appears in NO cell.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [SEARCH_ERROR_AUTOMATION, SEARCH_OTHER_ERROR_AUTOMATION],
        },
        { adminBootstrap: SEARCH_ADMIN }
      )
      await signIn({ email: SEARCH_ADMIN.email, password: SEARCH_ADMIN.password })
      await triggerRuns(page.request, SEARCH_ERROR_AUTOMATION.name, 2)
      await triggerRuns(page.request, SEARCH_OTHER_ERROR_AUTOMATION.name, 3)

      // Control: both automations really did fail, so the discriminator below
      // is the error TEXT and not "which automation produced a failure at all".
      const all = decodeOrThrow(automationsRunsListResponseSchema)(
        await (await page.request.get('/api/admin/automations/runs?limit=50')).json()
      )
      expect(all.items).toHaveLength(5)
      expect(all.items.every((r) => r.status === 'failed')).toBe(true)

      // WHEN: the operator searches for the token from ONE of the two failures —
      // the question "which runs blew up on ECONNREFUSED", which is unanswerable
      // from the rendered cells.
      const response = await page.request.get('/api/admin/automations/runs?q=ECONNREFUSED')

      // THEN: only the runs of the automation that threw it come back.
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(automationsRunsListResponseSchema)(await response.json())
      expect(parsed.items).toHaveLength(2)
      expect(new Set(parsed.items.map((r) => r.automationName))).toEqual(
        new Set(['invoice-dispatch'])
      )

      // AND: the endpoint DECLARES that it applied the term. This is the field
      // the grid reads to suppress its own in-memory filter — without it the
      // client re-filters over Automation / Status / Started / Duration, finds
      // "ECONNREFUSED" in none of them, and shows the operator an empty table
      // for a search the server just answered correctly.
      expect(parsed.appliedQuery).toBe('ECONNREFUSED')
    }
  )

  test(
    'ADMIN-AUTOMATIONS-RUNS-LIST-015: appliedQuery is present on EVERY response and is null when no term applied — the three-state contract read by key presence',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an admin and a small run history.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [SEARCH_NEEDLE_AUTOMATION, SEARCH_BULK_AUTOMATION],
        },
        { adminBootstrap: SEARCH_ADMIN }
      )
      await signIn({ email: SEARCH_ADMIN.email, password: SEARCH_ADMIN.password })
      await triggerRuns(page.request, SEARCH_NEEDLE_AUTOMATION.name, 1)
      await triggerRuns(page.request, SEARCH_BULK_AUTOMATION.name, 2)

      const raw = async (suffix: string): Promise<Record<string, unknown>> =>
        (await (await page.request.get(`/api/admin/automations/runs${suffix}`)).json()) as Record<
          string,
          unknown
        >

      // WHEN: no term is supplied.
      const none = await raw('')

      // THEN: the KEY is present and the value is null. Presence — not
      // truthiness — is how the client distinguishes "this endpoint searches
      // server-side, you supplied nothing" from "this endpoint does not search,
      // keep filtering". Omitting the key on a no-term request would silently
      // re-enable the in-memory filter the moment an operator CLEARS the box.
      expect('appliedQuery' in none).toBe(true)
      expect(none['appliedQuery']).toBeNull()

      // AND: an EMPTY term means "no search" — the unfiltered page — not
      // "match nothing". An operator who deletes their term expects the full
      // history back, not a blank table they can only escape by reloading.
      const empty = await raw('?q=')
      expect(empty['appliedQuery']).toBeNull()
      expect(empty['items'] as ReadonlyArray<unknown>).toHaveLength(3)

      // AND: a whitespace-only term is the same thing.
      const blank = await raw('?q=%20%20')
      expect(blank['appliedQuery']).toBeNull()
      expect(blank['items'] as ReadonlyArray<unknown>).toHaveLength(3)

      // AND: a real term is echoed TRIMMED — what the server actually applied,
      // never the raw string the operator typed.
      const padded = await raw('?q=%20quarterly%20')
      expect(padded['appliedQuery']).toBe('quarterly')
      expect(padded['items'] as ReadonlyArray<unknown>).toHaveLength(1)
    }
  )

  test(
    'ADMIN-AUTOMATIONS-RUNS-LIST-016: ?q= composes with ?status rather than replacing it, and a term matching nothing returns an empty page',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: one automation that succeeds and one that fails, so `?status`
      // and `?q=` can narrow along two different axes.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [SEARCH_BULK_AUTOMATION, SEARCH_ERROR_AUTOMATION],
        },
        { adminBootstrap: SEARCH_ADMIN }
      )
      await signIn({ email: SEARCH_ADMIN.email, password: SEARCH_ADMIN.password })
      await triggerRuns(page.request, SEARCH_BULK_AUTOMATION.name, 3)
      await triggerRuns(page.request, SEARCH_ERROR_AUTOMATION.name, 2)

      // Control: each knob ALONE selects a different, non-empty subset. Without
      // this, an AND that silently behaved as an OR — or as "ignore one of
      // them" — could still produce the expected count below by luck.
      const byStatus = decodeOrThrow(automationsRunsListResponseSchema)(
        await (await page.request.get('/api/admin/automations/runs?status=failed')).json()
      )
      expect(byStatus.items).toHaveLength(2)
      const byTerm = decodeOrThrow(automationsRunsListResponseSchema)(
        await (await page.request.get('/api/admin/automations/runs?q=inventory')).json()
      )
      expect(byTerm.items).toHaveLength(3)

      // WHEN: the two are combined on a pair that cannot both hold.
      const conflicting = decodeOrThrow(automationsRunsListResponseSchema)(
        await (
          await page.request.get('/api/admin/automations/runs?status=failed&q=inventory')
        ).json()
      )

      // THEN: zero rows — AND, not OR, and not "the last filter wins". Each of
      // the two controls above returned rows, so an empty result here can only
      // mean the predicates were intersected.
      expect(conflicting.items).toEqual([])
      expect(conflicting.appliedQuery).toBe('inventory')

      // AND: a term matching nothing at all returns an empty page, never the
      // unfiltered history. A search that answers "everything" answers nothing.
      const nomatch = decodeOrThrow(automationsRunsListResponseSchema)(
        await (await page.request.get('/api/admin/automations/runs?q=nonexistent-zzz')).json()
      )
      expect(nomatch.items).toEqual([])
      expect(nomatch.nextCursor).toBeNull()
      expect(nomatch.appliedQuery).toBe('nonexistent-zzz')
    }
  )

  test(
    'ADMIN-AUTOMATIONS-RUNS-LIST-017: run STATUS is not part of the free-text haystack — it has its own filter, and folding it in would bury the row the operator wanted',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: a history of completed runs, from automations whose names share
      // no substring with any status value.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [SEARCH_BULK_AUTOMATION, SEARCH_NEEDLE_AUTOMATION],
        },
        { adminBootstrap: SEARCH_ADMIN }
      )
      await signIn({ email: SEARCH_ADMIN.email, password: SEARCH_ADMIN.password })
      await triggerRuns(page.request, SEARCH_BULK_AUTOMATION.name, 3)

      // Control: the runs really do carry `status: 'completed'`, so the
      // assertion below is about the SEARCH excluding the column and not about
      // the fixture having no completed runs to find.
      const control = decodeOrThrow(automationsRunsListResponseSchema)(
        await (await page.request.get('/api/admin/automations/runs?status=completed')).json()
      )
      expect(control.items).toHaveLength(3)

      // WHEN: the operator types a status word into the free-text box.
      const response = await page.request.get('/api/admin/automations/runs?q=completed')

      // THEN: nothing matches. `status` is reachable through `?status` and the
      // surface's own combobox; folding it into free text would make `?q=failed`
      // return every failed run in the app — a category match nobody asked for,
      // burying the single run they were looking for. The two knobs compose
      // with AND instead (ADMIN-AUTOMATIONS-RUNS-LIST-016).
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(automationsRunsListResponseSchema)(await response.json())
      expect(parsed.items).toEqual([])
      expect(parsed.appliedQuery).toBe('completed')
    }
  )

  test(
    'ADMIN-AUTOMATIONS-RUNS-LIST-018: a member caller still gets the anti-enumeration 404 when ?q= is present',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp }) => {
      // GIVEN: an admin-bootstrapped app and a plain member account.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [SEARCH_BULK_AUTOMATION],
        },
        { adminBootstrap: SEARCH_ADMIN }
      )
      await signUp({
        email: 'member@example.com',
        password: 'MemberPass123!',
        name: 'Plain Member',
      })
      await signIn({ email: 'member@example.com', password: 'MemberPass123!' })

      // WHEN: the member calls the endpoint WITH a search term.
      const response = await page.request.get('/api/admin/automations/runs?q=inventory')

      // THEN: 404, exactly as without the term. A new query parameter must not
      // open a new path into the endpoint — and 404 rather than 403 so the
      // caller cannot confirm the route exists (S1).
      expect(response.status()).toBe(404)
    }
  )

  test(
    'ADMIN-AUTOMATIONS-RUNS-LIST-020: ?triggerName scopes the list to the runs one trigger started, by its name, and AND-combines with ?automationName',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an admin, and three runs — the warehouse webhook and the manual
      // entry of `sync-stock`, and the unnamed webhook of another automation
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [SYNC_STOCK_AUTOMATION, HAPPY_AUTOMATION],
        },
        { adminBootstrap: ADMIN_BOOTSTRAP }
      )
      await signIn({ email: ADMIN_BOOTSTRAP.email, password: ADMIN_BOOTSTRAP.password })
      await seedOneRunPerTrigger(page.request)

      // WHEN: the operator asks for the runs the manual entry started
      const onDemand = await runsByTrigger(page.request, { triggerName: 'on-demand' })

      // THEN: exactly that run, carrying the name it was asked by
      expect(onDemand).toHaveLength(1)
      expect(onDemand[0]).toMatchObject({
        automationName: 'sync-stock',
        triggerType: 'manual',
        triggerName: 'on-demand',
      })

      // AND: the filter reads the NAME, not the type — the warehouse run is a
      // webhook run, yet only the unnamed webhook answers to `webhook`
      const warehouse = await runsByTrigger(page.request, { triggerName: 'warehouse' })
      expect(warehouse.map((run) => run.triggerType)).toEqual(['webhook'])
      const webhook = await runsByTrigger(page.request, { triggerName: 'webhook' })
      expect(webhook.map((run) => run.automationName)).toEqual([HAPPY_AUTOMATION.name])

      // AND: it AND-combines with the automation filter rather than replacing it
      const crossed = await runsByTrigger(page.request, {
        triggerName: 'on-demand',
        automationName: HAPPY_AUTOMATION.name,
      })
      expect(crossed).toHaveLength(0)
    }
  )

  test(
    'ADMIN-AUTOMATIONS-RUNS-LIST-043: ?q= searches the failure text as the list shows it: a password the list shows as three stars finds no run, and the words around it do',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: a failed run whose error shows three stars for a password
      // WHEN: an administrator searches the password, then the words around it
      // THEN: the password finds no run, and the words find it
      await expectSearchReadsWhatTheListShows({ page, startServerWithSchema, signIn, executeQuery })
    }
  )
})

// ============================================================================
// What a run concerns and how far it got (ADMIN-AUTOMATIONS-RUNS-LIST-021/022)
//
// A run history row is read at a glance: which record the run was about, and
// whether it ran every step. Both are FACTS the server already holds — the
// record in the run's own trigger payload and its trigger's declared table, the
// progress in the recorded step rows and the automation's declared actions — so
// the console never has to parse `triggerData` or guess from step data.
// ============================================================================

/** An order table whose creation starts a two-step fulfilment automation. */
const ORDERS_APP = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'orders',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' },
        { id: 2, name: 'customer', type: 'single-line-text' },
      ],
    },
  ],
  automations: [
    {
      name: 'fulfil-order',
      triggers: [{ type: 'record', table: 'orders', events: ['create'] }],
      actions: [
        {
          name: 'reserveStock',
          type: 'code',
          operator: 'runTypescript',
          props: { code: 'async function execute() { return { reserved: true } }' },
        },
        {
          name: 'notifyWarehouse',
          type: 'code',
          operator: 'runTypescript',
          props: { code: 'async function execute() { return { notified: true } }' },
        },
      ],
    },
    HAPPY_AUTOMATION,
  ],
} as const

/** A three-step export whose second step fails, so the run stops at 2 of 3. */
const NIGHTLY_EXPORT_AUTOMATION = {
  name: 'nightly-export',
  trigger: { type: 'webhook', method: 'POST' },
  actions: [
    {
      name: 'collectInvoices',
      type: 'code',
      operator: 'runTypescript',
      props: { code: 'async function execute() { return { invoices: 14 } }' },
    },
    {
      name: 'uploadToAccounting',
      type: 'code',
      operator: 'runTypescript',
      props: {
        code: 'async function execute() { throw new Error("accounting endpoint refused the upload") }',
      },
    },
    {
      name: 'emailSummary',
      type: 'code',
      operator: 'runTypescript',
      props: { code: 'async function execute() { return { sent: true } }' },
    },
  ],
} as const

interface RunGlance {
  readonly id: string
  readonly automationName: string
  readonly status: string
  readonly recordTable?: string | null
  readonly recordId?: string | null
  readonly stepsRun?: number
  readonly stepCount?: number | null
  readonly stepsLabel?: string
}

/** The admin run list, as raw rows — the fields under test are read directly. */
async function listRunGlances(
  request: APIRequestContext,
  automationName: string
): Promise<ReadonlyArray<RunGlance>> {
  const response = await request.get(
    `/api/admin/automations/runs?automationName=${encodeURIComponent(automationName)}`
  )
  expect(response.status()).toBe(200)
  return ((await response.json()) as { readonly items: ReadonlyArray<RunGlance> }).items
}

/**
 * Save `locale` as the signed-in operator's ACCOUNT language from the console
 * profile, then forget the `sovrium_language` cookie the save may also leave —
 * so what follows reads the account and nothing else.
 */
async function saveAccountLanguageOnly(page: Page, locale: string): Promise<string> {
  await page.goto('/_admin/profile')
  await saveConsoleLanguage(page, locale)
  await page.context().clearCookies({ name: 'sovrium_language' })
  const origin = new URL(page.url()).origin
  const left = (await page.context().cookies(origin)).filter((c) => c.name === 'sovrium_language')
  expect(left, 'no language cookie is left to answer for the account').toHaveLength(0)
  return origin
}

/** Run the three-step export once and wait until its run has failed on step 2. */
async function runNightlyExportToFailure(page: Page, night: string): Promise<void> {
  await page.request.post('/api/automations/nightly-export/webhook', { data: { night } })
  await expect
    .poll(async () => (await listRunGlances(page.request, 'nightly-export'))[0]?.status)
    .toBe('failed')
}

test.describe('US-ADMIN-AUTOMATIONS-RUNS-LIST: a run row says what it concerned and how far it got', () => {
  test(
    'ADMIN-AUTOMATIONS-RUNS-LIST-021: a run started by a record trigger names its record as recordTable and recordId on the list and the detail; a webhook run carries both as null',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an admin on an app where creating an order starts `fulfil-order`,
      // plus an unrelated webhook automation
      await startServerWithSchema(ORDERS_APP, { adminBootstrap: ADMIN_BOOTSTRAP })
      await signIn({ email: ADMIN_BOOTSTRAP.email, password: ADMIN_BOOTSTRAP.password })

      // WHEN: the operator's team records order ORD-2291, and the webhook fires once
      const created = await page.request.post('/api/tables/orders/records', {
        data: { fields: { reference: 'ORD-2291', customer: 'Atelier Brun' } },
      })
      expect(created.status()).toBe(201)
      const orderId = String(((await created.json()) as { readonly id: string | number }).id)
      await triggerRuns(page.request, HAPPY_AUTOMATION.name, 1)

      // THEN: the fulfilment run names the order it was about — the trigger's
      // declared table and the record id, as the records API spells it
      await expect
        .poll(async () => (await listRunGlances(page.request, 'fulfil-order')).length)
        .toBe(1)
      const [fulfil] = await listRunGlances(page.request, 'fulfil-order')
      expect(fulfil).toMatchObject({ recordTable: 'orders', recordId: orderId })

      // AND: the detail carries the same reference, so a drawer can link to it
      const detail = await page.request.get(`/api/admin/automations/runs/${fulfil!.id}`)
      expect(detail.status()).toBe(200)
      expect((await detail.json()) as RunGlance).toMatchObject({
        recordTable: 'orders',
        recordId: orderId,
      })

      // AND: a webhook run concerns no record — both keys are present and
      // null, never absent, so a column can tell "no record" from "not loaded"
      const [webhookRun] = await listRunGlances(page.request, HAPPY_AUTOMATION.name)
      expect(webhookRun).toHaveProperty('recordTable', null)
      expect(webhookRun).toHaveProperty('recordId', null)
    }
  )

  test(
    'ADMIN-AUTOMATIONS-RUNS-LIST-022: every run carries stepsRun and stepCount — a run that failed on its second of three steps reads 2 of 3, and an automation no longer declared reads stepCount null',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an admin on an app declaring a three-step nightly export whose
      // upload step fails, and a one-step automation that always succeeds
      const app = {
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [NIGHTLY_EXPORT_AUTOMATION, HAPPY_AUTOMATION],
      } as const
      await startServerWithSchema(app, { adminBootstrap: ADMIN_BOOTSTRAP })
      await signIn({ email: ADMIN_BOOTSTRAP.email, password: ADMIN_BOOTSTRAP.password })

      // WHEN: each automation runs once
      await page.request.post('/api/automations/nightly-export/webhook', {
        data: { night: '2026-10-14' },
      })
      await triggerRuns(page.request, HAPPY_AUTOMATION.name, 1)

      // THEN: the failed export reads 2 of 3 — the step that collected the
      // invoices and the step that failed were recorded, the summary never ran
      await expect
        .poll(async () => (await listRunGlances(page.request, 'nightly-export'))[0]?.status)
        .toBe('failed')
      const [exportRun] = await listRunGlances(page.request, 'nightly-export')
      expect(exportRun).toMatchObject({ stepsRun: 2, stepCount: 3 })

      // AND: the one-step success reads 1 of 1
      const [happy] = await listRunGlances(page.request, HAPPY_AUTOMATION.name)
      expect(happy).toMatchObject({ stepsRun: 1, stepCount: 1 })

      // AND: the detail agrees with the list, and with its own steps array
      const detail = (await (
        await page.request.get(`/api/admin/automations/runs/${exportRun!.id}`)
      ).json()) as RunGlance & { readonly steps: ReadonlyArray<{ readonly status: string }> }
      expect(detail).toMatchObject({ stepsRun: 2, stepCount: 3 })
      // The detail lists every step row, the skipped summary included; only
      // the steps that actually ran count towards stepsRun
      expect(detail.steps.map((step) => step.status)).toEqual(['completed', 'failed', 'skipped'])
      expect(detail.steps.filter((step) => step.status !== 'skipped')).toHaveLength(2)

      // WHEN: the export is removed from the configuration; its history stays
      await startServerWithSchema(
        { ...app, automations: [HAPPY_AUTOMATION] },
        { adminBootstrap: ADMIN_BOOTSTRAP }
      )
      await signIn({ email: ADMIN_BOOTSTRAP.email, password: ADMIN_BOOTSTRAP.password })

      // THEN: the old run still says how far it got, but no longer claims a
      // declared length it cannot know
      const [orphan] = await listRunGlances(page.request, 'nightly-export')
      expect(orphan).toMatchObject({ stepsRun: 2, stepCount: null })
    }
  )

  test(
    'ADMIN-AUTOMATIONS-RUNS-LIST-023: every run carries stepsLabel, how far it got in the operator’s language — "2 of 3" in English, "2 sur 3" in French, and just "2" once the automation is no longer declared',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an admin on an app declaring a three-step nightly export whose
      // upload step fails, and a one-step automation that always succeeds
      const app = {
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [NIGHTLY_EXPORT_AUTOMATION, HAPPY_AUTOMATION],
      } as const
      await startServerWithSchema(app, { adminBootstrap: ADMIN_BOOTSTRAP })
      await signIn({ email: ADMIN_BOOTSTRAP.email, password: ADMIN_BOOTSTRAP.password })

      // WHEN: each automation runs once, and an operator with no language
      // preference reads the history
      await page.request.post('/api/automations/nightly-export/webhook', {
        data: { night: '2026-10-16' },
      })
      await triggerRuns(page.request, HAPPY_AUTOMATION.name, 1)
      await expect
        .poll(async () => (await listRunGlances(page.request, 'nightly-export'))[0]?.status)
        .toBe('failed')

      // THEN: the failed export reads "2 of 3" — one reading built from
      // stepsRun and stepCount, which both stay on the row beside it
      const [exportRun] = await listRunGlances(page.request, 'nightly-export')
      expect(exportRun).toMatchObject({ stepsRun: 2, stepCount: 3, stepsLabel: '2 of 3' })

      // AND: the one-step success reads "1 of 1"
      const [happy] = await listRunGlances(page.request, HAPPY_AUTOMATION.name)
      expect(happy?.stepsLabel).toBe('1 of 1')

      // AND: the run's detail carries the same reading as its row
      const detailResponse = await page.request.get(`/api/admin/automations/runs/${exportRun!.id}`)
      expect(detailResponse.status()).toBe(200)
      expect(((await detailResponse.json()) as RunGlance).stepsLabel).toBe('2 of 3')

      // WHEN: the operator's language is French — the `sovrium_language`
      // preference the console itself is composed from
      const origin = new URL(detailResponse.url()).origin
      await page.context().addCookies([{ name: 'sovrium_language', value: 'fr', url: origin }])

      // THEN: the same run reads "2 sur 3", while the two figures are unchanged
      const [exportRunFr] = await listRunGlances(page.request, 'nightly-export')
      expect(exportRunFr).toMatchObject({ stepsRun: 2, stepCount: 3, stepsLabel: '2 sur 3' })

      // WHEN: the export is removed from the configuration; its history stays
      await startServerWithSchema(
        { ...app, automations: [HAPPY_AUTOMATION] },
        { adminBootstrap: ADMIN_BOOTSTRAP }
      )
      await signIn({ email: ADMIN_BOOTSTRAP.email, password: ADMIN_BOOTSTRAP.password })

      // THEN: with no declared length to compare against, the reading is the
      // count of steps that ran and nothing more
      const [orphan] = await listRunGlances(page.request, 'nightly-export')
      expect(orphan).toMatchObject({ stepsRun: 2, stepCount: null, stepsLabel: '2' })
    }
  )

  test(
    'ADMIN-AUTOMATIONS-RUNS-LIST-024: an operator whose account language is French, with no language cookie, reads the run’s steps as "2 sur 3"',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an admin on an app declaring the three-step nightly export,
      // whose upload step fails — the run stops at 2 of 3
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [NIGHTLY_EXPORT_AUTOMATION],
        },
        { adminBootstrap: ADMIN_BOOTSTRAP }
      )
      await signIn({ email: ADMIN_BOOTSTRAP.email, password: ADMIN_BOOTSTRAP.password })
      await runNightlyExportToFailure(page, '2026-10-16')

      // AND: the operator chose French on their console profile — the
      // ACCOUNT's language — and the browser holds no language cookie at all
      await saveAccountLanguageOnly(page, 'fr-FR')

      // WHEN: the operator reads the run history and the run's detail
      const [exportRun] = await listRunGlances(page.request, 'nightly-export')
      const detail = await page.request.get(`/api/admin/automations/runs/${exportRun!.id}`)
      expect(detail.status()).toBe(200)

      // THEN: the run reads "2 sur 3" on the list and on the detail — the
      // account language alone names the language — the two figures unchanged
      expect(exportRun).toMatchObject({ stepsRun: 2, stepCount: 3, stepsLabel: '2 sur 3' })
      expect(((await detail.json()) as RunGlance).stepsLabel).toBe('2 sur 3')
    }
  )

  test(
    'ADMIN-AUTOMATIONS-RUNS-LIST-025: the account language wins over a conflicting language cookie — account French, cookie English, the run reads "2 sur 3"',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the same failed nightly export, and an operator whose account
      // language is French
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [NIGHTLY_EXPORT_AUTOMATION],
        },
        { adminBootstrap: ADMIN_BOOTSTRAP }
      )
      await signIn({ email: ADMIN_BOOTSTRAP.email, password: ADMIN_BOOTSTRAP.password })
      await runNightlyExportToFailure(page, '2026-10-16')
      const origin = await saveAccountLanguageOnly(page, 'fr-FR')

      // AND: the browser remembers English in its `sovrium_language` cookie —
      // a preference the account has since overridden
      await page.context().addCookies([{ name: 'sovrium_language', value: 'en', url: origin }])

      // WHEN: the operator reads the run history
      const [exportRun] = await listRunGlances(page.request, 'nightly-export')

      // THEN: the account wins — the run reads "2 sur 3", not "2 of 3"
      expect(exportRun).toMatchObject({ stepsRun: 2, stepCount: 3, stepsLabel: '2 sur 3' })
    }
  )

  test(
    'ADMIN-AUTOMATIONS-RUNS-LIST-026: the run detail names the automation by its declared label as automationLabel and each step by its declared label, falling back to the name made readable where none is declared',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an admin on an app declaring the nightly export with a label,
      // whose first two steps carry labels and whose last step does not, and
      // the one-step automation that declares no label at all
      const labelledExport = {
        ...NIGHTLY_EXPORT_AUTOMATION,
        label: 'Nightly accounting export',
        actions: [
          { ...NIGHTLY_EXPORT_AUTOMATION.actions[0], label: 'Collect the invoices' },
          { ...NIGHTLY_EXPORT_AUTOMATION.actions[1], label: 'Upload to accounting' },
          NIGHTLY_EXPORT_AUTOMATION.actions[2],
        ],
      }
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [labelledExport, HAPPY_AUTOMATION],
        },
        { adminBootstrap: ADMIN_BOOTSTRAP }
      )
      await signIn({ email: ADMIN_BOOTSTRAP.email, password: ADMIN_BOOTSTRAP.password })
      await runNightlyExportToFailure(page, '2026-10-17')
      await triggerRuns(page.request, HAPPY_AUTOMATION.name, 1)

      // WHEN: the operator reads the export run's detail
      const [exportRun] = await listRunGlances(page.request, 'nightly-export')
      const response = await page.request.get(`/api/admin/automations/runs/${exportRun!.id}`)
      expect(response.status()).toBe(200)
      const detail = (await response.json()) as {
        readonly automationName: string
        readonly automationLabel?: unknown
        readonly steps: ReadonlyArray<{ readonly name: string; readonly label?: unknown }>
      }

      // THEN: the run names its automation as a person reads it, beside the
      // identifier, which stays as it was
      expect(detail.automationName).toBe('nightly-export')
      expect(detail.automationLabel).toBe('Nightly accounting export')

      // AND: each step carries its declared label, and the step that declares
      // none reads its name made readable — a label is always there to show
      expect(detail.steps.map((step) => [step.name, step.label])).toEqual([
        ['collectInvoices', 'Collect the invoices'],
        ['uploadToAccounting', 'Upload to accounting'],
        ['emailSummary', 'Email summary'],
      ])

      // WHEN: the operator reads the detail of the automation with no label
      const [happyRun] = await listRunGlances(page.request, HAPPY_AUTOMATION.name)
      const happy = (await (
        await page.request.get(`/api/admin/automations/runs/${happyRun!.id}`)
      ).json()) as { readonly automationLabel?: unknown }

      // THEN: its label is its name made readable
      expect(happy.automationLabel).toBe('Happy path automation')
    }
  )
})

// ─── The Runs › History toolbar and its numeric cells ─────────────────────

/** An app with a run that succeeds and a run that fails, for the History tab. */
const HISTORY_TOOLBAR_APP = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  automations: [HAPPY_AUTOMATION, FAILING_AUTOMATION],
} as const

/**
 * The two facet captions on the search box's row, which stay the controls'
 * accessible names. The trigger filter sits in the Filters panel with the period and routine-runs
 * filters (DEC-1300: at most two visible filters), and is read there.
 */
const FACET_NAMES = ['Filter by automation', 'Filter by status'] as const

/**
 * Open the panel the Filters button holds the trigger, period and routine-runs
 * filters in, off the search box's row (DEC-1300: at most two visible filters).
 */
async function openFiltersPanel(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: 'Filters', exact: true }).click()
  const panel = page.getByTestId('runs-filters-panel')
  await expect(panel).toBeVisible()
  return panel
}

/**
 * The trigger filter is off the search box's row and waits, under its name, in
 * the Filters panel; Escape closes the panel again.
 */
async function expectTriggerFilterInFiltersPanel(page: Page): Promise<void> {
  await expect(page.getByRole('combobox', { name: 'Filter by trigger', exact: true })).toBeHidden()
  const panel = await openFiltersPanel(page)
  await expect(
    panel.getByRole('combobox', { name: 'Filter by trigger', exact: true })
  ).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(panel).toBeHidden()
}

/** Boot the history app, sign the operator in, and record one run of each kind. */
async function openRunHistory(
  page: Page,
  startServerWithSchema: (app: typeof HISTORY_TOOLBAR_APP, options: object) => Promise<unknown>,
  signIn: (credentials: { email: string; password: string }) => Promise<unknown>,
  /** A reboot inside the regression starts from an empty database. */
  freshDatabase = false
): Promise<void> {
  await startServerWithSchema(HISTORY_TOOLBAR_APP, {
    adminBootstrap: ADMIN_BOOTSTRAP,
    freshDatabase,
  })
  await signIn({ email: ADMIN_BOOTSTRAP.email, password: ADMIN_BOOTSTRAP.password })
  await triggerRuns(page.request, HAPPY_AUTOMATION.name, 1)
  await triggerRuns(page.request, FAILING_AUTOMATION.name, 1)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/_admin/runs')
}

/** The cell under the column headed `header` on the `index`-th body row of `grid`. */
async function cellUnder(grid: Locator, header: string, index = 0): Promise<Locator> {
  const headers = await grid.getByRole('columnheader').allInnerTexts()
  const column = headers.findIndex((text) => text.trim() === header)
  expect(column, `no "${header}" column`).toBeGreaterThanOrEqual(0)
  return grid
    .getByRole('row')
    .filter({ has: grid.page().getByRole('cell') })
    .nth(index)
    .getByRole('cell')
    .nth(column)
}

/** The face and figure style a cell's text is set in, read off its innermost text node's element. */
async function typeOf(cell: Locator): Promise<{ family: string; numeric: string }> {
  return cell.evaluate((element) => {
    const leaf =
      [...element.querySelectorAll('*')].find(
        (child) => child.children.length === 0 && child.textContent?.trim()
      ) ?? element
    const style = getComputedStyle(leaf)
    return { family: style.fontFamily, numeric: style.fontVariantNumeric }
  })
}

test.describe('US-ADMIN-AUTOMATIONS-RUNS-LIST: the History toolbar reads as one row of facets', () => {
  test(
    'ADMIN-AUTOMATIONS-RUNS-LIST-027: the automation and status filters are dashed toolbar facets on the search box’s row, keeping their names with their captions unpainted, the trigger filter waits in the Filters panel, and a status still narrows the grid',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an operator on Runs › History with one successful and one
      // failed run, at desktop width
      await openRunHistory(page, startServerWithSchema, signIn)
      const search = page
        .getByRole('searchbox', { name: 'Find a run' })
        .or(page.getByRole('textbox', { name: 'Find a run' }))
      await expect(search).toBeVisible()

      for (const name of FACET_NAMES) {
        // THEN: each filter keeps its accessible name…
        const facet = page.getByRole('combobox', { name, exact: true })
        await expect(facet, name).toBeVisible()

        // …drawn as a dashed facet, the way shadcn's data-table toolbar draws one.
        // Retrying, not one read: the History tab set is an island that re-renders
        // its panel after load, so the select first found may be replaced mid-read
        await expect(facet, `${name} is a dashed facet`).toHaveCSS('border-top-style', 'dashed')

        // …whose caption is not painted: it names the control for a screen
        // reader and takes no room on the toolbar
        const paintedCaptions = await page.evaluate((caption) => {
          return [...document.querySelectorAll('body *')]
            .filter(
              (element) =>
                element.children.length === 0 &&
                element.tagName !== 'OPTION' &&
                element.textContent?.trim() === caption
            )
            .filter((element) => {
              const box = element.getBoundingClientRect()
              return box.width > 1 && box.height > 1
            }).length
        }, name)
        expect(paintedCaptions, `${name} caption painted`).toBe(0)

        // …and sits on the same row as the search box (polled, for the same reason):
        // its vertical middle falls inside the search box's height. Read as the row
        // rather than as equal tops, so a 48px control row still passes with the
        // facets a few pixels off the box's top
        await expect
          .poll(
            async () => {
              const [searchBox, facetBox] = [await search.boundingBox(), await facet.boundingBox()]
              return searchBox && facetBox
                ? Math.abs(
                    facetBox.y + facetBox.height / 2 - (searchBox.y + searchBox.height / 2)
                  ) /
                    (searchBox.height / 2)
                : Number.POSITIVE_INFINITY
            },
            { message: `${name} middle off the search box's row` }
          )
          .toBeLessThan(1)
      }

      // AND: the trigger filter is not on that row: it waits in the Filters panel
      await expectTriggerFilterInFiltersPanel(page)

      // WHEN: the operator picks the Failed status
      const grid = page.getByRole('table', { name: 'Run history', exact: true })
      await expect(grid.getByRole('row').filter({ hasText: 'Happy path automation' })).toHaveCount(
        1
      )
      await page
        .getByRole('combobox', { name: 'Filter by status', exact: true })
        .selectOption({ label: 'Failed' })

      // THEN: the grid narrows to the failed run
      await expect(grid.getByRole('row').filter({ hasText: 'Happy path automation' })).toHaveCount(
        0
      )
      await expect(grid.getByRole('row').filter({ hasText: 'Failing automation' })).toHaveCount(1)
    }
  )

  test(
    'ADMIN-AUTOMATIONS-RUNS-LIST-028: the History Duration cell reads in the sans face with tabular figures, like Started — not in a monospace face',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an operator on Runs › History with recorded runs
      await openRunHistory(page, startServerWithSchema, signIn)
      const grid = page.getByRole('table', { name: 'Run history', exact: true })
      await expect(grid.getByRole('row').filter({ hasText: 'Happy path automation' })).toHaveCount(
        1
      )

      // WHEN: the Duration and Started cells of the same row are read
      const duration = await typeOf(await cellUnder(grid, 'Duration'))
      const started = await typeOf(await cellUnder(grid, 'Started'))

      // THEN: the duration is set in the console's sans face, as Started is —
      // a number column is aligned by its figures, not by a code font
      expect(duration.family).not.toMatch(/mono/i)
      expect(duration.family).toBe(started.family)
      // AND: its figures are tabular, so durations stack digit over digit
      expect(duration.numeric).toContain('tabular-nums')
      expect(started.numeric).toContain('tabular-nums')
    }
  )
})

// ============================================================================
// When each step ran, and a schedule started by hand
// (ADMIN-AUTOMATIONS-RUNS-LIST-033, -030, -031)
//
// The run page draws a step timeline: which step took the time, and where a
// failure stopped the run. `automation_run_steps` records each step's start, end and
// duration, and the detail publishes them.
//
// A schedule an operator starts by hand runs the schedule's program, so its trigger is
// the schedule's. The run's own trigger data says `invokedOnDemand: true`, and the
// history reads it: the 03:00 run and the one an operator started at 14:54 read
// differently.
// ============================================================================

/** A schedule that publishes the posts due, started by hand from the console. */
const PUBLISH_SCHEDULED_AUTOMATION = {
  name: 'publish-scheduled',
  label: 'Publish scheduled posts',
  // 03:00 every day: far from any test run's wall clock, so the schedule never
  // fires by itself while a spec reads the history.
  trigger: { type: 'cron', expression: '0 3 * * *' },
  actions: [
    {
      name: 'publishDuePosts',
      type: 'code',
      operator: 'runTypescript',
      props: { code: 'async function execute() { return { published: 2 } }' },
    },
  ],
} as const

/** One step of the admin run detail, with the timing facts read raw. */
interface TimedStep {
  readonly name: string
  readonly status: string
  readonly startedAt?: unknown
  readonly completedAt?: unknown
  readonly durationMs?: unknown
}

/** One run of the admin list, with the trigger facts read raw. */
interface TriggerGlance {
  readonly id: string
  readonly automationName: string
  readonly triggerLabel: string
  readonly invokedOnDemand?: unknown
}

/** Start the schedule by hand, as the console's Run now does, and return the run id. */
async function runScheduleNow(request: APIRequestContext): Promise<string> {
  const response = await request.post(
    `/api/automations/${PUBLISH_SCHEDULED_AUTOMATION.name}/trigger`,
    {
      data: {},
    }
  )
  expect(response.ok(), `Run now was refused: ${response.status()}`).toBe(true)
  const { id } = (await response.json()) as { readonly id: string }
  return id
}

/** The admin list, raw, so the facts under test are read as the wire carries them. */
async function triggerGlances(
  request: APIRequestContext,
  query = ''
): Promise<ReadonlyArray<TriggerGlance>> {
  const response = await request.get(`/api/admin/automations/runs${query}`)
  expect(response.status()).toBe(200)
  return ((await response.json()) as { readonly items: ReadonlyArray<TriggerGlance> }).items
}

/** The timing facts of one step must be an instant, an instant and a whole number. */
function expectTimed(step: TimedStep): { start: number; end: number; ms: number } {
  expect(typeof step.startedAt, `${step.name} startedAt`).toBe('string')
  expect(typeof step.completedAt, `${step.name} completedAt`).toBe('string')
  expect(Number.isInteger(step.durationMs), `${step.name} durationMs`).toBe(true)
  const start = Date.parse(step.startedAt as string)
  const end = Date.parse(step.completedAt as string)
  expect(Number.isNaN(start), `${step.name} startedAt is an ISO instant`).toBe(false)
  expect(Number.isNaN(end), `${step.name} completedAt is an ISO instant`).toBe(false)
  return { start, end, ms: step.durationMs as number }
}

test.describe('US-ADMIN-AUTOMATIONS-RUNS-LIST: each step is timed, and a schedule run by hand says so', () => {
  test(
    'ADMIN-AUTOMATIONS-RUNS-LIST-033: every step of the run detail carries when it started, when it ended and how long it took, inside the run and in the order the steps ran',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an operator on an app whose stock check runs two steps, and a
      // nightly export that fails on its second of three steps
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [STOCK_CHECK_AUTOMATION, NIGHTLY_EXPORT_AUTOMATION],
        },
        { adminBootstrap: ADMIN_BOOTSTRAP }
      )
      await signIn({ email: ADMIN_BOOTSTRAP.email, password: ADMIN_BOOTSTRAP.password })
      const [runId] = await triggerRuns(page.request, STOCK_CHECK_AUTOMATION.name, 1)
      expect(runId).toBeDefined()

      // WHEN: the operator opens the stock check's run
      const response = await page.request.get(`/api/admin/automations/runs/${runId}`)
      expect(response.status()).toBe(200)
      const run = (await response.json()) as {
        readonly startedAt: string
        readonly completedAt: string | null
        readonly steps: ReadonlyArray<TimedStep>
      }

      // THEN: each step carries an ISO start, an ISO end and a whole number of
      // milliseconds
      expect(run.steps.map((step) => step.name)).toEqual(['checkStock', 'recordCheck'])
      const [check, record] = run.steps.map(expectTimed)

      // AND: each step ends no earlier than it starts, and its duration is not
      // longer than the time between the two
      for (const timing of [check!, record!]) {
        expect(timing.end).toBeGreaterThanOrEqual(timing.start)
        expect(timing.ms).toBeGreaterThanOrEqual(0)
        expect(timing.ms).toBeLessThanOrEqual(timing.end - timing.start + 1)
      }

      // AND: the second step starts once the first has ended, and both lie
      // inside the run itself
      expect(record!.start).toBeGreaterThanOrEqual(check!.end)
      expect(check!.start).toBeGreaterThanOrEqual(Date.parse(run.startedAt))
      expect(run.completedAt).not.toBeNull()
      expect(record!.end).toBeLessThanOrEqual(Date.parse(run.completedAt as string))

      // WHEN: the operator opens the export that failed on its second step
      await runNightlyExportToFailure(page, '2026-10-20')
      const [failed] = await listRunGlances(page.request, NIGHTLY_EXPORT_AUTOMATION.name)
      const failedRun = (await (
        await page.request.get(`/api/admin/automations/runs/${failed!.id}`)
      ).json()) as { readonly steps: ReadonlyArray<TimedStep> }

      // THEN: the step that failed is timed too — where the run stopped is the
      // step an operator times first
      const upload = failedRun.steps.find((step) => step.name === 'uploadToAccounting')
      expect(upload?.status).toBe('failed')
      expectTimed(upload!)
    }
  )

  test(
    'ADMIN-AUTOMATIONS-RUNS-LIST-030: a schedule started by hand reads its schedule and "run on demand" as its trigger, and carries invokedOnDemand, while a run the trigger started carries it false',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an operator on an app with a daily 03:00 schedule and a webhook
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [PUBLISH_SCHEDULED_AUTOMATION, HAPPY_AUTOMATION],
        },
        { adminBootstrap: ADMIN_BOOTSTRAP }
      )
      await signIn({ email: ADMIN_BOOTSTRAP.email, password: ADMIN_BOOTSTRAP.password })

      // WHEN: the operator starts the schedule by hand, and the webhook fires once
      const onDemandId = await runScheduleNow(page.request)
      await triggerRuns(page.request, HAPPY_AUTOMATION.name, 1)
      await expect.poll(async () => (await triggerGlances(page.request)).length).toBe(2)
      const runs = await triggerGlances(page.request)
      const byHand = runs.find((run) => run.id === onDemandId)
      const webhook = runs.find((run) => run.automationName === HAPPY_AUTOMATION.name)

      // THEN: the schedule run reads what it is AND how it was started — the
      // schedule's words first, so the trigger stays the one the filter names
      expect(byHand?.triggerLabel).toBe('Schedule · daily 03:00 · run on demand')
      expect(byHand?.invokedOnDemand).toBe(true)

      // AND: a run its own trigger started carries the fact false, and its
      // reading is unchanged
      expect(webhook?.triggerLabel).toBe('Webhook')
      expect(webhook?.invokedOnDemand).toBe(false)

      // AND: the run detail reads the same as the row
      const detail = (await (
        await page.request.get(`/api/admin/automations/runs/${onDemandId}`)
      ).json()) as { readonly triggerLabel: string; readonly invokedOnDemand?: unknown }
      expect(detail.triggerLabel).toBe('Schedule · daily 03:00 · run on demand')
      expect(detail.invokedOnDemand).toBe(true)

      // WHEN: the operator reads the history in French
      await saveAccountLanguageOnly(page, 'fr-FR')
      const [frenchByHand] = (await triggerGlances(page.request)).filter(
        (run) => run.id === onDemandId
      )

      // THEN: the circumstance is read in French too, after the schedule
      expect(frenchByHand?.triggerLabel).toMatch(/ · lancée à la demande$/)
      expect(frenchByHand?.triggerLabel).toContain('03:00')
    }
  )

  test(
    'ADMIN-AUTOMATIONS-RUNS-LIST-031: ?onDemand=true keeps only the runs an operator started by hand, ?onDemand=false only the others, and either AND-combines with ?automationName',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: two hand-started runs of the schedule and two webhook runs
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [PUBLISH_SCHEDULED_AUTOMATION, HAPPY_AUTOMATION],
        },
        { adminBootstrap: ADMIN_BOOTSTRAP }
      )
      await signIn({ email: ADMIN_BOOTSTRAP.email, password: ADMIN_BOOTSTRAP.password })
      const byHand = [await runScheduleNow(page.request), await runScheduleNow(page.request)]
      await triggerRuns(page.request, HAPPY_AUTOMATION.name, 2)
      await expect.poll(async () => (await triggerGlances(page.request)).length).toBe(4)

      // WHEN: the operator keeps only the runs started by hand
      const onDemand = await triggerGlances(page.request, '?onDemand=true')

      // THEN: exactly the two hand-started runs remain
      expect(onDemand.map((run) => run.id).toSorted()).toEqual([...byHand].toSorted())

      // WHEN: the operator keeps the others
      const others = await triggerGlances(page.request, '?onDemand=false')

      // THEN: only the webhook runs remain
      expect(others.map((run) => run.automationName)).toEqual([
        HAPPY_AUTOMATION.name,
        HAPPY_AUTOMATION.name,
      ])

      // AND: the filter AND-combines with the automation filter
      const crossed = await triggerGlances(
        page.request,
        `?onDemand=true&automationName=${HAPPY_AUTOMATION.name}`
      )
      expect(crossed).toHaveLength(0)

      // AND: a value that is neither word is a 400, never a silently ignored filter
      const bad = await page.request.get('/api/admin/automations/runs?onDemand=sometimes')
      expect(bad.status()).toBe(400)
    }
  )

  /**
   * ADMIN-AUTOMATIONS-RUNS-LIST-032 — the run page titles its step-failure callout
   * "Step N failed · <step>". The read carries the fact, the console composes the
   * words. `failedStep` sits BESIDE `failureKind` (`defect` | `step`): a run whose
   * `failureKind` is `step` names its step here, a run the engine stopped on its own
   * defect or a completed run carries `failedStep: null`.
   */
  test(
    'ADMIN-AUTOMATIONS-RUNS-LIST-032: a run that failed on one of its steps names that step in failedStep — its index and its label, as the steps list carries them — and a completed run carries failedStep null',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an operator on an app whose nightly export fails on its second
      // of three steps, beside a stock check that completes
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [STOCK_CHECK_AUTOMATION, NIGHTLY_EXPORT_AUTOMATION],
        },
        { adminBootstrap: ADMIN_BOOTSTRAP }
      )
      await signIn({ email: ADMIN_BOOTSTRAP.email, password: ADMIN_BOOTSTRAP.password })
      await runNightlyExportToFailure(page, '2026-10-20')
      const [failed] = await listRunGlances(page.request, NIGHTLY_EXPORT_AUTOMATION.name)
      const [completedId] = await triggerRuns(page.request, STOCK_CHECK_AUTOMATION.name, 1)

      // WHEN: the operator opens the failed run
      const response = await page.request.get(`/api/admin/automations/runs/${failed!.id}`)
      expect(response.status()).toBe(200)
      const run = (await response.json()) as {
        readonly failedStep?: unknown
        readonly steps: ReadonlyArray<{
          readonly index: number
          readonly name: string
          readonly label?: string
        }>
      }

      // THEN: failedStep names the upload, by the index and the label the
      // steps list gives that very step
      const upload = run.steps.find((step) => step.name === 'uploadToAccounting')
      expect(upload).toBeDefined()
      expect(run.failedStep).toMatchObject({ index: upload!.index, label: upload!.label })
      expect(run.failedStep).toMatchObject({ index: 1, label: 'Upload to accounting' })

      // AND: a completed run carries failedStep null, never a guess
      const completed = (await (
        await page.request.get(`/api/admin/automations/runs/${completedId}`)
      ).json()) as Readonly<Record<string, unknown>>
      expect(completed['status']).toBe('completed')
      expect(completed['failedStep']).toBeNull()
    }
  )

  /**
   * ADMIN-AUTOMATIONS-RUNS-LIST-036 — "Step N failed" counts from 1, and
   * `index` is the step row's own, zero-based. A page printing
   * `$record.failedStep.index` would title the second step "Step 1", and a
   * declarative page has no arithmetic to add one, so the read carries the
   * number it prints.
   */
  test(
    'ADMIN-AUTOMATIONS-RUNS-LIST-036: failedStep counts the step a run failed on from 1 in number, beside its zero-based index and its label',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an operator on an app whose nightly export fails on its second
      // of three steps
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [NIGHTLY_EXPORT_AUTOMATION],
        },
        { adminBootstrap: ADMIN_BOOTSTRAP }
      )
      await signIn({ email: ADMIN_BOOTSTRAP.email, password: ADMIN_BOOTSTRAP.password })
      await runNightlyExportToFailure(page, '2026-10-21')
      const [failed] = await listRunGlances(page.request, NIGHTLY_EXPORT_AUTOMATION.name)

      // WHEN: the operator opens the failed run
      const response = await page.request.get(`/api/admin/automations/runs/${failed!.id}`)
      expect(response.status()).toBe(200)
      const run = (await response.json()) as { readonly failedStep?: unknown }

      // THEN: the second step is number 2, while its row index stays 1
      expect(run.failedStep).toEqual({ index: 1, number: 2, label: 'Upload to accounting' })
    }
  )
})

/**
 * A webhook app whose `stock-sync` the non-production fault seam kills (its
 * run is closed by the defect guard, as a bug in a handler closes it), whose
 * `price-check` throws from its own code, and whose `happy-path-automation`
 * completes — the three answers `failureKind` can give.
 */
const failureKindApp = {
  name: 'admin-automations-runs-failure-kind',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'stock_levels',
      fields: [
        { name: 'sku', type: 'single-line-text' },
        { name: 'units', type: 'integer' },
      ],
    },
  ],
  automations: [
    {
      name: 'stock-sync',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'recordLevel',
          type: 'record',
          operator: 'create',
          props: { table: 'stock_levels', data: { sku: 'SKU-4471', units: 3 } },
        },
      ],
    },
    {
      name: 'price-check',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'comparePrices',
          type: 'code',
          operator: 'runTypescript',
          props: {
            code: 'async function execute() { throw new Error("supplier price feed returned 0 rows") }',
          },
        },
      ],
    },
    HAPPY_AUTOMATION,
  ],
} as const

/** The id of the one finished run of `automation`, read off the admin list. */
async function finishedRunId(request: APIRequestContext, automation: string): Promise<string> {
  const read = async (): Promise<string | undefined> => {
    const response = await request.get(`/api/admin/automations/runs?automationName=${automation}`)
    if (!response.ok()) return undefined
    const { items } = (await response.json()) as {
      readonly items: ReadonlyArray<{ readonly id: string; readonly status: string }>
    }
    return items.find((run) => !['queued', 'running', 'pending'].includes(run.status))?.id
  }
  await expect.poll(read, { timeout: 15_000 }).toBeDefined()
  return (await read())!
}

test.describe('US-ADMIN-AUTOMATIONS-RUNS-LIST: the run detail says whose fault a failure is', () => {
  // DEC-791: the run page draws a different failure for a run the engine stopped and
  // for a run that failed on its own step, and a page can only branch on a fact its own
  // read carries. The split is the defect guard's: `defect` exactly when the run report
  // read answers an address, which this test reads on the same boot so the two cannot
  // drift. Spawned, because the fault seam is read from the server's environment.
  test(
    'ADMIN-AUTOMATIONS-RUNS-LIST-029: a failed run detail carries failureKind defect when the engine stopped it on an internal error and step when it failed on its own step, matching the run report read; a completed run carries none',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, request }) => {
      // GIVEN: an admin, and one run of each automation
      await startServerWithSchema(failureKindApp, {
        mode: 'spawn',
        adminBootstrap: ADMIN_BOOTSTRAP,
        env: { SOVRIUM_FAULT_INJECTION: 'action:stock-sync' },
      })
      await signIn({ email: ADMIN_BOOTSTRAP.email, password: ADMIN_BOOTSTRAP.password })
      await request.post('/api/automations/stock-sync/webhook', { data: { sku: 'SKU-4471' } })
      await request.post('/api/automations/price-check/webhook', { data: { sku: 'SKU-4471' } })
      await triggerRuns(request, HAPPY_AUTOMATION.name, 1)
      const defectRun = await finishedRunId(request, 'stock-sync')
      const stepRun = await finishedRunId(request, 'price-check')
      const happyRun = await finishedRunId(request, HAPPY_AUTOMATION.name)

      // WHEN: the admin reads the run the engine stopped
      const defect = await request.get(`/api/admin/automations/runs/${defectRun}`)

      // THEN: it failed, and it is the engine's fault
      expect(defect.status()).toBe(200)
      const defectBody = (await defect.json()) as {
        readonly status: string
        readonly failureKind?: string
      }
      expect(defectBody.status).toBe('failed')
      expect(defectBody.failureKind).toBe('defect')

      // AND: it is the run the report read answers an address for
      expect((await request.get(`/api/admin/reports/runs/${defectRun}`)).status()).toBe(200)

      // WHEN: the admin reads the run that failed on its own step
      const step = await request.get(`/api/admin/automations/runs/${stepRun}`)

      // THEN: it failed on its step, and the report read refuses it
      expect(step.status()).toBe(200)
      const stepBody = (await step.json()) as {
        readonly status: string
        readonly failureKind?: string
      }
      expect(stepBody.status).toBe('failed')
      expect(stepBody.failureKind).toBe('step')
      expect((await request.get(`/api/admin/reports/runs/${stepRun}`)).status()).toBe(404)

      // WHEN: the admin reads a run that completed
      const happy = await request.get(`/api/admin/automations/runs/${happyRun}`)

      // THEN: there is no failure to attribute
      expect(happy.status()).toBe(200)
      const happyBody = (await happy.json()) as Record<string, unknown>
      expect(happyBody['status']).toBe('completed')
      expect(Object.keys(happyBody)).not.toContain('failureKind')
    }
  )
})

// ============================================================================
// A period of whole days
//
// The console's date-range picker publishes calendar days
// (`?from=2026-10-17&to=2026-10-17`), and a reader choosing « Today » expects
// that whole day, both ends included. A day is counted in the operator
// timezone; a date-time bound keeps its exact meaning, `to` exclusive.
// ============================================================================

/** A report whose runs these specs write straight into the history. */
const NIGHTLY_REPORT_AUTOMATION = {
  name: 'nightly-report',
  trigger: { type: 'webhook', method: 'POST' },
  actions: [
    {
      name: 'compileReport',
      type: 'code',
      operator: 'runTypescript',
      props: { code: 'async function execute() { return { pages: 4 } }' },
    },
  ],
} as const

/**
 * Five runs of the nightly report around Saturday 17 October 2026, chosen so
 * the UTC day and the Paris day (UTC+2 that week) keep different runs:
 * 21:30Z on the 16th is the 16th in both zones; 22:30Z on the 16th is already
 * the 17th in Paris; midnight UTC opens the UTC 17th; 23:59:59.5Z closes it
 * (01:59 on the 18th in Paris); midnight UTC on the 18th is past both.
 */
const DAY_BOUNDARY_RUNS = [
  '2026-10-16T21:30:00.000Z',
  '2026-10-16T22:30:00.000Z',
  '2026-10-17T00:00:00.000Z',
  '2026-10-17T23:59:59.500Z',
  '2026-10-18T00:00:00.000Z',
] as const

async function insertDayBoundaryRuns(executeQuery: ExecuteQueryFn): Promise<void> {
  await executeQuery(
    `INSERT INTO system.automation_definitions (name, trigger, actions)
     SELECT $1, '{}'::jsonb, '[]'::jsonb
     WHERE NOT EXISTS (SELECT 1 FROM system.automation_definitions WHERE name = $1)`,
    [NIGHTLY_REPORT_AUTOMATION.name]
  )
  for (const startedAt of DAY_BOUNDARY_RUNS) {
    await executeQuery(
      `INSERT INTO system.automation_runs
         (automation_id, status, trigger_name, trigger_data, started_at, completed_at, duration_ms)
       SELECT d.id, 'completed', 'webhook', '{}'::jsonb, $2::timestamptz,
              $2::timestamptz + interval '1 second', 1000
       FROM system.automation_definitions d WHERE d.name = $1`,
      [NIGHTLY_REPORT_AUTOMATION.name, startedAt]
    )
  }
}

/** When each run the list answers started, oldest first, as ISO instants. */
async function startedAtOf(
  request: APIRequestContext,
  query: string
): Promise<ReadonlyArray<string>> {
  const response = await request.get(`/api/admin/automations/runs?${query}`)
  expect(response.status(), `GET /api/admin/automations/runs?${query}`).toBe(200)
  const body = decodeOrThrow(automationsRunsListResponseSchema)(await response.json())
  return body.items.map((item) => new Date(item.startedAt ?? Number.NaN).toISOString()).sort()
}

test.describe('US-ADMIN-AUTOMATIONS-RUNS-LIST: the history reads a period of whole days', () => {
  test(
    'ADMIN-AUTOMATIONS-RUNS-LIST-034: ?from and ?to take calendar days, both included — ?from=2026-10-17&to=2026-10-17 answers exactly the runs started that UTC day, a date-time to stays exclusive, and a period ending before it starts is 400',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: an instance with no SOVRIUM_TIMEZONE (so days are UTC days), an
      // admin, and five runs straddling the 17 October boundaries
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [NIGHTLY_REPORT_AUTOMATION],
        },
        { adminBootstrap: ADMIN_BOOTSTRAP, databaseEngine: 'postgres' }
      )
      await signIn({ email: ADMIN_BOOTSTRAP.email, password: ADMIN_BOOTSTRAP.password })
      await insertDayBoundaryRuns(executeQuery)

      // WHEN: the admin reads the one day the console's « Today » sends
      const oneDay = await startedAtOf(page.request, 'from=2026-10-17&to=2026-10-17')

      // THEN: exactly the two runs started on the 17th answer — the first
      // instant of the day included, the last second of it included too
      expect(oneDay).toEqual(['2026-10-17T00:00:00.000Z', '2026-10-17T23:59:59.500Z'])

      // WHEN: the admin reads two days, the 16th through the 17th
      const twoDays = await startedAtOf(page.request, 'from=2026-10-16&to=2026-10-17')

      // THEN: both nights' runs answer, and the 18th's does not
      expect(twoDays).toEqual(DAY_BOUNDARY_RUNS.slice(0, 4))

      // WHEN: the admin bounds the period with date-times instead
      const exact = await startedAtOf(
        page.request,
        'from=2026-10-17T00:00:00Z&to=2026-10-18T00:00:00Z'
      )

      // THEN: a date-time `to` keeps its exclusive meaning — the run started at
      // exactly midnight on the 18th is left out
      expect(exact).toEqual(['2026-10-17T00:00:00.000Z', '2026-10-17T23:59:59.500Z'])

      // WHEN: the admin asks for a period that ends the day before it starts
      const backwards = await page.request.get(
        '/api/admin/automations/runs?from=2026-10-17&to=2026-10-16'
      )

      // THEN: it is refused as a bad request, not answered as an empty history
      expect(backwards.status()).toBe(400)
    }
  )

  // Spawned: the operator timezone is read once, at boot.
  test(
    'ADMIN-AUTOMATIONS-RUNS-LIST-035: with SOVRIUM_TIMEZONE=Europe/Paris a calendar day is the Paris day — ?from=2026-10-17&to=2026-10-17 answers the runs started from 22:00 UTC on the 16th up to 22:00 UTC on the 17th',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: an instance operated from Paris (UTC+2 that week), an admin, and
      // the same five runs
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [NIGHTLY_REPORT_AUTOMATION],
        },
        {
          mode: 'spawn',
          adminBootstrap: ADMIN_BOOTSTRAP,
          databaseEngine: 'postgres',
          env: { SOVRIUM_TIMEZONE: 'Europe/Paris' },
        }
      )
      await signIn({ email: ADMIN_BOOTSTRAP.email, password: ADMIN_BOOTSTRAP.password })
      await insertDayBoundaryRuns(executeQuery)

      // WHEN: the admin reads Saturday 17 October
      const parisDay = await startedAtOf(page.request, 'from=2026-10-17&to=2026-10-17')

      // THEN: the run at 00:30 Paris time on the 17th (22:30Z on the 16th)
      // answers, and the run at 01:59 Paris time on the 18th (23:59:59.5Z on
      // the 17th) does not — the day is the operator's, not UTC's
      expect(parisDay).toEqual(['2026-10-16T22:30:00.000Z', '2026-10-17T00:00:00.000Z'])
    }
  )
})

// ============================================================================
// Routine runs stay out of the default history
// (ADMIN-AUTOMATIONS-RUNS-LIST-037 .. -041)
//
// A busy app's history is mostly ticks: a trigger declared `history: minimal`
// or `history: none` is its author saying nobody reads its runs one by one,
// and a schedule firing every minute writes 1,440 rows a day. The admin history leaves
// those routine runs out unless `?routine=true` asks for them, and a run that failed,
// waits, or was started by hand is never routine. The public `GET
// /api/automations/runs` lists every run.
// ============================================================================

/** A per-minute health tick whose author keeps only the run row. */
const UPTIME_TICK_AUTOMATION = {
  name: 'uptime-tick',
  trigger: { type: 'webhook', method: 'POST', history: 'minimal' },
  actions: [
    {
      name: 'probe',
      type: 'code',
      operator: 'runTypescript',
      props: { code: 'async function execute() { return { up: true } }' },
    },
  ],
} as const

/** The same kind of tick, on a probe that is down: every run fails. */
const DOWN_PROBE_AUTOMATION = {
  name: 'down-probe',
  trigger: { type: 'webhook', method: 'POST', history: 'minimal' },
  actions: [
    {
      name: 'probeMirror',
      type: 'code',
      operator: 'runTypescript',
      props: {
        code: 'async function execute() { throw new Error("mirror.example.org did not answer within 5 s") }',
      },
    },
  ],
} as const

/** A pull whose author keeps nothing of a run that succeeds, only of one that fails. */
const PRICE_PULL_AUTOMATION = {
  name: 'price-pull',
  trigger: { type: 'webhook', method: 'POST', history: 'none' },
  actions: [
    {
      name: 'pullPrices',
      type: 'code',
      operator: 'runTypescript',
      props: {
        code: 'async function execute() { throw new Error("supplier feed answered 503") }',
      },
    },
  ],
} as const

/**
 * A schedule that fires every minute, and one that fires every quarter hour.
 * Both are switched off, so a server that starts across a minute adds no run to
 * the history the test writes; what is routine is read from the trigger alone.
 */
const HEARTBEAT_SCHEDULE = {
  name: 'heartbeat',
  enabled: false,
  trigger: { type: 'cron', expression: '* * * * *' },
  actions: [
    {
      name: 'beat',
      type: 'code',
      operator: 'runTypescript',
      props: { code: 'async function execute() { return { beat: true } }' },
    },
  ],
} as const

const QUARTER_HOUR_SYNC_SCHEDULE = {
  name: 'quarter-hour-sync',
  enabled: false,
  trigger: { type: 'cron', expression: '*/15 * * * *' },
  actions: [
    {
      name: 'syncOrders',
      type: 'code',
      operator: 'runTypescript',
      props: { code: 'async function execute() { return { synced: 12 } }' },
    },
  ],
} as const

/** One run of the admin list, with the facts the routine filter reads, read raw. */
interface RoutineGlance {
  readonly automationName: string
  readonly status: string
}

/** The raw list body: the runs, their total, and the routine value the server applied. */
async function routineRead(
  request: APIRequestContext,
  query = ''
): Promise<{
  readonly items: ReadonlyArray<RoutineGlance>
  readonly total: unknown
  readonly appliedRoutine: unknown
}> {
  const response = await request.get(`/api/admin/automations/runs${query}`)
  expect(response.status(), `GET /api/admin/automations/runs${query}`).toBe(200)
  return (await response.json()) as {
    readonly items: ReadonlyArray<RoutineGlance>
    readonly total: unknown
    readonly appliedRoutine: unknown
  }
}

/** How many runs of each automation a list answered, by name. */
function countByAutomation(items: ReadonlyArray<RoutineGlance>): Record<string, number> {
  return items.reduce<Record<string, number>>(
    (counts, item) => ({
      ...counts,
      [item.automationName]: (counts[item.automationName] ?? 0) + 1,
    }),
    {}
  )
}

/**
 * Write `count` runs of `automation` straight into the history, started a
 * minute apart from 09:00 UTC on 23 October 2026, with the given status and
 * trigger data. The definition is written first: the engine writes it lazily,
 * at an automation's first run.
 */
async function insertScheduleRuns(
  executeQuery: ExecuteQueryFn,
  runs: {
    readonly automation: string
    readonly count: number
    readonly status: 'completed' | 'failed'
    readonly triggerData: string
  }
): Promise<void> {
  const { automation, count, status, triggerData } = runs
  await executeQuery(
    `INSERT INTO system.automation_definitions (name, trigger, actions)
     SELECT $1, '{}'::jsonb, '[]'::jsonb
     WHERE NOT EXISTS (SELECT 1 FROM system.automation_definitions WHERE name = $1)`,
    [automation]
  )
  const inserted = await executeQuery(
    `INSERT INTO system.automation_runs
       (automation_id, status, trigger_name, trigger_data, started_at, completed_at, duration_ms, error)
     SELECT d.id, $2, 'cron', $3::jsonb,
            timestamptz '2026-10-23T09:00:00Z' + (g - 1) * interval '1 minute',
            timestamptz '2026-10-23T09:00:00Z' + (g - 1) * interval '1 minute' + interval '300 milliseconds',
            300,
            CASE WHEN $2 = 'failed' THEN 'the ping endpoint answered 502' ELSE NULL END
     FROM system.automation_definitions d, generate_series(1, $4::int) AS g
     WHERE d.name = $1
     RETURNING id`,
    [automation, status, triggerData, count]
  )
  expect(inserted.rows, `${count} runs of ${automation}`).toHaveLength(count)
}

test.describe('US-ADMIN-AUTOMATIONS-RUNS-LIST: routine runs stay out of the default history', () => {
  test(
    'ADMIN-AUTOMATIONS-RUNS-LIST-037: the history leaves out the completed runs of a trigger declared history minimal unless ?routine=true asks for them, echoes the value applied as appliedRoutine, and the public run list still lists every run',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an app with a minimal-history uptime tick and an ordinary webhook,
      // the tick fired three times and the webhook once
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [UPTIME_TICK_AUTOMATION, HAPPY_AUTOMATION],
        },
        { adminBootstrap: ADMIN_BOOTSTRAP }
      )
      await signIn({ email: ADMIN_BOOTSTRAP.email, password: ADMIN_BOOTSTRAP.password })
      await triggerRuns(page.request, UPTIME_TICK_AUTOMATION.name, 3)
      await triggerRuns(page.request, HAPPY_AUTOMATION.name, 1)
      await expect
        .poll(async () => (await routineRead(page.request, '?routine=true')).items.length)
        .toBe(4)

      // WHEN: the operator reads the history with no routine parameter
      const byDefault = await routineRead(page.request)

      // THEN: only the webhook run is listed, counted, and the applied value is false
      expect(countByAutomation(byDefault.items)).toEqual({ [HAPPY_AUTOMATION.name]: 1 })
      expect(byDefault.total).toBe(1)
      expect(byDefault.appliedRoutine).toBe(false)

      // AND: spelling the default out answers the same
      const explicitOff = await routineRead(page.request, '?routine=false')
      expect(countByAutomation(explicitOff.items)).toEqual({ [HAPPY_AUTOMATION.name]: 1 })
      expect(explicitOff.appliedRoutine).toBe(false)

      // WHEN: the operator asks for the routine runs too
      const everything = await routineRead(page.request, '?routine=true')

      // THEN: the three ticks join the webhook run, and the applied value is true
      expect(countByAutomation(everything.items)).toEqual({
        [UPTIME_TICK_AUTOMATION.name]: 3,
        [HAPPY_AUTOMATION.name]: 1,
      })
      expect(everything.total).toBe(4)
      expect(everything.appliedRoutine).toBe(true)

      // AND: the public run list lists every run, ticks included
      const publicList = await page.request.get('/api/automations/runs')
      expect(publicList.status()).toBe(200)
      const publicRuns = (
        (await publicList.json()) as { readonly runs: ReadonlyArray<RoutineGlance> }
      ).runs
      expect(countByAutomation(publicRuns)).toEqual({
        [UPTIME_TICK_AUTOMATION.name]: 3,
        [HAPPY_AUTOMATION.name]: 1,
      })
    }
  )

  test(
    'ADMIN-AUTOMATIONS-RUNS-LIST-038: a failed run is never routine — the default history lists the failures of a minimal tick and of a history none pull, ?status=failed finds them with routine runs hidden, and counts.failed counts them',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: a healthy minimal tick fired three times, a down probe (also
      // minimal) fired twice, and a history none pull whose one run failed
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [UPTIME_TICK_AUTOMATION, DOWN_PROBE_AUTOMATION, PRICE_PULL_AUTOMATION],
        },
        { adminBootstrap: ADMIN_BOOTSTRAP }
      )
      await signIn({ email: ADMIN_BOOTSTRAP.email, password: ADMIN_BOOTSTRAP.password })
      await triggerRuns(page.request, UPTIME_TICK_AUTOMATION.name, 3)
      await triggerRuns(page.request, DOWN_PROBE_AUTOMATION.name, 2)
      await triggerRuns(page.request, PRICE_PULL_AUTOMATION.name, 1)
      await expect
        .poll(async () => (await routineRead(page.request, '?routine=true')).items.length)
        .toBe(6)

      // WHEN: the operator reads the default history
      const byDefault = await routineRead(page.request)

      // THEN: every failure is listed, and none of the healthy ticks
      expect(countByAutomation(byDefault.items)).toEqual({
        [DOWN_PROBE_AUTOMATION.name]: 2,
        [PRICE_PULL_AUTOMATION.name]: 1,
      })
      expect(byDefault.items.every((run) => run.status === 'failed')).toBe(true)

      // WHEN: the operator keeps only the failed runs, routine runs still hidden
      const failedResponse = await page.request.get('/api/admin/automations/runs?status=failed')
      expect(failedResponse.status()).toBe(200)
      const failed = (await failedResponse.json()) as {
        readonly items: ReadonlyArray<RoutineGlance>
        readonly counts: { readonly failed: number }
        readonly appliedRoutine: unknown
      }

      // THEN: the three failures answer, and the failed count names them all
      expect(failed.items).toHaveLength(3)
      expect(failed.counts.failed).toBe(3)
      expect(failed.appliedRoutine).toBe(false)
    }
  )

  test(
    'ADMIN-AUTOMATIONS-RUNS-LIST-039: the completed runs of a schedule firing every minute are routine, those of a quarter-hourly schedule are not, and a run of the every-minute schedule that failed or was started by hand stays listed',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: an every-minute heartbeat and a quarter-hourly sync, both switched
      // off so neither adds a run of its own while the history is read
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [HEARTBEAT_SCHEDULE, QUARTER_HOUR_SYNC_SCHEDULE],
        },
        { adminBootstrap: ADMIN_BOOTSTRAP }
      )
      await signIn({ email: ADMIN_BOOTSTRAP.email, password: ADMIN_BOOTSTRAP.password })

      // AND: in the history, ten heartbeats that completed, one that failed, one
      // an operator started by hand, and two completed syncs
      await insertScheduleRuns(executeQuery, {
        automation: HEARTBEAT_SCHEDULE.name,
        count: 10,
        status: 'completed',
        triggerData: '{}',
      })
      await insertScheduleRuns(executeQuery, {
        automation: HEARTBEAT_SCHEDULE.name,
        count: 1,
        status: 'failed',
        triggerData: '{}',
      })
      await insertScheduleRuns(executeQuery, {
        automation: HEARTBEAT_SCHEDULE.name,
        count: 1,
        status: 'completed',
        triggerData: '{"type":"cron","invokedOnDemand":true}',
      })
      await insertScheduleRuns(executeQuery, {
        automation: QUARTER_HOUR_SYNC_SCHEDULE.name,
        count: 2,
        status: 'completed',
        triggerData: '{}',
      })

      // WHEN: the operator reads the default history
      const byDefault = await routineRead(page.request)

      // THEN: the two syncs, the failed heartbeat and the hand-started one are
      // listed; the ten routine heartbeats are not
      expect(countByAutomation(byDefault.items)).toEqual({
        [HEARTBEAT_SCHEDULE.name]: 2,
        [QUARTER_HOUR_SYNC_SCHEDULE.name]: 2,
      })
      const heartbeats = byDefault.items.filter(
        (run) => run.automationName === HEARTBEAT_SCHEDULE.name
      )
      expect(heartbeats.map((run) => run.status).toSorted()).toEqual(['completed', 'failed'])
      expect(byDefault.total).toBe(4)

      // WHEN: the operator asks for the routine runs too
      const everything = await routineRead(page.request, '?routine=true')

      // THEN: all fourteen runs answer
      expect(everything.total).toBe(14)
    }
  )

  test(
    'ADMIN-AUTOMATIONS-RUNS-LIST-040: ?routine takes exactly true or false — any other value is a 400 — and a signed-out caller asking for routine runs still receives the anti-enumeration 404',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an operator on an app with a minimal tick that has run once
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [UPTIME_TICK_AUTOMATION],
        },
        { adminBootstrap: ADMIN_BOOTSTRAP }
      )
      await signIn({ email: ADMIN_BOOTSTRAP.email, password: ADMIN_BOOTSTRAP.password })
      await triggerRuns(page.request, UPTIME_TICK_AUTOMATION.name, 1)

      // WHEN: the operator spells the parameter with a word that is neither value
      const bad = await page.request.get('/api/admin/automations/runs?routine=all')

      // THEN: it is refused as a bad request, never silently ignored
      expect(bad.status()).toBe(400)

      // WHEN: the operator signs out and asks for every run, routine ones included
      await page.request.post('/api/auth/sign-out')
      const signedOut = await page.request.get('/api/admin/automations/runs?routine=true')

      // THEN: the new parameter opens no path — the answer is 404, not 401 or 403
      expect(signedOut.status()).toBe(404)
    }
  )

  test(
    'ADMIN-AUTOMATIONS-RUNS-LIST-041: Runs › History hides routine runs behind a Show routine runs switch, off by default; turning it on lists them, writes the choice in the page address, and a reload keeps it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an operator, an ordinary webhook that ran once and a minimal
      // uptime tick that ran three times
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [UPTIME_TICK_AUTOMATION, HAPPY_AUTOMATION],
        },
        { adminBootstrap: ADMIN_BOOTSTRAP }
      )
      await signIn({ email: ADMIN_BOOTSTRAP.email, password: ADMIN_BOOTSTRAP.password })
      await triggerRuns(page.request, UPTIME_TICK_AUTOMATION.name, 3)
      await triggerRuns(page.request, HAPPY_AUTOMATION.name, 1)

      // WHEN: the operator opens Runs › History
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto('/_admin/runs')
      const grid = page.getByRole('table', { name: 'Run history', exact: true })
      const ticks = grid.getByRole('row').filter({ hasText: 'Uptime tick' })

      // THEN: the webhook run is listed, the ticks are not, and the switch —
      // in the Filters panel, beside the trigger and period filters — is off
      await expect(grid.getByRole('row').filter({ hasText: 'Happy path automation' })).toHaveCount(
        1
      )
      await expect(ticks).toHaveCount(0)
      const routineSwitch = (await openFiltersPanel(page)).getByRole('switch', {
        name: 'Show routine runs',
      })
      await expect(routineSwitch).not.toBeChecked()

      // WHEN: the operator turns the switch on
      await routineSwitch.click()

      // THEN: the three ticks are listed beside the webhook run
      await expect(ticks).toHaveCount(3)

      // AND: the choice is in the page address, so a shared link opens the same way
      await expect(page).toHaveURL(/[?&]automation-runs-filter\.routine=true(&|$)/)

      // WHEN: the operator reloads the page
      await page.reload()

      // THEN: the ticks are still listed, and the switch in the panel still on
      await expect(ticks).toHaveCount(3)
      await expect(
        (await openFiltersPanel(page)).getByRole('switch', { name: 'Show routine runs' })
      ).toBeChecked()
    }
  )
})

// ============================================================================
// THE RUNS ONE SUBMISSION STARTED — the submission drawer's "See its runs" opens the
// Runs page narrowed to one submission. The history takes `?submissionId=` for that:
// the runs its `_admin.runCount` counts, the form trigger's and the record trigger's on
// the record it created.
// ============================================================================

test.describe('US-ADMIN-AUTOMATIONS-RUNS-LIST: the runs one form submission started', () => {
  test(
    'ADMIN-AUTOMATIONS-RUNS-LIST-042: ?submissionId keeps exactly the runs one submission started, the same runs its runCount counts, AND-combines with the other filters, and an id that names no submission reads an empty page rather than a 400',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: two contact submissions, each having started two runs — one on
      // the form, one on the lead it wrote
      await startServerWithSchema(SUBMISSION_RUNS_APP, { adminBootstrap: ADMIN_BOOTSTRAP })
      await signIn({ email: ADMIN_BOOTSTRAP.email, password: ADMIN_BOOTSTRAP.password })
      const ids = await seedTwoSubmissionsWithRuns(page.request, executeQuery)

      // WHEN: the admin reads the history for the first submission
      const first = await runsOfSubmission(page.request, `submissionId=${ids.first}`)

      // THEN: exactly its two runs come back, one per automation
      expect(first.status).toBe(200)
      expect(first.items.map((run) => run.automationName).sort()).toEqual([
        'acknowledge-enquiry',
        'route-new-lead',
      ])

      // AND: none of them is the second submission's, whose own two runs the
      // same filter answers
      const second = await runsOfSubmission(page.request, `submissionId=${ids.second}`)
      expect(second.items).toHaveLength(2)
      const secondIds = new Set(second.items.map((run) => run.id))
      expect(first.items.filter((run) => secondIds.has(run.id))).toEqual([])

      // AND: they are the runs the submission's runCount counts
      const listed = (await (
        await page.request.get('/api/admin/forms/contact-us/submissions')
      ).json()) as {
        readonly items: ReadonlyArray<{
          readonly id: string
          readonly _admin: { readonly runCount?: number }
        }>
      }
      expect(listed.items.find((item) => item.id === ids.first)?._admin.runCount).toBe(
        first.items.length
      )

      // WHEN: the filter is combined with an automation name
      const narrowed = await runsOfSubmission(
        page.request,
        `submissionId=${ids.first}&automationName=route-new-lead`
      )

      // THEN: only that automation's run for that submission remains
      expect(narrowed.items.map((run) => run.automationName)).toEqual(['route-new-lead'])

      // WHEN: the id names no submission
      const unknown = await runsOfSubmission(
        page.request,
        'submissionId=00000000-0000-4000-8000-000000000000'
      )

      // THEN: the history is empty, not refused
      expect(unknown).toEqual({ status: 200, items: [] })
    }
  )
})

/** The search reads a failure as the list shows it (`ADMIN-AUTOMATIONS-RUNS-LIST-043`). */
const expectSearchReadsWhatTheListShows = async ({
  page,
  startServerWithSchema,
  signIn,
  executeQuery,
}: Pick<
  Parameters<Parameters<typeof test>[2]>[0],
  'page' | 'startServerWithSchema' | 'signIn' | 'executeQuery'
>): Promise<void> => {
  // GIVEN: an automation that opens an account, and a failed run of it in the history,
  // whose failure text quotes the password
  const password = 'Genet-Marine-47!'
  await startServerWithSchema(
    {
      name: 'test-app',
      auth: { strategies: [{ type: 'emailAndPassword' }] },
      automations: [
        {
          name: 'open-account',
          trigger: { type: 'webhook', method: 'POST' },
          actions: [
            {
              name: 'open',
              type: 'auth',
              operator: 'createUser',
              props: {
                email: '{{trigger.data.email}}',
                name: 'Newcomer',
                password: '{{trigger.data.password}}',
              },
            },
          ],
        },
      ],
    },
    { adminBootstrap: SEARCH_ADMIN }
  )
  await signIn({ email: SEARCH_ADMIN.email, password: SEARCH_ADMIN.password })
  const sent = await page.request.post('/api/automations/open-account/webhook', {
    data: { email: SEARCH_ADMIN.email, password },
  })
  const { id } = (await sent.json()) as { readonly id: string }
  const failure = `Directory refused the password ${password} for this account`
  await executeQuery(
    `UPDATE ${sqlFor(defaultDialect()).sys('automation_runs')} SET error = ${lit(failure)} WHERE id = ${lit(id)}`
  )
  const found = async (term: string) => {
    const response = await page.request.get(
      `/api/admin/automations/runs?q=${encodeURIComponent(term)}`
    )
    expect(response.status()).toBe(200)
    return decodeOrThrow(automationsRunsListResponseSchema)(await response.json())
  }

  // WHEN: the operator searches words of the failure
  const byWords = await found('directory refused')

  // THEN (control): the run is found, its password shown as three stars
  expect(byWords.items.map((run) => run.id)).toEqual([id])
  expect(JSON.stringify(byWords)).toContain('Directory refused the password ***')

  // WHEN: she searches the password, then a part of it
  const byPassword = await found(password)
  const byPart = await found('Genet-Mar')

  // THEN: neither finds the run, nor counts it
  for (const answer of [byPassword, byPart]) {
    expect(answer.items).toEqual([])
    expect(answer.total).toBe(0)
  }
}
