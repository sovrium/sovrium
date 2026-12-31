/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { getLatestRunByName } from '@/specs/fixtures/automations'

/**
 * E2E Tests for step metadata read by later steps
 *
 * User Story: US-AUTOMATIONS-STEP-METADATA
 * Source: docs/user-stories/as-developer/automations/step-metadata.md
 *
 * ── What is measured ─────────────────────────────────────────────────────────
 *
 * A later step reads an earlier one under `{{steps.<name>.…}}`: the action's output, and what the
 * run knows of the step. These specs pin the three things it hands on: how long the step took
 * (`durationMs`), whether it failed (`status`), and why (`error.message`; `error.code` for an
 * `http/*` request, specified in `actions/http/request-options.spec.ts`).
 *
 * ── How a value is read back ─────────────────────────────────────────────────
 *
 * Every automation ends with a `webhook/response` whose body values are each exactly one
 * template: such a value keeps the type of what it names (a number stays a number) and a template
 * naming nothing LEAVES ITS KEY OUT. So each assertion below names the value it expects rather
 * than merely its presence.
 *
 * ── Why durations are bracketed, not compared to a constant ──────────────────
 *
 * A duration measured on a shared runner has no exact value. Each one is held
 * between a floor the step cannot beat (the endpoint's own delay) and a ceiling
 * it cannot exceed (the wall-clock time the caller waited for the whole run),
 * and a fast step in the same run is the control that the floor is about the
 * slow step and not about every step.
 */

/** How long the slow endpoint holds its answer. */
const SLOW_ENDPOINT_DELAY_MS = 1500

/** The per-request budget of the timed-out check in the loop (the schema's minimum). */
const CHECK_TIMEOUT_MS = 1000

/** The timed-out target answers well after the check gave up. */
const STALLED_ENDPOINT_DELAY_MS = 3000

/** A measured duration may round a hair under a timer's own delay. */
const TIMER_SLACK_MS = 50

test.describe('US-AUTOMATIONS-STEP-METADATA: Read how long a step took and how it ended', () => {
  test(
    'APP-AUTOMATION-STEP-METADATA-001: a later step reads how long an earlier step took, in whole milliseconds',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
    }) => {
      // GIVEN: A report endpoint that takes 1.5s to answer, a stock endpoint
      // that answers at once, and an automation calling both and answering
      // with how long each call took.
      await mockServer.seedResponse('reports/monthly', { rows: 412 }, 200, {
        delayMs: SLOW_ENDPOINT_DELAY_MS,
      })
      await mockServer.seedResponse('stock', { onHand: 37 })

      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'measure-latency',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'fetchReport',
                type: 'http',
                operator: 'get',
                props: { url: mockServer.getApiUrl('reports/monthly') },
              },
              {
                name: 'fetchStock',
                type: 'http',
                operator: 'get',
                props: { url: mockServer.getApiUrl('stock') },
              },
              {
                name: 'answer',
                type: 'webhook',
                operator: 'response',
                props: {
                  status: 200,
                  body: {
                    reportMs: '{{steps.fetchReport.durationMs}}',
                    stockMs: '{{steps.fetchStock.durationMs}}',
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const startedAt = Date.now()
      const response = await request.post('/api/automations/measure-latency/webhook', { data: {} })
      const waitedMs = Date.now() - startedAt

      // THEN: The slow call reports a whole number of milliseconds no shorter
      // than the endpoint's delay and no longer than the caller waited.
      expect(response.status()).toBe(200)
      const body = (await response.json()) as { reportMs?: unknown; stockMs?: unknown }
      expect(Number.isInteger(body.reportMs)).toBe(true)
      expect(body.reportMs as number).toBeGreaterThanOrEqual(
        SLOW_ENDPOINT_DELAY_MS - TIMER_SLACK_MS
      )
      expect(body.reportMs as number).toBeLessThanOrEqual(waitedMs)

      // AND (control): the call that answered at once reports a short duration,
      // so the figure above belongs to the slow step and not to the run.
      expect(Number.isInteger(body.stockMs)).toBe(true)
      expect(body.stockMs as number).toBeGreaterThanOrEqual(0)
      expect(body.stockMs as number).toBeLessThan(SLOW_ENDPOINT_DELAY_MS)
    }
  )

  test(
    'APP-AUTOMATION-STEP-METADATA-002: a later step reads completed or failed, including for a failure the run went past',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
      executeQuery,
    }) => {
      // GIVEN: A partner status page that is down (503), a catalog endpoint that
      // works, and an automation that pings the partner without stopping on its
      // failure, then fetches the catalog and answers with how each step ended.
      await mockServer.seedResponse('partner/status', { error: 'maintenance' }, 503)
      await mockServer.seedResponse('catalog', { items: ['Desk lamp', 'Office chair'] })

      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'sync-catalog',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'pingPartner',
                type: 'http',
                operator: 'get',
                continueOnError: true,
                props: { url: mockServer.getApiUrl('partner/status') },
              },
              {
                name: 'fetchCatalog',
                type: 'http',
                operator: 'get',
                props: { url: mockServer.getApiUrl('catalog') },
              },
              {
                name: 'answer',
                type: 'webhook',
                operator: 'response',
                props: {
                  status: 200,
                  body: {
                    partner: '{{steps.pingPartner.status}}',
                    catalog: '{{steps.fetchCatalog.status}}',
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const response = await request.post('/api/automations/sync-catalog/webhook', { data: {} })

      // THEN: The later step reads the words the run history uses for each step.
      expect(response.status()).toBe(200)
      expect(await response.json()).toEqual({ partner: 'failed', catalog: 'completed' })

      // AND: The tolerated failure is the one the run recorded, so `failed` is
      // about the step and not a fixed word.
      const run = await getLatestRunByName(executeQuery, 'sync-catalog')
      expect(run.status).toBe('completed-with-errors')
    }
  )

  test(
    'APP-AUTOMATION-STEP-METADATA-003: a later step reads the error text of a failed step that put nothing in its output',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startAuthenticatedServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A code step that charges a card and throws when the monthly quota
      // is spent — a failure that leaves no output — followed by a step that
      // answers with what went wrong.
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'charge-subscription',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'chargeCard',
                type: 'code',
                operator: 'runTypescript',
                continueOnError: true,
                props: {
                  code: "async function execute(context: CodeContext) { if (context.inputData.plan === 'team') { throw new Error('Quota exceeded for May: 50 of 50 charges used') } return { charged: true } }",
                  inputData: { plan: '{{trigger.data.plan}}' },
                },
              },
              {
                name: 'answer',
                type: 'webhook',
                operator: 'response',
                props: {
                  status: 200,
                  body: {
                    outcome: '{{steps.chargeCard.status}}',
                    reason: '{{steps.chargeCard.error.message}}',
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation runs for a plan whose quota is spent
      const failed = await request.post('/api/automations/charge-subscription/webhook', {
        data: { plan: 'team' },
      })

      // THEN: The later step reads the thrown message.
      expect(failed.status()).toBe(200)
      const failedBody = (await failed.json()) as { outcome?: unknown; reason?: unknown }
      expect(failedBody.outcome).toBe('failed')
      expect(failedBody.reason).toContain('Quota exceeded for May: 50 of 50 charges used')

      // AND (control): when the same step succeeds there is no error to read,
      // so the key is left out of the answer.
      const charged = await request.post('/api/automations/charge-subscription/webhook', {
        data: { plan: 'solo' },
      })
      expect(charged.status()).toBe(200)
      const chargedBody = (await charged.json()) as Record<string, unknown>
      expect(chargedBody['outcome']).toBe('completed')
      expect(chargedBody).not.toHaveProperty('reason')
    }
  )

  test(
    'APP-AUTOMATION-STEP-METADATA-004: the output keys of a step are never overwritten by the metadata',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startAuthenticatedServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A code step whose own output names a `status` (the shipment's)
      // and an `error` (the carrier's remark), and a step answering with both
      // beside the step's duration.
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'ship-order',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'ship',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: "async function execute(context: CodeContext) { return { status: 'shipped', error: 'address line 2 ignored', tracking: 'FR' + context.inputData.order } }",
                  inputData: { order: '{{trigger.data.order}}' },
                },
              },
              {
                name: 'answer',
                type: 'webhook',
                operator: 'response',
                props: {
                  status: 200,
                  body: {
                    shipment: '{{steps.ship.status}}',
                    remark: '{{steps.ship.error}}',
                    tracking: '{{steps.ship.tracking}}',
                    tookMs: '{{steps.ship.durationMs}}',
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const response = await request.post('/api/automations/ship-order/webhook', {
        data: { order: '20261009-0042' },
      })

      // THEN: The step's own keys read what the step returned — the metadata
      // never replaces a key the action named.
      expect(response.status()).toBe(200)
      const body = (await response.json()) as Record<string, unknown>
      expect(body['shipment']).toBe('shipped')
      expect(body['remark']).toBe('address line 2 ignored')
      expect(body['tracking']).toBe('FR20261009-0042')

      // AND: A key the output did not name is still filled in, so the step is
      // not simply left without metadata.
      expect(Number.isInteger(body['tookMs'])).toBe(true)
    }
  )

  test(
    'APP-AUTOMATION-STEP-METADATA-005: inside a loop, the steps after a check read its duration, status, HTTP status and failure code',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
      executeQuery,
    }) => {
      // GIVEN: Three monitored targets — a healthy one, one answering 503, and
      // one that stalls past the check's 1s budget — and an automation that
      // checks each in a loop and records one row per check.
      await mockServer.seedResponse('shop/health', { ok: true })
      await mockServer.seedResponse('billing/health', { ok: false }, 503)
      await mockServer.seedResponse('search/health', { ok: true }, 200, {
        delayMs: STALLED_ENDPOINT_DELAY_MS,
      })
      const targets = [
        { label: 'shop', url: mockServer.getApiUrl('shop/health') },
        { label: 'billing', url: mockServer.getApiUrl('billing/health') },
        { label: 'search', url: mockServer.getApiUrl('search/health') },
      ]

      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'checks',
            fields: [
              { id: 1, name: 'target', type: 'single-line-text' },
              { id: 2, name: 'latency_ms', type: 'integer' },
              { id: 3, name: 'outcome', type: 'single-line-text' },
              { id: 4, name: 'http_status', type: 'single-line-text' },
              { id: 5, name: 'failure', type: 'single-line-text' },
            ],
          },
        ],
        automations: [
          {
            name: 'uptime-sweep',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'eachTarget',
                type: 'loop',
                operator: 'each',
                props: {
                  items: '{{trigger.data.targets}}',
                  actions: [
                    {
                      name: 'check',
                      type: 'http',
                      operator: 'get',
                      continueOnError: true,
                      props: { url: '{{loop.item.url}}', timeout: CHECK_TIMEOUT_MS },
                    },
                    {
                      name: 'recordCheck',
                      type: 'record',
                      operator: 'create',
                      props: {
                        table: 'checks',
                        data: {
                          target: '{{loop.item.label}}',
                          latency_ms: '{{steps.check.durationMs}}',
                          outcome: '{{steps.check.status}}',
                          http_status: '{{steps.check.response.status}}',
                          failure: '{{steps.check.error.code}}',
                        },
                      },
                    },
                  ],
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The sweep runs over the three targets
      const response = await request.post('/api/automations/uptime-sweep/webhook', {
        data: { targets },
      })
      expect(response.status()).toBe(200)

      // THEN: One row per target, each holding what its own check measured.
      const result = await executeQuery(
        'SELECT target, latency_ms, outcome, http_status, failure FROM checks ORDER BY target'
      )
      const rows = result.rows as {
        target: string
        latency_ms: number | string | null
        outcome: string | null
        http_status: string | null
        failure: string | null
      }[]
      expect(rows.map((row) => row.target)).toEqual(['billing', 'search', 'shop'])
      const byTarget = Object.fromEntries(rows.map((row) => [row.target, row]))

      // The healthy target: completed, 200, no failure, answered quickly.
      expect(byTarget['shop']?.outcome).toBe('completed')
      expect(byTarget['shop']?.http_status).toBe('200')
      expect(byTarget['shop']?.failure ?? '').toBe('')
      expect(Number(byTarget['shop']?.latency_ms)).toBeLessThan(CHECK_TIMEOUT_MS)

      // The 503 target: failed, its status kept, classified as an HTTP failure.
      expect(byTarget['billing']?.outcome).toBe('failed')
      expect(byTarget['billing']?.http_status).toBe('503')
      expect(byTarget['billing']?.failure).toBe('http')

      // The stalled target: failed on its budget, with no status to record —
      // and the latency reached the budget, so a slow target is visibly slow.
      expect(byTarget['search']?.outcome).toBe('failed')
      expect(byTarget['search']?.http_status ?? '').toBe('')
      expect(byTarget['search']?.failure).toBe('timeout')
      expect(Number(byTarget['search']?.latency_ms)).toBeGreaterThanOrEqual(
        CHECK_TIMEOUT_MS - TIMER_SLACK_MS
      )
      expect(Number(byTarget['search']?.latency_ms)).toBeLessThan(STALLED_ENDPOINT_DELAY_MS)
    }
  )

  test(
    'APP-AUTOMATION-STEP-METADATA-006: the run history records how long each step took',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
      executeQuery,
    }) => {
      // GIVEN: An automation that downloads a slow export, then reads a quick
      // status endpoint.
      await mockServer.seedResponse('exports/latest', { file: 'export-2026-10.csv' }, 200, {
        delayMs: SLOW_ENDPOINT_DELAY_MS,
      })
      await mockServer.seedResponse('exports/status', { ready: true })

      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'pull-export',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'downloadExport',
                type: 'http',
                operator: 'get',
                props: { url: mockServer.getApiUrl('exports/latest') },
              },
              {
                name: 'readStatus',
                type: 'http',
                operator: 'get',
                props: { url: mockServer.getApiUrl('exports/status') },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation runs and its run is opened in the run history
      expect(
        (await request.post('/api/automations/pull-export/webhook', { data: {} })).status()
      ).toBe(200)
      const run = await getLatestRunByName(executeQuery, 'pull-export')
      const detail = (await (await request.get(`/api/automations/runs/${run.id}`)).json()) as {
        steps: readonly { name: string; durationMs: number | null }[]
      }

      // THEN: Each step carries its own duration — the slow download at least
      // the endpoint's delay, the quick read well under it.
      const download = detail.steps.find((step) => step.name === 'downloadExport')
      const status = detail.steps.find((step) => step.name === 'readStatus')
      expect(Number.isInteger(download?.durationMs)).toBe(true)
      expect(download?.durationMs as number).toBeGreaterThanOrEqual(
        SLOW_ENDPOINT_DELAY_MS - TIMER_SLACK_MS
      )
      expect(Number.isInteger(status?.durationMs)).toBe(true)
      expect(status?.durationMs as number).toBeLessThan(SLOW_ENDPOINT_DELAY_MS)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTOMATION-STEP-METADATA-REGRESSION: a monitor loop records the latency and outcome of each target, and the run history shows each step duration',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
      executeQuery,
    }) => {
      await mockServer.seedResponse('shop/health', { ok: true })
      await mockServer.seedResponse('billing/health', { ok: false }, 503)
      await mockServer.seedResponse('search/health', { ok: true }, 200, {
        delayMs: STALLED_ENDPOINT_DELAY_MS,
      })
      await mockServer.seedResponse('reports/monthly', { rows: 412 }, 200, {
        delayMs: SLOW_ENDPOINT_DELAY_MS,
      })

      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'checks',
            fields: [
              { id: 1, name: 'target', type: 'single-line-text' },
              { id: 2, name: 'latency_ms', type: 'integer' },
              { id: 3, name: 'outcome', type: 'single-line-text' },
              { id: 4, name: 'http_status', type: 'single-line-text' },
              { id: 5, name: 'failure', type: 'single-line-text' },
            ],
          },
        ],
        automations: [
          {
            name: 'measure-and-report',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'fetchReport',
                type: 'http',
                operator: 'get',
                props: { url: mockServer.getApiUrl('reports/monthly') },
              },
              {
                name: 'chargeCard',
                type: 'code',
                operator: 'runTypescript',
                continueOnError: true,
                props: {
                  code: "async function execute(context: CodeContext) { throw new Error('Quota exceeded for May: 50 of 50 charges used') }",
                },
              },
              {
                name: 'ship',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: "async function execute(context: CodeContext) { return { status: 'shipped' } }",
                },
              },
              {
                name: 'answer',
                type: 'webhook',
                operator: 'response',
                props: {
                  status: 200,
                  body: {
                    reportMs: '{{steps.fetchReport.durationMs}}',
                    report: '{{steps.fetchReport.status}}',
                    charge: '{{steps.chargeCard.status}}',
                    reason: '{{steps.chargeCard.error.message}}',
                    shipment: '{{steps.ship.status}}',
                    shipMs: '{{steps.ship.durationMs}}',
                  },
                },
              },
            ],
          },
          {
            name: 'uptime-sweep',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'eachTarget',
                type: 'loop',
                operator: 'each',
                props: {
                  items: '{{trigger.data.targets}}',
                  actions: [
                    {
                      name: 'check',
                      type: 'http',
                      operator: 'get',
                      continueOnError: true,
                      props: { url: '{{loop.item.url}}', timeout: CHECK_TIMEOUT_MS },
                    },
                    {
                      name: 'recordCheck',
                      type: 'record',
                      operator: 'create',
                      props: {
                        table: 'checks',
                        data: {
                          target: '{{loop.item.label}}',
                          latency_ms: '{{steps.check.durationMs}}',
                          outcome: '{{steps.check.status}}',
                          http_status: '{{steps.check.response.status}}',
                          failure: '{{steps.check.error.code}}',
                        },
                      },
                    },
                  ],
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      const answered: { body: Record<string, unknown> } = { body: {} }

      await test.step('APP-AUTOMATION-STEP-METADATA-001: a later step reads how long an earlier step took', async () => {
        const startedAt = Date.now()
        const response = await request.post('/api/automations/measure-and-report/webhook', {
          data: {},
        })
        const waitedMs = Date.now() - startedAt
        expect(response.status()).toBe(200)
        const body = (await response.json()) as Record<string, unknown>
        expect(Number.isInteger(body['reportMs'])).toBe(true)
        expect(body['reportMs'] as number).toBeGreaterThanOrEqual(
          SLOW_ENDPOINT_DELAY_MS - TIMER_SLACK_MS
        )
        expect(body['reportMs'] as number).toBeLessThanOrEqual(waitedMs)
        answered.body = body
      })

      await test.step('APP-AUTOMATION-STEP-METADATA-002: a later step reads completed or failed', async () => {
        expect(answered.body['report']).toBe('completed')
        expect(answered.body['charge']).toBe('failed')
      })

      await test.step('APP-AUTOMATION-STEP-METADATA-003: a later step reads the error text of a failed step', async () => {
        expect(answered.body['reason']).toContain('Quota exceeded for May: 50 of 50 charges used')
      })

      await test.step('APP-AUTOMATION-STEP-METADATA-004: the output keys of a step are never overwritten', async () => {
        expect(answered.body['shipment']).toBe('shipped')
        expect(Number.isInteger(answered.body['shipMs'])).toBe(true)
      })

      await test.step('APP-AUTOMATION-STEP-METADATA-005: inside a loop, the steps after a check read its metadata', async () => {
        const targets = [
          { label: 'shop', url: mockServer.getApiUrl('shop/health') },
          { label: 'billing', url: mockServer.getApiUrl('billing/health') },
          { label: 'search', url: mockServer.getApiUrl('search/health') },
        ]
        const response = await request.post('/api/automations/uptime-sweep/webhook', {
          data: { targets },
        })
        expect(response.status()).toBe(200)
        const result = await executeQuery(
          'SELECT target, outcome, http_status, failure FROM checks ORDER BY target'
        )
        expect(
          (
            result.rows as {
              target: string
              outcome: string | null
              http_status: string | null
              failure: string | null
            }[]
          ).map((row) => [row.target, row.outcome, row.http_status ?? '', row.failure ?? ''])
        ).toEqual([
          ['billing', 'failed', '503', 'http'],
          ['search', 'failed', '', 'timeout'],
          ['shop', 'completed', '200', ''],
        ])
      })

      await test.step('APP-AUTOMATION-STEP-METADATA-006: the run history records how long each step took', async () => {
        const run = await getLatestRunByName(executeQuery, 'measure-and-report')
        const detail = (await (await request.get(`/api/automations/runs/${run.id}`)).json()) as {
          steps: readonly { name: string; durationMs: number | null }[]
        }
        const report = detail.steps.find((step) => step.name === 'fetchReport')
        expect(report?.durationMs as number).toBeGreaterThanOrEqual(
          SLOW_ENDPOINT_DELAY_MS - TIMER_SLACK_MS
        )
      })
    }
  )
})
