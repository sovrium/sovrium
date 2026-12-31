/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures'
import { findAutomationRunsByName, respondWithStepOutput } from '@/specs/fixtures/automations'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E specs for the `record/aggregate` automation action.
 *
 * Source story: docs/user-stories/as-developer/automations/actions/record/aggregate.md
 *
 * Validates: US-AUTOMATIONS-ACTIONS-RECORD-AGGREGATE
 *
 * The story behind it: a monitoring rollup that, every quarter hour, needs the request count and
 * the 95th percentile of response times per route over the last day. The aggregate answers it in
 * one database statement, where a code step would pull every row into JavaScript to sort them.
 * Each run is started by a webhook whose last step answers with the aggregate's output.
 */

test.use({ serverMode: 'inprocess' })

/** The monitoring app: one row per answered request. */
const transactionsTable = {
  id: 1,
  name: 'transactions',
  fields: [
    { id: 1, name: 'name', type: 'single-line-text' as const },
    { id: 2, name: 'duration_ms', type: 'number' as const },
    { id: 3, name: 'received_at', type: 'datetime' as const },
    { id: 4, name: 'outcome', type: 'single-line-text' as const },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

/** One webhook automation per `[name, props]`, answering with the aggregate's output. */
const monitoringApp = (
  automations: readonly (readonly [string, Readonly<Record<string, unknown>>])[]
) => ({
  name: 'monitoring',
  tables: [transactionsTable],
  automations: automations.map(([name, props]) => ({
    name,
    trigger: { type: 'webhook' as const, method: 'POST' as const },
    actions: [
      { name: 'rollup', type: 'record' as const, operator: 'aggregate' as const, props },
      respondWithStepOutput('{{steps.rollup}}'),
    ],
  })),
})

/** The rollups the specs run. */
const ROLLUPS = monitoringApp([
  [
    'route-latency',
    {
      table: 'transactions',
      filter: {
        conditions: [
          { field: 'received_at', operator: 'greaterThanOrEqual', value: '2026-10-22T12:00:00Z' },
        ],
      },
      groupBy: 'name',
      aggregations: [
        { field: 'duration_ms', op: 'count' },
        { field: 'duration_ms', op: 'avg' },
        { field: 'duration_ms', op: 'p95' },
        { field: 'duration_ms', op: 'max' },
      ],
    },
  ],
  [
    'error-total',
    {
      table: 'transactions',
      filter: { conditions: [{ field: 'outcome', operator: 'equals', value: 'error' }] },
      aggregations: [
        { field: 'duration_ms', op: 'count' },
        { field: 'duration_ms', op: 'sum' },
        { field: 'duration_ms', op: 'p50' },
      ],
    },
  ],
  [
    'per-request',
    {
      table: 'transactions',
      groupBy: 'outcome',
      aggregations: [{ field: 'duration_ms', op: 'count' }],
    },
  ],
])

/** Insert one transaction with SQL. */
const insertTransaction = async (
  executeQuery: ExecuteQueryFn,
  row: {
    readonly name: string
    readonly ms: number
    readonly at: string
    readonly outcome?: string
  }
): Promise<void> => {
  await executeQuery(
    `INSERT INTO transactions (name, duration_ms, received_at, outcome) VALUES ($1, $2, $3, $4)`,
    [row.name, row.ms, row.at, row.outcome ?? 'ok']
  )
}

/** Start a rollup; answers the aggregate step's output. */
const runRollup = async (
  request: APIRequestContext,
  automation: string
): Promise<{ readonly status: number; readonly output: Record<string, unknown> }> => {
  const response = await request.post(`/api/automations/${automation}/webhook`, { data: {} })
  const body = (await response.json()) as { readonly output?: Record<string, unknown> }
  return { status: response.status(), output: body.output ?? {} }
}

/**
 * A billing app whose invoices table has fields sharing names with the
 * aggregate's output keys, and one rollup grouping its amounts by `groupBy`.
 */
const billingApp = (groupBy: string) => ({
  name: 'billing',
  tables: [
    {
      id: 1,
      name: 'invoices',
      fields: [
        { id: 1, name: 'customer', type: 'single-line-text' as const },
        { id: 2, name: 'count', type: 'integer' as const },
        { id: 3, name: 'amount', type: 'number' as const },
        { id: 4, name: 'amount_sum', type: 'single-line-text' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  automations: [
    {
      name: 'monthly-billing',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'totals',
          type: 'record' as const,
          operator: 'aggregate' as const,
          props: {
            table: 'invoices',
            groupBy,
            aggregations: [
              { field: 'amount', op: 'count' as const },
              { field: 'amount', op: 'sum' as const },
            ],
          },
        },
      ],
    },
  ],
})

test.describe('US-AUTOMATIONS-ACTIONS-RECORD-AGGREGATE: Aggregate Records in the Database', () => {
  test(
    'APP-AUTOMATION-ACTION-RECORD-AGGREGATE-001: a grouped aggregate over a filter returns one row per group with its count and each figure under <field>_<op>, percentiles interpolated as the records API computes them',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: ten requests to GET /api/apps (10 to 100 ms) and two to POST
      // /api/deploy (40 and 60 ms) since yesterday noon, and an older, slow
      // GET /api/apps the window leaves out
      await startServerWithSchema(ROLLUPS)
      for (const ms of [10, 20, 30, 40, 50, 60, 70, 80, 90, 100]) {
        await insertTransaction(executeQuery, {
          name: 'GET /api/apps',
          ms,
          at: '2026-10-23T08:00:00Z',
        })
      }
      await insertTransaction(executeQuery, {
        name: 'POST /api/deploy',
        ms: 40,
        at: '2026-10-23T09:00:00Z',
      })
      await insertTransaction(executeQuery, {
        name: 'POST /api/deploy',
        ms: 60,
        at: '2026-10-23T09:05:00Z',
      })
      await insertTransaction(executeQuery, {
        name: 'GET /api/apps',
        ms: 9000,
        at: '2026-10-21T23:00:00Z',
      })

      // WHEN: the latency rollup runs
      const { status, output } = await runRollup(request, 'route-latency')

      // THEN: one row per route, in the order of the route names, each with
      // its count and its figures; p95 over 10..100 is 95.5 (interpolated),
      // not 100, and the old 9000 ms request counts nowhere
      expect(status).toBe(200)
      expect(output['rows']).toEqual([
        {
          name: 'GET /api/apps',
          count: 10,
          duration_ms_count: 10,
          duration_ms_avg: expect.closeTo(55, 6),
          duration_ms_p95: expect.closeTo(95.5, 6),
          duration_ms_max: 100,
        },
        {
          name: 'POST /api/deploy',
          count: 2,
          duration_ms_count: 2,
          duration_ms_avg: expect.closeTo(50, 6),
          duration_ms_p95: expect.closeTo(59, 6),
          duration_ms_max: 60,
        },
      ])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-AGGREGATE-002: without groupBy the step returns exactly one row, and over no matching record its count is 0 and every other figure null',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: three failed requests
      await startServerWithSchema(ROLLUPS)
      for (const ms of [120, 300, 450]) {
        await insertTransaction(executeQuery, {
          name: 'POST /api/deploy',
          ms,
          at: '2026-10-23T10:00:00Z',
          outcome: 'error',
        })
      }

      // WHEN: the error rollup runs
      const errors = await runRollup(request, 'error-total')

      // THEN: one row over the three of them
      expect(errors.output['rows']).toEqual([
        {
          count: 3,
          duration_ms_count: 3,
          duration_ms_sum: 870,
          duration_ms_p50: expect.closeTo(300, 6),
        },
      ])

      // WHEN: the failures are cleared and the rollup runs again
      await executeQuery(`DELETE FROM transactions WHERE outcome = 'error'`)
      const none = await runRollup(request, 'error-total')

      // THEN: still one row: a count of 0, and no figure where there is no value
      expect(none.output['rows']).toEqual([
        { count: 0, duration_ms_count: 0, duration_ms_sum: null, duration_ms_p50: null },
      ])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-AGGREGATE-003: a grouping with more groups than the records API aggregate read allows fails the step naming the limit, rather than returning a truncated list',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: 501 requests, each with its own outcome label
      await startServerWithSchema(ROLLUPS)
      await executeQuery(
        `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 501)
         INSERT INTO transactions (name, duration_ms, received_at, outcome)
         SELECT 'GET /health', 5, '2026-10-23T11:00:00Z', 'probe-' || CAST(i AS TEXT) FROM n`
      )

      // WHEN: a rollup groups them by outcome
      const { output } = await runRollup(request, 'per-request')

      // THEN: the run fails at the aggregate, naming the 500-group limit, and
      // answers no rows
      expect(output['rows']).toBeUndefined()
      await expect
        .poll(async () =>
          (await findAutomationRunsByName(executeQuery, 'per-request')).map((run) => run.status)
        )
        .toEqual(['failed'])
      const [run] = await findAutomationRunsByName(executeQuery, 'per-request')
      expect(String(run?.error)).toContain('500')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-AGGREGATE-004: the configuration is refused when an aggregation names a field the table does not have, or computes a sum, an average or a percentile over a field that is not a number',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the monitoring app's transactions
      // WHEN: a rollup names a field the table does not have
      // THEN: the app does not start, and the refusal names the field
      await expect(
        startServerWithSchema(
          monitoringApp([
            ['typo', { table: 'transactions', aggregations: [{ field: 'duration', op: 'p95' }] }],
          ])
        )
      ).rejects.toThrow(/duration/)

      // WHEN: a rollup takes a percentile over the route name, which is text
      // THEN: refused, naming the field
      await expect(
        startServerWithSchema(
          monitoringApp([
            ['text-p95', { table: 'transactions', aggregations: [{ field: 'name', op: 'p95' }] }],
          ])
        )
      ).rejects.toThrow(/name/)

      // Control: counting and taking the largest value of a text field is fine
      await startServerWithSchema(
        monitoringApp([
          [
            'text-count',
            {
              table: 'transactions',
              aggregations: [
                { field: 'name', op: 'count' },
                { field: 'name', op: 'max' },
              ],
            },
          ],
        ])
      )
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-AGGREGATE-005: the configuration is refused when the groupBy field is named count or like one of the step figures, naming the automation, the step and the field',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: an invoices table whose fields happen to share names with the
      // aggregate's output keys: `count` (how many units an invoice bills) and
      // `amount_sum` (a total carried over from an imported ledger)

      // WHEN: the step groups by `count`, which every row also carries as its count
      // THEN: the app does not start; the refusal names the automation, the step and the field
      const byCount = startServerWithSchema(billingApp('count'))
      await expect(byCount).rejects.toThrow(/monthly-billing/)
      await expect(byCount).rejects.toThrow(/totals/)
      await expect(byCount).rejects.toThrow(/groupBy names the field 'count'/)

      // WHEN: the step groups by `amount_sum`, the key its own sum of `amount` lands under
      // THEN: refused too, naming the field
      await expect(startServerWithSchema(billingApp('amount_sum'))).rejects.toThrow(
        /groupBy names the field 'amount_sum'/
      )

      // Control: grouping the same figures by `customer`, which collides with nothing, starts
      await startServerWithSchema(billingApp('customer'))
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // One boot of ROLLUPS serves the figure steps; the refusals boot last.
  // ============================================================================

  test(
    'APP-AUTOMATION-ACTION-RECORD-AGGREGATE-REGRESSION: a monitoring rollup reads per-route counts and percentiles in one statement',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      await startServerWithSchema(ROLLUPS)

      await test.step('APP-AUTOMATION-ACTION-RECORD-AGGREGATE-001: one row per route with its figures', async () => {
        for (const ms of [10, 20, 30, 40, 50, 60, 70, 80, 90, 100]) {
          await insertTransaction(executeQuery, {
            name: 'GET /api/apps',
            ms,
            at: '2026-10-23T08:00:00Z',
          })
        }
        const { output } = await runRollup(request, 'route-latency')
        expect(output['rows']).toEqual([
          {
            name: 'GET /api/apps',
            count: 10,
            duration_ms_count: 10,
            duration_ms_avg: expect.closeTo(55, 6),
            duration_ms_p95: expect.closeTo(95.5, 6),
            duration_ms_max: 100,
          },
        ])
      })

      await test.step('APP-AUTOMATION-ACTION-RECORD-AGGREGATE-002: without groupBy the step returns exactly one row, and over no matching record its count is 0 and every other figure null', async () => {
        for (const ms of [120, 300, 450]) {
          await insertTransaction(executeQuery, {
            name: 'POST /api/deploy',
            ms,
            at: '2026-10-23T10:00:00Z',
            outcome: 'error',
          })
        }
        expect((await runRollup(request, 'error-total')).output['rows']).toEqual([
          {
            count: 3,
            duration_ms_count: 3,
            duration_ms_sum: 870,
            duration_ms_p50: expect.closeTo(300, 6),
          },
        ])
        await executeQuery(`DELETE FROM transactions WHERE outcome = 'error'`)
        expect((await runRollup(request, 'error-total')).output['rows']).toEqual([
          { count: 0, duration_ms_count: 0, duration_ms_sum: null, duration_ms_p50: null },
        ])
      })

      await test.step('APP-AUTOMATION-ACTION-RECORD-AGGREGATE-003: a grouping with more groups than the records API aggregate read allows fails the step naming the limit, rather than returning a truncated list', async () => {
        await executeQuery(
          `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 501)
           INSERT INTO transactions (name, duration_ms, received_at, outcome)
           SELECT 'GET /health', 5, '2026-10-23T11:00:00Z', 'probe-' || CAST(i AS TEXT) FROM n`
        )
        expect((await runRollup(request, 'per-request')).output['rows']).toBeUndefined()
        await expect
          .poll(async () =>
            (await findAutomationRunsByName(executeQuery, 'per-request')).map((run) => run.status)
          )
          .toEqual(['failed'])
        const [run] = await findAutomationRunsByName(executeQuery, 'per-request')
        expect(String(run?.error)).toContain('500')
      })

      await test.step('APP-AUTOMATION-ACTION-RECORD-AGGREGATE-004: the configuration is refused when an aggregation names a field the table does not have, or computes a sum, an average or a percentile over a field that is not a number', async () => {
        await expect(
          startServerWithSchema(
            monitoringApp([
              ['typo', { table: 'transactions', aggregations: [{ field: 'duration', op: 'p95' }] }],
            ])
          )
        ).rejects.toThrow(/duration/)
        await expect(
          startServerWithSchema(
            monitoringApp([
              ['text-p95', { table: 'transactions', aggregations: [{ field: 'name', op: 'p95' }] }],
            ])
          )
        ).rejects.toThrow(/name/)
      })

      await test.step('APP-AUTOMATION-ACTION-RECORD-AGGREGATE-005: the configuration is refused when the groupBy field is named count or like one of the step figures, and a groupBy colliding with nothing starts', async () => {
        const byCount = startServerWithSchema(billingApp('count'))
        await expect(byCount).rejects.toThrow(/monthly-billing/)
        await expect(byCount).rejects.toThrow(/totals/)
        await expect(byCount).rejects.toThrow(/groupBy names the field 'count'/)
        await expect(startServerWithSchema(billingApp('amount_sum'))).rejects.toThrow(
          /groupBy names the field 'amount_sum'/
        )
        await startServerWithSchema(billingApp('customer'), { freshDatabase: true })
      })
    }
  )
})
