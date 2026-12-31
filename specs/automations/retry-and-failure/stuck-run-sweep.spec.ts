/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures'
import {
  INTERNAL_SCHEDULER_HEADERS,
  definitionIdOf,
  runRow,
  seedRun,
  settledRunCount,
} from '@/specs/fixtures/automation-alerts'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the Stuck Run Sweep
 *
 * User Story: US-AUTOMATIONS-RETRY-AND-FAILURE-010
 * Source: docs/user-stories/as-developer/automations/retry-and-failure.md
 *
 * A run the CURRENT server lost track of — a defect the run loop did not
 * survive — would say `running` forever: the timeout that should have ended it
 * lived in the lost fiber. Every five minutes a sweep closes each `running` row
 * whose start is older than its automation's timeout plus 60 seconds of grace,
 * as `timed-out` with the error `Timed out: the run exceeded its timeout and was closed by the sweep`.
 *
 * ─── WHICH SWEEP OWNS A ROW ────────────────────────────────────────────────────
 *
 * A row belongs to the process that CREATED it (its trigger instant): a row
 * created before this server booted is the interrupted-run sweep's
 * (US-AUTOMATIONS-RETRY-AND-FAILURE-008), a row created since is this sweep's.
 * The seeded rows below are therefore created "now", with an old `started_at`
 * — exactly what a run admitted two hours ago by this server and then lost
 * looks like.
 *
 * The sweep is run on demand through `POST /api/internal/automations/reap-interrupted`,
 * the token-gated route that runs the interrupted sweep and then this one, and
 * answers `{ interrupted: string[], stuck: string[] }`.
 */

const STUCK_ERROR = 'Timed out: the run exceeded its timeout and was closed by the sweep'
const INTERRUPTED_ERROR = 'Interrupted: the server stopped during this run'

/** `ms` milliseconds ago. */
const ago = (ms: number): Date => new Date(Date.now() - ms)

test.describe('US-AUTOMATIONS-RETRY-AND-FAILURE-010: Stuck Run Sweep', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  test(
    'APP-AUTOMATION-RETRY-043: a run left running past its timeout and a minute of grace is closed timed-out by the sweep, on demand through the trigger route',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: a stock-reconcile automation with a two-minute timeout, run once
      // for real so its definition row exists
      await startServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'stock-reconcile',
            trigger: { type: 'webhook', method: 'POST' },
            timeout: 120_000,
            actions: [
              {
                name: 'reconcile',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return { reconciled: 312 } }' },
              },
            ],
          },
        ],
      })
      await request.post('/api/automations/stock-reconcile/webhook', { data: {} })
      await expect.poll(async () => settledRunCount(executeQuery, 'stock-reconcile')).toBe(1)
      const automationId = await definitionIdOf(executeQuery, 'stock-reconcile')

      // AND: a run THIS server admitted two hours ago and lost track of — far
      // past its 2-minute timeout plus the 60-second grace
      const stuck = await seedRun(executeQuery, {
        automationId,
        status: 'running',
        startedAt: ago(2 * 60 * 60 * 1000),
        createdAt: new Date(),
      })
      // AND (control): a run of this server that started 30 seconds ago — well
      // within its timeout, so it is still legitimately running
      const inFlight = await seedRun(executeQuery, {
        automationId,
        status: 'running',
        startedAt: ago(30 * 1000),
        createdAt: new Date(),
      })
      // AND (control): a run a PREVIOUS process created and started two hours
      // ago — the interrupted sweep's, not this one's
      const orphan = await seedRun(executeQuery, {
        automationId,
        status: 'running',
        startedAt: ago(2 * 60 * 60 * 1000),
      })

      // WHEN: the sweeps run on demand
      const response = await request.post('/api/internal/automations/reap-interrupted', {
        headers: INTERNAL_SCHEDULER_HEADERS,
      })

      // THEN: the route names each closed run under the sweep that closed it.
      expect(response.status()).toBe(200)
      expect(await response.json()).toEqual({ interrupted: [orphan], stuck: [stuck] })

      // AND: the stuck run is closed as timed-out, with the stuck error
      expect(await runRow(executeQuery, stuck)).toEqual({
        status: 'timed-out',
        error: STUCK_ERROR,
      })

      // AND: the run within its timeout is left running
      expect(await runRow(executeQuery, inFlight)).toEqual({ status: 'running', error: null })

      // AND: the previous process's run is closed as interrupted, not as stuck
      expect(await runRow(executeQuery, orphan)).toEqual({
        status: 'failed',
        error: INTERRUPTED_ERROR,
      })
    }
  )

  // ============================================================================
  // @regression test - OPTIMIZED integration confidence check
  // ============================================================================

  test(
    "APP-AUTOMATION-RETRY-053: a run swept as stuck keeps what its trigger's history level keeps: a minimal one keeps the row with its error and neither trigger data nor steps, while a full one keeps both",
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: a stock-reconcile automation whose webhook keeps minimal history
      // and whose manual trigger keeps it in full, run once for its definition
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'stock-reconcile',
            triggers: [
              { type: 'webhook', method: 'POST', history: 'minimal' },
              { type: 'manual', requiredRole: 'admin', history: 'full' },
            ],
            timeout: 120_000,
            actions: [
              {
                name: 'reconcile',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return { reconciled: 312 } }' },
              },
            ],
          },
        ],
      })
      await request.post('/api/automations/stock-reconcile/webhook', { data: {} })
      await expect.poll(async () => settledRunCount(executeQuery, 'stock-reconcile')).toBe(1)
      const automationId = await definitionIdOf(executeQuery, 'stock-reconcile')

      // AND: two runs this server lost track of two hours ago, each holding its
      // event and an earlier step
      const event = { method: 'POST', body: { warehouse: 'Lyon-2', sku: 'BX-4410' } }
      const seedStuck = async (triggerName: string) => {
        const id = await seedRun(executeQuery, {
          automationId,
          status: 'running',
          startedAt: ago(2 * 60 * 60 * 1000),
          createdAt: new Date(),
        })
        await executeQuery(
          'UPDATE system.automation_runs SET trigger_name = $1, trigger_data = $2::jsonb WHERE id = $3',
          [triggerName, JSON.stringify(event), id]
        )
        await executeQuery(
          `INSERT INTO system.automation_run_steps (run_id, action_name, step_index, status)
           VALUES ($1, 'reconcile', 0, 'success')`,
          [id]
        )
        return id
      }
      const minimal = await seedStuck('webhook')
      const full = await seedStuck('manual')

      // WHEN: the sweeps run on demand
      const response = await request.post('/api/internal/automations/reap-interrupted', {
        headers: INTERNAL_SCHEDULER_HEADERS,
      })
      expect(response.status()).toBe(200)
      const { stuck } = (await response.json()) as { stuck: string[] }
      expect([...stuck].sort()).toEqual([minimal, full].sort())

      // THEN: the minimal run is closed timed-out with its row alone
      const kept = async (id: string) => {
        const run = await executeQuery(
          'SELECT trigger_data FROM system.automation_runs WHERE id = $1',
          [id]
        )
        const steps = await executeQuery(
          'SELECT count(*)::int AS kept FROM system.automation_run_steps WHERE run_id = $1',
          [id]
        )
        return { triggerData: run.rows[0]?.trigger_data, steps: steps.rows[0]?.kept }
      }
      expect(await runRow(executeQuery, minimal)).toEqual({
        status: 'timed-out',
        error: STUCK_ERROR,
      })
      expect(await kept(minimal)).toEqual({ triggerData: null, steps: 0 })

      // AND: the full run keeps its event and its step
      expect(await runRow(executeQuery, full)).toEqual({ status: 'timed-out', error: STUCK_ERROR })
      expect(await kept(full)).toEqual({ triggerData: event, steps: 1 })
    }
  )

  test(
    'APP-AUTOMATION-STUCK-RUN-SWEEP-REGRESSION: stuck-run sweep workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      await startServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'stock-reconcile',
            trigger: { type: 'webhook', method: 'POST' },
            timeout: 120_000,
            actions: [
              {
                name: 'reconcile',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return { reconciled: 312 } }' },
              },
            ],
          },
        ],
      })
      await request.post('/api/automations/stock-reconcile/webhook', { data: {} })
      await expect.poll(async () => settledRunCount(executeQuery, 'stock-reconcile')).toBe(1)
      const automationId = await definitionIdOf(executeQuery, 'stock-reconcile')

      await test.step('APP-AUTOMATION-RETRY-043: a run left running past its timeout and a minute of grace is closed timed-out by the sweep, on demand through the trigger route', async () => {
        const stuck = await seedRun(executeQuery, {
          automationId,
          status: 'running',
          startedAt: ago(2 * 60 * 60 * 1000),
          createdAt: new Date(),
        })
        const inFlight = await seedRun(executeQuery, {
          automationId,
          status: 'running',
          startedAt: ago(30 * 1000),
          createdAt: new Date(),
        })
        const response = await request.post('/api/internal/automations/reap-interrupted', {
          headers: INTERNAL_SCHEDULER_HEADERS,
        })
        expect(response.status()).toBe(200)
        expect(await response.json()).toEqual({ interrupted: [], stuck: [stuck] })
        expect(await runRow(executeQuery, stuck)).toEqual({
          status: 'timed-out',
          error: STUCK_ERROR,
        })
        expect((await runRow(executeQuery, inFlight)).status).toBe('running')
      })

      await test.step("APP-AUTOMATION-RETRY-053: a run swept as stuck keeps what its trigger's history level keeps", async () => {
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [
              {
                name: 'stock-reconcile',
                triggers: [
                  { type: 'webhook', method: 'POST', history: 'minimal' },
                  { type: 'manual', requiredRole: 'admin', history: 'full' },
                ],
                timeout: 120_000,
                actions: [
                  {
                    name: 'reconcile',
                    type: 'code',
                    operator: 'runTypescript',
                    props: { code: 'async function execute() { return { reconciled: 312 } }' },
                  },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        await request.post('/api/automations/stock-reconcile/webhook', { data: {} })
        await expect.poll(async () => settledRunCount(executeQuery, 'stock-reconcile')).toBe(1)
        const definitionId = await definitionIdOf(executeQuery, 'stock-reconcile')
        const event = { method: 'POST', body: { warehouse: 'Lyon-2', sku: 'BX-4410' } }
        const seedStuck = async (triggerName: string) => {
          const id = await seedRun(executeQuery, {
            automationId: definitionId,
            status: 'running',
            startedAt: ago(2 * 60 * 60 * 1000),
            createdAt: new Date(),
          })
          await executeQuery(
            'UPDATE system.automation_runs SET trigger_name = $1, trigger_data = $2::jsonb WHERE id = $3',
            [triggerName, JSON.stringify(event), id]
          )
          await executeQuery(
            `INSERT INTO system.automation_run_steps (run_id, action_name, step_index, status)
             VALUES ($1, 'reconcile', 0, 'success')`,
            [id]
          )
          return id
        }
        const minimal = await seedStuck('webhook')
        const full = await seedStuck('manual')
        const swept = await request.post('/api/internal/automations/reap-interrupted', {
          headers: INTERNAL_SCHEDULER_HEADERS,
        })
        expect(swept.status()).toBe(200)
        const kept = async (id: string) => {
          const run = await executeQuery(
            'SELECT trigger_data FROM system.automation_runs WHERE id = $1',
            [id]
          )
          const steps = await executeQuery(
            'SELECT count(*)::int AS kept FROM system.automation_run_steps WHERE run_id = $1',
            [id]
          )
          return { triggerData: run.rows[0]?.trigger_data, steps: steps.rows[0]?.kept }
        }
        expect((await runRow(executeQuery, minimal)).status).toBe('timed-out')
        expect(await kept(minimal)).toEqual({ triggerData: null, steps: 0 })
        expect((await runRow(executeQuery, full)).status).toBe('timed-out')
        expect(await kept(full)).toEqual({ triggerData: event, steps: 1 })
      })
    }
  )
})
