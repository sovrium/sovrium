/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Agent Definitions
 *
 * Source: src/domain/models/app/agents/definition.ts
 */

test.describe('US-AI-AGENTS-DEFINITION-001: Define AI Agents in App Configuration', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-AGENT-DEF-001: Agent name must be unique across all agents in the schema',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A schema with two agents having the same name

      // WHEN: Server starts with duplicate agent names
      // THEN: Schema validation fails with a uniqueness error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
          agents: [
            { name: 'support-agent', role: 'member', systemPrompt: 'First agent.' },
            { name: 'support-agent', role: 'member', systemPrompt: 'Duplicate agent.' },
          ],
        })
      ).rejects.toThrow(/unique|duplicate/)
    }
  )

  test(
    'APP-AI-AGENT-DEF-002: Agent name must be kebab-case',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: An agent with a name that violates kebab-case

      // WHEN: Server starts with an invalid agent name
      // THEN: Schema validation fails
      await expect(
        startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
          agents: [{ name: 'Support Agent', role: 'member', systemPrompt: 'Invalid name.' }],
        })
      ).rejects.toThrow(/kebab|name/)
    }
  )

  test(
    'APP-AI-AGENT-DEF-003: Agent role must reference a role defined in auth.roles',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, createAuthenticatedMember }) => {
      // GIVEN: A schema with an agent whose role matches a defined auth role
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        agents: [{ name: 'valid-agent', role: 'member', systemPrompt: 'Valid role agent.' }],
      })
      await createAuthenticatedMember({ email: 'member@example.com' })

      // WHEN: Querying the agent status
      const response = await request.get('/api/agents/valid-agent')

      // THEN: The agent exists and is associated with the member role
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.role).toBe('member')
    }
  )

  test(
    'APP-AI-AGENT-DEF-004: Agent role referencing a non-existent role causes validation error',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: An agent referencing a role that does not exist in auth.roles

      // WHEN: Server starts with this invalid config
      // THEN: Schema validation fails
      await expect(
        startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
          agents: [
            { name: 'orphan-agent', role: 'superadmin', systemPrompt: 'Orphan role agent.' },
          ],
        })
      ).rejects.toThrow(/role|superadmin/)
    }
  )

  test(
    'APP-AI-AGENT-DEF-005: Agent systemPrompt is required and must be a non-empty string',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: An agent with an empty systemPrompt

      // WHEN: Server starts with this invalid config
      // THEN: Schema validation fails
      await expect(
        startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
          agents: [{ name: 'empty-prompt', role: 'member', systemPrompt: '' }],
        })
      ).rejects.toThrow(/systemPrompt|empty|required/)
    }
  )

  test(
    'APP-AI-AGENT-DEF-006: Agent calls the model the operator sets in AI_MODEL',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, createAuthenticatedMember }) => {
      // GIVEN: An agent, on a server whose operator set AI_MODEL
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
          tables: [
            {
              id: 1,
              name: 'tickets',
              fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            },
          ],
          agents: [
            {
              name: 'custom-model-agent',
              role: 'member',
              systemPrompt: 'Custom model agent.',
              tools: { tables: ['tickets'], actions: ['record.read'] },
            },
          ],
        },
        { env: { AI_MODEL: 'claude-sonnet-4-5' } }
      )
      await createAuthenticatedMember({ email: 'member@example.com' })
      await ai.seedResponse('read', 'Reading tickets.')

      // WHEN: The agent executes an action
      await request.post('/api/agents/custom-model-agent/execute', {
        data: { action: 'record.read', table: 'tickets' },
      })

      // THEN: The AI request was made with the operator's AI_MODEL
      const requests = await ai.getRequests()
      expect(requests[0]!.model).toBe('claude-sonnet-4-5')
    }
  )

  test(
    'APP-AI-AGENT-DEF-007: Agent temperature must be between 0 and 1 (inclusive)',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: An agent with temperature outside [0, 1]

      // WHEN: Server starts with invalid temperature
      // THEN: Schema validation fails
      await expect(
        startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
          agents: [
            {
              name: 'hot-agent',
              role: 'member',
              temperature: 1.5,
              systemPrompt: 'Too hot agent.',
            },
          ],
        })
      ).rejects.toThrow(/temperature/)
    }
  )

  test(
    'APP-AI-AGENT-DEF-008: Agent temperature overrides the global AI_TEMPERATURE for this agent only',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, createAuthenticatedMember }) => {
      // GIVEN: An agent with a specific temperature override
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          { id: 1, name: 'tickets', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
        ],
        agents: [
          {
            name: 'precise-agent',
            role: 'member',
            temperature: 0.1,
            systemPrompt: 'Precise agent.',
            tools: { tables: ['tickets'], actions: ['record.read'] },
          },
        ],
      })
      await createAuthenticatedMember({ email: 'member@example.com' })
      await ai.seedResponse('read', 'Reading.')

      // WHEN: The agent executes an action
      await request.post('/api/agents/precise-agent/execute', {
        data: { action: 'record.read', table: 'tickets' },
      })

      // THEN: The AI request uses the agent-specific temperature
      const requests = await ai.getRequests()
      expect(requests[0]!.temperature).toBe(0.1)
    }
  )

  test(
    'APP-AI-AGENT-DEF-009: Agent maxTokens must be a positive integer',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: An agent with maxTokens set to zero

      // WHEN: Server starts with invalid maxTokens
      // THEN: Schema validation fails
      await expect(
        startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
          agents: [
            {
              name: 'no-tokens-agent',
              role: 'member',
              maxTokens: 0,
              systemPrompt: 'Zero tokens agent.',
            },
          ],
        })
      ).rejects.toThrow(/maxTokens|positive/)
    }
  )

  test(
    'APP-AI-AGENT-DEF-010: Agent enabled false prevents all execution (schedule skipped, API calls return 403)',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, createAuthenticatedMember }) => {
      // GIVEN: A disabled agent
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          { id: 1, name: 'tickets', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
        ],
        agents: [
          {
            name: 'disabled-agent',
            role: 'member',
            systemPrompt: 'Disabled agent.',
            enabled: false,
            tools: { tables: ['tickets'], actions: ['record.read'] },
          },
        ],
      })
      await createAuthenticatedMember({ email: 'member@example.com' })

      // WHEN: An API call is made to execute the disabled agent
      const response = await request.post('/api/agents/disabled-agent/execute', {
        data: { action: 'record.read', table: 'tickets' },
      })

      // THEN: The request is rejected with 403
      // 403 OK: `enabled: false` is an operational state, not an identity decision. The caller already cleared the trigger gate, and the agent's existence is not a secret from them, so there is nothing for a 404 to withhold.
      expect(response.status()).toBe(403)
    }
  )

  test(
    'APP-AI-AGENT-DEF-011: Agent enabled defaults to true when not specified',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, createAuthenticatedMember }) => {
      // GIVEN: An agent without an explicit enabled field
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          { id: 1, name: 'tickets', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
        ],
        agents: [
          {
            name: 'default-enabled-agent',
            role: 'member',
            systemPrompt: 'Default enabled agent.',
            tools: { tables: ['tickets'], actions: ['record.read'] },
          },
        ],
      })
      await createAuthenticatedMember({ email: 'member@example.com' })
      await ai.seedResponse('read', 'Reading.')

      // WHEN: An API call is made to execute the agent
      const response = await request.post('/api/agents/default-enabled-agent/execute', {
        data: { action: 'record.read', table: 'tickets' },
      })

      // THEN: The agent executes successfully (enabled by default)
      expect(response.status()).toBe(200)
    }
  )

  test(
    'APP-AI-AGENT-DEF-012: Agent instructions are appended to systemPrompt as numbered rules in the final prompt',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, createAuthenticatedMember }) => {
      // GIVEN: An agent with instructions
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          { id: 1, name: 'tickets', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
        ],
        agents: [
          {
            name: 'instructed-agent',
            role: 'member',
            systemPrompt: 'You are a support agent.',
            instructions: [
              'Always check customer history before responding',
              'Escalate billing issues to human admins',
            ],
            tools: { tables: ['tickets'], actions: ['record.read'] },
          },
        ],
      })
      await createAuthenticatedMember({ email: 'member@example.com' })
      await ai.seedResponse('read', 'Reading.')

      // WHEN: The agent executes an action
      await request.post('/api/agents/instructed-agent/execute', {
        data: { action: 'record.read', table: 'tickets' },
      })

      // THEN: The AI request system prompt includes numbered instructions
      const requests = await ai.getRequests()
      const systemPrompt = requests[0]!.systemPrompt
      expect(systemPrompt).toContain('1. Always check customer history before responding')
      expect(systemPrompt).toContain('2. Escalate billing issues to human admins')
    }
  )

  test(
    'APP-AI-AGENT-DEF-013: Agents without capabilities config have NO table/action access (secure by default)',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, createAuthenticatedMember }) => {
      // GIVEN: An agent with no capabilities/tools defined
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          { id: 1, name: 'tickets', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
        ],
        agents: [{ name: 'no-tools-agent', role: 'member', systemPrompt: 'No tools agent.' }],
      })
      await createAuthenticatedMember({ email: 'member@example.com' })

      // WHEN: The agent tries to access a table
      const response = await request.post('/api/agents/no-tools-agent/execute', {
        data: { action: 'record.read', table: 'tickets' },
      })

      // THEN: Access is denied (404 to prevent enumeration)
      expect(response.status()).toBe(404)
    }
  )

  test(
    'APP-AI-AGENT-DEF-014: Schema validation fails if agents is defined but auth is not configured',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A schema with agents but no auth configuration

      // WHEN: Server starts with this invalid config
      // THEN: Schema validation fails
      await expect(
        startServerWithSchema({
          name: 'test-app',
          agents: [{ name: 'orphan-agent', role: 'member', systemPrompt: 'No auth configured.' }],
        })
      ).rejects.toThrow(/auth|required/)
    }
  )

  test(
    'APP-AI-AGENT-DEF-015: An app that declares agents boots without AI_PROVIDER, and its agent stays readable (inert, not refused)',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, createAuthenticatedMember }) => {
      // GIVEN: A schema with an agent, booted with no AI provider environment variable
      //   (`useAi: false` disables the always-on AI mock env vars so the
      //   server boots with no AI_PROVIDER — the condition under test)
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
          agents: [{ name: 'no-ai-agent', role: 'member', systemPrompt: 'No AI provider.' }],
        },
        { useAi: false }
      )
      await createAuthenticatedMember({ email: 'member@example.com' })

      // WHEN: The declared agent is read
      const response = await request.get('/api/agents/no-ai-agent')

      // THEN: The server started (the configuration was not refused) and the
      // agent definition is served as declared
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.name).toBe('no-ai-agent')
      expect(body.systemPrompt).toBe('No AI provider.')

      // THEN: No call was attempted against a provider that does not exist
      expect(await ai.getRequests()).toHaveLength(0)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-AGENT-DEF-REGRESSION: user can complete full agent definition workflow',
    { tag: ['@regression', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, createAuthenticatedMember }) => {
      // GIVEN: A comprehensive agent configuration
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
          tables: [
            {
              id: 1,
              name: 'tickets',
              fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            },
          ],
          agents: [
            {
              name: 'full-agent',
              role: 'member',
              temperature: 0.3,
              maxTokens: 2048,
              systemPrompt: 'You are a complete agent.',
              instructions: ['Follow all rules', 'Be helpful'],
              enabled: true,
              tools: { tables: ['tickets'], actions: ['record.read', 'record.update'] },
            },
            {
              name: 'disabled-agent',
              role: 'member',
              systemPrompt: 'Disabled agent.',
              enabled: false,
              tools: { tables: ['tickets'], actions: ['record.read'] },
            },
            {
              name: 'no-tools-agent',
              role: 'member',
              systemPrompt: 'No tools agent.',
            },
          ],
        },
        { env: { AI_MODEL: 'claude-sonnet-4-5' } }
      )
      await createAuthenticatedMember({ email: 'member@example.com' })
      await ai.seedResponse('read', 'Reading.')

      await test.step('APP-AI-AGENT-DEF-001: agent name must be unique (tested in @spec)', async () => {
        // Verify uniqueness by confirming all 3 distinct agents were accepted
        const response = await request.get('/api/agents')
        expect(response.status()).toBe(200)
        const agents = await response.json()
        expect(agents).toHaveLength(3)
      })

      await test.step('APP-AI-AGENT-DEF-002: agent name must be kebab-case (tested in @spec)', async () => {
        // All configured agents use kebab-case names — verify they are accessible
        const response = await request.get('/api/agents/full-agent')
        expect(response.status()).toBe(200)
      })

      await test.step('APP-AI-AGENT-DEF-003: agent role references a valid auth role', async () => {
        const response = await request.get('/api/agents/full-agent')
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.role).toBe('member')
      })

      await test.step('APP-AI-AGENT-DEF-004: non-existent role causes validation error (tested in @spec)', async () => {
        // Verified by the fact that all agents with valid roles were accepted
        const response = await request.get('/api/agents/full-agent')
        const body = await response.json()
        expect(body.role).toBe('member')
      })

      await test.step('APP-AI-AGENT-DEF-005: empty systemPrompt causes validation error (tested in @spec)', async () => {
        // Verified by confirming agents with non-empty systemPrompt are valid
        const response = await request.get('/api/agents/full-agent')
        expect(response.status()).toBe(200)
      })

      await test.step("APP-AI-AGENT-DEF-006: the operator's AI_MODEL is used in AI requests", async () => {
        await request.post('/api/agents/full-agent/execute', {
          data: { action: 'record.read', table: 'tickets' },
        })
        const requests = await ai.getRequests()
        expect(requests[0]!.model).toBe('claude-sonnet-4-5')
      })

      await test.step('APP-AI-AGENT-DEF-007: temperature out of range causes validation error (tested in @spec)', async () => {
        // Agent with temperature 0.3 was accepted — within valid range
        const requests = await ai.getRequests()
        expect(requests[0]!.temperature).toBe(0.3)
      })

      await test.step('APP-AI-AGENT-DEF-008: temperature override used in AI requests', async () => {
        const requests = await ai.getRequests()
        expect(requests[0]!.temperature).toBe(0.3)
      })

      await test.step('APP-AI-AGENT-DEF-009: maxTokens must be positive integer (tested in @spec)', async () => {
        // Agent with maxTokens: 2048 was accepted — verify via agent details
        const response = await request.get('/api/agents/full-agent')
        const body = await response.json()
        expect(body.maxTokens).toBe(2048)
      })

      await test.step('APP-AI-AGENT-DEF-010: disabled agent returns 403', async () => {
        const response = await request.post('/api/agents/disabled-agent/execute', {
          data: { action: 'record.read', table: 'tickets' },
        })
        // 403 OK: `enabled: false` is an operational state, not an identity decision. The caller already cleared the trigger gate, and the agent's existence is not a secret from them, so there is nothing for a 404 to withhold.
        expect(response.status()).toBe(403)
      })

      await test.step('APP-AI-AGENT-DEF-011: enabled defaults to true', async () => {
        const response = await request.post('/api/agents/full-agent/execute', {
          data: { action: 'record.read', table: 'tickets' },
        })
        expect(response.status()).toBe(200)
      })

      await test.step('APP-AI-AGENT-DEF-012: instructions are in the system prompt', async () => {
        const requests = await ai.getRequests()
        expect(requests[0]!.systemPrompt).toContain('1. Follow all rules')
        expect(requests[0]!.systemPrompt).toContain('2. Be helpful')
      })

      await test.step('APP-AI-AGENT-DEF-013: agent without tools has no access', async () => {
        const response = await request.post('/api/agents/no-tools-agent/execute', {
          data: { action: 'record.read', table: 'tickets' },
        })
        expect(response.status()).toBe(404)
      })

      await test.step('APP-AI-AGENT-DEF-014: agents require auth config (tested in @spec)', async () => {
        // Auth config is present in the GIVEN setup — agents work with it
        const response = await request.get('/api/agents/full-agent')
        expect(response.status()).toBe(200)
      })

      await test.step('APP-AI-AGENT-DEF-015: agents boot inert without AI_PROVIDER (tested in @spec)', async () => {
        // AI provider is configured via test infrastructure here — the agent executes
        const response = await request.post('/api/agents/full-agent/execute', {
          data: { action: 'record.read', table: 'tickets' },
        })
        expect(response.status()).toBe(200)
      })
    }
  )
})
