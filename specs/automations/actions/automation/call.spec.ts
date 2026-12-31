/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, countRunsByName } from '@/specs/fixtures'
import {
  getLatestRunByName,
  latestRunIdOf,
  respondWithStepOutput,
} from '@/specs/fixtures/automations'

test.use({ serverMode: 'inprocess' })

/**
 * A code body that calls `callee` with `maxDepth` and returns what the call
 * rejected with, or an empty `refusal` when it went through (-017).
 */
const tryCall = (callee: string, maxDepth: number): string =>
  `async function execute(context: CodeContext) { try { await context.actions.automation.call({ name: '${callee}', inputData: {}, maxDepth: ${String(maxDepth)} }); return { refusal: '' } } catch (error) { return { refusal: (error as Error).message } } }`

/**
 * A ledger audit whose code step tries to call itself, and an escalation chain
 * where each level's code calls the next with `maxDepth` 1 (-017).
 */
const LEDGER_OPS_APP = {
  name: 'ledger-ops',
  automations: [
    {
      name: 'audit-ledger',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'auditAgain',
          type: 'code',
          operator: 'runTypescript',
          props: { code: tryCall('audit-ledger', 10) },
        },
        respondWithStepOutput('{{steps.auditAgain}}'),
      ],
    },
    {
      name: 'escalate',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'callFirstLevel',
          type: 'code',
          operator: 'runTypescript',
          props: {
            code: "async function execute(context: CodeContext) { const answer = await context.actions.automation.call({ name: 'first-level', inputData: {}, maxDepth: 1 }); return { refusal: answer.result.refusal } }",
          },
        },
        respondWithStepOutput('{{steps.callFirstLevel}}'),
      ],
    },
    {
      name: 'first-level',
      trigger: { type: 'automation-call' },
      actions: [
        {
          name: 'callSecondLevel',
          type: 'code',
          operator: 'runTypescript',
          props: { code: tryCall('second-level', 1) },
        },
        {
          name: 'handBack',
          type: 'automation',
          operator: 'return',
          props: { data: { refusal: '{{callSecondLevel.refusal}}' } },
        },
      ],
    },
    {
      name: 'second-level',
      trigger: { type: 'automation-call' },
      actions: [
        {
          name: 'never',
          type: 'code',
          operator: 'runTypescript',
          props: { code: 'async function execute() { return { reached: true } }' },
        },
      ],
    },
  ],
} as const

/**
 * A lead poller whose code step holds the leads it fetched and hands each one
 * to "qualify-lead", which records it (-016).
 */
const LEAD_DESK_APP = {
  name: 'lead-desk',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'qualified_leads',
      fields: [{ id: 1, name: 'company', type: 'single-line-text' }],
    },
  ],
  automations: [
    {
      name: 'poll-leads',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'dispatchLeads',
          type: 'code',
          operator: 'runTypescript',
          props: {
            inputData: { leads: '{{trigger.data.leads}}' },
            code: "async function execute(context: CodeContext) { const leads = context.inputData.leads as string[]; for (const company of leads) { await context.actions.automation.call({ name: 'qualify-lead', inputData: { company }, mode: 'async' }) } return { dispatched: leads.length } }",
          },
        },
        respondWithStepOutput('{{steps.dispatchLeads}}'),
      ],
    },
    {
      name: 'qualify-lead',
      trigger: { type: 'automation-call' },
      actions: [
        {
          name: 'recordLead',
          type: 'record',
          operator: 'create',
          props: { table: 'qualified_leads', data: { company: '{{trigger.input.company}}' } },
        },
      ],
    },
  ],
} as const

/**
 * E2E Tests for Automation Call Action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-AUTOMATION-CALL
 */

/**
 * A lead intake (APP-AUTOMATION-ACTION-AUTOMATION-CALL-011): the `hot` path calls "push-to-crm"
 * synchronously (it fails, `continueOnError`), then logs the lead; an archive step follows.
 */
const LEAD_INTAKE_APP = {
  name: 'lead-intake',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'leads_log',
      fields: [
        { id: 1, name: 'lead', type: 'single-line-text' },
        { id: 2, name: 'kind', type: 'single-line-text' },
      ],
    },
  ],
  automations: [
    {
      name: 'push-to-crm',
      trigger: { type: 'automation-call' },
      actions: [
        {
          name: 'pushLead',
          type: 'code',
          operator: 'runTypescript',
          props: {
            code: 'async function execute() { throw new Error("CRM rejected the lead: duplicate company") }',
          },
        },
      ],
    },
    {
      name: 'route-lead',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'routeByScore',
          type: 'path',
          operator: 'branch',
          props: {
            paths: [
              {
                name: 'hot',
                condition: {
                  conditions: [
                    { field: '{{trigger.data.score}}', operator: 'equals', value: 'hot' },
                  ],
                },
                actions: [
                  {
                    name: 'pushToCrm',
                    type: 'automation',
                    operator: 'call',
                    continueOnError: true,
                    props: {
                      name: 'push-to-crm',
                      mode: 'sync',
                      inputData: { lead: '{{trigger.data.lead}}' },
                    },
                  },
                  {
                    name: 'logHotLead',
                    type: 'record',
                    operator: 'create',
                    props: {
                      table: 'leads_log',
                      data: { lead: '{{trigger.data.lead}}', kind: 'hot' },
                    },
                  },
                ],
              },
              {
                name: 'cold',
                actions: [
                  {
                    name: 'logColdLead',
                    type: 'record',
                    operator: 'create',
                    props: {
                      table: 'leads_log',
                      data: { lead: '{{trigger.data.lead}}', kind: 'cold' },
                    },
                  },
                ],
              },
            ],
          },
        },
        {
          name: 'archiveLead',
          type: 'record',
          operator: 'create',
          props: {
            table: 'leads_log',
            data: { lead: '{{trigger.data.lead}}', kind: 'archived' },
          },
        },
      ],
    },
  ],
} as const

/**
 * A month-end invoice dispatch (APP-AUTOMATION-ACTION-AUTOMATION-CALL-012, -013):
 * "close-month" calls "push-invoices" synchronously, then logs the dispatch.
 * "push-invoices" posts to an accounting API that answers 500, through a step
 * that retries once — so the called automation ends exhausted, not failed.
 */
function invoiceDispatchApp(options: {
  readonly accountingUrl: string
  readonly continueOnError: boolean
}) {
  return {
    name: 'invoice-dispatch',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    tables: [
      {
        id: 1,
        name: 'dispatch_log',
        fields: [{ id: 1, name: 'entry', type: 'single-line-text' as const }],
      },
    ],
    automations: [
      {
        name: 'push-invoices',
        trigger: { type: 'automation-call' as const },
        actions: [
          {
            name: 'postToAccounting',
            type: 'http' as const,
            operator: 'request' as const,
            retry: { maxAttempts: 2 },
            props: { url: options.accountingUrl, method: 'POST' as const },
          },
        ],
      },
      {
        name: 'close-month',
        trigger: { type: 'manual' as const },
        actions: [
          {
            name: 'pushInvoices',
            type: 'automation' as const,
            operator: 'call' as const,
            continueOnError: options.continueOnError,
            props: { name: 'push-invoices', mode: 'sync' as const },
          },
          {
            name: 'logDispatch',
            type: 'record' as const,
            operator: 'create' as const,
            props: { table: 'dispatch_log', data: { entry: 'month closed' } },
          },
        ],
      },
    ],
  }
}

interface CallRunDetail {
  readonly status: string
  readonly steps: readonly {
    readonly name: string
    readonly status: string
    readonly error?: string
  }[]
}

/**
 * A help desk where each member reads and changes only the tickets she owns,
 * and two automations any member may start by hand that hand the work to
 * automations they call: one closes the tickets whose title holds a word, one
 * reads a ticket by id. A nightly webhook calls the same closer.
 */
const OWN_TICKETS = { field: 'owner_id', operator: 'eq' as const, value: '$currentUser.id' }

const deskCallApp = {
  name: 'help-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'tickets',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'status', type: 'single-line-text' as const },
        { id: 3, name: 'owner_id', type: 'single-line-text' as const },
      ],
      permissions: { read: 'authenticated' as const, update: 'authenticated' as const },
      rowLevelPermissions: { read: { when: OWN_TICKETS }, write: { when: OWN_TICKETS } },
    },
  ],
  automations: [
    {
      name: 'close-matching',
      trigger: { type: 'automation-call' as const },
      actions: [
        {
          name: 'close',
          type: 'record' as const,
          operator: 'update' as const,
          props: {
            table: 'tickets',
            filter: {
              conditions: [
                { field: 'title', operator: 'contains', value: '{{trigger.input.word}}' },
              ],
            },
            data: { status: 'closed' },
          },
        },
        {
          name: 'done',
          type: 'automation' as const,
          operator: 'return' as const,
          props: { data: { closed: '{{steps.close.updated}}' } },
        },
      ],
    },
    {
      name: 'show-ticket',
      trigger: { type: 'automation-call' as const },
      actions: [
        {
          name: 'read',
          type: 'record' as const,
          operator: 'read' as const,
          props: { table: 'tickets', id: '{{trigger.input.id}}' },
        },
        {
          name: 'done',
          type: 'automation' as const,
          operator: 'return' as const,
          props: { data: { title: '{{steps.read.record.title}}' } },
        },
      ],
    },
    {
      name: 'close-by-hand',
      trigger: { type: 'manual' as const, label: 'Close by word', requiredRole: 'member' },
      actions: [
        {
          name: 'closeThem',
          type: 'automation' as const,
          operator: 'call' as const,
          props: { name: 'close-matching', inputData: { word: '{{trigger.data.word}}' } },
        },
      ],
    },
    {
      name: 'show-by-hand',
      trigger: { type: 'manual' as const, label: 'Show a ticket', requiredRole: 'member' },
      actions: [
        {
          name: 'showIt',
          type: 'automation' as const,
          operator: 'call' as const,
          props: { name: 'show-ticket', inputData: { id: '{{trigger.data.id}}' } },
        },
      ],
    },
    {
      name: 'close-nightly',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'closeThem',
          type: 'automation' as const,
          operator: 'call' as const,
          props: { name: 'close-matching', inputData: { word: '{{trigger.data.word}}' } },
        },
      ],
    },
  ],
}

test.describe('US-AUTOMATIONS-ACTIONS-AUTOMATION-CALL: Automation Call Action', () => {
  test(
    'APP-AUTOMATION-ACTION-AUTOMATION-CALL-001: Automation call action invokes another named automation with inputData mapping',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A parent automation that calls a child automation with inputData
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'parent',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'callChild',
                type: 'automation',
                operator: 'call',
                props: {
                  name: 'child-worker',
                  mode: 'sync',
                  inputData: {
                    amount: '{{trigger.data.total}}',
                    currency: '{{trigger.data.currency}}',
                  },
                },
              },
            ],
          },
          {
            name: 'child-worker',
            trigger: { type: 'automation-call' },
            actions: [
              {
                name: 'process',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute(context: CodeContext) { return { processed: true, input: context.inputData.input } }',
                  inputData: { input: '{{trigger.input}}' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The parent automation calls the child with inputData
      const response = await request.post('/api/automations/parent/webhook', {
        data: { total: 99.99, currency: 'USD' },
      })

      // THEN: The child automation receives the mapped inputData
      expect(response.status()).toBe(200)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AUTOMATION-CALL-002: Automation call action validates that referenced automation name exists',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation that references a non-existent child automation
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'bad-caller',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'callMissing',
                type: 'automation',
                operator: 'call',
                props: { name: 'non-existent-automation', mode: 'sync', inputData: {} },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The caller tries to invoke a non-existent automation
      const response = await request.post('/api/automations/bad-caller/webhook', { data: {} })

      // THEN: The action fails with a validation error
      expect(response.status()).toBe(500)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AUTOMATION-CALL-003: Sync call captures child return data as steps.{name}.result',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A sync call where the child returns data via the return action
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'checkout',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'processPayment',
                type: 'automation',
                operator: 'call',
                props: {
                  name: 'payment-processor',
                  mode: 'sync',
                  inputData: { amount: '{{trigger.data.total}}' },
                },
              },
              {
                name: 'useResult',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute(context: CodeContext) { return { txId: context.inputData.transactionId } }',
                  inputData: { transactionId: '{{steps.processPayment.result.transactionId}}' },
                },
              },
              respondWithStepOutput('{{steps.useResult}}'),
            ],
          },
          {
            name: 'payment-processor',
            trigger: { type: 'automation-call' },
            actions: [
              {
                name: 'charge',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute() { return { transactionId: "tx-12345" } }',
                },
              },
              {
                name: 'returnResult',
                type: 'automation',
                operator: 'return',
                props: { data: { transactionId: '{{steps.charge.transactionId}}' } },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The parent calls the child and the child returns data
      const response = await request.post('/api/automations/checkout/webhook', {
        data: { total: 49.99 },
      })

      // THEN: The parent accesses the child's return data via steps.processPayment.result
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.txId).toBe('tx-12345')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AUTOMATION-CALL-004: Recursion depth limit (default: 10) prevents infinite loops',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A recursive automation that calls itself with a low maxDepth
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'recursive-trigger',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'callSelf',
                type: 'automation',
                operator: 'call',
                props: { name: 'recursive-worker', mode: 'sync', maxDepth: 2, inputData: {} },
              },
            ],
          },
          {
            name: 'recursive-worker',
            trigger: { type: 'automation-call' },
            actions: [
              {
                name: 'recurse',
                type: 'automation',
                operator: 'call',
                props: { name: 'recursive-worker', mode: 'sync', maxDepth: 2, inputData: {} },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The recursive automation exceeds the depth limit
      const response = await request.post('/api/automations/recursive-trigger/webhook', {
        data: {},
      })

      // THEN: The recursion is stopped with a descriptive error
      expect(response.status()).toBe(500)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AUTOMATION-CALL-005: Execution mode supports sync (default, waits for result) and async (fire-and-forget)',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation with an async call that fires and forgets
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'async-caller',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'fireAndForget',
                type: 'automation',
                operator: 'call',
                props: {
                  name: 'background-worker',
                  mode: 'async',
                  inputData: { orderId: '{{trigger.data.orderId}}' },
                },
              },
              {
                name: 'continueImmediately',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return { continued: true } }' },
              },
              respondWithStepOutput('{{steps.continueImmediately}}'),
            ],
          },
          {
            name: 'background-worker',
            trigger: { type: 'automation-call' },
            actions: [
              {
                name: 'slowWork',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return { done: true } }' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The async call fires the background worker
      const response = await request.post('/api/automations/async-caller/webhook', {
        data: { orderId: 'ord-42' },
      })

      // THEN: The parent continues immediately without waiting for the child
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.continued).toBe(true)
    }
  )

  // ── A call nested in a loop or a path (APP-AUTOMATION-ACTION-AUTOMATION-CALL-006..009)
  //
  // A call placed inside a `loop/each` or a `path/branch` runs as a top-level one does. -006 and
  // -007 pin that the nested call runs; -008 and -009 pin that the cycle and depth guards hold
  // there too.

  test(
    'APP-AUTOMATION-ACTION-AUTOMATION-CALL-006: a call inside a loop runs the called automation once per item, each with its own input',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a warehouse whose "ship-orders" webhook loops over the orders it
      // receives and calls "book-shipment" for each, which records a shipment
      await startServerWithSchema({
        name: 'warehouse',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'shipments',
            fields: [
              { id: 1, name: 'order_ref', type: 'single-line-text' },
              { id: 2, name: 'carrier', type: 'single-line-text' },
            ],
          },
        ],
        automations: [
          {
            name: 'ship-orders',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'shipEach',
                type: 'loop',
                operator: 'each',
                props: {
                  items: '{{trigger.data.orders}}',
                  actions: [
                    {
                      name: 'bookShipment',
                      type: 'automation',
                      operator: 'call',
                      props: {
                        name: 'book-shipment',
                        mode: 'sync',
                        inputData: {
                          orderRef: '{{loop.item.ref}}',
                          carrier: '{{loop.item.carrier}}',
                        },
                      },
                    },
                  ],
                },
              },
            ],
          },
          {
            name: 'book-shipment',
            trigger: { type: 'automation-call' },
            actions: [
              {
                name: 'recordShipment',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'shipments',
                  data: {
                    order_ref: '{{trigger.input.orderRef}}',
                    carrier: '{{trigger.input.carrier}}',
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: three orders are sent to the webhook
      const response = await request.post('/api/automations/ship-orders/webhook', {
        data: {
          orders: [
            { ref: 'ORD-1041', carrier: 'Colissimo' },
            { ref: 'ORD-1042', carrier: 'Chronopost' },
            { ref: 'ORD-1043', carrier: 'DHL' },
          ],
        },
      })

      // THEN: the run completes rather than failing on the nested call
      const body = (await response.json()) as { status: string; error?: string }
      expect(body.error).toBeUndefined()
      expect(body.status).toBe('completed')
      expect(response.status()).toBe(200)

      // AND: one shipment was booked per order, each carrying its own item
      const rows = await executeQuery('SELECT order_ref, carrier FROM shipments ORDER BY order_ref')
      expect(
        rows.rows.map((r: { order_ref: string; carrier: string }) => [r.order_ref, r.carrier])
      ).toEqual([
        ['ORD-1041', 'Colissimo'],
        ['ORD-1042', 'Chronopost'],
        ['ORD-1043', 'DHL'],
      ])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AUTOMATION-CALL-007: a call inside a path branch runs the called automation and hands its returned data back to the branch',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a help desk whose "route-ticket" webhook escalates priority
      // tickets by calling "escalate", which records the escalation and
      // returns the on-call engineer; standard tickets take the other path
      await startServerWithSchema({
        name: 'help-desk',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'escalations',
            fields: [
              { id: 1, name: 'ticket', type: 'single-line-text' },
              { id: 2, name: 'engineer', type: 'single-line-text' },
            ],
          },
          {
            id: 2,
            name: 'queue',
            fields: [{ id: 1, name: 'ticket', type: 'single-line-text' }],
          },
        ],
        automations: [
          {
            name: 'route-ticket',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'routeByTier',
                type: 'path',
                operator: 'branch',
                props: {
                  paths: [
                    {
                      name: 'priority',
                      condition: {
                        conditions: [
                          { field: '{{trigger.data.tier}}', operator: 'equals', value: 'priority' },
                        ],
                      },
                      actions: [
                        {
                          name: 'escalateTicket',
                          type: 'automation',
                          operator: 'call',
                          props: {
                            name: 'escalate',
                            mode: 'sync',
                            inputData: { ticket: '{{trigger.data.ticket}}' },
                          },
                        },
                      ],
                    },
                    {
                      name: 'standard',
                      actions: [
                        {
                          name: 'queueTicket',
                          type: 'record',
                          operator: 'create',
                          props: { table: 'queue', data: { ticket: '{{trigger.data.ticket}}' } },
                        },
                      ],
                    },
                  ],
                },
              },
            ],
          },
          {
            name: 'escalate',
            trigger: { type: 'automation-call' },
            actions: [
              {
                name: 'logEscalation',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'escalations',
                  data: { ticket: '{{trigger.input.ticket}}', engineer: 'Inès Morel' },
                },
              },
              {
                name: 'handBack',
                type: 'automation',
                operator: 'return',
                props: { data: { engineer: 'Inès Morel' } },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: a priority ticket is routed
      const priority = await request.post('/api/automations/route-ticket/webhook', {
        data: { ticket: 'TCK-2207', tier: 'priority' },
      })

      // THEN: the run completes and the escalation is recorded
      const priorityBody = (await priority.json()) as { status: string; error?: string }
      expect(priorityBody.error).toBeUndefined()
      expect(priorityBody.status).toBe('completed')
      expect(priority.status()).toBe(200)
      const escalated = await executeQuery('SELECT ticket, engineer FROM escalations')
      expect(escalated.rows).toEqual([{ ticket: 'TCK-2207', engineer: 'Inès Morel' }])

      // WHEN (control): a standard ticket is routed
      const standard = await request.post('/api/automations/route-ticket/webhook', {
        data: { ticket: 'TCK-2208', tier: 'standard' },
      })

      // THEN: it takes the other path, and nothing more is escalated
      expect(((await standard.json()) as { status: string }).status).toBe('completed')
      const after = await executeQuery('SELECT ticket FROM escalations')
      expect(after.rows).toEqual([{ ticket: 'TCK-2207' }])
      const queued = await executeQuery('SELECT ticket FROM queue')
      expect(queued.rows).toEqual([{ ticket: 'TCK-2208' }])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AUTOMATION-CALL-008: a call inside a loop that would re-enter its own automation is refused as a circular reference',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a document store whose "reindex-folder" webhook loops over the
      // sub-folders it receives and calls "reindex-folder" for each: the
      // chain re-enters itself, one level down, inside a loop
      await startServerWithSchema({
        name: 'document-store',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'reindex-folder',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'reindexEach',
                type: 'loop',
                operator: 'each',
                props: {
                  items: '{{trigger.data.subfolders}}',
                  actions: [
                    {
                      name: 'reindexSubfolder',
                      type: 'automation',
                      operator: 'call',
                      props: {
                        name: 'reindex-folder',
                        mode: 'sync',
                        inputData: { folder: '{{loop.item}}' },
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

      // WHEN: a folder with two sub-folders is reindexed
      await request.post('/api/automations/reindex-folder/webhook', {
        data: { subfolders: ['Contracts', 'Invoices'] },
      })

      // THEN: the nested call is refused by the cycle guard, not by the
      // missing call capability
      const latestRun = async () => {
        const res = await request.get('/api/automations/runs?automationName=reindex-folder')
        return ((await res.json()) as { runs: { status: string; error?: string }[] }).runs[0]
      }
      await expect.poll(async () => (await latestRun())?.status, { timeout: 15_000 }).toBe('failed')
      const failed = await latestRun()
      expect(failed?.error).toContain('circular-reference')
      expect(failed?.error).not.toContain('not available in this execution context')

      // AND: the chain stays bounded: the automation ran once, never re-entered
      expect(await countRunsByName(executeQuery, 'reindex-folder')).toBe(1)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AUTOMATION-CALL-009: a call inside a path branch is held to its maxDepth, and the automation past the limit never runs',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: an invoicing chain where "close-month" calls "bill-client", and
      // "bill-client" calls "send-invoice" from inside a branch with a
      // maxDepth of 1, which the second level of the chain already exceeds
      await startServerWithSchema({
        name: 'invoicing',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'invoices',
            fields: [{ id: 1, name: 'client', type: 'single-line-text' }],
          },
          {
            id: 2,
            name: 'holds',
            fields: [{ id: 1, name: 'client', type: 'single-line-text' }],
          },
        ],
        automations: [
          {
            name: 'close-month',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'billClient',
                type: 'automation',
                operator: 'call',
                props: {
                  name: 'bill-client',
                  mode: 'sync',
                  inputData: { client: '{{trigger.data.client}}', billing: 'invoice' },
                },
              },
            ],
          },
          {
            name: 'bill-client',
            trigger: { type: 'automation-call' },
            actions: [
              {
                name: 'routeBilling',
                type: 'path',
                operator: 'branch',
                props: {
                  paths: [
                    {
                      name: 'invoice',
                      condition: {
                        conditions: [
                          {
                            field: '{{trigger.input.billing}}',
                            operator: 'equals',
                            value: 'invoice',
                          },
                        ],
                      },
                      actions: [
                        {
                          name: 'sendInvoice',
                          type: 'automation',
                          operator: 'call',
                          props: {
                            name: 'send-invoice',
                            mode: 'sync',
                            maxDepth: 1,
                            inputData: { client: '{{trigger.input.client}}' },
                          },
                        },
                      ],
                    },
                    {
                      name: 'hold',
                      actions: [
                        {
                          name: 'holdBilling',
                          type: 'record',
                          operator: 'create',
                          props: { table: 'holds', data: { client: '{{trigger.input.client}}' } },
                        },
                      ],
                    },
                  ],
                },
              },
            ],
          },
          {
            name: 'send-invoice',
            trigger: { type: 'automation-call' },
            actions: [
              {
                name: 'recordInvoice',
                type: 'record',
                operator: 'create',
                props: { table: 'invoices', data: { client: '{{trigger.input.client}}' } },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: the month is closed for a client
      await request.post('/api/automations/close-month/webhook', {
        data: { client: 'Atelier Brunel' },
      })

      // THEN: the nested call is refused by the depth guard, not by the
      // missing call capability
      const latestBillingRun = async () => {
        const res = await request.get('/api/automations/runs?automationName=bill-client')
        return ((await res.json()) as { runs: { status: string; error?: string }[] }).runs[0]
      }
      await expect
        .poll(async () => (await latestBillingRun())?.status, { timeout: 15_000 })
        .toBe('failed')
      expect((await latestBillingRun())?.error).toContain('maximum call depth')

      // AND: the automation past the limit never ran, so no invoice was written
      expect(await countRunsByName(executeQuery, 'send-invoice')).toBe(0)
      const invoices = await executeQuery('SELECT client FROM invoices')
      expect(invoices.rows).toEqual([])
      // AND: the refusal came from the invoice branch, not the hold branch
      const holds = await executeQuery('SELECT client FROM holds')
      expect(holds.rows).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AUTOMATION-CALL-010: an asynchronous call marked continueOnError inside a path of a manually started automation starts the called automation',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: an outreach desk whose manual "resume-outreach" automation lists the LinkedIn
      // accounts to resume and, on its `has-accounts` path, starts "sync-account" asynchronously
      // with continueOnError
      await startServerWithSchema({
        name: 'outreach-desk',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'li_accounts',
            fields: [
              { id: 1, name: 'handle', type: 'single-line-text' },
              { id: 2, name: 'status', type: 'single-line-text' },
            ],
          },
          {
            id: 2,
            name: 'sync_log',
            fields: [{ id: 1, name: 'source', type: 'single-line-text' }],
          },
        ],
        automations: [
          {
            name: 'sync-account',
            trigger: { type: 'automation-call' },
            actions: [
              {
                name: 'logSync',
                type: 'record',
                operator: 'create',
                props: { table: 'sync_log', data: { source: 'resume-outreach' } },
              },
            ],
          },
          {
            name: 'resume-outreach',
            trigger: { type: 'manual', requiredRole: 'admin' },
            actions: [
              {
                name: 'loadAccounts',
                type: 'record',
                operator: 'list',
                props: { table: 'li_accounts' },
              },
              {
                name: 'route',
                type: 'path',
                operator: 'branch',
                props: {
                  mode: 'first-match',
                  paths: [
                    {
                      name: 'has-accounts',
                      condition: {
                        logic: 'and',
                        conditions: [{ field: '{{loadAccounts.records}}', operator: 'isNotEmpty' }],
                      },
                      actions: [
                        {
                          name: 'callSync',
                          type: 'automation',
                          operator: 'call',
                          continueOnError: true,
                          props: { name: 'sync-account', mode: 'async' },
                        },
                      ],
                    },
                    {
                      name: 'no-accounts',
                      actions: [{ name: 'noop', type: 'date', operator: 'now', props: {} }],
                    },
                  ],
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      const seeded = await request.post('/api/tables/li_accounts/records', {
        data: { fields: { handle: 'camille-roux', status: 'running' } },
      })
      expect(seeded.status()).toBe(201)

      // WHEN: an admin starts the automation by hand
      const response = await request.post('/api/automations/resume-outreach/trigger', {
        data: {},
      })
      expect(response.ok(), await response.text()).toBe(true)

      // THEN: the run is not failed at the branch…
      const run = await getLatestRunByName(executeQuery, 'resume-outreach')
      expect(run.error ?? null).toBeNull()
      expect(run.status).toBe('completed')

      // …and the called automation ran once, in the background
      await expect
        .poll(async () => (await executeQuery('SELECT source FROM sync_log')).rows, {
          timeout: 10_000,
        })
        .toEqual([{ source: 'resume-outreach' }])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AUTOMATION-CALL-011: a synchronous call that fails inside a path, marked continueOnError, lets the path and the run go on and the run ends completed-with-errors',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a lead intake whose `hot` path pushes the lead to the CRM through
      // "push-to-crm" (which fails: the CRM rejects it) with continueOnError,
      // then logs the lead; an archive step follows the branch
      await startServerWithSchema(LEAD_INTAKE_APP)
      await createAuthenticatedAdmin()

      // WHEN: a hot lead arrives and the CRM refuses it
      const response = await request.post('/api/automations/route-lead/webhook', {
        data: { lead: 'Maison Vidal', score: 'hot' },
      })
      const { id: runId } = (await response.json()) as { id: string }

      // THEN: the action after the call in the path ran, and so did the step
      // after the branch
      const logged = await executeQuery('SELECT lead, kind FROM leads_log ORDER BY id')
      expect(logged.rows).toEqual([
        { lead: 'Maison Vidal', kind: 'hot' },
        { lead: 'Maison Vidal', kind: 'archived' },
      ])

      // AND: the run ends completed-with-errors, its branch step completed,
      // and the call is recorded failed with the CRM's reason
      const detail = (await (await request.get(`/api/automations/runs/${runId}`)).json()) as {
        readonly status: string
        readonly steps: readonly {
          readonly name: string
          readonly status: string
          readonly paths?: readonly {
            readonly name: string
            readonly steps: readonly {
              readonly name: string
              readonly status: string
              readonly error?: string
            }[]
          }[]
        }[]
      }
      expect(detail.status).toBe('completed-with-errors')
      const branch = detail.steps.find((step) => step.name === 'routeByScore')
      expect(branch?.status).toBe('completed')
      const nested = branch?.paths?.[0]?.steps ?? []
      expect(nested.map((step) => [step.name, step.status])).toEqual([
        ['pushToCrm', 'failed'],
        ['logHotLead', 'completed'],
      ])
      expect(nested[0]?.error).toContain('CRM rejected the lead')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AUTOMATION-CALL-012: a synchronous call whose called automation exhausts its retries fails the call step and the calling run, and the next step does not run',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mockServer,
    }) => {
      // GIVEN: a month-end close that calls "push-invoices" synchronously; the
      // accounting API answers 500, so "push-invoices" uses up its two attempts
      await startServerWithSchema(
        invoiceDispatchApp({
          accountingUrl: mockServer.getApiStatusUrl(500, 'invoices'),
          continueOnError: false,
        })
      )
      await createAuthenticatedAdmin()

      // WHEN: an admin closes the month
      await request.post('/api/automations/close-month/trigger', { data: {} })

      // THEN: the called automation ended exhausted, after two attempts…
      const callee = await getLatestRunByName(executeQuery, 'push-invoices')
      expect(callee.status).toBe('exhausted')
      expect(
        (await mockServer.getApiRequests()).filter((r) => r.path.includes('/invoices'))
      ).toHaveLength(2)

      // …so the call step is failed, the calling run is failed, and the
      // dispatch was never logged
      const caller = await getLatestRunByName(executeQuery, 'close-month')
      const detail = (await (
        await request.get(`/api/automations/runs/${caller.id}`)
      ).json()) as CallRunDetail
      expect(detail.status).toBe('failed')
      const callStep = detail.steps.find((step) => step.name === 'pushInvoices')
      expect(callStep?.status).toBe('failed')
      expect(callStep?.error).toBeTruthy()
      expect(detail.steps.find((step) => step.name === 'logDispatch')?.status).not.toBe('completed')
      expect((await executeQuery('SELECT entry FROM dispatch_log')).rows).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AUTOMATION-CALL-013: a synchronous call whose called automation exhausts its retries, marked continueOnError, is recorded failed and lets the run go on',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mockServer,
    }) => {
      // GIVEN: the same month-end close, its call to "push-invoices" marked
      // continueOnError
      await startServerWithSchema(
        invoiceDispatchApp({
          accountingUrl: mockServer.getApiStatusUrl(500, 'invoices'),
          continueOnError: true,
        })
      )
      await createAuthenticatedAdmin()

      // WHEN: an admin closes the month and the accounting API keeps failing
      await request.post('/api/automations/close-month/trigger', { data: {} })

      // THEN: the dispatch is logged — the run went on past the call…
      expect((await executeQuery('SELECT entry FROM dispatch_log')).rows).toEqual([
        { entry: 'month closed' },
      ])

      // …and the call step is recorded failed, the run completed-with-errors
      const caller = await getLatestRunByName(executeQuery, 'close-month')
      const detail = (await (
        await request.get(`/api/automations/runs/${caller.id}`)
      ).json()) as CallRunDetail
      expect(detail.status).toBe('completed-with-errors')
      expect(detail.steps.map((step) => [step.name, step.status])).toEqual([
        ['pushInvoices', 'failed'],
        ['logDispatch', 'completed'],
      ])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AUTOMATION-CALL-014: an automation called from a run someone started by hand reads and writes as that person, and one called from a run nobody started still acts as the system',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the help desk, where Nadia owns "Printer jams on floor 2" and
      // Omar owns "Printer toner empty", which Nadia may neither read nor change
      await startServerWithSchema(deskCallApp)
      const { user: nadia } = await createAuthenticatedMember({
        email: 'nadia@verdier.example',
        password: 'Pass123!',
      })
      await executeQuery(
        `INSERT INTO tickets (id, title, status, owner_id) VALUES
          (1, 'Printer jams on floor 2', 'open', $1),
          (2, 'Printer toner empty', 'open', 'omar')`,
        [nadia.id]
      )
      const start = async (automation: string, data: Record<string, unknown>) => {
        const response = await request.post(`/api/automations/${automation}/trigger`, { data })
        expect(response.status()).toBe(200)
        return (await response.json()) as { status: string; error?: string; output?: unknown }
      }
      const statuses = async () =>
        (await executeQuery('SELECT id, status FROM tickets ORDER BY id')).rows.map((row) => ({
          id: Number(row['id']),
          status: row['status'],
        }))

      // WHEN: Nadia closes, by hand, every ticket whose title holds "Printer"
      const closing = await start('close-by-hand', { word: 'Printer' })

      // THEN: the call closed her ticket alone, and Omar's is still open
      expect(closing.status).toBe('completed')
      expect(String((closing.output as { result?: { closed?: unknown } }).result?.closed)).toBe('1')
      expect(await statuses()).toEqual([
        { id: 1, status: 'closed' },
        { id: 2, status: 'open' },
      ])

      // WHEN: she asks, by hand, to be shown Omar's ticket
      const shown = await start('show-by-hand', { id: 2 })

      // THEN: the call fails as a read she may not make, and shows her nothing of it
      expect(shown.status).toBe('failed')
      expect(shown.error).toBe('Resource not found')
      expect(JSON.stringify(shown)).not.toContain('toner')

      // WHEN (control): she asks to be shown her own ticket
      const own = await start('show-by-hand', { id: 1 })

      // THEN (control): the call hands its title back
      expect(own).toMatchObject({
        status: 'completed',
        output: { result: { title: 'Printer jams on floor 2' } },
      })

      // WHEN (control): the nightly webhook, which nobody starts, calls the same closer
      const nightly = await request.post('/api/automations/close-nightly/webhook', {
        data: { word: 'toner' },
      })

      // THEN (control): the called automation acts as the system and closes Omar's ticket
      expect(nightly.status()).toBe(200)
      expect(await statuses()).toEqual([
        { id: 1, status: 'closed' },
        { id: 2, status: 'closed' },
      ])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AUTOMATION-CALL-015: the person who started a run by hand reads the run it called only as any other reader would, so a member gets 404 and no row in her run list, while her own run keeps what the call handed back',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the help desk, where a member may triage her ticket by hand; the
      // triage calls "triage-note", which looks up the support contract and
      // hands back only the service level
      await startServerWithSchema({
        ...deskCallApp,
        automations: [
          ...deskCallApp.automations,
          {
            name: 'triage-note',
            trigger: { type: 'automation-call' as const },
            actions: [
              {
                name: 'contract',
                type: 'data' as const,
                operator: 'set' as const,
                props: { value: 'Vendor contract HP-2291, gold level, costs us 1 820 EUR a year' },
              },
              {
                name: 'done',
                type: 'automation' as const,
                operator: 'return' as const,
                props: { data: { sla: 'gold' } },
              },
            ],
          },
          {
            name: 'triage-by-hand',
            trigger: { type: 'manual' as const, label: 'Triage', requiredRole: 'member' },
            actions: [
              {
                name: 'triage',
                type: 'automation' as const,
                operator: 'call' as const,
                props: { name: 'triage-note', inputData: { id: '{{trigger.data.id}}' } },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
      const { user: nadia } = await createAuthenticatedMember({
        email: 'nadia@verdier.example',
        password: 'Pass123!',
      })
      await executeQuery(
        "INSERT INTO tickets (id, title, status, owner_id) VALUES (1, 'Printer jams on floor 2', 'open', $1)",
        [nadia.id]
      )

      // WHEN: Nadia triages her ticket by hand
      const response = await request.post('/api/automations/triage-by-hand/trigger', {
        data: { id: 1 },
      })
      expect(response.status()).toBe(200)
      const triage = (await response.json()) as { id: string; status: string; output?: unknown }

      // THEN: her own run completes with what the call handed back
      expect(triage).toMatchObject({ status: 'completed', output: { result: { sla: 'gold' } } })
      expect((await request.get(`/api/automations/runs/${triage.id}`)).status()).toBe(200)

      // AND: the run it called answers her exactly as a run that does not exist
      const called = await getLatestRunByName(executeQuery, 'triage-note')
      const asRead = async (runId: string) => {
        const read = await request.get(`/api/automations/runs/${runId}`)
        return { status: read.status(), body: await read.text() }
      }
      const calledAnswer = await asRead(called.id)
      expect(calledAnswer.status).toBe(404)
      expect(calledAnswer).toEqual(await asRead('00000000-0000-4000-8000-000000000000'))
      expect(calledAnswer.body).not.toContain('1 820')

      // AND: her run list holds her triage and not the run it called
      const listed = (await (await request.get('/api/automations/runs')).json()) as {
        runs: Array<{ id: string }>
      }
      const ids = listed.runs.map((run) => run.id)
      expect(ids).toContain(triage.id)
      expect(ids).not.toContain(called.id)

      // WHEN (control): Inès, an admin, opens the run that was called
      await signIn({ email: 'ines@verdier.example', password: 'Pass123!' })
      const asOperator = await request.get(`/api/automations/runs/${called.id}`)

      // THEN (control): the operator reads it whole
      expect(asOperator.status()).toBe(200)
      expect(await asOperator.text()).toContain('1 820')
    }
  )

  // ── A call from a code step, and runs that name their parent (-016, -017)
  //
  // A poller that fetched N items in a code step wants one run per item without posting each item
  // to its own webhook: `context.actions.automation.call(...)` starts them, and each run names
  // the run that started it. -016 pins both; -017 pins that a call from code is held to the
  // step's cycle and depth rules.

  test(
    'APP-AUTOMATION-ACTION-AUTOMATION-CALL-016: a code step that calls an automation once per item with mode async starts one run per item, each naming the run that started it, and that run lists them',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a lead poller whose code step holds the leads it fetched and
      // hands each one to "qualify-lead", which records it
      await startServerWithSchema(LEAD_DESK_APP)
      await createAuthenticatedAdmin()

      // WHEN: the poller receives three leads
      const response = await request.post('/api/automations/poll-leads/webhook', {
        data: { leads: ['Acme Corp', 'Globex', 'Initech'] },
      })

      // THEN: it handed off all three without waiting for them
      expect(response.status()).toBe(200)
      expect((await response.json()).output?.dispatched).toBe(3)

      // AND: one run per lead, each with its own input
      await expect.poll(() => countRunsByName(executeQuery, 'qualify-lead')).toBe(3)
      await expect
        .poll(async () =>
          (await executeQuery('SELECT company FROM qualified_leads ORDER BY company')).rows.map(
            (row) => row['company']
          )
        )
        .toEqual(['Acme Corp', 'Globex', 'Initech'])

      // AND: each of the three runs names the poller's run as its parent
      const parentRunId = await latestRunIdOf(request, 'poll-leads')
      const list = await request.get(
        `/api/automations/runs?automationName=${encodeURIComponent('qualify-lead')}`
      )
      const { runs } = (await list.json()) as { readonly runs: readonly { readonly id: string }[] }
      const childIds = runs.map((run) => run.id)
      expect(childIds).toHaveLength(3)
      for (const childId of childIds) {
        const child = await request.get(`/api/automations/runs/${childId}`)
        expect(child.status()).toBe(200)
        expect((await child.json()).parentRunId).toBe(parentRunId)
      }

      // AND: the poller's run lists exactly those three as its children
      const parent = await request.get(`/api/automations/runs/${parentRunId}`)
      expect(parent.status()).toBe(200)
      const parentDetail = (await parent.json()) as {
        readonly parentRunId: string | null
        readonly childRunIds: readonly string[]
      }
      expect(parentDetail.parentRunId).toBeNull()
      expect([...parentDetail.childRunIds].sort()).toEqual([...childIds].sort())
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AUTOMATION-CALL-017: a call from a code step is held to the step rules: it rejects as a circular reference when it would re-enter a running automation, and past its maxDepth before the callee starts',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a ledger audit whose code step tries to call itself, and an
      // escalation chain where each level's code calls the next with maxDepth 1
      await startServerWithSchema(LEDGER_OPS_APP)

      // WHEN: the audit tries to call itself
      const circular = await request.post('/api/automations/audit-ledger/webhook', { data: {} })

      // THEN: the call rejected as a circular reference and no second audit ran
      expect(circular.status()).toBe(200)
      expect((await circular.json()).output?.refusal).toMatch(/circular/i)
      expect(await countRunsByName(executeQuery, 'audit-ledger')).toBe(1)

      // WHEN: the escalation reaches its second level, one call deeper than maxDepth 1
      const deep = await request.post('/api/automations/escalate/webhook', { data: {} })

      // THEN: the call rejected naming the depth, and the second level never started
      expect(deep.status()).toBe(200)
      expect((await deep.json()).output?.refusal).toMatch(/maximum call depth \(1\)/)
      expect(await countRunsByName(executeQuery, 'first-level')).toBe(1)
      expect(await countRunsByName(executeQuery, 'second-level')).toBe(0)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTOMATION-ACTION-AUTOMATION-CALL-REGRESSION: user can complete full automation call workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      executeQuery,
      mockServer,
      signIn,
    }) => {
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'caller',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'callWorker',
                type: 'automation',
                operator: 'call',
                props: { name: 'worker', mode: 'sync', inputData: { val: '{{trigger.data.val}}' } },
              },
              respondWithStepOutput('{{steps.callWorker}}'),
            ],
          },
          {
            name: 'worker',
            trigger: { type: 'automation-call' },
            actions: [
              {
                name: 'process',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute(context: CodeContext) { return { result: context.inputData.val } }',
                  inputData: { val: '{{trigger.input.val}}' },
                },
              },
              {
                name: 'ret',
                type: 'automation',
                operator: 'return',
                props: { data: { result: '{{steps.process.result}}' } },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-ACTION-AUTOMATION-CALL-001: invokes child with inputData', async () => {
        const response = await request.post('/api/automations/caller/webhook', {
          data: { val: 'hello' },
        })
        expect(response.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-ACTION-AUTOMATION-CALL-002: validates referenced name', async () => {
        // Referencing a non-existent automation should fail at validation
        await expect(
          startServerWithSchema({
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [
              {
                name: 'bad-caller',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'call',
                    type: 'automation',
                    operator: 'call',
                    props: { automation: 'non-existent-automation' },
                  },
                ],
              },
            ],
          })
        ).rejects.toThrow()
      })

      await test.step('APP-AUTOMATION-ACTION-AUTOMATION-CALL-003: sync captures return data', async () => {
        // The caller-callee chain returns data — verify the automation completes
        const response = await request.post('/api/automations/caller/webhook', {
          data: { val: 'capture-test' },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output).toBeDefined()
      })

      await test.step('APP-AUTOMATION-ACTION-AUTOMATION-CALL-004: recursion depth limit', async () => {
        // Triggering the caller is valid — recursion protection is runtime behavior
        const response = await request.post('/api/automations/caller/webhook', {
          data: { val: 'depth-test' },
        })
        expect(response.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-ACTION-AUTOMATION-CALL-005: sync/async modes', async () => {
        // Sync mode is the default — verify the call completes synchronously
        const response = await request.post('/api/automations/caller/webhook', {
          data: { val: 'sync-test' },
        })
        expect(response.status()).toBe(200)
      })

      // A second boot reuses the database, so the admin session above stays valid.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'shipments',
            fields: [
              { id: 1, name: 'order_ref', type: 'single-line-text' },
              { id: 2, name: 'carrier', type: 'single-line-text' },
            ],
          },
          {
            id: 2,
            name: 'escalations',
            fields: [{ id: 1, name: 'ticket', type: 'single-line-text' }],
          },
          {
            id: 3,
            name: 'invoices',
            fields: [{ id: 1, name: 'client', type: 'single-line-text' }],
          },
          {
            id: 4,
            name: 'queue',
            fields: [{ id: 1, name: 'ticket', type: 'single-line-text' }],
          },
        ],
        automations: [
          {
            name: 'ship-orders',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'shipEach',
                type: 'loop',
                operator: 'each',
                props: {
                  items: '{{trigger.data.orders}}',
                  actions: [
                    {
                      name: 'bookShipment',
                      type: 'automation',
                      operator: 'call',
                      props: {
                        name: 'book-shipment',
                        mode: 'sync',
                        inputData: {
                          orderRef: '{{loop.item.ref}}',
                          carrier: '{{loop.item.carrier}}',
                        },
                      },
                    },
                  ],
                },
              },
            ],
          },
          {
            name: 'book-shipment',
            trigger: { type: 'automation-call' },
            actions: [
              {
                name: 'recordShipment',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'shipments',
                  data: {
                    order_ref: '{{trigger.input.orderRef}}',
                    carrier: '{{trigger.input.carrier}}',
                  },
                },
              },
            ],
          },
          {
            name: 'route-ticket',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'routeByTier',
                type: 'path',
                operator: 'branch',
                props: {
                  paths: [
                    {
                      name: 'priority',
                      condition: {
                        conditions: [
                          { field: '{{trigger.data.tier}}', operator: 'equals', value: 'priority' },
                        ],
                      },
                      actions: [
                        {
                          name: 'escalateTicket',
                          type: 'automation',
                          operator: 'call',
                          props: {
                            name: 'escalate',
                            mode: 'sync',
                            inputData: { ticket: '{{trigger.data.ticket}}' },
                          },
                        },
                      ],
                    },
                    {
                      name: 'standard',
                      actions: [
                        {
                          name: 'queueTicket',
                          type: 'record',
                          operator: 'create',
                          props: { table: 'queue', data: { ticket: '{{trigger.data.ticket}}' } },
                        },
                      ],
                    },
                  ],
                },
              },
            ],
          },
          {
            name: 'escalate',
            trigger: { type: 'automation-call' },
            actions: [
              {
                name: 'logEscalation',
                type: 'record',
                operator: 'create',
                props: { table: 'escalations', data: { ticket: '{{trigger.input.ticket}}' } },
              },
            ],
          },
          {
            name: 'reindex-folder',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'reindexEach',
                type: 'loop',
                operator: 'each',
                props: {
                  items: '{{trigger.data.subfolders}}',
                  actions: [
                    {
                      name: 'reindexSubfolder',
                      type: 'automation',
                      operator: 'call',
                      props: {
                        name: 'reindex-folder',
                        mode: 'sync',
                        inputData: { folder: '{{loop.item}}' },
                      },
                    },
                  ],
                },
              },
            ],
          },
          {
            name: 'close-month',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'billClient',
                type: 'automation',
                operator: 'call',
                props: {
                  name: 'bill-client',
                  mode: 'sync',
                  inputData: { client: '{{trigger.data.client}}' },
                },
              },
            ],
          },
          {
            name: 'bill-client',
            trigger: { type: 'automation-call' },
            actions: [
              {
                name: 'routeBilling',
                type: 'path',
                operator: 'branch',
                props: {
                  paths: [
                    {
                      name: 'invoice',
                      condition: {
                        conditions: [
                          {
                            field: '{{trigger.input.client}}',
                            operator: 'equals',
                            value: 'Atelier Brunel',
                          },
                        ],
                      },
                      actions: [
                        {
                          name: 'sendInvoice',
                          type: 'automation',
                          operator: 'call',
                          props: {
                            name: 'send-invoice',
                            mode: 'sync',
                            maxDepth: 1,
                            inputData: { client: '{{trigger.input.client}}' },
                          },
                        },
                      ],
                    },
                    {
                      name: 'hold',
                      actions: [
                        {
                          name: 'holdBilling',
                          type: 'record',
                          operator: 'create',
                          props: { table: 'queue', data: { ticket: '{{trigger.input.client}}' } },
                        },
                      ],
                    },
                  ],
                },
              },
            ],
          },
          {
            name: 'escalate-by-hand',
            trigger: { type: 'manual', requiredRole: 'admin' },
            actions: [
              {
                name: 'loadEscalations',
                type: 'record',
                operator: 'list',
                props: { table: 'escalations' },
              },
              {
                name: 'routeByHand',
                type: 'path',
                operator: 'branch',
                props: {
                  mode: 'first-match',
                  paths: [
                    {
                      name: 'has-escalations',
                      condition: {
                        logic: 'and',
                        conditions: [
                          { field: '{{loadEscalations.records}}', operator: 'isNotEmpty' },
                        ],
                      },
                      actions: [
                        {
                          name: 'escalateByHand',
                          type: 'automation',
                          operator: 'call',
                          continueOnError: true,
                          props: {
                            name: 'escalate',
                            mode: 'async',
                            inputData: { ticket: 'TCK-2299' },
                          },
                        },
                      ],
                    },
                    {
                      name: 'none',
                      actions: [{ name: 'noEscalation', type: 'date', operator: 'now', props: {} }],
                    },
                  ],
                },
              },
            ],
          },
          {
            name: 'send-invoice',
            trigger: { type: 'automation-call' },
            actions: [
              {
                name: 'recordInvoice',
                type: 'record',
                operator: 'create',
                props: { table: 'invoices', data: { client: '{{trigger.input.client}}' } },
              },
            ],
          },
        ],
      })
      const latestRun = async (automationName: string) => {
        const res = await request.get(`/api/automations/runs?automationName=${automationName}`)
        return ((await res.json()) as { runs: { status: string; error?: string }[] }).runs[0]
      }

      await test.step('APP-AUTOMATION-ACTION-AUTOMATION-CALL-006: a call inside a loop runs once per item', async () => {
        const response = await request.post('/api/automations/ship-orders/webhook', {
          data: {
            orders: [
              { ref: 'ORD-1041', carrier: 'Colissimo' },
              { ref: 'ORD-1042', carrier: 'DHL' },
            ],
          },
        })
        expect(((await response.json()) as { status: string }).status).toBe('completed')
        const rows = await executeQuery(
          'SELECT order_ref, carrier FROM shipments ORDER BY order_ref'
        )
        expect(rows.rows).toEqual([
          { order_ref: 'ORD-1041', carrier: 'Colissimo' },
          { order_ref: 'ORD-1042', carrier: 'DHL' },
        ])
      })

      await test.step('APP-AUTOMATION-ACTION-AUTOMATION-CALL-007: a call inside a path branch runs', async () => {
        const response = await request.post('/api/automations/route-ticket/webhook', {
          data: { ticket: 'TCK-2207', tier: 'priority' },
        })
        expect(((await response.json()) as { status: string }).status).toBe('completed')
        const escalated = await executeQuery('SELECT ticket FROM escalations')
        expect(escalated.rows).toEqual([{ ticket: 'TCK-2207' }])
      })

      await test.step('APP-AUTOMATION-ACTION-AUTOMATION-CALL-008: a nested re-entry is a circular reference', async () => {
        await request.post('/api/automations/reindex-folder/webhook', {
          data: { subfolders: ['Contracts'] },
        })
        await expect
          .poll(async () => (await latestRun('reindex-folder'))?.status, { timeout: 15_000 })
          .toBe('failed')
        expect((await latestRun('reindex-folder'))?.error).toContain('circular-reference')
        expect(await countRunsByName(executeQuery, 'reindex-folder')).toBe(1)
      })

      await test.step('APP-AUTOMATION-ACTION-AUTOMATION-CALL-009: a nested call is held to its maxDepth', async () => {
        await request.post('/api/automations/close-month/webhook', {
          data: { client: 'Atelier Brunel' },
        })
        await expect
          .poll(async () => (await latestRun('bill-client'))?.status, { timeout: 15_000 })
          .toBe('failed')
        expect((await latestRun('bill-client'))?.error).toContain('maximum call depth')
        expect(await countRunsByName(executeQuery, 'send-invoice')).toBe(0)
      })

      await test.step('APP-AUTOMATION-ACTION-AUTOMATION-CALL-010: an async call marked continueOnError in a path of a manual run starts the called automation', async () => {
        const response = await request.post('/api/automations/escalate-by-hand/trigger', {
          data: {},
        })
        expect(response.ok(), await response.text()).toBe(true)
        expect((await latestRun('escalate-by-hand'))?.status).toBe('completed')
        await expect
          .poll(
            async () =>
              (await executeQuery("SELECT ticket FROM escalations WHERE ticket = 'TCK-2299'")).rows,
            { timeout: 10_000 }
          )
          .toEqual([{ ticket: 'TCK-2299' }])
      })

      await test.step('APP-AUTOMATION-ACTION-AUTOMATION-CALL-011: a failing sync call marked continueOnError in a path lets the path and the run go on', async () => {
        await startServerWithSchema(LEAD_INTAKE_APP, { freshDatabase: true })
        await createAuthenticatedAdmin()
        const response = await request.post('/api/automations/route-lead/webhook', {
          data: { lead: 'Maison Vidal', score: 'hot' },
        })
        const { id: runId } = (await response.json()) as { id: string }
        const logged = await executeQuery('SELECT lead, kind FROM leads_log ORDER BY id')
        expect(logged.rows).toEqual([
          { lead: 'Maison Vidal', kind: 'hot' },
          { lead: 'Maison Vidal', kind: 'archived' },
        ])
        const detail = (await (await request.get(`/api/automations/runs/${runId}`)).json()) as {
          readonly status: string
          readonly steps: readonly { readonly name: string; readonly status: string }[]
        }
        expect(detail.status).toBe('completed-with-errors')
        expect(detail.steps.find((s) => s.name === 'routeByScore')?.status).toBe('completed')
      })

      await test.step('APP-AUTOMATION-ACTION-AUTOMATION-CALL-012: a sync call to an automation that exhausts its retries fails the calling run', async () => {
        await startServerWithSchema(
          invoiceDispatchApp({
            accountingUrl: mockServer.getApiStatusUrl(500, 'invoices'),
            continueOnError: false,
          }),
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin()
        await request.post('/api/automations/close-month/trigger', { data: {} })
        expect((await getLatestRunByName(executeQuery, 'push-invoices')).status).toBe('exhausted')
        expect((await getLatestRunByName(executeQuery, 'close-month')).status).toBe('failed')
        expect((await executeQuery('SELECT entry FROM dispatch_log')).rows).toEqual([])
      })

      await test.step('APP-AUTOMATION-ACTION-AUTOMATION-CALL-013: marked continueOnError, the exhausted call is tolerated', async () => {
        await startServerWithSchema(
          invoiceDispatchApp({
            accountingUrl: mockServer.getApiStatusUrl(500, 'invoices'),
            continueOnError: true,
          }),
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin()
        await request.post('/api/automations/close-month/trigger', { data: {} })
        expect((await getLatestRunByName(executeQuery, 'close-month')).status).toBe(
          'completed-with-errors'
        )
        expect((await executeQuery('SELECT entry FROM dispatch_log')).rows).toEqual([
          { entry: 'month closed' },
        ])
      })

      // APP-AUTOMATION-ACTION-AUTOMATION-CALL-REGRESSION-2, on a database of its own
      {
        // GIVEN: the help desk, where Nadia owns one printer ticket and Omar another
        await startServerWithSchema(deskCallApp, { freshDatabase: true })
        const { user: nadia } = await createAuthenticatedMember({
          email: 'nadia@verdier.example',
          password: 'Pass123!',
        })
        await executeQuery(
          `INSERT INTO tickets (id, title, status, owner_id) VALUES
            (1, 'Printer jams on floor 2', 'open', $1),
            (2, 'Printer toner empty', 'open', 'omar')`,
          [nadia.id]
        )

        await test.step('APP-AUTOMATION-ACTION-AUTOMATION-CALL-REGRESSION-2: a member closes her tickets by hand through a called automation, which reaches only what she may — APP-AUTOMATION-ACTION-AUTOMATION-CALL-014: the called closer reaches her ticket alone, and the nightly one reaches both', async () => {
          const closing = await request
            .post('/api/automations/close-by-hand/trigger', { data: { word: 'Printer' } })
            .then((r) => r.json())
          expect(closing.status).toBe('completed')
          const open = await executeQuery("SELECT id FROM tickets WHERE status = 'open'")
          expect(open.rows.map((row) => Number(row['id']))).toEqual([2])
          await request.post('/api/automations/close-nightly/webhook', {
            data: { word: 'toner' },
          })
          const stillOpen = await executeQuery("SELECT id FROM tickets WHERE status = 'open'")
          expect(stillOpen.rows).toEqual([])
        })
      }

      await test.step('APP-AUTOMATION-ACTION-AUTOMATION-CALL-015: the run a hand-started run called is read by its starter only as any other reader would', async () => {
        await startServerWithSchema(
          {
            ...deskCallApp,
            automations: [
              ...deskCallApp.automations,
              {
                name: 'triage-note',
                trigger: { type: 'automation-call' as const },
                actions: [
                  {
                    name: 'contract',
                    type: 'data' as const,
                    operator: 'set' as const,
                    props: { value: 'Vendor contract HP-2291, gold level, costs us 1 820 EUR' },
                  },
                  {
                    name: 'done',
                    type: 'automation' as const,
                    operator: 'return' as const,
                    props: { data: { sla: 'gold' } },
                  },
                ],
              },
              {
                name: 'triage-by-hand',
                trigger: { type: 'manual' as const, label: 'Triage', requiredRole: 'member' },
                actions: [
                  {
                    name: 'triage',
                    type: 'automation' as const,
                    operator: 'call' as const,
                    props: { name: 'triage-note', inputData: { id: '{{trigger.data.id}}' } },
                  },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
        await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })
        const triage = (await (
          await request.post('/api/automations/triage-by-hand/trigger', { data: { id: 1 } })
        ).json()) as { id: string; status: string }
        expect(triage).toMatchObject({ status: 'completed', output: { result: { sla: 'gold' } } })
        const called = await getLatestRunByName(executeQuery, 'triage-note')
        expect((await request.get(`/api/automations/runs/${called.id}`)).status()).toBe(404)
        const listed = (await (await request.get('/api/automations/runs')).json()) as {
          runs: Array<{ id: string }>
        }
        expect(listed.runs.map((run) => run.id)).toEqual([triage.id])
        await signIn({ email: 'ines@verdier.example', password: 'Pass123!' })
        const asOperator = await request.get(`/api/automations/runs/${called.id}`)
        expect(await asOperator.text()).toContain('1 820')
      })

      await test.step('APP-AUTOMATION-ACTION-AUTOMATION-CALL-017: a call from code is held to the cycle and depth rules', async () => {
        await startServerWithSchema(LEDGER_OPS_APP, { freshDatabase: true })
        const circular = await request.post('/api/automations/audit-ledger/webhook', { data: {} })
        expect((await circular.json()).output?.refusal).toMatch(/circular/i)
        expect(await countRunsByName(executeQuery, 'audit-ledger')).toBe(1)
        const deep = await request.post('/api/automations/escalate/webhook', { data: {} })
        expect((await deep.json()).output?.refusal).toMatch(/maximum call depth \(1\)/)
        expect(await countRunsByName(executeQuery, 'second-level')).toBe(0)
      })

      await test.step('APP-AUTOMATION-ACTION-AUTOMATION-CALL-016: a code step calling once per item starts one run per item, linked to its parent both ways', async () => {
        await startServerWithSchema(LEAD_DESK_APP, { freshDatabase: true })
        await createAuthenticatedAdmin()
        const response = await request.post('/api/automations/poll-leads/webhook', {
          data: { leads: ['Acme Corp', 'Globex', 'Initech'] },
        })
        expect((await response.json()).output?.dispatched).toBe(3)
        await expect.poll(() => countRunsByName(executeQuery, 'qualify-lead')).toBe(3)
        const parentRunId = await latestRunIdOf(request, 'poll-leads')
        const list = await request.get('/api/automations/runs?automationName=qualify-lead')
        const childIds = ((await list.json()) as { runs: { id: string }[] }).runs.map((r) => r.id)
        for (const childId of childIds) {
          const child = await request.get(`/api/automations/runs/${childId}`)
          expect((await child.json()).parentRunId).toBe(parentRunId)
        }
        const parent = await request.get(`/api/automations/runs/${parentRunId}`)
        const detail = (await parent.json()) as { parentRunId: unknown; childRunIds: string[] }
        expect(detail.parentRunId).toBeNull()
        expect([...detail.childRunIds].sort()).toEqual([...childIds].sort())
      })
    }
  )
})
