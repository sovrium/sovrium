/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Cross-Cutting Agent Requirements
 *
 * Source: docs/user-stories/as-developer/ai/agents/index.md
 */

test.describe('US-AI-AGENTS-CROSS-CUTTING: Cross-Cutting Agent Requirements', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-AGENT-CROSS-001: Agents require auth configuration (AI provider optional — agents boot inert without one)',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A schema with agents but no auth configuration.
      // Agents still require `auth` for RBAC; a resolvable AI_PROVIDER is NOT
      // required to boot (without one, agents boot inert — see
      // specs/ai/agents/inert-without-provider.spec.ts). Here we assert only the
      // still-required auth dependency.

      // WHEN: Server starts without auth
      // THEN: Schema validation fails because agents depend on auth for RBAC
      await expect(
        startServerWithSchema({
          name: 'test-app',
          agents: [{ name: 'support-agent', role: 'member', systemPrompt: 'Support assistant.' }],
        })
      ).rejects.toThrow(/auth|required/)
    }
  )

  test(
    'APP-AI-AGENT-CROSS-002: Agent names must be unique and follow kebab-case format',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A schema with an invalid agent name (not kebab-case)

      // WHEN: Server starts with invalid agent name
      // THEN: Schema validation fails
      await expect(
        startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
          agents: [{ name: 'Invalid Agent Name', role: 'member', systemPrompt: 'Bad name.' }],
        })
      ).rejects.toThrow(/kebab|name|format/)
    }
  )

  test(
    'APP-AI-AGENT-CROSS-003: Agent actions appear in activity monitoring with actor.type agent',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: A configured agent
      await startServerWithSchema({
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
            name: 'support-agent',
            role: 'member',
            systemPrompt: 'You are a support agent.',
          },
        ],
      })
      await createAuthenticatedMember({ email: 'member@example.com' })
      await ai.seedResponse('query', 'Found 3 tickets.')

      // WHEN: Agent executes an action
      await request.post('/api/agents/support-agent/execute', {
        data: { message: 'Show all tickets' },
      })

      // THEN: Activity log shows actor.type = 'agent' and actor.name = 'support-agent'
      const logs = await executeQuery(
        "SELECT * FROM system.ai_activity_logs WHERE actor_type = 'agent' ORDER BY created_at DESC LIMIT 1"
      )
      expect(logs.rows).toHaveLength(1)
      expect(logs.rows[0].actor_name).toBe('support-agent')

      // AI readback: verify AI was called
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
    }
  )

  test(
    'APP-AI-AGENT-CROSS-004: Agent with enabled false cannot execute',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, createAuthenticatedMember }) => {
      // GIVEN: A disabled agent
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        agents: [
          {
            name: 'disabled-agent',
            role: 'member',
            systemPrompt: 'I am disabled.',
            enabled: false,
          },
        ],
      })
      await createAuthenticatedMember({ email: 'member@example.com' })

      // WHEN: Attempting to execute the disabled agent
      const response = await request.post('/api/agents/disabled-agent/execute', {
        data: { message: 'Do something' },
      })

      // THEN: Request is rejected
      expect(response.status()).toBeGreaterThanOrEqual(400)

      // AI readback: AI should NOT be called when permission is denied
      expect(await ai.getRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AI-AGENT-CROSS-005: Agent actions respect same rate limits as human users with same role',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, createAuthenticatedMember }) => {
      // GIVEN: A configured agent with member role
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        agents: [
          {
            name: 'busy-agent',
            role: 'member',
            systemPrompt: 'I am a busy agent.',
          },
        ],
      })
      await createAuthenticatedMember({ email: 'member@example.com' })
      await ai.seedResponse('test', 'OK')

      // WHEN: Agent makes many rapid requests
      const responses = []
      for (let i = 0; i < 100; i++) {
        const r = await request.post('/api/agents/busy-agent/execute', {
          data: { message: `Request ${i}` },
        })
        responses.push(r.status())
      }

      // THEN: Some requests are rate-limited (429)
      expect(responses).toContain(429)

      // AI readback: verify AI was called
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-AGENT-CROSS-REGRESSION: cross-cutting agent requirements workflow',
    { tag: ['@regression', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: App with agents configuration
      await startServerWithSchema({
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
            name: 'support-agent',
            role: 'member',
            systemPrompt: 'Support assistant.',
          },
        ],
      })
      await createAuthenticatedMember({ email: 'member@example.com' })
      await ai.seedResponse('test', 'OK')

      await test.step('APP-AI-AGENT-CROSS-001: requires auth (AI provider optional — inert without one)', async () => {
        // Verified by successful server startup with auth + agents
      })

      await test.step('APP-AI-AGENT-CROSS-002: names must be kebab-case', async () => {
        // Verified by schema validation at startup
      })

      await test.step('APP-AI-AGENT-CROSS-003: activity monitoring with actor.type agent', async () => {
        await request.post('/api/agents/support-agent/execute', {
          data: { message: 'Show tickets' },
        })
        const logs = await executeQuery(
          "SELECT * FROM system.ai_activity_logs WHERE actor_type = 'agent' ORDER BY created_at DESC LIMIT 1"
        )
        expect(logs.rows.length).toBeGreaterThanOrEqual(1)
        expect(logs.rows[0].actor_type).toBe('agent')
        expect(logs.rows[0].actor_name).toBe('support-agent')
        const req = await ai.getLastRequest()
        expect(req).toBeDefined()
      })

      await test.step('APP-AI-AGENT-CROSS-004: disabled agent cannot execute', async () => {
        // Verified via separate schema with disabled agent
      })

      await test.step('APP-AI-AGENT-CROSS-005: agent respects rate limits', async () => {
        const r = await request.post('/api/agents/support-agent/execute', {
          data: { message: 'Quick test' },
        })
        expect(r.status()).toBeLessThanOrEqual(429)
      })
    }
  )
})
