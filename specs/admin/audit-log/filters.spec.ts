/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for the `GET /api/admin/audit-log?resourceType=` query filter.
 *
 * Source story: docs/user-stories/as-business-admin/admin/audit-log/filters.md
 * Schemas:
 *   - Response  — src/domain/models/api/admin/audit-log/entry.ts
 *                 (`auditLogListResponseSchema`, `auditLogQuerySchema`)
 *   - Catalog   — src/domain/models/api/admin/audit-log/action-catalog.ts
 *
 * WHAT THIS FILE HOLDS — `resourceType` narrows the trail on the server: it is read
 * from the query string, carried on `AuditListFilter` and turned into a predicate, so
 * the page a caller receives holds the type it asked for and nothing else.
 *
 * Every assertion below reads the API's OWN response set. Nothing in this file narrows
 * `items` in JavaScript before asserting on it — a spec that re-filters cannot fail
 * when the filter is ignored.
 *
 * FALSIFIABILITY
 * --------------
 * Each test seeds audit entries of at least TWO distinct resource types from a
 * SINGLE actor before querying. Without that decoy, "returns only X" holds
 * trivially and proves nothing.
 *
 * INVALID VALUES: 200 + empty set, never 400 — see ADMIN-AUDIT-LOG-FILTER-004
 * for the rationale (uniform with the sibling `actorId` / `action` /
 * `transport` filters on this same endpoint).
 *
 * RBAC: gating is upstream (`requireAdminTier()`); this file always queries as
 * a signed-in operator so a failure here is a filter failure, never a 404.
 */

import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { auditLogListResponseSchema } from '@/domain/models/api/admin/audit-log/entry'
import { auditLogFacetsResponseSchema } from '@/domain/models/api/admin/audit-log/facets'
import { test, expect } from '@/specs/fixtures'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

/**
 * App config that makes three distinct audit resource types reachable from one
 * signed-in operator with three plain GETs:
 *
 *   GET /api/admin/config/version                  → resource.type `config`
 *   GET /api/admin/forms                           → resource.type `form`
 *   GET /api/admin/forms/contact-us/submissions    → resource.type `form.submission`
 *
 * The `form` / `form.submission` pair is deliberate: it is a parent type and a
 * dotted COMPOUND child sharing a prefix, which is what makes a prefix-match
 * implementation (`LIKE 'form%'`) distinguishable from an exact match.
 */
/** An entry that only records someone reading, as the Show reads switch counts it. */
const isRead = (action: string): boolean => action.endsWith('.queried') || action.endsWith('.read')

const buildAuditFilterSchema = () => ({
  name: 'audit-filter-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  tables: [
    {
      id: 1,
      name: 'leads',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'email', type: 'email' as const, required: true },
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
      ],
    },
  ],
})

/** Response shape of `GET /api/admin/audit-log`, narrowed to what we assert. */
type AuditItems = (typeof auditLogListResponseSchema.Type)['items']

/**
 * Distinct `resource.type` values present in a response, sorted.
 *
 * This is the load-bearing helper: asserting on the SET of types the API
 * returned is the only way to prove the API filtered. Counting matches after a
 * JS `.filter()` cannot distinguish "the API filtered" from "the API returned
 * everything and the spec threw the rest away".
 */
const distinctResourceTypes = (items: AuditItems): readonly string[] =>
  [...new Set(items.map((entry) => entry.resource.type))].sort()

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Audit Admin' }

/**
 * `-011` .. `-013`: two people's past entries over three days of early
 * September, the shape of "what did Camille do last Tuesday". Camille changed
 * four invoices and read the config once; Yanis changed one invoice in the
 * middle of her day. Every timestamp is UTC and the instance sets no
 * `SOVRIUM_TIMEZONE`, so a calendar day is a UTC day.
 */
const PAST_ENTRIES = [
  {
    id: 'past-1',
    at: '2026-09-01T09:00:00.000Z',
    who: 'camille',
    action: 'table.record.button.invoked',
    resource: 'invoices-17',
  },
  {
    id: 'past-2',
    at: '2026-09-02T10:00:00.000Z',
    who: 'camille',
    action: 'table.record.button.invoked',
    resource: 'invoices-18',
  },
  {
    id: 'past-3',
    at: '2026-09-02T11:00:00.000Z',
    who: 'camille',
    action: 'config.version.queried',
    resource: 'config',
  },
  {
    id: 'past-4',
    at: '2026-09-02T12:00:00.000Z',
    who: 'yanis',
    action: 'table.record.button.invoked',
    resource: 'invoices-19',
  },
  {
    id: 'past-5',
    at: '2026-09-03T09:00:00.000Z',
    who: 'camille',
    action: 'table.record.button.invoked',
    resource: 'invoices-20',
  },
] as const

const CAMILLE = {
  email: 'camille.roux@atelier-nord.example',
  password: 'CamillePass123!',
  name: 'Camille Roux',
}
const YANIS = {
  email: 'yanis.benali@atelier-nord.example',
  password: 'YanisPass123!',
  name: 'Yanis Benali',
}

/**
 * Seeds {@link PAST_ENTRIES} for the two accounts, by their real ids, and a
 * sixth entry whose only distinctive word is in its metadata — the one place a
 * search must never look.
 */
async function seedPastEntries(
  executeQuery: ExecuteQueryFn,
  ids: { readonly camille: string; readonly yanis: string }
): Promise<void> {
  for (const entry of PAST_ENTRIES) {
    const person = entry.who === 'camille' ? CAMILLE : YANIS
    await executeQuery(
      `INSERT INTO system.audit_log (id, created_at, action, actor_id, actor_type, actor_role, actor_email, resource_type, resource_id, severity, result, transport)
       VALUES ($1, $2, $3, $4, 'user', 'admin', $5, $6, $7, 'info', 'success', 'api')`,
      [
        entry.id,
        entry.at,
        entry.action,
        ids[entry.who],
        person.email,
        entry.action.startsWith('config') ? 'config' : 'table.record',
        entry.resource,
      ]
    )
  }
  await executeQuery(
    `INSERT INTO system.audit_log (id, created_at, action, actor_id, actor_type, actor_role, actor_email, resource_type, resource_id, severity, result, transport, metadata)
     VALUES ('past-6', '2026-09-02T13:00:00.000Z', 'table.record.button.invoked', $1, 'user', 'admin', $2, 'table.record', 'invoices-21', 'info', 'success', 'api', '{"note":"quetzal-7781"}')`,
    [ids.yanis, YANIS.email]
  )
}

/** The seeded entry ids a read answers, in the order it answers them. */
const pastIdsOf = async (request: APIRequestContext, query: string): Promise<string[]> => {
  const response = await request.get(`/api/admin/audit-log?${query}`)
  expect(response.status(), query).toBe(200)
  return decodeOrThrow(auditLogListResponseSchema)(await response.json())
    .items.map((entry) => entry.id)
    .filter((id) => id.startsWith('past-'))
}
const OPERATOR = { email: 'audit-op@example.com', password: 'OperatorPass123!', name: 'Audit Op' }

test.describe('US-ADMIN-AUDIT-LOG-FILTERS: filter the audit log by resource type', () => {
  test(
    'ADMIN-AUDIT-LOG-FILTER-001: ?resourceType=config returns only config entries, never the form entries emitted by the same actor',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, adminSetRole }) => {
      // GIVEN: An operator who has read THREE different admin endpoints, so the
      // audit log holds `config`, `form` and `form.submission` entries all
      // attributed to the same actor. The two non-config types are the decoys
      // that make "only config" falsifiable.
      await startServerWithSchema(buildAuditFilterSchema(), { adminBootstrap: ADMIN })
      const opAuth = await signUp(OPERATOR)
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await adminSetRole(opAuth.user.id, 'operator')

      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      expect((await page.request.get('/api/admin/config/version')).status()).toBe(200)
      expect((await page.request.get('/api/admin/forms')).status()).toBe(200)
      expect((await page.request.get('/api/admin/forms/contact-us/submissions')).status()).toBe(200)

      // AND: The unfiltered log genuinely holds more than one resource type —
      // the positive control. If this fails the decoys never landed and the
      // filter assertion below would be vacuous.
      const unfiltered = await page.request.get('/api/admin/audit-log')
      expect(unfiltered.status()).toBe(200)
      const allTypes = distinctResourceTypes(
        decodeOrThrow(auditLogListResponseSchema)(await unfiltered.json()).items
      )
      expect(allTypes).toContain('config')
      expect(allTypes).toContain('form')
      expect(allTypes).toContain('form.submission')

      // WHEN: The operator narrows the feed to the `config` resource type
      const filtered = await page.request.get('/api/admin/audit-log?resourceType=config')

      // THEN: 200, and the response set the API returned contains `config`
      // entries and NOTHING else. Asserted on the API's own item set — this
      // spec never narrows `items` in JS, which is precisely why it can fail.
      expect(filtered.status()).toBe(200)
      const filteredItems = decodeOrThrow(auditLogListResponseSchema)(await filtered.json()).items
      expect(filteredItems.length).toBeGreaterThan(0)
      expect(distinctResourceTypes(filteredItems)).toEqual(['config'])
    }
  )

  test(
    'ADMIN-AUDIT-LOG-FILTER-002: a catalog resource type with no entries returns an empty item set, not the whole log',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, adminSetRole }) => {
      // GIVEN: An operator who has read the config and forms endpoints — so the
      // log is NON-EMPTY — but has never touched a bucket endpoint, so no
      // `bucket` entry can exist. `bucket` is a real catalog resource type
      // (`bucket.list.queried` / `bucket.overview.queried` / …), so this is the
      // legitimate "no rows for a valid filter" case, not an unknown value.
      await startServerWithSchema(buildAuditFilterSchema(), { adminBootstrap: ADMIN })
      const opAuth = await signUp(OPERATOR)
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await adminSetRole(opAuth.user.id, 'operator')

      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      expect((await page.request.get('/api/admin/config/version')).status()).toBe(200)
      expect((await page.request.get('/api/admin/forms')).status()).toBe(200)

      // AND: The unfiltered log is non-empty — the positive control. Without it,
      // an empty result below would be indistinguishable from an empty log.
      const unfiltered = await page.request.get('/api/admin/audit-log')
      expect(unfiltered.status()).toBe(200)
      const allItems = decodeOrThrow(auditLogListResponseSchema)(await unfiltered.json()).items
      expect(allItems.length).toBeGreaterThan(0)
      expect(distinctResourceTypes(allItems)).not.toContain('bucket')

      // WHEN: The operator filters on a resource type that has no entries
      const filtered = await page.request.get('/api/admin/audit-log?resourceType=bucket')

      // THEN: 200 with ZERO items — an explicit empty state. This is the
      // assertion that catches "filter silently ignored" most directly: an
      // ignored filter hands back the full page instead of nothing.
      expect(filtered.status()).toBe(200)
      const filteredItems = decodeOrThrow(auditLogListResponseSchema)(await filtered.json()).items
      expect(filteredItems).toEqual([])
    }
  )

  test(
    'ADMIN-AUDIT-LOG-FILTER-003: ?resourceType=form matches exactly and excludes the dotted compound form.submission',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, adminSetRole }) => {
      // GIVEN: An operator whose audit trail holds BOTH halves of a
      // parent/compound pair — `form` (from `form.list.queried`) and
      // `form.submission` (from `form.submission.list.queried`). Several
      // catalog types are dotted compounds (`form.submission`, `automation.run`,
      // `table.record`), so a prefix match would over-return here while still
      // satisfying ADMIN-AUDIT-LOG-FILTER-001.
      await startServerWithSchema(buildAuditFilterSchema(), { adminBootstrap: ADMIN })
      const opAuth = await signUp(OPERATOR)
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await adminSetRole(opAuth.user.id, 'operator')

      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      expect((await page.request.get('/api/admin/forms')).status()).toBe(200)
      expect((await page.request.get('/api/admin/forms/contact-us/submissions')).status()).toBe(200)

      // AND: Both halves of the pair really are in the log — positive control.
      const unfiltered = await page.request.get('/api/admin/audit-log')
      expect(unfiltered.status()).toBe(200)
      const allTypes = distinctResourceTypes(
        decodeOrThrow(auditLogListResponseSchema)(await unfiltered.json()).items
      )
      expect(allTypes).toContain('form')
      expect(allTypes).toContain('form.submission')

      // WHEN: The operator filters on the parent type `form`
      const parent = await page.request.get('/api/admin/audit-log?resourceType=form')

      // THEN: Only `form` comes back — the compound child is excluded. Equality
      // on the returned type SET is what makes prefix-matching detectable.
      expect(parent.status()).toBe(200)
      const parentItems = decodeOrThrow(auditLogListResponseSchema)(await parent.json()).items
      expect(parentItems.length).toBeGreaterThan(0)
      expect(distinctResourceTypes(parentItems)).toEqual(['form'])

      // AND: The compound type is independently addressable — filtering on
      // `form.submission` returns the submission entries and no parent rows.
      const child = await page.request.get('/api/admin/audit-log?resourceType=form.submission')
      expect(child.status()).toBe(200)
      const childItems = decodeOrThrow(auditLogListResponseSchema)(await child.json()).items
      expect(childItems.length).toBeGreaterThan(0)
      expect(distinctResourceTypes(childItems)).toEqual(['form.submission'])
    }
  )

  test(
    'ADMIN-AUDIT-LOG-FILTER-004: an unknown resourceType returns 200 with an empty item set, never 400',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, adminSetRole }) => {
      // GIVEN: A non-empty audit log owned by a signed-in operator.
      //
      // CONTRACT DECISION — 200-empty, not 400. `resourceType` follows the
      // sibling filters on this same endpoint: `actorId` and `action` are
      // free-form strings validated by nobody, and `transport` — the one
      // CLOSED-enum filter here — is documented in `handleGetAuditLog`'s JSDoc
      // as "a transport with no entries returns 200 with an empty item set — an
      // explicit empty state, not an error". `resourceType` is an OPEN set
      // (every new `ACTION_CATALOG` row may introduce one), so validating it
      // against a closed list would be strictly stricter than the endpoint's
      // only enum-valued filter, and would break every caller the moment a new
      // resource type ships. `auditLogQuerySchema` types it `z.string()`, not
      // an enum — the schema agrees.
      await startServerWithSchema(buildAuditFilterSchema(), { adminBootstrap: ADMIN })
      const opAuth = await signUp(OPERATOR)
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await adminSetRole(opAuth.user.id, 'operator')

      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      expect((await page.request.get('/api/admin/config/version')).status()).toBe(200)

      const unfiltered = await page.request.get('/api/admin/audit-log')
      expect(unfiltered.status()).toBe(200)
      const allItems = decodeOrThrow(auditLogListResponseSchema)(await unfiltered.json()).items
      expect(allItems.length).toBeGreaterThan(0)

      // WHEN: The operator filters on a resource type that is in no catalog row
      const filtered = await page.request.get(
        '/api/admin/audit-log?resourceType=not-a-real-resource-type'
      )

      // THEN: 200 — an unknown value is a filter that matches nothing, not a
      // client error. The body is the canonical envelope with zero items.
      expect(filtered.status()).toBe(200)
      const parsed = decodeOrThrow(auditLogListResponseSchema)(await filtered.json())
      expect(parsed.items).toEqual([])
      // The cursor contract is an explicit `null`, never `undefined`.
      expect(parsed.nextCursor).toBeNull()
    }
  )

  test(
    'ADMIN-AUDIT-LOG-FILTER-005: resourceType combines conjunctively with actorId — neither dimension leaks',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, adminSetRole }) => {
      // GIVEN: TWO operators who each read the SAME two endpoints, producing a
      // 2x2 grid of (actor, resourceType) audit entries. Every existing caller
      // of this endpoint passes `actorId` AND `resourceType` together, so the
      // conjunction is the shape production actually uses — and the grid means
      // dropping EITHER dimension is observable.
      await startServerWithSchema(buildAuditFilterSchema(), { adminBootstrap: ADMIN })
      const opAuth = await signUp(OPERATOR)
      const otherAuth = await signUp({
        email: 'audit-op-2@example.com',
        password: 'OperatorPass123!',
        name: 'Second Audit Op',
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await adminSetRole(opAuth.user.id, 'operator')
      await adminSetRole(otherAuth.user.id, 'operator')

      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      expect((await page.request.get('/api/admin/config/version')).status()).toBe(200)
      expect((await page.request.get('/api/admin/forms')).status()).toBe(200)

      await signIn({ email: 'audit-op-2@example.com', password: 'OperatorPass123!' })
      expect((await page.request.get('/api/admin/config/version')).status()).toBe(200)
      expect((await page.request.get('/api/admin/forms')).status()).toBe(200)

      // WHEN: The second operator asks for the first operator's `form` entries
      const filtered = await page.request.get(
        `/api/admin/audit-log?actorId=${encodeURIComponent(opAuth.user.id)}&resourceType=form`
      )

      // THEN: Every returned row satisfies BOTH predicates — asserted over the
      // API's own item set, with no JS narrowing. The `config` rows the same
      // actor produced prove the resourceType half is applied; the second
      // operator's `form` rows prove the actorId half still is.
      expect(filtered.status()).toBe(200)
      const items = decodeOrThrow(auditLogListResponseSchema)(await filtered.json()).items
      expect(items.length).toBeGreaterThan(0)
      expect(distinctResourceTypes(items)).toEqual(['form'])
      expect([...new Set(items.map((entry) => entry.actor.id))]).toEqual([opAuth.user.id])
    }
  )

  test(
    'ADMIN-AUDIT-LOG-FILTER-006: audit entries survive a server restart — the log is a durable record, not a per-boot buffer',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, adminSetRole }) => {
      // GIVEN: An operator whose admin activity has been recorded.
      //
      // WHY THIS BELONGS IN THE FILTERS FILE. Every other spec here asks
      // "does the API return the RIGHT entries". This one asks the prior
      // question the whole file rests on: are the entries there at all once the
      // process that wrote them has gone away. A filter over an empty log is
      // trivially correct, so nothing above can catch this.
      //
      // THE CONTRACT. A restart — a deploy, a crash-loop, an operator running
      // `systemctl restart` — removes nothing from the trail: an audit log answers "who
      // changed this and when", whoever restarted the server since.
      await startServerWithSchema(buildAuditFilterSchema(), { adminBootstrap: ADMIN })
      const opAuth = await signUp(OPERATOR)
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await adminSetRole(opAuth.user.id, 'operator')

      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      expect((await page.request.get('/api/admin/config/version')).status()).toBe(200)

      // AND: That activity is on the record. Capturing each entry's own opaque
      // `id` — not a count, not a type — is what makes the assertion after the
      // restart unambiguous: a count could be satisfied by unrelated entries the
      // second boot happened to emit, and a type could be satisfied by a fresh
      // `config` read. Only the id identifies THESE entries.
      const before = await page.request.get('/api/admin/audit-log?resourceType=config')
      expect(before.status()).toBe(200)
      const beforeItems = decodeOrThrow(auditLogListResponseSchema)(await before.json()).items
      expect(beforeItems.length).toBeGreaterThan(0)
      const preRestartIds = beforeItems.map((entry) => entry.id)

      // WHEN: The server restarts against the same database. A second
      // `startServerWithSchema` in one test reboots on the memoized per-test
      // database (`testInfo._testDatabaseName`) — the two-boot harness
      // `specs/migrations/upgrade-path-idempotency.spec.ts` established — so
      // this is a genuine process restart over unchanged data, which is exactly
      // what a redeploy is. The session is re-established because the new
      // process listens on a new port.
      await startServerWithSchema(buildAuditFilterSchema(), { adminBootstrap: ADMIN })
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })

      // AND: The operator performs one fresh admin read after the restart. This
      // is the POSITIVE CONTROL: it proves the endpoint, the session and the
      // emit path all still work on the new process, so a missing entry below
      // means it was DESTROYED rather than that nothing was being recorded.
      expect((await page.request.get('/api/admin/config/version')).status()).toBe(200)

      const after = await page.request.get('/api/admin/audit-log?resourceType=config')
      expect(after.status()).toBe(200)
      const afterItems = decodeOrThrow(auditLogListResponseSchema)(await after.json()).items
      const afterIds = new Set(afterItems.map((entry) => entry.id))

      // THEN: The post-restart read recorded something — the control landed.
      expect(afterItems.length).toBeGreaterThan(0)

      // AND: Every entry written before the restart is still there. Asserted as
      // a set difference so the failure message names the entries that vanished
      // rather than just a count that disagrees.
      const vanished = preRestartIds.filter((id) => !afterIds.has(id))
      expect(vanished).toEqual([])
    }
  )

  // ── The trail reads the same on both database engines ──────────────────────
  //
  // Every spec above boots the default PostgreSQL engine of the suite. On SQLite — the
  // engine a self-hosted install gets when `DATABASE_URL` is unset —
  // `system_audit_log.metadata` is a TEXT column holding the serialised JSON document,
  // which the read turns back into the object the wire schema expects. An entry
  // carrying details (a role change does) is what makes the two engines comparable, so
  // the two specs below loop the engines inside one test, the SQLite run first.

  test(
    'ADMIN-AUDIT-LOG-FILTER-007: on SQLite as on PostgreSQL, the trail answers 200 once an entry carries details, and a role change reads its details as an object',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, adminSetRole }) => {
      for (const dialect of ['sqlite', 'postgres'] as const) {
        // GIVEN: A fresh instance on this engine whose admin promotes a new
        // account to operator — the role change is written to the trail with
        // its details (the role the account had, and the role it now holds).
        await startServerWithSchema(buildAuditFilterSchema(), {
          adminBootstrap: ADMIN,
          databaseEngine: dialect,
        })
        const opAuth = await signUp(OPERATOR)
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await adminSetRole(opAuth.user.id, 'operator')

        // WHEN: The admin reads the unfiltered audit trail
        const response = await page.request.get('/api/admin/audit-log')

        // THEN: The endpoint answers 200 on this engine — not a 500
        expect(response.status(), `GET /api/admin/audit-log on ${dialect}`).toBe(200)
        const items = decodeOrThrow(auditLogListResponseSchema)(await response.json()).items

        // AND: The role change is on the trail, its details an object with the
        // previous and the new role — the same reading on both engines
        const roleChanges = items.filter(
          (entry) => entry.action === 'user.role.changed' && entry.resource.id === opAuth.user.id
        )
        expect(
          roleChanges.map((entry) => entry.metadata),
          `role change details on ${dialect}`
        ).toEqual([{ previousRole: 'member', role: 'operator' }])
      }
    }
  )

  test(
    'ADMIN-AUDIT-LOG-FILTER-008: on SQLite as on PostgreSQL, ?action=user.role.changed answers only the role changes, each with its details as an object',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, adminSetRole }) => {
      for (const dialect of ['sqlite', 'postgres'] as const) {
        // GIVEN: An admin who promotes an account to operator, after which the
        // operator reads an admin endpoint — so the trail holds a `config`
        // entry (the decoy) beside the role change it must not return.
        await startServerWithSchema(buildAuditFilterSchema(), {
          adminBootstrap: ADMIN,
          databaseEngine: dialect,
        })
        const opAuth = await signUp(OPERATOR)
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await adminSetRole(opAuth.user.id, 'operator')
        await signIn({ email: OPERATOR.email, password: OPERATOR.password })
        expect((await page.request.get('/api/admin/config/version')).status()).toBe(200)

        // WHEN: The operator narrows the trail to role changes
        const response = await page.request.get('/api/admin/audit-log?action=user.role.changed')

        // THEN: 200 on this engine, and the API's own item set is the one role
        // change — its details an object, not the serialised text it is
        // stored as on SQLite
        expect(response.status(), `?action=user.role.changed on ${dialect}`).toBe(200)
        const items = decodeOrThrow(auditLogListResponseSchema)(await response.json()).items
        expect(
          items.map((entry) => [entry.action, entry.resource.id, entry.metadata]),
          `filtered trail on ${dialect}`
        ).toEqual([
          ['user.role.changed', opAuth.user.id, { previousRole: 'member', role: 'operator' }],
        ])
      }
    }
  )

  // --------------------------------------------------------------------------
  // An app table named like the engine's own trail (DEC-1685).
  //
  // The engine keeps its trail under its own namespace, so an app that declares
  // a table named `audit_log` gets a table of its own and the trail keeps
  // every entry.
  // --------------------------------------------------------------------------

  test(
    'ADMIN-AUDIT-LOG-FILTER-016: on SQLite as on PostgreSQL, an app that declares its own table named audit_log keeps the operator’s trail, and that table holds only the app’s rows',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, adminSetRole }) => {
      for (const dialect of ['sqlite', 'postgres'] as const) {
        // GIVEN: an app whose author keeps a log of her own, in a table she
        // named audit_log, and an admin who promotes an account to operator
        const schema = buildAuditFilterSchema()
        await startServerWithSchema(
          {
            ...schema,
            tables: [
              ...schema.tables,
              {
                id: 2,
                name: 'audit_log',
                fields: [{ id: 1, name: 'entry', type: 'single-line-text' as const }],
              },
            ],
          },
          { adminBootstrap: ADMIN, databaseEngine: dialect }
        )
        const opAuth = await signUp(OPERATOR)
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await adminSetRole(opAuth.user.id, 'operator')

        // WHEN: the admin writes a row of the app's own log
        const logged = await page.request.post('/api/tables/audit_log/records', {
          data: { fields: { entry: 'Stock counted, 42 oak panels' } },
        })
        // THEN (control): the app's table takes it
        expect(logged.status(), `the app's own audit_log on ${dialect}`).toBe(201)

        // WHEN: she reads the operator's trail, narrowed to role changes
        const response = await page.request.get('/api/admin/audit-log?action=user.role.changed')

        // THEN: the role change is on it: the app's table took nothing from the trail
        expect(response.status(), `the trail on ${dialect}`).toBe(200)
        const items = decodeOrThrow(auditLogListResponseSchema)(await response.json()).items
        expect(
          items.map((entry) => [entry.action, entry.resource.id]),
          `the trail on ${dialect}`
        ).toEqual([['user.role.changed', opAuth.user.id]])

        // AND: the app's table holds its one row, and none of the trail's
        const listed = await page.request.get('/api/tables/audit_log/records')
        expect(listed.status()).toBe(200)
        const { records } = (await listed.json()) as {
          records: readonly { fields: { entry?: string } }[]
        }
        expect(
          records.map((record) => record.fields.entry),
          `the app's own audit_log on ${dialect}`
        ).toEqual(['Stock counted, 42 oak panels'])
      }
    }
  )

  // --------------------------------------------------------------------------
  // Paging and one entry on its own.
  //
  // The read honours `cursor` and `limit` and answers `nextCursor`, so the console's
  // pager walks a long trail page by page. Each entry also has an address of its own,
  // which a drawer opened on one row reads.

  test(
    'ADMIN-AUDIT-LOG-FILTER-009: ?limit= caps a page and hands back a cursor, the cursor reads the next entries with none repeated, and the last page answers nextCursor null',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, adminSetRole }) => {
      // GIVEN: an operator whose reads leave several entries on the trail
      await startServerWithSchema(buildAuditFilterSchema(), { adminBootstrap: ADMIN })
      const opAuth = await signUp(OPERATOR)
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await adminSetRole(opAuth.user.id, 'operator')
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      for (const path of [
        '/api/admin/config/version',
        '/api/admin/forms',
        '/api/admin/forms/contact-us/submissions',
        '/api/admin/config/version',
      ]) {
        expect((await page.request.get(path)).status()).toBe(200)
      }

      // AND (control): the whole trail holds more than two entries
      const whole = decodeOrThrow(auditLogListResponseSchema)(
        await (await page.request.get('/api/admin/audit-log')).json()
      )
      expect(whole.items.length).toBeGreaterThan(2)

      // WHEN: the operator reads it two entries at a time, following each cursor
      const seen: string[] = []
      let cursor: string | null = null
      let pages = 0
      do {
        const query: string =
          cursor === null ? '?limit=2' : `?limit=2&cursor=${encodeURIComponent(cursor)}`
        const response = await page.request.get(`/api/admin/audit-log${query}`)
        expect(response.status()).toBe(200)
        const body = decodeOrThrow(auditLogListResponseSchema)(await response.json())
        // THEN: no page holds more than the limit
        expect(body.items.length).toBeLessThanOrEqual(2)
        seen.push(...body.items.map((entry) => entry.id))
        cursor = body.nextCursor
        pages += 1
      } while (cursor !== null && pages < 20)

      // THEN: the first page handed a cursor, the walk ended on a null cursor,
      // and it read every entry of the whole trail once, newest first
      expect(pages).toBeGreaterThan(1)
      expect(cursor).toBeNull()
      expect(new Set(seen).size).toBe(seen.length)
      expect(seen.slice(0, whole.items.length)).toEqual(whole.items.map((entry) => entry.id))
    }
  )

  test(
    'ADMIN-AUDIT-LOG-FILTER-010: GET /api/admin/audit-log/:id answers one entry exactly as the trail lists it, an unknown id answers 404, and a member gets the 404 for an id that exists',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, adminSetRole }) => {
      // GIVEN: the admin promotes an account to operator, which writes a role
      // change with its details to the trail, and a member account exists
      await startServerWithSchema(buildAuditFilterSchema(), { adminBootstrap: ADMIN })
      const opAuth = await signUp(OPERATOR)
      await signUp({ email: 'member@example.com', password: 'MemberPass123!', name: 'Member' })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await adminSetRole(opAuth.user.id, 'operator')
      const listed = decodeOrThrow(auditLogListResponseSchema)(
        await (await page.request.get('/api/admin/audit-log?action=user.role.changed')).json()
      ).items
      expect(listed).toHaveLength(1)
      const entry = listed[0]!

      // WHEN: the admin reads that entry on its own
      const one = await page.request.get(`/api/admin/audit-log/${encodeURIComponent(entry.id)}`)

      // THEN: 200, and the entry is the one the trail lists, details included
      expect(one.status()).toBe(200)
      expect(await one.json()).toEqual(JSON.parse(JSON.stringify(entry)))

      // AND: an id no entry has answers 404
      expect((await page.request.get('/api/admin/audit-log/no-such-entry')).status()).toBe(404)

      // AND: a member asking for the real entry gets the same 404 — never a
      // 403, never the entry
      await signIn({ email: 'member@example.com', password: 'MemberPass123!' })
      const denied = await page.request.get(`/api/admin/audit-log/${encodeURIComponent(entry.id)}`)
      expect(denied.status()).toBe(404)
      expect(await denied.text()).not.toContain(opAuth.user.id)
    }
  )

  test(
    'ADMIN-AUDIT-LOG-FILTER-REGRESSION: operator narrows the audit feed by resource type across the exact, empty, unknown and conjunctive cases',
    { tag: ['@regression', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, adminSetRole, executeQuery }) => {
      // Consolidated workflow: one operator produces a mixed-type audit trail,
      // then walks every narrowing the filter supports. Each step asserts on
      // the API's own response set — never on a JS-narrowed subset.
      //
      // Coverage map — every @spec in this file is exercised below:
      //   ADMIN-AUDIT-LOG-FILTER-001 (exact type, decoys excluded)
      //   ADMIN-AUDIT-LOG-FILTER-002 (valid-but-unused type → empty)
      //   ADMIN-AUDIT-LOG-FILTER-003 (exact, not prefix — dotted compound)
      //   ADMIN-AUDIT-LOG-FILTER-004 (unknown value → 200 empty, never 400)
      //   ADMIN-AUDIT-LOG-FILTER-005 (conjunctive with actorId)
      //   ADMIN-AUDIT-LOG-FILTER-006 (durable across a restart)
      //   ADMIN-AUDIT-LOG-FILTER-007 (a detailed entry reads as an object, both engines)
      //   ADMIN-AUDIT-LOG-FILTER-008 (?action= answers the role change with its details, both engines)
      //   ADMIN-AUDIT-LOG-FILTER-009 (?limit= pages, the cursor walks the whole trail once)
      //   ADMIN-AUDIT-LOG-FILTER-010 (one entry on its own address, 404 for an unknown id or a member)
      //   ADMIN-AUDIT-LOG-FILTER-011 .. -013 (actor + action + period, search, facets) — last, on the restarted PostgreSQL boot
      //   ADMIN-AUDIT-LOG-FILTER-014 (reads=false), -015 (format=csv over every filter, member 404) — after them, same boot
      //   ADMIN-AUDIT-LOG-FILTER-016 (an app table named audit_log leaves the trail whole) — last, a re-boot per engine on a fresh database
      let opUserId = ''
      let pastIds = { camille: '', yanis: '' }
      const details = { previousRole: 'member', role: 'operator' }

      // The role change's details read as an object, unfiltered and by action,
      // on the engine the caller just booted. The operator is signed in.
      const readRoleChangeDetails = async (dialect: 'sqlite' | 'postgres', userId: string) => {
        await test.step(`ADMIN-AUDIT-LOG-FILTER-007: the unfiltered trail answers 200 and the role change reads its details as an object (${dialect})`, async () => {
          const response = await page.request.get('/api/admin/audit-log')
          expect(response.status(), `GET /api/admin/audit-log on ${dialect}`).toBe(200)
          const items = decodeOrThrow(auditLogListResponseSchema)(await response.json()).items
          expect(
            items
              .filter(
                (entry) => entry.action === 'user.role.changed' && entry.resource.id === userId
              )
              .map((entry) => entry.metadata),
            `role change details on ${dialect}`
          ).toEqual([details])
        })

        await test.step(`ADMIN-AUDIT-LOG-FILTER-008: ?action=user.role.changed answers only the role change, its details an object (${dialect})`, async () => {
          const response = await page.request.get('/api/admin/audit-log?action=user.role.changed')
          expect(response.status(), `?action=user.role.changed on ${dialect}`).toBe(200)
          const items = decodeOrThrow(auditLogListResponseSchema)(await response.json()).items
          expect(
            items.map((entry) => [entry.action, entry.resource.id, entry.metadata]),
            `filtered trail on ${dialect}`
          ).toEqual([['user.role.changed', userId, details]])
        })
      }

      // SQLite first: its `metadata` column is TEXT. The PostgreSQL boot below is this
      // test's first on that engine, so it starts from an empty database of its own.
      await test.step('ADMIN-AUDIT-LOG-FILTER-REGRESSION-2: on SQLite, an admin promotes an account to operator, who reads an admin endpoint', async () => {
        await startServerWithSchema(buildAuditFilterSchema(), {
          adminBootstrap: ADMIN,
          databaseEngine: 'sqlite',
        })
        const opAuth = await signUp(OPERATOR)
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await adminSetRole(opAuth.user.id, 'operator')
        opUserId = opAuth.user.id
        await signIn({ email: OPERATOR.email, password: OPERATOR.password })
        expect((await page.request.get('/api/admin/config/version')).status()).toBe(200)
      })

      await readRoleChangeDetails('sqlite', opUserId)

      await test.step('GIVEN: an operator emits config, form and form.submission audit entries', async () => {
        await startServerWithSchema(buildAuditFilterSchema(), {
          adminBootstrap: ADMIN,
          databaseEngine: 'postgres',
        })
        const opAuth = await signUp(OPERATOR)
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await adminSetRole(opAuth.user.id, 'operator')
        opUserId = opAuth.user.id

        await signIn({ email: OPERATOR.email, password: OPERATOR.password })
        expect((await page.request.get('/api/admin/config/version')).status()).toBe(200)
        expect((await page.request.get('/api/admin/forms')).status()).toBe(200)
        expect((await page.request.get('/api/admin/forms/contact-us/submissions')).status()).toBe(
          200
        )

        const unfiltered = await page.request.get('/api/admin/audit-log')
        expect(unfiltered.status()).toBe(200)
        const allTypes = distinctResourceTypes(
          decodeOrThrow(auditLogListResponseSchema)(await unfiltered.json()).items
        )
        // `user` is the operator's own promotion above: every role change is
        // on the audit trail as `user.role.changed`, keyed on the account.
        expect(allTypes).toEqual(['config', 'form', 'form.submission', 'user'])
      })

      await readRoleChangeDetails('postgres', opUserId)

      await test.step('ADMIN-AUDIT-LOG-FILTER-001: ?resourceType=config returns only config entries', async () => {
        const response = await page.request.get('/api/admin/audit-log?resourceType=config')
        expect(response.status()).toBe(200)
        const items = decodeOrThrow(auditLogListResponseSchema)(await response.json()).items
        expect(items.length).toBeGreaterThan(0)
        expect(distinctResourceTypes(items)).toEqual(['config'])
      })

      await test.step('ADMIN-AUDIT-LOG-FILTER-002: a catalog type with no entries returns an empty set', async () => {
        const response = await page.request.get('/api/admin/audit-log?resourceType=bucket')
        expect(response.status()).toBe(200)
        expect(decodeOrThrow(auditLogListResponseSchema)(await response.json()).items).toEqual([])
      })

      await test.step('ADMIN-AUDIT-LOG-FILTER-003: ?resourceType=form excludes the compound form.submission', async () => {
        const parent = await page.request.get('/api/admin/audit-log?resourceType=form')
        expect(parent.status()).toBe(200)
        const parentItems = decodeOrThrow(auditLogListResponseSchema)(await parent.json()).items
        expect(parentItems.length).toBeGreaterThan(0)
        expect(distinctResourceTypes(parentItems)).toEqual(['form'])

        const child = await page.request.get('/api/admin/audit-log?resourceType=form.submission')
        expect(child.status()).toBe(200)
        const childItems = decodeOrThrow(auditLogListResponseSchema)(await child.json()).items
        expect(childItems.length).toBeGreaterThan(0)
        expect(distinctResourceTypes(childItems)).toEqual(['form.submission'])
      })

      await test.step('ADMIN-AUDIT-LOG-FILTER-004: an unknown resourceType returns 200 with an empty set', async () => {
        const response = await page.request.get('/api/admin/audit-log?resourceType=nope-not-a-type')
        expect(response.status()).toBe(200)
        expect(decodeOrThrow(auditLogListResponseSchema)(await response.json()).items).toEqual([])
      })

      await test.step('ADMIN-AUDIT-LOG-FILTER-005: resourceType combines conjunctively with actorId', async () => {
        const response = await page.request.get(
          `/api/admin/audit-log?actorId=${encodeURIComponent(opUserId)}&resourceType=form`
        )
        expect(response.status()).toBe(200)
        const items = decodeOrThrow(auditLogListResponseSchema)(await response.json()).items
        expect(items.length).toBeGreaterThan(0)
        expect(distinctResourceTypes(items)).toEqual(['form'])
        expect([...new Set(items.map((entry) => entry.actor.id))]).toEqual([opUserId])
      })

      await test.step('ADMIN-AUDIT-LOG-FILTER-009: ?limit= caps a page and hands back a cursor, the cursor reads the next entries with none repeated, and the last page answers nextCursor null', async () => {
        const whole = decodeOrThrow(auditLogListResponseSchema)(
          await (await page.request.get('/api/admin/audit-log')).json()
        )
        expect(whole.items.length).toBeGreaterThan(2)
        const seen: string[] = []
        let cursor: string | null = null
        let pages = 0
        do {
          const query: string =
            cursor === null ? '?limit=2' : `?limit=2&cursor=${encodeURIComponent(cursor)}`
          const response = await page.request.get(`/api/admin/audit-log${query}`)
          expect(response.status()).toBe(200)
          const body = decodeOrThrow(auditLogListResponseSchema)(await response.json())
          expect(body.items.length).toBeLessThanOrEqual(2)
          seen.push(...body.items.map((entry) => entry.id))
          cursor = body.nextCursor
          pages += 1
        } while (cursor !== null && pages < 20)
        expect(pages).toBeGreaterThan(1)
        expect(cursor).toBeNull()
        expect(new Set(seen).size).toBe(seen.length)
        expect(seen.slice(0, whole.items.length)).toEqual(whole.items.map((entry) => entry.id))
      })

      await test.step('ADMIN-AUDIT-LOG-FILTER-010: GET /api/admin/audit-log/:id answers one entry exactly as the trail lists it, an unknown id answers 404, and a member gets the 404 for an id that exists', async () => {
        const [entry] = decodeOrThrow(auditLogListResponseSchema)(
          await (await page.request.get('/api/admin/audit-log?action=user.role.changed')).json()
        ).items
        expect(entry).toBeDefined()
        const one = await page.request.get(`/api/admin/audit-log/${encodeURIComponent(entry!.id)}`)
        expect(one.status()).toBe(200)
        expect(await one.json()).toEqual(JSON.parse(JSON.stringify(entry)))
        expect((await page.request.get('/api/admin/audit-log/no-such-entry')).status()).toBe(404)
        await signUp({ email: 'member@example.com', password: 'MemberPass123!', name: 'Member' })
        const denied = await page.request.get(
          `/api/admin/audit-log/${encodeURIComponent(entry!.id)}`
        )
        expect(denied.status()).toBe(404)
        expect(await denied.text()).not.toContain(opUserId)
        await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      })

      await test.step('ADMIN-AUDIT-LOG-FILTER-006: the entries written above survive a server restart — the log is a durable record, not a per-boot buffer', async () => {
        // Every step above asks whether the API returns the RIGHT entries. This
        // one asks the prior question they all rest on: are the entries still
        // there once the process that wrote them is gone. A filter over an
        // emptied log is trivially correct, so nothing above can catch it.
        //
        // Entry IDS are captured rather than a count or a type: a count could be
        // satisfied by unrelated entries the second boot emitted, and a type by
        // a fresh `config` read. Only the id identifies THESE entries.
        const before = await page.request.get('/api/admin/audit-log?resourceType=config')
        expect(before.status()).toBe(200)
        const preRestartIds = decodeOrThrow(auditLogListResponseSchema)(
          await before.json()
        ).items.map((entry) => entry.id)
        expect(preRestartIds.length).toBeGreaterThan(0)

        // A second boot in one test re-spawns over the memoized per-test
        // database, so this is a genuine process restart over unchanged data —
        // exactly what a redeploy is. The session is re-established because the
        // new process listens on a new port.
        // Re-boot: the entries must survive a process restart
        await startServerWithSchema(buildAuditFilterSchema(), {
          adminBootstrap: ADMIN,
          databaseEngine: 'postgres',
        })
        await signIn({ email: OPERATOR.email, password: OPERATOR.password })

        // Positive control: one fresh admin read proves the endpoint, the
        // session and the emit path all still work on the new process, so a
        // missing entry below means it was DESTROYED rather than that nothing
        // was ever being recorded.
        expect((await page.request.get('/api/admin/config/version')).status()).toBe(200)

        const after = await page.request.get('/api/admin/audit-log?resourceType=config')
        expect(after.status()).toBe(200)
        const afterItems = decodeOrThrow(auditLogListResponseSchema)(await after.json()).items
        expect(afterItems.length).toBeGreaterThan(0)
        const afterIds = new Set(afterItems.map((entry) => entry.id))

        // Stated as a set difference so a failure names the entries that
        // vanished rather than reporting a count that disagrees.
        expect(preRestartIds.filter((id) => !afterIds.has(id))).toEqual([])
      })

      await test.step('Setup: two accounts and their past entries over three days', async () => {
        const camille = await signUp(CAMILLE)
        const yanis = await signUp(YANIS)
        await seedPastEntries(executeQuery, { camille: camille.user.id, yanis: yanis.user.id })
        await signIn({ email: OPERATOR.email, password: OPERATOR.password })
        pastIds = { camille: camille.user.id, yanis: yanis.user.id }
      })

      await test.step('ADMIN-AUDIT-LOG-FILTER-011: actor, action and a day narrow the log on the server to what that person did that day', async () => {
        expect(
          await pastIdsOf(
            page.request,
            `actorId=${pastIds.camille}&action=table.record.button.invoked&from=2026-09-02&to=2026-09-02`
          )
        ).toEqual(['past-2'])
      })

      await test.step('ADMIN-AUDIT-LOG-FILTER-012: a search finds an entry by its resource id and never by its metadata', async () => {
        expect(await pastIdsOf(page.request, 'q=invoices-19')).toEqual(['past-4'])
        expect(await pastIdsOf(page.request, 'q=quetzal-7781')).toEqual([])
      })

      await test.step('ADMIN-AUDIT-LOG-FILTER-013: the facets name the two people and the actions the log holds', async () => {
        const facets = decodeOrThrow(auditLogFacetsResponseSchema)(
          await (await page.request.get('/api/admin/audit-log/facets')).json()
        )
        expect(facets.actors.find((actor) => actor.id === pastIds.camille)?.label).toBe(
          CAMILLE.email
        )
        expect(facets.actions.map((facet) => facet.action)).toContain('table.record.button.invoked')
      })

      await test.step('ADMIN-AUDIT-LOG-FILTER-014: reads=false leaves the reads out, reads=true and no parameter keep them, and any other value is a 400', async () => {
        const actions = async (query: string): Promise<readonly string[]> => {
          const response = await page.request.get(`/api/admin/audit-log?limit=200&${query}`)
          expect(response.status()).toBe(200)
          return decodeOrThrow(auditLogListResponseSchema)(await response.json()).items.map(
            (item) => item.action
          )
        }
        const withoutReads = await actions('reads=false')
        expect(withoutReads).toContain('table.record.button.invoked')
        expect(withoutReads.filter(isRead)).toEqual([])
        expect(await actions('reads=false&action=config.version.queried')).toEqual([])
        expect((await actions('reads=true')).filter(isRead).length).toBeGreaterThan(0)
        expect((await actions('')).filter(isRead).length).toBeGreaterThan(0)
        expect((await page.request.get('/api/admin/audit-log?reads=maybe')).status()).toBe(400)
      })

      await test.step('ADMIN-AUDIT-LOG-FILTER-015: format=csv answers every entry the filters select, ignoring cursor and limit, and a member receives 404', async () => {
        const filters = `actorId=${pastIds.camille}&action=table.record.button.invoked&from=2026-09-02&to=2026-09-02`
        const response = await page.request.get(
          `/api/admin/audit-log?format=csv&${filters}&limit=5&cursor=ignored`
        )
        expect(response.status()).toBe(200)
        expect(response.headers()['content-type']).toMatch(/^text\/csv/)
        const [header, ...lines] = (await response.text()).trim().split(/\r?\n/)
        expect(header).toContain('resource')
        expect(lines).toHaveLength(1)
        expect(lines[0]).toContain('invoices-18')
        expect(lines[0]).toContain(CAMILLE.email)

        await signIn({ email: CAMILLE.email, password: CAMILLE.password })
        const denied = await page.request.get(`/api/admin/audit-log?format=csv&${filters}`)
        expect(denied.status()).toBe(404)
        expect(await denied.text()).not.toContain('invoices-18')
      })

      // Re-boot story: another app, one that declares its own table named
      // audit_log, on a database of its own on each engine, SQLite first.
      for (const dialect of ['sqlite', 'postgres'] as const) {
        await test.step(`ADMIN-AUDIT-LOG-FILTER-016: an app that declares its own table named audit_log keeps the operator’s trail, and that table holds only the app’s rows (${dialect})`, async () => {
          const schema = buildAuditFilterSchema()
          await startServerWithSchema(
            {
              ...schema,
              tables: [
                ...schema.tables,
                {
                  id: 2,
                  name: 'audit_log',
                  fields: [{ id: 1, name: 'entry', type: 'single-line-text' as const }],
                },
              ],
            },
            { adminBootstrap: ADMIN, databaseEngine: dialect, freshDatabase: true }
          )
          const opAuth = await signUp(OPERATOR)
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          await adminSetRole(opAuth.user.id, 'operator')

          const logged = await page.request.post('/api/tables/audit_log/records', {
            data: { fields: { entry: 'Stock counted, 42 oak panels' } },
          })
          expect(logged.status(), `the app's own audit_log on ${dialect}`).toBe(201)

          const response = await page.request.get('/api/admin/audit-log?action=user.role.changed')
          expect(response.status(), `the trail on ${dialect}`).toBe(200)
          const items = decodeOrThrow(auditLogListResponseSchema)(await response.json()).items
          expect(
            items.map((entry) => [entry.action, entry.resource.id]),
            `the trail on ${dialect}`
          ).toEqual([['user.role.changed', opAuth.user.id]])

          const listed = await page.request.get('/api/tables/audit_log/records')
          expect(listed.status()).toBe(200)
          const { records } = (await listed.json()) as {
            records: readonly { fields: { entry?: string } }[]
          }
          expect(
            records.map((record) => record.fields.entry),
            `the app's own audit_log on ${dialect}`
          ).toEqual(['Stock counted, 42 oak panels'])
        })
      }
    }
  )
})

// ============================================================================
// "WHAT DID THIS PERSON DO LAST TUESDAY" — the list takes a period (`from` / `to`, the
// runs list's own rules), a free-text `q`, and the actor and action it already took,
// all applied on the server; and a facets read names the actors and actions the log
// holds, for the filter controls to offer.
// ============================================================================

test.describe('US-ADMIN-AUDIT-LOG-FILTERS: narrow the log by who, what and when', () => {
  test(
    'ADMIN-AUDIT-LOG-FILTER-011: an actor, an action and a period narrow the log on the server, a calendar day counting whole and a date-time end excluded, and a period that ends before it starts is refused',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, executeQuery }) => {
      // GIVEN: Camille's and Yanis's past entries over 1–3 September
      await startServerWithSchema(buildAuditFilterSchema(), { adminBootstrap: ADMIN })
      const camille = await signUp(CAMILLE)
      const yanis = await signUp(YANIS)
      await seedPastEntries(executeQuery, { camille: camille.user.id, yanis: yanis.user.id })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // Control: unfiltered, the log holds all six past entries, newest first
      expect(await pastIdsOf(page.request, 'limit=200')).toEqual([
        'past-5',
        'past-6',
        'past-4',
        'past-3',
        'past-2',
        'past-1',
      ])

      // WHEN: the admin asks for Camille's record changes on 2 September
      // THEN: only the one she made that day remains — not her config read
      // that day, not Yanis's change that day, not hers the day before or after
      expect(
        await pastIdsOf(
          page.request,
          `actorId=${camille.user.id}&action=table.record.button.invoked&from=2026-09-02&to=2026-09-02`
        )
      ).toEqual(['past-2'])

      // WHEN: the period runs from her first change to an instant that is
      // exactly her second one
      // THEN: the start is included and the end is not
      expect(
        await pastIdsOf(
          page.request,
          `actorId=${camille.user.id}&from=2026-09-01T09:00:00.000Z&to=2026-09-02T10:00:00.000Z`
        )
      ).toEqual(['past-1'])

      // WHEN: the period ends before it starts
      // THEN: the read refuses it rather than answering an empty page
      const backwards = await page.request.get('/api/admin/audit-log?from=2026-09-03&to=2026-09-01')
      expect(backwards.status()).toBe(400)
    }
  )

  test(
    'ADMIN-AUDIT-LOG-FILTER-012: a search term finds entries by actor email, action or resource id, in any case, composes with the other filters, and never reads an entry metadata',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, executeQuery }) => {
      // GIVEN: Camille's and Yanis's past entries, one of Yanis's carrying a
      // word only in its metadata
      await startServerWithSchema(buildAuditFilterSchema(), { adminBootstrap: ADMIN })
      const camille = await signUp(CAMILLE)
      const yanis = await signUp(YANIS)
      await seedPastEntries(executeQuery, { camille: camille.user.id, yanis: yanis.user.id })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin searches by a resource id, an email, an action, a metadata word
      // THEN: a resource id finds its one entry
      expect(await pastIdsOf(page.request, 'q=invoices-19')).toEqual(['past-4'])

      // THEN: part of an email, in another case, finds that person's
      // entries and nobody else's
      expect(await pastIdsOf(page.request, 'q=CAMILLE.ROUX')).toEqual([
        'past-5',
        'past-3',
        'past-2',
        'past-1',
      ])

      // THEN: an action finds its entries, and with a period it keeps
      // only those of that period
      expect(
        await pastIdsOf(page.request, 'q=config.version&from=2026-09-02&to=2026-09-02')
      ).toEqual(['past-3'])

      // THEN: a word that is only in an entry's metadata finds nothing
      expect(await pastIdsOf(page.request, 'q=quetzal-7781')).toEqual([])
    }
  )

  test(
    'ADMIN-AUDIT-LOG-FILTER-013: GET /api/admin/audit-log/facets names each actor and action the log holds with how many entries carry it, and answers a member 404',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, executeQuery }) => {
      // GIVEN: Camille's and Yanis's past entries
      await startServerWithSchema(buildAuditFilterSchema(), { adminBootstrap: ADMIN })
      const camille = await signUp(CAMILLE)
      const yanis = await signUp(YANIS)
      await seedPastEntries(executeQuery, { camille: camille.user.id, yanis: yanis.user.id })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads the facets
      const response = await page.request.get('/api/admin/audit-log/facets')

      // THEN: each person is offered by their id, labelled by their email, with
      // the number of entries they wrote
      expect(response.status()).toBe(200)
      const facets = decodeOrThrow(auditLogFacetsResponseSchema)(await response.json())
      // (the count is compared with what the list answers for that same
      // filter, so an entry the sign-ups themselves wrote is counted too)
      const listed = async (query: string): Promise<number> =>
        decodeOrThrow(auditLogListResponseSchema)(
          await (await page.request.get(`/api/admin/audit-log?${query}&limit=200`)).json()
        ).items.length
      for (const [person, id] of [
        [CAMILLE, camille.user.id],
        [YANIS, yanis.user.id],
      ] as const) {
        const facet = facets.actors.find((actor) => actor.id === id)
        expect(facet?.label).toBe(person.email)
        expect(facet?.count).toBe(await listed(`actorId=${id}`))
      }
      expect(
        facets.actors.find((actor) => actor.id === camille.user.id)!.count
      ).toBeGreaterThanOrEqual(4)

      // AND: each action the log holds is offered with its count, the most
      // frequent first, and none the log does not hold
      const pressed = facets.actions.find((facet) => facet.action === 'table.record.button.invoked')
      expect(pressed?.count).toBe(5)
      expect(pressed?.count).toBe(await listed('action=table.record.button.invoked'))
      expect(facets.actions.map((facet) => facet.action)).not.toContain('account.deletion.purged')
      const counts = facets.actions.map((facet) => facet.count)
      expect(counts).toEqual([...counts].sort((a, b) => b - a))

      // WHEN: a member asks for the same read
      await signIn({ email: CAMILLE.email, password: CAMILLE.password })
      const denied = await page.request.get('/api/admin/audit-log/facets')

      // THEN: it answers as an unknown route would
      expect(denied.status()).toBe(404)
      expect(await denied.text()).not.toContain(YANIS.email)
    }
  )

  test(
    'ADMIN-AUDIT-LOG-FILTER-014: reads=false leaves the reads out of the list and composes with the other filters, reads=true and no parameter both keep them, and any other value is a 400',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, executeQuery }) => {
      // GIVEN: a log holding record button presses and the reads an operator's calls wrote
      await startServerWithSchema(buildAuditFilterSchema(), { adminBootstrap: ADMIN })
      const camille = await signUp(CAMILLE)
      const yanis = await signUp(YANIS)
      await seedPastEntries(executeQuery, { camille: camille.user.id, yanis: yanis.user.id })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      expect((await page.request.get('/api/admin/config/version')).status()).toBe(200)

      const actions = async (query: string): Promise<readonly string[]> => {
        const response = await page.request.get(`/api/admin/audit-log?limit=200&${query}`)
        expect(response.status()).toBe(200)
        return decodeOrThrow(auditLogListResponseSchema)(await response.json()).items.map(
          (item) => item.action
        )
      }

      // WHEN: the operator leaves the reads out
      const withoutReads = await actions('reads=false')

      // THEN: the writes stay and no read is left
      expect(withoutReads).toContain('table.record.button.invoked')
      expect(withoutReads.filter(isRead)).toEqual([])

      // AND: it narrows on the server alongside the other filters
      expect(await actions('reads=false&action=config.version.queried')).toEqual([])
      expect(new Set(await actions('reads=false&action=table.record.button.invoked'))).toEqual(
        new Set(['table.record.button.invoked'])
      )

      // AND (control): the reads are there when asked for, and when nothing is said,
      // so an existing API or MCP caller reads the trail it always read
      expect((await actions('reads=true')).filter(isRead).length).toBeGreaterThan(0)
      expect((await actions('')).filter(isRead).length).toBeGreaterThan(0)

      // WHEN: the parameter holds anything else
      const invalid = await page.request.get('/api/admin/audit-log?reads=maybe')

      // THEN: it is refused, never a filter silently ignored
      expect(invalid.status()).toBe(400)
    }
  )

  // `-015`: the read itself answers a CSV over the same filters, whole, so a narrowed
  // trail longer than one page exports complete.
  test(
    'ADMIN-AUDIT-LOG-FILTER-015: format=csv answers every entry the filters select, newest first and not cut to a page, applying no cursor or limit, and a member receives 404',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, executeQuery }) => {
      // GIVEN: Camille's and Yanis's past entries, plus 205 more record changes
      // Camille made on 2 September, so her changes that day outrun one page
      await startServerWithSchema(buildAuditFilterSchema(), { adminBootstrap: ADMIN })
      const camille = await signUp(CAMILLE)
      const yanis = await signUp(YANIS)
      await seedPastEntries(executeQuery, { camille: camille.user.id, yanis: yanis.user.id })
      const bulk = Array.from({ length: 205 }, (_, index) => {
        const at = new Date(Date.UTC(2026, 8, 2, 14, 0, index)).toISOString()
        return `('bulk-${index + 1}', '${at}', 'table.record.button.invoked', $1, 'user', 'admin', $2, 'table.record', 'invoices-bulk-${index + 1}', 'info', 'success', 'api')`
      })
      await executeQuery(
        `INSERT INTO system.audit_log (id, created_at, action, actor_id, actor_type, actor_role, actor_email, resource_type, resource_id, severity, result, transport)
         VALUES ${bulk.join(', ')}`,
        [camille.user.id, CAMILLE.email]
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const filters = `actorId=${camille.user.id}&action=table.record.button.invoked&from=2026-09-02&to=2026-09-02`

      // WHEN: the admin asks for that selection as a CSV, with a page size and
      // a cursor the export must not apply
      const response = await page.request.get(
        `/api/admin/audit-log?format=csv&${filters}&limit=5&cursor=ignored`
      )

      // THEN: a CSV with a header line and one line per selected entry
      expect(response.status()).toBe(200)
      expect(response.headers()['content-type']).toMatch(/^text\/csv/)
      const [header, ...lines] = (await response.text()).trim().split(/\r?\n/)
      expect(header).toContain('action')
      expect(header).toContain('resource')
      expect(lines).toHaveLength(206)

      // AND: exactly her record changes that day, the latest first: the 205 of
      // the afternoon and invoices-18, and nothing from the other days, from
      // Yanis, or her config read
      expect(lines[0]).toContain('invoices-bulk-205')
      expect(lines.at(-1)).toContain('invoices-18')
      for (const absent of [
        'invoices-17',
        'invoices-19',
        'invoices-20',
        'invoices-21',
        'config.version.queried',
      ]) {
        expect(
          lines.some((line) => line.includes(absent)),
          absent
        ).toBe(false)
      }
      expect(lines.every((line) => line.includes(CAMILLE.email))).toBe(true)

      // AND (control): the JSON list of the same filters answers one page of
      // them, so the CSV's length is the export's own, not a larger page
      const list = decodeOrThrow(auditLogListResponseSchema)(
        await (await page.request.get(`/api/admin/audit-log?${filters}&limit=200`)).json()
      )
      expect(list.items).toHaveLength(200)
      expect(list.nextCursor).not.toBeNull()

      // WHEN: a member asks for the same export
      await signIn({ email: CAMILLE.email, password: CAMILLE.password })
      const denied = await page.request.get(`/api/admin/audit-log?format=csv&${filters}`)

      // THEN: 404, and none of the trail
      expect(denied.status()).toBe(404)
      expect(await denied.text()).not.toContain('invoices-bulk')
    }
  )
})
