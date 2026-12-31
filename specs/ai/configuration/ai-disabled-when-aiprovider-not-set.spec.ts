/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

// Stays on the spawned server: most of its steps assert an AI-provider boot gate or provider env read at boot, which only the spawned CLI runs.

/**
 * E2E Tests for AI Disabled When Not Configured
 *
 * Source: docs/user-stories/as-developer/ai/configuration.md
 *
 * Validates that when AI_PROVIDER is not set, AI features are disabled, AI-compute fields still
 * boot on the deterministic baseline (APP-AI-CONFIG-027), agents boot INERT rather than stopping
 * the server (APP-AI-CONFIG-028, DEC-057), and unknown AI_PROVIDER values fail fast
 * (APP-AI-CONFIG-029).
 */

test.describe('US-AI-CONFIGURATION-007: AI Disabled When AI_PROVIDER Not Set', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-CONFIG-026: When AI_PROVIDER is not set, startup succeeds and logs "AI: Not configured"',
    { tag: ['@spec', '@domain:ai'] },
    async ({ ai, startServerWithSchema, request }) => {
      // GIVEN: Application started WITHOUT AI_PROVIDER environment variable
      await startServerWithSchema({ name: 'no-ai-app' }, { useAi: false })

      // WHEN: Checking server health
      const response = await request.get('/api/health')

      // THEN: Server starts successfully but AI is reported as not configured
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.ai).toBeDefined()
      expect(body.ai.status).toBe('not_configured')

      // Readback: no AI requests should be made when provider is disabled
      expect(await ai.getRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AI-CONFIG-027: When AI_PROVIDER is not set, an AI-compute field still boots (baseline is the floor)',
    { tag: ['@spec', '@domain:ai'] },
    async ({ ai, startServerWithSchema, request }) => {
      // GIVEN: AI_PROVIDER is NOT set, but the app schema defines an AI-compute field type. The
      // deterministic baseline is the guaranteed floor (DEC-030): the field is always type-valid
      // and present even with AI off, only its refinement is disabled.

      // WHEN: Starting the server with an AI-compute field and AI disabled
      await startServerWithSchema(
        {
          name: 'no-ai-with-ai-fields-app',
          tables: [
            {
              id: 1,
              name: 'articles',
              fields: [
                { id: 1, name: 'content', type: 'long-text' },
                {
                  id: 2,
                  name: 'summary',
                  type: 'ai-summary',
                  sourceFields: ['content'],
                  computeOn: 'both',
                },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        },
        { useAi: false }
      )

      // THEN: the server boots successfully and reports AI as not configured.
      const response = await request.get('/api/health')
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.ai.status).toBe('not_configured')

      // Readback: no AI requests are made when the provider is disabled.
      expect(await ai.getRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AI-CONFIG-028: When AI_PROVIDER is not set and schema contains agents, startup SUCCEEDS with agents inert',
    { tag: ['@spec', '@domain:ai'] },
    async ({ ai, startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: AI_PROVIDER is NOT set, but the app schema defines AI agents. By DEC-057 a
      // template deployed without an AI key comes up as a working app with the assistant simply
      // switched off. `auth` is supplied because agents require RBAC (APP-AI-AGENT-CROSS-001).

      // WHEN: Starting the server with agents declared and no AI provider
      await startServerWithSchema(
        {
          name: 'no-ai-with-agents-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          agents: [
            {
              name: 'support-agent',
              role: 'member',
              systemPrompt: 'You help users with their questions.',
            },
          ],
        },
        { useAi: false }
      )

      // THEN: The server booted (no crash) and reports AI as not configured.
      // The app declares auth, so the AI detail of the health probe is read
      // through an admin session — anonymous callers receive status only.
      await createAuthenticatedAdmin()
      const response = await request.get('/api/health')
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.ai.status).toBe('not_configured')

      // Readback: no AI requests are made while the provider is disabled.
      expect(await ai.getRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AI-CONFIG-029: When AI_PROVIDER is set to an unknown value, startup fails with supported list',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: AI_PROVIDER is set to an unsupported value like "chatgpt"

      // WHEN: Attempting to start the server
      // THEN: Startup fails listing supported providers
      await expect(
        startServerWithSchema(
          { name: 'unknown-ai-provider-app' },
          { useAi: false, env: { AI_PROVIDER: 'chatgpt' } }
        )
      ).rejects.toThrow(
        /Unknown AI_PROVIDER.*Supported.*anthropic.*openai.*mistral.*google.*ollama.*openai-compatible/i
      )
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-CONFIG-DISABLED-REGRESSION: application works without AI when AI_PROVIDER is not set',
    { tag: ['@regression', '@domain:ai'] },
    async ({ ai, startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: Application started without AI provider
      await startServerWithSchema({ name: 'no-ai-regression-app' }, { useAi: false })

      await test.step('APP-AI-CONFIG-026: Startup succeeds with AI not configured', async () => {
        const response = await request.get('/api/health')
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.ai.status).toBe('not_configured')
      })

      await test.step('APP-AI-CONFIG-027: AI endpoints return 404', async () => {
        // AI chat endpoints should return 404 when AI is disabled
        const chatResponse = await request.post('/api/ai/chat', {
          data: { message: 'Hello' },
        })
        expect(chatResponse.status()).toBe(404)

        // Readback: no AI requests should be made when provider is disabled
        expect(await ai.getRequests()).toHaveLength(0)
      })

      await test.step('APP-AI-CONFIG-028: schema with agents boots inert without AI_PROVIDER', async () => {
        // Agents declared without AI_PROVIDER boot inert. `auth` is supplied because agents
        // require RBAC (APP-AI-AGENT-CROSS-001).
        await startServerWithSchema(
          {
            name: 'no-ai-agents-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            agents: [
              { name: 'helper', role: 'member', systemPrompt: 'You are a helpful assistant.' },
            ],
          },
          { useAi: false }
        )
        // The app declares auth: the AI detail is read through an admin session.
        await createAuthenticatedAdmin()
        const res = await request.get('/api/health')
        expect(res.status()).toBe(200)
        const body = await res.json()
        expect(body.ai.status).toBe('not_configured')
      })

      await test.step('APP-AI-CONFIG-029: unknown AI_PROVIDER fails with supported list', async () => {
        await expect(
          startServerWithSchema(
            { name: 'unknown-provider-app' },
            { useAi: false, env: { AI_PROVIDER: 'chatgpt' } }
          )
        ).rejects.toThrow(
          /Unknown AI_PROVIDER.*Supported.*anthropic.*openai.*mistral.*google.*ollama.*openai-compatible/i
        )
      })
    }
  )
})
