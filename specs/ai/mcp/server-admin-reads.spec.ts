/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  automationsCatalogResponseSchema,
  automationsOverviewResponseSchema,
  automationsRunsDetailWithStepsResponseSchema,
  automationsRunsListResponseSchema,
} from '@/domain/models/api/admin/automations'
import { mcpToolsResponseSchema } from '@/domain/models/api/admin/mcp'
import { test, expect } from '@/specs/fixtures'
import { MCP_AUTH, asApiKey, type McpCallToolResult } from '@/specs/fixtures/mcp'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Admin Reads over MCP (read-only parity with the admin API)
 *
 * Source: docs/user-stories/as-developer/ai/mcp/server-admin-reads.md
 * Decision: DEC-291 (flag reuse, exact-name reservation, listing category, audit parity)
 *
 * The four tools of this slice mirror the admin automation reads:
 *
 *   crm_admin_automation_runs_list  → GET /api/admin/automations/runs
 *   crm_admin_automation_run_read   → GET /api/admin/automations/runs/:runId
 *   crm_admin_automations_overview  → GET /api/admin/automations/overview
 *   crm_admin_automations_catalog   → GET /api/admin/automations
 *
 * Each tool answers the route's own JSON body, so every assertion below decodes
 * the tool text against the route's wire schema. The specs never call the HTTP
 * admin routes themselves: those write admin audit events too, and every audit
 * count below must be attributable to the MCP call under test alone.
 *
 * The run history is real — every run is started through its automation's
 * webhook, and the only database writes are the ones a spec cannot provoke in
 * a test's lifetime: backdating one run by three hours, and staging the stored
 * result of an account erasure (erasure itself is pinned end to end by
 * API-ACCOUNT-DELETE-035; here only the read path is under test).
 */

const ADMIN_TOOLS = [
  'crm_admin_automation_runs_list',
  'crm_admin_automation_run_read',
  'crm_admin_automations_overview',
  'crm_admin_automations_catalog',
] as const

const ADMIN_TOOL_NAMES: ReadonlySet<string> = new Set(ADMIN_TOOLS)

/**
 * A CRM whose three automations produce the three run shapes an incident
 * investigation meets: a clean success, a failure whose message names the
 * customer, and a two-step run whose first step logs at three levels.
 *
 * `invoices` is an ordinary table every role reads: it is the POSITIVE CONTROL for
 * every absence below — a tool list from which the admin tools are missing
 * proves nothing if it is empty. `admin_notes` is a table of the operator's own
 * whose tools carry `_admin_` in their names without colliding with an admin
 * read tool, which must neither refuse the boot nor be hidden from a member.
 */
const RUNS_APP = {
  name: 'crm',
  auth: MCP_AUTH,
  tables: [
    {
      name: 'invoices',
      // Every signed-in role reads the invoices, so each is offered their tools.
      permissions: { read: ['admin', 'member', 'viewer'] },
      fields: [
        { id: 1, name: 'number', type: 'single-line-text', required: true },
        { id: 2, name: 'amount', type: 'decimal' },
      ],
    },
    {
      name: 'admin_notes',
      fields: [{ id: 1, name: 'body', type: 'long-text', required: true }],
    },
  ],
  automations: [
    {
      name: 'sync-invoices',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'pushToLedger',
          type: 'code',
          operator: 'runTypescript',
          props: { code: 'async function execute() { return { pushed: 3 } }' },
        },
      ],
    },
    {
      name: 'charge-renewals',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'chargeCard',
          type: 'code',
          operator: 'runTypescript',
          props: {
            code: 'async function execute(context: CodeContext) { throw new Error("card declined for " + context.inputData.customer + " (insufficient_funds)") }',
            inputData: { customer: '{{trigger.data.customer}}' },
          },
        },
      ],
    },
    {
      name: 'stock-check',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'checkStock',
          type: 'code',
          operator: 'runTypescript',
          props: {
            code: "async function execute(context: CodeContext) { context.log.info('checking SKU-4471'); context.log.warn('3 units left, below the reorder point of 10'); context.log.error('supplier feed unreachable, reorder not placed'); return { units: 3 } }",
          },
        },
        {
          name: 'recordCheck',
          type: 'code',
          operator: 'runTypescript',
          props: { code: 'async function execute() { return { recorded: true } }' },
        },
      ],
    },
  ],
} as const

/**
 * The same app plus a table whose `list` tool compiles to exactly
 * `crm_admin_automation_runs_list` — the one way a configuration can make two
 * tools answer to one name.
 */
const COLLIDING_APP = {
  ...RUNS_APP,
  tables: [
    ...RUNS_APP.tables,
    {
      name: 'admin_automation_runs',
      fields: [{ id: 1, name: 'label', type: 'single-line-text' }],
    },
  ],
} as const

const ADMIN_PERSON = {
  email: 'ines@crm.example',
  password: 'AdminPass123!',
  name: 'Ines Duval',
} as const

type Fixtures = Parameters<Parameters<typeof test>[2]>[0]

/** The run history the specs read, by role in the story. */
interface RunHistory {
  /** A failed `charge-renewals` run backdated three hours — outside "the last hour". */
  readonly staleFailedRunId: string
  /** The two failed `charge-renewals` runs of the last hour, newest first. */
  readonly recentFailedRunIds: readonly [string, string]
  /** The `stock-check` run whose first step logged three entries. */
  readonly stockCheckRunId: string
  /** Every run, newest first. */
  readonly allRunIds: ReadonlyArray<string>
}

/** The text a tool answered, joined across its text parts. */
const textOf = (result: McpCallToolResult): string =>
  result.content
    .filter((part) => part.type === 'text')
    .map((part) => part.text ?? '')
    .join('')

/** Start one run of `automation` through its webhook. The webhook runs it synchronously. */
const fireWebhook = async (
  request: APIRequestContext,
  automation: string,
  data: Record<string, unknown>
): Promise<void> => {
  await request.post(`/api/automations/${automation}/webhook`, { data })
}

/** The id of the run persisted last. */
const latestRunId = async (executeQuery: ExecuteQueryFn): Promise<string> => {
  const { rows } = await executeQuery(
    'SELECT id FROM system.automation_runs ORDER BY created_at DESC LIMIT 1'
  )
  return String(rows[0]!.id)
}

/**
 * Five runs, oldest first: a failed charge three hours ago, then within the
 * last hour an invoice sync, a failed charge, a stock check and a second
 * failed charge.
 */
const seedRunHistory = async (
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn
): Promise<RunHistory> => {
  await fireWebhook(request, 'charge-renewals', { customer: 'Hartley and Sons' })
  const staleFailedRunId = await latestRunId(executeQuery)
  await executeQuery(
    `UPDATE system.automation_runs
        SET created_at = now() - interval '3 hours',
            started_at = now() - interval '3 hours',
            completed_at = now() - interval '3 hours'
      WHERE id = $1`,
    [staleFailedRunId]
  )
  await fireWebhook(request, 'sync-invoices', { batch: 'INV-2026-0412 to INV-2026-0414' })
  const syncRunId = await latestRunId(executeQuery)
  await fireWebhook(request, 'charge-renewals', { customer: 'Mia Keller' })
  const olderRecentFailedRunId = await latestRunId(executeQuery)
  await fireWebhook(request, 'stock-check', { sku: 'SKU-4471' })
  const stockCheckRunId = await latestRunId(executeQuery)
  await fireWebhook(request, 'charge-renewals', { customer: 'Oakfield Dental' })
  const newerRecentFailedRunId = await latestRunId(executeQuery)
  return {
    staleFailedRunId,
    recentFailedRunIds: [newerRecentFailedRunId, olderRecentFailedRunId],
    stockCheckRunId,
    allRunIds: [
      newerRecentFailedRunId,
      stockCheckRunId,
      olderRecentFailedRunId,
      syncRunId,
      staleFailedRunId,
    ],
  }
}

/** One admin audit-log entry, as `GET /api/admin/audit-log` answers it. */
interface AuditEntry {
  readonly action: string
  readonly actor: { readonly id: string | null; readonly role?: string }
  readonly resource: { readonly type: string; readonly id?: string }
  readonly result: string
}

/** The admin audit-log entries attributed to `actorId`, read with the admin session. */
const auditEntriesOf = async (
  request: APIRequestContext,
  actorId: string
): Promise<ReadonlyArray<AuditEntry>> => {
  const response = await request.get(
    `/api/admin/audit-log?actorId=${encodeURIComponent(actorId)}&limit=200`
  )
  const body = (await response.json()) as { readonly items?: ReadonlyArray<AuditEntry> }
  return (body.items ?? []).filter((entry) => entry.actor.id === actorId)
}

/** The audit entries whose action concerns automations. */
const automationAuditOf = async (
  request: APIRequestContext,
  actorId: string
): Promise<ReadonlyArray<AuditEntry>> =>
  (await auditEntriesOf(request, actorId)).filter((entry) => entry.action.startsWith('automation.'))

/**
 * Boot the CRM with MCP on, sign the admin in on `page.request` and mint the
 * admin's API key. Created LAST by the callers that also need member or viewer
 * keys, so the page session reading the audit log is the admin's.
 */
const bootAdmin = async (
  fx: Pick<Fixtures, 'createAuthenticatedAdmin' | 'createApiKey'>
): Promise<{ readonly adminId: string; readonly adminKey: string }> => {
  const admin = await fx.createAuthenticatedAdmin(ADMIN_PERSON)
  const key = await fx.createApiKey({ name: 'mcp-admin' })
  return { adminId: admin.user.id, adminKey: key.key }
}

test.describe('US-AI-MCP-SERVER-ADMIN-READS: Read what the admin API reads, through MCP, as an admin', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-MCP-ADMIN-001: an admin credential is offered the four automation admin read tools',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: the CRM with MCP on and the default MCP_EXPOSE_INTERNALS
      await startServerWithSchema(RUNS_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })

      // WHEN: the admin credential lists its tools
      await mcpClient.connect('http', asApiKey(adminKey))
      const { tools } = await mcpClient.listTools()

      // THEN: the four admin read tools are offered, by their exact names
      const offered = tools.map((tool) => tool.name).filter((name) => ADMIN_TOOL_NAMES.has(name))
      expect([...offered].sort()).toEqual([...ADMIN_TOOLS].sort())

      // AND: the family is read-only — no admin tool creates, updates, deletes,
      // retries, pauses, resumes, approves or rejects anything
      const adminFamily = tools.filter((tool) => tool.name.startsWith('crm_admin_automation'))
      expect(
        adminFamily.filter((tool) =>
          /_(create|update|delete|retry|pause|resume|approve|reject)$/.test(tool.name)
        )
      ).toEqual([])
    }
  )

  test(
    'APP-AI-MCP-ADMIN-002: every admin read tool is marked read-only, non-destructive and idempotent',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: the CRM with MCP on, an admin connected
      await startServerWithSchema(RUNS_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin reads the tool definitions
      const { tools } = await mcpClient.listTools()

      // THEN: each of the four carries the three risk hints a client reads
      // before deciding whether to ask its user first
      for (const name of ADMIN_TOOLS) {
        const tool = mcpClient.findTool(tools, name)
        expect(tool, `${name} is offered`).toBeDefined()
        expect(tool!.annotations?.readOnlyHint, `${name} readOnlyHint`).toBe(true)
        expect(tool!.annotations?.destructiveHint, `${name} destructiveHint`).toBe(false)
        expect(tool!.annotations?.idempotentHint, `${name} idempotentHint`).toBe(true)
      }
    }
  )

  test(
    'APP-AI-MCP-ADMIN-003: failed runs since an hour ago answer exactly the recent failures, newest first, in the admin runs endpoint shape',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: five runs — three failed charges, one of them three hours old
      await startServerWithSchema(RUNS_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      const history = await seedRunHistory(page.request, executeQuery)
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin asks for the failed runs of the last hour
      const anHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString()
      const result = await mcpClient.callTool('crm_admin_automation_runs_list', {
        status: 'failed',
        from: anHourAgo,
      })

      // THEN: the answer decodes against the admin runs endpoint's own schema
      const page1 = decodeOrThrow(automationsRunsListResponseSchema)(JSON.parse(textOf(result)))

      // AND: it holds exactly the two failures of the last hour, newest first —
      // the three-hour-old failure is outside the window
      expect(page1.items.map((run) => run.id)).toEqual([...history.recentFailedRunIds])
      expect(page1.items.every((run) => run.status === 'failed')).toBe(true)
      expect(page1.items.map((run) => run.id)).not.toContain(history.staleFailedRunId)

      // AND: each failure says why, and carries the operator envelope
      expect(page1.items[0]!.error).toContain('Oakfield Dental')
      expect(page1.items[0]!._admin).toBeDefined()
      expect(page1.nextCursor).toBeNull()
    }
  )

  test(
    'APP-AI-MCP-ADMIN-004: the runs list narrows by automation name and by automation id, and the two combine',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: five runs across three automations
      await startServerWithSchema(RUNS_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await seedRunHistory(page.request, executeQuery)
      const { rows } = await executeQuery(
        "SELECT id FROM system.automation_definitions WHERE name = 'charge-renewals'"
      )
      const chargeRenewalsId = String(rows[0]!.id)
      await mcpClient.connect('http', asApiKey(adminKey))
      const listRuns = async (args: Record<string, unknown>) =>
        decodeOrThrow(automationsRunsListResponseSchema)(
          JSON.parse(textOf(await mcpClient.callTool('crm_admin_automation_runs_list', args)))
        ).items

      // WHEN: the admin narrows by the automation name
      const byName = await listRuns({ automationName: 'charge-renewals' })

      // THEN: the three charge runs, and only them
      expect(byName).toHaveLength(3)
      expect(byName.every((run) => run.automationName === 'charge-renewals')).toBe(true)

      // WHEN: the admin narrows by the automation id the audit log names
      const byId = await listRuns({ automationId: chargeRenewalsId })

      // THEN: the same three runs
      expect(byId.map((run) => run.id)).toEqual(byName.map((run) => run.id))

      // WHEN: a name and an id that designate different automations are combined
      const both = await listRuns({
        automationName: 'sync-invoices',
        automationId: chargeRenewalsId,
      })

      // THEN: they AND together into an empty page, not an OR of the two
      expect(both).toEqual([])
    }
  )

  test(
    'APP-AI-MCP-ADMIN-005: a free-text search matches a word found only in a run failure message and echoes the applied term',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: three failed charges, each naming its customer in its error
      await startServerWithSchema(RUNS_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      const history = await seedRunHistory(page.request, executeQuery)
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin searches for a customer who appears only in a failure message
      const found = decodeOrThrow(automationsRunsListResponseSchema)(
        JSON.parse(
          textOf(await mcpClient.callTool('crm_admin_automation_runs_list', { q: 'Oakfield' }))
        )
      )

      // THEN: exactly that run, and the applied term is echoed back
      expect(found.items.map((run) => run.id)).toEqual([history.recentFailedRunIds[0]])
      expect(found.appliedQuery).toBe('Oakfield')

      // AND: a term shared by every failure finds all three, newest first
      const declined = decodeOrThrow(automationsRunsListResponseSchema)(
        JSON.parse(
          textOf(
            await mcpClient.callTool('crm_admin_automation_runs_list', { q: 'insufficient_funds' })
          )
        )
      )
      expect(declined.items.map((run) => run.id)).toEqual([
        ...history.recentFailedRunIds,
        history.staleFailedRunId,
      ])
    }
  )

  test(
    'APP-AI-MCP-ADMIN-006: limit and cursor page through every run once, and the last page answers no further cursor',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: five runs
      await startServerWithSchema(RUNS_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      const history = await seedRunHistory(page.request, executeQuery)
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin reads two runs at a time, following each nextCursor
      const pages: Array<ReadonlyArray<string>> = []
      let cursor: string | null = null
      do {
        const args: Record<string, unknown> = cursor === null ? { limit: 2 } : { limit: 2, cursor }
        const answer = decodeOrThrow(automationsRunsListResponseSchema)(
          JSON.parse(textOf(await mcpClient.callTool('crm_admin_automation_runs_list', args)))
        )
        pages.push(answer.items.map((run) => run.id))
        cursor = answer.nextCursor
      } while (cursor !== null && pages.length < 5)

      // THEN: three pages of two, two and one
      expect(pages.map((ids) => ids.length)).toEqual([2, 2, 1])

      // AND: together they are every run exactly once, newest first
      expect(pages.flat()).toEqual([...history.allRunIds])
    }
  )

  test(
    'APP-AI-MCP-ADMIN-007: a from later than to is refused as invalid arguments and writes no admin audit event',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: run history to read, an admin connected
      await startServerWithSchema(RUNS_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminId, adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await seedRunHistory(page.request, executeQuery)
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin asks for a window that ends before it starts
      const refused = await mcpClient.callToolRaw('crm_admin_automation_runs_list', {
        from: '2026-10-06T12:00:00.000Z',
        to: '2026-10-06T09:00:00.000Z',
      })

      // THEN: invalid arguments, not an empty page
      expect('error' in refused ? refused.error.code : undefined).toBe(-32_602)

      // AND: no run-list read was recorded, because none took place
      const audit = await automationAuditOf(page.request, adminId)
      expect(audit.filter((entry) => entry.action === 'automation.runs.list.queried')).toEqual([])
    }
  )

  test(
    'APP-AI-MCP-ADMIN-008: reading one run answers its steps in order, each with the entries it logged',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: a stock check whose first step logged three entries and whose
      // second logged nothing
      await startServerWithSchema(RUNS_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      const history = await seedRunHistory(page.request, executeQuery)
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin reads that run
      const run = decodeOrThrow(automationsRunsDetailWithStepsResponseSchema)(
        JSON.parse(
          textOf(
            await mcpClient.callTool('crm_admin_automation_run_read', {
              runId: history.stockCheckRunId,
            })
          )
        )
      )

      // THEN: the run, with its two steps in the order they ran
      expect(run.id).toBe(history.stockCheckRunId)
      expect(run.automationName).toBe('stock-check')
      expect(run.steps.map((step) => [step.index, step.name])).toEqual([
        [0, 'checkStock'],
        [1, 'recordCheck'],
      ])

      // AND: the logging step carries its entries in call order
      expect(run.steps[0]!.logs).toEqual([
        { level: 'info', message: 'checking SKU-4471' },
        { level: 'warn', message: '3 units left, below the reorder point of 10' },
        { level: 'error', message: 'supplier feed unreachable, reorder not placed' },
      ])

      // AND: the silent step carries an empty list, not an absent key
      expect(run.steps[1]!.logs).toEqual([])
    }
  )

  test(
    'APP-AI-MCP-ADMIN-009: an unknown run id and a malformed one get the same not-found error and no admin audit event',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: real runs exist, so "not found" is not an empty store
      await startServerWithSchema(RUNS_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminId, adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await seedRunHistory(page.request, executeQuery)
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin reads a well-formed id no run has, then a malformed one
      const unknown = await mcpClient.callToolRaw('crm_admin_automation_run_read', {
        runId: 'ffffffff-ffff-4fff-bfff-ffffffffffff',
      })
      const malformed = await mcpClient.callToolRaw('crm_admin_automation_run_read', {
        runId: 'run-42; DROP TABLE automation_runs',
      })

      // THEN: both are a not-found error
      const unknownError = 'error' in unknown ? unknown.error : undefined
      const malformedError = 'error' in malformed ? malformed.error : undefined
      expect(unknownError?.message).toMatch(/not found/i)

      // AND: the two are indistinguishable, so the shape of an id reveals nothing
      expect(malformedError).toEqual(unknownError)

      // AND: neither wrote a run-detail audit event
      const audit = await automationAuditOf(page.request, adminId)
      expect(audit.filter((entry) => entry.action === 'automation.runs.detail.queried')).toEqual([])
    }
  )

  test(
    'APP-AI-MCP-ADMIN-010: the overview answers the period totals and a dense bucketed series in the admin overview shape',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: five runs today, three of them failed, across three automations
      await startServerWithSchema(RUNS_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await seedRunHistory(page.request, executeQuery)
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin asks for the seven-day overview
      const overview = decodeOrThrow(automationsOverviewResponseSchema)(
        JSON.parse(
          textOf(await mcpClient.callTool('crm_admin_automations_overview', { period: '7d' }))
        )
      )

      // THEN: the totals count the configured automations and today's runs
      expect(overview.totals.automations).toBe(3)
      expect(overview.totals.runs_24h).toBe(5)
      expect(overview.totals.failures_24h).toBe(3)
      expect(overview.totals.success_rate).toBeCloseTo(2 / 5, 5)

      // AND: the series is bucketed by day and accounts for every run
      expect(overview.series.interval).toBe('1d')
      expect(overview.series.points.reduce((sum, point) => sum + point.runs, 0)).toBe(5)
      expect(overview.series.points.reduce((sum, point) => sum + point.failures, 0)).toBe(3)
    }
  )

  test(
    'APP-AI-MCP-ADMIN-011: the catalog answers every declared automation in config order with its trigger and state',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: three declared automations, none of them run yet
      await startServerWithSchema(RUNS_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin reads the catalog
      const catalog = decodeOrThrow(automationsCatalogResponseSchema)(
        JSON.parse(textOf(await mcpClient.callTool('crm_admin_automations_catalog', {})))
      )

      // THEN: all three, in the order the config declares them, each a
      // webhook-triggered automation that is active
      expect(catalog.items.map((item) => [item.name, item.trigger, item.state])).toEqual([
        ['sync-invoices', 'webhook', 'active'],
        ['charge-renewals', 'webhook', 'active'],
        ['stock-check', 'webhook', 'active'],
      ])
    }
  )

  test(
    'APP-AI-MCP-ADMIN-012: member and viewer credentials are not offered the admin read tools and are refused by name',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: the CRM with run history, and member, viewer and admin keys —
      // the admin last, so the page session reading the audit log is theirs
      await startServerWithSchema(RUNS_APP, { env: { MCP_ENABLED: 'true' } })
      await createAuthenticatedMember({ email: 'omar@crm.example', name: 'Omar Said' })
      const memberKey = await createApiKey({ name: 'mcp-member' })
      await createAuthenticatedViewer({ email: 'lea@crm.example', name: 'Lea Martin' })
      const viewerKey = await createApiKey({ name: 'mcp-viewer' })
      const { adminId } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      const history = await seedRunHistory(page.request, executeQuery)

      for (const [role, key] of [
        ['member', memberKey.key],
        ['viewer', viewerKey.key],
      ] as const) {
        // WHEN: the credential lists its tools
        await mcpClient.connect('http', asApiKey(key))
        const { tools } = await mcpClient.listTools()

        // THEN: none of the four is offered
        expect(
          tools.map((tool) => tool.name).filter((name) => ADMIN_TOOL_NAMES.has(name)),
          role
        ).toEqual([])

        // AND: POSITIVE CONTROL — the list is populated, so the absence above is
        // not an authentication failure answering an empty catalogue
        expect(mcpClient.findTool(tools, 'crm_invoices_list'), role).toBeDefined()

        // AND: calling a tool by name is refused, and the refusal carries no run
        for (const [name, args] of [
          ['crm_admin_automation_runs_list', { status: 'failed' }],
          ['crm_admin_automation_run_read', { runId: history.recentFailedRunIds[0] }],
        ] as const) {
          const denied = await mcpClient.callToolRaw(name, args)
          expect('error' in denied ? denied.error : undefined, `${role} ${name}`).toBeDefined()
          const answer = JSON.stringify(denied)
          expect(answer).not.toContain(history.recentFailedRunIds[0])
          expect(answer).not.toContain('Oakfield Dental')
        }
      }

      // AND: no admin read was recorded for anyone — the refused calls read nothing
      expect(await automationAuditOf(page.request, adminId)).toEqual([])
    }
  )

  test(
    'APP-AI-MCP-ADMIN-013: each successful list, read and overview call writes one admin audit event, and the catalog writes none',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: run history, an admin connected with their own API key
      await startServerWithSchema(RUNS_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminId, adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      const history = await seedRunHistory(page.request, executeQuery)
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin lists one page of two runs (more pages exist), reads
      // one run, reads the overview and reads the catalog — once each
      await mcpClient.callTool('crm_admin_automation_runs_list', { limit: 2 })
      await mcpClient.callTool('crm_admin_automation_run_read', {
        runId: history.stockCheckRunId,
      })
      await mcpClient.callTool('crm_admin_automations_overview', {})
      await mcpClient.callTool('crm_admin_automations_catalog', {})

      // THEN: exactly three automation audit events, attributed to the owner of
      // the API key — the catalog, whose admin endpoint writes none, wrote none
      const audit = await automationAuditOf(page.request, adminId)
      expect(audit.map((entry) => entry.action).sort()).toEqual([
        'automation.overview.queried',
        'automation.runs.detail.queried',
        'automation.runs.list.queried',
      ])
      expect(audit.every((entry) => entry.result === 'success')).toBe(true)

      // AND: each is the event the admin endpoint writes for the same read
      const detail = audit.find((entry) => entry.action === 'automation.runs.detail.queried')!
      expect(detail.resource).toEqual({ type: 'automation.run', id: history.stockCheckRunId })
      const list = audit.find((entry) => entry.action === 'automation.runs.list.queried')!
      expect(list.resource.type).toBe('automation.run')
      const overview = audit.find((entry) => entry.action === 'automation.overview.queried')!
      expect(overview.resource.type).toBe('automation')
    }
  )

  test(
    'APP-AI-MCP-ADMIN-014: each admin read tool call writes its ledger row, and with the ledger off the admin audit event is still written',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: run history, the MCP tool-call ledger on (the default)
      await startServerWithSchema(RUNS_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      const history = await seedRunHistory(page.request, executeQuery)
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin reads one run that exists and one that does not
      await mcpClient.callTool('crm_admin_automation_run_read', {
        runId: history.stockCheckRunId,
      })
      await mcpClient.callToolRaw('crm_admin_automation_run_read', {
        runId: 'ffffffff-ffff-4fff-bfff-ffffffffffff',
      })

      // THEN: two ledger rows, both for the admin role — the success with no
      // error, the not-found with its error, like any other tool call
      const { rows } = await executeQuery(
        "SELECT caller_role, error_message FROM system.ai_tool_calls WHERE tool_name = 'crm_admin_automation_run_read' ORDER BY created_at"
      )
      expect(rows.map((row) => row.caller_role)).toEqual(['admin', 'admin'])
      expect(rows[0]!.error_message).toBeNull()
      expect(rows[1]!.error_message).toMatch(/not found/i)

      // GIVEN: the same CRM with the MCP ledger turned off
      await startServerWithSchema(RUNS_APP, {
        env: { MCP_ENABLED: 'true', MCP_AUDIT_ENABLED: 'false' },
        freshDatabase: true,
      })
      const quiet = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await seedRunHistory(page.request, executeQuery)
      await mcpClient.connect('http', asApiKey(quiet.adminKey))

      // WHEN: the admin lists the runs
      await mcpClient.callTool('crm_admin_automation_runs_list', {})

      // THEN: the ledger has no row for it
      const { rows: silent } = await executeQuery(
        "SELECT count(*)::int AS n FROM system.ai_tool_calls WHERE tool_name LIKE 'crm_admin_%'"
      )
      expect(Number(silent[0]!.n)).toBe(0)

      // AND: the admin audit log still recorded the read — the two trails are independent
      const audit = await automationAuditOf(page.request, quiet.adminId)
      expect(audit.map((entry) => entry.action)).toEqual(['automation.runs.list.queried'])
    }
  )

  test(
    'APP-AI-MCP-ADMIN-015: a run whose captured values were erased reads back marked, without them, and search no longer finds them',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: a failed charge whose trigger data and error name Mia Keller
      await startServerWithSchema(RUNS_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      const history = await seedRunHistory(page.request, executeQuery)
      const miasRunId = history.recentFailedRunIds[1]
      await mcpClient.connect('http', asApiKey(adminKey))
      const readRun = async () =>
        decodeOrThrow(automationsRunsDetailWithStepsResponseSchema)(
          JSON.parse(
            textOf(await mcpClient.callTool('crm_admin_automation_run_read', { runId: miasRunId }))
          )
        )
      const searchMia = async () =>
        decodeOrThrow(automationsRunsListResponseSchema)(
          JSON.parse(
            textOf(await mcpClient.callTool('crm_admin_automation_runs_list', { q: 'Mia Keller' }))
          )
        ).items.map((run) => run.id)

      // AND (control): before erasure the run holds her name, and search finds it
      const before = await readRun()
      expect(JSON.stringify(before)).toContain('Mia Keller')
      expect(before.valuesErasedAt ?? null).toBeNull()
      expect(await searchMia()).toEqual([miasRunId])

      // WHEN: her account is erased — staged here as the stored result an
      // erasure leaves: every captured value emptied, the run marked
      await executeQuery(
        `UPDATE system.automation_runs
            SET trigger_data = NULL, error = NULL, values_erased_at = now()
          WHERE id = $1`,
        [miasRunId]
      )
      await executeQuery(
        `UPDATE system.automation_run_steps
            SET input = NULL, output = NULL, error = NULL, logs = NULL
          WHERE run_id = $1`,
        [miasRunId]
      )

      // THEN: the run reads back marked as erased, its steps and statuses kept
      const after = await readRun()
      expect(after.valuesErasedAt).toEqual(expect.any(String))
      expect(after.status).toBe('failed')
      expect(after.steps.map((step) => [step.name, step.status])).toEqual(
        before.steps.map((step) => [step.name, step.status])
      )

      // AND: not one of the values it captured comes back
      expect(JSON.stringify(after)).not.toContain('Mia Keller')
      expect(after.triggerData ?? null).toBeNull()
      expect(after.error).toBeNull()

      // AND: a search for her name no longer finds the run
      expect(await searchMia()).toEqual([])
    }
  )

  test(
    'APP-AI-MCP-ADMIN-016: with MCP_EXPOSE_INTERNALS=false the admin read tools are neither offered nor callable, admins included',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: the CRM with run history and internal exposure turned off
      await startServerWithSchema(RUNS_APP, {
        env: { MCP_ENABLED: 'true', MCP_EXPOSE_INTERNALS: 'false' },
      })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      const history = await seedRunHistory(page.request, executeQuery)

      // WHEN: the admin lists its tools
      await mcpClient.connect('http', asApiKey(adminKey))
      const { tools } = await mcpClient.listTools()

      // THEN: none of the four is offered — the same switch removes the raw
      // internals and the admin reads
      expect(tools.map((tool) => tool.name).filter((name) => ADMIN_TOOL_NAMES.has(name))).toEqual(
        []
      )
      expect(tools.filter((tool) => tool.name.startsWith('crm_system_'))).toEqual([])

      // AND: POSITIVE CONTROL — the admin's data tools are still there
      expect(mcpClient.findTool(tools, 'crm_invoices_list')).toBeDefined()

      // AND: a call by name is refused, without the run it named
      const denied = await mcpClient.callToolRaw('crm_admin_automation_run_read', {
        runId: history.recentFailedRunIds[0],
      })
      expect('error' in denied ? denied.error : undefined).toBeDefined()
      expect(JSON.stringify(denied)).not.toContain('Oakfield Dental')
    }
  )

  test(
    'APP-AI-MCP-ADMIN-017: a table whose tools would answer to an admin read tool name refuses the boot and names the table',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a table `admin_automation_runs` whose `list` tool would be named
      // `crm_admin_automation_runs_list` — the admin runs-list tool's name
      // WHEN: the instance boots with MCP on
      // THEN: it refuses, naming the table, rather than letting one of the two
      // tools silently answer for the other
      await expect(
        startServerWithSchema(COLLIDING_APP, { env: { MCP_ENABLED: 'true' } })
      ).rejects.toThrow(/admin_automation_runs/)

      // AND: the refusal does not depend on MCP_EXPOSE_INTERNALS, so flipping
      // the switch never changes whether an instance boots
      await expect(
        startServerWithSchema(COLLIDING_APP, {
          env: { MCP_ENABLED: 'true', MCP_EXPOSE_INTERNALS: 'false' },
        })
      ).rejects.toThrow(/admin_automation_runs/)
    }
  )

  test(
    'APP-AI-MCP-ADMIN-018: a table named admin_notes keeps ordinary data tools that a member is offered and may call',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedMember,
      createApiKey,
    }) => {
      // GIVEN: the CRM, whose `admin_notes` table holds one note
      await startServerWithSchema(RUNS_APP, { env: { MCP_ENABLED: 'true' } })
      await executeQuery(
        "INSERT INTO admin_notes (body) VALUES ('Rotate the payment webhook secret on Friday')"
      )
      await createAuthenticatedMember({ email: 'omar@crm.example', name: 'Omar Said' })
      const memberKey = await createApiKey({ name: 'mcp-member' })

      // WHEN: a member lists its tools
      await mcpClient.connect('http', asApiKey(memberKey.key))
      const { tools } = await mcpClient.listTools()

      // THEN: the table tools are offered — `_admin_` in a name hides nothing;
      // only the exact admin read tool names are reserved
      expect(mcpClient.findTool(tools, 'crm_admin_notes_list')).toBeDefined()
      expect(mcpClient.findTool(tools, 'crm_admin_notes_read')).toBeDefined()

      // AND: calling one answers the note
      const notes = await mcpClient.callTool('crm_admin_notes_list', { limit: 10 })
      expect(textOf(notes)).toContain('Rotate the payment webhook secret on Friday')
    }
  )

  test(
    'APP-AI-MCP-ADMIN-019: the console tools listing answers the admin read tools under the admin category and leaves its default listing config-derived',
    { tag: ['@spec', '@domain:ai'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: the CRM, an admin signed in on the page session
      await startServerWithSchema(RUNS_APP, { env: { MCP_ENABLED: 'true' } })
      await bootAdmin({ createAuthenticatedAdmin, createApiKey })

      // WHEN: the admin asks the console listing for the admin category
      const adminCategory = await page.request.get('/api/admin/mcp/tools?category=admin')

      // THEN: the four automation read tools among the admin read tools, each
      // tagged with the admin category (the family grows with every admin read)
      expect(adminCategory.status()).toBe(200)
      const admin = decodeOrThrow(mcpToolsResponseSchema)(await adminCategory.json())
      expect(admin.tools.map((tool) => tool.name)).toEqual(expect.arrayContaining([...ADMIN_TOOLS]))
      expect(admin.tools.every((tool) => tool.category === 'admin')).toBe(true)
      expect(admin.total).toBe(admin.tools.length)

      // AND: the unfiltered listing still answers only what the config exposes —
      // the two tables' tools, no admin row
      const everything = decodeOrThrow(mcpToolsResponseSchema)(
        await (await page.request.get('/api/admin/mcp/tools')).json()
      )
      expect(everything.tools.every((tool) => tool.category === 'table')).toBe(true)
      expect(everything.tools.map((tool) => tool.name)).toContain('crm_admin_notes_list')
      expect(everything.tools.map((tool) => tool.name)).not.toContain(
        'crm_admin_automation_runs_list'
      )

      // GIVEN: the same CRM with internal exposure turned off
      await startServerWithSchema(RUNS_APP, {
        env: { MCP_ENABLED: 'true', MCP_EXPOSE_INTERNALS: 'false' },
        freshDatabase: true,
      })
      await bootAdmin({ createAuthenticatedAdmin, createApiKey })

      // WHEN: the admin asks for the admin category again
      const hidden = decodeOrThrow(mcpToolsResponseSchema)(
        await (await page.request.get('/api/admin/mcp/tools?category=admin')).json()
      )

      // THEN: none — the listing never shows a tool the server would not offer
      expect(hidden.tools).toEqual([])
      expect(hidden.total).toBe(0)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-MCP-ADMIN-REGRESSION: an admin investigates failed runs end to end over MCP while member and viewer credentials see none of it',
    { tag: ['@regression', '@domain:ai'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // SHARED SETUP: the CRM with run history, member and viewer keys, and the
      // admin created last so the page session reading the audit log is theirs.
      // Steps -014 (ledger off), -016 (exposure off), -019's second half and
      // -017 (boot refused) boot their own servers and run LAST, because a
      // reboot rebinds the request fixture away from the shared server.
      test.setTimeout(180_000)
      await startServerWithSchema(RUNS_APP, { env: { MCP_ENABLED: 'true' } })
      await executeQuery(
        "INSERT INTO admin_notes (body) VALUES ('Rotate the payment webhook secret on Friday')"
      )
      await createAuthenticatedMember({ email: 'omar@crm.example', name: 'Omar Said' })
      const memberKey = await createApiKey({ name: 'mcp-member' })
      await createAuthenticatedViewer({ email: 'lea@crm.example', name: 'Lea Martin' })
      const viewerKey = await createApiKey({ name: 'mcp-viewer' })
      const { adminId, adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      const history = await seedRunHistory(page.request, executeQuery)
      const listRuns = async (args: Record<string, unknown>) =>
        decodeOrThrow(automationsRunsListResponseSchema)(
          JSON.parse(textOf(await mcpClient.callTool('crm_admin_automation_runs_list', args)))
        )

      await test.step('APP-AI-MCP-ADMIN-001: an admin credential is offered the four automation admin read tools', async () => {
        await mcpClient.connect('http', asApiKey(adminKey))
        const { tools } = await mcpClient.listTools()
        const offered = tools.map((tool) => tool.name).filter((name) => ADMIN_TOOL_NAMES.has(name))
        expect([...offered].sort()).toEqual([...ADMIN_TOOLS].sort())
      })

      await test.step('APP-AI-MCP-ADMIN-002: every admin read tool is marked read-only, non-destructive and idempotent', async () => {
        const { tools } = await mcpClient.listTools()
        for (const name of ADMIN_TOOLS) {
          const tool = mcpClient.findTool(tools, name)
          expect(tool?.annotations?.readOnlyHint, name).toBe(true)
          expect(tool?.annotations?.destructiveHint, name).toBe(false)
          expect(tool?.annotations?.idempotentHint, name).toBe(true)
        }
      })

      await test.step('APP-AI-MCP-ADMIN-003: failed runs since an hour ago answer exactly the recent failures, newest first', async () => {
        const anHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString()
        const recent = await listRuns({ status: 'failed', from: anHourAgo })
        expect(recent.items.map((run) => run.id)).toEqual([...history.recentFailedRunIds])
        expect(recent.items[0]!.error).toContain('Oakfield Dental')
      })

      await test.step('APP-AI-MCP-ADMIN-004: the runs list narrows by automation name and by automation id, and the two combine', async () => {
        const { rows } = await executeQuery(
          "SELECT id FROM system.automation_definitions WHERE name = 'charge-renewals'"
        )
        const chargeRenewalsId = String(rows[0]!.id)
        const byName = (await listRuns({ automationName: 'charge-renewals' })).items
        expect(byName).toHaveLength(3)
        const byId = (await listRuns({ automationId: chargeRenewalsId })).items
        expect(byId.map((run) => run.id)).toEqual(byName.map((run) => run.id))
        const both = await listRuns({
          automationName: 'sync-invoices',
          automationId: chargeRenewalsId,
        })
        expect(both.items).toEqual([])
      })

      await test.step('APP-AI-MCP-ADMIN-005: a free-text search matches a word found only in a run failure message', async () => {
        const found = await listRuns({ q: 'Oakfield' })
        expect(found.items.map((run) => run.id)).toEqual([history.recentFailedRunIds[0]])
        expect(found.appliedQuery).toBe('Oakfield')
      })

      await test.step('APP-AI-MCP-ADMIN-006: limit and cursor page through every run once', async () => {
        const seen: Array<string> = []
        let cursor: string | null = null
        let pageCount = 0
        do {
          const answer = await listRuns(cursor === null ? { limit: 2 } : { limit: 2, cursor })
          seen.push(...answer.items.map((run) => run.id))
          cursor = answer.nextCursor
          pageCount += 1
        } while (cursor !== null && pageCount < 5)
        expect(pageCount).toBe(3)
        expect(seen).toEqual([...history.allRunIds])
      })

      await test.step('APP-AI-MCP-ADMIN-007: a from later than to is refused as invalid arguments', async () => {
        const refused = await mcpClient.callToolRaw('crm_admin_automation_runs_list', {
          from: '2026-10-06T12:00:00.000Z',
          to: '2026-10-06T09:00:00.000Z',
        })
        expect('error' in refused ? refused.error.code : undefined).toBe(-32_602)
      })

      await test.step('APP-AI-MCP-ADMIN-008: reading one run answers its steps in order, each with the entries it logged', async () => {
        const run = decodeOrThrow(automationsRunsDetailWithStepsResponseSchema)(
          JSON.parse(
            textOf(
              await mcpClient.callTool('crm_admin_automation_run_read', {
                runId: history.stockCheckRunId,
              })
            )
          )
        )
        expect(run.steps.map((step) => step.name)).toEqual(['checkStock', 'recordCheck'])
        expect(run.steps[0]!.logs).toHaveLength(3)
        expect(run.steps[1]!.logs).toEqual([])
      })

      await test.step('APP-AI-MCP-ADMIN-009: an unknown run id and a malformed one get the same not-found error', async () => {
        const unknown = await mcpClient.callToolRaw('crm_admin_automation_run_read', {
          runId: 'ffffffff-ffff-4fff-bfff-ffffffffffff',
        })
        const malformed = await mcpClient.callToolRaw('crm_admin_automation_run_read', {
          runId: 'run-42; DROP TABLE automation_runs',
        })
        const unknownError = 'error' in unknown ? unknown.error : undefined
        expect(unknownError?.message).toMatch(/not found/i)
        expect('error' in malformed ? malformed.error : undefined).toEqual(unknownError)
      })

      await test.step('APP-AI-MCP-ADMIN-010: the overview answers the period totals and a dense bucketed series', async () => {
        const overview = decodeOrThrow(automationsOverviewResponseSchema)(
          JSON.parse(
            textOf(await mcpClient.callTool('crm_admin_automations_overview', { period: '7d' }))
          )
        )
        expect(overview.totals.automations).toBe(3)
        expect(overview.totals.failures_24h).toBe(3)
        expect(overview.series.interval).toBe('1d')
      })

      await test.step('APP-AI-MCP-ADMIN-011: the catalog answers every declared automation in config order', async () => {
        const catalog = decodeOrThrow(automationsCatalogResponseSchema)(
          JSON.parse(textOf(await mcpClient.callTool('crm_admin_automations_catalog', {})))
        )
        expect(catalog.items.map((item) => item.name)).toEqual([
          'sync-invoices',
          'charge-renewals',
          'stock-check',
        ])
      })

      await test.step('APP-AI-MCP-ADMIN-013: each successful list, read and overview call writes one admin audit event', async () => {
        // Eight successful list calls (003 x1, 004 x3, 005 x1, 006 x3) — the
        // refused window of 007 wrote nothing; one successful run read in 008,
        // the two not-found reads of 009 wrote nothing; one overview in 010; the
        // catalog of 011 wrote nothing, as its admin endpoint writes nothing.
        const audit = await automationAuditOf(page.request, adminId)
        const count = (action: string) => audit.filter((entry) => entry.action === action).length
        expect(count('automation.runs.list.queried')).toBe(8)
        expect(count('automation.runs.detail.queried')).toBe(1)
        expect(count('automation.overview.queried')).toBe(1)
        expect(audit).toHaveLength(10)
      })

      await test.step('APP-AI-MCP-ADMIN-014: each admin read tool call writes its ledger row', async () => {
        // Fourteen calls so far, the refused and not-found ones included:
        // 003 x1, 004 x3, 005 x1, 006 x3, 007 x1, 008 x1, 009 x2, 010 x1, 011 x1.
        const { rows } = await executeQuery(
          "SELECT caller_role FROM system.ai_tool_calls WHERE tool_name LIKE 'crm_admin_%'"
        )
        expect(rows).toHaveLength(14)
        expect(rows.every((row) => row.caller_role === 'admin')).toBe(true)
      })

      await test.step('APP-AI-MCP-ADMIN-012: member and viewer credentials are not offered the admin read tools and are refused by name', async () => {
        for (const key of [memberKey.key, viewerKey.key]) {
          await mcpClient.connect('http', asApiKey(key))
          const { tools } = await mcpClient.listTools()
          expect(
            tools.map((tool) => tool.name).filter((name) => ADMIN_TOOL_NAMES.has(name))
          ).toEqual([])
          expect(mcpClient.findTool(tools, 'crm_invoices_list')).toBeDefined()
          const denied = await mcpClient.callToolRaw('crm_admin_automation_runs_list', {})
          expect('error' in denied ? denied.error : undefined).toBeDefined()
          expect(JSON.stringify(denied)).not.toContain('Oakfield Dental')
        }
      })

      await test.step('APP-AI-MCP-ADMIN-018: a table named admin_notes keeps ordinary data tools that a member may call', async () => {
        await mcpClient.connect('http', asApiKey(memberKey.key))
        const notes = await mcpClient.callTool('crm_admin_notes_list', { limit: 10 })
        expect(textOf(notes)).toContain('Rotate the payment webhook secret on Friday')
      })

      await test.step('APP-AI-MCP-ADMIN-015: a run whose captured values were erased reads back marked, without them', async () => {
        const miasRunId = history.recentFailedRunIds[1]
        await mcpClient.connect('http', asApiKey(adminKey))
        expect((await listRuns({ q: 'Mia Keller' })).items.map((run) => run.id)).toEqual([
          miasRunId,
        ])
        await executeQuery(
          `UPDATE system.automation_runs
              SET trigger_data = NULL, error = NULL, values_erased_at = now()
            WHERE id = $1`,
          [miasRunId]
        )
        await executeQuery(
          `UPDATE system.automation_run_steps
              SET input = NULL, output = NULL, error = NULL, logs = NULL
            WHERE run_id = $1`,
          [miasRunId]
        )
        const after = decodeOrThrow(automationsRunsDetailWithStepsResponseSchema)(
          JSON.parse(
            textOf(await mcpClient.callTool('crm_admin_automation_run_read', { runId: miasRunId }))
          )
        )
        expect(after.valuesErasedAt).toEqual(expect.any(String))
        expect(JSON.stringify(after)).not.toContain('Mia Keller')
        expect((await listRuns({ q: 'Mia Keller' })).items).toEqual([])
      })

      await test.step('APP-AI-MCP-ADMIN-019: the console tools listing answers the admin read tools under the admin category', async () => {
        const admin = decodeOrThrow(mcpToolsResponseSchema)(
          await (await page.request.get('/api/admin/mcp/tools?category=admin')).json()
        )
        expect(admin.tools.map((tool) => tool.name)).toEqual(
          expect.arrayContaining([...ADMIN_TOOLS])
        )
        const everything = decodeOrThrow(mcpToolsResponseSchema)(
          await (await page.request.get('/api/admin/mcp/tools')).json()
        )
        expect(everything.tools.every((tool) => tool.category === 'table')).toBe(true)
      })

      await test.step('APP-AI-MCP-ADMIN-016: with MCP_EXPOSE_INTERNALS=false the admin read tools are neither offered nor callable', async () => {
        await startServerWithSchema(RUNS_APP, {
          env: { MCP_ENABLED: 'true', MCP_EXPOSE_INTERNALS: 'false' },
          freshDatabase: true,
        })
        const closed = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
        await mcpClient.connect('http', asApiKey(closed.adminKey))
        const { tools } = await mcpClient.listTools()
        expect(tools.map((tool) => tool.name).filter((name) => ADMIN_TOOL_NAMES.has(name))).toEqual(
          []
        )
        expect(mcpClient.findTool(tools, 'crm_invoices_list')).toBeDefined()
        const denied = await mcpClient.callToolRaw('crm_admin_automations_catalog', {})
        expect('error' in denied ? denied.error : undefined).toBeDefined()
        const hidden = decodeOrThrow(mcpToolsResponseSchema)(
          await (await page.request.get('/api/admin/mcp/tools?category=admin')).json()
        )
        expect(hidden.total).toBe(0)
      })

      await test.step('APP-AI-MCP-ADMIN-017: a table whose tools would answer to an admin read tool name refuses the boot', async () => {
        await expect(
          startServerWithSchema(COLLIDING_APP, { env: { MCP_ENABLED: 'true' } })
        ).rejects.toThrow(/admin_automation_runs/)
      })
    }
  )
})
