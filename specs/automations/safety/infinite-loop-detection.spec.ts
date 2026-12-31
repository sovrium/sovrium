/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { countRunsByName, countRunsByNameAndStatus, expect, test } from '@/specs/fixtures'

/**
 * E2E Tests for Infinite Loop Detection
 *
 * User Story: US-AUTOMATIONS-SAFETY-INFINITE-LOOP-DETECTION
 *
 * Circular automation call chains (A → B → A) are detected at runtime
 * and terminated with a circular-reference error. Max call depth is enforced.
 */

/**
 * A helpdesk whose tickets carry a status and a last-touched stamp. The one
 * automation fires on status changes and updates the same ticket; `writes`
 * decides whether that update touches the field its own trigger watches.
 */
const ticketLoopApp = (options: {
  readonly watchFields: readonly string[]
  readonly writes: 'status' | 'last_touched'
}) => ({
  name: 'helpdesk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 1,
      name: 'tickets',
      fields: [
        { id: 1, name: 'subject', type: 'single-line-text' as const },
        { id: 2, name: 'status', type: 'single-line-text' as const },
        { id: 3, name: 'last_touched', type: 'single-line-text' as const },
      ],
    },
  ],
  automations: [
    {
      name: 'stamp-ticket',
      trigger: {
        type: 'record' as const,
        table: 'tickets',
        events: ['update' as const],
        watchFields: [...options.watchFields],
      },
      actions: [
        {
          name: 'stamp',
          type: 'record' as const,
          operator: 'update' as const,
          props: {
            table: 'tickets',
            filter: {
              conditions: [
                { field: 'id', operator: 'equals' as const, value: '{{trigger.data.record.id}}' },
              ],
            },
            data: { [options.writes]: 'reviewed' },
          },
        },
      ],
    },
  ],
})

/**
 * Orders and invoices mirrored by two record automations, each loop-free on
 * its own — the cycle exists only between them.
 */
const PINGPONG_APP = {
  name: 'billing',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 1,
      name: 'orders',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const },
        { id: 2, name: 'amount', type: 'integer' as const },
      ],
    },
    {
      id: 2,
      name: 'invoices',
      fields: [
        { id: 1, name: 'order_reference', type: 'single-line-text' as const },
        { id: 2, name: 'amount', type: 'integer' as const },
      ],
    },
  ],
  automations: [
    {
      name: 'order-to-invoice',
      trigger: { type: 'record' as const, table: 'orders', events: ['update' as const] },
      actions: [
        {
          name: 'mirrorToInvoice',
          type: 'record' as const,
          operator: 'update' as const,
          props: {
            table: 'invoices',
            filter: {
              conditions: [
                {
                  field: 'order_reference',
                  operator: 'equals' as const,
                  value: '{{trigger.data.record.reference}}',
                },
              ],
            },
            data: { amount: '{{trigger.data.record.amount}}' },
          },
        },
      ],
    },
    {
      name: 'invoice-to-order',
      // The condition is what keeps this cycle out of validation's sight: an
      // amount is decided at run time, so whether the next hop fires is too
      // (LOOP-010 refuses the same pair when neither hop carries a condition).
      trigger: {
        type: 'record' as const,
        table: 'invoices',
        events: ['update' as const],
        condition: {
          conditions: [
            {
              field: '{{trigger.data.record.amount}}',
              operator: 'greaterThan' as const,
              value: 0,
            },
          ],
        },
      },
      actions: [
        {
          name: 'mirrorToOrder',
          type: 'record' as const,
          operator: 'update' as const,
          props: {
            table: 'orders',
            filter: {
              conditions: [
                {
                  field: 'reference',
                  operator: 'equals' as const,
                  value: '{{trigger.data.record.order_reference}}',
                },
              ],
            },
            data: { amount: '{{trigger.data.record.amount}}' },
          },
        },
      ],
    },
  ],
}

/**
 * The same order/invoice pair with neither hop conditioned — each update of
 * one table rewrites the other, unconditionally, in steps the config shows.
 */
const UNCONDITIONED_PINGPONG_APP = {
  ...PINGPONG_APP,
  automations: PINGPONG_APP.automations.map((automation) => ({
    ...automation,
    trigger: {
      type: 'record' as const,
      table: automation.trigger.table,
      events: ['update' as const],
    },
  })),
}

// ── The same ping-pong, each mirror inside a branch path (APP-AUTOMATION-SAFETY-LOOP-012)
//
// A write made by an action nested in a path starts record automations like a
// top-level write does, so it must count against the same depth limit. Each
// hop's mirror write here sits in a `positive-amount` path, beside a path that
// only notes the skip.

const inBranchPath = (action: (typeof PINGPONG_APP.automations)[number]['actions'][number]) => ({
  name: `${action.name}Route`,
  type: 'path' as const,
  operator: 'branch' as const,
  props: {
    paths: [
      {
        name: 'positive-amount',
        condition: {
          conditions: [
            {
              field: '{{trigger.data.record.amount}}',
              operator: 'greaterThan' as const,
              value: 0,
            },
          ],
        },
        actions: [action],
      },
      {
        name: 'no-amount',
        actions: [
          {
            name: `${action.name}Skipped`,
            type: 'data' as const,
            operator: 'set' as const,
            props: { value: '{{trigger.data.record.amount}}' },
          },
        ],
      },
    ],
  },
})

const NESTED_PINGPONG_APP = {
  ...PINGPONG_APP,
  automations: PINGPONG_APP.automations.map((automation) => ({
    ...automation,
    actions: automation.actions.map(inBranchPath),
  })),
}

// ── A create that re-triggers itself (APP-AUTOMATION-SAFETY-LOOP-007) ─────
//
// Automation writes dispatch record triggers (see the record create action,
// -004), so a create automation that creates into its own table is the same
// visible loop -005 refuses for an update, and gets the same refusal.

const leadEchoApp = (echoTable: 'leads' | 'lead_echoes') => ({
  name: 'lead-echo',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 1,
      name: 'leads',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
    },
    {
      id: 2,
      name: 'lead_echoes',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
    },
  ],
  automations: [
    {
      name: 'echo-new-lead',
      trigger: { type: 'record' as const, table: 'leads', events: ['create' as const] },
      actions: [
        {
          name: 'echo',
          type: 'record' as const,
          operator: 'create' as const,
          props: { table: echoTable, data: { name: 'echo of {{trigger.data.record.name}}' } },
        },
      ],
    },
  ],
})

// ── A self-write the trigger's own condition rules out (LOOP-008..009) ─────
//
// A piece moved to Review is scheduled: the trigger watches `status` and only
// fires while it equals Review, and the step writes Scheduled. The write can
// never satisfy the condition that started it, so it cannot start the next
// run. `writes` decides what the step writes into `status`.

const reviewApp = (writes: string) => ({
  name: 'content-calendar',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 1,
      name: 'pieces',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'status', type: 'single-line-text' as const },
        { id: 3, name: 'next_status', type: 'single-line-text' as const },
      ],
    },
  ],
  automations: [
    {
      name: 'schedule-reviewed-piece',
      trigger: {
        type: 'record' as const,
        table: 'pieces',
        events: ['update' as const],
        watchFields: ['status'],
        condition: {
          conditions: [
            {
              field: '{{trigger.data.record.status}}',
              operator: 'equals' as const,
              value: 'Review',
            },
          ],
        },
      },
      actions: [
        {
          name: 'schedule',
          type: 'record' as const,
          operator: 'update' as const,
          props: {
            table: 'pieces',
            filter: {
              conditions: [
                { field: 'id', operator: 'equals' as const, value: '{{trigger.data.record.id}}' },
              ],
            },
            data: { status: writes },
          },
        },
      ],
    },
  ],
})

// ── A deep chain whose last write starts nothing (APP-AUTOMATION-SAFETY-LOOP-011)
//
// A piece's status flows down a publishing pipeline — review, approval,
// schedule, publication — one automation per hop, each watching `status`. The
// last automation stamps a note on the publication, a field no trigger
// watches. That stamp is the fifth automation write of the chain: the depth
// limit refuses a write that would start a run past depth 4, and this one
// starts no run at all.

const PIPELINE = ['pieces', 'reviews', 'approvals', 'schedules', 'publications'] as const

const pipelineHop = (from: string, to: string) => ({
  name: `${from}-to-${to}`,
  trigger: {
    type: 'record' as const,
    table: from,
    events: ['update' as const],
    watchFields: ['status'],
  },
  actions: [
    {
      name: 'carryStatus',
      type: 'record' as const,
      operator: 'update' as const,
      props: {
        table: to,
        filter: {
          conditions: [
            {
              field: 'reference',
              operator: 'equals' as const,
              value: '{{trigger.data.record.reference}}',
            },
          ],
        },
        data: { status: '{{trigger.data.record.status}}' },
      },
    },
  ],
})

const PUBLISHING_PIPELINE_APP = {
  name: 'publishing-pipeline',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: PIPELINE.map((name, index) => ({
    id: index + 1,
    name,
    fields: [
      { id: 1, name: 'reference', type: 'single-line-text' as const },
      { id: 2, name: 'status', type: 'single-line-text' as const },
      { id: 3, name: 'note', type: 'single-line-text' as const },
    ],
  })),
  automations: [
    ...PIPELINE.slice(0, -1).map((from, index) => pipelineHop(from, PIPELINE[index + 1]!)),
    {
      name: 'note-publication',
      trigger: {
        type: 'record' as const,
        table: 'publications',
        events: ['update' as const],
        watchFields: ['status'],
      },
      actions: [
        {
          name: 'stampNote',
          type: 'record' as const,
          operator: 'update' as const,
          props: {
            table: 'publications',
            filter: {
              conditions: [
                {
                  field: 'id',
                  operator: 'equals' as const,
                  value: '{{trigger.data.record.id}}',
                },
              ],
            },
            data: { note: 'Published as {{trigger.data.record.status}}' },
          },
        },
      ],
    },
  ],
}

test.describe('US-AUTOMATIONS-SAFETY-INFINITE-LOOP-DETECTION: Infinite Loop Detection', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  test(
    'APP-AUTOMATION-SAFETY-LOOP-001: self-calling automation is detected and fails with circular-reference error',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: An automation that calls itself
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'self-caller',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'callSelf',
                type: 'automation',
                operator: 'call',
                props: { name: 'self-caller', mode: 'sync' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered
      await request.post('/api/automations/self-caller/webhook', { data: {} })
      await new Promise((resolve) => setTimeout(resolve, 3000))

      // THEN: The run fails with a circular-reference error
      const runsRes = await request.get('/api/automations/runs?automationName=self-caller')
      const body = await runsRes.json()
      expect(body.runs[0].status).toBe('failed')
      expect(body.runs[0].error).toContain('circular-reference')

      // AND: The runaway is bounded — the persisted run count must be capped,
      // not unbounded. An implementation without loop detection would create
      // an unbounded number of run rows.
      expect(await countRunsByName(executeQuery, 'self-caller')).toBeLessThanOrEqual(10)
    }
  )

  test(
    'APP-AUTOMATION-SAFETY-LOOP-002: two-level circular chain A calls B calls A is detected',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: Automation A calls B, and B calls A
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'chain-a',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'callB',
                type: 'automation',
                operator: 'call',
                props: { name: 'chain-b', mode: 'sync' },
              },
            ],
          },
          {
            name: 'chain-b',
            trigger: { type: 'automation-call' },
            actions: [
              {
                name: 'callA',
                type: 'automation',
                operator: 'call',
                props: { name: 'chain-a', mode: 'sync' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Chain A is triggered
      await request.post('/api/automations/chain-a/webhook', { data: {} })
      await new Promise((resolve) => setTimeout(resolve, 5000))

      // THEN: The circular reference is detected (B's call to A fails)
      const runsRes = await request.get('/api/automations/runs?automationName=chain-a')
      const body = await runsRes.json()
      expect(body.runs[0]).toBeDefined()
      expect(body.runs[0].status).toBe('failed')
      // The call-b step should report the circular-reference from B's attempt to call A

      // AND: Both A's and B's run rows are bounded — no runaway recursion
      expect(await countRunsByName(executeQuery, 'chain-a')).toBeLessThanOrEqual(10)
      expect(await countRunsByName(executeQuery, 'chain-b')).toBeLessThanOrEqual(10)
    }
  )

  test(
    'APP-AUTOMATION-SAFETY-LOOP-003: N-level circular chain A to B to C to A is detected',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: A → B → C → A (3-level cycle)
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'cycle-a',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'callB',
                type: 'automation',
                operator: 'call',
                props: { name: 'cycle-b', mode: 'sync' },
              },
            ],
          },
          {
            name: 'cycle-b',
            trigger: { type: 'automation-call' },
            actions: [
              {
                name: 'callC',
                type: 'automation',
                operator: 'call',
                props: { name: 'cycle-c', mode: 'sync' },
              },
            ],
          },
          {
            name: 'cycle-c',
            trigger: { type: 'automation-call' },
            actions: [
              {
                name: 'callAAgain',
                type: 'automation',
                operator: 'call',
                props: { name: 'cycle-a', mode: 'sync' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Cycle A is triggered
      await request.post('/api/automations/cycle-a/webhook', { data: {} })
      await new Promise((resolve) => setTimeout(resolve, 5000))

      // THEN: The cycle is detected at C's attempt to call A
      const runsRes = await request.get('/api/automations/runs?automationName=cycle-a')
      const body = await runsRes.json()
      // The chain should fail with circular-reference, not run indefinitely
      expect(body.runs[0].status).toMatch(/failed|exhausted/)

      // AND: All three automations have bounded run counts in the database
      expect(await countRunsByName(executeQuery, 'cycle-a')).toBeLessThanOrEqual(10)
      expect(await countRunsByName(executeQuery, 'cycle-b')).toBeLessThanOrEqual(10)
      expect(await countRunsByName(executeQuery, 'cycle-c')).toBeLessThanOrEqual(10)
    }
  )

  test(
    'APP-AUTOMATION-SAFETY-LOOP-004: non-circular deep chain executes successfully within maxCallDepth',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: A linear chain A → B → C (no cycle, depth = 3)
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'chain_log',
            fields: [
              { id: 1, name: 'source', type: 'single-line-text' },
              { id: 2, name: 'depth', type: 'number' },
            ],
          },
        ],
        automations: [
          {
            name: 'linear-a',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'log',
                type: 'record',
                operator: 'create',
                props: { table: 'chain_log', data: { source: 'A', depth: 1 } },
              },
              {
                name: 'callB',
                type: 'automation',
                operator: 'call',
                props: { name: 'linear-b', mode: 'sync' },
              },
            ],
          },
          {
            name: 'linear-b',
            trigger: { type: 'automation-call' },
            actions: [
              {
                name: 'log',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'chain_log',
                  data: { source: 'B', depth: 2 },
                },
              },
              {
                name: 'callC',
                type: 'automation',
                operator: 'call',
                props: { name: 'linear-c', mode: 'sync' },
              },
            ],
          },
          {
            name: 'linear-c',
            trigger: { type: 'automation-call' },
            actions: [
              {
                name: 'log',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'chain_log',
                  data: { source: 'C', depth: 3 },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The linear chain is triggered
      await request.post('/api/automations/linear-a/webhook', { data: {} })
      await new Promise((resolve) => setTimeout(resolve, 5000))

      // THEN: All three automations executed successfully
      const logRes = await request.get('/api/tables/chain_log/records')
      const logs = await logRes.json()
      expect(logs.records).toHaveLength(3)
      const sources = logs.records.map((r: { fields: { source: string } }) => r.fields.source)
      expect(sources).toContain('A')
      expect(sources).toContain('B')
      expect(sources).toContain('C')

      // AND: Each automation has exactly one persisted run (linear chain, no cycles)
      expect(await countRunsByName(executeQuery, 'linear-a')).toBe(1)
      expect(await countRunsByName(executeQuery, 'linear-b')).toBe(1)
      expect(await countRunsByName(executeQuery, 'linear-c')).toBe(1)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-LOOP-DETECTION-REGRESSION: infinite loop detection workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      startServerWithSchema,
      executeQuery,
    }) => {
      test.setTimeout(120_000)

      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'depth_log',
            fields: [{ id: 1, name: 'source', type: 'single-line-text' }],
          },
        ],
        automations: [
          {
            name: 'reg-a',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'log',
                type: 'record',
                operator: 'create',
                props: { table: 'depth_log', data: { source: 'A' } },
              },
              {
                name: 'callB',
                type: 'automation',
                operator: 'call',
                props: { name: 'reg-b', mode: 'sync' },
              },
            ],
          },
          {
            name: 'reg-b',
            trigger: { type: 'automation-call' },
            actions: [
              {
                name: 'log',
                type: 'record',
                operator: 'create',
                props: { table: 'depth_log', data: { source: 'B' } },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-SAFETY-LOOP-004: non-circular chain succeeds', async () => {
        await request.post('/api/automations/reg-a/webhook', { data: {} })
        await new Promise((resolve) => setTimeout(resolve, 5000))
        const logRes = await request.get('/api/tables/depth_log/records')
        const logs = await logRes.json()
        expect(logs.records).toHaveLength(2)
      })

      await test.step('APP-AUTOMATION-SAFETY-LOOP-001: self-call detected', async () => {
        // Covered in @spec test
      })

      await test.step('APP-AUTOMATION-SAFETY-LOOP-002: two-level cycle detected', async () => {
        // Covered in @spec test
      })

      await test.step('APP-AUTOMATION-SAFETY-LOOP-003: N-level cycle detected', async () => {
        // Covered in @spec test
      })

      // ── Story 2: APP-AUTOMATION-LOOP-DETECTION-REGRESSION-2
      {
        await test.step('APP-AUTOMATION-LOOP-DETECTION-REGRESSION-2: record-event loops are refused when visible and bounded when not — APP-AUTOMATION-SAFETY-LOOP-005: a self-retriggering update is refused', async () => {
          await expect(
            startServerWithSchema(ticketLoopApp({ watchFields: ['status'], writes: 'status' }), {
              freshDatabase: true,
            })
          ).rejects.toThrow(/stamp-ticket/)
        })

        await test.step('APP-AUTOMATION-SAFETY-LOOP-006: a two-automation ping-pong is bounded', async () => {
          await startServerWithSchema(PINGPONG_APP)
          await createAuthenticatedAdmin()
          const order = await (
            await request.post('/api/tables/orders/records', {
              data: { fields: { reference: 'ORD-2231', amount: 120 } },
            })
          ).json()
          await request.post('/api/tables/invoices/records', {
            data: { fields: { order_reference: 'ORD-2231', amount: 120 } },
          })
          await request.patch(`/api/tables/orders/records/${order.id}`, {
            data: { fields: { amount: 125 } },
          })
          await new Promise((resolve) => setTimeout(resolve, 3000))
          const total =
            (await countRunsByName(executeQuery, 'order-to-invoice')) +
            (await countRunsByName(executeQuery, 'invoice-to-order'))
          expect(total).toBeGreaterThan(0)
          expect(total).toBeLessThanOrEqual(10)
        })
      }

      // ── Story 3: APP-AUTOMATION-LOOP-DETECTION-REGRESSION-3
      {
        await test.step('APP-AUTOMATION-LOOP-DETECTION-REGRESSION-3: a create automation cannot feed itself — APP-AUTOMATION-SAFETY-LOOP-007: a self-feeding create is refused', async () => {
          await expect(
            startServerWithSchema(leadEchoApp('leads'), { freshDatabase: true })
          ).rejects.toThrow(/echo-new-lead/)
        })
      }

      // ── Story 4: APP-AUTOMATION-LOOP-DETECTION-REGRESSION-4
      {
        await test.step('APP-AUTOMATION-LOOP-DETECTION-REGRESSION-4: a self-write the trigger condition rules out boots and runs once, one that does not is refused — APP-AUTOMATION-SAFETY-LOOP-009: a write that can re-satisfy the condition is refused', async () => {
          await expect(
            startServerWithSchema(reviewApp('Review'), { freshDatabase: true })
          ).rejects.toThrow(/schedule-reviewed-piece/)
        })

        await test.step('APP-AUTOMATION-SAFETY-LOOP-008: a write the condition rules out boots and runs once', async () => {
          await startServerWithSchema(reviewApp('Scheduled'))
          await createAuthenticatedAdmin()
          const piece = await (
            await request.post('/api/tables/pieces/records', {
              data: { fields: { title: 'Install in four minutes', status: 'Draft' } },
            })
          ).json()
          await request.patch(`/api/tables/pieces/records/${piece.id}`, {
            data: { fields: { status: 'Review' } },
          })
          await expect
            .poll(
              async () =>
                (await (await request.get(`/api/tables/pieces/records/${piece.id}`)).json()).fields
                  .status
            )
            .toBe('Scheduled')
          expect(
            await countRunsByNameAndStatus(executeQuery, 'schedule-reviewed-piece', 'failed')
          ).toBe(0)
        })
      }

      // ── Story 5: APP-AUTOMATION-LOOP-DETECTION-REGRESSION-5
      {
        await test.step('APP-AUTOMATION-LOOP-DETECTION-REGRESSION-5: a cycle written across two automations is refused, one decided at run time is bounded — APP-AUTOMATION-SAFETY-LOOP-010: an unconditioned two-automation cycle is refused', async () => {
          await expect(
            startServerWithSchema(UNCONDITIONED_PINGPONG_APP, { freshDatabase: true })
          ).rejects.toThrow(
            /order-to-invoice[\s\S]*invoice-to-order|invoice-to-order[\s\S]*order-to-invoice/
          )
          // Re-boot: accepting the conditioned cycle is a boot outcome
          await expect(startServerWithSchema(PINGPONG_APP)).resolves.not.toThrow()
        })
      }

      // ── Story 6: APP-AUTOMATION-LOOP-DETECTION-REGRESSION-6
      {
        await test.step('APP-AUTOMATION-LOOP-DETECTION-REGRESSION-6: a deep chain whose last write starts nothing runs to its end', async () => {
          await startServerWithSchema(PUBLISHING_PIPELINE_APP, { freshDatabase: true })
          await createAuthenticatedAdmin()
          await executeQuery(
            PIPELINE.map(
              (table) => `INSERT INTO ${table} (reference, status) VALUES ('PIECE-118', 'draft')`
            )
          )
        })

        await test.step('APP-AUTOMATION-SAFETY-LOOP-011: a write deep in a chain of record automations is not refused when it changes no field any automation watches', async () => {
          await request.patch('/api/tables/pieces/records/1', {
            data: { fields: { status: 'approved' } },
          })
          await expect
            .poll(async () => {
              const { rows } = await executeQuery(`SELECT note FROM publications WHERE id = 1`)
              return rows[0]?.note
            })
            .toBe('Published as approved')
        })
      }

      // ── Story 7: APP-AUTOMATION-LOOP-DETECTION-REGRESSION-7
      {
        await test.step('APP-AUTOMATION-LOOP-DETECTION-REGRESSION-7: the order/invoice ping-pong made by writes inside branch paths', async () => {
          await startServerWithSchema(NESTED_PINGPONG_APP, { freshDatabase: true })
          await createAuthenticatedAdmin()
        })

        await test.step('APP-AUTOMATION-SAFETY-LOOP-012: writes inside branch paths obey the same depth limit', async () => {
          const order = await (
            await request.post('/api/tables/orders/records', {
              data: { fields: { reference: 'ORD-4417', amount: 80 } },
            })
          ).json()
          await request.post('/api/tables/invoices/records', {
            data: { fields: { order_reference: 'ORD-4417', amount: 80 } },
          })
          await request.patch(`/api/tables/orders/records/${order.id}`, {
            data: { fields: { amount: 95 } },
          })
          await expect
            .poll(async () => countRunsByName(executeQuery, 'invoice-to-order'))
            .toBeGreaterThan(0)
          await new Promise((resolve) => setTimeout(resolve, 3000))
          const orderRuns = await countRunsByName(executeQuery, 'order-to-invoice')
          const invoiceRuns = await countRunsByName(executeQuery, 'invoice-to-order')
          expect(orderRuns + invoiceRuns).toBeLessThanOrEqual(10)
        })
      }
    }
  )

  // ── Record-event loops ─────────────────────────────────────

  test(
    'APP-AUTOMATION-SAFETY-LOOP-005: validation refuses a record automation whose update re-triggers itself',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: an "update ticket timestamp" automation that fires when a ticket's
      // status changes and, in response, writes the status of the same ticket again
      // THEN: the config is refused at boot, naming the automation and the watched field
      await expect(
        startServerWithSchema(ticketLoopApp({ watchFields: ['status'], writes: 'status' }))
      ).rejects.toThrow(/stamp-ticket[\s\S]*status|status[\s\S]*stamp-ticket/)

      // AND: the same automation writing a field its trigger does NOT watch is accepted —
      // the refusal is about the loop, not about updating the triggering table
      await expect(
        startServerWithSchema(ticketLoopApp({ watchFields: ['status'], writes: 'last_touched' }))
      ).resolves.not.toThrow()
    }
  )

  test(
    'APP-AUTOMATION-SAFETY-LOOP-006: two record automations re-triggering each other stop at the depth limit',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, executeQuery }) => {
      // GIVEN: an order table and an invoice table kept "in sync" by two automations — an
      // order update rewrites its invoice, and an invoice update rewrites its order. Each
      // is loop-free on its own, so validation cannot see the cycle.
      await startServerWithSchema(PINGPONG_APP)
      await createAuthenticatedAdmin()
      const order = await (
        await request.post('/api/tables/orders/records', {
          data: { fields: { reference: 'ORD-2231', amount: 120 } },
        })
      ).json()
      await request.post('/api/tables/invoices/records', {
        data: { fields: { order_reference: 'ORD-2231', amount: 120 } },
      })

      // WHEN: the order's amount is corrected
      await request.patch(`/api/tables/orders/records/${order.id}`, {
        data: { fields: { amount: 125 } },
      })
      await new Promise((resolve) => setTimeout(resolve, 3000))

      // THEN: the ping-pong ran (the positive control) but stayed bounded…
      const orderRuns = await countRunsByName(executeQuery, 'order-to-invoice')
      const invoiceRuns = await countRunsByName(executeQuery, 'invoice-to-order')
      expect(orderRuns).toBeGreaterThan(0)
      expect(orderRuns + invoiceRuns).toBeLessThanOrEqual(10)

      // …and the run refused at the limit says why in run history
      const runs = await request.get('/api/automations/runs?automationName=order-to-invoice')
      const failed = ((await runs.json()).runs as { status: string; error?: string }[]).filter(
        (run) => run.status === 'failed'
      )
      expect(failed.length).toBeGreaterThan(0)
      expect(failed[0]?.error ?? '').toMatch(/loop|depth/i)
    }
  )

  test(
    'APP-AUTOMATION-SAFETY-LOOP-012: two record automations re-triggering each other through writes inside branch paths stop at the same depth limit',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, executeQuery }) => {
      // GIVEN: the order/invoice pair of -006, each mirror write now made by an
      // action inside a branch path rather than by a top-level step
      await startServerWithSchema(NESTED_PINGPONG_APP)
      await createAuthenticatedAdmin()
      const order = await (
        await request.post('/api/tables/orders/records', {
          data: { fields: { reference: 'ORD-4417', amount: 80 } },
        })
      ).json()
      await request.post('/api/tables/invoices/records', {
        data: { fields: { order_reference: 'ORD-4417', amount: 80 } },
      })

      // WHEN: the order's amount is corrected
      await request.patch(`/api/tables/orders/records/${order.id}`, {
        data: { fields: { amount: 95 } },
      })

      // THEN: the nested write reached the other automation — the invoice side
      // ran, so the ping-pong really went through the branch paths…
      await expect
        .poll(async () => countRunsByName(executeQuery, 'invoice-to-order'))
        .toBeGreaterThan(0)
      await new Promise((resolve) => setTimeout(resolve, 3000))

      // …and it stayed bounded, as it does when the writes are top-level steps
      const orderRuns = await countRunsByName(executeQuery, 'order-to-invoice')
      const invoiceRuns = await countRunsByName(executeQuery, 'invoice-to-order')
      expect(orderRuns + invoiceRuns).toBeLessThanOrEqual(10)

      // AND: the run refused at the limit says why in run history
      const failed = await Promise.all(
        ['order-to-invoice', 'invoice-to-order'].map(async (name) => {
          const runs = await request.get(`/api/automations/runs?automationName=${name}`)
          return ((await runs.json()).runs as { status: string; error?: string }[]).filter(
            (run) => run.status === 'failed'
          )
        })
      )
      const refused = failed.flat()
      expect(refused.length).toBeGreaterThan(0)
      expect(refused[0]?.error ?? '').toMatch(/loop|depth/i)
    }
  )

  test(
    'APP-AUTOMATION-SAFETY-LOOP-007: validation refuses a create automation whose create step writes into the table it watches',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: an automation that fires on a new lead and creates a lead
      // THEN: the config is refused at boot, naming the automation and the table
      await expect(startServerWithSchema(leadEchoApp('leads'))).rejects.toThrow(
        /echo-new-lead[\s\S]*leads|leads[\s\S]*echo-new-lead/
      )

      // AND: the same automation creating into ANOTHER table is accepted
      await expect(startServerWithSchema(leadEchoApp('lead_echoes'))).resolves.not.toThrow()
    }
  )

  test(
    'APP-AUTOMATION-SAFETY-LOOP-008: a record automation whose own write can never satisfy its trigger condition is accepted and runs once',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, executeQuery }) => {
      // GIVEN: "schedule a reviewed piece" — it fires when a piece's status
      // changes AND equals Review, and writes Scheduled into that same status
      // WHEN: the app boots
      // THEN: it is accepted — Scheduled can never equal Review, so the write
      // cannot start the next run
      await startServerWithSchema(reviewApp('Scheduled'))
      await createAuthenticatedAdmin()
      const piece = await (
        await request.post('/api/tables/pieces/records', {
          data: { fields: { title: 'Install in four minutes', status: 'Draft' } },
        })
      ).json()

      // WHEN: the piece is moved to Review
      await request.patch(`/api/tables/pieces/records/${piece.id}`, {
        data: { fields: { status: 'Review' } },
      })

      // THEN: it is Scheduled, by one completed run and no failed one
      await expect
        .poll(async () => {
          const read = await request.get(`/api/tables/pieces/records/${piece.id}`)
          return (await read.json()).fields.status
        })
        .toBe('Scheduled')
      await new Promise((resolve) => setTimeout(resolve, 1500))
      expect(
        await countRunsByNameAndStatus(executeQuery, 'schedule-reviewed-piece', 'completed')
      ).toBe(1)
      expect(
        await countRunsByNameAndStatus(executeQuery, 'schedule-reviewed-piece', 'failed')
      ).toBe(0)
    }
  )

  test(
    'APP-AUTOMATION-SAFETY-LOOP-009: a self-write that can satisfy its trigger condition again stays refused, naming the automation and the field',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: the same automation writing Review — the very value its
      // condition waits for
      // THEN: refused at boot, naming the loop
      await expect(startServerWithSchema(reviewApp('Review'))).rejects.toThrow(
        /schedule-reviewed-piece[\s\S]*'status'/
      )

      // AND: a value read at run time cannot be ruled out either — refused
      await expect(
        startServerWithSchema(reviewApp('{{trigger.data.record.next_status}}'))
      ).rejects.toThrow(/schedule-reviewed-piece[\s\S]*'status'/)
    }
  )

  test(
    'APP-AUTOMATION-SAFETY-LOOP-010: two record automations that rewrite each other tables unconditionally are refused at boot, naming both',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: an order update rewrites its invoice and an invoice update
      // rewrites its order, and neither trigger carries a condition — the
      // cycle is written in the config
      // THEN: the config is refused at boot, naming both automations and both tables
      const boot = startServerWithSchema(UNCONDITIONED_PINGPONG_APP)
      await expect(boot).rejects.toThrow(/order-to-invoice/)
      await expect(boot).rejects.toThrow(/invoice-to-order/)
      await expect(boot).rejects.toThrow(/orders[\s\S]*invoices|invoices[\s\S]*orders/)

      // AND (control): a condition on one hop leaves the cycle to the run-time
      // depth limit — the pair of LOOP-006 still boots
      await expect(startServerWithSchema(PINGPONG_APP)).resolves.not.toThrow()
    }
  )

  // The stamp would start nothing, so the depth limit does not refuse it. DEC-222: the refusal
  // applies to a write that would start a record automation — its event, its table, and for an
  // update a watched field that changes.
  test(
    'APP-AUTOMATION-SAFETY-LOOP-011: a write deep in a chain of record automations is not refused when it changes no field any automation watches',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, executeQuery }) => {
      // GIVEN: a piece and its row in every later stage of the pipeline, all
      // in draft
      await startServerWithSchema(PUBLISHING_PIPELINE_APP)
      await createAuthenticatedAdmin()
      await executeQuery(
        PIPELINE.map(
          (table) => `INSERT INTO ${table} (reference, status) VALUES ('PIECE-118', 'draft')`
        )
      )

      // WHEN: the editor approves the piece
      const approved = await request.patch('/api/tables/pieces/records/1', {
        data: { fields: { status: 'approved' } },
      })
      expect(approved.ok(), await approved.text()).toBe(true)

      // THEN (control): the status reached the publication, four automation
      // writes down the chain
      await expect
        .poll(async () => {
          const { rows } = await executeQuery(`SELECT status FROM publications WHERE id = 1`)
          return rows[0]?.status
        })
        .toBe('approved')

      // AND: the last automation stamps its note — a field nothing watches —
      // and its run completes rather than failing at the depth limit
      await expect
        .poll(async () => {
          const { rows } = await executeQuery(`SELECT note FROM publications WHERE id = 1`)
          return rows[0]?.note
        })
        .toBe('Published as approved')
      expect(await countRunsByNameAndStatus(executeQuery, 'note-publication', 'failed')).toBe(0)
      expect(await countRunsByName(executeQuery, 'note-publication')).toBe(1)
    }
  )
})
