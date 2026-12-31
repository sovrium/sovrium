/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

// Stays on the spawned server: most of its steps assert an AI-provider boot gate or provider env read at boot, which only the spawned CLI runs.

/**
 * E2E Tests for Anthropic Claude Configuration
 *
 * Source: docs/user-stories/as-developer/ai/configuration.md
 *
 * Validates that AI_PROVIDER=anthropic initializes correctly with environment
 * variables, supports ANTHROPIC_API_KEY alias, and defaults to claude-sonnet-5-6.
 */

/** A quote desk whose agent asks for steady wording, on an instance pointed at the fake endpoint. */
const quoteDesk = {
  name: 'quote-desk-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  agents: [
    {
      name: 'quote-agent',
      role: 'member',
      temperature: 0.2,
      systemPrompt: 'You word quotes for a joinery workshop.',
    },
  ],
}

/** Anthropic's settings, its address an OpenAI-compatible endpoint, as Anthropic serves one. */
const anthropicEnv = (
  endpoint: Readonly<Record<string, string | undefined>>,
  model?: string
): Record<string, string> => ({
  AI_PROVIDER: 'anthropic',
  AI_BASE_URL: endpoint.AI_BASE_URL ?? '',
  ANTHROPIC_API_KEY: endpoint.AI_API_KEY ?? '',
  AI_TEMPERATURE: '0.3',
  ...(model === undefined ? {} : { AI_MODEL: model }),
})

test.describe('US-AI-CONFIGURATION-001: Configure Anthropic Claude via Environment Variables', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-CONFIG-001: When AI_PROVIDER=anthropic and AI_API_KEY is set, AI initializes with Anthropic backend',
    { tag: ['@spec', '@domain:ai'] },
    async ({ ai, startServerWithSchema, request }) => {
      // GIVEN: Application started with AI_PROVIDER=anthropic and a valid AI_API_KEY
      await startServerWithSchema(
        { name: 'anthropic-config-app' },
        { useAi: false, env: { AI_PROVIDER: 'anthropic', AI_API_KEY: 'sk-ant-test-key' } }
      )

      // WHEN: Checking AI provider status via health endpoint
      const response = await request.get('/api/health')

      // THEN: Server reports Anthropic as the active AI provider
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.ai).toBeDefined()
      expect(body.ai.provider).toBe('anthropic')
      expect(body.ai.status).toBe('configured')

      // Readback: no AI requests should have been made (config-only test)
      expect(await ai.getRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AI-CONFIG-002: When AI_PROVIDER=anthropic but AI_API_KEY is missing, startup fails with descriptive error',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: AI_PROVIDER=anthropic is set but AI_API_KEY is NOT set

      // WHEN: Attempting to start the server
      // THEN: Startup fails with a clear error about missing API key
      await expect(
        startServerWithSchema(
          { name: 'anthropic-missing-key-app' },
          { useAi: false, env: { AI_PROVIDER: 'anthropic' } }
        )
      ).rejects.toThrow(/AI_API_KEY.*required.*Anthropic/i)
    }
  )

  test(
    'APP-AI-CONFIG-003: ANTHROPIC_API_KEY is accepted as alias when AI_API_KEY is not set',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: AI_PROVIDER=anthropic with ANTHROPIC_API_KEY set (but AI_API_KEY not set)
      await startServerWithSchema(
        { name: 'anthropic-alias-key-app' },
        { useAi: false, env: { AI_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: 'sk-ant-test' } }
      )

      // WHEN: Checking AI provider status
      const response = await request.get('/api/health')

      // THEN: AI initializes successfully using the ANTHROPIC_API_KEY alias
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.ai.provider).toBe('anthropic')
      expect(body.ai.status).toBe('configured')
    }
  )

  test(
    'APP-AI-CONFIG-004: Default model is claude-sonnet-5-6 when AI_MODEL is not set',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: AI_PROVIDER=anthropic with AI_API_KEY set, but AI_MODEL is NOT set
      await startServerWithSchema(
        { name: 'anthropic-default-model-app' },
        { useAi: false, env: { AI_PROVIDER: 'anthropic', AI_API_KEY: 'sk-ant-test-key' } }
      )

      // WHEN: Checking the AI configuration details
      const response = await request.get('/api/health')

      // THEN: The default model is claude-sonnet-5-6
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.ai.provider).toBe('anthropic')
      expect(body.ai.model).toBe('claude-sonnet-5-6')
    }
  )

  test(
    'APP-AI-CONFIG-055: A request to the default Claude model carries no temperature, even when the agent and AI_TEMPERATURE each set one, and the turn is answered',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai }) => {
      // GIVEN: an instance on Anthropic with no AI_MODEL, AI_TEMPERATURE=0.3, and
      // an agent that sets its own temperature
      const REPLY = 'Oak staircase, supply and fitting: 4,200 euros before tax.'
      await ai.seedResponse('oak staircase', REPLY)
      await startServerWithSchema(quoteDesk, {
        useAi: false,
        env: anthropicEnv(ai.getEnv({ provider: 'openai' })),
      })
      await createAuthenticatedMember({ email: 'claire@menuiserie.example' })

      // WHEN: a member asks the agent for a quote line
      const response = await request.post('/api/agents/quote-agent/chat', {
        data: { message: 'Word the oak staircase line', sessionId: 'claude055' },
      })

      // THEN: the turn is answered by the default model
      expect(response.status(), await response.text()).toBe(200)
      expect(((await response.json()) as { reply?: string }).reply).toBe(REPLY)
      const sent = await ai.getLastRequest()
      expect(sent?.body.model).toBe('claude-sonnet-5-6')

      // AND: the request names no temperature, which this model refuses
      expect(sent?.body).not.toHaveProperty('temperature')
    }
  )

  test(
    'APP-AI-CONFIG-056: A Claude model that accepts a temperature is still sent the one the agent sets',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai }) => {
      // GIVEN: the same instance, its operator having chosen Claude Haiku 4.5
      await ai.seedResponse('oak staircase', 'Oak staircase, supply and fitting.')
      await startServerWithSchema(quoteDesk, {
        useAi: false,
        env: anthropicEnv(ai.getEnv({ provider: 'openai' }), 'claude-haiku-4-5'),
      })
      await createAuthenticatedMember({ email: 'claire@menuiserie.example' })

      // WHEN: a member asks the agent for a quote line
      const response = await request.post('/api/agents/quote-agent/chat', {
        data: { message: 'Word the oak staircase line', sessionId: 'claude056' },
      })

      // THEN: the request names that model, with the agent's temperature
      expect(response.status(), await response.text()).toBe(200)
      const sent = await ai.getLastRequest()
      expect(sent?.body.model).toBe('claude-haiku-4-5')
      expect(sent?.body.temperature).toBe(0.2)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-CONFIG-ANTHROPIC-REGRESSION: developer can configure Anthropic Claude as AI provider',
    { tag: ['@regression', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai }) => {
      // GIVEN: Application with Anthropic AI provider configured via environment variables
      await startServerWithSchema(
        { name: 'anthropic-regression-app' },
        { useAi: false, env: { AI_PROVIDER: 'anthropic', AI_API_KEY: 'sk-ant-test-key' } }
      )

      await test.step('APP-AI-CONFIG-001: AI initializes with Anthropic backend', async () => {
        const response = await request.get('/api/health')
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.ai).toBeDefined()
        expect(body.ai.provider).toBe('anthropic')
        expect(body.ai.status).toBe('configured')
      })

      await test.step('APP-AI-CONFIG-003: ANTHROPIC_API_KEY accepted as alias', async () => {
        const response = await request.get('/api/health')
        const body = await response.json()
        // Provider should be anthropic regardless of which env var provided the key
        expect(body.ai.provider).toBe('anthropic')
      })

      await test.step('APP-AI-CONFIG-004: Default model is claude-sonnet-5-6', async () => {
        const response = await request.get('/api/health')
        const body = await response.json()
        expect(body.ai.model).toBe('claude-sonnet-5-6')
      })

      // Two reboot steps: a chat turn needs an agent, a sign-in and the fake
      // endpoint, and the second one another AI_MODEL.
      await test.step('APP-AI-CONFIG-055: the default Claude model is asked with no temperature', async () => {
        const REPLY = 'Oak staircase, supply and fitting: 4,200 euros before tax.'
        await ai.seedResponse('oak staircase', REPLY)
        await startServerWithSchema(quoteDesk, {
          useAi: false,
          freshDatabase: true,
          env: anthropicEnv(ai.getEnv({ provider: 'openai' })),
        })
        await createAuthenticatedMember({ email: 'claire@menuiserie.example' })
        const response = await request.post('/api/agents/quote-agent/chat', {
          data: { message: 'Word the oak staircase line', sessionId: 'claude055r' },
        })
        expect(response.status(), await response.text()).toBe(200)
        expect(((await response.json()) as { reply?: string }).reply).toBe(REPLY)
        const sent = await ai.getLastRequest()
        expect(sent?.body.model).toBe('claude-sonnet-5-6')
        expect(sent?.body).not.toHaveProperty('temperature')
      })

      await test.step('APP-AI-CONFIG-056: Claude Haiku 4.5 is sent the temperature the agent sets', async () => {
        await startServerWithSchema(quoteDesk, {
          useAi: false,
          freshDatabase: true,
          env: anthropicEnv(ai.getEnv({ provider: 'openai' }), 'claude-haiku-4-5'),
        })
        await createAuthenticatedMember({ email: 'claire@menuiserie.example' })
        const response = await request.post('/api/agents/quote-agent/chat', {
          data: { message: 'Word the oak staircase line', sessionId: 'claude056r' },
        })
        expect(response.status(), await response.text()).toBe(200)
        const sent = await ai.getLastRequest()
        expect(sent?.body.model).toBe('claude-haiku-4-5')
        expect(sent?.body.temperature).toBe(0.2)
      })

      // The negative case is stated as a boot REFUSAL, so it necessarily runs a
      // second server start. It sits at the end of the journey rather than in
      // the middle, where a deliberately failed boot would leave the steps
      // below without a server. (A sibling consolidated file,
      // `ai-missing-api-key-fails-startup.spec.ts`, states the same guard
      // across every provider; this step keeps the provider's own regression
      // able to fail on its own.)
      await test.step('APP-AI-CONFIG-002: AI_PROVIDER=anthropic with no AI_API_KEY refuses the boot, naming the variable and the provider', async () => {
        await expect(
          startServerWithSchema(
            { name: 'anthropic-regression-missing-key-app' },
            { useAi: false, env: { AI_PROVIDER: 'anthropic' } }
          )
        ).rejects.toThrow(/AI_API_KEY.*required.*Anthropic/i)
      })
    }
  )
})
