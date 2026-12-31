/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for `GET /api/admin/automations/overview`.
 *
 * Source story: docs/user-stories/as-business-admin/automations/automations-overview.md
 * Schemas:
 *   - Response — src/domain/models/api/admin/automations/overview.ts
 *   - Period preset (CC-2) — src/domain/models/api/admin/envelope/period-preset.ts
 *   - Audit emit — src/domain/models/api/admin/audit-log/action-catalog.ts (`automation.overview.queried`)
 *
 * Locks ADR-012 D5 (`series` rollup with fixed buckets) and consumes CC-2 (the shared period
 * preset) authored alongside this story.
 *
 * Two-tier RBAC (admin / operator). Locked.
 * Anti-enumeration 404 for non-admin tiers and unauthenticated. Locked.
 *
 * The @spec tests cover one binding decision per case
 * (RBAC ×3, anti-enum ×1, period preset ×3, audit emit ×1). The @regression
 * consolidates them into the operator's smallest plausible end-to-end
 * automation triage workflow.
 */

import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { automationsOverviewResponseSchema } from '@/domain/models/api/admin/automations'
import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * A minimal automation definition reused across every test in this file.
 *
 * Keeping the definition shape constant means every spec exercises the same
 * code path through the automations engine — only the actor role and the
 * `?period` query param vary across tests. The trigger and action are
 * real, production-ready shapes, not stubs.
 */
const TEST_AUTOMATION = {
  name: 'overview-test-automation',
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

/** A per-minute uptime tick whose author keeps only the run row: its runs are routine. */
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

/** The same kind of tick on a probe that is down: every run fails, so none is routine. */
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

test.describe('US-ADMIN-AUTOMATIONS-OVERVIEW: read automation engine health at a glance', () => {
  test(
    'ADMIN-AUTOMATIONS-OVERVIEW-001: admin role receives 200 with the canonical response shape',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: A Sovrium app with one configured automation and an admin
      // bootstrapped via the Better Auth admin plugin's first-user-admin
      // path. The automation engine is wired so `automations.length === 1`
      // appears in the response `totals.automations` field.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [TEST_AUTOMATION],
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Automation Admin',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin reads `/api/admin/automations/overview`
      const response = await page.request.get('/api/admin/automations/overview')

      // THEN: 200 with a body that parses cleanly against the canonical schema
      expect(response.status()).toBe(200)
      const body = await response.json()
      const parsed = decodeOrThrow(automationsOverviewResponseSchema)(body)

      // AND: Every required field is present at the canonical type. The
      // schema parser enforces shape; we additionally assert the operator-
      // visible invariants so a future schema relaxation does not silently
      // drop a field the dashboard tile depends on.
      expect(parsed.totals.automations).toBe(1)
      expect(parsed.totals.runs_24h).toBeGreaterThanOrEqual(0)
      expect(parsed.totals.failures_24h).toBeGreaterThanOrEqual(0)
      expect(parsed.totals.failures_24h).toBeLessThanOrEqual(parsed.totals.runs_24h)
      // success_rate is a share in [0, 1], or no figure at all (null) over a
      // period holding no run (ADMIN-AUTOMATIONS-OVERVIEW-011)
      const rate = parsed.totals.success_rate
      expect(rate === null || (rate >= 0 && rate <= 1), `success_rate ${String(rate)}`).toBe(true)
      expect(parsed.series.interval).toBe('1h')
      expect(Array.isArray(parsed.series.points)).toBe(true)
    }
  )

  test(
    'ADMIN-AUTOMATIONS-OVERVIEW-002: operator role receives 200 with the same canonical shape',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, adminSetRole }) => {
      // GIVEN: An admin promotes a freshly-created user to `operator`. The
      // operator (not the admin) is the actor that hits the overview — using
      // a dedicated operator account proves operator-tier access works
      // independently of admin bootstrap.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [TEST_AUTOMATION],
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Automation Admin',
          },
        }
      )
      const opAuth = await signUp({
        email: 'operator@example.com',
        password: 'OperatorPass123!',
        name: 'Site Operator',
      })
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
      await adminSetRole(opAuth.user.id, 'operator')

      // WHEN: Operator signs in and reads the overview endpoint
      await signIn({ email: 'operator@example.com', password: 'OperatorPass123!' })
      const response = await page.request.get('/api/admin/automations/overview')

      // THEN: 200 with the same canonical shape — operators can read.
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(automationsOverviewResponseSchema)(await response.json())
      expect(parsed.series.interval).toMatch(/^(1h|1d)$/)
      expect(parsed.totals.automations).toBe(1)
    }
  )

  test(
    'ADMIN-AUTOMATIONS-OVERVIEW-004: unauthenticated caller receives 404 (not 401/403) per anti-enumeration',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signOut }) => {
      // GIVEN: A running Sovrium app with auth enabled, and a fully signed-out
      // page context (defensive: a restart keeps the database and the browser its
      // cookies, so an earlier session could still be valid).
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [TEST_AUTOMATION],
      })
      await signOut()

      // WHEN: Unauthenticated caller hits the endpoint
      const response = await page.request.get('/api/admin/automations/overview')

      // THEN: 404 — the anti-enumeration rule (keystone §6.4) forbids 401/403
      // because either would leak the existence of the admin route surface.
      expect(response.status()).toBe(404)
    }
  )

  test(
    'ADMIN-AUTOMATIONS-OVERVIEW-005: default period is 24h with 1h-bucket series (~24 points)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: A Sovrium app with admin bootstrapped. The request omits
      // `?period` entirely so the schema default ('24h') must apply at the schema layer
      // before the handler runs.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [TEST_AUTOMATION],
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Automation Admin',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin reads the overview with no period query param
      const response = await page.request.get('/api/admin/automations/overview')
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(automationsOverviewResponseSchema)(await response.json())

      // THEN: The series interval is locked to '1h' for the 24h period (per
      // ADR-012 D5). The series is dense — for a 24-hour window divided into
      // 1h buckets, the response carries between 24 and 25 points (the
      // boundary case admits one extra point depending on whether `now`
      // falls on an hour boundary).
      expect(parsed.series.interval).toBe('1h')
      expect(parsed.series.points.length).toBeGreaterThanOrEqual(24)
      expect(parsed.series.points.length).toBeLessThanOrEqual(25)

      // AND: Points are ascending by timestamp — chart libraries render
      // left-to-right without sorting.
      const timestamps = parsed.series.points.map((p) => new Date(p.timestamp).getTime())
      const sorted = [...timestamps].sort((a, b) => a - b)
      expect(timestamps).toEqual(sorted)

      // AND: Every bucket has non-negative counts and `failures <= runs` per
      // point. Empty buckets are present with `runs = 0`, `failures = 0`
      // (dense response contract).
      for (const point of parsed.series.points) {
        expect(point.runs).toBeGreaterThanOrEqual(0)
        expect(point.failures).toBeGreaterThanOrEqual(0)
        expect(point.failures).toBeLessThanOrEqual(point.runs)
      }
    }
  )

  test(
    'ADMIN-AUTOMATIONS-OVERVIEW-006: ?period=7d returns 1d-bucket series (~7 points)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: A Sovrium app with admin bootstrapped. The 7d preset is the
      // middle case — operators use it on Monday morning to review the
      // previous week's automation health.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [TEST_AUTOMATION],
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Automation Admin',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin reads the overview with ?period=7d
      const response = await page.request.get('/api/admin/automations/overview?period=7d')
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(automationsOverviewResponseSchema)(await response.json())

      // THEN: The bucket interval steps up to '1d' (per ADR-012 D5 — 7d/30d
      // periods cannot use 1h buckets). Point count is between 7 and 8 (the
      // boundary case admits one extra point depending on UTC day boundary).
      expect(parsed.series.interval).toBe('1d')
      expect(parsed.series.points.length).toBeGreaterThanOrEqual(7)
      expect(parsed.series.points.length).toBeLessThanOrEqual(8)

      // AND: The 24h totals are unchanged by the period — `runs_24h` and
      // `failures_24h` are always last-24h counters regardless of which
      // period the operator selected (dashboard footer contract).
      expect(parsed.totals.runs_24h).toBeGreaterThanOrEqual(0)
      expect(parsed.totals.failures_24h).toBeLessThanOrEqual(parsed.totals.runs_24h)
    }
  )

  test(
    'ADMIN-AUTOMATIONS-OVERVIEW-007: ?period=30d returns 1d-bucket series (~30 points)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: A Sovrium app with admin bootstrapped. 30d is the longest
      // period — used for month-over-month review during incident post-mortems.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [TEST_AUTOMATION],
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Automation Admin',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin reads the overview with ?period=30d
      const response = await page.request.get('/api/admin/automations/overview?period=30d')
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(automationsOverviewResponseSchema)(await response.json())

      // THEN: Bucket interval is '1d' and point count is 30..31 (the boundary
      // case admits one extra point depending on the UTC day cutoff).
      // ADR-012 D5 explicitly forbids re-pairing 30d to a 1h bucket: 720
      // points per response would be too noisy for a dashboard tile and slow
      // to query without a time-bucket index.
      expect(parsed.series.interval).toBe('1d')
      expect(parsed.series.points.length).toBeGreaterThanOrEqual(30)
      expect(parsed.series.points.length).toBeLessThanOrEqual(31)
    }
  )

  test(
    'ADMIN-AUTOMATIONS-OVERVIEW-008: each successful call emits an automation.overview.queried audit-log entry',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, adminSetRole }) => {
      // GIVEN: A Sovrium app with an admin bootstrapped and a dedicated
      // operator promoted via the auth admin plugin. Using a dedicated
      // operator (not the bootstrapped admin) keeps the actorId filter
      // unambiguous when we query the audit log below.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [TEST_AUTOMATION],
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Automation Admin',
          },
        }
      )
      const opAuth = await signUp({
        email: 'overview-op@example.com',
        password: 'OperatorPass123!',
        name: 'Overview Operator',
      })
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
      await adminSetRole(opAuth.user.id, 'operator')

      // WHEN: Operator reads the overview endpoint
      await signIn({ email: 'overview-op@example.com', password: 'OperatorPass123!' })
      const overviewResponse = await page.request.get('/api/admin/automations/overview')
      expect(overviewResponse.status()).toBe(200)

      // AND: Operator queries the audit log filtered by their actorId so the
      // assertion does not depend on what other audit entries the test setup
      // produced (signups, role changes, sign-ins).
      const auditResponse = await page.request.get(
        `/api/admin/audit-log?actorId=${encodeURIComponent(opAuth.user.id)}&action=automation.overview.queried`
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
      const matching = auditBody.items.filter((e) => e.action === 'automation.overview.queried')
      expect(matching.length).toBeGreaterThanOrEqual(1)

      // AND: The emitted entry has the canonical shape — actor, resource,
      // severity, and result fields all match the contract documented in
      // the user story.
      const emit = matching[0]!
      expect(emit.action).toBe('automation.overview.queried')
      expect(emit.actor.id).toBe(opAuth.user.id)
      expect(emit.actor.type).toBe('user')
      expect(emit.actor.role).toBe('operator')
      expect(emit.resource.type).toBe('automation')
      expect(emit.severity).toBe('info')
      expect(emit.result).toBe('success')
    }
  )

  test(
    'ADMIN-AUTOMATIONS-OVERVIEW-009: the response also carries a top-level points array holding the same buckets as series.points, in the same order, for every period',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an app with one automation, an admin, and one real run of it
      // today — so at least one bucket holds a count above zero and the
      // comparison below cannot pass on two arrays of zeros
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [TEST_AUTOMATION],
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Automation Admin',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
      const fired = await page.request.post('/api/automations/overview-test-automation/webhook', {
        data: { reason: 'the overview needs one real run' },
      })
      expect(fired.ok()).toBe(true)

      for (const period of ['24h', '7d', '30d'] as const) {
        // WHEN: the admin reads the overview for the period
        const response = await page.request.get(`/api/admin/automations/overview?period=${period}`)
        expect(response.status(), period).toBe(200)
        const body = (await response.json()) as {
          readonly series: { readonly points: readonly unknown[] }
          readonly points?: readonly unknown[]
        }

        // THEN: a top-level `points` array is there — what a chart binds by one
        // flat key, since `rowsKey` cannot reach `series.points`
        expect(Array.isArray(body.points), `${period}: no top-level points`).toBe(true)

        // AND: it holds the very buckets of `series.points`, in the same order
        expect(body.points, period).toEqual(body.series.points)
      }

      // AND (anti-vacuity): the run is in the 7-day buckets the chart will draw
      const week = (await (
        await page.request.get('/api/admin/automations/overview?period=7d')
      ).json()) as { readonly points: readonly { readonly runs: number }[] }
      expect(week.points.length).toBeGreaterThanOrEqual(7)
      expect(week.points.reduce((sum, point) => sum + point.runs, 0)).toBeGreaterThanOrEqual(1)
    }
  )

  test(
    'ADMIN-AUTOMATIONS-OVERVIEW-010: routine runs are counted apart — runs and runs_24h count the runs that are about something, every failure included, routineRuns and routine_runs_24h the routine ones, and success_rate still reads every run',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an app with an ordinary webhook, a minimal-history uptime tick and
      // a minimal-history probe that is down; the webhook ran once, the tick
      // three times, the probe once and failed
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [TEST_AUTOMATION, UPTIME_TICK_AUTOMATION, DOWN_PROBE_AUTOMATION],
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Automation Admin',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
      const fire = async (automation: string, times: number): Promise<void> => {
        for (let i = 0; i < times; i += 1) {
          const fired = await page.request.post(`/api/automations/${automation}/webhook`, {
            data: { tick: i },
          })
          expect(fired.status(), `${automation} #${i}`).toBeGreaterThanOrEqual(200)
        }
      }
      await fire('overview-test-automation', 1)
      await fire('uptime-tick', 3)
      await fire('down-probe', 1)

      // WHEN: the admin reads the overview for the last 24 hours
      const response = await page.request.get('/api/admin/automations/overview?period=24h')
      expect(response.status()).toBe(200)
      const body = (await response.json()) as {
        readonly totals: Readonly<Record<string, unknown>>
        readonly points: ReadonlyArray<Readonly<Record<string, unknown>>>
      }
      const sum = (key: string): number =>
        body.points.reduce((total, point) => total + Number(point[key] ?? 0), 0)

      // THEN: the day's tiles count the webhook run and the failed probe as runs,
      // and the three healthy ticks as routine runs
      expect(body.totals.runs_24h).toBe(2)
      expect(body.totals.routine_runs_24h).toBe(3)

      // AND: the failure count is unchanged — the failed probe, routine or not
      expect(body.totals.failures_24h).toBe(1)

      // AND: every bucket carries routineRuns beside runs and failures, and the
      // buckets add up to the same two populations
      expect(body.points.every((point) => Number.isInteger(point.routineRuns))).toBe(true)
      expect(sum('runs')).toBe(2)
      expect(sum('routineRuns')).toBe(3)
      expect(sum('failures')).toBe(1)

      // AND: the success rate still reads every run of the period: four of five
      expect(body.totals.success_rate).toBeCloseTo(0.8, 5)
    }
  )

  test(
    'ADMIN-AUTOMATIONS-OVERVIEW-011: over a period holding no run, success_rate is null rather than 1, and the console’s Success rate card shows « — » rather than 100%',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an app with one automation that has never run, and its admin
      await startServerWithSchema(
        {
          name: 'overview-no-runs-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [TEST_AUTOMATION],
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Automation Admin',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: the admin reads the overview of the default period
      const response = await page.request.get('/api/admin/automations/overview')

      // THEN: nothing ran, so there is no rate to report: null, never 1
      expect(response.status()).toBe(200)
      const body = (await response.json()) as { totals: Record<string, unknown> }
      expect(body.totals.runs_24h).toBe(0)
      expect(body.totals.success_rate).toBeNull()

      // WHEN: the admin opens the console's runs page
      await page.goto('/_admin/runs')

      // THEN: the Success rate card reads « — », and claims no 100%
      const card = page.locator('[data-slot="card"]').filter({ hasText: 'Success rate' }).first()
      await expect(card).toBeVisible()
      await expect(card).toContainText('—')
      await expect(card).not.toContainText('100')
    }
  )

  test(
    'ADMIN-AUTOMATIONS-OVERVIEW-REGRESSION: operator can read the overview and find their own audit entry',
    { tag: ['@regression', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, adminSetRole, signOut }) => {
      // Consolidated workflow: sign-in, fetch the overview at the default
      // period, parse the canonical response, then drill into the audit log
      // to find the operator's own emit. This is the smallest plausible
      // end-to-end automation triage interaction with the keystone primitives
      // PLUS the period-preset and series-shape primitives this story locks.
      //
      // Coverage map — this regression exercises every @spec test in this file:
      //   ADMIN-AUTOMATIONS-OVERVIEW-001 (admin 200 canonical shape) — covered by the default-period read step below
      //   ADMIN-AUTOMATIONS-OVERVIEW-002 (operator 200 canonical shape) — operator is the actor running the entire workflow
      //   ADMIN-AUTOMATIONS-OVERVIEW-004 (unauth 404) — anti-enum gate is asserted by the dedicated @spec; regression keeps the operator authenticated
      //   ADMIN-AUTOMATIONS-OVERVIEW-005 (?period=24h default → 1h interval, ~24 points) — verified in the default-period read step
      //   ADMIN-AUTOMATIONS-OVERVIEW-006 (?period=7d → 1d interval, ~7 points) — verified in the 7d switch step
      //   ADMIN-AUTOMATIONS-OVERVIEW-007 (?period=30d → 1d interval, ~30 points) — verified by the helper that maps preset → interval (locked by D5 across 7d & 30d)
      //   ADMIN-AUTOMATIONS-OVERVIEW-008 (audit emit `automation.overview.queried`) — verified in the audit-log lookup step
      //   ADMIN-AUTOMATIONS-OVERVIEW-009 (top-level `points` = `series.points`, every period) — verified after the audit lookup
      //   ADMIN-AUTOMATIONS-OVERVIEW-010 (routine runs counted apart) — a reboot step after the sign-out, on its own app
      //   ADMIN-AUTOMATIONS-OVERVIEW-011 (no run, null rate, « — » card) — a reboot step before -010, on an app that never ran
      let opUserId = ''
      let overviewPayload: typeof automationsOverviewResponseSchema.Type

      await test.step('GIVEN: admin bootstraps + operator promoted + one automation defined', async () => {
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [TEST_AUTOMATION],
          },
          {
            adminBootstrap: {
              email: 'admin@example.com',
              password: 'AdminPass123!',
              name: 'Automation Admin',
            },
          }
        )
        const opAuth = await signUp({
          email: 'regression-op@example.com',
          password: 'OperatorPass123!',
          name: 'Regression Operator',
        })
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
        await adminSetRole(opAuth.user.id, 'operator')
        opUserId = opAuth.user.id
      })

      await test.step('ADMIN-AUTOMATIONS-OVERVIEW-001: the admin tier reads /api/admin/automations/overview and gets 200 with the canonical shape', async () => {
        // The admin session from the GIVEN step is still live, so the canonical
        // shape is asserted for the admin tier itself rather than inferred from
        // the operator read below.
        const adminResponse = await page.request.get('/api/admin/automations/overview')
        expect(adminResponse.status()).toBe(200)
        const adminPayload = decodeOrThrow(automationsOverviewResponseSchema)(
          await adminResponse.json()
        )
        expect(adminPayload.totals.automations).toBe(1)
        expect(adminPayload.series.interval).toBe('1h')
      })

      await test.step('ADMIN-AUTOMATIONS-OVERVIEW-002: the operator tier reads /api/admin/automations/overview at the default period and gets the SAME canonical shape', async () => {
        await signIn({ email: 'regression-op@example.com', password: 'OperatorPass123!' })

        const overviewResponse = await page.request.get('/api/admin/automations/overview')
        expect(overviewResponse.status()).toBe(200)
        overviewPayload = decodeOrThrow(automationsOverviewResponseSchema)(
          await overviewResponse.json()
        )
      })

      await test.step('ADMIN-AUTOMATIONS-OVERVIEW-005: the default 24h period buckets the series hourly, ascending, with failures never exceeding runs and a bounded success_rate', () => {
        // Default period is '24h' → interval '1h' (locked by ADR-012 D5).
        expect(overviewPayload.series.interval).toBe('1h')
        expect(overviewPayload.series.points.length).toBeGreaterThanOrEqual(24)
        expect(overviewPayload.series.points.length).toBeLessThanOrEqual(25)

        // The configured automation count is reflected in totals.
        expect(overviewPayload.totals.automations).toBe(1)

        // Series points are ascending by timestamp; counts are non-negative;
        // failures never exceed runs per bucket.
        const timestamps = overviewPayload.series.points.map((p) => new Date(p.timestamp).getTime())
        const sorted = [...timestamps].sort((a, b) => a - b)
        expect(timestamps).toEqual(sorted)
        for (const point of overviewPayload.series.points) {
          expect(point.runs).toBeGreaterThanOrEqual(0)
          expect(point.failures).toBeLessThanOrEqual(point.runs)
        }

        // success_rate is bounded, or null when no run occurred: a period with
        // no run has no rate (ADMIN-AUTOMATIONS-OVERVIEW-011), never NaN
        const rate = overviewPayload.totals.success_rate
        expect(rate === null || (rate >= 0 && rate <= 1), `success_rate ${String(rate)}`).toBe(true)
      })

      await test.step('ADMIN-AUTOMATIONS-OVERVIEW-006 + ADMIN-AUTOMATIONS-OVERVIEW-007: ?period=7d and ?period=30d both step up to daily buckets, and the fixed-window 24h totals do not move with the period', async () => {
        // Operator clicks the 7-day tab; the response interval steps up.
        const sevenDayResponse = await page.request.get('/api/admin/automations/overview?period=7d')
        expect(sevenDayResponse.status()).toBe(200)
        const sevenDayPayload = decodeOrThrow(automationsOverviewResponseSchema)(
          await sevenDayResponse.json()
        )
        expect(sevenDayPayload.series.interval).toBe('1d')
        expect(sevenDayPayload.series.points.length).toBeGreaterThanOrEqual(7)
        expect(sevenDayPayload.series.points.length).toBeLessThanOrEqual(8)

        // The 24h fixed-window totals do NOT change when the period switches —
        // dashboard footer contract.
        expect(sevenDayPayload.totals.runs_24h).toBe(overviewPayload.totals.runs_24h)

        // ADMIN-AUTOMATIONS-OVERVIEW-007: 30d is the longest preset and stays
        // on 1d buckets — D5 forbids re-pairing it to 1h, which would be 720
        // points per response.
        const thirtyDayResponse = await page.request.get(
          '/api/admin/automations/overview?period=30d'
        )
        expect(thirtyDayResponse.status()).toBe(200)
        const thirtyDayPayload = decodeOrThrow(automationsOverviewResponseSchema)(
          await thirtyDayResponse.json()
        )
        expect(thirtyDayPayload.series.interval).toBe('1d')
        expect(thirtyDayPayload.series.points.length).toBeGreaterThanOrEqual(30)
        expect(thirtyDayPayload.series.points.length).toBeLessThanOrEqual(31)
        expect(thirtyDayPayload.totals.runs_24h).toBe(overviewPayload.totals.runs_24h)
      })

      await test.step('ADMIN-AUTOMATIONS-OVERVIEW-008: every successful call emitted an automation.overview.queried entry, queryable via the admin log', async () => {
        const auditResponse = await page.request.get(
          `/api/admin/audit-log?actorId=${encodeURIComponent(opUserId)}&action=automation.overview.queried`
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
        const matching = auditBody.items.filter(
          (e) => e.action === 'automation.overview.queried' && e.actor.id === opUserId
        )

        // Three operator reads so far (default + 7d + 30d) — one entry per
        // HTTP call, not one per automation in the roster.
        expect(matching).toHaveLength(3)

        const emit = matching[0]!
        expect(emit.actor.role).toBe('operator')
        expect(emit.resource.type).toBe('automation')
        expect(emit.severity).toBe('info')
        expect(emit.result).toBe('success')
      })

      await test.step('ADMIN-AUTOMATIONS-OVERVIEW-009: every period also publishes its buckets as a top-level points array, identical to series.points', async () => {
        // Runs after the audit count above: these reads would add to it. One
        // real run first, so the comparison cannot pass on two arrays of zeros.
        const fired = await page.request.post('/api/automations/overview-test-automation/webhook', {
          data: { reason: 'the overview needs one real run' },
        })
        expect(fired.ok()).toBe(true)
        for (const period of ['24h', '7d', '30d'] as const) {
          const response = await page.request.get(
            `/api/admin/automations/overview?period=${period}`
          )
          expect(response.status(), period).toBe(200)
          const body = decodeOrThrow(automationsOverviewResponseSchema)(await response.json())
          expect(body.points, period).toEqual(body.series.points)
          if (period === '7d') {
            expect(body.points.length).toBeGreaterThanOrEqual(7)
            expect(body.points.reduce((sum, point) => sum + point.runs, 0)).toBeGreaterThanOrEqual(
              1
            )
          }
        }
      })

      await test.step('ADMIN-AUTOMATIONS-OVERVIEW-004: once signed out, the same URL answers 404 — never 401/403', async () => {
        // Runs last: signing out ends the operator session every step above
        // depends on.
        await signOut()
        const anonResponse = await page.request.get('/api/admin/automations/overview')
        expect(anonResponse.status()).toBe(404)
      })

      await test.step('ADMIN-AUTOMATIONS-OVERVIEW-011: over a period holding no run the rate is null, and the Success rate card reads « — »', async () => {
        await startServerWithSchema(
          {
            name: 'overview-no-runs-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [TEST_AUTOMATION],
          },
          {
            freshDatabase: true,
            adminBootstrap: {
              email: 'admin@example.com',
              password: 'AdminPass123!',
              name: 'Automation Admin',
            },
          }
        )
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
        const response = await page.request.get('/api/admin/automations/overview')
        expect(response.status()).toBe(200)
        const body = (await response.json()) as { totals: Record<string, unknown> }
        expect(body.totals.runs_24h).toBe(0)
        expect(body.totals.success_rate).toBeNull()
        await page.goto('/_admin/runs')
        const card = page.locator('[data-slot="card"]').filter({ hasText: 'Success rate' }).first()
        await expect(card).toBeVisible()
        await expect(card).toContainText('—')
        await expect(card).not.toContainText('100')
      })

      await test.step('ADMIN-AUTOMATIONS-OVERVIEW-010: routine runs are counted apart from the runs that are about something, every failure among the runs, and the success rate reads every run', async () => {
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [TEST_AUTOMATION, UPTIME_TICK_AUTOMATION, DOWN_PROBE_AUTOMATION],
          },
          {
            freshDatabase: true,
            adminBootstrap: {
              email: 'admin@example.com',
              password: 'AdminPass123!',
              name: 'Automation Admin',
            },
          }
        )
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
        const fires: ReadonlyArray<readonly [string, number]> = [
          [TEST_AUTOMATION.name, 1],
          [UPTIME_TICK_AUTOMATION.name, 3],
          [DOWN_PROBE_AUTOMATION.name, 1],
        ]
        for (const [automation, times] of fires) {
          for (let i = 0; i < times; i += 1) {
            const fired = await page.request.post(`/api/automations/${automation}/webhook`, {
              data: { tick: i },
            })
            expect(fired.status(), `${automation} #${i}`).toBeGreaterThanOrEqual(200)
          }
        }
        const response = await page.request.get('/api/admin/automations/overview?period=24h')
        expect(response.status()).toBe(200)
        const body = decodeOrThrow(automationsOverviewResponseSchema)(await response.json())
        expect(body.totals.runs_24h).toBe(2)
        expect(body.totals.routine_runs_24h).toBe(3)
        expect(body.totals.failures_24h).toBe(1)
        expect(body.points.reduce((sum, point) => sum + point.runs, 0)).toBe(2)
        expect(body.points.reduce((sum, point) => sum + point.routineRuns, 0)).toBe(3)
        expect(body.totals.success_rate).toBeCloseTo(0.8, 5)
      })
    }
  )
})
