/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { MCP_AUTH, asApiKey } from '@/specs/fixtures/mcp'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Action Templates over MCP
 *
 * Source: docs/user-stories/as-developer/ai/mcp/server-actions.md
 *
 * An action template is never an MCP tool (DEC-1741): it has no permission of
 * its own, so an AI reaches it only through a manual automation that calls it,
 * offered to exactly the accounts that may start that automation.
 */

/**
 * A billing desk: a template that records an invoice as sent, and the manual
 * automation an admin starts to run it — the replacement for offering the
 * template itself.
 */
const billingDesk = {
  name: 'crm',
  auth: MCP_AUTH,
  actions: [
    {
      name: 'send-invoice',
      action: {
        name: 'send',
        type: 'state' as const,
        operator: 'set' as const,
        props: { key: 'last_invoice', value: 'F-2026-0417' },
      },
    },
  ],
  automations: [
    {
      name: 'send-invoice',
      description: 'Send an invoice email to one recipient.',
      trigger: { type: 'manual' as const, requiredRole: 'admin' },
      actions: [{ name: 'send', $ref: 'send-invoice' }],
    },
  ],
}

test.describe('US-AI-MCP-SERVER-ACTIONS: An action template is never an MCP tool', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-MCP-ACTIONS-001: an action template is never in tools/list, an admin included, and a call by its name answers Tool not found and runs nothing',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      mcpClient,
      executeQuery,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: the billing desk, and an admin's AI client
      await startServerWithSchema(billingDesk, { env: { MCP_ENABLED: 'true' } })
      await createAuthenticatedAdmin({ email: 'ines@crm.example' })
      const key = await createApiKey({ name: 'mcp-ines' })
      await mcpClient.connect('http', asApiKey(key.key))

      // WHEN: the admin's client lists its tools, then calls the template by its would-be name
      const listed = (await mcpClient.listTools()).tools.map((tool) => tool.name)
      const called = await mcpClient.callToolRaw('crm_action_send-invoice', {})

      // THEN (control): the manual automation that calls the template is offered
      expect(listed).toContain('crm_automation_send-invoice')

      // AND: no action-template tool is offered
      expect(listed.filter((name) => name.startsWith('crm_action_'))).toEqual([])

      // AND: the call is answered as a tool the server does not have, and nothing ran
      expect(mcpClient.expectJsonRpcError(called, -32_601).error.message).toBe(
        'Tool not found: crm_action_send-invoice'
      )
      const runs = await executeQuery('SELECT COUNT(*)::int AS count FROM system.automation_runs')
      expect(runs.rows[0]?.count).toBe(0)
    }
  )

  test(
    'APP-AI-MCP-ACTIONS-017: a manual automation that calls an action template is a tool for exactly the accounts its trigger admits, and running it runs the template once',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      mcpClient,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createApiKey,
    }) => {
      // GIVEN: the billing desk, whose send-invoice automation only an admin may
      // start, an admin's AI key and a member's AI key
      await startServerWithSchema(billingDesk, { env: { MCP_ENABLED: 'true' } })
      await createAuthenticatedAdmin({ email: 'ines@crm.example' })
      const adminKey = await createApiKey({ name: 'mcp-ines' })
      await createAuthenticatedMember({ email: 'marc@crm.example' })
      const memberKey = await createApiKey({ name: 'mcp-marc' })

      // WHEN: the admin's AI calls the automation that wraps the template
      await mcpClient.connect('http', asApiKey(adminKey.key))
      const result = await mcpClient.callTool('crm_automation_send-invoice', {})

      // THEN: the call succeeds and exactly one run of it completed
      expect(result.isError ?? false).toBe(false)
      const adminRuns = await executeQuery(
        'SELECT status FROM system.automation_runs ORDER BY created_at'
      )
      expect(adminRuns.rows.map((row) => row.status)).toEqual(['completed'])

      // WHEN: the member's AI lists its tools and calls the same automation
      await mcpClient.connect('http', asApiKey(memberKey.key))
      const listed = (await mcpClient.listTools()).tools.map((tool) => tool.name)
      const refused = await mcpClient.callToolRaw('crm_automation_send-invoice', {})

      // THEN: she is not offered it, the call answers as an unknown tool, and
      // no second run started
      expect(listed).not.toContain('crm_automation_send-invoice')
      expect(mcpClient.expectJsonRpcError(refused, -32_601).error.message).toBe(
        'Tool not found: crm_automation_send-invoice'
      )
      const runs = await executeQuery('SELECT COUNT(*)::int AS count FROM system.automation_runs')
      expect(runs.rows[0]?.count).toBe(1)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-MCP-ACTIONS-REGRESSION: an AI reaches an action template only through a manual automation',
    { tag: ['@regression', '@domain:ai'] },
    async ({
      createAuthenticatedMember,
      startServerWithSchema,
      mcpClient,
      executeQuery,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      const adminKey =
        await test.step('Setup: boot the billing desk with an admin key', async () => {
          await startServerWithSchema(billingDesk, { env: { MCP_ENABLED: 'true' } })
          await createAuthenticatedAdmin({ email: 'ines@crm.example' })
          return createApiKey({ name: 'mcp-ines' })
        })

      await test.step('APP-AI-MCP-ACTIONS-001: an action template is never a tool', async () => {
        await mcpClient.connect('http', asApiKey(adminKey.key))
        const listed = (await mcpClient.listTools()).tools.map((tool) => tool.name)
        expect(listed).toContain('crm_automation_send-invoice')
        expect(listed.filter((name) => name.startsWith('crm_action_'))).toEqual([])
        const called = await mcpClient.callToolRaw('crm_action_send-invoice', {})
        expect(mcpClient.expectJsonRpcError(called, -32_601).error.message).toBe(
          'Tool not found: crm_action_send-invoice'
        )
        const runs = await executeQuery('SELECT COUNT(*)::int AS count FROM system.automation_runs')
        expect(runs.rows[0]?.count).toBe(0)
      })

      await test.step('APP-AI-MCP-ACTIONS-017: the manual automation wrapping the template runs it for the accounts its trigger admits', async () => {
        await mcpClient.connect('http', asApiKey(adminKey.key))
        expect((await mcpClient.callTool('crm_automation_send-invoice', {})).isError ?? false).toBe(
          false
        )
        const adminRuns = await executeQuery('SELECT status FROM system.automation_runs')
        expect(adminRuns.rows.map((row) => row.status)).toEqual(['completed'])
        await createAuthenticatedMember({ email: 'marc@crm.example' })
        const memberKey = await createApiKey({ name: 'mcp-marc' })
        await mcpClient.connect('http', asApiKey(memberKey.key))
        const listed = (await mcpClient.listTools()).tools.map((tool) => tool.name)
        expect(listed).not.toContain('crm_automation_send-invoice')
        const refused = await mcpClient.callToolRaw('crm_automation_send-invoice', {})
        expect(mcpClient.expectJsonRpcError(refused, -32_601).error.message).toBe(
          'Tool not found: crm_automation_send-invoice'
        )
        const runs = await executeQuery('SELECT COUNT(*)::int AS count FROM system.automation_runs')
        expect(runs.rows[0]?.count).toBe(1)
      })
    }
  )
})
