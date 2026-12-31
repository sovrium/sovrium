/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { countRunsByName, test, expect, findAutomationRunsByName } from '@/specs/fixtures'
import { getLatestRunByName, respondWithStepOutput } from '@/specs/fixtures/automations'

/**
 * E2E Tests for Flow Stop Action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-FLOW-STOP
 */

/**
 * An order import (APP-AUTOMATION-ACTION-FLOW-STOP-004) whose stop sits two
 * levels deep: in a path, in a loop.
 */
const ORDER_IMPORT_APP = {
  name: 'test-app',
  tables: [
    {
      id: 1,
      name: 'order_log',
      fields: [{ id: 1, name: 'reference', type: 'single-line-text' as const }],
    },
  ],
  automations: [
    {
      name: 'import-orders',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'importEachOrder',
          type: 'loop' as const,
          operator: 'each' as const,
          props: {
            items: '{{trigger.data.orders}}',
            actions: [
              {
                name: 'routeOrder',
                type: 'path' as const,
                operator: 'branch' as const,
                props: {
                  paths: [
                    {
                      name: 'cancelled',
                      condition: {
                        conditions: [
                          {
                            field: '{{loop.item.status}}',
                            operator: 'equals' as const,
                            value: 'cancelled',
                          },
                        ],
                      },
                      actions: [
                        {
                          name: 'stopImport',
                          type: 'flow' as const,
                          operator: 'stop' as const,
                          props: {
                            status: 'error' as const,
                            message: 'Import stopped at a cancelled order',
                          },
                        },
                      ],
                    },
                    {
                      name: 'active',
                      actions: [
                        {
                          name: 'logOrder',
                          type: 'record' as const,
                          operator: 'create' as const,
                          props: {
                            table: 'order_log',
                            data: { reference: '{{loop.item.reference}}' },
                          },
                        },
                      ],
                    },
                  ],
                },
              },
            ],
          },
        },
        {
          name: 'logSummary',
          type: 'record' as const,
          operator: 'create' as const,
          props: { table: 'order_log', data: { reference: 'import-complete' } },
        },
      ],
    },
  ],
}

/**
 * A deploy-status lookup (APP-AUTOMATION-ACTION-FLOW-STOP-005): an unknown app
 * is answered `404` by a `webhook/response`, and a `flow/stop` right after it
 * keeps the rest of the run from looking the app up. The answer already set
 * is the caller's; the stop only ends the run.
 */
const DEPLOY_STATUS_APP = {
  name: 'test-app',
  tables: [
    {
      id: 1,
      name: 'apps',
      fields: [
        { id: 1, name: 'slug', type: 'single-line-text' as const },
        { id: 2, name: 'status', type: 'single-line-text' as const },
      ],
    },
    {
      id: 2,
      name: 'lookups',
      fields: [{ id: 1, name: 'slug', type: 'single-line-text' as const }],
    },
  ],
  automations: [
    {
      name: 'deploy-status',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'findApp',
          type: 'record' as const,
          operator: 'list' as const,
          props: {
            table: 'apps',
            filter: {
              conditions: [
                { field: 'slug', operator: 'equals' as const, value: '{{trigger.data.slug}}' },
              ],
            },
          },
        },
        {
          name: 'routeLookup',
          type: 'path' as const,
          operator: 'branch' as const,
          props: {
            paths: [
              {
                name: 'unknown',
                condition: {
                  conditions: [{ field: '{{findApp.record.slug}}', operator: 'isEmpty' as const }],
                },
                actions: [
                  {
                    name: 'answerNotFound',
                    type: 'webhook' as const,
                    operator: 'response' as const,
                    props: { status: 404, body: { error: 'app not found' } },
                  },
                  {
                    name: 'endHere',
                    type: 'flow' as const,
                    operator: 'stop' as const,
                    props: { status: 'success' as const, message: 'Unknown app' },
                  },
                ],
              },
              {
                name: 'known',
                actions: [
                  {
                    name: 'answerStatus',
                    type: 'webhook' as const,
                    operator: 'response' as const,
                    props: { status: 200, body: { status: '{{findApp.record.status}}' } },
                  },
                ],
              },
            ],
          },
        },
        {
          name: 'logLookup',
          type: 'record' as const,
          operator: 'create' as const,
          props: { table: 'lookups', data: { slug: '{{trigger.data.slug}}' } },
        },
      ],
    },
    {
      name: 'maintenance',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'answerUnavailable',
          type: 'webhook' as const,
          operator: 'response' as const,
          props: { status: 503, body: { error: 'deploys are paused' } },
        },
        {
          name: 'endHere',
          type: 'flow' as const,
          operator: 'stop' as const,
          props: { status: 'success' as const },
        },
      ],
    },
  ],
}

/**
 * A refund intake (APP-AUTOMATION-ACTION-FLOW-STOP-006): a refund over the
 * approval limit stops the run with an error from inside a path; a refund under
 * it is logged.
 */
const REFUND_INTAKE_APP = {
  name: 'test-app',
  tables: [
    {
      id: 1,
      name: 'refund_log',
      fields: [{ id: 1, name: 'reference', type: 'single-line-text' as const }],
    },
  ],
  automations: [
    {
      name: 'refund-intake',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'routeRefund',
          type: 'path' as const,
          operator: 'branch' as const,
          props: {
            paths: [
              {
                name: 'overLimit',
                condition: {
                  conditions: [
                    {
                      field: '{{trigger.data.amount}}',
                      operator: 'greaterThan' as const,
                      value: 500,
                    },
                  ],
                },
                actions: [
                  {
                    name: 'refuseRefund',
                    type: 'flow' as const,
                    operator: 'stop' as const,
                    props: {
                      status: 'error' as const,
                      message: 'Refund exceeds the 500 EUR approval limit',
                    },
                  },
                ],
              },
              {
                name: 'underLimit',
                actions: [
                  {
                    name: 'logRefund',
                    type: 'record' as const,
                    operator: 'create' as const,
                    props: {
                      table: 'refund_log',
                      data: { reference: '{{trigger.data.reference}}' },
                    },
                  },
                ],
              },
            ],
          },
        },
      ],
    },
  ],
}

/**
 * The three error stops of the regression's fourth story
 * (APP-AUTOMATION-ACTION-FLOW-STOP-006 … -008) in one app: the refund intake
 * above, a record-triggered shipment check, and a nightly sync whose guard
 * stops it after a tolerated failure.
 */
const STOP_ERROR_APP = {
  name: 'test-app',
  tables: [
    ...REFUND_INTAKE_APP.tables,
    {
      id: 2,
      name: 'shipments',
      fields: [{ id: 1, name: 'reference', type: 'single-line-text' as const }],
    },
    {
      id: 3,
      name: 'sync_log',
      fields: [{ id: 1, name: 'entry', type: 'single-line-text' as const }],
    },
  ],
  automations: [
    ...REFUND_INTAKE_APP.automations,
    {
      name: 'check-shipment',
      trigger: { type: 'record' as const, table: 'shipments', events: ['create' as const] },
      actions: [
        {
          name: 'refuseShipment',
          type: 'flow' as const,
          operator: 'stop' as const,
          props: {
            status: 'error' as const,
            message: 'Shipment has no postcode: the carrier will refuse it',
          },
        },
      ],
    },
    {
      name: 'nightly-sync',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'refreshNewsletter',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          continueOnError: true,
          props: {
            code: 'async function execute() { throw new Error("newsletter provider unavailable") }',
          },
        },
        {
          name: 'guardLedger',
          type: 'flow' as const,
          operator: 'stop' as const,
          continueOnError: true,
          props: { status: 'error' as const, message: 'Ledger is locked for the month-end close' },
        },
        {
          name: 'writeLedger',
          type: 'record' as const,
          operator: 'create' as const,
          props: { table: 'sync_log', data: { entry: 'ledger written' } },
        },
      ],
    },
  ],
}

test.describe('US-AUTOMATIONS-ACTIONS-FLOW-STOP: Flow Stop Action', () => {
  test(
    'APP-AUTOMATION-ACTION-FLOW-STOP-001: flow:stop action with status=error halts execution and marks the run as failed',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: An automation with a flow:stop action that aborts with an error message
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'stop-with-error',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'abortFlow',
                type: 'flow',
                operator: 'stop',
                props: {
                  status: 'error',
                  message: 'Invalid input: missing required field',
                },
              },
              {
                name: 'shouldNotRun',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return { reached: true } }' },
              },
              respondWithStepOutput('{{steps.shouldNotRun}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered
      const response = await request.post('/api/automations/stop-with-error/webhook', {
        data: {},
      })

      // THEN: Subsequent actions are not executed: the synchronous caller still
      // receives the stop's own answer with HTTP 200, not the response step after it
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.status).toBe('error')
      expect(body.message).toContain('Invalid input')
      expect(body.output).toBeUndefined()

      // AND: The stored run is marked failed, carrying the stop's message as its error
      const run = await getLatestRunByName(executeQuery, 'stop-with-error')
      expect(run.status).toBe('failed')
      expect(run.error).toContain('Invalid input: missing required field')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FLOW-STOP-002: flow:stop action with status=success halts execution and marks the run as completed',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startAuthenticatedServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation with a flow:stop action that completes early with success
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'stop-with-success',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'earlyReturn',
                type: 'flow',
                operator: 'stop',
                props: {
                  status: 'success',
                  message: 'No processing needed',
                },
              },
              {
                name: 'shouldNotRun',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return { reached: true } }' },
              },
              respondWithStepOutput('{{steps.shouldNotRun}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered
      const response = await request.post('/api/automations/stop-with-success/webhook', {
        data: {},
      })

      // THEN: The run is marked as successful and subsequent actions are skipped:
      // the stop's own answer is returned, not the response step after it
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.status).toBe('success')
      expect(body.output).toBeUndefined()
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FLOW-STOP-003: flow:stop action can include output data accessible in the run result',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startAuthenticatedServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation with a flow:stop action that includes structured output data
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'stop-with-output',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'computeResult',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute(context: CodeContext) { return { total: context.inputData.a + context.inputData.b } }',
                  inputData: { a: '{{trigger.data.a}}', b: '{{trigger.data.b}}' },
                },
              },
              {
                name: 'stopWithData',
                type: 'flow',
                operator: 'stop',
                props: {
                  status: 'success',
                  output: {
                    calculatedTotal: '{{steps.computeResult.total}}',
                    source: 'automation',
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation computes a result and stops with output
      const response = await request.post('/api/automations/stop-with-output/webhook', {
        data: { a: 10, b: 25 },
      })

      // THEN: The output data is accessible in the run result
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.calculatedTotal).toBe(35)
      expect(body.output?.source).toBe('automation')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTOMATION-ACTION-FLOW-STOP-REGRESSION: user can complete full flow:stop action workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'flow-stop-test',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'stop',
                type: 'flow',
                operator: 'stop',
                props: { status: 'success', message: 'Done' },
              },
              {
                name: 'unreachable',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return { reached: true } }' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-ACTION-FLOW-STOP-001: error stop halts and fails run', async () => {
        const response = await request.post('/api/automations/flow-stop-test/webhook', {
          data: {},
        })
        expect(response.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-ACTION-FLOW-STOP-002: success stop halts and completes run', async () => {
        const response = await request.post('/api/automations/flow-stop-test/webhook', {
          data: {},
        })
        expect(response.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-ACTION-FLOW-STOP-003: stop includes output data', async () => {
        const response = await request.post('/api/automations/flow-stop-test/webhook', {
          data: {},
        })
        expect(response.status()).toBe(200)
      })

      // ── Story 2: APP-AUTOMATION-ACTION-FLOW-STOP-REGRESSION-2
      {
        await test.step('APP-AUTOMATION-ACTION-FLOW-STOP-REGRESSION-2: an order import stops at a cancelled order from inside a path inside its loop', async () => {
          await startAuthenticatedServerWithSchema(ORDER_IMPORT_APP, { freshDatabase: true })
          await createAuthenticatedAdmin()
        })

        await test.step('APP-AUTOMATION-ACTION-FLOW-STOP-004: a stop inside a loop ends the run with its own answer', async () => {
          const response = await request.post('/api/automations/import-orders/webhook', {
            data: {
              orders: [
                { reference: 'ORD-3101', status: 'active' },
                { reference: 'ORD-3102', status: 'cancelled' },
                { reference: 'ORD-3103', status: 'active' },
              ],
            },
          })
          expect(response.status()).toBe(200)
          expect(await response.json()).toMatchObject({
            status: 'error',
            message: 'Import stopped at a cancelled order',
          })
          const rows = await executeQuery(`SELECT reference FROM order_log ORDER BY id`)
          expect(rows.rows.map((r: { reference: string }) => r.reference)).toEqual(['ORD-3101'])
        })
      }

      // ── Story 3: a stop after a webhook/response keeps the answer it set
      await test.step('APP-AUTOMATION-ACTION-FLOW-STOP-005: a stop after a webhook/response keeps the answer, at the top level and inside a path', async () => {
        await startAuthenticatedServerWithSchema(DEPLOY_STATUS_APP, { freshDatabase: true })
        await createAuthenticatedAdmin()
        const unknown = await request.post('/api/automations/deploy-status/webhook', {
          data: { slug: 'ghost-app' },
        })
        expect(unknown.status()).toBe(404)
        expect(await unknown.json()).toEqual({ error: 'app not found' })
        const rows = await executeQuery('SELECT slug FROM lookups ORDER BY id')
        expect(rows.rows).toEqual([])
        const paused = await request.post('/api/automations/maintenance/webhook', { data: {} })
        expect(paused.status()).toBe(503)
        expect(await paused.json()).toEqual({ error: 'deploys are paused' })
      })

      // ── Story 4: a stop with status error fails the run, wherever it sits
      await test.step('APP-AUTOMATION-ACTION-FLOW-STOP-006: an error stop inside a path fails the run with its message', async () => {
        await startAuthenticatedServerWithSchema(STOP_ERROR_APP, { freshDatabase: true })
        await createAuthenticatedAdmin()
        const refused = await request.post('/api/automations/refund-intake/webhook', {
          data: { reference: 'RMB-2208', amount: 940 },
        })
        expect(refused.status()).toBe(200)
        expect(await refused.json()).toMatchObject({ status: 'error' })
        const run = await getLatestRunByName(executeQuery, 'refund-intake')
        expect(run.status).toBe('failed')
        expect(run.error).toContain('Refund exceeds the 500 EUR approval limit')
      })

      await test.step('APP-AUTOMATION-ACTION-FLOW-STOP-007: an error stop in a record-triggered automation fails the run', async () => {
        const created = await request.post('/api/tables/shipments/records', {
          data: { fields: { reference: 'SHP-5530' } },
        })
        expect(created.status()).toBe(201)
        await expect.poll(async () => countRunsByName(executeQuery, 'check-shipment')).toBe(1)
        await expect
          .poll(
            async () => (await findAutomationRunsByName(executeQuery, 'check-shipment'))[0]?.status,
            {
              timeout: 10_000,
            }
          )
          .toBe('failed')
      })

      await test.step('APP-AUTOMATION-ACTION-FLOW-STOP-008: an error stop fails the run after a tolerated failure, continueOnError notwithstanding', async () => {
        await request.post('/api/automations/nightly-sync/webhook', { data: {} })
        const run = await getLatestRunByName(executeQuery, 'nightly-sync')
        expect(run.status).toBe('failed')
        expect(run.error).toContain('Ledger is locked for the month-end close')
        expect((await executeQuery('SELECT entry FROM sync_log')).rows).toEqual([])
      })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FLOW-STOP-004: a flow/stop reached inside a loop ends the run — the remaining items and the actions after the loop do not run',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: an order import that loops over the orders and, for each one,
      // branches: a cancelled order stops the whole import with an error, an
      // active one is logged. A summary step follows the loop. The stop sits
      // two levels deep — in a path, in a loop
      await startAuthenticatedServerWithSchema(ORDER_IMPORT_APP)
      await createAuthenticatedAdmin()

      // WHEN: three orders arrive, the second one cancelled
      const response = await request.post('/api/automations/import-orders/webhook', {
        data: {
          orders: [
            { reference: 'ORD-3101', status: 'active' },
            { reference: 'ORD-3102', status: 'cancelled' },
            { reference: 'ORD-3103', status: 'active' },
          ],
        },
      })

      // THEN: the caller receives the stop's own answer…
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.status).toBe('error')
      expect(body.message).toBe('Import stopped at a cancelled order')

      // …and only the order before the cancelled one was logged: neither the
      // third order nor the summary after the loop ran
      const rows = await executeQuery(`SELECT reference FROM order_log ORDER BY id`)
      expect(rows.rows.map((r: { reference: string }) => r.reference)).toEqual(['ORD-3101'])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FLOW-STOP-005: a flow/stop after a webhook/response ends the run without replacing the answer the response set, at the top level and inside a path',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: a deploy-status lookup that answers an unknown app 404 from a
      // path, then stops; and a maintenance webhook that answers 503, then stops
      await startAuthenticatedServerWithSchema(DEPLOY_STATUS_APP)
      await createAuthenticatedAdmin()
      await executeQuery("INSERT INTO apps (slug, status) VALUES ('atelier-crm', 'running')")

      // WHEN (control): a known app is looked up
      const known = await request.post('/api/automations/deploy-status/webhook', {
        data: { slug: 'atelier-crm' },
      })

      // THEN: the run answers its status and logs the lookup
      expect(known.status(), await known.text()).toBe(200)
      expect(await known.json()).toEqual({ status: 'running' })

      // WHEN: an unknown app is looked up
      const unknown = await request.post('/api/automations/deploy-status/webhook', {
        data: { slug: 'ghost-app' },
      })

      // THEN: the caller receives the 404 the path set, not the stop's own answer…
      expect(unknown.status(), await unknown.text()).toBe(404)
      expect(await unknown.json()).toEqual({ error: 'app not found' })

      // …and the stop still ended the run: the unknown lookup was never logged
      const rows = await executeQuery('SELECT slug FROM lookups ORDER BY id')
      expect(rows.rows).toEqual([{ slug: 'atelier-crm' }])

      // WHEN: the maintenance webhook answers 503 at the top level, then stops
      const paused = await request.post('/api/automations/maintenance/webhook', { data: {} })

      // THEN: the caller receives that 503 and its body
      expect(paused.status(), await paused.text()).toBe(503)
      expect(await paused.json()).toEqual({ error: 'deploys are paused' })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FLOW-STOP-006: a flow/stop with status error reached inside a path marks the run failed with its message, while the caller still receives the stop answer',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: a refund intake that branches on the amount: a refund over the
      // approval limit stops the run with an error from inside its path, a
      // refund under it is logged
      await startAuthenticatedServerWithSchema(REFUND_INTAKE_APP)
      await createAuthenticatedAdmin()

      // WHEN (control): a refund under the limit arrives
      const accepted = await request.post('/api/automations/refund-intake/webhook', {
        data: { reference: 'RMB-2207', amount: 120 },
      })

      // THEN: that run completes and the refund is logged
      expect(accepted.status(), await accepted.text()).toBe(200)
      const control = await getLatestRunByName(executeQuery, 'refund-intake')
      expect(control.status).toBe('completed')

      // WHEN: a refund over the limit arrives
      const refused = await request.post('/api/automations/refund-intake/webhook', {
        data: { reference: 'RMB-2208', amount: 940 },
      })

      // THEN: the caller receives the stop's own answer with HTTP 200…
      expect(refused.status(), await refused.text()).toBe(200)
      expect(await refused.json()).toMatchObject({
        status: 'error',
        message: 'Refund exceeds the 500 EUR approval limit',
      })

      // …the stored run is failed with that message, not completed…
      const run = await getLatestRunByName(executeQuery, 'refund-intake')
      expect(run.status).toBe('failed')
      expect(run.error).toContain('Refund exceeds the 500 EUR approval limit')

      // …and only the refund under the limit was logged
      const rows = await executeQuery('SELECT reference FROM refund_log ORDER BY id')
      expect(rows.rows).toEqual([{ reference: 'RMB-2207' }])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FLOW-STOP-007: a flow/stop with status error in a record-triggered automation marks the run failed with its message',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: a shipment check that runs when a shipment is created: it stops
      // with an error when the shipment has no postcode, and logs it otherwise
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'shipments',
            fields: [
              { id: 1, name: 'reference', type: 'single-line-text' },
              { id: 2, name: 'postcode', type: 'single-line-text' },
            ],
          },
          {
            id: 2,
            name: 'shipment_checks',
            fields: [{ id: 1, name: 'reference', type: 'single-line-text' }],
          },
        ],
        automations: [
          {
            name: 'check-shipment',
            trigger: { type: 'record', table: 'shipments', events: ['create'] },
            actions: [
              {
                name: 'routeShipment',
                type: 'path',
                operator: 'branch',
                props: {
                  paths: [
                    {
                      name: 'missingPostcode',
                      condition: {
                        conditions: [
                          { field: '{{trigger.data.record.postcode}}', operator: 'isEmpty' },
                        ],
                      },
                      actions: [
                        {
                          name: 'refuseShipment',
                          type: 'flow',
                          operator: 'stop',
                          props: {
                            status: 'error',
                            message: 'Shipment has no postcode: the carrier will refuse it',
                          },
                        },
                      ],
                    },
                    {
                      name: 'readyToShip',
                      actions: [
                        {
                          name: 'logReady',
                          type: 'record',
                          operator: 'create',
                          props: {
                            table: 'shipment_checks',
                            data: { reference: '{{trigger.data.record.reference}}' },
                          },
                        },
                      ],
                    },
                  ],
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN (control): a shipment with a postcode is created
      const ready = await request.post('/api/tables/shipments/records', {
        data: { fields: { reference: 'SHP-5529', postcode: '69002' } },
      })
      expect(ready.status(), await ready.text()).toBe(201)

      // THEN: that check completes and logs the shipment
      await expect
        .poll(async () => (await executeQuery('SELECT reference FROM shipment_checks')).rows, {
          timeout: 10_000,
        })
        .toEqual([{ reference: 'SHP-5529' }])
      await expect
        .poll(
          async () => (await findAutomationRunsByName(executeQuery, 'check-shipment'))[0]?.status
        )
        .toBe('completed')

      // WHEN: a shipment is created without a postcode
      const created = await request.post('/api/tables/shipments/records', {
        data: { fields: { reference: 'SHP-5530' } },
      })
      expect(created.status(), await created.text()).toBe(201)

      // THEN: the shipment check's run ends failed, with the stop's message
      await expect.poll(async () => countRunsByName(executeQuery, 'check-shipment')).toBe(2)
      await expect
        .poll(
          async () => (await findAutomationRunsByName(executeQuery, 'check-shipment'))[0]?.status,
          {
            timeout: 10_000,
          }
        )
        .toBe('failed')
      const run = await getLatestRunByName(executeQuery, 'check-shipment')
      expect(run.error).toContain('Shipment has no postcode')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FLOW-STOP-008: a flow/stop with status error ends the run failed even after a tolerated failure, and continueOnError on the stop does not soften it',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: a nightly sync whose first step (a newsletter refresh) may fail
      // without stopping the sync, then a guard that stops the sync with an
      // error — the guard itself is marked continueOnError — and a step after it
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'sync_log',
            fields: [{ id: 1, name: 'entry', type: 'single-line-text' }],
          },
        ],
        automations: [
          {
            name: 'nightly-sync',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'refreshNewsletter',
                type: 'code',
                operator: 'runTypescript',
                continueOnError: true,
                props: {
                  code: 'async function execute() { throw new Error("newsletter provider unavailable") }',
                },
              },
              {
                name: 'guardLedger',
                type: 'flow',
                operator: 'stop',
                continueOnError: true,
                props: { status: 'error', message: 'Ledger is locked for the month-end close' },
              },
              {
                name: 'writeLedger',
                type: 'record',
                operator: 'create',
                props: { table: 'sync_log', data: { entry: 'ledger written' } },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: the sync runs
      const response = await request.post('/api/automations/nightly-sync/webhook', { data: {} })
      expect(response.status(), await response.text()).toBe(200)

      // THEN: the run is failed — not completed-with-errors — with the stop's message…
      const run = await getLatestRunByName(executeQuery, 'nightly-sync')
      expect(run.status).toBe('failed')
      expect(run.error).toContain('Ledger is locked for the month-end close')

      // …and the step after the stop never ran
      const rows = await executeQuery('SELECT entry FROM sync_log')
      expect(rows.rows).toEqual([])
    }
  )
})
