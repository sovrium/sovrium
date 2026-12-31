/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  countRunsByName,
  expect,
  getLatestRunByName,
  test,
  findAutomationRunsByName,
} from '@/specs/fixtures'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Automation Timeout Handling
 *
 * User Story: US-AUTOMATIONS-RETRY-AND-FAILURE-004
 * Source: docs/user-stories/as-developer/automations/retry-and-failure.md
 *
 * Timeouts prevent runaway automations from consuming resources indefinitely.
 * Both automation-level and per-action timeouts are supported. An automation
 * with no `timeout` gets a default (fifteen minutes, overridable by the
 * operator with `SOVRIUM_AUTOMATION_DEFAULT_TIMEOUT_MS`), and the timeout
 * counts only active execution: a run is timed from the moment it leaves the
 * concurrency queue, not from its trigger.
 */

/** One run as `GET /api/automations/:name/runs` lists it. */
interface ListedRun {
  readonly id: string
  readonly status: string
  readonly startedAt: string | null
  readonly completedAt: string | null
  readonly durationMs: number | null
  readonly error: string | null
  readonly steps: ReadonlyArray<{
    readonly name: string
    readonly status: string
    readonly output?: unknown
  }>
}

/** The runs of `name`, newest first. */
async function listRuns(request: APIRequestContext, name: string): Promise<readonly ListedRun[]> {
  const response = await request.get(`/api/automations/${name}/runs`)
  expect(response.status()).toBe(200)
  return (await response.json()) as readonly ListedRun[]
}

/** A monthly ledger close that legitimately takes most of an hour. */
const ledgerClose = (timeout: number) =>
  ({
    name: 'test-app',
    automations: [
      {
        name: 'monthly-ledger-close',
        trigger: { type: 'cron', expression: '0 2 1 * *', timezone: 'UTC' },
        timeout,
        actions: [
          {
            name: 'close_period',
            type: 'code',
            operator: 'runTypescript',
            props: { code: 'async function execute() { return { closed: true } }' },
          },
        ],
      },
    ],
  }) as const

test.describe('US-AUTOMATIONS-RETRY-AND-FAILURE-004: Timeout Handling', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  test(
    'APP-AUTOMATION-RETRY-006: automation with timeout config is terminated when execution exceeds the configured duration',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: An automation with a 5-second timeout and an action that takes 10 seconds
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'slow-automation',
            trigger: { type: 'webhook', method: 'POST' },
            timeout: 5000,
            actions: [
              {
                name: 'slow_step',
                type: 'delay',
                operator: 'wait',
                props: { duration: '10s' },
              },
              {
                name: 'never_reached',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return { reached: true } }' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered
      const res = await request.post('/api/automations/slow-automation/webhook', {
        data: {},
      })
      expect(res.ok()).toBeTruthy()

      // Wait for timeout to fire
      await new Promise((resolve) => setTimeout(resolve, 7000))

      // THEN: The run is marked as timed-out
      const runsRes = await request.get('/api/automations/slow-automation/runs')
      const runs = await runsRes.json()
      expect(runs[0].status).toBe('timed-out')

      // AND: The timed-out run is persisted to the database
      expect(await countRunsByName(executeQuery, 'slow-automation')).toBe(1)
      const persisted = await getLatestRunByName(executeQuery, 'slow-automation')
      expect(persisted.status).toBe('timed-out')
    }
  )

  test(
    'APP-AUTOMATION-RETRY-007: per-action timeout terminates only that action and retry/continueOnError applies normally',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation with a per-action timeout and continueOnError
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'results',
            fields: [{ id: 1, name: 'step', type: 'single-line-text' }],
          },
        ],
        automations: [
          {
            name: 'action-timeout',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'fast_step',
                type: 'record',
                operator: 'create',
                props: { table: 'results', data: { step: 'first' } },
              },
              {
                name: 'slow_step',
                type: 'delay',
                operator: 'wait',
                timeout: 2000,
                continueOnError: true,
                props: { duration: '10s' },
              },
              {
                name: 'after_timeout',
                type: 'record',
                operator: 'create',
                props: { table: 'results', data: { step: 'third' } },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation triggers
      const res = await request.post('/api/automations/action-timeout/webhook', {
        data: {},
      })
      expect(res.ok()).toBeTruthy()

      // Wait for action timeout + subsequent actions
      await new Promise((resolve) => setTimeout(resolve, 5000))

      // THEN: The slow step timed out but the third step still executed (continueOnError)
      const resultsRes = await request.get('/api/tables/results/records')
      const results = await resultsRes.json()
      const steps = results.records.map((r: { fields: { step: string } }) => r.fields.step)
      expect(steps).toContain('first')
      expect(steps).toContain('third')
    }
  )

  test(
    'APP-AUTOMATION-RETRY-008: timed-out runs are queryable via runs API with status timed-out and duration recorded',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: An automation that will time out
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'timeout-check',
            trigger: { type: 'webhook', method: 'POST' },
            timeout: 3000,
            actions: [
              {
                name: 'block',
                type: 'delay',
                operator: 'wait',
                props: { duration: '10s' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation triggers and times out
      await request.post('/api/automations/timeout-check/webhook', { data: {} })
      await new Promise((resolve) => setTimeout(resolve, 5000))

      // THEN: Runs API shows the run with status "timed-out" and duration >= 3000ms
      const runsRes = await request.get('/api/automations/timeout-check/runs')
      const runs = await runsRes.json()
      expect(runs).toHaveLength(1)
      expect(runs[0].status).toBe('timed-out')
      expect(runs[0].durationMs).toBeGreaterThanOrEqual(3000)

      // AND: The DB row reflects the timed-out status and duration
      const persisted = await getLatestRunByName(executeQuery, 'timeout-check')
      expect(persisted.status).toBe('timed-out')
      expect(persisted.durationMs).not.toBeNull()
      expect(persisted.durationMs ?? 0).toBeGreaterThanOrEqual(3000)
    }
  )

  test(
    'APP-AUTOMATION-RETRY-040: with no timeout set, a run that exceeds the default timeout ends timed-out',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: an automation with NO `timeout`, whose only step waits 6 seconds,
      // on an instance whose operator lowered the default to 2 seconds
      await startServerWithSchema(
        {
          name: 'test-app',
          automations: [
            {
              name: 'nightly-export',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'wait_for_warehouse',
                  type: 'delay',
                  operator: 'wait',
                  props: { duration: '6s' },
                },
              ],
            },
          ],
        },
        { env: { SOVRIUM_AUTOMATION_DEFAULT_TIMEOUT_MS: '2000' } }
      )

      // WHEN: the automation is triggered
      const response = await request.post('/api/automations/nightly-export/webhook', { data: {} })
      expect(response.ok()).toBeTruthy()

      // THEN: the run ends `timed-out` after the 2-second default, not `completed` after the
      // 6-second wait.
      await expect
        .poll(
          async () => (await findAutomationRunsByName(executeQuery, 'nightly-export'))[0]?.status,
          {
            timeout: 15_000,
          }
        )
        .not.toBe('running')
      const persisted = await getLatestRunByName(executeQuery, 'nightly-export')
      expect(persisted.status).toBe('timed-out')

      // AND: it was cut at the default, well before the step would have ended
      expect(persisted.durationMs ?? 0).toBeGreaterThanOrEqual(2000)
      expect(persisted.durationMs ?? Infinity).toBeLessThan(5000)
    }
  )

  test(
    'APP-AUTOMATION-RETRY-041: a timed-out run keeps the steps that completed before the timeout, and lists the remaining actions as skipped',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: an order-sync automation with a 3-second timeout: it records the
      // order, prices it, then waits on a slow carrier API (10 s) before it
      // would notify the customer
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: [{ id: 1, name: 'reference', type: 'single-line-text' }],
          },
        ],
        automations: [
          {
            name: 'order-sync',
            trigger: { type: 'webhook', method: 'POST' },
            timeout: 3000,
            actions: [
              {
                name: 'record_order',
                type: 'record',
                operator: 'create',
                props: { table: 'orders', data: { reference: 'ORD-2026-0417' } },
              },
              {
                name: 'price_order',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return { totalCents: 12_900 } }' },
              },
              {
                name: 'wait_for_carrier',
                type: 'delay',
                operator: 'wait',
                props: { duration: '10s' },
              },
              {
                name: 'notify_customer',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return { notified: true } }' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: the automation is triggered and the carrier wait outlasts the timeout
      await request.post('/api/automations/order-sync/webhook', { data: {} })
      await expect
        .poll(async () => (await listRuns(request, 'order-sync'))[0]?.status, { timeout: 10_000 })
        .toBe('timed-out')

      // THEN: the run's history still holds the two steps that finished, in order, with their
      // output.
      const [run] = await listRuns(request, 'order-sync')
      expect(run?.steps.map((step) => step.name)).toEqual([
        'record_order',
        'price_order',
        'wait_for_carrier',
        'notify_customer',
      ])
      expect(run?.steps[0]?.status).toBe('completed')
      expect(run?.steps[1]?.status).toBe('completed')
      expect(run?.steps[1]?.output).toMatchObject({ totalCents: 12_900 })

      // AND: the step the timeout cut off, and the one never reached, are
      // listed as skipped
      expect(run?.steps[2]?.status).toBe('skipped')
      expect(run?.steps[3]?.status).toBe('skipped')
    }
  )

  test(
    'APP-AUTOMATION-RETRY-042: timeout 3600000 is accepted and 3600001 is refused',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a monthly ledger close that legitimately takes most of an hour

      // WHEN / THEN: one hour exactly is accepted.
      await expect(startServerWithSchema(ledgerClose(3_600_000))).resolves.not.toThrow()

      // WHEN / THEN: one millisecond more is refused at boot
      await expect(startServerWithSchema(ledgerClose(3_600_001))).rejects.toThrow(
        /between 1000 and 3600000/
      )
    }
  )

  test(
    "APP-AUTOMATION-RETRY-044: a run's duration excludes the time it waited in the queue",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: an invoice-render automation that runs one at a time
      // (concurrency 1) and takes 3 seconds per invoice
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'render-invoice',
            trigger: { type: 'webhook', method: 'POST', respondImmediately: true },
            concurrency: { limit: 1 },
            timeout: 30_000,
            actions: [
              {
                name: 'render_pdf',
                type: 'delay',
                operator: 'wait',
                props: { duration: '3s' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: two invoices are triggered back to back, so the second waits in
      // the queue for the first one's 3 seconds (the webhook answers at once)
      const triggeredAt = Date.now()
      const responses = await Promise.all(
        ['F-1041', 'F-1042'].map((invoice) =>
          request.post('/api/automations/render-invoice/webhook', { data: { invoice } })
        )
      )
      for (const response of responses) expect(response.ok()).toBeTruthy()
      await expect
        .poll(
          async () =>
            (await listRuns(request, 'render-invoice')).filter((run) => run.status === 'completed')
              .length,
          { timeout: 20_000 }
        )
        .toBe(2)

      // Order the two runs by when they finished: the first to finish ran first
      const [first, second] = [...(await listRuns(request, 'render-invoice'))].sort(
        (a, b) => Date.parse(a.completedAt ?? '') - Date.parse(b.completedAt ?? '')
      )
      const secondStarted = Date.parse(second?.startedAt ?? '')
      const secondCompleted = Date.parse(second?.completedAt ?? '')

      // THEN: the second run started when it left the queue — at or after the first one
      // completed.
      expect(secondStarted).toBeGreaterThanOrEqual(Date.parse(first?.completedAt ?? '') - 100)

      // AND: its duration is its own 3 seconds of work, not the ~6 seconds
      // that elapsed between its trigger and its completion
      expect(secondCompleted - triggeredAt).toBeGreaterThanOrEqual(5500)
      expect(second?.durationMs ?? Infinity).toBeGreaterThanOrEqual(3000)
      expect(second?.durationMs ?? Infinity).toBeLessThan(4500)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-TIMEOUT-REGRESSION: timeout handling workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // One instance, the default lowered to 2 seconds by the operator. Every
      // automation but `default-flow` sets its own timeout, so the default
      // reaches only that one.
      const webhook = { type: 'webhook', method: 'POST' } as const
      const app = (ledgerTimeout: number) =>
        ({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'orders',
              fields: [{ id: 1, name: 'reference', type: 'single-line-text' }],
            },
          ],
          automations: [
            {
              name: 'timeout-flow',
              trigger: webhook,
              timeout: 3000,
              actions: [
                { name: 'slow', type: 'delay', operator: 'wait', props: { duration: '10s' } },
              ],
            },
            {
              name: 'default-flow',
              trigger: webhook,
              actions: [
                { name: 'slow', type: 'delay', operator: 'wait', props: { duration: '6s' } },
              ],
            },
            {
              name: 'order-sync',
              trigger: webhook,
              timeout: 3000,
              actions: [
                {
                  name: 'record_order',
                  type: 'record',
                  operator: 'create',
                  props: { table: 'orders', data: { reference: 'ORD-2026-0417' } },
                },
                {
                  name: 'wait_for_carrier',
                  type: 'delay',
                  operator: 'wait',
                  props: { duration: '10s' },
                },
                {
                  name: 'notify_customer',
                  type: 'code',
                  operator: 'runTypescript',
                  props: { code: 'async function execute() { return { notified: true } }' },
                },
              ],
            },
            {
              name: 'monthly-ledger-close',
              trigger: webhook,
              timeout: ledgerTimeout,
              actions: [
                {
                  name: 'close_period',
                  type: 'code',
                  operator: 'runTypescript',
                  props: { code: 'async function execute() { return { closed: true } }' },
                },
              ],
            },
            {
              name: 'render-invoice',
              trigger: { ...webhook, respondImmediately: true },
              concurrency: { limit: 1 },
              timeout: 30_000,
              actions: [
                {
                  name: 'render_pdf',
                  type: 'delay',
                  operator: 'wait',
                  props: { duration: '3s' },
                },
              ],
            },
          ],
        }) as const
      await startServerWithSchema(app(3_600_000), {
        env: { SOVRIUM_AUTOMATION_DEFAULT_TIMEOUT_MS: '2000' },
      })
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-RETRY-006: automation-level timeout', async () => {
        await request.post('/api/automations/timeout-flow/webhook', { data: {} })
        await expect
          .poll(async () => (await listRuns(request, 'timeout-flow'))[0]?.status, {
            timeout: 10_000,
          })
          .toBe('timed-out')
      })

      await test.step('APP-AUTOMATION-RETRY-007: per-action timeout', async () => {
        // Covered in @spec test
      })

      await test.step('APP-AUTOMATION-RETRY-008: timed-out status in runs API', async () => {
        const [run] = await listRuns(request, 'timeout-flow')
        expect(run?.durationMs).toBeGreaterThanOrEqual(3000)
      })

      await test.step('APP-AUTOMATION-RETRY-040: with no timeout set, a run that exceeds the default timeout ends timed-out', async () => {
        await request.post('/api/automations/default-flow/webhook', { data: {} })
        await expect
          .poll(
            async () => (await findAutomationRunsByName(executeQuery, 'default-flow'))[0]?.status,
            {
              timeout: 15_000,
            }
          )
          .not.toBe('running')
        const persisted = await getLatestRunByName(executeQuery, 'default-flow')
        expect(persisted.status).toBe('timed-out')
        expect(persisted.durationMs ?? Infinity).toBeLessThan(5000)
      })

      await test.step('APP-AUTOMATION-RETRY-041: a timed-out run keeps the steps that completed before the timeout, and lists the remaining actions as skipped', async () => {
        await request.post('/api/automations/order-sync/webhook', { data: {} })
        await expect
          .poll(async () => (await listRuns(request, 'order-sync'))[0]?.status, {
            timeout: 10_000,
          })
          .toBe('timed-out')
        const [run] = await listRuns(request, 'order-sync')
        expect(run?.steps.map((step) => [step.name, step.status])).toEqual([
          ['record_order', 'completed'],
          ['wait_for_carrier', 'skipped'],
          ['notify_customer', 'skipped'],
        ])
      })

      await test.step("APP-AUTOMATION-RETRY-044: a run's duration excludes the time it waited in the queue", async () => {
        await Promise.all(
          ['F-1041', 'F-1042'].map((invoice) =>
            request.post('/api/automations/render-invoice/webhook', { data: { invoice } })
          )
        )
        await expect
          .poll(
            async () =>
              (await listRuns(request, 'render-invoice')).filter(
                (run) => run.status === 'completed'
              ).length,
            { timeout: 20_000 }
          )
          .toBe(2)
        const [first, second] = [...(await listRuns(request, 'render-invoice'))].sort(
          (a, b) => Date.parse(a.completedAt ?? '') - Date.parse(b.completedAt ?? '')
        )
        expect(Date.parse(second?.startedAt ?? '')).toBeGreaterThanOrEqual(
          Date.parse(first?.completedAt ?? '') - 100
        )
        expect(second?.durationMs ?? Infinity).toBeLessThan(4500)
      })

      await test.step('APP-AUTOMATION-RETRY-042: timeout 3600000 is accepted and 3600001 is refused', async () => {
        // 3600000 was accepted: this instance booted with it on
        // `monthly-ledger-close`. One millisecond more refuses the next boot.
        await request.post('/api/automations/monthly-ledger-close/webhook', { data: {} })
        await expect
          .poll(async () => (await listRuns(request, 'monthly-ledger-close'))[0]?.status)
          .toBe('completed')
        await expect(startServerWithSchema(app(3_600_001))).rejects.toThrow(
          /between 1000 and 3600000/
        )
      })
    }
  )
})
