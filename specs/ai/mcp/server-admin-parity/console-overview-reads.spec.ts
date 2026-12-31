/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { footprintOverviewResponseSchema } from '@/domain/models/api/admin/footprint'
import {
  adminAttentionResponseSchema,
  adminOverviewResponseSchema,
} from '@/domain/models/api/admin/overview'
import { adminSearchResponseSchema } from '@/domain/models/api/admin/search'
import { storageStatusResponseSchema } from '@/domain/models/api/admin/storage/status'
import { tablesOverviewResponseSchema } from '@/domain/models/api/admin/tables'
import { test, expect } from '@/specs/fixtures'
import { MCP_AUTH, asApiKey } from '@/specs/fixtures/mcp'
import {
  bootAdmin,
  callJson,
  expectAdminOffered,
  expectHiddenAndRefusedForLesserRoles,
  mintLesserKeys,
  readAuditOf,
} from './_helpers'
import type { McpTestHelper } from '@/specs/fixtures/mcp'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Console Overview Reads over MCP
 *
 * Source: docs/user-stories/as-developer/ai/mcp/server-admin-parity.md
 * Decision: DEC-292
 *
 *   crm_admin_overview_read        → GET /api/admin/overview            (not audited, as the route)
 *   crm_admin_attention_read       → GET /api/admin/attention           (not audited, as the route)
 *   crm_admin_search               → GET /api/admin/search              (not audited, as the route)
 *   crm_admin_footprint_overview   → GET /api/admin/footprint/overview  (not audited, as the route)
 *   crm_admin_storage_status       → GET /api/admin/storage/status      (not audited, as the route)
 *   crm_admin_tables_overview      → GET /api/admin/tables/overview     (table.overview.queried)
 *
 * The storage transform-cache DELETE beside the status read is an action and
 * is not mirrored.
 */

const CONSOLE_TOOLS = [
  'crm_admin_overview_read',
  'crm_admin_attention_read',
  'crm_admin_search',
  'crm_admin_footprint_overview',
  'crm_admin_storage_status',
  'crm_admin_tables_overview',
] as const

/**
 * A CRM with an invoices table and a contacts table, and one optional
 * environment variable left unset. The attention report counts only REQUIRED
 * variables — an unset required one refuses boot, so on a running instance the
 * cell reads zero — and the optional one is what proves it is not counted.
 */
const CONSOLE_APP = {
  name: 'crm',
  auth: MCP_AUTH,
  tables: [
    {
      name: 'invoices',
      // Every signed-in role reads the invoices, so each is offered their tools.
      permissions: { read: ['admin', 'member', 'viewer'] },
      fields: [
        { id: 1, name: 'number', type: 'single-line-text', required: true },
        { id: 2, name: 'customer', type: 'single-line-text' },
        { id: 3, name: 'amount', type: 'decimal' },
      ],
    },
    {
      name: 'contacts',
      fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
    },
  ],
  env: [
    {
      key: 'SLACK_WEBHOOK_URL',
      description: 'Where overdue invoice alerts are posted',
      required: false,
    },
  ],
} as const

/** Three invoices, created through the records API with the admin session. */
const INVOICES = [
  { number: 'INV-2026-0412', customer: 'Hartley and Sons', amount: 1250 },
  { number: 'INV-2026-0413', customer: 'Oakfield Dental', amount: 480 },
  { number: 'INV-2026-0414', customer: 'Mia Keller', amount: 95.5 },
] as const

/**
 * Local storage needs its directory named, or the instance refuses to boot. The
 * status read only reports it; nothing is written there.
 */
const LOCAL_STORAGE_ENV = {
  STORAGE_PROVIDER: 'local',
  STORAGE_LOCAL_DIRECTORY: join(tmpdir(), 'sovrium-mcp-parity-storage'),
} as const

const createInvoices = async (request: APIRequestContext): Promise<void> => {
  for (const invoice of INVOICES) {
    const response = await request.post('/api/tables/invoices/records', { data: invoice })
    expect(response.ok()).toBe(true)
  }
}

/** Poll the search tool until `predicate` holds — the search index is written asynchronously. */
const searchUntil = async (
  mcpClient: McpTestHelper,
  q: string,
  predicate: (answer: typeof adminSearchResponseSchema.Type) => boolean
): Promise<typeof adminSearchResponseSchema.Type> => {
  let last: typeof adminSearchResponseSchema.Type | undefined
  await expect
    .poll(
      async () => {
        last = decodeOrThrow(adminSearchResponseSchema)(
          await callJson(mcpClient, 'crm_admin_search', { q })
        )
        return predicate(last)
      },
      { timeout: 15_000, intervals: [250, 500, 1000] }
    )
    .toBe(true)
  return last!
}

test.describe('US-AI-MCP-SERVER-ADMIN-PARITY-CONSOLE: Console overview reads', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-MCP-ADMINP-CONSOLE-001: an admin credential is offered the six console overview read tools, each read-only',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: the CRM with MCP on
      await startServerWithSchema(CONSOLE_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })

      // WHEN: the admin credential lists its tools
      await mcpClient.connect('http', asApiKey(adminKey))
      const { tools } = await mcpClient.listTools()

      // THEN: the six console reads are offered, each read-only, non-destructive, idempotent
      expectAdminOffered(mcpClient, tools, CONSOLE_TOOLS)

      // AND: the transform-cache purge beside the storage status is not mirrored
      expect(tools.map((tool) => tool.name).filter((name) => /cache/.test(name))).toEqual([])
    }
  )

  test(
    'APP-AI-MCP-ADMINP-CONSOLE-002: the overview answers the live record count and the user count, in the overview shape',
    { tag: ['@spec', '@domain:ai'] },
    async ({ page, startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: three invoices and the admin
      await startServerWithSchema(CONSOLE_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await createInvoices(page.request)
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin reads the overview
      const overview = decodeOrThrow(adminOverviewResponseSchema)(
        await callJson(mcpClient, 'crm_admin_overview_read')
      )

      // THEN: the three invoices are the live records, and the admin is the one user
      expect(overview.records.total).toBe(3)
      expect(overview.users.total).toBe(1)
    }
  )

  test(
    'APP-AI-MCP-ADMINP-CONSOLE-003: the attention report leaves an unset optional variable unflagged, counts the declared fields, and answers what the attention endpoint answers',
    { tag: ['@spec', '@domain:ai'] },
    async ({ page, startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: one declared OPTIONAL environment variable left unset, four declared fields
      await startServerWithSchema(CONSOLE_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin reads the attention report
      const attention = decodeOrThrow(adminAttentionResponseSchema)(
        await callJson(mcpClient, 'crm_admin_attention_read')
      )

      // THEN: the optional variable is not flagged — only a required one would be
      expect(attention.variablesUnset).toBe(0)
      expect(attention.variablesUnsetDetail).not.toContain('SLACK_WEBHOOK_URL')

      // AND: the declared fields are counted, and nothing failed since boot
      expect(attention.tableFields).toBe(4)
      expect(attention.failedRuns).toBe(0)

      // AND: it is the attention endpoint answer for the same process, but for the
      // clock: the stamp and the uptime are read a few milliseconds apart
      const fromRoute = decodeOrThrow(adminAttentionResponseSchema)(
        await (await page.request.get('/api/admin/attention')).json()
      )
      expect({ ...attention, generatedAt: '', uptimeMs: 0 }).toEqual({
        ...fromRoute,
        generatedAt: '',
        uptimeMs: 0,
      })
      // AND: the uptime is the same process clock, read later by the route
      expect(typeof attention.uptimeMs).toBe('number')
      expect(fromRoute.uptimeMs).toBeGreaterThanOrEqual(attention.uptimeMs ?? 0)
      expect((fromRoute.uptimeMs ?? 0) - (attention.uptimeMs ?? 0)).toBeLessThan(30_000)
    }
  )

  test(
    'APP-AI-MCP-ADMINP-CONSOLE-004: the global search finds a record by its label and echoes the query, in the search shape',
    { tag: ['@spec', '@domain:ai'] },
    async ({ page, startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: three invoices; a record is indexed under its label, the first
      // text field holding a value — here the invoice number
      await startServerWithSchema(CONSOLE_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await createInvoices(page.request)
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin searches for one invoice number until the index has caught up
      const found = await searchUntil(mcpClient, 'INV-2026-0413', (answer) =>
        answer.groups.some((group) => group.type === 'record' && group.results.length > 0)
      )

      // THEN: the query is echoed, and exactly that invoice matches
      expect(found.query).toBe('INV-2026-0413')
      const records = found.groups.find((group) => group.type === 'record')!.results
      expect(records.map((record) => record.title)).toEqual(['INV-2026-0413'])
      expect(records[0]!.href).toMatch(/^\/_admin\/records\/invoices\?record=/)
    }
  )

  test(
    'APP-AI-MCP-ADMINP-CONSOLE-005: the footprint overview answers the eco posture the operator set, in the footprint shape',
    { tag: ['@spec', '@domain:ai'] },
    async ({ page, startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: an instance whose operator chose the strict eco posture
      await startServerWithSchema(CONSOLE_APP, {
        env: { MCP_ENABLED: 'true', ECO_MODE: 'strict' },
      })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin reads the footprint overview
      const footprint = decodeOrThrow(footprintOverviewResponseSchema)(
        await callJson(mcpClient, 'crm_admin_footprint_overview')
      )

      // THEN: the posture is strict, and the levers list says so
      expect(footprint.ecoMode).toBe('strict')
      expect(footprint.levers.length).toBeGreaterThan(0)

      // AND: it is the footprint endpoint answer
      const fromRoute = decodeOrThrow(footprintOverviewResponseSchema)(
        await (await page.request.get('/api/admin/footprint/overview')).json()
      )
      expect(footprint.ecoMode).toBe(fromRoute.ecoMode)
      expect(footprint.levers).toEqual(fromRoute.levers)
    }
  )

  test(
    'APP-AI-MCP-ADMINP-CONSOLE-006: the storage status answers the active storage provider exactly as the storage endpoint does',
    { tag: ['@spec', '@domain:ai'] },
    async ({ page, startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: an instance on the default local storage
      await startServerWithSchema(CONSOLE_APP, {
        env: { MCP_ENABLED: 'true', ...LOCAL_STORAGE_ENV },
      })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin reads the storage status
      const status = decodeOrThrow(storageStatusResponseSchema)(
        await callJson(mcpClient, 'crm_admin_storage_status')
      )

      // THEN: the local provider
      expect(status.provider).toBe('local')

      // AND: it is the storage endpoint answer, key for key
      const fromRoute = await (await page.request.get('/api/admin/storage/status')).json()
      expect(status).toEqual(decodeOrThrow(storageStatusResponseSchema)(fromRoute))
    }
  )

  test(
    'APP-AI-MCP-ADMINP-CONSOLE-007: the tables overview answers each table row count and the period writes, in the tables overview shape',
    { tag: ['@spec', '@domain:ai'] },
    async ({ page, startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: three invoices and no contact
      await startServerWithSchema(CONSOLE_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await createInvoices(page.request)
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin reads the seven-day tables overview
      const overview = decodeOrThrow(tablesOverviewResponseSchema)(
        await callJson(mcpClient, 'crm_admin_tables_overview', { period: '7d' })
      )

      // THEN: invoices holds three rows, contacts none, and the totals agree
      const rows = Object.fromEntries(
        overview.by_table.map((table) => [table.name, table.rowCount])
      )
      expect(rows).toMatchObject({ invoices: 3, contacts: 0 })
      expect(overview.totals.total_rows).toBe(3)
      expect(overview.totals.writes_in_period).toBeGreaterThanOrEqual(3)
    }
  )

  test(
    'APP-AI-MCP-ADMINP-CONSOLE-008: member and viewer credentials are not offered the console reads and are refused by name',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      page,
      startServerWithSchema,
      mcpClient,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: member and viewer keys, then the admin, who creates three invoices
      await startServerWithSchema(CONSOLE_APP, { env: { MCP_ENABLED: 'true' } })
      const keys = await mintLesserKeys({
        createAuthenticatedMember,
        createAuthenticatedViewer,
        createApiKey,
      })
      const { adminId } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await createInvoices(page.request)

      // WHEN: each lesser credential lists its tools and calls every console read by name
      // THEN: none is offered, every call is refused, and no refusal carries an instance figure or a hit
      await expectHiddenAndRefusedForLesserRoles(mcpClient, keys, {
        calls: CONSOLE_TOOLS.map((name) =>
          name === 'crm_admin_search' ? ([name, { q: '0413' }] as const) : ([name, {}] as const)
        ),
        positiveControl: 'crm_invoices_list',
        secrets: ['SLACK_WEBHOOK_URL', 'INV-2026-0413'],
      })

      // AND: no read was recorded
      expect(await readAuditOf(page.request, adminId)).toEqual([])
    }
  )

  test(
    'APP-AI-MCP-ADMINP-CONSOLE-009: the tables overview writes the event its endpoint writes, over MCP, and the five other console reads write none',
    { tag: ['@spec', '@domain:ai'] },
    async ({ page, startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: the admin connected
      await startServerWithSchema(CONSOLE_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminId, adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin calls each of the six console reads once
      for (const name of CONSOLE_TOOLS) {
        await mcpClient.callTool(name, name === 'crm_admin_search' ? { q: 'Hartley' } : {})
      }

      // THEN: exactly one event — the tables overview — stamped as an MCP read
      const audit = await readAuditOf(page.request, adminId)
      expect(audit.map((entry) => [entry.action, entry.resource.type, entry.transport])).toEqual([
        ['table.overview.queried', 'table', 'mcp'],
      ])
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-MCP-ADMINP-CONSOLE-REGRESSION: an admin takes the pulse of the instance over MCP while member and viewer credentials see none of it',
    { tag: ['@regression', '@domain:ai'] },
    async ({
      page,
      startServerWithSchema,
      mcpClient,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: member and viewer keys, then the admin, who creates three invoices
      await startServerWithSchema(CONSOLE_APP, {
        env: { MCP_ENABLED: 'true', ECO_MODE: 'strict', ...LOCAL_STORAGE_ENV },
      })
      const keys = await mintLesserKeys({
        createAuthenticatedMember,
        createAuthenticatedViewer,
        createApiKey,
      })
      const { adminId, adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await createInvoices(page.request)

      await test.step('APP-AI-MCP-ADMINP-CONSOLE-008: member and viewer credentials are not offered the console reads', async () => {
        await expectHiddenAndRefusedForLesserRoles(mcpClient, keys, {
          calls: [
            ['crm_admin_overview_read', {}],
            ['crm_admin_search', { q: '0413' }],
          ],
          positiveControl: 'crm_invoices_list',
          secrets: ['INV-2026-0413'],
        })
        expect(await readAuditOf(page.request, adminId)).toEqual([])
      })

      await mcpClient.connect('http', asApiKey(adminKey))

      await test.step('APP-AI-MCP-ADMINP-CONSOLE-001: an admin credential is offered the six console overview read tools', async () => {
        const { tools } = await mcpClient.listTools()
        expectAdminOffered(mcpClient, tools, CONSOLE_TOOLS)
      })

      await test.step('APP-AI-MCP-ADMINP-CONSOLE-002: the overview answers the live record count', async () => {
        const overview = decodeOrThrow(adminOverviewResponseSchema)(
          await callJson(mcpClient, 'crm_admin_overview_read')
        )
        expect(overview.records.total).toBe(3)
      })

      await test.step('APP-AI-MCP-ADMINP-CONSOLE-003: the attention report leaves an unset optional variable unflagged', async () => {
        const attention = decodeOrThrow(adminAttentionResponseSchema)(
          await callJson(mcpClient, 'crm_admin_attention_read')
        )
        expect(attention.variablesUnset).toBe(0)
        expect(attention.tableFields).toBe(4)
      })

      await test.step('APP-AI-MCP-ADMINP-CONSOLE-004: the global search finds a record by its label', async () => {
        const found = await searchUntil(mcpClient, 'INV-2026-0413', (answer) =>
          answer.groups.some((group) => group.type === 'record' && group.results.length > 0)
        )
        expect(found.query).toBe('INV-2026-0413')
        expect(
          found.groups.find((group) => group.type === 'record')!.results.map((r) => r.title)
        ).toEqual(['INV-2026-0413'])
      })

      await test.step('APP-AI-MCP-ADMINP-CONSOLE-005: the footprint overview answers the eco posture the operator set', async () => {
        const footprint = decodeOrThrow(footprintOverviewResponseSchema)(
          await callJson(mcpClient, 'crm_admin_footprint_overview')
        )
        expect(footprint.ecoMode).toBe('strict')
      })

      await test.step('APP-AI-MCP-ADMINP-CONSOLE-006: the storage status answers the active storage provider', async () => {
        const status = decodeOrThrow(storageStatusResponseSchema)(
          await callJson(mcpClient, 'crm_admin_storage_status')
        )
        expect(status.provider).toBe('local')
      })

      await test.step('APP-AI-MCP-ADMINP-CONSOLE-007: the tables overview answers each table row count', async () => {
        const overview = decodeOrThrow(tablesOverviewResponseSchema)(
          await callJson(mcpClient, 'crm_admin_tables_overview', { period: '7d' })
        )
        expect(overview.totals.total_rows).toBe(3)
      })

      await test.step('APP-AI-MCP-ADMINP-CONSOLE-009: the tables overview writes its endpoint event over MCP and the other console reads write none', async () => {
        const audit = await readAuditOf(page.request, adminId)
        expect(audit.map((entry) => [entry.action, entry.transport])).toEqual([
          ['table.overview.queried', 'mcp'],
        ])
      })
    }
  )
})
