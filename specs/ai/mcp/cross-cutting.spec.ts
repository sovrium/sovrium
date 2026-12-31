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
 * E2E Tests for Cross-Cutting MCP Configuration
 *
 * Source: docs/user-stories/as-developer/ai/mcp/cross-cutting.md
 */

test.describe('US-AI-MCP-CROSS-001: Cross-Cutting MCP Configuration', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-MCP-CROSS-001: MCP features are disabled by default',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai }) => {
      // GIVEN: A server started with no MCP configuration
      await startServerWithSchema({
        name: 'test-app',
      })

      // WHEN: Checking MCP server status
      const serverStatus = await request.get('/api/ai/mcp/server/status')

      // THEN: MCP endpoints return 404 or disabled status
      expect(serverStatus.status()).toBeGreaterThanOrEqual(400)

      // AI readback: AI should NOT be called when MCP is disabled
      expect(await ai.getRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AI-MCP-CROSS-002: MCP server and client can be configured independently',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai }) => {
      // GIVEN: A server with only MCP server enabled (no client), through the
      // one switch that mounts /mcp
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
        },
        { env: { MCP_ENABLED: 'true' } }
      )

      // WHEN: Checking MCP server and client status
      const serverStatus = await request.get('/api/ai/mcp/server/status')
      const clientStatus = await request.get('/api/ai/mcp/client/status')

      // THEN: Server is enabled but client is not
      expect(serverStatus.status()).toBe(200)
      expect(clientStatus.status()).toBeGreaterThanOrEqual(400)

      // AI readback (independence guarantee): MCP server is a tool *provider*,
      // not a consumer — checking status MUST NOT call the LLM. Working AI
      // spec patterns (ai-summary.spec.ts) only observe getLastRequest()
      // after triggering AI work, never on a passive status read.
      expect(await ai.getRequests()).toHaveLength(0)
    }
  )

  // The criterion this spec holds (cross-cutting.md): Sovrium-as-MCP-server needs no model of its
  // own — the LLM lives at the connecting client. An app declaring agents with no provider boots
  // too, its agents inert (`APP-AI-AGENT-INERT-001`).
  test(
    'APP-AI-MCP-CROSS-003: MCP server mode requires no AI_PROVIDER — the LLM lives at the connecting client',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey, ai }) => {
      // GIVEN: an app serving its contacts over MCP, with no AI provider set
      await startServerWithSchema(
        {
          name: 'crm',
          auth: MCP_AUTH,
          tables: [
            {
              name: 'contacts',
              fields: [{ name: 'name', type: 'single-line-text' }],
            },
          ],
        },
        { env: { MCP_ENABLED: 'true', AI_PROVIDER: '' } }
      )
      await createAuthenticatedAdmin()
      const key = await createApiKey({ name: 'mcp-desktop' })

      // WHEN: a client connects and lists the tools
      await mcpClient.connect('http', asApiKey(key.key))
      const { tools } = await mcpClient.listTools()

      // THEN: the server serves its tools with no provider behind it
      expect(mcpClient.findTool(tools, 'crm_contacts_list')).toBeDefined()

      // AND: calling one reads the table without any model being asked
      const result = await mcpClient.callTool('crm_contacts_list', { limit: 5 })
      expect(result.isError).not.toBe(true)
      expect(await ai.getRequests()).toHaveLength(0)
    }
  )

  // The server status is what the console reads to tell an operator AI clients
  // can connect at `<origin>/mcp`. It may say so only where /mcp answers.
  test(
    'APP-AI-MCP-CROSS-004: the MCP server status says enabled only where /mcp is served: with MCP_ENABLED=true on the stdio transport, or with MCP_SERVER_ENABLED=true alone, it answers 404 enabled false, as /mcp itself answers 404',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request }) => {
      const app = { name: 'crm', auth: MCP_AUTH }

      // GIVEN (control): the CRM with MCP on the default transport
      await startServerWithSchema(app, { env: { MCP_ENABLED: 'true' } })

      // THEN: /mcp is served and the status says enabled
      expect((await request.post('/mcp', { data: {} })).status()).not.toBe(404)
      const served = await request.get('/api/ai/mcp/server/status')
      expect(served.status()).toBe(200)
      expect(((await served.json()) as { enabled?: unknown }).enabled).toBe(true)

      // GIVEN: the CRM restarted with MCP_ENABLED=true on the stdio transport
      await startServerWithSchema(app, {
        env: { MCP_ENABLED: 'true', MCP_TRANSPORT: 'stdio' },
      })

      // WHEN: an operator's console reads the server status
      expect((await request.post('/mcp', { data: {} })).status()).toBe(404)
      const stdio = await request.get('/api/ai/mcp/server/status')

      // THEN: it answers 404 enabled false, as /mcp does
      expect(stdio.status()).toBe(404)
      expect(((await stdio.json()) as { enabled?: unknown }).enabled).toBe(false)

      // GIVEN: the CRM restarted with only MCP_SERVER_ENABLED=true, which mounts nothing
      await startServerWithSchema(app, { env: { MCP_SERVER_ENABLED: 'true' } })

      // WHEN: the status is read
      expect((await request.post('/mcp', { data: {} })).status()).toBe(404)
      const alias = await request.get('/api/ai/mcp/server/status')

      // THEN: it answers 404 enabled false too
      expect(alias.status()).toBe(404)
      expect(((await alias.json()) as { enabled?: unknown }).enabled).toBe(false)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-MCP-CROSS-REGRESSION: cross-cutting MCP configuration workflow',
    { tag: ['@regression', '@domain:ai'] },
    async ({
      startServerWithSchema,
      request,
      ai,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: A basic server configuration
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      await test.step('APP-AI-MCP-CROSS-001: MCP disabled by default', async () => {
        const r = await request.get('/api/ai/mcp/server/status')
        expect(r.status()).toBeGreaterThanOrEqual(400)
        // AI should NOT be called when MCP is disabled
        expect(await ai.getRequests()).toHaveLength(0)
      })

      await test.step('APP-AI-MCP-CROSS-002: server and client independent', async () => {
        const r = await request.get('/api/ai/mcp/client/status')
        expect(r.status()).toBeGreaterThanOrEqual(400)
      })

      await test.step('APP-AI-MCP-CROSS-003: server mode requires no AI_PROVIDER', async () => {
        await startServerWithSchema(
          {
            name: 'crm',
            auth: MCP_AUTH,
            tables: [
              {
                name: 'contacts',
                fields: [{ name: 'name', type: 'single-line-text' }],
              },
            ],
          },
          { env: { MCP_ENABLED: 'true', AI_PROVIDER: '' } }
        )
        await createAuthenticatedAdmin()
        const key = await createApiKey({ name: 'mcp-desktop' })
        await mcpClient.connect('http', asApiKey(key.key))
        const { tools } = await mcpClient.listTools()
        expect(mcpClient.findTool(tools, 'crm_contacts_list')).toBeDefined()
        expect(await ai.getRequests()).toHaveLength(0)
      })

      await test.step('APP-AI-MCP-CROSS-004: server status says enabled only where /mcp is served', async () => {
        // The server of -003 serves /mcp on the default transport
        const served = await request.get('/api/ai/mcp/server/status')
        expect(served.status()).toBe(200)
        expect(((await served.json()) as { enabled?: unknown }).enabled).toBe(true)

        const app = { name: 'crm', auth: MCP_AUTH }
        await startServerWithSchema(app, { env: { MCP_ENABLED: 'true', MCP_TRANSPORT: 'stdio' } })
        expect((await request.post('/mcp', { data: {} })).status()).toBe(404)
        const stdio = await request.get('/api/ai/mcp/server/status')
        expect(stdio.status()).toBe(404)
        expect(((await stdio.json()) as { enabled?: unknown }).enabled).toBe(false)

        await startServerWithSchema(app, { env: { MCP_SERVER_ENABLED: 'true' } })
        expect((await request.post('/mcp', { data: {} })).status()).toBe(404)
        const alias = await request.get('/api/ai/mcp/server/status')
        expect(alias.status()).toBe(404)
        expect(((await alias.json()) as { enabled?: unknown }).enabled).toBe(false)
      })
    }
  )
})
