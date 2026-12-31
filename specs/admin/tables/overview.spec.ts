/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for `GET /api/admin/tables/overview`.
 *
 * Source story: docs/user-stories/as-business-admin/tables/tables-overview.md
 * Schemas:
 *   - Response — src/domain/models/api/admin/tables/overview.ts
 *   - Shared (period, interval) — src/domain/models/api/admin/envelope/period-preset.ts
 *   - Audit emit — src/domain/models/api/admin/audit-log/action-catalog.ts (`table.overview.queried`)
 *
 * The `{ totals, by_*, series }` overview shape of the automations and users overviews. RBAC and
 * anti-enumeration semantics are those of CONFIG-VERSION (US-ADMIN-CONFIG-VERSION).
 *
 * Two tiers — admin / operator.
 * All unauthorized paths return 404, never 401/403.
 * Action catalog (`src/domain/models/api/admin/audit-log/action-catalog.ts`):
 * `resource.type` names the entity the action TARGETS, so
 * `table.overview.queried` carries the singular `table`. This is NOT an
 * "every `table.*` is singular" rule — the sibling action targeting one record
 * (`table.record.button.invoked`) correctly carries `table.record`. The catalog is the authority.
 */

import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { tablesOverviewResponseSchema } from '@/domain/models/api/admin/tables/overview'
import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

test.describe('US-ADMIN-TABLES-OVERVIEW: per-table row counts, soft-delete counts, and last-write timestamps', () => {
  test(
    'ADMIN-TABLES-OVERVIEW-001: admin role receives 200 with the canonical response shape',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: A Sovrium app with auth enabled, two configured tables, and an
      // admin bootstrapped via the Better Auth admin plugin's first-user-admin
      // path. Two tables are enough to make the per-table breakdown non-trivial
      // (sort order assertable, totals invariant testable) without inflating
      // the test setup beyond what the contract requires.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              name: 'contacts',
              fields: [
                { name: 'name', type: 'single-line-text', required: true },
                { name: 'email', type: 'email' },
              ],
            },
            {
              name: 'deals',
              fields: [
                { name: 'title', type: 'single-line-text', required: true },
                { name: 'amount', type: 'number' },
              ],
            },
          ],
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Tables Admin',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin reads `/api/admin/tables/overview` (default period=24h)
      const response = await page.request.get('/api/admin/tables/overview')

      // THEN: 200 with a body that parses cleanly against the canonical schema
      expect(response.status()).toBe(200)
      const body = await response.json()
      const parsed = decodeOrThrow(tablesOverviewResponseSchema)(body)

      // AND: Top-level structure is present (parser already enforces types;
      // we additionally assert the three sections exist so a future schema
      // relaxation cannot silently drop one and pass the parse).
      expect(parsed.totals).toBeDefined()
      expect(parsed.by_table).toBeDefined()
      expect(parsed.series).toBeDefined()

      // AND: The two configured tables show up in `by_table` (alphabetical
      // sort: `contacts` before `deals`).
      expect(parsed.totals.tables).toBe(2)
      expect(parsed.by_table).toHaveLength(2)
      expect(parsed.by_table[0]!.name).toBe('contacts')
      expect(parsed.by_table[1]!.name).toBe('deals')
    }
  )

  test(
    'ADMIN-TABLES-OVERVIEW-002: operator role receives 200 with the same canonical shape',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, adminSetRole }) => {
      // GIVEN: An admin promotes a freshly-created user to `operator`. The
      // operator must see the same shape as the admin (per ADR-012 — read
      // is allowed for the full admin tier).
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              name: 'contacts',
              fields: [{ name: 'name', type: 'single-line-text', required: true }],
            },
          ],
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Tables Admin',
          },
        }
      )
      const opAuth = await signUp({
        email: 'operator@example.com',
        password: 'OperatorPass123!',
        name: 'Tables Operator',
      })
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
      await adminSetRole(opAuth.user.id, 'operator')

      // WHEN: Operator signs in and reads the overview endpoint
      await signIn({ email: 'operator@example.com', password: 'OperatorPass123!' })
      const response = await page.request.get('/api/admin/tables/overview')

      // THEN: 200 with a parseable canonical shape — operators have the same
      // read access as admins on this endpoint.
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(tablesOverviewResponseSchema)(await response.json())
      expect(parsed.totals.tables).toBe(1)
      expect(parsed.by_table[0]!.name).toBe('contacts')
    }
  )

  test(
    'ADMIN-TABLES-OVERVIEW-004: unauthenticated and member callers receive 404 (anti-enumeration)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signOut, createAuthenticatedMember }) => {
      // GIVEN: A running Sovrium app with auth enabled and one table. The
      // `member` role is the default app role — explicitly NOT in the admin
      // tier set {admin, operator} — so its requests must be
      // indistinguishable from unauthenticated requests in their response
      // (per keystone §6.4 anti-enumeration).
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'contacts',
            fields: [{ name: 'name', type: 'single-line-text', required: true }],
          },
        ],
      })

      // WHEN: An unauthenticated caller hits the endpoint (defensive sign-out:
      // a restart keeps the database and the browser its cookies, so an
      // earlier session could still be valid)
      await signOut()
      const unauthResponse = await page.request.get('/api/admin/tables/overview')

      // THEN: 404 (not 401/403) — anti-enumeration forbids leaking the
      // existence of the admin route surface to non-admins.
      expect(unauthResponse.status()).toBe(404)

      // WHEN: A signed-in member tries the same endpoint
      await createAuthenticatedMember({
        email: 'member@example.com',
        password: 'MemberPass123!',
        name: 'App Member',
      })
      const memberResponse = await page.request.get('/api/admin/tables/overview')

      // THEN: 404 — non-admin tier receives 404, never 403, per anti-enum.
      expect(memberResponse.status()).toBe(404)
    }
  )

  test(
    'ADMIN-TABLES-OVERVIEW-005: default request returns 24 hourly buckets (interval=1h)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: A Sovrium app with admin bootstrapped and one table. The default
      // period is `24h`, derived from `tablesOverviewQuerySchema.default('24h')`.
      // The implementer MUST honor this default whether the operator omits the
      // query string entirely or passes `?period=24h` explicitly.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              name: 'contacts',
              fields: [{ name: 'name', type: 'single-line-text', required: true }],
            },
          ],
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Tables Admin',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin reads the overview endpoint with no query string (default)
      const defaultResponse = await page.request.get('/api/admin/tables/overview')
      expect(defaultResponse.status()).toBe(200)
      const defaultParsed = decodeOrThrow(tablesOverviewResponseSchema)(
        await defaultResponse.json()
      )

      // THEN: `series.interval === '1h'` and exactly 24 buckets — the contract
      // says `24h` resolves to 24 hourly points.
      expect(defaultParsed.series.interval).toBe('1h')
      expect(defaultParsed.series.points).toHaveLength(24)

      // AND: An explicit `?period=24h` produces the same shape — the default
      // is not a hidden alias, it is literally the `24h` preset.
      const explicitResponse = await page.request.get('/api/admin/tables/overview?period=24h')
      expect(explicitResponse.status()).toBe(200)
      const explicitParsed = decodeOrThrow(tablesOverviewResponseSchema)(
        await explicitResponse.json()
      )
      expect(explicitParsed.series.interval).toBe('1h')
      expect(explicitParsed.series.points).toHaveLength(24)
    }
  )

  test(
    'ADMIN-TABLES-OVERVIEW-006: ?period=7d and ?period=30d return daily buckets (interval=1d)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: A Sovrium app with admin bootstrapped and one table. The two
      // longer presets (`7d`, `30d`) resolve to daily buckets — the contract
      // does NOT subdivide those into hourly buckets to keep response sizes
      // reasonable for dashboard rendering.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              name: 'contacts',
              fields: [{ name: 'name', type: 'single-line-text', required: true }],
            },
          ],
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Tables Admin',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin reads the overview with `?period=7d`
      const sevenDayResponse = await page.request.get('/api/admin/tables/overview?period=7d')
      expect(sevenDayResponse.status()).toBe(200)
      const sevenDayParsed = decodeOrThrow(tablesOverviewResponseSchema)(
        await sevenDayResponse.json()
      )

      // THEN: `series.interval === '1d'` and exactly 7 buckets
      expect(sevenDayParsed.series.interval).toBe('1d')
      expect(sevenDayParsed.series.points).toHaveLength(7)

      // WHEN: Admin reads the overview with `?period=30d`
      const thirtyDayResponse = await page.request.get('/api/admin/tables/overview?period=30d')
      expect(thirtyDayResponse.status()).toBe(200)
      const thirtyDayParsed = decodeOrThrow(tablesOverviewResponseSchema)(
        await thirtyDayResponse.json()
      )

      // THEN: `series.interval === '1d'` and exactly 30 buckets
      expect(thirtyDayParsed.series.interval).toBe('1d')
      expect(thirtyDayParsed.series.points).toHaveLength(30)
    }
  )

  test(
    'ADMIN-TABLES-OVERVIEW-007: aggregation invariants hold across totals, by_table, and series',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: A Sovrium app with admin bootstrapped and three tables. Three
      // tables makes the sum-across-many-tables invariants meaningful (not a
      // tautology with one table) without inflating the setup. We do NOT
      // pre-populate records here because the invariants are pure aggregation
      // identities — they must hold whether the tables are empty or full.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              name: 'contacts',
              fields: [{ name: 'name', type: 'single-line-text', required: true }],
            },
            {
              name: 'deals',
              fields: [{ name: 'title', type: 'single-line-text', required: true }],
            },
            {
              name: 'invoices',
              fields: [{ name: 'number', type: 'single-line-text', required: true }],
            },
          ],
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Tables Admin',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin reads the overview
      const response = await page.request.get('/api/admin/tables/overview')
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(tablesOverviewResponseSchema)(await response.json())

      // THEN: All four aggregation invariants documented in the response
      // schema's JSDoc (and ADMIN-TABLES-OVERVIEW-007 in the user story) hold:

      // 1. totals.tables === by_table.length
      expect(parsed.totals.tables).toBe(parsed.by_table.length)

      // 2. totals.total_rows === sum(by_table[].rowCount)
      const sumRowCount = parsed.by_table.reduce((acc, t) => acc + t.rowCount, 0)
      expect(parsed.totals.total_rows).toBe(sumRowCount)

      // 3. totals.soft_deleted_rows === sum(by_table[].softDeletedCount)
      const sumSoftDeleted = parsed.by_table.reduce((acc, t) => acc + t.softDeletedCount, 0)
      expect(parsed.totals.soft_deleted_rows).toBe(sumSoftDeleted)

      // 4. totals.writes_in_period === sum(by_table[].writesInPeriod)
      //                            === sum(series.points[].writes)
      const sumWritesByTable = parsed.by_table.reduce((acc, t) => acc + t.writesInPeriod, 0)
      const sumWritesSeries = parsed.series.points.reduce((acc, p) => acc + p.writes, 0)
      expect(parsed.totals.writes_in_period).toBe(sumWritesByTable)
      expect(parsed.totals.writes_in_period).toBe(sumWritesSeries)
    }
  )

  test(
    'ADMIN-TABLES-OVERVIEW-008: by_table[].lastWriteAt is null for never-written tables, ISO 8601 UTC otherwise',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: A Sovrium app with admin bootstrapped and two tables. The newly
      // configured tables have not been written to yet — `lastWriteAt` for
      // both must be `null` per the contract (vs returning the table's
      // `created_at`, which would conflate "exists" with "has been touched").
      // After we insert one record into one of the tables, that table's
      // `lastWriteAt` becomes a parseable ISO 8601 UTC string and the other
      // table's stays `null` — the spec asserts both branches with one fixture.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              name: 'contacts',
              fields: [{ name: 'name', type: 'single-line-text', required: true }],
            },
            {
              name: 'archive_2024',
              fields: [{ name: 'note', type: 'single-line-text', required: true }],
            },
          ],
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Tables Admin',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // GIVEN (cont.): Both tables are empty initially. Verify both report
      // `lastWriteAt === null` in the cold state.
      const cold = await page.request.get('/api/admin/tables/overview')
      expect(cold.status()).toBe(200)
      const coldParsed = decodeOrThrow(tablesOverviewResponseSchema)(await cold.json())
      const coldArchive = coldParsed.by_table.find((t) => t.name === 'archive_2024')!
      const coldContacts = coldParsed.by_table.find((t) => t.name === 'contacts')!
      expect(coldArchive.lastWriteAt).toBeNull()
      expect(coldContacts.lastWriteAt).toBeNull()

      // AND: an empty-but-existing table reports zeroed counts rather than
      // omitting the row. This is the reachable proxy for the repository's
      // "aggregate failed → contribute zeros" degradation guard: whatever the
      // aggregation SQL looks like, a table with no rows must still produce a
      // complete `by_table` entry.
      expect(coldArchive.rowCount).toBe(0)
      expect(coldArchive.softDeletedCount).toBe(0)
      expect(coldArchive.writesInPeriod).toBe(0)

      // WHEN: A record is written into `contacts` (but not into `archive_2024`)
      const beforeInsert = Date.now()
      const insertResponse = await page.request.post('/api/tables/contacts/records', {
        data: { name: 'Alice Anderson' },
      })
      expect([200, 201]).toContain(insertResponse.status())

      // WHEN: Admin re-reads the overview
      const hot = await page.request.get('/api/admin/tables/overview')
      expect(hot.status()).toBe(200)
      const hotParsed = decodeOrThrow(tablesOverviewResponseSchema)(await hot.json())

      const hotContacts = hotParsed.by_table.find((t) => t.name === 'contacts')!
      const hotArchive = hotParsed.by_table.find((t) => t.name === 'archive_2024')!

      // THEN: `contacts.lastWriteAt` is a parseable ISO 8601 UTC string ending
      // in `Z` (the canonical Sovrium API datetime contract).
      expect(hotContacts.lastWriteAt).not.toBeNull()
      expect(typeof hotContacts.lastWriteAt).toBe('string')
      expect(hotContacts.lastWriteAt!.endsWith('Z')).toBe(true)
      expect(Number.isNaN(new Date(hotContacts.lastWriteAt!).getTime())).toBe(false)

      // AND: it is the timestamp of the write we just made — not merely SOME
      // parseable timestamp. Bracketing it between "just before the insert"
      // and "now" is what distinguishes a correct `MAX(updated_at)` from an
      // aggregate over the wrong column (`created_at` would also parse and
      // also end in `Z`, and a `MIN` would too on a single-row table).
      const lastWriteMs = new Date(hotContacts.lastWriteAt!).getTime()
      expect(lastWriteMs).toBeGreaterThanOrEqual(beforeInsert - 1000)
      expect(lastWriteMs).toBeLessThanOrEqual(Date.now() + 1000)

      // AND: `archive_2024.lastWriteAt` is still `null` — the cold-table
      // contract holds even after a sibling table has been written to.
      expect(hotArchive.lastWriteAt).toBeNull()
    }
  )

  test(
    'ADMIN-TABLES-OVERVIEW-009: each successful call emits a table.overview.queried audit-log entry with resource.type === "table"',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, adminSetRole }) => {
      // GIVEN: A Sovrium app with an admin bootstrapped and an operator
      // promoted via the auth admin plugin. Using a dedicated operator (not
      // the bootstrapped admin) keeps the actorId filter unambiguous when we
      // assert the emit below.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              name: 'contacts',
              fields: [{ name: 'name', type: 'single-line-text', required: true }],
            },
          ],
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Tables Admin',
          },
        }
      )
      const opAuth = await signUp({
        email: 'tables-op@example.com',
        password: 'OperatorPass123!',
        name: 'Tables Operator',
      })
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
      await adminSetRole(opAuth.user.id, 'operator')

      // WHEN: Operator reads the overview endpoint
      await signIn({ email: 'tables-op@example.com', password: 'OperatorPass123!' })
      const overviewResponse = await page.request.get('/api/admin/tables/overview')
      expect(overviewResponse.status()).toBe(200)

      // AND: Operator queries the audit log filtered by their actorId AND
      // action so the assertion ignores any unrelated emits the test setup
      // produced (signups, role changes, sign-ins).
      const auditResponse = await page.request.get(
        `/api/admin/audit-log?actorId=${encodeURIComponent(opAuth.user.id)}&action=table.overview.queried`
      )

      // THEN: 200 with at least one matching entry.
      expect(auditResponse.status()).toBe(200)
      const auditBody = (await auditResponse.json()) as {
        items: Array<{
          action: string
          actor: { id: string | null; type: string; role: string }
          resource: { type: string; id: string }
          severity: string
          result: string
        }>
      }
      expect(Array.isArray(auditBody.items)).toBe(true)
      const matching = auditBody.items.filter((e) => e.action === 'table.overview.queried')
      expect(matching.length).toBeGreaterThanOrEqual(1)

      // AND: The emitted entry has the canonical shape. Critically,
      // `resource.type === 'table'` (singular) — matching the action catalog,
      // where the resource type names the entity the action TARGETS, and this
      // action targets the table itself. A naive helper that derives
      // `resource.type` from the action prefix would produce
      // `'table.overview'`; the implementer MUST override that to the
      // canonical `'table'` value.
      const emit = matching[0]!
      expect(emit.action).toBe('table.overview.queried')
      expect(emit.actor.id).toBe(opAuth.user.id)
      expect(emit.actor.type).toBe('user')
      expect(emit.actor.role).toBe('operator')
      expect(emit.resource.type).toBe('table')
      expect(emit.resource.id).toBe('overview')
      expect(emit.severity).toBe('info')
      expect(emit.result).toBe('success')
    }
  )

  test(
    'ADMIN-TABLES-OVERVIEW-010: populated multi-table app at period=30d reports per-table live/soft-deleted splits and places every write in the correct bucket',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: Three tables carrying DELIBERATELY ASYMMETRIC data, read at the
      // WIDEST bucket grid (`30d` → 30 daily points).
      //
      // Every other @spec in this file reads an app whose tables are empty, so
      // each aggregation invariant holds as `0 === 0`. That is a tautology: it
      // passes for a correct implementation and for one that returns zeros, or
      // swaps the live and soft-deleted counts, or files every write into the
      // wrong bucket. This spec is the non-vacuous oracle — the counts are
      // distinct from each other and from zero, so a mis-wired aggregate has
      // nowhere to hide.
      //
      // The 30d grid matters because the series is the widest here: an
      // implementation that folds the per-bucket counts into a single query
      // must emit one correct predicate per bucket, and 30 is where an
      // off-by-one or a shared-window bug shows up most readily.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              name: 'contacts',
              fields: [{ name: 'name', type: 'single-line-text', required: true }],
            },
            {
              name: 'deals',
              fields: [{ name: 'title', type: 'single-line-text', required: true }],
            },
            {
              name: 'archive_2024',
              fields: [{ name: 'note', type: 'single-line-text', required: true }],
            },
          ],
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Tables Admin',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // GIVEN (cont.): `contacts` gets three rows, one of which is then
      // soft-deleted (plain DELETE — `?permanent=true` would hard-delete and
      // defeat the point). `deals` gets one row. `archive_2024` stays empty.
      // Target state: contacts 2 live / 1 soft-deleted, deals 1 live / 0
      // soft-deleted, archive_2024 0 / 0.
      const contactIds: number[] = []
      for (const name of ['Alice Anderson', 'Bilal Haddad', 'Chen Wei']) {
        const created = await page.request.post('/api/tables/contacts/records', {
          data: { name },
        })
        expect([200, 201]).toContain(created.status())
        const body = (await created.json()) as { id: number }
        contactIds.push(body.id)
      }
      const softDeleted = await page.request.delete(`/api/tables/contacts/records/${contactIds[2]}`)
      expect([200, 204]).toContain(softDeleted.status())

      const dealCreated = await page.request.post('/api/tables/deals/records', {
        data: { title: 'Enterprise renewal' },
      })
      expect([200, 201]).toContain(dealCreated.status())

      // WHEN: Admin reads the overview at the widest period
      const response = await page.request.get('/api/admin/tables/overview?period=30d')
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(tablesOverviewResponseSchema)(await response.json())

      // THEN: The grid is 30 daily buckets and all three tables are present,
      // alphabetically ordered.
      expect(parsed.series.interval).toBe('1d')
      expect(parsed.series.points).toHaveLength(30)
      expect(parsed.by_table.map((t) => t.name)).toEqual(['archive_2024', 'contacts', 'deals'])

      const contacts = parsed.by_table.find((t) => t.name === 'contacts')!
      const deals = parsed.by_table.find((t) => t.name === 'deals')!
      const archive = parsed.by_table.find((t) => t.name === 'archive_2024')!

      // AND: Each table's live vs soft-deleted split is exact. `rowCount`
      // counts only rows where `deleted_at IS NULL`; `softDeletedCount` counts
      // only the complement. Because 2 !== 1 for `contacts`, an implementation
      // that inverts the two predicates — or reports the table's total row
      // count for both — fails here instead of passing on symmetric zeros.
      expect(contacts.rowCount).toBe(2)
      expect(contacts.softDeletedCount).toBe(1)
      expect(deals.rowCount).toBe(1)
      expect(deals.softDeletedCount).toBe(0)

      // AND: The empty table still reports a complete zeroed row alongside its
      // populated siblings — the degradation path survives.
      expect(archive.rowCount).toBe(0)
      expect(archive.softDeletedCount).toBe(0)
      expect(archive.lastWriteAt).toBeNull()

      // AND: Totals reconcile against those non-zero, non-equal per-table
      // numbers (2 + 1 + 0 live; 1 + 0 + 0 soft-deleted).
      expect(parsed.totals.tables).toBe(3)
      expect(parsed.totals.total_rows).toBe(3)
      expect(parsed.totals.soft_deleted_rows).toBe(1)

      // AND: The write-volume invariant holds NON-VACUOUSLY — writes actually
      // happened, so `writes_in_period` reconciling with both roll-ups is a
      // real agreement between two independently-computed aggregates rather
      // than three zeros agreeing with each other.
      const sumWritesByTable = parsed.by_table.reduce((acc, t) => acc + t.writesInPeriod, 0)
      const sumWritesSeries = parsed.series.points.reduce((acc, p) => acc + p.writes, 0)
      expect(parsed.totals.writes_in_period).toBeGreaterThan(0)
      expect(parsed.totals.writes_in_period).toBe(sumWritesByTable)
      expect(parsed.totals.writes_in_period).toBe(sumWritesSeries)

      // AND: Every write lands in the FINAL bucket, and every earlier bucket is
      // empty. The bucket grid is now-relative — bucket 29 spans
      // `[now - 1d, now)` — so rows written moments ago belong there and
      // nowhere else, with no wall-clock boundary to make this flaky.
      //
      // This is the assertion that catches a per-bucket aggregation whose
      // window bounds are mis-assigned: writes smeared across buckets, or
      // duplicated into every bucket, still satisfy the sum invariant above
      // but fail here.
      const finalBucket = parsed.series.points.at(-1)!
      expect(finalBucket.writes).toBe(parsed.totals.writes_in_period)
      expect(parsed.series.points.slice(0, -1).every((p) => p.writes === 0)).toBe(true)

      // AND: The two populated tables carry a fresh `lastWriteAt`; only the
      // untouched table stays null.
      expect(contacts.lastWriteAt).not.toBeNull()
      expect(deals.lastWriteAt).not.toBeNull()
      expect(new Date(contacts.lastWriteAt!).getTime()).toBeLessThanOrEqual(Date.now() + 1000)
    }
  )

  // ADMIN-TABLES-OVERVIEW-011 — the key is DEC-796.
  test(
    'ADMIN-TABLES-OVERVIEW-011: a table declaring a description carries it on its by_table row, and a table declaring none carries no description key',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: two tables, contacts saying what it holds and deals saying nothing
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              name: 'contacts',
              description: 'Everyone we have spoken to, client or not.',
              fields: [{ name: 'name', type: 'single-line-text', required: true }],
            },
            {
              name: 'deals',
              fields: [{ name: 'title', type: 'single-line-text', required: true }],
            },
          ],
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Console Admin',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: the admin reads the tables overview
      const response = await page.request.get('/api/admin/tables/overview')
      expect(response.status()).toBe(200)
      const rows = ((await response.json()) as { by_table: ReadonlyArray<Record<string, unknown>> })
        .by_table
      const byName = new Map(rows.map((row) => [row['name'], row]))

      // THEN: the contacts row carries its sentence, word for word
      expect(byName.get('contacts')?.['description']).toBe(
        'Everyone we have spoken to, client or not.'
      )
      // AND: the deals row, which declares none, has no description key
      expect(byName.get('deals')).toBeDefined()
      expect(Object.keys(byName.get('deals') ?? {})).not.toContain('description')
    }
  )

  test(
    'ADMIN-TABLES-OVERVIEW-REGRESSION: operator can read tables/overview and drill to their own audit entry',
    { tag: ['@regression', '@domain:admin'] },
    async ({
      page,
      startServerWithSchema,
      signIn,
      signUp,
      adminSetRole,
      signOut,
      createAuthenticatedMember,
    }) => {
      // Consolidated workflow: bootstrap admin + operator, populate two
      // tables, fetch the overview at three different periods, parse the
      // canonical shape, prove the aggregation invariants hold, then
      // cross-check the audit-log emit was produced. This is the operator's
      // smallest plausible end-to-end interaction with the tables overview
      // surface.
      //
      // Coverage map — this regression exercises every @spec test in this file:
      //   ADMIN-TABLES-OVERVIEW-001 (admin 200 canonical shape) — covered by the default-period read step (admin tier shape uniform across all 3 tiers)
      //   ADMIN-TABLES-OVERVIEW-002 (operator 200 same shape) — operator is the actor running the entire workflow
      //   ADMIN-TABLES-OVERVIEW-004 (unauth + member 404 anti-enum) — anti-enum gate asserted by the dedicated @spec
      //   ADMIN-TABLES-OVERVIEW-005 (?period=24h default → 1h, 24 points) — covered by the default-period step
      //   ADMIN-TABLES-OVERVIEW-006 (?period=7d → 1d, 7 points; 30d → 1d, 30 points) — covered by the 7d + 30d switch steps
      //   ADMIN-TABLES-OVERVIEW-007 (aggregation invariant: totals == sum(by_table)) — covered by the invariant assertion step
      //   ADMIN-TABLES-OVERVIEW-008 (lastWriteAt null for cold tables, ISO 8601 for hot tables) — covered by the per-table assertion step
      //   ADMIN-TABLES-OVERVIEW-009 (audit emit `table.overview.queried`) — covered by the audit-log lookup step
      //   ADMIN-TABLES-OVERVIEW-010 (populated multi-table 30d: live/soft-deleted splits + bucket placement) — covered by the seeded-data step
      let opUserId = ''
      let defaultPayload: typeof tablesOverviewResponseSchema.Type

      await test.step('GIVEN: admin bootstraps + operator promoted + two tables configured', async () => {
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                name: 'contacts',
                description: 'Everyone we have spoken to, client or not.',
                fields: [{ name: 'name', type: 'single-line-text', required: true }],
              },
              {
                name: 'deals',
                fields: [{ name: 'title', type: 'single-line-text', required: true }],
              },
            ],
          },
          {
            adminBootstrap: {
              email: 'admin@example.com',
              password: 'AdminPass123!',
              name: 'Tables Admin',
            },
          }
        )
        const opAuth = await signUp({
          email: 'regression-tables-op@example.com',
          password: 'OperatorPass123!',
          name: 'Regression Tables Operator',
        })
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
        await adminSetRole(opAuth.user.id, 'operator')
        opUserId = opAuth.user.id
      })

      await test.step('ADMIN-TABLES-OVERVIEW-001: the admin tier reads /api/admin/tables/overview and gets 200 with the canonical shape', async () => {
        // The admin session from the GIVEN step is still live, so the canonical
        // shape is asserted for the admin tier itself rather than inferred from
        // the operator read below.
        const adminResponse = await page.request.get('/api/admin/tables/overview')
        expect(adminResponse.status()).toBe(200)
        const adminPayload = decodeOrThrow(tablesOverviewResponseSchema)(await adminResponse.json())
        expect(adminPayload.totals.tables).toBe(2)
        expect(adminPayload.series.interval).toBe('1h')
      })

      await test.step('ADMIN-TABLES-OVERVIEW-011: a table declaring a description carries it on its by_table row, and a table declaring none carries no description key', async () => {
        const rows = (
          (await (await page.request.get('/api/admin/tables/overview')).json()) as {
            by_table: ReadonlyArray<Record<string, unknown>>
          }
        ).by_table
        const byName = new Map(rows.map((row) => [row['name'], row]))
        expect(byName.get('contacts')?.['description']).toBe(
          'Everyone we have spoken to, client or not.'
        )
        expect(byName.get('deals')).toBeDefined()
        expect(Object.keys(byName.get('deals') ?? {})).not.toContain('description')
      })

      await test.step('ADMIN-TABLES-OVERVIEW-002: the operator tier reads /api/admin/tables/overview at the default 24h period and gets the SAME canonical shape', async () => {
        await signIn({
          email: 'regression-tables-op@example.com',
          password: 'OperatorPass123!',
        })

        const response = await page.request.get('/api/admin/tables/overview')
        expect(response.status()).toBe(200)
        defaultPayload = decodeOrThrow(tablesOverviewResponseSchema)(await response.json())
      })

      await test.step('THEN: response carries the canonical operator-grade reflection (ADMIN-TABLES-OVERVIEW-005 + ADMIN-TABLES-OVERVIEW-007)', () => {
        // Two configured tables, alphabetical order
        expect(defaultPayload.totals.tables).toBe(2)
        expect(defaultPayload.by_table.map((t) => t.name)).toEqual(['contacts', 'deals'])

        // Default period resolves to hourly buckets, length 24
        expect(defaultPayload.series.interval).toBe('1h')
        expect(defaultPayload.series.points).toHaveLength(24)

        // Aggregation invariants hold (mirrors ADMIN-TABLES-OVERVIEW-007 in
        // a single combined assertion to keep the regression compact)
        const sumRowCount = defaultPayload.by_table.reduce((acc, t) => acc + t.rowCount, 0)
        expect(defaultPayload.totals.total_rows).toBe(sumRowCount)
        const sumSoftDeleted = defaultPayload.by_table.reduce(
          (acc, t) => acc + t.softDeletedCount,
          0
        )
        expect(defaultPayload.totals.soft_deleted_rows).toBe(sumSoftDeleted)
        const sumWritesSeries = defaultPayload.series.points.reduce((acc, p) => acc + p.writes, 0)
        expect(defaultPayload.totals.writes_in_period).toBe(sumWritesSeries)

        // Cold tables: both tables have never been written to, so both
        // `lastWriteAt` are `null` in this fresh-app fixture.
        for (const t of defaultPayload.by_table) {
          expect(t.lastWriteAt).toBeNull()
        }
      })

      await test.step('AND: the longer period presets resolve to daily buckets (ADMIN-TABLES-OVERVIEW-006)', async () => {
        const sevenDay = await page.request.get('/api/admin/tables/overview?period=7d')
        expect(sevenDay.status()).toBe(200)
        const sevenDayParsed = decodeOrThrow(tablesOverviewResponseSchema)(await sevenDay.json())
        expect(sevenDayParsed.series.interval).toBe('1d')
        expect(sevenDayParsed.series.points).toHaveLength(7)

        const thirtyDay = await page.request.get('/api/admin/tables/overview?period=30d')
        expect(thirtyDay.status()).toBe(200)
        const thirtyDayParsed = decodeOrThrow(tablesOverviewResponseSchema)(await thirtyDay.json())
        expect(thirtyDayParsed.series.interval).toBe('1d')
        expect(thirtyDayParsed.series.points).toHaveLength(30)
      })

      await test.step('AND: the audit entry emitted by the first call is queryable via the admin log (ADMIN-TABLES-OVERVIEW-009)', async () => {
        const auditResponse = await page.request.get(
          `/api/admin/audit-log?actorId=${encodeURIComponent(opUserId)}&action=table.overview.queried`
        )
        expect(auditResponse.status()).toBe(200)
        const auditBody = (await auditResponse.json()) as {
          items: Array<{
            action: string
            actor: { id: string | null; role: string }
            resource: { type: string; id: string }
            severity: string
            result: string
          }>
        }
        const matching = auditBody.items.find(
          (e) => e.action === 'table.overview.queried' && e.actor.id === opUserId
        )
        expect(matching).toBeDefined()
        expect(matching!.actor.role).toBe('operator')
        // Singular `table` per the action catalog — the resource type names the
        // entity the action targets, and this one targets the table itself.
        // (The helper override contract for `table.overview.queried`.)
        expect(matching!.resource.type).toBe('table')
        expect(matching!.resource.id).toBe('overview')
        expect(matching!.severity).toBe('info')
        expect(matching!.result).toBe('success')
      })

      await test.step('ADMIN-TABLES-OVERVIEW-010: with real records the 30d roll-up reports exact live/soft-deleted splits and buckets every write correctly', async () => {
        // Every assertion above ran against empty tables, where the aggregation
        // invariants hold as `0 === 0`. This closing step seeds asymmetric data
        // so the same invariants are re-checked NON-VACUOUSLY — the one shape
        // of this endpoint that can actually distinguish a correct roll-up from
        // a mis-wired one. It runs last so it cannot perturb the audit-log
        // assertions above.
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

        const ids: number[] = []
        for (const name of ['Dana Okonkwo', 'Emil Novak']) {
          const created = await page.request.post('/api/tables/contacts/records', {
            data: { name },
          })
          expect([200, 201]).toContain(created.status())
          ids.push(((await created.json()) as { id: number }).id)
        }
        // Soft-delete one contact so live (1) and soft-deleted (1) are produced
        // by two different predicates over the same table.
        const removed = await page.request.delete(`/api/tables/contacts/records/${ids[1]}`)
        expect([200, 204]).toContain(removed.status())

        const deal = await page.request.post('/api/tables/deals/records', {
          data: { title: 'Q3 expansion' },
        })
        expect([200, 201]).toContain(deal.status())

        const seeded = await page.request.get('/api/admin/tables/overview?period=30d')
        expect(seeded.status()).toBe(200)
        const seededParsed = decodeOrThrow(tablesOverviewResponseSchema)(await seeded.json())

        const contacts = seededParsed.by_table.find((t) => t.name === 'contacts')!
        const deals = seededParsed.by_table.find((t) => t.name === 'deals')!
        expect(contacts.rowCount).toBe(1)
        expect(contacts.softDeletedCount).toBe(1)
        expect(deals.rowCount).toBe(1)
        expect(deals.softDeletedCount).toBe(0)
        expect(seededParsed.totals.total_rows).toBe(2)
        expect(seededParsed.totals.soft_deleted_rows).toBe(1)

        // Non-vacuous write invariant + bucket placement: the now-relative grid
        // puts every just-written row in the final daily bucket.
        const sumSeries = seededParsed.series.points.reduce((acc, p) => acc + p.writes, 0)
        expect(seededParsed.totals.writes_in_period).toBeGreaterThan(0)
        expect(seededParsed.totals.writes_in_period).toBe(sumSeries)
        expect(seededParsed.series.points.at(-1)!.writes).toBe(seededParsed.totals.writes_in_period)
        expect(seededParsed.series.points.slice(0, -1).every((p) => p.writes === 0)).toBe(true)
      })

      await test.step('ADMIN-TABLES-OVERVIEW-008: a never-written table reports lastWriteAt null with zeroed counts, and turns into a bracketed ISO 8601 UTC timestamp the moment it is written', async () => {
        // Both existing tables are hot by now, so the cold branch needs a table
        // that has never been touched. Appending one keeps the positional ids of
        // `contacts` and `deals` stable, so this re-boot is additive rather than
        // a destructive migration.
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                name: 'contacts',
                fields: [{ name: 'name', type: 'single-line-text', required: true }],
              },
              {
                name: 'deals',
                fields: [{ name: 'title', type: 'single-line-text', required: true }],
              },
              {
                name: 'archive_2024',
                fields: [{ name: 'note', type: 'single-line-text', required: true }],
              },
            ],
          },
          {
            adminBootstrap: {
              email: 'admin@example.com',
              password: 'AdminPass123!',
              name: 'Tables Admin',
            },
          }
        )
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

        const cold = await page.request.get('/api/admin/tables/overview')
        expect(cold.status()).toBe(200)
        const coldArchive = decodeOrThrow(tablesOverviewResponseSchema)(
          await cold.json()
        ).by_table.find((t) => t.name === 'archive_2024')!
        // null, not the table's created_at — "exists" is not "has been touched".
        expect(coldArchive.lastWriteAt).toBeNull()
        // An empty-but-existing table still produces a COMPLETE row rather than
        // being omitted from by_table.
        expect(coldArchive.rowCount).toBe(0)
        expect(coldArchive.softDeletedCount).toBe(0)
        expect(coldArchive.writesInPeriod).toBe(0)

        const beforeInsert = Date.now()
        const inserted = await page.request.post('/api/tables/archive_2024/records', {
          data: { note: 'First touch' },
        })
        expect([200, 201]).toContain(inserted.status())

        const hot = await page.request.get('/api/admin/tables/overview')
        expect(hot.status()).toBe(200)
        const hotArchive = decodeOrThrow(tablesOverviewResponseSchema)(
          await hot.json()
        ).by_table.find((t) => t.name === 'archive_2024')!
        expect(hotArchive.lastWriteAt).not.toBeNull()
        expect(hotArchive.lastWriteAt!.endsWith('Z')).toBe(true)
        // Bracketing the timestamp is what separates MAX(updated_at) from an
        // aggregate over the wrong column — created_at would also parse and
        // also end in Z.
        const lastWriteMs = new Date(hotArchive.lastWriteAt!).getTime()
        expect(lastWriteMs).toBeGreaterThanOrEqual(beforeInsert - 1000)
        expect(lastWriteMs).toBeLessThanOrEqual(Date.now() + 1000)
      })

      await test.step('ADMIN-TABLES-OVERVIEW-004: a plain member AND a signed-out caller both get 404 — never 403 or 401', async () => {
        await createAuthenticatedMember({
          email: 'regression-tables-member@example.com',
          password: 'MemberPass123!',
          name: 'Regression Tables Member',
        })
        const memberResponse = await page.request.get('/api/admin/tables/overview')
        expect(memberResponse.status()).toBe(404)

        await signOut()
        const anonResponse = await page.request.get('/api/admin/tables/overview')
        expect(anonResponse.status()).toBe(404)
      })
    }
  )
})
