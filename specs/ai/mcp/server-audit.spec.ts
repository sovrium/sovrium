/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Pool } from 'pg'
import { test, expect, eachDialect, freshOnFirstBoot } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { activeDialect } from '@/specs/fixtures/default-database'
import { MCP_AUTH, asApiKey } from '@/specs/fixtures/mcp'
import { TEST_INTERNAL_SCHEDULER_TOKEN } from '@/specs/fixtures/test-constants'
import { lit } from '@/specs/helpers/account-erasure'
import type { DatabaseDialect } from '@/specs/fixtures/dialect-parameterize'

/**
 * E2E Tests for Audit Logging of MCP Tool Calls
 *
 * Source: docs/user-stories/as-developer/ai/mcp/server-audit.md
 *
 * Validates that every successful or failed tools/call is recorded to
 * system.ai_tool_calls with the connecting role, input args, output result,
 * error message (when failed), and latency. tools/list is NOT audited.
 * MCP_AUDIT_ENABLED=false disables logging entirely.
 *
 * -001..-008 run on Postgres only (they hard-code the `system.` schema
 * qualifier and `::int` casts). -009..-010 are the cross-dialect guards; -011
 * pins the tier-1 resolver ordering. See the block comments below each.
 */

/**
 * Physical name of the MCP audit ledger on the active dialect.
 *
 * PostgreSQL namespaces it as `system.ai_tool_calls`; SQLite has no schema concept, so the
 * `system` namespace is a flat `system_` table prefix and the same ledger is
 * `system_ai_tool_calls`. Mirrors the production selector `systemTableRef()` in
 * `src/infrastructure/database/sql/dialect-sql.ts`.
 */
const auditTable = (dialect: DatabaseDialect): string =>
  dialect === 'sqlite' ? 'system_ai_tool_calls' : 'system.ai_tool_calls'

type AuditFixtures = Parameters<Parameters<typeof test>[2]>[0]

/** A CRM whose two tables an assistant may list: the calls the ledger records. */
const LEDGER_APP = {
  name: 'crm',
  auth: MCP_AUTH,
  tables: [
    {
      name: 'contacts',
      fields: [{ name: 'email', type: 'email' }],
    },
    {
      name: 'orders',
      fields: [{ name: 'amount_cents', type: 'number' }],
    },
  ],
} as const

/** Boot {@link LEDGER_APP} on PostgreSQL and connect an admin. */
const connectLedgerAdmin = async ({
  startServerWithSchema,
  mcpClient,
  createAuthenticatedAdmin,
  createApiKey,
}: Pick<
  AuditFixtures,
  'startServerWithSchema' | 'mcpClient' | 'createAuthenticatedAdmin' | 'createApiKey'
>): Promise<void> => {
  await startServerWithSchema(LEDGER_APP, { env: { MCP_ENABLED: 'true' } })
  await createAuthenticatedAdmin({
    email: 'ines@crm.example',
    password: 'AdminPass123!',
    name: 'Ines Duval',
  })
  const adminKey = await createApiKey({ name: 'mcp-admin' })
  await mcpClient.connect('http', asApiKey(adminKey.key))
}

/** The ledger rows the list tool answered, parsed from its text parts. */
const ledgerRowsOf = (result: {
  readonly content: ReadonlyArray<{ readonly type: string; readonly text?: string }>
}): ReadonlyArray<Record<string, unknown>> =>
  JSON.parse(
    result.content
      .filter((part) => part.type === 'text')
      .map((part) => part.text ?? '')
      .join('')
  ) as ReadonlyArray<Record<string, unknown>>

/** The JSON-RPC error a refused call answered, or `undefined` when it answered rows. */
const ledgerRefusalOf = async (
  mcpClient: AuditFixtures['mcpClient'],
  args: Record<string, unknown>
): Promise<{ readonly code: number; readonly message: string } | undefined> => {
  const response = await mcpClient.callToolRaw('crm_system_ai_tool_calls_list', args)
  return 'error' in response ? response.error : undefined
}

/**
 * APP-AI-MCP-AUDIT-012: when the ledger store fails, the list tool answers one
 * fixed message, never the database's own text — which can name tables,
 * columns and connection details. Two different breakages (a projected column
 * gone, then the whole table) must answer the same words.
 *
 * Named `expect*` deliberately: shared by the `@spec` test and its regression step.
 */
const expectLedgerStoreFailureRedacted = async ({
  mcpClient,
  executeQuery,
}: Pick<AuditFixtures, 'mcpClient' | 'executeQuery'>): Promise<void> => {
  // GIVEN: the ledger answers while its store is intact (the positive control)
  await mcpClient.callTool('crm_contacts_list', { limit: 2 })
  expect(await ledgerRefusalOf(mcpClient, { limit: 10 })).toBeUndefined()

  // WHEN: a column the tool reads disappears, and then the whole table
  await executeQuery('ALTER TABLE system.ai_tool_calls DROP COLUMN transport')
  const onMissingColumn = await ledgerRefusalOf(mcpClient, { limit: 10 })
  await executeQuery('ALTER TABLE system.ai_tool_calls RENAME TO ai_tool_calls_parked')
  const onMissingTable = await ledgerRefusalOf(mcpClient, { limit: 10 })

  // THEN: both are internal errors with the very same message
  expect(onMissingColumn?.code).toBe(-32_603)
  expect(onMissingTable?.code).toBe(-32_603)
  expect(onMissingColumn?.message).toBe(onMissingTable?.message)

  // AND: the message carries none of the database's words
  expect(onMissingColumn?.message).not.toMatch(
    /transport|ai_tool_calls|relation|column|does not exist/i
  )
}

/**
 * Seed the ledger: two contact lists and one order list, the FIRST contact list
 * then backdated three hours. Answers the row ids, newest first.
 */
const seedLedger = async ({
  mcpClient,
  executeQuery,
}: Pick<AuditFixtures, 'mcpClient' | 'executeQuery'>): Promise<{
  readonly staleContactsId: string
  readonly newestFirst: ReadonlyArray<string>
}> => {
  await mcpClient.callTool('crm_contacts_list', { limit: 2 })
  await mcpClient.callTool('crm_orders_list', { limit: 3 })
  await mcpClient.callTool('crm_contacts_list', { limit: 4 })
  const { rows } = await executeQuery(
    "SELECT id FROM system.ai_tool_calls WHERE tool_name IN ('crm_contacts_list', 'crm_orders_list') ORDER BY created_at"
  )
  const [staleContactsId, ordersId, recentContactsId] = rows.map((row) => String(row.id))
  await executeQuery(
    "UPDATE system.ai_tool_calls SET created_at = now() - interval '3 hours' WHERE id = $1",
    [staleContactsId]
  )
  return {
    staleContactsId: staleContactsId!,
    newestFirst: [recentContactsId!, ordersId!, staleContactsId!],
  }
}

/**
 * APP-AI-MCP-AUDIT-013 (DEC-298): the ledger list takes the arguments every raw
 * list takes — `since` on its time column and `where` equalities — and says so.
 *
 * Named `expect*` deliberately: shared by the `@spec` test and its regression step.
 */
const expectLedgerSinceAndWhere = async ({
  mcpClient,
  executeQuery,
}: Pick<AuditFixtures, 'mcpClient' | 'executeQuery'>): Promise<void> => {
  // GIVEN: three recorded calls, the oldest three hours back
  const ledger = await seedLedger({ mcpClient, executeQuery })

  // WHEN: the admin lists the tools
  const { tools } = await mcpClient.listTools()

  // THEN: the ledger list advertises the four listing arguments
  const ledgerTool = mcpClient.findTool(tools, 'crm_system_ai_tool_calls_list')
  expect(Object.keys(ledgerTool?.inputSchema.properties ?? {}).toSorted()).toEqual([
    'after',
    'limit',
    'since',
    'where',
  ])

  // WHEN: the admin asks for contact lists only
  const contacts = await mcpClient.callTool('crm_system_ai_tool_calls_list', {
    where: { tool_name: 'crm_contacts_list' },
    limit: 10,
  })

  // THEN: both contact lists answer, newest first, and nothing else
  expect(ledgerRowsOf(contacts).map((row) => String(row['id']))).toEqual([
    ledger.newestFirst[0],
    ledger.staleContactsId,
  ])

  // WHEN: the admin asks for the contact lists of the last hour
  const recentContacts = await mcpClient.callTool('crm_system_ai_tool_calls_list', {
    where: { tool_name: 'crm_contacts_list' },
    since: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
    limit: 10,
  })

  // THEN: the backdated one drops out
  expect(ledgerRowsOf(recentContacts).map((row) => String(row['id']))).toEqual([
    ledger.newestFirst[0],
  ])
}

/**
 * APP-AI-MCP-AUDIT-014 (DEC-298): `session_id` and `request_id` stay out of the
 * ledger list's answer, so `where` cannot name them either: the refusal is word
 * for word the unknown-column one, whether or not the value is on a row.
 *
 * Named `expect*` deliberately: shared by the `@spec` test and its regression step.
 */
const expectLedgerWhereRefusesWithheldColumns = async ({
  mcpClient,
  executeQuery,
}: Pick<AuditFixtures, 'mcpClient' | 'executeQuery'>): Promise<void> => {
  // GIVEN: a recorded call carrying a session and a request id
  const ledger = await seedLedger({ mcpClient, executeQuery })
  await executeQuery(
    "UPDATE system.ai_tool_calls SET session_id = 'sess-7f3a91', request_id = 'req-20410' WHERE id = $1",
    [ledger.newestFirst[0]]
  )

  // WHEN: the admin filters on the real session id, a wrong one, the request id, and an unknown column
  const refusals = [
    await ledgerRefusalOf(mcpClient, { where: { session_id: 'sess-7f3a91' } }),
    await ledgerRefusalOf(mcpClient, { where: { sessionId: 'sess-0000' } }),
    await ledgerRefusalOf(mcpClient, { where: { request_id: 'req-20410' } }),
    await ledgerRefusalOf(mcpClient, { where: { favourite_colour: 'teal' } }),
  ]

  // THEN: each is refused as invalid params, with one and the same message
  for (const refusal of refusals) {
    expect(refusal?.code).toBe(-32_602)
  }
  expect(new Set(refusals.map((refusal) => refusal?.message)).size).toBe(1)

  // AND: the message repeats no value
  expect(refusals[0]?.message).not.toMatch(/sess-7f3a91|req-20410/)
}

/**
 * APP-AI-MCP-AUDIT-015 (DEC-298): `after`, the id of the last row of the
 * previous page, pages the ledger newest first without overlap or gap.
 *
 * Named `expect*` deliberately: shared by the `@spec` test and its regression step.
 */
const expectLedgerAfterPaging = async ({
  mcpClient,
  executeQuery,
}: Pick<AuditFixtures, 'mcpClient' | 'executeQuery'>): Promise<void> => {
  // GIVEN: three recorded calls, the only rows of a fresh ledger
  const ledger = await seedLedger({ mcpClient, executeQuery })
  const listed = async (args: Record<string, unknown>): Promise<ReadonlyArray<string>> =>
    ledgerRowsOf(
      await mcpClient.callTool('crm_system_ai_tool_calls_list', {
        where: { caller_role: 'admin' },
        ...args,
      })
    ).map((row) => String(row['id']))

  // WHEN: the admin pages them two at a time
  const pageOne = await listed({ limit: 2 })
  const pageTwo = await listed({ limit: 2, after: ledger.newestFirst[1] })
  const pageThree = await listed({ limit: 2, after: ledger.staleContactsId })

  // THEN: two, then the last, then none — every call once, newest first
  expect(pageOne).toEqual(ledger.newestFirst.slice(0, 2))
  expect(pageTwo).toEqual([ledger.staleContactsId])
  expect(pageThree).toEqual([])
}

test.describe('US-AI-MCP-SERVER-AUDIT: Log every MCP tool call to a queryable audit table', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-MCP-AUDIT-001: default MCP_AUDIT_ENABLED resolves to true',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: MCP enabled with default audit (no override)
      await startServerWithSchema(
        {
          name: 'crm',
          auth: MCP_AUTH,
          tables: [
            {
              name: 'contacts',
              fields: [{ name: 'email', type: 'email' }],
            },
          ],
        },
        { env: { MCP_ENABLED: 'true' } }
      )
      await createAuthenticatedAdmin()
      const key = await createApiKey({ name: 'mcp-admin' })
      await mcpClient.connect('http', asApiKey(key.key))

      // WHEN: A tools/call is invoked
      await mcpClient.callTool('crm_contacts_list', { limit: 5 })

      // THEN: An audit row exists (default audit-enabled)
      const rows = (await executeQuery(
        "SELECT count(*)::int AS n FROM system.ai_tool_calls WHERE tool_name = 'crm_contacts_list'"
      )) as unknown as { n: number }
      expect(rows.n).toBeGreaterThanOrEqual(1)
    }
  )

  test(
    'APP-AI-MCP-AUDIT-002: a successful tools/call writes one row with tool_name + args + result',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: A reachable list tool
      await startServerWithSchema(
        {
          name: 'crm',
          auth: MCP_AUTH,
          tables: [
            {
              name: 'orders',
              fields: [{ name: 'amount_cents', type: 'number' }],
            },
          ],
        },
        { env: { MCP_ENABLED: 'true' } }
      )
      await createAuthenticatedAdmin()
      const key = await createApiKey({ name: 'mcp-admin' })
      await mcpClient.connect('http', asApiKey(key.key))

      // WHEN: A tools/call with a specific argument set runs
      await mcpClient.callTool('crm_orders_list', { limit: 7 })

      // THEN: The audit row records the tool_name, input, output
      const row = (await executeQuery(
        "SELECT tool_name, input, output, error_message AS error FROM system.ai_tool_calls WHERE tool_name = 'crm_orders_list' ORDER BY created_at DESC LIMIT 1"
      )) as unknown as {
        tool_name: string
        input: { limit?: number }
        output: unknown
        error: string | null
      }
      expect(row.tool_name).toBe('crm_orders_list')
      expect(row.input.limit).toBe(7)
      expect(row.output).not.toBeNull()
      expect(row.error).toBeNull()
    }
  )

  test(
    'APP-AI-MCP-AUDIT-003: a failed tools/call writes one row with error populated',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: a contacts table whose read tool needs an id
      await startServerWithSchema(
        {
          name: 'crm',
          auth: MCP_AUTH,
          tables: [
            {
              name: 'contacts',
              fields: [
                { name: 'email', type: 'email' },
                { name: 'ssn', type: 'single-line-text' },
              ],
            },
          ],
        },
        { env: { MCP_ENABLED: 'true' } }
      )
      await createAuthenticatedAdmin()
      const key = await createApiKey({ name: 'mcp-admin' })
      await mcpClient.connect('http', asApiKey(key.key))

      // WHEN: An invalid call is issued: a read naming no id
      const response = await mcpClient.callToolRaw('crm_contacts_read', {})
      mcpClient.expectJsonRpcError(response, -32_602)

      // THEN: An audit row records the failure
      const row = (await executeQuery(
        "SELECT tool_name, error_message AS error, output FROM system.ai_tool_calls WHERE tool_name = 'crm_contacts_read' ORDER BY created_at DESC LIMIT 1"
      )) as unknown as { tool_name: string; error: string | null; output: unknown }
      expect(row.tool_name).toBe('crm_contacts_read')
      expect(row.error).not.toBeNull()
      expect(row.output).toBeNull()
    }
  )

  test(
    'APP-AI-MCP-AUDIT-004: audit row records the connecting role',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedMember,
      createApiKey,
    }) => {
      // GIVEN: A member-token call
      await startServerWithSchema(
        {
          name: 'crm',
          auth: MCP_AUTH,
          tables: [
            {
              name: 'contacts',
              fields: [{ name: 'email', type: 'email' }],
            },
          ],
        },
        { env: { MCP_ENABLED: 'true' } }
      )
      await createAuthenticatedMember()
      const memberKey = await createApiKey({ name: 'mcp-member' })
      await mcpClient.connect('http', asApiKey(memberKey.key))

      // WHEN: A member calls list
      await mcpClient.callTool('crm_contacts_list', { limit: 3 })

      // THEN: caller_role is 'member' on the audit row
      const row = (await executeQuery(
        "SELECT caller_role FROM system.ai_tool_calls WHERE tool_name = 'crm_contacts_list' ORDER BY created_at DESC LIMIT 1"
      )) as unknown as { caller_role: string }
      expect(row.caller_role).toBe('member')
    }
  )

  test(
    'APP-AI-MCP-AUDIT-005: latency_ms is a positive integer',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: Any reachable tool
      await startServerWithSchema(
        {
          name: 'crm',
          auth: MCP_AUTH,
          tables: [
            {
              name: 'contacts',
              fields: [{ name: 'email', type: 'email' }],
            },
          ],
        },
        { env: { MCP_ENABLED: 'true' } }
      )
      await createAuthenticatedAdmin()
      const key = await createApiKey({ name: 'mcp-admin' })
      await mcpClient.connect('http', asApiKey(key.key))
      await mcpClient.callTool('crm_contacts_list', { limit: 1 })

      // WHEN: We read the audit row
      const row = (await executeQuery(
        "SELECT latency_ms FROM system.ai_tool_calls WHERE tool_name = 'crm_contacts_list' ORDER BY created_at DESC LIMIT 1"
      )) as unknown as { latency_ms: number }

      // THEN: latency_ms is a positive integer
      expect(row.latency_ms).toBeGreaterThan(0)
      expect(Number.isInteger(row.latency_ms)).toBe(true)
    }
  )

  test(
    'APP-AI-MCP-AUDIT-006: tools/list calls do NOT write audit rows',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: MCP enabled and audit-enabled
      await startServerWithSchema(
        {
          name: 'crm',
          auth: MCP_AUTH,
          tables: [
            {
              name: 'contacts',
              fields: [{ name: 'email', type: 'email' }],
            },
          ],
        },
        { env: { MCP_ENABLED: 'true' } }
      )
      await createAuthenticatedAdmin()
      const key = await createApiKey({ name: 'mcp-admin' })
      await mcpClient.connect('http', asApiKey(key.key))

      // WHEN: Multiple tools/list calls (but no tools/call invocations)
      for (let i = 0; i < 5; i++) {
        await mcpClient.listTools()
      }

      // THEN: No audit rows are written for tools/list
      const rows = (await executeQuery(
        'SELECT count(*)::int AS n FROM system.ai_tool_calls'
      )) as unknown as { n: number }
      expect(rows.n).toBe(0)
    }
  )

  test(
    'APP-AI-MCP-AUDIT-007: MCP_AUDIT_ENABLED=false disables audit row writes',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: Audit explicitly disabled
      await startServerWithSchema(
        {
          name: 'crm',
          auth: MCP_AUTH,
          tables: [
            {
              name: 'contacts',
              fields: [{ name: 'email', type: 'email' }],
            },
          ],
        },
        {
          env: {
            MCP_ENABLED: 'true',
            MCP_AUDIT_ENABLED: 'false',
          },
        }
      )
      await createAuthenticatedAdmin()
      const key = await createApiKey({ name: 'mcp-admin' })
      await mcpClient.connect('http', asApiKey(key.key))

      // WHEN: A tools/call runs
      await mcpClient.callTool('crm_contacts_list', { limit: 5 })

      // THEN: No audit rows are written
      const rows = (await executeQuery(
        "SELECT count(*)::int AS n FROM system.ai_tool_calls WHERE tool_name = 'crm_contacts_list'"
      )) as unknown as { n: number }
      expect(rows.n).toBe(0)
    }
  )

  test(
    'APP-AI-MCP-AUDIT-008: admin can query system.ai_tool_calls via internal MCP tool',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: Admin token, internals exposed (default), and one prior tools/call to seed
      await startServerWithSchema(
        {
          name: 'crm',
          auth: MCP_AUTH,
          tables: [
            {
              name: 'contacts',
              fields: [{ name: 'email', type: 'email' }],
            },
          ],
        },
        { env: { MCP_ENABLED: 'true' } }
      )
      await createAuthenticatedAdmin()
      const adminKey = await createApiKey({ name: 'mcp-admin' })
      await mcpClient.connect('http', asApiKey(adminKey.key))
      // Seed one auditable call
      await mcpClient.callTool('crm_contacts_list', { limit: 2 })

      // WHEN: Admin calls the internal audit-list tool
      const result = await mcpClient.callTool('crm_system_ai_tool_calls_list', { limit: 10 })

      // THEN: The audit-call entry is observable via the internal tool
      const text = result.content
        .filter((c) => c.type === 'text')
        .map((c) => c.text)
        .join('')
      expect(text).toContain('crm_contacts_list')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-MCP-AUDIT-REGRESSION: audit pipeline end-to-end',
    { tag: ['@regression', '@domain:ai'] },
    async ({
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createApiKey,
      request,
      playwright,
    }) => {
      // SHARED SETUP: Default audit-enabled CRM with contacts (list+create with
      // a read with no id for the forced-failure path) and orders (list with field args).
      // Steps -001..-006, -008 reuse this server. AC -007 boots its own server
      // (MCP_AUDIT_ENABLED=false). AC -004 uses a separate member-token server.
      await startServerWithSchema(
        {
          name: 'crm',
          auth: MCP_AUTH,
          tables: [
            {
              name: 'contacts',
              fields: [
                { name: 'email', type: 'email' },
                { name: 'ssn', type: 'single-line-text' },
              ],
            },
            {
              name: 'orders',
              fields: [{ name: 'amount_cents', type: 'number' }],
            },
          ],
        },
        { env: { MCP_ENABLED: 'true' } }
      )
      await createAuthenticatedAdmin()
      const adminKey = await createApiKey({ name: 'mcp-admin' })
      await mcpClient.connect('http', asApiKey(adminKey.key))

      await test.step('APP-AI-MCP-AUDIT-001: default MCP_AUDIT_ENABLED resolves to true', async () => {
        // WHEN: A tools/call runs (default audit, no MCP_AUDIT_ENABLED override)
        await mcpClient.callTool('crm_contacts_list', { limit: 5 })
        // THEN: At least one audit row exists for that tool
        const rows = (await executeQuery(
          "SELECT count(*)::int AS n FROM system.ai_tool_calls WHERE tool_name = 'crm_contacts_list'"
        )) as unknown as { n: number }
        expect(rows.n).toBeGreaterThanOrEqual(1)
      })

      await test.step('APP-AI-MCP-AUDIT-002: a successful tools/call writes one row with tool_name + args + result', async () => {
        // WHEN: A tools/call with a specific argument set runs
        await mcpClient.callTool('crm_orders_list', { limit: 7 })
        // THEN: The audit row records tool_name + input.limit + non-null output + null error
        const row = (await executeQuery(
          "SELECT tool_name, input, output, error_message AS error FROM system.ai_tool_calls WHERE tool_name = 'crm_orders_list' ORDER BY created_at DESC LIMIT 1"
        )) as unknown as {
          tool_name: string
          input: { limit?: number }
          output: unknown
          error: string | null
        }
        expect(row.tool_name).toBe('crm_orders_list')
        expect(row.input.limit).toBe(7)
        expect(row.output).not.toBeNull()
        expect(row.error).toBeNull()
      })

      await test.step('APP-AI-MCP-AUDIT-003: a failed tools/call writes one row with error populated', async () => {
        // WHEN: An invalid call (a read naming no id) is issued
        const response = await mcpClient.callToolRaw('crm_contacts_read', {})
        mcpClient.expectJsonRpcError(response, -32_602)
        // THEN: The audit row records the failure (error populated, output null)
        const row = (await executeQuery(
          "SELECT tool_name, error_message AS error, output FROM system.ai_tool_calls WHERE tool_name = 'crm_contacts_read' ORDER BY created_at DESC LIMIT 1"
        )) as unknown as { tool_name: string; error: string | null; output: unknown }
        expect(row.tool_name).toBe('crm_contacts_read')
        expect(row.error).not.toBeNull()
        expect(row.output).toBeNull()
      })

      await test.step('APP-AI-MCP-AUDIT-004: audit row records the connecting role', async () => {
        // GIVEN: A member-owned key on the shared database. The admin key the
        // later steps re-use is a row in that database rather than an env var,
        // so it survives this reboot and does not need re-issuing here.
        // Re-uses the same DB as the shared
        // admin server, so the contacts schema MUST match the shared-setup
        // shape (email + ssn) — otherwise the schema migrator would drop
        // the ssn column and refuse without `allowDestructive: true`.
        await startServerWithSchema(
          {
            name: 'crm',
            auth: MCP_AUTH,
            tables: [
              {
                name: 'contacts',
                fields: [
                  { name: 'email', type: 'email' },
                  { name: 'ssn', type: 'single-line-text' },
                ],
              },
            ],
          },
          {
            env: {
              MCP_ENABLED: 'true',
            },
          }
        )
        await createAuthenticatedMember()
        const memberKey = await createApiKey({ name: 'mcp-member' })
        await mcpClient.connect('http', asApiKey(memberKey.key))
        // WHEN: A member calls list
        await mcpClient.callTool('crm_contacts_list', { limit: 3 })
        // THEN: caller_role on the audit row is 'member'
        const row = (await executeQuery(
          "SELECT caller_role FROM system.ai_tool_calls WHERE tool_name = 'crm_contacts_list' ORDER BY created_at DESC LIMIT 1"
        )) as unknown as { caller_role: string }
        expect(row.caller_role).toBe('member')
      })

      await test.step('APP-AI-MCP-AUDIT-005: latency_ms is a positive integer', async () => {
        // WHEN: Reading latency_ms from the most recent shared-server call
        await mcpClient.connect('http', asApiKey(adminKey.key))
        await mcpClient.callTool('crm_contacts_list', { limit: 1 })
        const row = (await executeQuery(
          "SELECT latency_ms FROM system.ai_tool_calls WHERE tool_name = 'crm_contacts_list' ORDER BY created_at DESC LIMIT 1"
        )) as unknown as { latency_ms: number }
        // THEN: latency_ms is a positive integer
        expect(row.latency_ms).toBeGreaterThan(0)
        expect(Number.isInteger(row.latency_ms)).toBe(true)
      })

      await test.step('APP-AI-MCP-AUDIT-006: tools/list calls do NOT write audit rows', async () => {
        // GIVEN: Capture the row count before
        const before = (await executeQuery(
          'SELECT count(*)::int AS n FROM system.ai_tool_calls'
        )) as unknown as { n: number }
        // WHEN: Multiple tools/list calls (no tools/call invocations)
        await mcpClient.connect('http', asApiKey(adminKey.key))
        for (let i = 0; i < 5; i++) {
          await mcpClient.listTools()
        }
        const after = (await executeQuery(
          'SELECT count(*)::int AS n FROM system.ai_tool_calls'
        )) as unknown as { n: number }
        // THEN: No new audit rows were written
        expect(after.n).toBe(before.n)
      })

      await test.step('APP-AI-MCP-AUDIT-007: MCP_AUDIT_ENABLED=false disables audit row writes', async () => {
        // GIVEN: Restart the shared server with audit explicitly disabled
        // BUT keep the same `adminToken` so subsequent steps that re-use
        // it (notably step -008's audit-list query) still authenticate.
        // Re-uses the shared DB, so the contacts schema MUST match the
        // shared-setup shape (email + ssn) — otherwise the schema migrator
        // would drop the ssn column and refuse without `allowDestructive`.
        await startServerWithSchema(
          {
            name: 'crm',
            auth: MCP_AUTH,
            tables: [
              {
                name: 'contacts',
                fields: [
                  { name: 'email', type: 'email' },
                  { name: 'ssn', type: 'single-line-text' },
                ],
              },
            ],
          },
          {
            env: {
              MCP_ENABLED: 'true',
              MCP_AUDIT_ENABLED: 'false',
            },
          }
        )
        await createAuthenticatedAdmin()
        const adminKey = await createApiKey({ name: 'mcp-admin' })
        await mcpClient.connect('http', asApiKey(adminKey.key))
        // WHEN: Capture row count, then issue a tools/call against the
        // audit-disabled server.
        const rows = (await executeQuery(
          "SELECT count(*)::int AS n FROM system.ai_tool_calls WHERE tool_name = 'crm_contacts_list' AND caller_role = 'admin'"
        )) as unknown as { n: number }
        const before = rows.n
        await mcpClient.callTool('crm_contacts_list', { limit: 5 })
        // THEN: No new audit rows are written for that tool on the
        // audit-off server.
        const after = (await executeQuery(
          "SELECT count(*)::int AS n FROM system.ai_tool_calls WHERE tool_name = 'crm_contacts_list' AND caller_role = 'admin'"
        )) as unknown as { n: number }
        expect(after.n).toBe(before)
      })

      await test.step('APP-AI-MCP-AUDIT-008 + APP-AI-MCP-AUDIT-011: admin can query system.ai_tool_calls via the internal MCP tool, and the tier-1 audit-list handler serves it', async () => {
        // GIVEN: Restart the shared server with audit re-enabled so the
        // seeding call below writes a row that the audit-list tool can
        // observe. The schema (email + ssn) and adminToken match the
        // shared-setup shape so the migrator has nothing destructive to
        // do, and the same adminToken still authenticates.
        await startServerWithSchema(
          {
            name: 'crm',
            auth: MCP_AUTH,
            tables: [
              {
                name: 'contacts',
                fields: [
                  { name: 'email', type: 'email' },
                  { name: 'ssn', type: 'single-line-text' },
                ],
              },
            ],
          },
          { env: { MCP_ENABLED: 'true' } }
        )
        await createAuthenticatedAdmin()
        const adminKey = await createApiKey({ name: 'mcp-admin' })
        await mcpClient.connect('http', asApiKey(adminKey.key))
        // Seed one auditable call (covers the searched tool name)
        await mcpClient.callTool('crm_contacts_list', { limit: 2 })
        // WHEN: Admin invokes the internal audit-list tool
        const result = await mcpClient.callTool('crm_system_ai_tool_calls_list', { limit: 10 })
        // THEN: Earlier calls are observable via the internal tool
        const text = result.content
          .filter((c) => c.type === 'text')
          .map((c) => c.text)
          .join('')
        expect(text).toContain('crm_contacts_list')

        // AND (APP-AI-MCP-AUDIT-011, the tier-1 resolver guard): the distinguisher
        // is the COLUMN PROJECTION, not the anti-recursion gate. Tier 1's explicit
        // 12-column projection omits `session_id` and `request_id`; tier 2 answers
        // with `SELECT *` and -- `ai_tool_calls` declaring `denylistFields: []` --
        // would put both on the wire. The two positive assertions above are what
        // stop these absences holding for an empty array or an error body.
        expect(text).toContain('caller_role')
        expect(text).not.toContain('session_id')
        expect(text).not.toContain('request_id')
      })

      // LAST: a SQLite re-boot. The two criteria below are stated "on both dialects", and a
      // Postgres-only regression cannot see how the audit INSERT and the audit-list SELECT behave
      // on SQLite.
      await test.step('APP-AI-MCP-AUDIT-009 + APP-AI-MCP-AUDIT-010: the trail persists and reads back on SQLite too', async () => {
        await startServerWithSchema(
          {
            name: 'crm',
            auth: MCP_AUTH,
            tables: [
              {
                name: 'contacts',
                fields: [{ name: 'email', type: 'email' }],
              },
            ],
          },
          { databaseEngine: 'sqlite', env: { MCP_ENABLED: 'true' } }
        )
        await createAuthenticatedAdmin()
        const sqliteKey = await createApiKey({ name: 'mcp-admin-sqlite' })
        await mcpClient.connect('http', asApiKey(sqliteKey.key))

        await mcpClient.callTool('crm_contacts_list', { limit: 5 })

        // -009: the row is PERSISTED, read straight off the table.
        const counted = (await executeQuery(
          `SELECT count(*) AS n FROM ${auditTable('sqlite')} WHERE tool_name = 'crm_contacts_list'`
        )) as unknown as { n: number | string }
        expect(Number(counted.n)).toBeGreaterThanOrEqual(1)

        // ...carrying the attribution the trail exists to provide. Limited to
        // text/integer columns, which round-trip identically on both engines --
        // `input`/`output` are jsonb on Postgres but TEXT-mode JSON on SQLite, so
        // asserting on them here would fail for a SERIALIZATION reason.
        const row = (await executeQuery(
          `SELECT tool_name, caller_role, latency_ms, error_message AS error FROM ${auditTable('sqlite')} WHERE tool_name = 'crm_contacts_list' ORDER BY created_at DESC LIMIT 1`
        )) as unknown as {
          tool_name: string
          caller_role: string
          latency_ms: number | string
          error: string | null
        }
        expect(row.tool_name).toBe('crm_contacts_list')
        expect(row.caller_role).toBe('admin')
        expect(Number(row.latency_ms)).toBeGreaterThan(0)
        expect(row.error).toBeNull()

        // -010: and it is observable through the admin audit-list TOOL, not just through the
        // table -- the read path has a statement of its own.
        const listed = await mcpClient.callTool('crm_system_ai_tool_calls_list', { limit: 10 })
        const listedText = listed.content
          .filter((c) => c.type === 'text')
          .map((c) => c.text)
          .join('')
        expect(listedText).toContain('crm_contacts_list')
      })

      // ── APP-AI-MCP-AUDIT-REGRESSION-2: the ledger read filtered and paged.
      // Each step seeds and counts the ledger from empty, so each boots a fresh database.
      const connectLedger = async (): Promise<void> =>
        connectLedgerAdmin({
          startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
          mcpClient,
          createAuthenticatedAdmin,
          createApiKey,
        })

      await test.step('APP-AI-MCP-AUDIT-013: the ledger list advertises since, where and after, and filters by tool and by time', async () => {
        await connectLedger()
        await expectLedgerSinceAndWhere({ mcpClient, executeQuery })
      })

      await test.step('APP-AI-MCP-AUDIT-014: where on session_id or request_id is refused exactly like an unknown column, whatever the value', async () => {
        await connectLedger()
        await expectLedgerWhereRefusesWithheldColumns({ mcpClient, executeQuery })
      })

      await test.step('APP-AI-MCP-AUDIT-015: after pages the ledger newest first without overlap or gap', async () => {
        await connectLedger()
        await expectLedgerAfterPaging({ mcpClient, executeQuery })
      })

      // ── what the ledger keeps of an admin or internal read. Each scenario counts
      // its own ledger rows, so each boots a fresh database.
      await test.step('APP-AI-MCP-AUDIT-REGRESSION-2: the ledger records admin and internal reads without their answers or argument values, and forgets an erased caller — APP-AI-MCP-AUDIT-016: after an admin reveals a submission body and exports the form, each ledger row keeps the answer size but no body, CSV or named form and submission; APP-AI-MCP-AUDIT-017: after an admin looks a person up through the raw user tools with an email filter, the ledger rows keep limit and the filter name but no address, name, id or answered row; APP-AI-MCP-AUDIT-018: when a member who called MCP tools is erased, every ledger row of her calls is gone and the admin reads about her name her nowhere', async () => {
        // APP-AI-MCP-AUDIT-016
        await expectRevealAndExportLeaveNoBodyInLedger({
          startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
          mcpClient,
          createAuthenticatedAdmin,
          createApiKey,
          executeQuery,
          request,
        })
        // APP-AI-MCP-AUDIT-017
        await expectInternalLookupLeavesNoPersonInLedger({
          startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
          mcpClient,
          createAuthenticatedAdmin,
          createAuthenticatedMember,
          createApiKey,
          executeQuery,
        })
        // APP-AI-MCP-AUDIT-018
        await expectErasureForgetsTheCallerInLedger({
          startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
          mcpClient,
          createAuthenticatedAdmin,
          createAuthenticatedMember,
          createApiKey,
          executeQuery,
          request,
        })
      })

      await test.step('APP-AI-MCP-AUDIT-019: a create or update tool that sets a write-only field leaves its value in the ledger as "***", the field still named, and the admin reading the ledger never sees the value', async () => {
        await startServerWithSchema(VAULT_APP, {
          freshDatabase: true,
          env: { MCP_ENABLED: 'true' },
        })
        await createAuthenticatedAdmin({ email: 'ines@vault.example' })
        const adminKey = await createApiKey({ name: 'mcp-admin' })
        await mcpClient.connect('http', asApiKey(adminKey.key))
        const created = await mcpClient.callTool('vault_apps_create', {
          data: { name: 'Billing portal', client_secret: FIRST_SECRET },
        })
        const appId = (JSON.parse(created.content[0]?.text ?? '{}') as { id?: unknown }).id
        await mcpClient.callTool('vault_apps_update', { id: appId, client_secret: ROTATED_SECRET })
        const stored = await executeQuery('SELECT client_secret FROM apps WHERE id = $1', [appId])
        expect(stored.rows[0]?.client_secret).toBe(ROTATED_SECRET)
        const { rows } = await executeQuery(
          `SELECT input FROM system.ai_tool_calls
           WHERE tool_name IN ('vault_apps_create', 'vault_apps_update') ORDER BY created_at`
        )
        expect(rows.map((row) => row['input'])).toEqual([
          { data: { name: 'Billing portal', client_secret: '***' } },
          { id: appId, client_secret: '***' },
        ])
        const ledger = await mcpClient.callTool('vault_system_ai_tool_calls_list', { limit: 50 })
        const ledgerText = JSON.stringify(ledgerRowsOf(ledger))
        expect(ledgerText).not.toContain(FIRST_SECRET)
        expect(ledgerText).not.toContain(ROTATED_SECRET)
      })

      // Boot of -020 and -021: the contacts ledger, on a fresh database
      const ledger = { adminId: '', rows: 0 }

      await test.step('APP-AI-MCP-AUDIT-020: a record deleted for good clears the input and output of every call that named or answered it, and keeps who called which tool and when', async () => {
        await startServerWithSchema(CONTACTS_LEDGER_APP, {
          freshDatabase: true,
          env: { MCP_ENABLED: 'true' },
        })
        const { user: admin } = await createAuthenticatedAdmin({
          email: 'ines@crm.example',
          password: 'AdminPass123!',
          name: 'Ines Duval',
        })
        const adminKey = await createApiKey({ name: 'mcp-admin' })
        await mcpClient.connect('http', asApiKey(adminKey.key))
        const idOf = (answer: { readonly content: ReadonlyArray<{ readonly text?: string }> }) =>
          (JSON.parse(answer.content[0]?.text ?? '{}') as { id?: unknown }).id
        const lena = idOf(
          await mcpClient.callTool('crm_contacts_create', {
            data: {
              full_name: 'Lena Brandt',
              email: 'lena.brandt@harbour.example',
              phone: '+49 40 6696 9678',
            },
          })
        )
        const omar = idOf(
          await mcpClient.callTool('crm_contacts_create', {
            data: { full_name: 'Omar Haddad', email: 'omar.haddad@quay.example' },
          })
        )
        await mcpClient.callTool('crm_contacts_read', { id: lena })
        await mcpClient.callTool('crm_contacts_update', { id: lena, phone: '+49 40 6696 9321' })
        await mcpClient.callTool('crm_contacts_list', { limit: 10 })
        await mcpClient.callTool('crm_contacts_read', { id: omar })
        const before = await allStoredLedgerRows(executeQuery)
        expect(JSON.stringify(before)).toContain('Lena Brandt')
        expect(
          (
            await request.delete(`/api/tables/contacts/records/${String(lena)}?permanent=true`)
          ).status()
        ).toBe(200)
        const after = await allStoredLedgerRows(executeQuery)
        expect(after.map((row) => [row['id'], row['tool_name'], row['created_at']])).toEqual(
          before.map((row) => [row['id'], row['tool_name'], row['created_at']])
        )
        for (const row of after) {
          expect(row['caller_id']).toBe(admin.id)
          expect(row['caller_role']).toBe('admin')
        }
        for (const index of [0, 2, 3, 4]) {
          expect(after[index]?.['input'], String(after[index]?.['tool_name'])).toBeNull()
          expect(after[index]?.['output'], String(after[index]?.['tool_name'])).toBeNull()
        }
        expect(JSON.stringify(after)).not.toContain('Lena Brandt')
        expect(JSON.stringify(after)).not.toContain('lena.brandt@harbour.example')
        expect(JSON.stringify(after)).not.toContain('+49 40')
        expect(after[1]?.['input']).toEqual(before[1]?.['input'])
        expect(after[5]?.['input']).toEqual({ id: omar })
        expect(JSON.stringify(after[5]?.['output'])).toContain('Omar Haddad')
        ledger.adminId = admin.id
        ledger.rows = after.length
      })

      await test.step('APP-AI-MCP-AUDIT-021: the daily retention sweep removes the ledger rows older than one year and keeps the younger ones', async () => {
        await executeQuery(
          `INSERT INTO system.ai_tool_calls
             (id, tool_name, caller_type, caller_id, caller_role, input, output, latency_ms, transport, created_at)
           VALUES
             ('call-last-year', 'crm_contacts_read', 'oauth', $1, 'admin', '{"id":1}',
              '{"full_name":"Lena Brandt"}', 12, 'streamable-http', now() - interval '400 days'),
             ('call-this-spring', 'crm_contacts_read', 'oauth', $1, 'admin', '{"id":2}',
              '{"full_name":"Omar Haddad"}', 9, 'streamable-http', now() - interval '300 days')`,
          [ledger.adminId]
        )
        const swept = await request.post('/api/account/retention-due', {
          headers: PURGE_TRIGGER_HEADERS,
        })
        expect(swept.status()).toBe(200)
        const { rows } = await executeQuery(
          `SELECT id, output FROM system.ai_tool_calls
            WHERE id IN ('call-last-year', 'call-this-spring')`
        )
        expect(rows.map((row) => row['id'])).toEqual(['call-this-spring'])
        expect(rows[0]?.['output']).toEqual({ full_name: 'Omar Haddad' })
        expect(await allStoredLedgerRows(executeQuery)).toHaveLength(ledger.rows + 1)
      })

      await test.step('APP-AI-MCP-AUDIT-022: a ledger row written while its record is deleted for good keeps no value of it', async () => {
        const { databaseUrl } = await startServerWithSchema(CONTACTS_LEDGER_APP, {
          freshDatabase: true,
          env: { MCP_ENABLED: 'true' },
        })
        await createAuthenticatedAdmin({
          email: 'ines@crm.example',
          password: 'AdminPass123!',
          name: 'Ines Duval',
        })
        const adminKey = await createApiKey({ name: 'mcp-admin' })
        await mcpClient.connect('http', asApiKey(adminKey.key))
        const created = await mcpClient.callTool('crm_contacts_create', {
          data: { full_name: 'Lena Brandt', email: 'lena.brandt@harbour.example' },
        })
        const lena = (JSON.parse(created.content[0]?.text ?? '{}') as { id?: unknown }).id
        // A lock key of its own: advisory locks are cluster-wide, and another
        // worker or worktree may run the same race on the same cluster at once.
        const lockKey = advisoryKeyOfThisTest()
        const holder = new Pool({ connectionString: databaseUrl, max: 1 })
        await holder.query('SELECT pg_advisory_lock($1)', [lockKey])
        await executeQuery([
          `CREATE FUNCTION public.hold_ledger_row_${String(lockKey)}() RETURNS trigger LANGUAGE plpgsql AS $$
           BEGIN PERFORM pg_advisory_xact_lock_shared(${String(lockKey)}); RETURN NEW; END $$`,
          `CREATE TRIGGER hold_ledger_row_${String(lockKey)} BEFORE INSERT ON system.ai_tool_calls FOR EACH ROW
           WHEN (NEW.tool_name = 'crm_contacts_update')
           EXECUTE FUNCTION public.hold_ledger_row_${String(lockKey)}()`,
        ])
        const waitersOn = async (condition: string): Promise<number> =>
          Number(
            (await holder.query(`SELECT count(*) AS n FROM pg_locks WHERE ${condition}`)).rows[0]?.n
          )
        try {
          const updating = mcpClient.callTool('crm_contacts_update', {
            id: lena,
            phone: '+49 40 6696 9321',
          })
          await expect
            .poll(() =>
              waitersOn(`locktype = 'advisory' AND objid = ${String(lockKey)} AND NOT granted`)
            )
            .toBe(1)
          const settled = { deleted: false }
          const deleting = request
            .delete(`/api/tables/contacts/records/${String(lena)}?permanent=true`)
            .finally(() => {
              settled.deleted = true
            })
          await expect
            .poll(
              async () =>
                settled.deleted ||
                (await waitersOn(`locktype IN ('transactionid', 'tuple') AND NOT granted`)) > 0
            )
            .toBe(true)
          await holder.query('SELECT pg_advisory_unlock($1)', [lockKey])
          const [, deleted] = await Promise.all([updating, deleting])
          expect(deleted.status()).toBe(200)
          const rows = await allStoredLedgerRows(executeQuery)
          expect(rows.map((row) => row['tool_name'])).toEqual([
            'crm_contacts_create',
            'crm_contacts_update',
          ])
          for (const row of rows) {
            expect(row['input'], String(row['tool_name'])).toBeNull()
            expect(row['output'], String(row['tool_name'])).toBeNull()
          }
          expect(JSON.stringify(rows)).not.toContain('Lena Brandt')
          expect(JSON.stringify(rows)).not.toContain('+49 40')
        } finally {
          await holder.query('SELECT pg_advisory_unlock_all()')
          await holder.end()
        }
      })

      await test.step('APP-AI-MCP-AUDIT-023: a cascade clears the calls about the records it takes, even with no activity entries', async () => {
        await expectCascadeClearsTheTrail({
          startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
          mcpClient,
          createAuthenticatedAdmin,
          createApiKey,
          executeQuery,
          request,
        })
      })

      await test.step('APP-AI-MCP-AUDIT-024: a call whose answer showed a linked record is cleared when that record is deleted for good', async () => {
        await expectLinkedRecordClearsTheTrail({
          startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
          mcpClient,
          createAuthenticatedAdmin,
          createApiKey,
          executeQuery,
          request,
        })
      })

      await test.step('APP-AI-MCP-AUDIT-025: a call is answered within three seconds while a delete for good of its record runs, and keeps no value of it', async () => {
        await expectTrailNeverHoldsTheAnswer({
          startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
          mcpClient,
          createAuthenticatedAdmin,
          createApiKey,
          executeQuery,
          request,
        })
      })

      await test.step('APP-AI-MCP-AUDIT-026: the ledger keeps no password of an account a call opened', async () => {
        await expectNoPasswordInTheLedger({
          startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
          mcpClient,
          createAuthenticatedAdmin,
          createApiKey,
          executeQuery,
          request,
          playwright,
        })
      })

      await test.step('APP-AI-MCP-AUDIT-027: a logged call shows no password, and no filter on its error confirms one', async () => {
        await expectPastCallsShowNoPassword({
          startServerWithSchema,
          mcpClient,
          createAuthenticatedAdmin,
          createApiKey,
          executeQuery,
        })
      })

      await test.step('APP-AI-MCP-AUDIT-028: a logged call to a tool the app does not have shows the names of its arguments and none of their values', async () => {
        await expectPastCallsToNoToolShowNoValue({
          startServerWithSchema,
          mcpClient,
          createAuthenticatedAdmin,
          createApiKey,
          executeQuery,
          request,
        })
      })

      // LAST of all: it breaks the ledger table on purpose.
      await test.step('APP-AI-MCP-AUDIT-012: a ledger store failure answers one fixed message, never the database text', async () => {
        // Re-boot on a fresh database: the shared one carries another contacts shape.
        await connectLedgerAdmin({
          startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
          mcpClient,
          createAuthenticatedAdmin,
          createApiKey,
        })
        await expectLedgerStoreFailureRedacted({ mcpClient, executeQuery })
      })
    }
  )
})

// ============================================================================
// Cross-dialect audit guards (APP-AI-MCP-AUDIT-009 / -010)
//
// The audit INSERT and the audit-list SELECT both run through `executeRaw(db, …)`
// (`sql/dialect-execute.ts`) and name their table with `systemTableRef('ai_tool_calls')`
// (`sql/dialect-sql.ts`), so they work on each engine.
//
// A failed audit write never fails the tool call, so these tests assert on the PERSISTED ROW and
// never on the tool-call response: a 200 says nothing about the trail.
//
// They are wrapped at `@spec` level rather than `@regression` because the subject IS the dialect:
// a Postgres-only test cannot observe it
// (`docs/architecture/testing-strategy/sqlite-parameterization-coverage.md`).
// ============================================================================

eachDialect('US-AI-MCP-SERVER-AUDIT: audit trail persists on both dialects', (dialect) => {
  test(
    'APP-AI-MCP-AUDIT-009: a successful tools/call persists an audit row on both dialects',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: MCP enabled with default audit, booted on the dialect under test
      await startServerWithSchema(
        {
          name: 'crm',
          auth: MCP_AUTH,
          tables: [
            {
              name: 'contacts',
              fields: [{ name: 'email', type: 'email' }],
            },
          ],
        },
        { databaseEngine: dialect, env: { MCP_ENABLED: 'true' } }
      )
      await createAuthenticatedAdmin()
      const key = await createApiKey({ name: 'mcp-admin' })
      await mcpClient.connect('http', asApiKey(key.key))

      // WHEN: an admin invokes a user-defined tool
      await mcpClient.callTool('crm_contacts_list', { limit: 5 })

      // THEN: the row is PERSISTED, not merely the call above answered 200.
      const counted = (await executeQuery(
        `SELECT count(*) AS n FROM ${auditTable(dialect)} WHERE tool_name = 'crm_contacts_list'`
      )) as unknown as { n: number | string }
      expect(Number(counted.n)).toBeGreaterThanOrEqual(1)

      // AND: its columns carry the attribution the trail exists to provide. Deliberately limited
      // to text/integer columns, which round-trip identically on both engines — `input`/`output`
      // are `jsonb` on Postgres but TEXT-mode JSON on SQLite, so asserting on them here would
      // fail for a SERIALIZATION reason rather than for the write under test.
      const row = (await executeQuery(
        `SELECT tool_name, caller_role, latency_ms, error_message AS error FROM ${auditTable(dialect)} WHERE tool_name = 'crm_contacts_list' ORDER BY created_at DESC LIMIT 1`
      )) as unknown as {
        tool_name: string
        caller_role: string
        latency_ms: number | string
        error: string | null
      }
      expect(row.tool_name).toBe('crm_contacts_list')
      expect(row.caller_role).toBe('admin')
      expect(Number(row.latency_ms)).toBeGreaterThan(0)
      expect(row.error).toBeNull()
    }
  )

  test(
    'APP-AI-MCP-AUDIT-010: the admin audit-list tool reads the trail back on both dialects',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: MCP enabled with internals exposed (default), on the dialect
      // under test
      await startServerWithSchema(
        {
          name: 'crm',
          auth: MCP_AUTH,
          tables: [
            {
              name: 'contacts',
              fields: [{ name: 'email', type: 'email' }],
            },
          ],
        },
        { databaseEngine: dialect, env: { MCP_ENABLED: 'true' } }
      )
      await createAuthenticatedAdmin()
      const adminKey = await createApiKey({ name: 'mcp-admin' })
      await mcpClient.connect('http', asApiKey(adminKey.key))

      // WHEN: one auditable call is seeded, then the audit-list tool is read
      await mcpClient.callTool('crm_contacts_list', { limit: 2 })
      const result = await mcpClient.callTool('crm_system_ai_tool_calls_list', { limit: 10 })

      // THEN: the seeded call is observable through the tool.
      const text = result.content
        .filter((c) => c.type === 'text')
        .map((c) => c.text)
        .join('')
      expect(text).toContain('crm_contacts_list')
    }
  )
})

// ============================================================================
// Tier-1 resolver guard (APP-AI-MCP-AUDIT-011) — Postgres only
//
// The generic internals dispatcher claims the very same tool name as the audit-list handler, so
// the order in which the two are tried matters (ADR-029). This test pins that the audit-list
// handler comes first.
//
// The distinguisher is the COLUMN PROJECTION, not the absence of a ledger row: neither handler
// writes a row for an audit-list call, so asserting that would be vacuous.
//
// What does distinguish: `handleAuditListCall` selects 12 named columns and omits `session_id` /
// `request_id`; `executeInternalList` issues `SELECT *` and `ai_tool_calls` carries
// `denylistFields: []`, so those two columns would reach the wire if the generic dispatcher
// answered.
// ============================================================================

test.describe('US-AI-MCP-SERVER-AUDIT: audit-list resolver ordering', () => {
  test(
    'APP-AI-MCP-AUDIT-011: the audit-list tool is served by the audit-list handler, not the generic internals dispatcher',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: MCP enabled with internals exposed (default)
      await startServerWithSchema(
        {
          name: 'crm',
          auth: MCP_AUTH,
          tables: [
            {
              name: 'contacts',
              fields: [{ name: 'email', type: 'email' }],
            },
          ],
        },
        { env: { MCP_ENABLED: 'true' } }
      )
      await createAuthenticatedAdmin()
      const adminKey = await createApiKey({ name: 'mcp-admin' })
      await mcpClient.connect('http', asApiKey(adminKey.key))

      // WHEN: a row is seeded and read back through the audit-list tool
      await mcpClient.callTool('crm_contacts_list', { limit: 2 })
      const result = await mcpClient.callTool('crm_system_ai_tool_calls_list', { limit: 10 })
      const text = result.content
        .filter((c) => c.type === 'text')
        .map((c) => c.text)
        .join('')

      // THEN (positive control): a row really came back through this tool, and
      // it carries the tier-1 projection. Without these two the absence
      // assertion below would also hold for an empty array or an error body —
      // it would be unfailable, which is what `sovrium/no-vacuous-assertion`
      // exists to reject.
      expect(text).toContain('crm_contacts_list')
      expect(text).toContain('caller_role')

      // AND (the distinguisher): tier 1's explicit 12-column projection omits
      // `session_id` and `request_id`. Tier 2 would have answered with
      // `SELECT *` and — `ai_tool_calls` declaring `denylistFields: []` — put
      // both on the wire. Their absence is what proves tier 1 claimed the name.
      expect(text).not.toContain('session_id')
      expect(text).not.toContain('request_id')
    }
  )
})

// ============================================================================
// The ledger list tool (APP-AI-MCP-AUDIT-012..015)
//
// -012 is a guard: the tool's refusal names no cause. The cause of a failed query goes to the
// server log, never to the caller. -013..-015 pin the raw-list arguments the ledger list takes
// like every other raw list.
// ============================================================================

test.describe('US-AI-MCP-SERVER-AUDIT: the ledger list tool', () => {
  test(
    'APP-AI-MCP-AUDIT-012: a ledger store failure answers one fixed message, never the database text',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
      executeQuery,
    }) => {
      // GIVEN: an admin connected, and one recorded call
      await connectLedgerAdmin({
        startServerWithSchema,
        mcpClient,
        createAuthenticatedAdmin,
        createApiKey,
      })

      // WHEN: a column the ledger list reads is dropped, then the table is renamed away
      // THEN: both failures answer the same message, naming nothing of the database
      await expectLedgerStoreFailureRedacted({ mcpClient, executeQuery })
    }
  )

  test(
    'APP-AI-MCP-AUDIT-013: the ledger list advertises since, where and after, and filters by tool and by time',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
      executeQuery,
    }) => {
      // GIVEN: an admin connected; two contact lists and one order list recorded, the first three hours back
      await connectLedgerAdmin({
        startServerWithSchema,
        mcpClient,
        createAuthenticatedAdmin,
        createApiKey,
      })

      // WHEN: the admin reads the tool list, then the contact lists, then those of the last hour
      // THEN: four arguments advertised; both contact lists newest first; only the recent one within the hour
      await expectLedgerSinceAndWhere({ mcpClient, executeQuery })
    }
  )

  test(
    'APP-AI-MCP-AUDIT-014: where on session_id or request_id is refused exactly like an unknown column, whatever the value',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
      executeQuery,
    }) => {
      // GIVEN: an admin connected, and a recorded call carrying a session and a request id
      await connectLedgerAdmin({
        startServerWithSchema,
        mcpClient,
        createAuthenticatedAdmin,
        createApiKey,
      })

      // WHEN: the admin filters on those ids, right and wrong, and on an unknown column
      // THEN: all four are refused as invalid params with one message that repeats no value
      await expectLedgerWhereRefusesWithheldColumns({ mcpClient, executeQuery })
    }
  )

  test(
    'APP-AI-MCP-AUDIT-015: after pages the ledger newest first without overlap or gap',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
      executeQuery,
    }) => {
      // GIVEN: an admin connected, and three recorded calls
      await connectLedgerAdmin({
        startServerWithSchema,
        mcpClient,
        createAuthenticatedAdmin,
        createApiKey,
      })

      // WHEN: the admin pages the ledger two rows at a time
      // THEN: two rows, then the last, then none
      await expectLedgerAfterPaging({ mcpClient, executeQuery })
    }
  )
})

// ============================================================================
// What the ledger keeps of an admin or internal read (APP-AI-MCP-AUDIT-016..018)
//
// Admin reads and internal reads are audited (DEC-291). For those two families a row records the
// call, not its answer (DEC-312): `output` is `{ withheld: true, bytes }` and `input` keeps
// argument names with only number and boolean values. -018 also pins erasure: an erased person's
// own calls go with her.
// ============================================================================

/** The token the internal scheduler presents to trigger the erasure sweep. */
const PURGE_TRIGGER_HEADERS = { 'X-Internal-Scheduler-Token': TEST_INTERNAL_SCHEDULER_TOKEN }

/** The text a tool answered, its parts joined. */
const answerTextOf = (result: {
  readonly content: ReadonlyArray<{ readonly type: string; readonly text?: string }>
}): string =>
  result.content
    .filter((part) => part.type === 'text')
    .map((part) => part.text ?? '')
    .join('')

/** What a withheld answer leaves in the ledger: its size in UTF-8 bytes, nothing else. */
const withheldOutputOf = (answerText: string) => ({
  withheld: true,
  bytes: Buffer.byteLength(answerText, 'utf8'),
})

/** The ledger rows for `toolName`, oldest first, read straight from the database. */
const storedLedgerRowsFor = async (
  executeQuery: AuditFixtures['executeQuery'],
  toolName: string
): Promise<ReadonlyArray<Record<string, unknown>>> => {
  const { rows } = await executeQuery(
    'SELECT tool_name, caller_id, input, output FROM system.ai_tool_calls WHERE tool_name = $1 ORDER BY created_at',
    [toolName]
  )
  return rows
}

/** The ledger rows for `toolName`, as the admin's ledger list tool answers them. */
const listedLedgerRowsFor = async (
  mcpClient: AuditFixtures['mcpClient'],
  toolName: string
): Promise<ReadonlyArray<Record<string, unknown>>> =>
  ledgerRowsOf(
    await mcpClient.callTool('crm_system_ai_tool_calls_list', { where: { tool_name: toolName } })
  )

/** A contact form whose submissions land in `leads`, beside the ledger CRM's tables. */
const FORMS_LEDGER_APP = {
  name: 'crm',
  auth: MCP_AUTH,
  tables: [
    ...LEDGER_APP.tables,
    {
      name: 'leads',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text', required: true },
        { id: 2, name: 'email', type: 'email', required: true },
        { id: 3, name: 'message', type: 'long-text' },
      ],
    },
  ],
  forms: [
    {
      id: 1,
      name: 'contact-us',
      title: 'Contact Us',
      path: '/contact',
      submitTo: { table: 'leads' },
      fields: [
        { kind: 'table-field', column: 'name', label: 'Your name' },
        { kind: 'table-field', column: 'email', label: 'Work email' },
        { kind: 'table-field', column: 'message', label: 'Message' },
      ],
    },
  ],
} as const

/**
 * APP-AI-MCP-AUDIT-016: an admin reveals a submission body and exports the
 * form; both answers carry personal data (the positive control), and neither
 * ledger row does — in the database or through the ledger list tool. The size
 * of each answer is kept, and `reveal: true` survives, so the trail still says
 * a body was revealed.
 *
 * Named `expect*` deliberately: shared by the `@spec` test and its regression step.
 */
const expectRevealAndExportLeaveNoBodyInLedger = async ({
  startServerWithSchema,
  mcpClient,
  createAuthenticatedAdmin,
  createApiKey,
  executeQuery,
  request,
}: Pick<
  AuditFixtures,
  | 'startServerWithSchema'
  | 'mcpClient'
  | 'createAuthenticatedAdmin'
  | 'createApiKey'
  | 'executeQuery'
  | 'request'
>): Promise<void> => {
  // GIVEN: an instance allowing an admin to reveal submission bodies, and two contacts
  await startServerWithSchema(FORMS_LEDGER_APP, {
    env: { MCP_ENABLED: 'true', ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED: 'true' },
  })
  await createAuthenticatedAdmin({
    email: 'ines@crm.example',
    password: 'AdminPass123!',
    name: 'Ines Duval',
  })
  const adminKey = await createApiKey({ name: 'mcp-admin' })
  for (const contact of [
    {
      name: 'Hartley and Sons',
      email: 'accounts@hartley.example',
      message: 'We would like a quote for 40 seats.',
    },
    {
      name: 'Oakfield Dental',
      email: 'office@oakfield.example',
      message: 'Can you migrate our patient reminders?',
    },
  ]) {
    const response = await request.post('/api/forms/contact-us/submissions', { data: contact })
    expect(response.status()).toBe(201)
  }
  const { rows } = await executeQuery(
    "SELECT id FROM system.form_submissions WHERE data->>'email' = 'office@oakfield.example'"
  )
  const oakfieldId = String(rows[0]!.id)
  await mcpClient.connect('http', asApiKey(adminKey.key))

  // WHEN: the admin reveals Oakfield's body, then exports the contact form
  const revealText = answerTextOf(
    await mcpClient.callTool('crm_admin_form_submission_read', {
      formName: 'contact-us',
      submissionId: oakfieldId,
      reveal: true,
    })
  )
  const exportText = answerTextOf(
    await mcpClient.callTool('crm_admin_form_submissions_export', { formName: 'contact-us' })
  )

  // THEN: the answers did carry the body and the addresses (the positive control)
  expect(revealText).toContain('patient reminders')
  expect(exportText).toContain('accounts@hartley.example')
  expect(exportText).toContain('office@oakfield.example')

  // AND: each call has one ledger row, which keeps the answer's size and nothing of it
  const personal = [
    'patient reminders',
    'Oakfield Dental',
    'office@oakfield.example',
    'accounts@hartley.example',
    'quote for 40 seats',
    'contact-us',
    oakfieldId,
  ]
  const expected = [
    {
      tool: 'crm_admin_form_submission_read',
      output: withheldOutputOf(revealText),
      input: { formName: '[withheld]', submissionId: '[withheld]', reveal: true },
    },
    {
      tool: 'crm_admin_form_submissions_export',
      output: withheldOutputOf(exportText),
      input: { formName: '[withheld]' },
    },
  ] as const
  for (const { tool, output, input } of expected) {
    const stored = await storedLedgerRowsFor(executeQuery, tool)
    const listed = await listedLedgerRowsFor(mcpClient, tool)
    for (const [where, ledgerRows] of [
      ['database', stored],
      ['ledger tool', listed],
    ] as const) {
      expect(ledgerRows, `${tool} via ${where}`).toHaveLength(1)
      expect(ledgerRows[0]?.['output'], `${tool} output via ${where}`).toEqual(output)
      expect(ledgerRows[0]?.['input'], `${tool} input via ${where}`).toEqual(input)
      const text = JSON.stringify(ledgerRows)
      for (const value of personal) {
        expect(text, `${tool} via ${where}`).not.toContain(value)
      }
    }
  }
}

/**
 * APP-AI-MCP-AUDIT-017: an admin looks a person up through the raw internal
 * user tools, filtering on her email address. The answers name her (the
 * positive control); the ledger rows keep `limit` and the filter's name, and
 * nothing that identifies her — no address, no name, no id, no answered row.
 *
 * Named `expect*` deliberately: shared by the `@spec` test and its regression step.
 */
const expectInternalLookupLeavesNoPersonInLedger = async ({
  startServerWithSchema,
  mcpClient,
  createAuthenticatedAdmin,
  createAuthenticatedMember,
  createApiKey,
  executeQuery,
}: Pick<
  AuditFixtures,
  | 'startServerWithSchema'
  | 'mcpClient'
  | 'createAuthenticatedAdmin'
  | 'createAuthenticatedMember'
  | 'createApiKey'
  | 'executeQuery'
>): Promise<void> => {
  // GIVEN: an admin key, and a member named Mia Keller
  await startServerWithSchema(LEDGER_APP, { env: { MCP_ENABLED: 'true' } })
  await createAuthenticatedAdmin({
    email: 'ines@crm.example',
    password: 'AdminPass123!',
    name: 'Ines Duval',
  })
  const adminKey = await createApiKey({ name: 'mcp-admin' })
  const mia = await createAuthenticatedMember({
    email: 'mia@crm.example',
    password: 'MemberPass123!',
    name: 'Mia Keller',
  })
  await mcpClient.connect('http', asApiKey(adminKey.key))

  // WHEN: the admin lists users filtered on Mia's address, then reads her row
  const listText = answerTextOf(
    await mcpClient.callTool('crm_auth_user_list', {
      limit: 5,
      where: { email: 'mia@crm.example' },
    })
  )
  const readText = answerTextOf(await mcpClient.callTool('crm_auth_user_read', { id: mia.user.id }))

  // THEN: both answers name her (the positive control)
  expect(listText).toContain('Mia Keller')
  expect(readText).toContain('mia@crm.example')

  // AND: the ledger keeps the shape of each call and its size, never her
  const expected = [
    {
      tool: 'crm_auth_user_list',
      output: withheldOutputOf(listText),
      input: { limit: 5, where: '[withheld]' },
    },
    {
      tool: 'crm_auth_user_read',
      output: withheldOutputOf(readText),
      input: { id: '[withheld]' },
    },
  ] as const
  for (const { tool, output, input } of expected) {
    const stored = await storedLedgerRowsFor(executeQuery, tool)
    expect(stored, tool).toHaveLength(1)
    expect(stored[0]?.['output'], tool).toEqual(output)
    expect(stored[0]?.['input'], tool).toEqual(input)
    const text = JSON.stringify(stored)
    for (const value of ['mia@crm.example', 'Mia Keller', mia.user.id]) {
      expect(text, tool).not.toContain(value)
    }
  }
}

/**
 * APP-AI-MCP-AUDIT-018: a member who called MCP tools is erased. Every ledger row of her calls
 * goes — the rows real calls wrote, not hand-seeded ones. The admin's look-ups about her stay,
 * and name her nowhere.
 *
 * Named `expect*` deliberately: shared by the `@spec` test and its regression step.
 */
const expectErasureForgetsTheCallerInLedger = async ({
  startServerWithSchema,
  mcpClient,
  createAuthenticatedAdmin,
  createAuthenticatedMember,
  createApiKey,
  executeQuery,
  request,
}: Pick<
  AuditFixtures,
  | 'startServerWithSchema'
  | 'mcpClient'
  | 'createAuthenticatedAdmin'
  | 'createAuthenticatedMember'
  | 'createApiKey'
  | 'executeQuery'
  | 'request'
>): Promise<void> => {
  // GIVEN: an admin and a member, each with an MCP key
  await startServerWithSchema(LEDGER_APP, { env: { MCP_ENABLED: 'true' } })
  const ines = await createAuthenticatedAdmin({
    email: 'ines@crm.example',
    password: 'AdminPass123!',
    name: 'Ines Duval',
  })
  const adminKey = await createApiKey({ name: 'mcp-admin' })
  const mia = await createAuthenticatedMember({
    email: 'mia@crm.example',
    password: 'MemberPass123!',
    name: 'Mia Keller',
  })
  const memberKey = await createApiKey({ name: 'mcp-member' })

  // AND: Mia lists contacts and orders over MCP; the admin then looks her up
  await mcpClient.connect('http', asApiKey(memberKey.key))
  await mcpClient.callTool('crm_contacts_list', { limit: 3 })
  await mcpClient.callTool('crm_orders_list', { limit: 2 })
  await mcpClient.connect('http', asApiKey(adminKey.key))
  await mcpClient.callTool('crm_auth_user_read', { id: mia.user.id })
  await mcpClient.callTool('crm_auth_user_list', { where: { email: 'mia@crm.example' } })

  // AND: the ledger holds her two calls (the control: the writer's own rows)
  const callsBy = async (callerId: string): Promise<number> => {
    const { rows } = await executeQuery(
      'SELECT count(*)::int AS n FROM system.ai_tool_calls WHERE caller_id = $1',
      [callerId]
    )
    return Number(rows[0]!.n)
  }
  expect(await callsBy(mia.user.id)).toBe(2)

  // WHEN: Mia's erasure is scheduled, its grace window collapsed, and the sweep run
  const scheduled = await request.post('/api/account/delete', {
    headers: { 'Content-Type': 'application/json' },
    data: { confirm: true },
  })
  expect(scheduled.status()).toBe(202)
  await executeQuery(
    `UPDATE auth.user SET "scheduledErasureAt" = now() - INTERVAL '1 day' WHERE id = $1`,
    [mia.user.id]
  )
  const purged = await request.post('/api/account/purge-due', { headers: PURGE_TRIGGER_HEADERS })
  expect(purged.status()).toBe(200)
  const { rows: survivors } = await executeQuery('SELECT id FROM auth.user WHERE id = $1', [
    mia.user.id,
  ])
  expect(survivors).toHaveLength(0)

  // THEN: none of her calls remain in the ledger
  expect(await callsBy(mia.user.id)).toBe(0)

  // AND: the admin's two look-ups remain, and name her nowhere
  const { rows: remaining } = await executeQuery(
    'SELECT tool_name, caller_id, input, output FROM system.ai_tool_calls WHERE caller_id = $1',
    [ines.user.id]
  )
  expect(remaining.map((row) => row['tool_name']).toSorted()).toEqual([
    'crm_auth_user_list',
    'crm_auth_user_read',
  ])
  const text = JSON.stringify(remaining)
  for (const value of ['mia@crm.example', 'Mia Keller', mia.user.id]) {
    expect(text).not.toContain(value)
  }
}

test.describe('US-AI-MCP-SERVER-AUDIT: what the ledger keeps of an admin or internal read', () => {
  test(
    'APP-AI-MCP-AUDIT-016: after an admin reveals a submission body and exports the form, each ledger row keeps the answer size but no body, CSV or named form and submission',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
      executeQuery,
      request,
    }) => {
      // GIVEN: body capture allowed, two contact submissions, an admin connected
      // WHEN: the admin reveals one body and exports the form over MCP
      // THEN: the answers carry the personal data; the two ledger rows keep their size, reveal: true, and none of it
      await expectRevealAndExportLeaveNoBodyInLedger({
        startServerWithSchema,
        mcpClient,
        createAuthenticatedAdmin,
        createApiKey,
        executeQuery,
        request,
      })
    }
  )

  test(
    'APP-AI-MCP-AUDIT-017: after an admin looks a person up through the raw user tools with an email filter, the ledger rows keep limit and the filter name but no address, name, id or answered row',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      mcpClient,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createApiKey,
      executeQuery,
    }) => {
      // GIVEN: an admin connected, and a member named Mia Keller
      // WHEN: the admin lists users filtered on Mia's email address, then reads her row
      // THEN: both answers name her; the ledger rows keep limit, the where name and the size, never her
      await expectInternalLookupLeavesNoPersonInLedger({
        startServerWithSchema,
        mcpClient,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createApiKey,
        executeQuery,
      })
    }
  )

  test(
    'APP-AI-MCP-AUDIT-018: when a member who called MCP tools is erased, every ledger row of her calls is gone and the admin reads about her name her nowhere',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      mcpClient,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createApiKey,
      executeQuery,
      request,
    }) => {
      // GIVEN: a member who listed contacts and orders over MCP, and an admin who looked her up
      // WHEN: her account is erased and the sweep runs
      // THEN: her ledger rows are gone; the admin's rows remain without her address, name or id
      await expectErasureForgetsTheCallerInLedger({
        startServerWithSchema,
        mcpClient,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createApiKey,
        executeQuery,
        request,
      })
    }
  )
})

/** An app registry whose client secrets people write and nobody reads back. */
const VAULT_APP = {
  name: 'vault',
  auth: MCP_AUTH,
  tables: [
    {
      name: 'apps',
      fields: [
        { name: 'name', type: 'single-line-text' as const },
        { name: 'client_secret', type: 'single-line-text' as const, writeOnly: true },
      ],
    },
  ],
}

const FIRST_SECRET = 'cs-live-Hq7Wn3Zt8Rk2Lp5'
const ROTATED_SECRET = 'cs-live-Bv4Mx9Ty1Qe6Nd3'

test.describe('US-AI-MCP-SERVER-AUDIT: the ledger keeps no write-only value', () => {
  // The records API never hands a write-only value back to anyone, the admin included, and the
  // record history keeps it as "***". The ledger, which any admin reads through the ledger list
  // tool, keeps "***" too.
  test(
    'APP-AI-MCP-AUDIT-019: a create or update tool that sets a write-only field leaves its value in the ledger as "***", the field still named, and the admin reading the ledger never sees the value',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
      executeQuery,
    }) => {
      // GIVEN: the app registry, and an admin connected with her own key
      await startServerWithSchema(VAULT_APP, { env: { MCP_ENABLED: 'true' } })
      await createAuthenticatedAdmin({ email: 'ines@vault.example' })
      const adminKey = await createApiKey({ name: 'mcp-admin' })
      await mcpClient.connect('http', asApiKey(adminKey.key))

      // WHEN: she registers an app with its client secret, then rotates the
      // secret (once with `data`, once with the fields at the top level)
      const created = await mcpClient.callTool('vault_apps_create', {
        data: { name: 'Billing portal', client_secret: FIRST_SECRET },
      })
      expect(created.isError).not.toBe(true)
      const appId = (JSON.parse(created.content[0]?.text ?? '{}') as { id?: unknown }).id
      const rotated = await mcpClient.callTool('vault_apps_update', {
        id: appId,
        client_secret: ROTATED_SECRET,
      })
      expect(rotated.isError).not.toBe(true)

      // THEN: the secret is stored (control: the write went through)
      const stored = await executeQuery('SELECT client_secret FROM apps WHERE id = $1', [appId])
      expect(stored.rows[0]?.client_secret).toBe(ROTATED_SECRET)

      // AND: each ledger row names the field and keeps "***" in its place,
      // while the app's name is kept as sent (control: arguments are kept)
      const { rows } = await executeQuery(
        `SELECT tool_name, input, output, error_message FROM system.ai_tool_calls
         WHERE tool_name IN ('vault_apps_create', 'vault_apps_update') ORDER BY created_at`
      )
      expect(rows.map((row) => row['tool_name'])).toEqual([
        'vault_apps_create',
        'vault_apps_update',
      ])
      expect(rows[0]?.['input']).toEqual({
        data: { name: 'Billing portal', client_secret: '***' },
      })
      expect(rows[1]?.['input']).toEqual({ id: appId, client_secret: '***' })
      const storedText = JSON.stringify(rows)
      expect(storedText).not.toContain(FIRST_SECRET)
      expect(storedText).not.toContain(ROTATED_SECRET)

      // AND: the admin reading the ledger back through MCP never sees either value
      const ledger = await mcpClient.callTool('vault_system_ai_tool_calls_list', { limit: 50 })
      const ledgerText = JSON.stringify(ledgerRowsOf(ledger))
      expect(ledgerText).toContain('vault_apps_update')
      expect(ledgerText).not.toContain(FIRST_SECRET)
      expect(ledgerText).not.toContain(ROTATED_SECRET)

      // AND (control): the activity log keeps neither value either
      const logged = await executeQuery(
        `SELECT changes::text AS changes FROM system.activity_logs WHERE table_name = 'apps'`
      )
      expect(logged.rows.length).toBeGreaterThan(0)
      expect(JSON.stringify(logged.rows)).not.toContain(FIRST_SECRET)
      expect(JSON.stringify(logged.rows)).not.toContain(ROTATED_SECRET)
    }
  )
})

/** A reception whose AI client opens the account of each newcomer through an automation. */
const RECEPTION_LEDGER_APP = {
  name: 'reception',
  auth: MCP_AUTH,
  automations: [
    {
      name: 'open-account',
      trigger: { type: 'manual' as const },
      actions: [
        {
          name: 'open',
          type: 'auth' as const,
          operator: 'createUser' as const,
          props: {
            email: '{{trigger.data.email}}',
            name: 'Newcomer',
            password: '{{trigger.data.password}}',
          },
        },
        {
          name: 'tell',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: {
            inputData: { p: '{{trigger.data.password}}' },
            code: "async function execute(context: CodeContext) { return { told: 'Sign in with ' + context.inputData['p'] } }",
          },
        },
      ],
    },
  ],
}

/** The stored error of a badge that failed, a password quoted in it. */
const badgeErrorQuoting = (password: string): string =>
  `The badge of ${password} could not be printed`

/** The same reception, whose automation is handed the password under a name of its own. */
const RENAMING_LEDGER_APP = {
  name: 'reception',
  auth: MCP_AUTH,
  automations: [
    {
      name: 'open-account',
      trigger: { type: 'manual' as const },
      actions: [
        {
          name: 'tidy',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: {
            inputData: { p: '{{trigger.data.first_secret}}' },
            code: "async function execute(context: CodeContext) { return { pw: String(context.inputData['p']).trim() } }",
          },
        },
        {
          name: 'open',
          type: 'auth' as const,
          operator: 'createUser' as const,
          props: {
            email: '{{trigger.data.email}}',
            name: 'Newcomer',
            password: '{{steps.tidy.pw}}',
          },
        },
      ],
    },
  ],
}

/** A ledger row stored with its values whole is read, and filtered on, without its password. */
const expectPastCallsShowNoPassword = async ({
  startServerWithSchema,
  mcpClient,
  createAuthenticatedAdmin,
  createApiKey,
  executeQuery,
}: Pick<
  AuditFixtures,
  | 'startServerWithSchema'
  | 'mcpClient'
  | 'createAuthenticatedAdmin'
  | 'createApiKey'
  | 'executeQuery'
>): Promise<void> => {
  for (const dialect of ['postgres', 'sqlite'] as const) {
    // GIVEN: a reception whose tool takes the password as `first_secret` and a step renames
    // it, and Ines, an administrator, whose AI client opened an account with it
    await startServerWithSchema(RENAMING_LEDGER_APP, {
      databaseEngine: dialect,
      env: { MCP_ENABLED: 'true' },
      freshDatabase: true,
    })
    await createAuthenticatedAdmin({ email: 'ines@reception.example' })
    const adminKey = await createApiKey({ name: `mcp-admin-${dialect}` })
    await mcpClient.connect('http', asApiKey(adminKey.key))
    const secret = 'Genet-Marine-47!'
    const lea = { email: 'lea@reception.example', first_secret: secret }
    const opened = await mcpClient.callTool('reception_automation_open-account', lea)
    expect(opened.isError, dialect).not.toBe(true)

    // AND: the call is stored with its values whole, the password in its arguments and error
    const ledger = dialect === 'sqlite' ? 'system_ai_tool_calls' : 'system.ai_tool_calls'
    const [first, second] = dialect === 'sqlite' ? ['?', '?'] : ['$1', '$2']
    await executeQuery(
      `UPDATE ${ledger} SET input = ${first}, error_message = ${second} WHERE tool_name = 'reception_automation_open-account'`,
      [JSON.stringify(lea), badgeErrorQuoting(secret)]
    )

    // WHEN: her AI client reads the ledger, then asks for the calls whose error it guessed
    const rowsWhere = async (where: Record<string, unknown>) => {
      const answer = await mcpClient.callTool('reception_system_ai_tool_calls_list', {
        limit: 50,
        where,
      })
      const text = answer.content.map((part) => part.text ?? '').join('')
      return JSON.parse(text) as ReadonlyArray<Record<string, unknown>>
    }
    const read = await rowsWhere({ tool_name: 'reception_automation_open-account' })
    const right = await rowsWhere({ error_message: badgeErrorQuoting(secret) })
    const wrong = await rowsWhere({ error_message: badgeErrorQuoting('Genet-Marine-48!') })

    // THEN: the row names each argument, keeps the address and shows no password, and
    // neither guess is confirmed
    expect(read, dialect).toHaveLength(1)
    const shown = JSON.stringify(read)
    expect(
      {
        address: shown.includes(lea.email),
        argument: shown.includes('first_secret'),
        password: shown.includes(secret),
        error: read[0]?.['error_message'],
        right: right.length,
        wrong: wrong.length,
      },
      dialect
    ).toEqual({
      address: true,
      argument: true,
      password: false,
      error: badgeErrorQuoting('***'),
      right: 0,
      wrong: 0,
    })
  }
}

/** The reception that opens accounts, with the visits it keeps in a table of its own. */
const VISITS_LEDGER_APP = {
  ...RECEPTION_LEDGER_APP,
  tables: [{ name: 'visits', fields: [{ name: 'host', type: 'single-line-text' }] }],
} as const

/** What Lea's client sent to each name it took for the tool that opens an account. */
const SENT_TO_NO_TOOL = {
  email: 'lea@reception.example',
  password: 'Genet-Marine-47!',
  floor: 3,
  badge: { label: 'Visitor 12' },
}

/** The same arguments as anybody reads them: their names, and nothing of what was sent. */
const READ_OF_NO_TOOL = { email: '***', password: '***', floor: '***', badge: '***' }

/** The arguments of a stored row: SQLite keeps JSON as text. */
const asArguments = (input: unknown): unknown =>
  typeof input === 'string' ? JSON.parse(input) : input

/** The text a tool answered, its parts joined. */
const textOf = (result: { readonly content: ReadonlyArray<{ readonly text?: string }> }): string =>
  result.content.map((part) => part.text ?? '').join('')

/** A stored call to a tool the app does not have is read by its arguments' names alone. */
const expectPastCallsToNoToolShowNoValue = async ({
  startServerWithSchema,
  mcpClient,
  createAuthenticatedAdmin,
  createApiKey,
  executeQuery,
  request,
}: Pick<
  AuditFixtures,
  | 'startServerWithSchema'
  | 'mcpClient'
  | 'createAuthenticatedAdmin'
  | 'createApiKey'
  | 'executeQuery'
  | 'request'
>): Promise<void> => {
  // One entry per engine, compared at the end, so a failure shows what each of them reads
  const seen: Record<string, unknown> = {}
  const expected: Record<string, unknown> = {}

  for (const dialect of ['postgres', 'sqlite'] as const) {
    // GIVEN: a reception with a table of visits, and Ines, an administrator, whose AI client
    // called two names the app has no tool for, then listed the visits three times
    await startServerWithSchema(VISITS_LEDGER_APP, {
      databaseEngine: dialect,
      env: { MCP_ENABLED: 'true' },
      freshDatabase: true,
    })
    await createAuthenticatedAdmin({ email: 'ines@reception.example' })
    const adminKey = await createApiKey({ name: `mcp-admin-${dialect}` })
    await mcpClient.connect('http', asApiKey(adminKey.key))
    for (const name of ['reception_automation_open-acount', 'reception_open_account']) {
      const refused = await mcpClient.callToolRaw(name, SENT_TO_NO_TOOL)
      expect('error' in refused ? refused.error.code : undefined, dialect).toBe(-32_601)
    }
    for (const limit of [11, 12, 13]) {
      const listed = await mcpClient.callTool('reception_visits_list', { limit })
      expect(listed.isError, dialect).not.toBe(true)
    }

    // AND: the calls are a month old and stored with their values whole: the two refused ones
    // with their arguments as sent; one list by a colleague without the right to it; and one of a
    // table the app had then and has no more
    const ledger = auditTable(dialect)
    const sent = lit(JSON.stringify(SENT_TO_NO_TOOL))
    const monthAgo =
      dialect === 'sqlite' ? String(Date.now() - 30 * 86_400_000) : "now() - interval '30 days'"
    const limitIs = (limit: number) =>
      `CAST(input AS TEXT) LIKE '%${String(limit)}%' AND tool_name = 'reception_visits_list'`
    await executeQuery([
      `UPDATE ${ledger} SET input = ${sent} WHERE error_code = -32601`,
      `UPDATE ${ledger} SET output = NULL, error_code = -32601, error_message = 'Tool not found: reception_visits_list' WHERE ${limitIs(12)}`,
      `UPDATE ${ledger} SET tool_name = 'reception_parcels_list' WHERE ${limitIs(13)}`,
      `UPDATE ${ledger} SET created_at = ${monthAgo}`,
    ])

    // WHEN: her AI client lists the calls, and reads each of the two refused ones by its id
    const listed = JSON.parse(
      textOf(await mcpClient.callTool('reception_system_ai_tool_calls_list', { limit: 50 }))
    ) as ReadonlyArray<Record<string, unknown>>
    const inputsOf = (rows: ReadonlyArray<Record<string, unknown>>) =>
      rows
        .map((row) => ({
          tool: row['tool_name'],
          code: row['error_code'],
          input: asArguments(row['input']),
        }))
        .toSorted((left, right) =>
          JSON.stringify([left.tool, left.input]).localeCompare(
            JSON.stringify([right.tool, right.input])
          )
        )
    const refusedIds = listed
      .filter((row) => /open/.test(String(row['tool_name'])))
      .map((row) => String(row['id']))
    const read: Record<string, unknown>[] = []
    for (const id of refusedIds) {
      const one = await mcpClient.callTool('reception_system_ai_tool_calls_read', { id })
      read.push(JSON.parse(textOf(one)) as Record<string, unknown>)
    }

    // AND: she asks for the calls that were sent exactly this, then for a password one letter off
    const answerTo = async (input: string) => {
      const answer = await mcpClient.callToolRaw('reception_system_ai_tool_calls_list', {
        where: { input },
      })
      return 'error' in answer ? answer.error.message : textOf(answer.result)
    }
    const right = await answerTo(JSON.stringify(SENT_TO_NO_TOOL))
    const wrong = await answerTo(
      JSON.stringify({ ...SENT_TO_NO_TOOL, password: 'Genet-Marine-48!' })
    )

    // AND: she opens the activity of the app
    const activity = await request.get('/api/activity')
    expect(activity.status(), dialect).toBe(200)

    // AND (control): the rows themselves still hold what was sent
    const { rows: stored } = await executeQuery(
      `SELECT input FROM ${ledger} WHERE tool_name IN ('reception_automation_open-acount', 'reception_open_account')`
    )
    expect(
      stored.map((row) => asArguments(row['input'])),
      dialect
    ).toEqual([SENT_TO_NO_TOOL, SENT_TO_NO_TOOL])

    const refusedAsRead = [
      { tool: 'reception_automation_open-acount', code: -32_601, input: READ_OF_NO_TOOL },
      { tool: 'reception_open_account', code: -32_601, input: READ_OF_NO_TOOL },
    ]
    seen[dialect] = {
      list: inputsOf(listed),
      read: inputsOf(read),
      guessConfirmed: right !== wrong,
      inActivity: (await activity.text()).includes(SENT_TO_NO_TOOL.password),
    }
    expected[dialect] = {
      list: [
        refusedAsRead[0],
        refusedAsRead[1],
        { tool: 'reception_parcels_list', code: null, input: { limit: 13 } },
        { tool: 'reception_visits_list', code: null, input: { limit: 11 } },
        { tool: 'reception_visits_list', code: -32_601, input: { limit: 12 } },
      ],
      read: refusedAsRead,
      guessConfirmed: false,
      inActivity: false,
    }
  }

  // THEN: on both engines, the two calls name their arguments and show no value by either tool,
  // no guess is confirmed, and the calls to a tool of a table read as they were logged
  expect(seen).toEqual(expected)
}

test.describe('US-AI-MCP-SERVER-AUDIT: the ledger keeps no password of an account', () => {
  test(
    'APP-AI-MCP-AUDIT-026: a call to the tool of an automation that opens an account leaves the password in the ledger as "***", in its arguments and in its answer, and a call to a tool the app does not have keeps the names of its arguments and none of their values',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
      executeQuery,
      request,
      playwright,
    }) => {
      // GIVEN: a reception whose tool opens accounts, and an administrator with her AI client
      // WHEN: her client opens an account, then calls a tool that does not exist
      // THEN: the ledger keeps neither password, and the account opens with the real one
      await expectNoPasswordInTheLedger({
        startServerWithSchema,
        mcpClient,
        createAuthenticatedAdmin,
        createApiKey,
        executeQuery,
        request,
        playwright,
      })
    }
  )

  test(
    'APP-AI-MCP-AUDIT-027: a ledger row reads its arguments as three stars, an email address excepted, when the automation of its tool takes the password under a name of its own, and where on its error message answers a right guess of the password as it answers a wrong one',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
      executeQuery,
    }) => {
      // GIVEN: on each engine, a call stored with its values whole, a step renaming its password
      // WHEN: an administrator's AI client reads the ledger, then guesses the error of the call
      // THEN: the row shows no password, and neither guess is confirmed
      await expectPastCallsShowNoPassword({
        startServerWithSchema,
        mcpClient,
        createAuthenticatedAdmin,
        createApiKey,
        executeQuery,
      })
    }
  )

  test(
    'APP-AI-MCP-AUDIT-028: a logged call to a tool the app does not have is read with the names of its arguments and three stars for each value, by the list and by the read tool, and a call to a tool of a table reads as it was logged',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
      executeQuery,
      request,
    }) => {
      // GIVEN: on each engine, calls stored as they were sent, two of them to a tool the app does
      // not have
      // WHEN: an administrator's AI client lists them, reads one, and filters on what one was sent
      // THEN: those two show the names of their arguments and no value, and the others read as
      // they were logged
      await expectPastCallsToNoToolShowNoValue({
        startServerWithSchema,
        mcpClient,
        createAuthenticatedAdmin,
        createApiKey,
        executeQuery,
        request,
      })
    }
  )
})

/**
 * An advisory lock key for one race: advisory locks are cluster-wide, so each
 * test takes its own rather than a fixed number another run may hold at once.
 */
const advisoryKeyOfThisTest = (): number => 1_000_000 + Math.floor(Math.random() * 1_000_000_000)

/** A sales team's contacts, which an assistant creates, reads, updates and lists. */
const CONTACTS_LEDGER_APP = {
  name: 'crm',
  auth: MCP_AUTH,
  tables: [
    {
      name: 'contacts',
      fields: [
        { name: 'full_name', type: 'single-line-text' as const },
        { name: 'email', type: 'email' as const },
        { name: 'phone', type: 'phone-number' as const },
      ],
    },
  ],
}

/** A freight desk whose shipments go with their client when it is deleted for good. */
const SHIPMENTS_LEDGER_APP = {
  name: 'crm',
  auth: MCP_AUTH,
  tables: [
    {
      id: 1,
      name: 'clients',
      fields: [{ id: 1, name: 'company', type: 'single-line-text' as const }],
    },
    {
      id: 2,
      name: 'shipments',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const },
        { id: 2, name: 'consignee', type: 'single-line-text' as const },
        {
          id: 3,
          name: 'client',
          type: 'relationship' as const,
          relatedTable: 'clients',
          relationType: 'many-to-one' as const,
          onDelete: 'cascade' as const,
        },
      ],
    },
  ],
}

/** Contacts linked to their company, showing its city through a lookup. */
const LINKED_CONTACTS_LEDGER_APP = {
  name: 'crm',
  auth: MCP_AUTH,
  tables: [
    {
      id: 1,
      name: 'companies',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        { id: 2, name: 'city', type: 'single-line-text' as const },
      ],
    },
    {
      id: 2,
      name: 'contacts',
      fields: [
        { id: 1, name: 'full_name', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'company',
          type: 'relationship' as const,
          relatedTable: 'companies',
          relationType: 'many-to-one' as const,
          onDelete: 'set-null' as const,
        },
        {
          id: 3,
          name: 'company_city',
          type: 'lookup' as const,
          relationshipField: 'company',
          relatedField: 'city',
        },
      ],
    },
  ],
}

/** Every ledger row, oldest first, read straight from the database. */
const allStoredLedgerRows = async (
  executeQuery: AuditFixtures['executeQuery']
): Promise<ReadonlyArray<Record<string, unknown>>> =>
  (
    await executeQuery(
      `SELECT id, tool_name, caller_id, caller_role, created_at, input, output
         FROM system.ai_tool_calls ORDER BY created_at, id`
    )
  ).rows

test.describe('US-AI-MCP-SERVER-AUDIT: the ledger forgets what it no longer may keep', () => {
  test(
    'APP-AI-MCP-AUDIT-020: should clear the input and output of every call that named or answered a record once that record is deleted for good, and keep who called which tool and when',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
      executeQuery,
      request,
    }) => {
      // GIVEN: an admin whose assistant enters two contacts over MCP, reads and
      // corrects Lena's, lists them both, and reads Omar's
      await startServerWithSchema(CONTACTS_LEDGER_APP, { env: { MCP_ENABLED: 'true' } })
      const { user: admin } = await createAuthenticatedAdmin({
        email: 'ines@crm.example',
        password: 'AdminPass123!',
        name: 'Ines Duval',
      })
      const adminKey = await createApiKey({ name: 'mcp-admin' })
      await mcpClient.connect('http', asApiKey(adminKey.key))
      const idOf = (answer: { readonly content: ReadonlyArray<{ readonly text?: string }> }) =>
        (JSON.parse(answer.content[0]?.text ?? '{}') as { id?: unknown }).id
      const lena = idOf(
        await mcpClient.callTool('crm_contacts_create', {
          data: {
            full_name: 'Lena Brandt',
            email: 'lena.brandt@harbour.example',
            phone: '+49 40 6696 9678',
          },
        })
      )
      const omar = idOf(
        await mcpClient.callTool('crm_contacts_create', {
          data: { full_name: 'Omar Haddad', email: 'omar.haddad@quay.example' },
        })
      )
      await mcpClient.callTool('crm_contacts_read', { id: lena })
      await mcpClient.callTool('crm_contacts_update', { id: lena, phone: '+49 40 6696 9321' })
      await mcpClient.callTool('crm_contacts_list', { limit: 10 })
      await mcpClient.callTool('crm_contacts_read', { id: omar })

      // AND (control): the ledger holds Lena's values before anything is deleted
      const before = await allStoredLedgerRows(executeQuery)
      expect(before.map((row) => row['tool_name'])).toEqual([
        'crm_contacts_create',
        'crm_contacts_create',
        'crm_contacts_read',
        'crm_contacts_update',
        'crm_contacts_list',
        'crm_contacts_read',
      ])
      expect(JSON.stringify(before)).toContain('Lena Brandt')
      expect(JSON.stringify(before)).toContain('+49 40 6696 9321')

      // WHEN: the admin deletes Lena's contact for good
      expect(
        (
          await request.delete(`/api/tables/contacts/records/${String(lena)}?permanent=true`)
        ).status()
      ).toBe(200)

      // THEN: every row stays, with its tool, its caller and its time…
      const after = await allStoredLedgerRows(executeQuery)
      expect(after.map((row) => [row['id'], row['tool_name'], row['created_at']])).toEqual(
        before.map((row) => [row['id'], row['tool_name'], row['created_at']])
      )
      for (const row of after) {
        expect(row['caller_id']).toBe(admin.id)
        expect(row['caller_role']).toBe('admin')
      }

      // AND: the calls that named Lena or answered her record (her creation,
      // her read, her update and the list) keep neither input nor output
      for (const index of [0, 2, 3, 4]) {
        expect(after[index]?.['input'], String(after[index]?.['tool_name'])).toBeNull()
        expect(after[index]?.['output'], String(after[index]?.['tool_name'])).toBeNull()
      }
      expect(JSON.stringify(after)).not.toContain('Lena Brandt')
      expect(JSON.stringify(after)).not.toContain('lena.brandt@harbour.example')
      expect(JSON.stringify(after)).not.toContain('+49 40')

      // AND: the calls about Omar alone keep what they recorded
      expect(after[1]?.['input']).toEqual(before[1]?.['input'])
      expect(after[5]?.['input']).toEqual({ id: omar })
      expect(JSON.stringify(after[5]?.['output'])).toContain('Omar Haddad')
    }
  )

  test(
    'APP-AI-MCP-AUDIT-021: should remove the ledger rows older than one year when the daily retention sweep runs, and keep the younger ones',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, executeQuery, request }) => {
      // GIVEN: a ledger holding a call from 400 days ago, one from 300 days ago
      // and one from today
      await startServerWithSchema(CONTACTS_LEDGER_APP, { env: { MCP_ENABLED: 'true' } })
      const { user: admin } = await createAuthenticatedAdmin({ email: 'ines@crm.example' })
      await executeQuery(
        `INSERT INTO system.ai_tool_calls
           (id, tool_name, caller_type, caller_id, caller_role, input, output, latency_ms, transport, created_at)
         VALUES
           ('call-last-year', 'crm_contacts_read', 'oauth', $1, 'admin', '{"id":1}',
            '{"full_name":"Lena Brandt"}', 12, 'streamable-http', now() - interval '400 days'),
           ('call-this-spring', 'crm_contacts_read', 'oauth', $1, 'admin', '{"id":2}',
            '{"full_name":"Omar Haddad"}', 9, 'streamable-http', now() - interval '300 days'),
           ('call-today', 'crm_contacts_list', 'oauth', $1, 'admin', '{"limit":10}',
            '[]', 7, 'streamable-http', now())`,
        [admin.id]
      )

      // WHEN: the daily retention sweep runs
      const swept = await request.post('/api/account/retention-due', {
        headers: PURGE_TRIGGER_HEADERS,
      })
      expect(swept.status()).toBe(200)

      // THEN: the call past one year is gone, and the two younger ones stay whole
      const { rows } = await executeQuery(
        `SELECT id, output FROM system.ai_tool_calls ORDER BY created_at`
      )
      expect(rows.map((row) => row['id'])).toEqual(['call-this-spring', 'call-today'])
      expect(rows[0]?.['output']).toEqual({ full_name: 'Omar Haddad' })
    }
  )

  test(
    'APP-AI-MCP-AUDIT-022: should keep no value of a record deleted for good in the ledger row of a call about it that was still being written',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
      executeQuery,
      request,
    }) => {
      // GIVEN: an admin whose assistant entered Lena's contact over MCP
      const { databaseUrl } = await startServerWithSchema(CONTACTS_LEDGER_APP, {
        env: { MCP_ENABLED: 'true' },
      })
      await createAuthenticatedAdmin({
        email: 'ines@crm.example',
        password: 'AdminPass123!',
        name: 'Ines Duval',
      })
      const adminKey = await createApiKey({ name: 'mcp-admin' })
      await mcpClient.connect('http', asApiKey(adminKey.key))
      const created = await mcpClient.callTool('crm_contacts_create', {
        data: { full_name: 'Lena Brandt', email: 'lena.brandt@harbour.example' },
      })
      const lena = (JSON.parse(created.content[0]?.text ?? '{}') as { id?: unknown }).id

      // AND: the ledger row of the next update is held at the moment it is
      // written, so the order of the race is fixed rather than left to timing:
      // a trigger makes the row wait on a lock this test holds (PostgreSQL)
      const lockKey = advisoryKeyOfThisTest()
      const holder = new Pool({ connectionString: databaseUrl, max: 1 })
      await holder.query('SELECT pg_advisory_lock($1)', [lockKey])
      await executeQuery([
        `CREATE FUNCTION public.hold_ledger_row_${String(lockKey)}() RETURNS trigger LANGUAGE plpgsql AS $$
         BEGIN PERFORM pg_advisory_xact_lock_shared(${String(lockKey)}); RETURN NEW; END $$`,
        `CREATE TRIGGER hold_ledger_row_${String(lockKey)} BEFORE INSERT ON system.ai_tool_calls FOR EACH ROW
         WHEN (NEW.tool_name = 'crm_contacts_update')
         EXECUTE FUNCTION public.hold_ledger_row_${String(lockKey)}()`,
      ])
      const waitersOn = async (condition: string): Promise<number> =>
        Number(
          (await holder.query(`SELECT count(*) AS n FROM pg_locks WHERE ${condition}`)).rows[0]?.n
        )

      try {
        // WHEN: the assistant corrects Lena's phone number, and the call
        // reaches its ledger row
        const updating = mcpClient.callTool('crm_contacts_update', {
          id: lena,
          phone: '+49 40 6696 9321',
        })
        await expect
          .poll(() =>
            waitersOn(`locktype = 'advisory' AND objid = ${String(lockKey)} AND NOT granted`)
          )
          .toBe(1)

        // AND: the admin deletes Lena's contact for good at that same moment
        const settled = { deleted: false }
        const deleting = request
          .delete(`/api/tables/contacts/records/${String(lena)}?permanent=true`)
          .finally(() => {
            settled.deleted = true
          })
        await expect
          .poll(
            async () =>
              settled.deleted ||
              (await waitersOn(`locktype IN ('transactionid', 'tuple') AND NOT granted`)) > 0
          )
          .toBe(true)

        // AND: the ledger row is let through
        await holder.query('SELECT pg_advisory_unlock($1)', [lockKey])
        const [, deleted] = await Promise.all([updating, deleting])
        expect(deleted.status()).toBe(200)

        // THEN: the update's call stays in the ledger, naming its tool…
        const rows = await allStoredLedgerRows(executeQuery)
        expect(rows.map((row) => row['tool_name'])).toEqual([
          'crm_contacts_create',
          'crm_contacts_update',
        ])

        // AND: no row keeps a value Lena's contact held, the update's included
        for (const row of rows) {
          expect(row['input'], String(row['tool_name'])).toBeNull()
          expect(row['output'], String(row['tool_name'])).toBeNull()
        }
        expect(JSON.stringify(rows)).not.toContain('Lena Brandt')
        expect(JSON.stringify(rows)).not.toContain('+49 40')
      } finally {
        await holder.query('SELECT pg_advisory_unlock_all()')
        await holder.end()
      }
    }
  )

  test(
    'APP-AI-MCP-AUDIT-023: should clear the input and output of the calls about records a cascade deletes for good, even when those records have no activity entries',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
      executeQuery,
      request,
    }) => {
      // GIVEN: a freight desk seeded with `sovrium seed` (no activity entries), whose clients and shipments an assistant listed over MCP
      // WHEN: the admin deletes the client for good, its shipment cascading with it
      // THEN: both calls stay, naming their tool, without input or output
      await expectCascadeClearsTheTrail({
        startServerWithSchema,
        mcpClient,
        createAuthenticatedAdmin,
        createApiKey,
        executeQuery,
        request,
      })
    }
  )

  test(
    'APP-AI-MCP-AUDIT-024: should clear the input and output of a call whose answer showed a linked record once that linked record is deleted for good, even when the record the call was about stays',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
      executeQuery,
      request,
    }) => {
      // GIVEN: a contact linked to her company, read over MCP with the company's city in the answer
      // WHEN: the admin deletes the company for good, the contact staying
      // THEN: the read stays in the ledger without input or output
      await expectLinkedRecordClearsTheTrail({
        startServerWithSchema,
        mcpClient,
        createAuthenticatedAdmin,
        createApiKey,
        executeQuery,
        request,
      })
    }
  )

  test(
    "APP-AI-MCP-AUDIT-025: should answer a tool call within three seconds while a delete for good of the record it is about is still running, and keep no value of that record in the call's row",
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
      executeQuery,
      request,
    }) => {
      // GIVEN: a contact whose delete for good is held mid-way on a lock the test holds
      // WHEN: the assistant reads the contact at that moment
      // THEN: the read is answered within three seconds, the delete then succeeds, and no row keeps a value of the contact
      await expectTrailNeverHoldsTheAnswer({
        startServerWithSchema,
        mcpClient,
        createAuthenticatedAdmin,
        createApiKey,
        executeQuery,
        request,
      })
    }
  )
})

/** A cascade clears the calls about the records it takes, even with no activity entries (APP-AI-MCP-AUDIT-023). */
const expectCascadeClearsTheTrail = async ({
  startServerWithSchema,
  mcpClient,
  createAuthenticatedAdmin,
  createApiKey,
  executeQuery,
  request,
}: Pick<
  AuditFixtures,
  | 'startServerWithSchema'
  | 'mcpClient'
  | 'createAuthenticatedAdmin'
  | 'createApiKey'
  | 'executeQuery'
  | 'request'
>): Promise<void> => {
  // GIVEN: a freight desk whose clients and shipments the operator loaded
  // with `sovrium seed`, which writes no activity entry for the rows it loads
  const { databaseUrl } = await startServerWithSchema(SHIPMENTS_LEDGER_APP, {
    env: { MCP_ENABLED: 'true' },
  })
  const workspace = await mkdtemp(join(tmpdir(), 'sovrium-ledger-seed-'))
  try {
    const configPath = join(workspace, 'app.json')
    await writeFile(configPath, JSON.stringify(SHIPMENTS_LEDGER_APP))
    await mkdir(join(workspace, 'seed'))
    await writeFile(
      join(workspace, 'seed', 'clients.yaml'),
      'records:\n  - key: quayside\n    fields:\n      company: Quayside Freight\n'
    )
    await writeFile(
      join(workspace, 'seed', 'shipments.yaml'),
      [
        'records:',
        '  - key: rotterdam',
        '    fields:',
        '      reference: SHP-2026-0412',
        '      consignee: Lena Brandt, Leuchtkrabbenstrasse 12, Hamburg',
        "      client: '@clients.quayside'",
        '',
      ].join('\n')
    )
    const seeded = await captureCliCommand('seed', [configPath], {
      env: {
        DATABASE_URL: databaseUrl ?? '',
        AUTH_SECRET: 'spec-auth-secret-spec-auth-secret-000000',
      },
    })
    expect(seeded.exitCode, seeded.stderr).toBe(0)
  } finally {
    await rm(workspace, { recursive: true, force: true })
  }
  expect(
    (await executeQuery(`SELECT count(*) AS n FROM system.activity_logs`)).rows[0]?.['n']
  ).toBe('0')

  // AND: an admin's assistant lists the clients and the shipments over MCP
  await createAuthenticatedAdmin({
    email: 'ines@freight.example',
    password: 'AdminPass123!',
    name: 'Ines Duval',
  })
  const adminKey = await createApiKey({ name: 'mcp-admin' })
  await mcpClient.connect('http', asApiKey(adminKey.key))
  const clients = await mcpClient.callTool('crm_clients_list', { limit: 10 })
  const quayside = (JSON.parse(clients.content[0]?.text ?? '[]') as { id: unknown }[])[0]?.id
  await mcpClient.callTool('crm_shipments_list', { limit: 10 })
  expect(JSON.stringify(await allStoredLedgerRows(executeQuery))).toContain('Lena Brandt')

  // WHEN: the admin deletes the client for good, which deletes its
  // shipment with it
  expect(
    (
      await request.delete(`/api/tables/clients/records/${String(quayside)}?permanent=true`)
    ).status()
  ).toBe(200)
  expect((await executeQuery(`SELECT id FROM shipments`)).rows).toHaveLength(0)

  // THEN: both calls stay, naming their tool, without their input or output
  const rows = await allStoredLedgerRows(executeQuery)
  expect(rows.map((row) => row['tool_name'])).toEqual(['crm_clients_list', 'crm_shipments_list'])
  for (const row of rows) {
    expect(row['input'], String(row['tool_name'])).toBeNull()
    expect(row['output'], String(row['tool_name'])).toBeNull()
  }
  expect(JSON.stringify(rows)).not.toContain('Lena Brandt')
}

/** A call whose answer showed a linked record is cleared when that record is deleted for good (APP-AI-MCP-AUDIT-024). */
const expectLinkedRecordClearsTheTrail = async ({
  startServerWithSchema,
  mcpClient,
  createAuthenticatedAdmin,
  createApiKey,
  executeQuery,
  request,
}: Pick<
  AuditFixtures,
  | 'startServerWithSchema'
  | 'mcpClient'
  | 'createAuthenticatedAdmin'
  | 'createApiKey'
  | 'executeQuery'
  | 'request'
>): Promise<void> => {
  // GIVEN: Lena's contact, linked to her company, whose city the contact
  // shows through a lookup
  await startServerWithSchema(LINKED_CONTACTS_LEDGER_APP, { env: { MCP_ENABLED: 'true' } })
  await createAuthenticatedAdmin({
    email: 'ines@crm.example',
    password: 'AdminPass123!',
    name: 'Ines Duval',
  })
  const company = await request.post('/api/tables/companies/records', {
    data: { fields: { name: 'Brandt Hafenlogistik', city: 'Hamburg-Altona' } },
  })
  expect(company.status()).toBe(201)
  const companyId = String((await company.json()).id)
  const contact = await request.post('/api/tables/contacts/records', {
    data: { fields: { full_name: 'Lena Brandt', company: companyId } },
  })
  expect(contact.status()).toBe(201)
  const lena = String((await contact.json()).id)

  // AND: the admin's assistant reads Lena's contact over MCP, and its
  // answer shows her company's city
  const adminKey = await createApiKey({ name: 'mcp-admin' })
  await mcpClient.connect('http', asApiKey(adminKey.key))
  await mcpClient.callTool('crm_contacts_read', { id: lena })
  const before = await allStoredLedgerRows(executeQuery)
  expect(before.map((row) => row['tool_name'])).toEqual(['crm_contacts_read'])
  expect(JSON.stringify(before[0]?.['output'])).toContain('Hamburg-Altona')

  // WHEN: the admin deletes the company for good; Lena's contact stays,
  // its link cleared
  expect(
    (await request.delete(`/api/tables/companies/records/${companyId}?permanent=true`)).status()
  ).toBe(200)
  expect(
    (await executeQuery(`SELECT id FROM contacts WHERE id = $1`, [Number(lena)])).rows
  ).toHaveLength(1)

  // THEN: the read stays in the ledger, naming its tool and caller, and
  // keeps neither input nor output: its answer showed the company
  const after = await allStoredLedgerRows(executeQuery)
  expect(after.map((row) => row['tool_name'])).toEqual(['crm_contacts_read'])
  expect(after[0]?.['input']).toBeNull()
  expect(after[0]?.['output']).toBeNull()
  expect(JSON.stringify(after)).not.toContain('Hamburg-Altona')
}

/** A call is answered within three seconds while a delete for good of its record runs (APP-AI-MCP-AUDIT-025). */
const expectTrailNeverHoldsTheAnswer = async ({
  startServerWithSchema,
  mcpClient,
  createAuthenticatedAdmin,
  createApiKey,
  executeQuery,
  request,
}: Pick<
  AuditFixtures,
  | 'startServerWithSchema'
  | 'mcpClient'
  | 'createAuthenticatedAdmin'
  | 'createApiKey'
  | 'executeQuery'
  | 'request'
>): Promise<void> => {
  // GIVEN: Lena's contact, entered by the admin's assistant over MCP
  const { databaseUrl } = await startServerWithSchema(CONTACTS_LEDGER_APP, {
    env: { MCP_ENABLED: 'true' },
  })
  await createAuthenticatedAdmin({
    email: 'ines@crm.example',
    password: 'AdminPass123!',
    name: 'Ines Duval',
  })
  const adminKey = await createApiKey({ name: 'mcp-admin' })
  await mcpClient.connect('http', asApiKey(adminKey.key))
  const created = await mcpClient.callTool('crm_contacts_create', {
    data: { full_name: 'Lena Brandt', email: 'lena.brandt@harbour.example' },
  })
  const lena = (JSON.parse(created.content[0]?.text ?? '{}') as { id?: unknown }).id

  // AND: a delete for good of Lena's contact that is still running: it has
  // taken her row and is held there on a lock this test holds (PostgreSQL)
  const lockKey = advisoryKeyOfThisTest()
  const holder = new Pool({ connectionString: databaseUrl, max: 1 })
  await holder.query('SELECT pg_advisory_lock($1)', [lockKey])
  await executeQuery([
    `CREATE FUNCTION public.hold_delete_${String(lockKey)}() RETURNS trigger LANGUAGE plpgsql AS $$
     BEGIN PERFORM pg_advisory_xact_lock_shared(${String(lockKey)}); RETURN OLD; END $$`,
    `CREATE TRIGGER hold_delete_${String(lockKey)} BEFORE DELETE ON contacts FOR EACH ROW
     EXECUTE FUNCTION public.hold_delete_${String(lockKey)}()`,
  ])
  try {
    const deleting = request.delete(`/api/tables/contacts/records/${String(lena)}?permanent=true`)
    await expect
      .poll(async () =>
        Number(
          (
            await holder.query(
              `SELECT count(*) AS n FROM pg_locks
                  WHERE locktype = 'advisory' AND objid = $1 AND NOT granted`,
              [lockKey]
            )
          ).rows[0]?.n
        )
      )
      .toBe(1)

    // WHEN: the assistant reads Lena's contact at that moment
    const started = Date.now()
    const answered = await Promise.race([
      mcpClient.callTool('crm_contacts_read', { id: lena }).then(() => 'answered'),
      new Promise<string>((resolve) => setTimeout(() => resolve('still waiting'), 5000)),
    ])

    // THEN: the read is answered while the delete still runs, within
    // three seconds (and a margin for the test's own round trip)
    expect(answered).toBe('answered')
    expect(Date.now() - started).toBeLessThan(5000)

    // AND: once the delete is let through, it succeeds: the trail never
    // makes a delete for good fail
    await holder.query('SELECT pg_advisory_unlock($1)', [lockKey])
    expect((await deleting).status()).toBe(200)

    // AND: the read stays in the ledger, naming its tool, and keeps no
    // value of Lena's contact
    const rows = await allStoredLedgerRows(executeQuery)
    expect(rows.map((row) => row['tool_name'])).toEqual([
      'crm_contacts_create',
      'crm_contacts_read',
    ])
    for (const row of rows) {
      expect(row['input'], String(row['tool_name'])).toBeNull()
      expect(row['output'], String(row['tool_name'])).toBeNull()
    }
    expect(JSON.stringify(rows)).not.toContain('Lena Brandt')
  } finally {
    await holder.query('SELECT pg_advisory_unlock_all()')
    await holder.end()
  }
}

/** The ledger keeps no password of an account a call opened (APP-AI-MCP-AUDIT-026). */
const expectNoPasswordInTheLedger = async ({
  startServerWithSchema,
  mcpClient,
  createAuthenticatedAdmin,
  createApiKey,
  executeQuery,
  request,
  playwright,
}: Pick<
  AuditFixtures,
  | 'startServerWithSchema'
  | 'mcpClient'
  | 'createAuthenticatedAdmin'
  | 'createApiKey'
  | 'executeQuery'
  | 'request'
  | 'playwright'
>): Promise<void> => {
  // GIVEN: the reception, and an admin connected with her own key
  const { url } = await startServerWithSchema(RECEPTION_LEDGER_APP, {
    env: { MCP_ENABLED: 'true' },
  })
  await createAuthenticatedAdmin({ email: 'ines@reception.example' })
  const adminKey = await createApiKey({ name: 'mcp-admin' })
  await mcpClient.connect('http', asApiKey(adminKey.key))
  const lea = { email: 'lea@reception.example', password: 'Genet-Marine-47!' }

  // WHEN: her AI client opens an account, then calls a tool that does not exist
  const opened = await mcpClient.callTool('reception_automation_open-account', lea)
  expect(opened.isError).not.toBe(true)
  await mcpClient.callToolRaw('reception_automation_open-acount', lea)

  // THEN (control): the account opens with the password she sent
  const visitor = await playwright.request.newContext({ baseURL: url })
  const signedIn = await visitor.post('/api/auth/sign-in/email', { data: lea })
  expect(signedIn.status()).toBe(200)
  await visitor.dispose()

  // AND: the ledger names each argument, keeps the address and hides the password
  const { rows } = await executeQuery(
    `SELECT tool_name, input, output, error_message FROM ${auditTable(activeDialect())}
         WHERE tool_name LIKE 'reception_automation_%'`
  )
  // SQLite keeps JSON as text
  const inputs = Object.fromEntries(
    rows.map(({ tool_name, input }) => [
      tool_name,
      typeof input === 'string' ? JSON.parse(input) : input,
    ])
  )
  expect(inputs).toEqual({
    'reception_automation_open-account': { email: lea.email, password: '***' },
    'reception_automation_open-acount': { email: '***', password: '***' },
  })
  const kept = JSON.stringify(rows)
  expect(kept).toContain('Sign in with ***')
  expect(kept).not.toContain(lea.password)

  // AND: neither does the admin reading it by her AI client or in the activity feed
  const ledger = await mcpClient.callTool('reception_system_ai_tool_calls_list', { limit: 50 })
  expect(JSON.stringify(ledger)).toContain('open-account')
  expect(JSON.stringify(ledger)).not.toContain(lea.password)
  const activity = await request.get('/api/activity')
  expect(activity.status()).toBe(200)
  expect(await activity.text()).not.toContain(lea.password)

  // WHEN: a row is stored with the password in its arguments
  await executeQuery(
    `UPDATE ${auditTable(activeDialect())} SET input = ${lit(JSON.stringify(lea))} WHERE tool_name = 'reception_automation_open-account'`
  )

  // THEN: whoever reads it reads three stars
  const before = JSON.stringify(
    await mcpClient.callTool('reception_system_ai_tool_calls_list', { limit: 50 })
  )
  expect(before).toContain(lea.email)
  expect(before).not.toContain(lea.password)
}
