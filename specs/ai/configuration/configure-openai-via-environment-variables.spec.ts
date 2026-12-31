/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

// Stays on the spawned server: most of its steps assert an AI-provider boot gate or provider env read at boot, which only the spawned CLI runs.

/**
 * E2E Tests for OpenAI Configuration
 *
 * Source: docs/user-stories/as-developer/ai/configuration.md
 */

/** A support desk whose agent answers members, on an instance capped at 2,000 tokens. */
const supportDesk = {
  name: 'support-desk-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  agents: [
    {
      name: 'support-agent',
      role: 'member',
      systemPrompt: 'You answer members of a cycling club.',
    },
  ],
}

test.describe('US-AI-CONFIGURATION-002: Configure OpenAI via Environment Variables', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-CONFIG-005: When AI_PROVIDER=openai and AI_API_KEY is set, AI initializes with OpenAI backend',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: Application started with AI_PROVIDER=openai and a valid AI_API_KEY
      await startServerWithSchema(
        { name: 'openai-config-app' },
        { useAi: false, env: { AI_PROVIDER: 'openai', AI_API_KEY: 'sk-test-key' } }
      )

      // WHEN: Checking AI provider status via health endpoint
      const response = await request.get('/api/health')

      // THEN: Server reports OpenAI as the active AI provider
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.ai).toBeDefined()
      expect(body.ai.provider).toBe('openai')
      expect(body.ai.status).toBe('configured')
    }
  )

  test(
    'APP-AI-CONFIG-006: When AI_PROVIDER=openai but AI_API_KEY is missing, startup fails with descriptive error',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: AI_PROVIDER=openai is set but AI_API_KEY is NOT set

      // WHEN: Attempting to start the server
      // THEN: Startup fails with a clear error about missing API key
      await expect(
        startServerWithSchema(
          { name: 'openai-missing-key-app' },
          { useAi: false, env: { AI_PROVIDER: 'openai' } }
        )
      ).rejects.toThrow(/AI_API_KEY.*required.*OpenAI/i)
    }
  )

  test(
    'APP-AI-CONFIG-007: OPENAI_API_KEY is accepted as alias when AI_API_KEY is not set',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: AI_PROVIDER=openai with OPENAI_API_KEY set (but AI_API_KEY not set)
      await startServerWithSchema(
        { name: 'openai-alias-key-app' },
        { useAi: false, env: { AI_PROVIDER: 'openai', OPENAI_API_KEY: 'sk-test-key' } }
      )

      // WHEN: Checking AI provider status
      const response = await request.get('/api/health')

      // THEN: AI initializes successfully using the OPENAI_API_KEY alias
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.ai.provider).toBe('openai')
      expect(body.ai.status).toBe('configured')
    }
  )

  test(
    'APP-AI-CONFIG-008: Default model is gpt-5.4 when AI_MODEL is not set',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: AI_PROVIDER=openai with AI_API_KEY set, but AI_MODEL is NOT set
      await startServerWithSchema(
        { name: 'openai-default-model-app' },
        { useAi: false, env: { AI_PROVIDER: 'openai', AI_API_KEY: 'sk-test-key' } }
      )

      // WHEN: Checking the AI configuration details
      const response = await request.get('/api/health')

      // THEN: The default model is gpt-5.4
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.ai.provider).toBe('openai')
      expect(body.ai.model).toBe('gpt-5.4')
    }
  )

  test(
    'APP-AI-CONFIG-057: A request to OpenAI carries the answer limit as max_completion_tokens and no max_tokens',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai }) => {
      // GIVEN: an instance on OpenAI with no AI_MODEL and AI_MAX_TOKENS=2000
      const REPLY = 'The Sunday ride leaves at 8:30 from the town hall.'
      await ai.seedResponse('sunday ride', REPLY)
      const { AI_BASE_URL, AI_API_KEY } = ai.getEnv({ provider: 'openai' })
      await startServerWithSchema(supportDesk, {
        useAi: false,
        env: {
          AI_PROVIDER: 'openai',
          AI_BASE_URL: AI_BASE_URL ?? '',
          OPENAI_API_KEY: AI_API_KEY ?? '',
          AI_MAX_TOKENS: '2000',
        },
      })
      await createAuthenticatedMember({ email: 'nadia@cycling-club.example' })

      // WHEN: a member asks the agent a question
      const response = await request.post('/api/agents/support-agent/chat', {
        data: { message: 'When does the Sunday ride leave?', sessionId: 'openai057' },
      })

      // THEN: the turn is answered by the default model
      expect(response.status(), await response.text()).toBe(200)
      expect(((await response.json()) as { reply?: string }).reply).toBe(REPLY)
      const sent = await ai.getLastRequest()
      expect(sent?.body.model).toBe('gpt-5.4')

      // AND: the limit travels under the name OpenAI reads, and under no other
      expect(sent?.body.max_completion_tokens).toBe(2000)
      expect(sent?.body).not.toHaveProperty('max_tokens')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-CONFIG-OPENAI-REGRESSION: developer can configure OpenAI as AI provider',
    { tag: ['@regression', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai }) => {
      // GIVEN: Application with OpenAI provider configured via environment variables
      await startServerWithSchema(
        { name: 'openai-regression-app' },
        { useAi: false, env: { AI_PROVIDER: 'openai', AI_API_KEY: 'sk-test-key' } }
      )

      await test.step('APP-AI-CONFIG-005: AI initializes with OpenAI backend', async () => {
        const response = await request.get('/api/health')
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.ai.provider).toBe('openai')
        expect(body.ai.status).toBe('configured')
      })

      await test.step('APP-AI-CONFIG-007: OPENAI_API_KEY accepted as alias', async () => {
        const response = await request.get('/api/health')
        const body = await response.json()
        expect(body.ai.provider).toBe('openai')
      })

      await test.step('APP-AI-CONFIG-008: Default model is gpt-5.4', async () => {
        const response = await request.get('/api/health')
        const body = await response.json()
        expect(body.ai.model).toBe('gpt-5.4')
      })

      // A reboot step: the chat turn needs an agent, a sign-in and the fake endpoint.
      await test.step('APP-AI-CONFIG-057: the answer limit is sent as max_completion_tokens', async () => {
        const REPLY = 'The Sunday ride leaves at 8:30 from the town hall.'
        await ai.seedResponse('sunday ride', REPLY)
        const { AI_BASE_URL, AI_API_KEY } = ai.getEnv({ provider: 'openai' })
        await startServerWithSchema(supportDesk, {
          useAi: false,
          freshDatabase: true,
          env: {
            AI_PROVIDER: 'openai',
            AI_BASE_URL: AI_BASE_URL ?? '',
            OPENAI_API_KEY: AI_API_KEY ?? '',
            AI_MAX_TOKENS: '2000',
          },
        })
        await createAuthenticatedMember({ email: 'nadia@cycling-club.example' })
        const response = await request.post('/api/agents/support-agent/chat', {
          data: { message: 'When does the Sunday ride leave?', sessionId: 'openai057r' },
        })
        expect(response.status(), await response.text()).toBe(200)
        expect(((await response.json()) as { reply?: string }).reply).toBe(REPLY)
        const sent = await ai.getLastRequest()
        expect(sent?.body.model).toBe('gpt-5.4')
        expect(sent?.body.max_completion_tokens).toBe(2000)
        expect(sent?.body).not.toHaveProperty('max_tokens')
      })

      // The negative case is stated as a boot REFUSAL, so it necessarily runs a
      // second server start. It sits at the end of the journey rather than in
      // the middle, where a deliberately failed boot would leave the steps
      // below without a server. (A sibling consolidated file,
      // `ai-missing-api-key-fails-startup.spec.ts`, states the same guard
      // across every provider; this step keeps the provider's own regression
      // able to fail on its own.)
      await test.step('APP-AI-CONFIG-006: AI_PROVIDER=openai with no AI_API_KEY refuses the boot, naming the variable and the provider', async () => {
        await expect(
          startServerWithSchema(
            { name: 'openai-regression-missing-key-app' },
            { useAi: false, env: { AI_PROVIDER: 'openai' } }
          )
        ).rejects.toThrow(/AI_API_KEY.*required.*OpenAI/i)
      })
    }
  )
})
