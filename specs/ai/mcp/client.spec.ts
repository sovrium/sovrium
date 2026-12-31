/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import {
  COMPANY_LOOKUP_TOOL,
  CRM_NOTE_TOOL,
  FILINGS_SEARCH_TOOL,
  startFakeMcpServer,
  type FakeMcpServer,
} from '@/specs/fixtures/mcp-fake-server'
import type { AppEncoded } from '@/domain/models/app'
import type { AiTestRequest } from '@/specs/fixtures/ai'
import type { APIRequestContext } from '@playwright/test'

// Stays on the spawned server: an environment variable it sets per boot (office, storage, pause or provider) does not reach the in-process server's module state.

/**
 * E2E Tests for MCP Client (Agents Use External MCP Tools)
 *
 * Source: docs/user-stories/as-developer/ai/mcp/client.md
 *
 * ── What these tests observe ──────────────────────────────────────────────
 *
 * Every test runs against `startFakeMcpServer` — a real Streamable HTTP MCP server that RECORDS
 * what it receives — and asserts what crossed the wire: the handshake, discovery, credentials,
 * the unreachable / refused / redirect states, which tools each agent is offered, and the
 * `tools/call` the agent runtime sends when the model calls one — its result fed back, a writing
 * tool held for approval, a slow one abandoned at the timeout.
 *
 * ── The contract these tests pin ─────────────────────────────────────────────
 *
 * - Servers are operator configuration, named: `MCP_CLIENT_SERVERS` holds
 *   `name=url` entries, and each server's auth variables are keyed by its
 *   name (`MCP_AUTH_TOKEN_REGISTRY`), so reordering the list never re-points a
 *   credential.
 * - An agent reaches only the servers its `mcp.servers` names; none by default.
 * - The model sees an external tool as `<server>__<tool>`.
 * - A tool the server does not annotate `readOnlyHint: true` runs only after a
 *   human approves it.
 */

/** The name the model is given for an external tool. */
const modelToolName = (server: string, tool: string): string => `${server}__${tool}`

/** The function names one provider request advertised. */
const advertisedToolNames = (request: AiTestRequest | undefined): readonly string[] =>
  ((request?.tools ?? []) as readonly { name?: string; function?: { name?: string } }[]).map(
    (tool) => tool.function?.name ?? tool.name ?? ''
  )

/**
 * The tools of one provider request other than the built-in `ask_user`, which a
 * chat turn with a signed-in person is always offered: what an agent's MCP
 * scope decides.
 */
const scopedToolNames = (request: AiTestRequest | undefined): readonly string[] =>
  advertisedToolNames(request).filter((name) => name !== 'ask_user')

/** The `tool`-role messages of one provider request. */
const toolMessages = (request: AiTestRequest | undefined): readonly string[] =>
  (request?.messages ?? []).filter((m) => m.role === 'tool').map((m) => m.content)

/** An app with auth and the given agents — the shape every agent test here boots. */
const appWithAgents = (
  agents: readonly {
    readonly name: string
    readonly systemPrompt: string
    readonly mcp?: {
      readonly servers?: readonly string[]
      readonly allowedTools?: readonly string[]
    }
  }[]
): AppEncoded => ({
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  agents: agents.map((agent) => ({ role: 'member', ...agent })),
})

/**
 * An app with auth and nothing else. The client status and tools routes are
 * admin reads (they name external servers and list their tools), so a test
 * that reads them boots an app with auth and signs in as an admin first.
 */
const operatorApp = () => ({
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
})

/** Poll the client status until the named server reaches `status`; return its entry. */
const expectServerStatus = async (
  request: APIRequestContext,
  name: string,
  status: string
): Promise<Record<string, unknown>> => {
  let server: Record<string, unknown> | undefined
  await expect
    .poll(
      async () => {
        const response = await request.get('/api/ai/mcp/client/status')
        if (response.status() !== 200) return undefined
        const body = (await response.json()) as { servers?: Record<string, unknown>[] }
        server = body.servers?.find((entry) => entry['name'] === name)
        return server?.['status']
      },
      { timeout: 10_000 }
    )
    .toBe(status)
  return server ?? {}
}

/** Stop every fake server a test started, whatever the test's outcome. */
const closeAll = async (servers: readonly FakeMcpServer[]): Promise<void> => {
  await Promise.all(servers.map((server) => server.close()))
}

test.describe('US-AI-MCP-CLIENT: Agents Use External MCP Tools', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-MCP-CLIENT-001: At startup the platform opens an MCP session with each declared server (initialize, then tools/list) and reports it connected',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: A company registry served over MCP, declared by the operator as `registry`
      const registry = await startFakeMcpServer({
        serverName: 'company-registry',
        tools: [COMPANY_LOOKUP_TOOL, FILINGS_SEARCH_TOOL],
      })
      try {
        // WHEN: The app boots with that server declared
        await startServerWithSchema(operatorApp(), {
          env: { MCP_CLIENT_SERVERS: `registry=${registry.url}` },
        })
        await createAuthenticatedAdmin({ email: 'ops1@test.example' })

        // THEN: The status route reports the server connected, with the tool count it listed
        const status = await expectServerStatus(request, 'registry', 'connected')
        expect(status['url']).toBe(registry.url)
        expect(status['toolCount']).toBe(2)

        // AND: The server received the handshake in protocol order
        expect(registry.methods().slice(0, 3)).toEqual([
          'initialize',
          'notifications/initialized',
          'tools/list',
        ])
        const initialize = registry.requests().find((r) => r.method === 'initialize')
        expect(typeof initialize?.params?.['protocolVersion']).toBe('string')
        expect(initialize?.params?.['clientInfo']).toMatchObject({ name: expect.any(String) })
      } finally {
        await closeAll([registry])
      }
    }
  )

  test(
    'APP-AI-MCP-CLIENT-002: The tool catalogue is exactly what each server returned from tools/list',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: A registry server listing two tools
      const registry = await startFakeMcpServer({
        tools: [COMPANY_LOOKUP_TOOL, FILINGS_SEARCH_TOOL],
      })
      try {
        await startServerWithSchema(operatorApp(), {
          env: { MCP_CLIENT_SERVERS: `registry=${registry.url}` },
        })
        await createAuthenticatedAdmin({ email: 'ops2@test.example' })
        await expectServerStatus(request, 'registry', 'connected')

        // WHEN: Reading the discovered catalogue
        const response = await request.get('/api/ai/mcp/client/tools')

        // THEN: It lists the server's tools, with their descriptions and argument schemas…
        expect(response.status()).toBe(200)
        const body = (await response.json()) as { tools: Record<string, unknown>[] }
        expect(body.tools).toEqual([
          {
            server: 'registry',
            name: 'lookup_company',
            description: COMPANY_LOOKUP_TOOL.description,
            inputSchema: COMPANY_LOOKUP_TOOL.inputSchema,
          },
          {
            server: 'registry',
            name: 'search_filings',
            description: FILINGS_SEARCH_TOOL.description,
            inputSchema: FILINGS_SEARCH_TOOL.inputSchema,
          },
        ])

        // …and nothing the server did not list
        const names = body.tools.map((tool) => tool['name'])
        expect(names).not.toContain('web-search')
        expect(names).not.toContain('document-fetch')
      } finally {
        await closeAll([registry])
      }
    }
  )

  test(
    "APP-AI-MCP-CLIENT-003: An agent's tool call reaches the server as tools/call with the model's arguments, and the tool's result reaches the reply",
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: A research agent allowed to reach the registry
      const registry = await startFakeMcpServer({ tools: [COMPANY_LOOKUP_TOOL] })
      try {
        await startServerWithSchema(
          appWithAgents([
            {
              name: 'research-agent',
              systemPrompt: 'You research French companies using the public registry.',
              mcp: { servers: ['registry'] },
            },
          ]),
          { env: { MCP_CLIENT_SERVERS: `registry=${registry.url}` } }
        )
        await createAuthenticatedUser({
          email: 'u@test.example',
          password: 'Pass123!',
          name: 'User',
        })

        // The model answers the question with a tool call, then — once it has
        // read the tool's result — with prose. The second seed matches only
        // the registry's own words, so it is reached only if the result was
        // fed back to the model.
        await ai.seedToolCallResponse(
          '852379142',
          [
            {
              name: modelToolName('registry', 'lookup_company'),
              arguments: { siren: '852379142' },
            },
          ],
          { once: true }
        )
        await ai.seedResponse(
          'Atelier Lumen SAS, Lyon',
          'SIREN 852379142 is Atelier Lumen SAS, a 14-person design studio in Lyon founded in 2019.'
        )

        // WHEN: A user asks the agent about the company
        const response = await request.post('/api/agents/research-agent/chat', {
          data: { message: 'Who is behind SIREN 852379142?', sessionId: 'mcp_client003' },
        })

        // THEN: The server received the call, with the model's arguments
        expect(response.status()).toBe(200)
        expect(registry.toolCalls()).toEqual([
          { name: 'lookup_company', arguments: { siren: '852379142' } },
        ])

        // AND: The tool's result went back to the model…
        const requests = await ai.getChatRequests()
        expect(requests.length).toBeGreaterThanOrEqual(2)
        expect(toolMessages(requests.at(-1)).join('\n')).toContain(
          'Atelier Lumen SAS, Lyon, founded 2019, 14 employees'
        )

        // …and the reply is the answer the model gave from it
        const body = await response.json()
        expect(body.reply).toBe(
          'SIREN 852379142 is Atelier Lumen SAS, a 14-person design studio in Lyon founded in 2019.'
        )
      } finally {
        await closeAll([registry])
      }
    }
  )

  test(
    "APP-AI-MCP-CLIENT-004: An agent's mcp.allowedTools limits which of a server's tools it is offered and may call",
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: A registry listing two tools, and an agent allowed only the lookup
      const registry = await startFakeMcpServer({
        tools: [COMPANY_LOOKUP_TOOL, FILINGS_SEARCH_TOOL],
      })
      try {
        await startServerWithSchema(
          appWithAgents([
            {
              name: 'lookup-agent',
              systemPrompt: 'You identify companies. You never read their accounts.',
              mcp: { servers: ['registry'], allowedTools: ['lookup_company'] },
            },
          ]),
          { env: { MCP_CLIENT_SERVERS: `registry=${registry.url}` } }
        )
        await createAuthenticatedUser({
          email: 'u@test.example',
          password: 'Pass123!',
          name: 'User',
        })

        // The model asks for the tool it was NOT offered
        await ai.seedToolCallResponse(
          'revenue',
          [
            {
              name: modelToolName('registry', 'search_filings'),
              arguments: { siren: '852379142', year: 2025 },
            },
          ],
          { once: true }
        )
        await ai.seedResponse('search_filings', 'I cannot read company accounts.')

        // WHEN: A user asks for something only the withheld tool answers
        const response = await request.post('/api/agents/lookup-agent/chat', {
          data: { message: 'What was the 2025 revenue of 852379142?', sessionId: 'mcp_client004' },
        })

        // THEN: Only the allowed tool was offered to the model
        expect(response.status()).toBe(200)
        const first = (await ai.getChatRequests())[0]
        expect(scopedToolNames(first)).toEqual([modelToolName('registry', 'lookup_company')])

        // AND: The withheld tool never reached the server, though the server is connected
        expect(registry.methods()).toContain('tools/list')
        expect(registry.toolCalls()).toEqual([])
      } finally {
        await closeAll([registry])
      }
    }
  )

  test(
    "APP-AI-MCP-CLIENT-005: Without mcp.allowedTools an agent is offered every tool of the servers it names, with each tool's own argument schema",
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: An agent naming the registry and no tool allowlist
      const registry = await startFakeMcpServer({
        tools: [COMPANY_LOOKUP_TOOL, FILINGS_SEARCH_TOOL],
      })
      try {
        await startServerWithSchema(
          appWithAgents([
            {
              name: 'analyst-agent',
              systemPrompt: 'You analyse French companies.',
              mcp: { servers: ['registry'] },
            },
          ]),
          { env: { MCP_CLIENT_SERVERS: `registry=${registry.url}` } }
        )
        await createAuthenticatedUser({
          email: 'u@test.example',
          password: 'Pass123!',
          name: 'User',
        })
        await ai.seedResponse('Atelier Lumen', 'Which company do you mean?')

        // WHEN: A user chats with the agent
        const response = await request.post('/api/agents/analyst-agent/chat', {
          data: { message: 'Tell me about Atelier Lumen', sessionId: 'mcp_client005' },
        })

        // THEN: Both registry tools were offered, each with the schema the server listed
        expect(response.status()).toBe(200)
        const first = (await ai.getChatRequests())[0]
        expect([...scopedToolNames(first)].sort()).toEqual([
          modelToolName('registry', 'lookup_company'),
          modelToolName('registry', 'search_filings'),
        ])
        const lookup = (
          (first?.tools ?? []) as readonly {
            function?: { name?: string; parameters?: unknown }
          }[]
        ).find((tool) => tool.function?.name === modelToolName('registry', 'lookup_company'))
        expect(lookup?.function?.parameters).toEqual(COMPANY_LOOKUP_TOOL.inputSchema)
      } finally {
        await closeAll([registry])
      }
    }
  )

  test(
    'APP-AI-MCP-CLIENT-006: A bearer token declared for a server is sent on every request to it',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: The registry declared with a bearer token keyed by its name
      const registry = await startFakeMcpServer({ tools: [COMPANY_LOOKUP_TOOL] })
      try {
        await startServerWithSchema(operatorApp(), {
          env: {
            MCP_CLIENT_SERVERS: `registry=${registry.url}`,
            MCP_AUTH_TYPE_REGISTRY: 'bearer',
            MCP_AUTH_TOKEN_REGISTRY: 'reg-svc-4f7c2a9e1b',
          },
        })
        await createAuthenticatedAdmin({ email: 'ops3@test.example' })

        // WHEN: The platform has opened its session with the server
        const status = await expectServerStatus(request, 'registry', 'connected')

        // THEN: Every request the server received carried the token
        expect(status['authType']).toBe('bearer')
        const received = registry.requests().filter((r) => r.path === '/mcp')
        expect(received.length).toBeGreaterThanOrEqual(3)
        for (const entry of received) {
          expect(entry.headers['authorization']).toBe('Bearer reg-svc-4f7c2a9e1b')
        }
      } finally {
        await closeAll([registry])
      }
    }
  )

  test(
    'APP-AI-MCP-CLIENT-007: A custom-header credential declared for a server is sent in that header, and no Authorization header is sent',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: The registry declared with an API key in X-Api-Key
      const registry = await startFakeMcpServer({ tools: [COMPANY_LOOKUP_TOOL] })
      try {
        await startServerWithSchema(operatorApp(), {
          env: {
            MCP_CLIENT_SERVERS: `registry=${registry.url}`,
            MCP_AUTH_TYPE_REGISTRY: 'header',
            MCP_AUTH_HEADER_REGISTRY: 'X-Api-Key',
            MCP_AUTH_TOKEN_REGISTRY: 'reg-key-93d1e0c4',
          },
        })
        await createAuthenticatedAdmin({ email: 'ops4@test.example' })

        // WHEN: The platform has opened its session with the server
        const status = await expectServerStatus(request, 'registry', 'connected')

        // THEN: Every request carried the key in the declared header, and nothing else
        expect(status['authType']).toBe('header')
        expect(status['headerName']).toBe('X-Api-Key')
        const received = registry.requests().filter((r) => r.path === '/mcp')
        expect(received.length).toBeGreaterThanOrEqual(3)
        for (const entry of received) {
          expect(entry.headers['x-api-key']).toBe('reg-key-93d1e0c4')
          expect(entry.headers['authorization']).toBeUndefined()
        }
      } finally {
        await closeAll([registry])
      }
    }
  )

  test(
    'APP-AI-MCP-CLIENT-008: A server credential is never echoed — not by the status or tools routes, not in a reply, not to the model',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai }) => {
      // GIVEN: An agent using a token-protected registry
      const registry = await startFakeMcpServer({ tools: [COMPANY_LOOKUP_TOOL] })
      const token = 'reg-svc-secret-6b2e9f'
      try {
        await startServerWithSchema(
          appWithAgents([
            {
              name: 'research-agent',
              systemPrompt: 'You research French companies.',
              mcp: { servers: ['registry'] },
            },
          ]),
          {
            env: {
              MCP_CLIENT_SERVERS: `registry=${registry.url}`,
              MCP_AUTH_TYPE_REGISTRY: 'bearer',
              MCP_AUTH_TOKEN_REGISTRY: token,
            },
          }
        )
        await createAuthenticatedAdmin({
          email: 'admin@test.example',
          password: 'AdminPass123!',
          name: 'Admin',
        })
        await ai.seedToolCallResponse(
          '852379142',
          [
            {
              name: modelToolName('registry', 'lookup_company'),
              arguments: { siren: '852379142' },
            },
          ],
          { once: true }
        )
        await ai.seedResponse('Atelier Lumen SAS, Lyon', 'It is Atelier Lumen SAS, in Lyon.')

        // WHEN: A turn uses the tool, and the operator reads both routes
        const chat = await request.post('/api/agents/research-agent/chat', {
          data: { message: 'Look up SIREN 852379142', sessionId: 'mcp_client008' },
        })
        const status = await request.get('/api/ai/mcp/client/status')
        const tools = await request.get('/api/ai/mcp/client/tools')

        // THEN: The token did its job — the server received it on the tool call…
        const call = registry.requests().find((r) => r.method === 'tools/call')
        expect(call?.headers['authorization']).toBe(`Bearer ${token}`)

        // …and it appears in nothing the platform returned or sent the model
        expect(await chat.text()).not.toContain(token)
        expect(await status.text()).not.toContain(token)
        expect(await tools.text()).not.toContain(token)
        expect(JSON.stringify(await ai.getRequests())).not.toContain(token)
      } finally {
        await closeAll([registry])
      }
    }
  )

  test(
    'APP-AI-MCP-CLIENT-009: An unreachable server is reported unavailable, its tools are not offered, and the agent still answers',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai }) => {
      // GIVEN: A registry address with nothing listening (the server was stopped)
      const stopped = await startFakeMcpServer({ tools: [COMPANY_LOOKUP_TOOL] })
      const deadUrl = stopped.url
      await stopped.close()

      await startServerWithSchema(
        appWithAgents([
          {
            name: 'research-agent',
            systemPrompt: 'You research French companies.',
            mcp: { servers: ['registry'] },
          },
        ]),
        { env: { MCP_CLIENT_SERVERS: `registry=${deadUrl}`, MCP_CLIENT_TIMEOUT: '1000' } }
      )
      await createAuthenticatedAdmin({
        email: 'admin@test.example',
        password: 'AdminPass123!',
        name: 'Admin',
      })
      await ai.seedResponse('news', 'I cannot reach the registry right now; here is what I know.')

      // WHEN: The operator reads the status, and a user chats with the agent
      const status = await expectServerStatus(request, 'registry', 'unavailable')
      const response = await request.post('/api/agents/research-agent/chat', {
        data: { message: 'Any news about Atelier Lumen?', sessionId: 'mcp_client009' },
      })

      // THEN: The server is reported unavailable with a reason…
      expect(String(status['reason'] ?? '')).not.toBe('')

      // …the model was offered none of its tools…
      const first = (await ai.getChatRequests())[0]
      expect(scopedToolNames(first)).toEqual([])

      // …and the agent answered from the model
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.reply).toBe('I cannot reach the registry right now; here is what I know.')
    }
  )

  test(
    'APP-AI-MCP-CLIENT-010: With several declared servers, each tool call goes to the server that listed the tool',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai }) => {
      // GIVEN: Two servers — the registry (lookups) and a filings archive — and an agent naming both
      const registry = await startFakeMcpServer({ tools: [COMPANY_LOOKUP_TOOL] })
      const filings = await startFakeMcpServer({ tools: [FILINGS_SEARCH_TOOL] })
      try {
        await startServerWithSchema(
          appWithAgents([
            {
              name: 'analyst-agent',
              systemPrompt: 'You analyse French companies.',
              mcp: { servers: ['registry', 'filings'] },
            },
          ]),
          { env: { MCP_CLIENT_SERVERS: `registry=${registry.url},filings=${filings.url}` } }
        )
        await createAuthenticatedAdmin({
          email: 'admin@test.example',
          password: 'AdminPass123!',
          name: 'Admin',
        })
        await expectServerStatus(request, 'registry', 'connected')
        await expectServerStatus(request, 'filings', 'connected')
        await ai.seedToolCallResponse(
          'revenue',
          [
            {
              name: modelToolName('filings', 'search_filings'),
              arguments: { siren: '852379142', year: 2025 },
            },
          ],
          { once: true }
        )
        await ai.seedResponse('revenue 1.9 M EUR', 'Its 2025 revenue was 1.9 million euros.')

        // WHEN: The model calls the archive's tool
        const response = await request.post('/api/agents/analyst-agent/chat', {
          data: { message: 'What was the 2025 revenue of 852379142?', sessionId: 'mcp_client010' },
        })

        // THEN: The archive received it, and the registry received no tool call
        expect(response.status()).toBe(200)
        expect(filings.toolCalls()).toEqual([
          { name: 'search_filings', arguments: { siren: '852379142', year: 2025 } },
        ])
        expect(registry.toolCalls()).toEqual([])
        const body = await response.json()
        expect(body.reply).toBe('Its 2025 revenue was 1.9 million euros.')
      } finally {
        await closeAll([registry, filings])
      }
    }
  )

  test(
    'APP-AI-MCP-CLIENT-011: An agent reaches only the servers its mcp.servers names — an agent naming none is offered no external tool',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai }) => {
      // GIVEN: The registry is declared, one agent names it and another names nothing
      const registry = await startFakeMcpServer({ tools: [COMPANY_LOOKUP_TOOL] })
      try {
        await startServerWithSchema(
          appWithAgents([
            {
              name: 'research-agent',
              systemPrompt: 'You research French companies.',
              mcp: { servers: ['registry'] },
            },
            { name: 'support-agent', systemPrompt: 'You answer support questions.' },
          ]),
          { env: { MCP_CLIENT_SERVERS: `registry=${registry.url}` } }
        )
        await createAuthenticatedAdmin({
          email: 'admin@test.example',
          password: 'AdminPass123!',
          name: 'Admin',
        })
        await expectServerStatus(request, 'registry', 'connected')

        // The support agent's model tries the registry tool anyway
        await ai.seedToolCallResponse(
          'refund',
          [
            {
              name: modelToolName('registry', 'lookup_company'),
              arguments: { siren: '852379142' },
            },
          ],
          { once: true }
        )
        await ai.seedResponse('lookup_company', 'Refunds take five working days.')
        await ai.seedResponse('Atelier Lumen', 'Which company do you mean?')

        // WHEN: Each agent takes a turn
        await request.post('/api/agents/support-agent/chat', {
          data: { message: 'How long does a refund take?', sessionId: 'mcp_client011a' },
        })
        const supportRequest = (await ai.getChatRequests())[0]
        await request.post('/api/agents/research-agent/chat', {
          data: { message: 'Tell me about Atelier Lumen', sessionId: 'mcp_client011b' },
        })
        const researchRequests = await ai.getChatRequests()

        // THEN: Only the agent naming the registry was offered its tool
        expect(scopedToolNames(supportRequest)).toEqual([])
        // …while the built-in ask_user tool is offered to both, so the filter above
        // never hides its disappearance
        expect(advertisedToolNames(supportRequest)).toContain('ask_user')
        expect(scopedToolNames(researchRequests.at(-1))).toEqual([
          modelToolName('registry', 'lookup_company'),
        ])
        expect(advertisedToolNames(researchRequests.at(-1))).toContain('ask_user')

        // AND: The support agent's attempt never reached the server
        expect(registry.toolCalls()).toEqual([])
      } finally {
        await closeAll([registry])
      }
    }
  )

  test(
    'APP-AI-MCP-CLIENT-012: A server on a loopback or private address is refused before any request, unless the instance allows private outbound calls',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: A server on 127.0.0.1, on an instance that keeps the default outbound guard
      const registry = await startFakeMcpServer({ tools: [COMPANY_LOOKUP_TOOL] })
      try {
        await startServerWithSchema(operatorApp(), {
          env: {
            MCP_CLIENT_SERVERS: `registry=${registry.url}`,
            SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '',
          },
        })
        await createAuthenticatedAdmin({ email: 'ops5@test.example' })

        // WHEN: The platform evaluates the declared server
        const status = await expectServerStatus(request, 'registry', 'refused')

        // THEN: The refusal names the private address, and the server heard nothing
        expect(String(status['reason'])).toMatch(/private|loopback/i)
        expect(registry.requests()).toEqual([])
      } finally {
        await closeAll([registry])
      }
    }
  )

  test(
    'APP-AI-MCP-CLIENT-013: A redirect from an MCP server is never followed',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: A declared address that answers 307 towards another path
      const registry = await startFakeMcpServer({ tools: [COMPANY_LOOKUP_TOOL] })
      try {
        await startServerWithSchema(operatorApp(), {
          env: { MCP_CLIENT_SERVERS: `registry=${registry.redirectUrl}` },
        })
        await createAuthenticatedAdmin({ email: 'ops6@test.example' })

        // WHEN: The platform tries to open its session
        const status = await expectServerStatus(request, 'registry', 'error')

        // THEN: It dialled the declared address (positive control)…
        expect(registry.requests().filter((r) => r.path === '/redirect').length).toBeGreaterThan(0)
        // …did not follow the redirect…
        expect(registry.requests().filter((r) => r.path === '/mcp')).toEqual([])
        // …and says why
        expect(String(status['reason'])).toMatch(/redirect/i)
      } finally {
        await closeAll([registry])
      }
    }
  )

  test(
    'APP-AI-MCP-CLIENT-014: A tool the server does not mark read-only runs only after a human approves it',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai }) => {
      // GIVEN: An external CRM whose note tool writes (readOnlyHint: false)
      const crm = await startFakeMcpServer({ tools: [CRM_NOTE_TOOL] })
      try {
        await startServerWithSchema(
          appWithAgents([
            {
              name: 'sales-agent',
              systemPrompt: 'You keep the CRM up to date after customer calls.',
              mcp: { servers: ['crm'] },
            },
          ]),
          { env: { MCP_CLIENT_SERVERS: `crm=${crm.url}` } }
        )
        await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
        await ai.seedToolCallResponse(
          'Q4 quote',
          [
            {
              name: modelToolName('crm', 'add_crm_note'),
              arguments: { contactId: 'C-1042', note: 'Asked for the Q4 quote by Friday.' },
            },
          ],
          { once: true }
        )
        await ai.seedResponse('approval', 'The note is waiting for your approval.')

        // WHEN: The model asks to write the note
        const response = await request.post('/api/agents/sales-agent/chat', {
          data: {
            message: 'Log that C-1042 asked for the Q4 quote by Friday',
            sessionId: 'mcp_client014',
          },
        })

        // THEN: Nothing reached the CRM yet, and a pending approval names the tool
        expect(response.status()).toBe(200)
        expect(crm.methods()).toContain('tools/list')
        expect(crm.toolCalls()).toEqual([])
        const pending = await request.get('/api/agents/sales-agent/approvals?status=pending')
        expect(pending.status()).toBe(200)
        const { approvals } = (await pending.json()) as {
          approvals: { id: string; action: string; status: string }[]
        }
        expect(approvals).toHaveLength(1)
        expect(approvals[0]?.action).toBe(modelToolName('crm', 'add_crm_note'))

        // WHEN: A human approves it
        const approve = await request.post(
          `/api/agents/sales-agent/approvals/${approvals[0]?.id}/approve`
        )
        expect(approve.status()).toBe(200)

        // THEN: The CRM receives exactly the call the model asked for
        await expect.poll(() => crm.toolCalls().length, { timeout: 10_000 }).toBe(1)
        expect(crm.toolCalls()[0]).toEqual({
          name: 'add_crm_note',
          arguments: { contactId: 'C-1042', note: 'Asked for the Q4 quote by Friday.' },
        })
      } finally {
        await closeAll([crm])
      }
    }
  )

  test(
    'APP-AI-MCP-CLIENT-015: A tool call that outlasts MCP_CLIENT_TIMEOUT is abandoned, the model is told it timed out, and the agent still answers',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: A registry whose lookup takes 4 s, and a 1 s client timeout
      const registry = await startFakeMcpServer({
        tools: [{ ...COMPANY_LOOKUP_TOOL, delayMs: 4000 }],
      })
      try {
        await startServerWithSchema(
          appWithAgents([
            {
              name: 'research-agent',
              systemPrompt: 'You research French companies.',
              mcp: { servers: ['registry'] },
            },
          ]),
          { env: { MCP_CLIENT_SERVERS: `registry=${registry.url}`, MCP_CLIENT_TIMEOUT: '1000' } }
        )
        await createAuthenticatedUser({
          email: 'u@test.example',
          password: 'Pass123!',
          name: 'User',
        })
        await ai.seedToolCallResponse(
          '852379142',
          [
            {
              name: modelToolName('registry', 'lookup_company'),
              arguments: { siren: '852379142' },
            },
          ],
          { once: true }
        )
        await ai.seedResponse('timed out', 'The registry did not answer in time; please retry.')

        // WHEN: The model calls the slow tool
        const startedAt = Date.now()
        const response = await request.post('/api/agents/research-agent/chat', {
          data: { message: 'Who is behind SIREN 852379142?', sessionId: 'mcp_client015' },
        })

        // THEN: The call did reach the server (positive control)…
        expect(registry.toolCalls()).toHaveLength(1)
        // …the turn did not wait for it…
        expect(Date.now() - startedAt).toBeLessThan(4000)
        // …the model was told the tool timed out…
        const requests = await ai.getChatRequests()
        expect(toolMessages(requests.at(-1)).join('\n')).toMatch(/timed out/i)
        // …and the agent answered
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.reply).toBe('The registry did not answer in time; please retry.')
      } finally {
        await closeAll([registry])
      }
    }
  )

  test(
    'APP-AI-MCP-CLIENT-016: With no server declared, client mode is off — both client routes answer 404 with enabled false',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: An app whose operator declared no external MCP server
      await startServerWithSchema(operatorApp(), { env: { MCP_CLIENT_SERVERS: '' } })
      await createAuthenticatedAdmin({ email: 'ops7@test.example' })

      // WHEN: Reading the client status and the tool catalogue
      const status = await request.get('/api/ai/mcp/client/status')
      const tools = await request.get('/api/ai/mcp/client/tools')

      // THEN: Both say "disabled" — distinguishable from a route that does not exist
      expect(status.status()).toBe(404)
      expect(await status.json()).toMatchObject({ enabled: false })
      expect(tools.status()).toBe(404)
      expect(await tools.json()).toMatchObject({ enabled: false })
    }
  )

  test(
    'APP-AI-MCP-CLIENT-017: With auth, only an admin reads the client status and tools; an anonymous caller or a member gets the 404 of an unknown route',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signOut,
      request,
    }) => {
      // GIVEN: An app with auth and a declared company registry
      const registry = await startFakeMcpServer({ tools: [COMPANY_LOOKUP_TOOL] })
      try {
        await startServerWithSchema(operatorApp(), {
          env: { MCP_CLIENT_SERVERS: `registry=${registry.url}` },
        })

        // WHEN: An admin reads both routes
        await createAuthenticatedAdmin({ email: 'ops-admin@test.example' })
        // THEN: The admin sees the server and its tools (positive control)
        await expectServerStatus(request, 'registry', 'connected')
        expect((await request.get('/api/ai/mcp/client/tools')).status()).toBe(200)

        // WHEN: A member reads them, then an anonymous caller does
        const unknownRoute = async () => request.get('/api/ai/mcp/client/does-not-exist')
        await createAuthenticatedMember({ email: 'ops-member@test.example' })
        const memberUnknown = await unknownRoute()
        const memberStatus = await request.get('/api/ai/mcp/client/status')
        const memberTools = await request.get('/api/ai/mcp/client/tools')
        await signOut()
        const anonUnknown = await unknownRoute()
        const anonStatus = await request.get('/api/ai/mcp/client/status')
        const anonTools = await request.get('/api/ai/mcp/client/tools')

        // THEN: Each gets exactly what an unknown route answers, and nothing names the server
        for (const [response, unknown] of [
          [memberStatus, memberUnknown],
          [memberTools, memberUnknown],
          [anonStatus, anonUnknown],
          [anonTools, anonUnknown],
        ] as const) {
          expect(response.status()).toBe(404)
          const body = await response.text()
          expect(body).toBe(await unknown.text())
          expect(body).not.toContain(registry.url)
          expect(body).not.toContain('lookup_company')
        }
      } finally {
        await closeAll([registry])
      }
    }
  )

  test(
    'APP-AI-MCP-CLIENT-018: Without auth, nobody reads the client status and tools: both answer the 404 of an unknown route',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: An app with no auth and a declared company registry
      const registry = await startFakeMcpServer({ tools: [COMPANY_LOOKUP_TOOL] })
      try {
        await startServerWithSchema(
          { name: 'test-app' },
          { env: { MCP_CLIENT_SERVERS: `registry=${registry.url}` } }
        )
        // The registry was reached, so there is something to hide (positive control)
        await expect.poll(() => registry.methods().includes('tools/list')).toBe(true)

        // WHEN: Anyone reads the two routes
        const unknown = await request.get('/api/ai/mcp/client/does-not-exist')
        const status = await request.get('/api/ai/mcp/client/status')
        const tools = await request.get('/api/ai/mcp/client/tools')

        // THEN: Both answer exactly as an unknown route does, and name nothing
        for (const response of [status, tools]) {
          expect(response.status()).toBe(404)
          const body = await response.text()
          expect(body).toBe(await unknown.text())
          expect(body).not.toContain(registry.url)
          expect(body).not.toContain('lookup_company')
        }
      } finally {
        await closeAll([registry])
      }
    }
  )

  test(
    'APP-AI-MCP-CLIENT-019: An agent naming an MCP server the environment does not declare starts without that server, is offered none of its tools and still answers, the start writes one warning naming the agent, the server and MCP_CLIENT_SERVERS, and the client status lists the server as undeclared',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai, serverOutput }) => {
      // GIVEN: the registry is declared; the filings agent also names "filings", which is not
      const registry = await startFakeMcpServer({ tools: [COMPANY_LOOKUP_TOOL] })
      try {
        await startServerWithSchema(
          appWithAgents([
            {
              name: 'filings-agent',
              systemPrompt: 'You read company filings.',
              mcp: { servers: ['registry', 'filings'] },
            },
          ]),
          { env: { MCP_CLIENT_SERVERS: `registry=${registry.url}` }, mode: 'spawn' }
        )

        // THEN: the app is up, and the start names the missing server once
        expect((await request.get('/api/health')).status()).toBe(200)
        const warnings = serverOutput()
          .split('\n')
          .filter(
            (line) =>
              line.includes('filings-agent') &&
              line.includes('"filings"') &&
              line.includes('MCP_CLIENT_SERVERS')
          )
        expect(warnings).toHaveLength(1)

        // WHEN: the agent takes a turn
        await createAuthenticatedAdmin({
          email: 'admin@test.example',
          password: 'AdminPass123!',
          name: 'Admin',
        })
        await expectServerStatus(request, 'registry', 'connected')

        // AND: the operator's client status lists the missing server as undeclared, with the agent naming it
        const missing = await expectServerStatus(request, 'filings', 'undeclared')
        expect(JSON.stringify(missing)).toContain('filings-agent')
        expect(missing['url']).toBeUndefined()

        await ai.seedResponse('Atelier Lumen', 'Which filing do you mean?')
        const turn = await request.post('/api/agents/filings-agent/chat', {
          data: { message: 'Read the filings of Atelier Lumen', sessionId: 'mcp_client019' },
        })

        // THEN: it answers, offered the declared server's tool and nothing of the other
        expect(turn.status()).toBe(200)
        expect(scopedToolNames((await ai.getChatRequests()).at(-1))).toEqual([
          modelToolName('registry', 'lookup_company'),
        ])
      } finally {
        await closeAll([registry])
      }
    }
  )

  test(
    'APP-AI-MCP-CLIENT-020: A tool call naming a server the environment does not declare is answered to the model as unavailable, naming the server, and nothing is sent to any server',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai }) => {
      // GIVEN: the filings agent names the declared registry and the undeclared "filings"
      const registry = await startFakeMcpServer({ tools: [COMPANY_LOOKUP_TOOL] })
      try {
        await startServerWithSchema(
          appWithAgents([
            {
              name: 'filings-agent',
              systemPrompt: 'You read company filings.',
              mcp: { servers: ['registry', 'filings'] },
            },
          ]),
          { env: { MCP_CLIENT_SERVERS: `registry=${registry.url}` } }
        )
        await createAuthenticatedAdmin({
          email: 'admin@test.example',
          password: 'AdminPass123!',
          name: 'Admin',
        })

        // WHEN: its model calls a tool of the undeclared server
        await ai.seedToolCallResponse(
          'annual accounts',
          [
            {
              name: modelToolName('filings', 'annual_accounts'),
              arguments: { siren: '852379142' },
            },
          ],
          { once: true }
        )
        await ai.seedResponse('annual_accounts', 'The filings server is not available here.')
        const turn = await request.post('/api/agents/filings-agent/chat', {
          data: {
            message: 'Fetch the annual accounts of Atelier Lumen',
            sessionId: 'mcp_client020',
          },
        })

        // THEN: the model is told the server is not declared, by name, and the agent answers
        expect(turn.status()).toBe(200)
        const told = toolMessages((await ai.getChatRequests()).at(-1)).join('\n')
        expect(told).toContain('filings')
        expect(told).toMatch(/not declared|unavailable/i)

        // AND: nothing reached any server
        expect(registry.toolCalls()).toEqual([])
      } finally {
        await closeAll([registry])
      }
    }
  )

  test(
    'APP-AI-MCP-CLIENT-021: validating a config whose agent names a server the environment does not declare passes with one warning naming the agent, the server and MCP_CLIENT_SERVERS',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: a config whose agent names "filings", in an environment declaring only the registry
      const configPath = await createTempConfigFile(
        JSON.stringify(
          appWithAgents([
            {
              name: 'filings-agent',
              systemPrompt: 'You read company filings.',
              mcp: { servers: ['filings'] },
            },
          ])
        ),
        'json'
      )
      try {
        // WHEN: the operator validates it
        const result = await captureCliCommand('validate', [configPath], {
          env: { MCP_CLIENT_SERVERS: 'registry=https://registry.example.com/mcp' },
        })

        // THEN: it passes, and says which server the agent will start without
        expect(result.exitCode).toBe(0)
        const output = `${result.stdout}\n${result.stderr}`
        expect(output).toContain('filings-agent')
        expect(output).toContain('"filings"')
        expect(output).toContain('MCP_CLIENT_SERVERS')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'APP-AI-MCP-CLIENT-022: With no server declared, an admin reads the client status as 200 with client mode off and each server an agent names listed as undeclared, with its agents and no address, while the tool catalogue still answers 404',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: no server declared, and an agent that names "filings"
      await startServerWithSchema(
        appWithAgents([
          {
            name: 'filings-agent',
            systemPrompt: 'You read company filings.',
            mcp: { servers: ['filings'] },
          },
        ]),
        { env: { MCP_CLIENT_SERVERS: '' } }
      )
      await createAuthenticatedAdmin({ email: 'ops22@test.example' })

      // WHEN: the admin reads the client status and the tool catalogue
      const status = await request.get('/api/ai/mcp/client/status')
      const tools = await request.get('/api/ai/mcp/client/tools')

      // THEN: the status says client mode is off and lists the server the agent waits for
      expect(status.status()).toBe(200)
      const body = (await status.json()) as {
        readonly enabled: boolean
        readonly servers: readonly Record<string, unknown>[]
      }
      expect(body.enabled).toBe(false)
      expect(body.servers).toHaveLength(1)
      expect(body.servers[0]).toMatchObject({
        name: 'filings',
        status: 'undeclared',
        agents: ['filings-agent'],
      })
      expect(body.servers[0]?.['url']).toBeUndefined()

      // AND: there is no catalogue to read
      expect(tools.status()).toBe(404)
      expect(await tools.json()).toMatchObject({ enabled: false })
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-MCP-CLIENT-REGRESSION: an operator declares external MCP servers, sees their real state, and each agent is offered only the tools of the servers it names',
    { tag: ['@regression', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signOut,
      request,
      ai,
      serverOutput,
    }) => {
      // GIVEN: An app with no external MCP server declared
      await startServerWithSchema(operatorApp(), { env: { MCP_CLIENT_SERVERS: '' } })
      await createAuthenticatedAdmin({ email: 'ops8@test.example' })

      await test.step('APP-AI-MCP-CLIENT-016: both client routes answer 404 with enabled false', async () => {
        const status = await request.get('/api/ai/mcp/client/status')
        expect(status.status()).toBe(404)
        expect(await status.json()).toMatchObject({ enabled: false })
        const tools = await request.get('/api/ai/mcp/client/tools')
        expect(tools.status()).toBe(404)
        expect(await tools.json()).toMatchObject({ enabled: false })
      })

      // GIVEN: A token-protected registry, a header-keyed filings archive and a
      // writing CRM, and agents naming different subsets of them
      const registry = await startFakeMcpServer({
        tools: [COMPANY_LOOKUP_TOOL, FILINGS_SEARCH_TOOL],
      })
      const filings = await startFakeMcpServer({ tools: [FILINGS_SEARCH_TOOL] })
      const crm = await startFakeMcpServer({ tools: [CRM_NOTE_TOOL] })
      const token = 'reg-svc-regression-71ac'
      try {
        await startServerWithSchema(
          appWithAgents([
            {
              name: 'lookup-agent',
              systemPrompt: 'You identify companies.',
              mcp: { servers: ['registry'], allowedTools: ['lookup_company'] },
            },
            {
              name: 'analyst-agent',
              systemPrompt: 'You analyse French companies.',
              mcp: { servers: ['registry', 'filings'] },
            },
            {
              name: 'sales-agent',
              systemPrompt: 'You keep the CRM up to date.',
              mcp: { servers: ['crm'] },
            },
            { name: 'support-agent', systemPrompt: 'You answer support questions.' },
          ]),
          {
            env: {
              MCP_CLIENT_SERVERS: `registry=${registry.url},filings=${filings.url},crm=${crm.url}`,
              MCP_AUTH_TYPE_REGISTRY: 'bearer',
              MCP_AUTH_TOKEN_REGISTRY: token,
              MCP_AUTH_TYPE_FILINGS: 'header',
              MCP_AUTH_HEADER_FILINGS: 'X-Api-Key',
              MCP_AUTH_TOKEN_FILINGS: 'filings-key-2d8e',
            },
          }
        )
        await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })

        await test.step('APP-AI-MCP-CLIENT-001: opens a session with each declared server', async () => {
          const status = await expectServerStatus(request, 'registry', 'connected')
          expect(status['toolCount']).toBe(2)
          await expectServerStatus(request, 'filings', 'connected')
          await expectServerStatus(request, 'crm', 'connected')
          expect(registry.methods().slice(0, 3)).toEqual([
            'initialize',
            'notifications/initialized',
            'tools/list',
          ])
        })

        await test.step('APP-AI-MCP-CLIENT-002: the catalogue is what the servers listed', async () => {
          const body = (await (await request.get('/api/ai/mcp/client/tools')).json()) as {
            tools: { server: string; name: string }[]
          }
          expect(body.tools.map((t) => `${t.server}/${t.name}`).sort()).toEqual([
            'crm/add_crm_note',
            'filings/search_filings',
            'registry/lookup_company',
            'registry/search_filings',
          ])
        })

        await test.step('APP-AI-MCP-CLIENT-006: the bearer token reaches the registry', async () => {
          const received = registry.requests().filter((r) => r.path === '/mcp')
          expect(received.length).toBeGreaterThanOrEqual(3)
          for (const entry of received) {
            expect(entry.headers['authorization']).toBe(`Bearer ${token}`)
          }
        })

        await test.step('APP-AI-MCP-CLIENT-007: the header credential reaches the archive', async () => {
          const received = filings.requests().filter((r) => r.path === '/mcp')
          expect(received.length).toBeGreaterThanOrEqual(3)
          for (const entry of received) {
            expect(entry.headers['x-api-key']).toBe('filings-key-2d8e')
            expect(entry.headers['authorization']).toBeUndefined()
          }
        })

        await test.step('APP-AI-MCP-CLIENT-003: a tool call runs and its result reaches the reply', async () => {
          await ai.seedToolCallResponse(
            '852379142',
            [
              {
                name: modelToolName('registry', 'lookup_company'),
                arguments: { siren: '852379142' },
              },
            ],
            { once: true }
          )
          await ai.seedResponse('Atelier Lumen SAS, Lyon', 'It is Atelier Lumen SAS, in Lyon.', {
            once: true,
          })
          const response = await request.post('/api/agents/lookup-agent/chat', {
            data: { message: 'Who is behind SIREN 852379142?', sessionId: 'reg_mcp003' },
          })
          expect(registry.toolCalls()).toEqual([
            { name: 'lookup_company', arguments: { siren: '852379142' } },
          ])
          expect((await response.json()).reply).toBe('It is Atelier Lumen SAS, in Lyon.')
        })

        await test.step('APP-AI-MCP-CLIENT-004: an allowlist withholds the other tools', async () => {
          const requests = await ai.getChatRequests()
          expect(scopedToolNames(requests[0])).toEqual([
            modelToolName('registry', 'lookup_company'),
          ])
        })

        await test.step('APP-AI-MCP-CLIENT-005: no allowlist offers every tool of the named servers', async () => {
          await ai.clearRequests()
          await ai.seedResponse('Tell me about', 'Which company do you mean?', { once: true })
          await request.post('/api/agents/analyst-agent/chat', {
            data: { message: 'Tell me about a company', sessionId: 'reg_mcp005' },
          })
          const first = (await ai.getChatRequests())[0]
          expect([...scopedToolNames(first)].sort()).toEqual([
            modelToolName('filings', 'search_filings'),
            modelToolName('registry', 'lookup_company'),
            modelToolName('registry', 'search_filings'),
          ])
        })

        await test.step('APP-AI-MCP-CLIENT-010: a call goes to the server that listed the tool', async () => {
          await ai.seedToolCallResponse(
            '2025 revenue',
            [
              {
                name: modelToolName('filings', 'search_filings'),
                arguments: { siren: '852379142', year: 2025 },
              },
            ],
            { once: true }
          )
          await ai.seedResponse('revenue 1.9 M EUR', 'Its 2025 revenue was 1.9 million euros.', {
            once: true,
          })
          await request.post('/api/agents/analyst-agent/chat', {
            data: { message: 'What was the 2025 revenue of 852379142?', sessionId: 'reg_mcp010' },
          })
          expect(filings.toolCalls()).toHaveLength(1)
          expect(registry.toolCalls()).toHaveLength(1)
        })

        await test.step('APP-AI-MCP-CLIENT-011: an agent naming no server is offered no external tool', async () => {
          await ai.clearRequests()
          await ai.seedResponse('refund', 'Refunds take five working days.', { once: true })
          await request.post('/api/agents/support-agent/chat', {
            data: { message: 'How long does a refund take?', sessionId: 'reg_mcp011' },
          })
          expect(scopedToolNames((await ai.getChatRequests())[0])).toEqual([])
        })

        await test.step('APP-AI-MCP-CLIENT-014: a writing tool waits for approval', async () => {
          await ai.seedToolCallResponse(
            'Q4 quote',
            [
              {
                name: modelToolName('crm', 'add_crm_note'),
                arguments: { contactId: 'C-1042', note: 'Asked for the Q4 quote by Friday.' },
              },
            ],
            { once: true }
          )
          await ai.seedResponse('approval', 'The note is waiting for your approval.', {
            once: true,
          })
          await request.post('/api/agents/sales-agent/chat', {
            data: { message: 'Log that C-1042 asked for the Q4 quote', sessionId: 'reg_mcp014' },
          })
          expect(crm.toolCalls()).toEqual([])
          const { approvals } = (await (
            await request.get('/api/agents/sales-agent/approvals?status=pending')
          ).json()) as { approvals: { id: string }[] }
          await request.post(`/api/agents/sales-agent/approvals/${approvals[0]?.id}/approve`)
          await expect.poll(() => crm.toolCalls().length, { timeout: 10_000 }).toBe(1)
        })

        await test.step('APP-AI-MCP-CLIENT-008: no credential is echoed anywhere', async () => {
          const status = await (await request.get('/api/ai/mcp/client/status')).text()
          const tools = await (await request.get('/api/ai/mcp/client/tools')).text()
          const modelTraffic = JSON.stringify(await ai.getRequests())
          for (const secret of [token, 'filings-key-2d8e']) {
            expect(status).not.toContain(secret)
            expect(tools).not.toContain(secret)
            expect(modelTraffic).not.toContain(secret)
          }
        })
      } finally {
        await closeAll([registry, filings, crm])
      }

      // The unreachable, loopback, redirect, access and timeout cases each need
      // their own environment, so each step boots again with a fresh server.
      await test.step('APP-AI-MCP-CLIENT-009: an unreachable server is reported unavailable', async () => {
        const stopped = await startFakeMcpServer({ tools: [COMPANY_LOOKUP_TOOL] })
        const deadUrl = stopped.url
        await stopped.close()
        await startServerWithSchema(operatorApp(), {
          env: { MCP_CLIENT_SERVERS: `registry=${deadUrl}`, MCP_CLIENT_TIMEOUT: '1000' },
        })
        await createAuthenticatedAdmin({ email: 'ops9@test.example' })
        const status = await expectServerStatus(request, 'registry', 'unavailable')
        expect(String(status['reason'] ?? '')).not.toBe('')
      })

      await test.step('APP-AI-MCP-CLIENT-012: a loopback server is refused under the default guard', async () => {
        const guarded = await startFakeMcpServer({ tools: [COMPANY_LOOKUP_TOOL] })
        try {
          await startServerWithSchema(operatorApp(), {
            env: {
              MCP_CLIENT_SERVERS: `registry=${guarded.url}`,
              SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '',
            },
          })
          await createAuthenticatedAdmin({ email: 'ops10@test.example' })
          await expectServerStatus(request, 'registry', 'refused')
          expect(guarded.requests()).toEqual([])
        } finally {
          await guarded.close()
        }
      })

      await test.step('APP-AI-MCP-CLIENT-013: a redirect is not followed', async () => {
        const redirecting = await startFakeMcpServer({ tools: [COMPANY_LOOKUP_TOOL] })
        try {
          await startServerWithSchema(operatorApp(), {
            env: { MCP_CLIENT_SERVERS: `registry=${redirecting.redirectUrl}` },
          })
          await createAuthenticatedAdmin({ email: 'ops11@test.example' })
          await expectServerStatus(request, 'registry', 'error')
          expect(redirecting.requests().filter((r) => r.path === '/mcp')).toEqual([])
        } finally {
          await redirecting.close()
        }
      })

      await test.step('APP-AI-MCP-CLIENT-017: a member and an anonymous caller get the 404 of an unknown route', async () => {
        const hidden = await startFakeMcpServer({ tools: [COMPANY_LOOKUP_TOOL] })
        try {
          await startServerWithSchema(operatorApp(), {
            env: { MCP_CLIENT_SERVERS: `registry=${hidden.url}` },
          })
          await createAuthenticatedMember({ email: 'ops12-member@test.example' })
          const memberUnknown = await (
            await request.get('/api/ai/mcp/client/does-not-exist')
          ).text()
          for (const path of ['/api/ai/mcp/client/status', '/api/ai/mcp/client/tools']) {
            const response = await request.get(path)
            expect(response.status()).toBe(404)
            expect(await response.text()).toBe(memberUnknown)
          }
          await signOut()
          const anonUnknown = await (await request.get('/api/ai/mcp/client/does-not-exist')).text()
          for (const path of ['/api/ai/mcp/client/status', '/api/ai/mcp/client/tools']) {
            const response = await request.get(path)
            expect(response.status()).toBe(404)
            expect(await response.text()).toBe(anonUnknown)
          }
        } finally {
          await hidden.close()
        }
      })

      await test.step('APP-AI-MCP-CLIENT-018: without auth nobody reads the client routes', async () => {
        const hidden = await startFakeMcpServer({ tools: [COMPANY_LOOKUP_TOOL] })
        try {
          await startServerWithSchema(
            { name: 'test-app' },
            { env: { MCP_CLIENT_SERVERS: `registry=${hidden.url}` } }
          )
          const unknown = await (await request.get('/api/ai/mcp/client/does-not-exist')).text()
          for (const path of ['/api/ai/mcp/client/status', '/api/ai/mcp/client/tools']) {
            const response = await request.get(path)
            expect(response.status()).toBe(404)
            expect(await response.text()).toBe(unknown)
          }
        } finally {
          await hidden.close()
        }
      })

      await test.step('APP-AI-MCP-CLIENT-015: a slow tool call is abandoned at the timeout', async () => {
        const slow = await startFakeMcpServer({
          tools: [{ ...COMPANY_LOOKUP_TOOL, delayMs: 4000 }],
        })
        try {
          await startServerWithSchema(
            appWithAgents([
              {
                name: 'research-agent',
                systemPrompt: 'You research French companies.',
                mcp: { servers: ['registry'] },
              },
            ]),
            { env: { MCP_CLIENT_SERVERS: `registry=${slow.url}`, MCP_CLIENT_TIMEOUT: '1000' } }
          )
          await createAuthenticatedAdmin({ email: 'admin2@example.com', password: 'AdminPass123!' })
          await ai.seedToolCallResponse(
            'SIREN 987654321',
            [
              {
                name: modelToolName('registry', 'lookup_company'),
                arguments: { siren: '987654321' },
              },
            ],
            { once: true }
          )
          await ai.seedResponse('timed out', 'The registry did not answer in time.', {
            once: true,
          })
          const startedAt = Date.now()
          const response = await request.post('/api/agents/research-agent/chat', {
            data: { message: 'Who is behind SIREN 987654321?', sessionId: 'reg_mcp015' },
          })
          expect(Date.now() - startedAt).toBeLessThan(4000)
          expect((await response.json()).reply).toBe('The registry did not answer in time.')
        } finally {
          await slow.close()
        }
      })

      // One boot serves 019 and 020: the agent names the declared registry and the undeclared "filings"
      const declaredOnly = await startFakeMcpServer({ tools: [COMPANY_LOOKUP_TOOL] })
      try {
        await startServerWithSchema(
          appWithAgents([
            {
              name: 'filings-agent',
              systemPrompt: 'You read company filings.',
              mcp: { servers: ['registry', 'filings'] },
            },
          ]),
          { env: { MCP_CLIENT_SERVERS: `registry=${declaredOnly.url}` }, mode: 'spawn' }
        )

        await test.step('APP-AI-MCP-CLIENT-019: an agent naming an undeclared server starts without it, warned once, listed undeclared', async () => {
          expect((await request.get('/api/health')).status()).toBe(200)
          const warnings = serverOutput()
            .split('\n')
            .filter(
              (line) =>
                line.includes('filings-agent') &&
                line.includes('"filings"') &&
                line.includes('MCP_CLIENT_SERVERS')
            )
          expect(warnings).toHaveLength(1)
          await createAuthenticatedAdmin({ email: 'ops19@test.example', password: 'AdminPass123!' })
          await expectServerStatus(request, 'registry', 'connected')
          const missing = await expectServerStatus(request, 'filings', 'undeclared')
          expect(JSON.stringify(missing)).toContain('filings-agent')
          expect(missing['url']).toBeUndefined()
          await ai.seedResponse('Atelier Lumen', 'Which filing do you mean?', { once: true })
          const turn = await request.post('/api/agents/filings-agent/chat', {
            data: { message: 'Read the filings of Atelier Lumen', sessionId: 'reg_mcp019' },
          })
          expect(turn.status()).toBe(200)
          expect(scopedToolNames((await ai.getChatRequests()).at(-1))).toEqual([
            modelToolName('registry', 'lookup_company'),
          ])
        })

        await test.step('APP-AI-MCP-CLIENT-020: a call to an undeclared server is answered unavailable, and nothing is sent', async () => {
          await ai.seedToolCallResponse(
            'annual accounts',
            [
              {
                name: modelToolName('filings', 'annual_accounts'),
                arguments: { siren: '852379142' },
              },
            ],
            { once: true }
          )
          await ai.seedResponse('annual_accounts', 'The filings server is not available here.')
          const turn = await request.post('/api/agents/filings-agent/chat', {
            data: {
              message: 'Fetch the annual accounts of Atelier Lumen',
              sessionId: 'reg_mcp020',
            },
          })
          expect(turn.status()).toBe(200)
          const told = toolMessages((await ai.getChatRequests()).at(-1)).join('\n')
          expect(told).toContain('filings')
          expect(told).toMatch(/not declared|unavailable/i)
          expect(declaredOnly.toolCalls()).toEqual([])
        })
      } finally {
        await declaredOnly.close()
      }

      await test.step('APP-AI-MCP-CLIENT-021: validate passes with one warning naming the agent, the server and MCP_CLIENT_SERVERS', async () => {
        const configPath = await createTempConfigFile(
          JSON.stringify(
            appWithAgents([
              {
                name: 'filings-agent',
                systemPrompt: 'You read company filings.',
                mcp: { servers: ['filings'] },
              },
            ])
          ),
          'json'
        )
        try {
          const result = await captureCliCommand('validate', [configPath], {
            env: { MCP_CLIENT_SERVERS: 'registry=https://registry.example.com/mcp' },
          })
          expect(result.exitCode).toBe(0)
          const output = `${result.stdout}\n${result.stderr}`
          expect(output).toContain('filings-agent')
          expect(output).toContain('"filings"')
          expect(output).toContain('MCP_CLIENT_SERVERS')
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      // After 019: this boot writes the same start warning, which 019 counts once
      await test.step('APP-AI-MCP-CLIENT-022: with none declared, an agent naming a server makes the status answer 200 with it undeclared', async () => {
        await startServerWithSchema(
          appWithAgents([
            {
              name: 'filings-agent',
              systemPrompt: 'You read company filings.',
              mcp: { servers: ['filings'] },
            },
          ]),
          { env: { MCP_CLIENT_SERVERS: '' } }
        )
        await createAuthenticatedAdmin({ email: 'ops22@test.example' })
        const status = await request.get('/api/ai/mcp/client/status')
        const tools = await request.get('/api/ai/mcp/client/tools')
        expect(status.status()).toBe(200)
        const body = (await status.json()) as {
          readonly enabled: boolean
          readonly servers: readonly Record<string, unknown>[]
        }
        expect(body.enabled).toBe(false)
        expect(body.servers).toHaveLength(1)
        expect(body.servers[0]).toMatchObject({
          name: 'filings',
          status: 'undeclared',
          agents: ['filings-agent'],
        })
        expect(body.servers[0]?.['url']).toBeUndefined()
        expect(tools.status()).toBe(404)
        expect(await tools.json()).toMatchObject({ enabled: false })
      })
    }
  )
})
