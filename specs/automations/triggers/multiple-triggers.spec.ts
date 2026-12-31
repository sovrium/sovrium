/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { MCP_AUTH, asApiKey } from '@/specs/fixtures/mcp'
import type { AppEncoded } from '@/domain/models/app'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/** The trigger keys of one automation, as an author writes them. */
type TriggerKeys = Pick<NonNullable<AppEncoded['automations']>[number], 'trigger' | 'triggers'>

/**
 * E2E Tests for Multiple Triggers
 *
 * User Story: US-AUTOMATIONS-TRIGGERS-MULTIPLE-TRIGGERS
 * Source: docs/user-stories/as-developer/automations/triggers/multiple-triggers.md
 * Decision: DEC-408
 *
 * The refusals of -006 and -011 are decode-time; the other criteria read the runtime, which runs
 * each entry, names the run after its trigger and filters the history on that name.
 */

/** Every run of an automation, as the runs API returns it to an admin. */
async function runsOf(
  request: APIRequestContext,
  automationName: string,
  triggerName?: string
): Promise<
  ReadonlyArray<{
    readonly triggerType: string
    readonly triggerName: string
    readonly startedAt: string | null
  }>
> {
  const query = new URLSearchParams({ automationName })
  if (triggerName !== undefined) query.set('triggerName', triggerName)
  const response = await request.get(`/api/automations/runs?${query.toString()}`)
  expect(response.status()).toBe(200)
  return ((await response.json()) as { runs: never[] }).runs
}

/** A table that records which trigger started each run. */
const triggerLogTable = {
  id: 1,
  name: 'trigger_log',
  fields: [
    { id: 1, name: 'started_by_type', type: 'single-line-text' },
    { id: 2, name: 'started_by_name', type: 'single-line-text' },
  ],
} as const

/** The action that writes `{{trigger.type}}` and `{{trigger.name}}` into the log. */
const logTrigger = {
  name: 'logTrigger',
  type: 'record',
  operator: 'create',
  props: {
    table: 'trigger_log',
    data: { started_by_type: '{{trigger.type}}', started_by_name: '{{trigger.name}}' },
  },
} as const

/** The rows of the trigger log, oldest first. */
async function triggerLog(
  request: APIRequestContext
): Promise<ReadonlyArray<{ readonly type: string; readonly name: string }>> {
  const response = await request.get('/api/tables/trigger_log/records')
  expect(response.status()).toBe(200)
  const { records } = (await response.json()) as {
    records: ReadonlyArray<{ fields: Record<string, string> }>
  }
  return records.map((record) => ({
    type: record.fields['started_by_type'] ?? '',
    name: record.fields['started_by_name'] ?? '',
  }))
}

test.describe('US-AUTOMATIONS-TRIGGERS-MULTIPLE-TRIGGERS: Multiple triggers', () => {
  // ============================================================================
  // @spec tests - one per acceptance criterion
  // ============================================================================

  test(
    'APP-AUTOMATION-TRIGGER-MULTIPLE-001: an automation with a schedule and a webhook runs on each, and every run records the trigger that started it',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      test.setTimeout(30_000)

      // GIVEN: a stock sync that runs on a schedule and on demand from the
      // warehouse system, its two triggers unnamed (each named after its type)
      await startServerWithSchema({
        name: 'warehouse',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'sync-stock',
            triggers: [
              { type: 'cron', expression: '*/2 * * * * *', timezone: 'UTC' },
              { type: 'webhook', method: 'POST' },
            ],
            actions: [
              {
                name: 'count',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return { synced: 42 } }' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: the warehouse calls the webhook, and the schedule fires on its own
      const call = await request.post('/api/automations/sync-stock/webhook', {
        data: { sku: 'CHAIR-OAK-01' },
      })
      expect(call.status()).toBe(200)

      // THEN: both roads started a run, each recorded with its trigger's type
      // and name
      await expect
        .poll(async () => (await runsOf(request, 'sync-stock')).map((run) => run.triggerName), {
          timeout: 15_000,
        })
        .toEqual(expect.arrayContaining(['cron', 'webhook']))
      const runs = await runsOf(request, 'sync-stock')
      expect(runs).toContainEqual(
        expect.objectContaining({ triggerType: 'webhook', triggerName: 'webhook' })
      )
      expect(runs).toContainEqual(
        expect.objectContaining({ triggerType: 'cron', triggerName: 'cron' })
      )
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-MULTIPLE-002: a run reads the type and the name of the trigger that started it',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: an invoice reminder an accounting tool calls through a webhook
      // named `accounting-hook`, and an operator can start by hand through a
      // manual trigger named `operator`; its one step logs which trigger fired
      await startServerWithSchema({
        name: 'billing',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [triggerLogTable],
        automations: [
          {
            name: 'remind-unpaid-invoices',
            triggers: [
              { name: 'accounting-hook', type: 'webhook', method: 'POST' },
              { name: 'operator', type: 'manual', label: 'Send reminders', requiredRole: 'admin' },
            ],
            actions: [logTrigger],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: the accounting tool calls the webhook, then an admin presses the button
      expect(
        (
          await request.post('/api/automations/remind-unpaid-invoices/webhook', { data: {} })
        ).status()
      ).toBe(200)
      expect(
        (await request.post('/api/automations/remind-unpaid-invoices/trigger', { data: {} })).ok()
      ).toBeTruthy()

      // THEN: each run read its own trigger at {{trigger.type}} and {{trigger.name}}
      expect(await triggerLog(request)).toEqual([
        { type: 'webhook', name: 'accounting-hook' },
        { type: 'manual', name: 'operator' },
      ])
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-MULTIPLE-003: the run history filters the runs of one automation by the trigger that started them',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: an export the BI tool calls twice a day and an operator once
      await startServerWithSchema({
        name: 'reporting',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'export-sales',
            triggers: [
              { name: 'bi-tool', type: 'webhook', method: 'POST' },
              { name: 'operator', type: 'manual', requiredRole: 'admin' },
            ],
            actions: [
              {
                name: 'export',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return { rows: 120 } }' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      await request.post('/api/automations/export-sales/webhook', { data: {} })
      await request.post('/api/automations/export-sales/webhook', { data: {} })
      await request.post('/api/automations/export-sales/trigger', { data: {} })

      // WHEN: the admin filters the history by trigger name
      const fromBi = await runsOf(request, 'export-sales', 'bi-tool')
      const fromOperator = await runsOf(request, 'export-sales', 'operator')

      // THEN: each filter returns exactly the runs its trigger started
      expect(fromBi).toHaveLength(2)
      expect(fromBi.every((run) => run.triggerName === 'bi-tool')).toBe(true)
      expect(fromOperator).toHaveLength(1)
      expect(fromOperator[0]).toMatchObject({ triggerType: 'manual', triggerName: 'operator' })

      // AND: without the filter, all three runs are listed
      expect(await runsOf(request, 'export-sales')).toHaveLength(3)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-MULTIPLE-004: each trigger keeps its own access rule, so a role refused on the manual trigger can still use the public webhook',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: a lead intake a public website form posts to, which only an
      // admin may also start by hand
      await startServerWithSchema({
        name: 'crm',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'intake-lead',
            triggers: [
              { name: 'website', type: 'webhook', method: 'POST' },
              { name: 'operator', type: 'manual', requiredRole: 'admin' },
            ],
            actions: [
              {
                name: 'qualify',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return { score: 7 } }' },
              },
            ],
          },
        ],
      })

      // WHEN: a member presses the admin-only manual trigger
      await createAuthenticatedMember()
      const refused = await request.post('/api/automations/intake-lead/trigger', { data: {} })

      // THEN: the manual road answers 404, as for any manual trigger the
      // caller may not start
      expect(refused.status()).toBe(404)

      // WHEN: the same member posts to the public webhook
      const accepted = await request.post('/api/automations/intake-lead/webhook', {
        data: { email: 'claire.martin@atelier-bois.example' },
      })

      // THEN: the webhook road is open, its own rule unchanged by the manual one
      expect(accepted.status()).toBe(200)

      // AND: an admin may start it by hand
      await createAuthenticatedAdmin()
      expect((await request.post('/api/automations/intake-lead/trigger', { data: {} })).ok()).toBe(
        true
      )
      const runs = await runsOf(request, 'intake-lead')
      expect(runs.map((run) => run.triggerName).sort()).toEqual(['operator', 'website'])
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-MULTIPLE-005: a webhook response step answers only the webhook caller, and a manual run of the same automation passes over it',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a quote calculator a shop front calls through a webhook that
      // expects a custom answer, also startable by hand to test a price
      await startServerWithSchema({
        name: 'shop',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'quote-price',
            triggers: [
              { name: 'shop-front', type: 'webhook', method: 'POST' },
              { name: 'operator', type: 'manual', requiredRole: 'admin' },
            ],
            actions: [
              {
                name: 'price',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return { totalCents: 18900 } }' },
              },
              {
                name: 'answer',
                type: 'webhook',
                operator: 'response',
                props: { status: 200, body: { quote: '{{steps.price.totalCents}}' } },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: the shop front calls the webhook
      const webhook = await request.post('/api/automations/quote-price/webhook', { data: {} })

      // THEN: it receives the custom answer (a single-template value keeps its type)
      expect(webhook.status()).toBe(200)
      expect(await webhook.json()).toEqual({ quote: 18_900 })

      // WHEN: an admin starts the same automation by hand
      const manual = await request.post('/api/automations/quote-price/trigger', { data: {} })

      // THEN: the manual endpoint answers with its own shape, the run did not
      // fail on the response step, and the step is recorded as skipped
      expect(manual.ok()).toBe(true)
      const manualBody = (await manual.json()) as { id: string; status: string }
      expect(manualBody).toMatchObject({ success: true, status: 'completed' })
      expect(manualBody).not.toHaveProperty('quote')
      const detail = await request.get(`/api/automations/runs/${manualBody.id}`)
      const { steps } = (await detail.json()) as {
        steps: ReadonlyArray<{ name: string; status: string }>
      }
      expect(steps.find((step) => step.name === 'answer')).toMatchObject({ status: 'skipped' })
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-MULTIPLE-006: validate refuses both trigger forms together, a repeated webhook or manual trigger, a repeated name, an unnamed repeated type and a doubled record watch',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      const step = {
        name: 'note',
        type: 'code',
        operator: 'runTypescript',
        props: { code: 'async function execute() { return {} }' },
      } as const
      const orders = {
        id: 1,
        name: 'orders',
        fields: [{ id: 1, name: 'reference', type: 'single-line-text' }],
      } as const
      const withTriggers = (automation: TriggerKeys): AppEncoded => ({
        name: 'shop',
        tables: [orders],
        automations: [{ name: 'follow-up', actions: [step], ...automation }],
      })

      // GIVEN/WHEN/THEN: `trigger` and `triggers` on one automation are refused
      await expect(
        startServerWithSchema(
          withTriggers({
            trigger: { type: 'webhook', method: 'POST' },
            triggers: [{ type: 'cron', expression: '0 6 * * *' }],
          })
        )
      ).rejects.toThrow(/automation 'follow-up'.*either `?trigger`? or `?triggers`?/i)

      // GIVEN/WHEN/THEN: two webhook triggers on one automation are refused —
      // the automation has one webhook address
      await expect(
        startServerWithSchema(
          withTriggers({
            triggers: [
              { name: 'shop-a', type: 'webhook', method: 'POST' },
              { name: 'shop-b', type: 'webhook', method: 'PUT' },
            ],
          })
        )
      ).rejects.toThrow(/automation 'follow-up'.*'shop-a'.*'shop-b'.*at most one webhook trigger/i)

      // GIVEN/WHEN/THEN: two manual triggers are refused for the same reason
      await expect(
        startServerWithSchema(
          withTriggers({
            triggers: [
              { name: 'admins', type: 'manual', requiredRole: 'admin' },
              { name: 'members', type: 'manual', requiredRole: 'member' },
            ],
          })
        )
      ).rejects.toThrow(/automation 'follow-up'.*'admins'.*'members'.*at most one manual trigger/i)

      // GIVEN/WHEN/THEN: two triggers sharing a name are refused
      await expect(
        startServerWithSchema(
          withTriggers({
            triggers: [
              { name: 'daily', type: 'cron', expression: '0 6 * * *' },
              { name: 'daily', type: 'webhook', method: 'POST' },
            ],
          })
        )
      ).rejects.toThrow(/automation 'follow-up'.*trigger name 'daily'.*more than once/i)

      // GIVEN/WHEN/THEN: two crons without names are refused — a repeated type
      // needs a name on each entry
      await expect(
        startServerWithSchema(
          withTriggers({
            triggers: [
              { type: 'cron', expression: '0 6 * * *' },
              { type: 'cron', expression: '0 18 * * *' },
            ],
          })
        )
      ).rejects.toThrow(
        /automation 'follow-up'.*cron.*appears more than once.*name.*entries 1 and 2/i
      )

      // GIVEN/WHEN/THEN: two record triggers watching the same table for the
      // same event are refused — one write would start two runs
      await expect(
        startServerWithSchema(
          withTriggers({
            triggers: [
              { name: 'new-order', type: 'record', table: 'orders', events: ['create'] },
              {
                name: 'any-order-change',
                type: 'record',
                table: 'orders',
                events: ['create', 'update'],
              },
            ],
          })
        )
      ).rejects.toThrow(
        /automation 'follow-up'.*orders.*create.*more than one trigger.*'new-order'.*'any-order-change'/i
      )
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-MULTIPLE-007: named triggers of the same type are accepted, and a record trigger names its runs after its entry',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a finance digest that runs weekly and monthly, and also when an
      // order or a refund is recorded — two crons and two record triggers, each named
      await startServerWithSchema({
        name: 'finance',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 2,
            name: 'orders',
            fields: [{ id: 1, name: 'reference', type: 'single-line-text' }],
          },
          {
            id: 3,
            name: 'refunds',
            fields: [{ id: 1, name: 'reference', type: 'single-line-text' }],
          },
          triggerLogTable,
        ],
        automations: [
          {
            name: 'finance-digest',
            triggers: [
              { name: 'weekly', type: 'cron', expression: '0 7 * * 1', timezone: 'Europe/Paris' },
              { name: 'monthly', type: 'cron', expression: '0 7 1 * *', timezone: 'Europe/Paris' },
              { name: 'new-order', type: 'record', table: 'orders', events: ['create'] },
              { name: 'new-refund', type: 'record', table: 'refunds', events: ['create'] },
            ],
            actions: [logTrigger],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: a refund is recorded
      const refund = await request.post('/api/tables/refunds/records', {
        data: { fields: { reference: 'RF-2026-0142' } },
      })
      expect(refund.status()).toBe(201)

      // THEN: one run started, named after the refund entry, not the order one
      await expect
        .poll(async () => (await runsOf(request, 'finance-digest')).map((run) => run.triggerName))
        .toEqual(['new-refund'])
      await expect
        .poll(async () => triggerLog(request))
        .toEqual([{ type: 'record', name: 'new-refund' }])
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-MULTIPLE-008: an automation with one trigger names its runs and its trigger after the trigger type',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: an automation written with the single `trigger` form
      await startServerWithSchema({
        name: 'billing',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [triggerLogTable],
        automations: [
          {
            name: 'ping',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [logTrigger],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: it is called
      expect((await request.post('/api/automations/ping/webhook', { data: {} })).status()).toBe(200)

      // THEN: its run and its context name the trigger after its type
      await expect
        .poll(async () => triggerLog(request))
        .toEqual([{ type: 'webhook', name: 'webhook' }])
      expect(await runsOf(request, 'ping')).toEqual([
        expect.objectContaining({ triggerType: 'webhook', triggerName: 'webhook' }),
      ])
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-MULTIPLE-009: an automation with a manual trigger among several is an MCP tool for an account its manual trigger admits, and an automation with no manual trigger is never a tool',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      mcpClient,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createApiKey,
    }) => {
      const reportStep = {
        name: 'report',
        type: 'code' as const,
        operator: 'runTypescript' as const,
        props: { code: 'async function execute() { return { overdue: 3 } }' },
      }

      // GIVEN: a billing app whose overdue report runs every morning and by hand
      // for an admin, beside a reminder sent on a schedule and a webhook only
      await startServerWithSchema(
        {
          name: 'billing',
          auth: MCP_AUTH,
          automations: [
            {
              name: 'overdue-report',
              triggers: [
                { name: 'morning', type: 'cron', expression: '0 8 * * *' },
                { name: 'assistant', type: 'manual', requiredRole: 'admin' },
              ],
              actions: [reportStep],
            },
            {
              name: 'payment-reminder',
              triggers: [
                { name: 'weekly', type: 'cron', expression: '0 9 * * 1' },
                { name: 'accounting-hook', type: 'webhook', method: 'POST' },
              ],
              actions: [reportStep],
            },
          ],
        },
        { env: { MCP_ENABLED: 'true' } }
      )
      await createAuthenticatedMember({ email: 'marc@billing.example' })
      const memberKey = await createApiKey({ name: 'mcp-marc' })
      await createAuthenticatedAdmin({ email: 'ines@billing.example' })
      const adminKey = await createApiKey({ name: 'mcp-ines' })

      // WHEN: the admin's AI client lists its tools and starts the overdue report
      await mcpClient.connect('http', asApiKey(adminKey.key))
      const adminTools = (await mcpClient.listTools()).tools.map((tool) => tool.name)
      const started = await mcpClient.callTool('billing_automation_overdue-report', {})

      // THEN: the report is offered and runs, named after its manual entry
      expect(adminTools).toContain('billing_automation_overdue-report')
      expect(started.isError).not.toBe(true)
      expect(await runsOf(request, 'overdue-report')).toEqual([
        expect.objectContaining({ triggerType: 'manual', triggerName: 'assistant' }),
      ])

      // AND: the reminder, with no manual trigger, is never a tool, the admin included
      expect(adminTools).not.toContain('billing_automation_payment-reminder')

      // AND: a member, whom the manual trigger does not admit, is not offered the report
      await mcpClient.connect('http', asApiKey(memberKey.key))
      const memberTools = (await mcpClient.listTools()).tools.map((tool) => tool.name)
      expect(memberTools).not.toContain('billing_automation_overdue-report')
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-MULTIPLE-010: two schedules of one automation that fall due at the same moment start one run, named after the first of them',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      test.setTimeout(45_000)

      // GIVEN: a shelf count with two schedules — a slow one every four
      // seconds, declared first, and a fast one every two seconds — so that
      // every fourth second both fall due at once
      await startServerWithSchema({
        name: 'warehouse',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [triggerLogTable],
        automations: [
          {
            name: 'count-shelves',
            triggers: [
              {
                name: 'every-four-seconds',
                type: 'cron',
                expression: '*/4 * * * * *',
                timezone: 'UTC',
              },
              {
                name: 'every-two-seconds',
                type: 'cron',
                expression: '*/2 * * * * *',
                timezone: 'UTC',
              },
            ],
            actions: [logTrigger],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: the schedules run long enough for three shared ticks
      await expect
        .poll(async () => (await runsOf(request, 'count-shelves', 'every-four-seconds')).length, {
          timeout: 20_000,
        })
        .toBeGreaterThanOrEqual(3)

      // THEN: the fast schedule's own ticks ran under its name
      const runs = await runsOf(request, 'count-shelves')
      expect(runs.map((run) => run.triggerName)).toEqual(
        expect.arrayContaining(['every-four-seconds', 'every-two-seconds'])
      )
      expect(runs.every((run) => run.triggerType === 'cron')).toBe(true)

      // AND: no tick started two runs — a shared tick ran once, under the
      // first schedule's name
      const startedSeconds = runs.flatMap((run) =>
        run.startedAt === null ? [] : [run.startedAt.slice(0, 19)]
      )
      expect(startedSeconds.length).toBeGreaterThanOrEqual(5)
      expect(new Set(startedSeconds).size).toBe(startedSeconds.length)

      // AND: each run logged the one entry that started it
      const log = await triggerLog(request)
      expect(log.every((entry) => entry.type === 'cron')).toBe(true)
      expect(new Set(log.map((entry) => entry.name))).toEqual(
        new Set(['every-four-seconds', 'every-two-seconds'])
      )
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-MULTIPLE-011: validate refuses an automation with no trigger, an empty or an over-long trigger list, a repeated form or automation-call trigger and a malformed name',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      const step = {
        name: 'note',
        type: 'code',
        operator: 'runTypescript',
        props: { code: 'async function execute() { return {} }' },
      } as const
      const orders = {
        id: 1,
        name: 'orders',
        fields: [{ id: 1, name: 'reference', type: 'single-line-text' }],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      } as const
      const forms = [
        {
          id: 1,
          name: 'place-order',
          title: 'Place an order',
          submitTo: { table: 'orders' },
          fields: [{ kind: 'table-field', column: 'reference' }],
        },
        {
          id: 2,
          name: 'request-return',
          title: 'Request a return',
          submitTo: { table: 'orders' },
          fields: [{ kind: 'table-field', column: 'reference' }],
        },
      ] as const
      const withTriggers = (automation: TriggerKeys): AppEncoded => ({
        name: 'shop',
        tables: [orders],
        forms,
        automations: [{ name: 'follow-up', actions: [step], ...automation }],
      })

      // GIVEN/WHEN/THEN: an automation with neither `trigger` nor `triggers`
      // is refused
      await expect(startServerWithSchema(withTriggers({}))).rejects.toThrow(
        /automation 'follow-up'.*no trigger.*either `?trigger`? or `?triggers`?/i
      )

      // GIVEN/WHEN/THEN: an empty list is refused
      await expect(startServerWithSchema(withTriggers({ triggers: [] }))).rejects.toThrow(
        /automation 'follow-up' declares 0 triggers.*1 to 10/i
      )

      // GIVEN/WHEN/THEN: an hourly shelf count during opening hours, written
      // as one schedule per hour from 8:00 to 18:00, is eleven triggers — one
      // more than an automation takes
      await expect(
        startServerWithSchema(
          withTriggers({
            triggers: Array.from({ length: 11 }, (_, index) => ({
              name: `at-${index + 8}h`,
              type: 'cron',
              expression: `0 ${index + 8} * * *`,
              timezone: 'Europe/Paris',
            })),
          })
        )
      ).rejects.toThrow(/automation 'follow-up' declares 11 triggers.*1 to 10/i)

      // GIVEN/WHEN/THEN: two form triggers are refused — the automation has
      // one form address
      await expect(
        startServerWithSchema(
          withTriggers({
            triggers: [
              { name: 'order-form', type: 'form', form: 'place-order' },
              { name: 'return-form', type: 'form', form: 'request-return' },
            ],
          })
        )
      ).rejects.toThrow(
        /automation 'follow-up'.*'order-form'.*'return-form'.*at most one form trigger/i
      )

      // GIVEN/WHEN/THEN: two automation-call triggers are refused — another
      // automation calls this one by its name
      await expect(
        startServerWithSchema(
          withTriggers({
            triggers: [
              { name: 'from-checkout', type: 'automation-call' },
              {
                name: 'from-support',
                type: 'automation-call',
                inputSchema: { ticketId: { type: 'string' } },
              },
            ],
          })
        )
      ).rejects.toThrow(
        /automation 'follow-up'.*'from-checkout'.*'from-support'.*at most one automation-call trigger/i
      )

      // GIVEN/WHEN/THEN: a trigger name that is not kebab-case is refused
      await expect(
        startServerWithSchema(
          withTriggers({
            triggers: [
              { name: 'Nightly Sync', type: 'cron', expression: '0 2 * * *' },
              { name: 'warehouse', type: 'webhook', method: 'POST' },
            ],
          })
        )
      ).rejects.toThrow(/trigger name is kebab-case/i)
    }
  )

  // ============================================================================
  // @regression test - ONE workflow covering every criterion above
  // ============================================================================

  test(
    'APP-AUTOMATION-TRIGGER-MULTIPLE-REGRESSION: an automation started by several triggers runs on each, says which one fired and keeps each trigger rules',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      createApiKey,
      mcpClient,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      test.setTimeout(60_000)

      await test.step('APP-AUTOMATION-TRIGGER-MULTIPLE-006: Refuse invalid trigger lists', async () => {
        await expect(
          startServerWithSchema({
            name: 'shop',
            automations: [
              {
                name: 'follow-up',
                triggers: [
                  { name: 'daily', type: 'cron', expression: '0 6 * * *' },
                  { name: 'daily', type: 'webhook', method: 'POST' },
                ],
                actions: [
                  {
                    name: 'note',
                    type: 'code',
                    operator: 'runTypescript',
                    props: { code: 'async function execute() { return {} }' },
                  },
                ],
              },
            ],
          })
        ).rejects.toThrow(/trigger name 'daily'.*more than once/i)
      })

      await test.step('APP-AUTOMATION-TRIGGER-MULTIPLE-011: Refuse more than ten triggers', async () => {
        await expect(
          startServerWithSchema({
            name: 'shop',
            automations: [
              {
                name: 'count-shelves',
                triggers: Array.from({ length: 11 }, (_, index) => ({
                  name: `at-${index + 8}h`,
                  type: 'cron',
                  expression: `0 ${index + 8} * * *`,
                })),
                actions: [
                  {
                    name: 'note',
                    type: 'code',
                    operator: 'runTypescript',
                    props: { code: 'async function execute() { return {} }' },
                  },
                ],
              },
            ],
          })
        ).rejects.toThrow(/automation 'count-shelves' declares 11 triggers.*1 to 10/i)
      })

      await test.step('Setup: Start a shop whose automations combine several triggers', async () => {
        await startServerWithSchema({
          name: 'shop',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 2,
              name: 'refunds',
              fields: [{ id: 1, name: 'reference', type: 'single-line-text' }],
            },
            triggerLogTable,
          ],
          automations: [
            {
              name: 'quote-price',
              triggers: [
                { type: 'cron', expression: '*/2 * * * * *', timezone: 'UTC' },
                { name: 'shop-front', type: 'webhook', method: 'POST' },
                { name: 'operator', type: 'manual', requiredRole: 'admin' },
                { name: 'new-refund', type: 'record', table: 'refunds', events: ['create'] },
              ],
              actions: [
                logTrigger,
                {
                  name: 'answer',
                  type: 'webhook',
                  operator: 'response',
                  props: { status: 200, body: { quote: '18900' } },
                },
              ],
            },
            {
              name: 'count-shelves',
              triggers: [
                {
                  name: 'every-four-seconds',
                  type: 'cron',
                  expression: '*/4 * * * * *',
                  timezone: 'UTC',
                },
                {
                  name: 'every-two-seconds',
                  type: 'cron',
                  expression: '*/2 * * * * *',
                  timezone: 'UTC',
                },
              ],
              actions: [
                {
                  name: 'count',
                  type: 'code',
                  operator: 'runTypescript',
                  props: { code: 'async function execute() { return { shelves: 12 } }' },
                },
              ],
            },
            {
              name: 'ping',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'pong',
                  type: 'code',
                  operator: 'runTypescript',
                  props: { code: 'async function execute() { return {} }' },
                },
              ],
            },
          ],
        })
      })

      await test.step('APP-AUTOMATION-TRIGGER-MULTIPLE-004: Keep each trigger access rule', async () => {
        await createAuthenticatedMember()
        expect(
          (await request.post('/api/automations/quote-price/trigger', { data: {} })).status()
        ).toBe(404)
      })

      await test.step('APP-AUTOMATION-TRIGGER-MULTIPLE-005: Answer only the webhook caller', async () => {
        const webhook = await request.post('/api/automations/quote-price/webhook', { data: {} })
        expect(await webhook.json()).toEqual({ quote: '18900' })
        await createAuthenticatedAdmin()
        const manual = await request.post('/api/automations/quote-price/trigger', { data: {} })
        expect(await manual.json()).toMatchObject({ success: true, status: 'completed' })
      })

      await test.step('APP-AUTOMATION-TRIGGER-MULTIPLE-007: Name a record run after its entry', async () => {
        await request.post('/api/tables/refunds/records', {
          data: { fields: { reference: 'RF-2026-0142' } },
        })
        await expect
          .poll(async () => (await runsOf(request, 'quote-price', 'new-refund')).length)
          .toBe(1)
      })

      await test.step('APP-AUTOMATION-TRIGGER-MULTIPLE-001: Run on the schedule too', async () => {
        await expect
          .poll(async () => (await runsOf(request, 'quote-price', 'cron')).length, {
            timeout: 15_000,
          })
          .toBeGreaterThan(0)
      })

      await test.step('APP-AUTOMATION-TRIGGER-MULTIPLE-010: Run coinciding schedules once', async () => {
        await expect
          .poll(async () => (await runsOf(request, 'count-shelves', 'every-four-seconds')).length, {
            timeout: 15_000,
          })
          .toBeGreaterThanOrEqual(2)
        const startedSeconds = (await runsOf(request, 'count-shelves')).flatMap((run) =>
          run.startedAt === null ? [] : [run.startedAt.slice(0, 19)]
        )
        expect(new Set(startedSeconds).size).toBe(startedSeconds.length)
      })

      await test.step('APP-AUTOMATION-TRIGGER-MULTIPLE-002: Read the trigger type and name', async () => {
        expect(await triggerLog(request)).toEqual(
          expect.arrayContaining([
            { type: 'webhook', name: 'shop-front' },
            { type: 'manual', name: 'operator' },
            { type: 'record', name: 'new-refund' },
          ])
        )
      })

      await test.step('APP-AUTOMATION-TRIGGER-MULTIPLE-003: Filter the history by trigger', async () => {
        expect(await runsOf(request, 'quote-price', 'shop-front')).toHaveLength(1)
        expect(await runsOf(request, 'quote-price', 'operator')).toHaveLength(1)
      })

      await test.step('APP-AUTOMATION-TRIGGER-MULTIPLE-008: Name a single trigger after its type', async () => {
        await request.post('/api/automations/ping/webhook', { data: {} })
        expect(await runsOf(request, 'ping')).toEqual([
          expect.objectContaining({ triggerType: 'webhook', triggerName: 'webhook' }),
        ])
      })

      await test.step('APP-AUTOMATION-TRIGGER-MULTIPLE-009: An automation is an MCP tool through its manual trigger only', async () => {
        const report = {
          name: 'report',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: { code: 'async function execute() { return { overdue: 3 } }' },
        }
        await startServerWithSchema(
          {
            name: 'billing',
            auth: MCP_AUTH,
            automations: [
              {
                name: 'overdue-report',
                triggers: [
                  { name: 'morning', type: 'cron', expression: '0 8 * * *' },
                  { name: 'assistant', type: 'manual', requiredRole: 'admin' },
                ],
                actions: [report],
              },
              {
                name: 'payment-reminder',
                triggers: [
                  { name: 'weekly', type: 'cron', expression: '0 9 * * 1' },
                  { name: 'accounting-hook', type: 'webhook', method: 'POST' },
                ],
                actions: [report],
              },
            ],
          },
          { env: { MCP_ENABLED: 'true' }, freshDatabase: true }
        )
        await createAuthenticatedMember({ email: 'marc@billing.example' })
        const memberKey = await createApiKey({ name: 'mcp-marc' })
        await createAuthenticatedAdmin({ email: 'ines@billing.example' })
        const adminKey = await createApiKey({ name: 'mcp-ines' })
        await mcpClient.connect('http', asApiKey(adminKey.key))
        const adminTools = (await mcpClient.listTools()).tools.map((tool) => tool.name)
        expect(adminTools).toContain('billing_automation_overdue-report')
        expect(adminTools).not.toContain('billing_automation_payment-reminder')
        expect(
          (await mcpClient.callTool('billing_automation_overdue-report', {})).isError
        ).not.toBe(true)
        expect(await runsOf(request, 'overdue-report')).toEqual([
          expect.objectContaining({ triggerType: 'manual', triggerName: 'assistant' }),
        ])
        await mcpClient.connect('http', asApiKey(memberKey.key))
        const memberTools = (await mcpClient.listTools()).tools.map((tool) => tool.name)
        expect(memberTools).not.toContain('billing_automation_overdue-report')
      })
    }
  )
})
