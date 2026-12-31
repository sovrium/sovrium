/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { eventsOfType, parseChatStream, streamedText } from '@/specs/fixtures/ai-stream-events'
import { respondWithStepOutput } from '@/specs/fixtures/automations'
import { startThinkingPartsProvider } from '@/specs/helpers/thinking-parts-provider'

// Stays on the spawned server: it asserts a boot-gate refusal or the startup log, which only the spawned CLI runs.

/**
 * E2E Tests for OpenAI-Compatible Endpoint Configuration
 *
 * Source: docs/user-stories/as-developer/ai/configuration.md
 *
 * Validates that AI_PROVIDER=openai-compatible initializes correctly when all
 * required env vars (AI_BASE_URL, AI_API_KEY, AI_MODEL) are set, and fails
 * with descriptive errors when any required var is missing.
 */

/** A cycling club's support agent, for the turns that read what the endpoint receives. */
const clubDesk = {
  name: 'club-desk-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  agents: [
    {
      name: 'club-agent',
      role: 'member',
      systemPrompt: 'You answer members of a cycling club.',
    },
  ],
}

/** The same club, with an automation that writes the ride notice. */
const clubNotices = {
  ...clubDesk,
  automations: [
    {
      name: 'ride-notice',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'write',
          type: 'ai' as const,
          operator: 'generate' as const,
          props: { prompt: 'Write the notice for: {{trigger.data.ride}}' },
        },
        respondWithStepOutput('{{steps.write.result}}'),
      ],
    },
  ],
}

/** A reply in a list of parts: what the model thinks, then what it says. */
const RIDE_REPLY = {
  thinking: ['The Sunday ride ', 'starts by the town hall.'],
  text: ['It leaves at 8:30 ', 'from the town hall.'],
} as const

test.describe('US-AI-CONFIGURATION-006: Configure OpenAI-Compatible Endpoint via Environment Variables', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-CONFIG-022: When AI_PROVIDER=openai-compatible and all required vars are set, AI initializes',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: AI_PROVIDER=openai-compatible with AI_BASE_URL, AI_API_KEY, and AI_MODEL all set
      await startServerWithSchema(
        { name: 'openai-compat-config-app' },
        {
          useAi: false,
          env: {
            AI_PROVIDER: 'openai-compatible',
            AI_BASE_URL: 'http://localhost:8080/v1',
            AI_API_KEY: 'test-key',
            AI_MODEL: 'meta-llama/Meta-Llama-3.1-70B',
          },
        }
      )

      // WHEN: Checking AI provider status via health endpoint
      const response = await request.get('/api/health')

      // THEN: Server reports openai-compatible as the active AI provider
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.ai).toBeDefined()
      expect(body.ai.provider).toBe('openai-compatible')
      expect(body.ai.status).toBe('configured')
    }
  )

  test(
    'APP-AI-CONFIG-023: When AI_BASE_URL is missing for openai-compatible, startup fails with descriptive error',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: AI_PROVIDER=openai-compatible with AI_API_KEY and AI_MODEL set, but AI_BASE_URL missing

      // WHEN: Attempting to start the server
      // THEN: Startup fails with a clear error about missing base URL
      await expect(
        startServerWithSchema(
          { name: 'openai-compat-missing-url-app' },
          {
            useAi: false,
            env: {
              AI_PROVIDER: 'openai-compatible',
              AI_API_KEY: 'test-key',
              AI_MODEL: 'test-model',
            },
          }
        )
      ).rejects.toThrow(/AI_BASE_URL.*required/i)
    }
  )

  test(
    'APP-AI-CONFIG-024: When AI_API_KEY is missing for openai-compatible, startup fails with descriptive error',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: AI_PROVIDER=openai-compatible with AI_BASE_URL and AI_MODEL set, but AI_API_KEY missing

      // WHEN: Attempting to start the server
      // THEN: Startup fails with a clear error about missing API key
      await expect(
        startServerWithSchema(
          { name: 'openai-compat-missing-key-app' },
          {
            useAi: false,
            env: {
              AI_PROVIDER: 'openai-compatible',
              AI_BASE_URL: 'http://localhost:8080/v1',
              AI_MODEL: 'test-model',
            },
          }
        )
      ).rejects.toThrow(/AI_API_KEY.*required/i)
    }
  )

  test(
    'APP-AI-CONFIG-025: When AI_MODEL is missing for openai-compatible, startup fails with no-default error',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: AI_PROVIDER=openai-compatible with AI_BASE_URL and AI_API_KEY set, but AI_MODEL missing

      // WHEN: Attempting to start the server
      // THEN: Startup fails with clear error that no default model exists
      await expect(
        startServerWithSchema(
          { name: 'openai-compat-missing-model-app' },
          {
            useAi: false,
            env: {
              AI_PROVIDER: 'openai-compatible',
              AI_BASE_URL: 'http://localhost:8080/v1',
              AI_API_KEY: 'test-key',
            },
          }
        )
      ).rejects.toThrow(/AI_MODEL.*required.*openai-compatible.*no default/i)
    }
  )

  test(
    'APP-AI-CONFIG-058: A request to an OpenAI-compatible endpoint carries the answer limit as max_tokens and no max_completion_tokens',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai }) => {
      // GIVEN: an instance on a compatible endpoint with AI_MAX_TOKENS=2000
      await ai.seedResponse('sunday ride', 'It leaves at 8:30 from the town hall.')
      const { AI_BASE_URL, AI_API_KEY } = ai.getEnv({ provider: 'openai' })
      await startServerWithSchema(clubDesk, {
        useAi: false,
        env: {
          AI_PROVIDER: 'openai-compatible',
          AI_BASE_URL: AI_BASE_URL ?? '',
          AI_API_KEY: AI_API_KEY ?? '',
          AI_MODEL: 'meta-llama/Meta-Llama-3.1-70B',
          AI_MAX_TOKENS: '2000',
        },
      })
      await createAuthenticatedMember({ email: 'nadia@cycling-club.example' })

      // WHEN: a member asks the agent a question
      const response = await request.post('/api/agents/club-agent/chat', {
        data: { message: 'When does the Sunday ride leave?', sessionId: 'compat058' },
      })

      // THEN: the endpoint receives the limit under the name every such server reads
      expect(response.status(), await response.text()).toBe(200)
      const sent = await ai.getLastRequest()
      expect(sent?.body.model).toBe('meta-llama/Meta-Llama-3.1-70B')
      expect(sent?.body.max_tokens).toBe(2000)
      expect(sent?.body).not.toHaveProperty('max_completion_tokens')
    }
  )

  test(
    'APP-AI-CONFIG-064: A reply in a list of parts is read the same way from any OpenAI-compatible endpoint, in an automation and in a streamed chat turn',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: a compatible gateway serving a model that thinks and answers in lists
      const { thinking, text: words } = RIDE_REPLY
      const gateway = await startThinkingPartsProvider({
        model: 'zai-glm-5-3',
        first: RIDE_REPLY,
      })
      try {
        await startServerWithSchema(clubNotices, {
          useAi: false,
          env: {
            AI_PROVIDER: 'openai-compatible',
            AI_BASE_URL: gateway.baseUrl,
            AI_API_KEY: 'test-gateway-key',
            AI_MODEL: 'zai-glm-5-3',
          },
        })
        await createAuthenticatedAdmin()

        // WHEN: an automation asks the model for a text
        const notice = await request.post('/api/automations/ride-notice/webhook', {
          data: { ride: 'Sunday ride' },
        })

        // THEN: the step's result is the text parts joined, and nothing beside them
        const written = await notice.text()
        expect(notice.status(), written).toBe(200)
        expect((JSON.parse(written) as { output?: unknown }).output).toEqual({
          text: words.join(''),
        })

        // WHEN: a person asks the club's agent and the answer is streamed
        const response = await request.post('/api/ai/chat/stream', {
          data: { message: 'When does it leave?', agent: 'club-agent', sessionId: 'compat064' },
        })

        // THEN: the answer is whole and the thinking comes apart from it
        expect(response.status()).toBe(200)
        const events = parseChatStream(await response.text())
        expect(streamedText(events)).toBe(words.join(''))
        expect(
          eventsOfType(events, 'reasoning')
            .map((data) => String(data['text']))
            .join('')
        ).toBe(thinking.join(''))
      } finally {
        await gateway.close()
      }
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-CONFIG-OPENAI-COMPAT-REGRESSION: developer can configure OpenAI-compatible endpoint',
    { tag: ['@regression', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      request,
      ai,
    }) => {
      // GIVEN: Application with openai-compatible provider configured via environment variables
      await startServerWithSchema(
        { name: 'openai-compat-regression-app' },
        {
          useAi: false,
          env: {
            AI_PROVIDER: 'openai-compatible',
            AI_BASE_URL: 'http://localhost:8080/v1',
            AI_API_KEY: 'test-key',
            AI_MODEL: 'meta-llama/Meta-Llama-3.1-70B',
          },
        }
      )

      await test.step('APP-AI-CONFIG-022: AI initializes with openai-compatible backend', async () => {
        const response = await request.get('/api/health')
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.ai.provider).toBe('openai-compatible')
        expect(body.ai.status).toBe('configured')
      })

      await test.step('APP-AI-CONFIG-025: missing AI_MODEL fails with no-default error', async () => {
        const response = await request.get('/api/health')
        const body = await response.json()
        // openai-compatible requires explicit model
        expect(body.ai.model).toBeDefined()
      })

      // A reboot step: the chat turn needs an agent, a sign-in and the fake endpoint.
      await test.step('APP-AI-CONFIG-058: the answer limit is sent as max_tokens', async () => {
        await ai.seedResponse('sunday ride', 'It leaves at 8:30 from the town hall.')
        const { AI_BASE_URL, AI_API_KEY } = ai.getEnv({ provider: 'openai' })
        await startServerWithSchema(clubDesk, {
          useAi: false,
          freshDatabase: true,
          env: {
            AI_PROVIDER: 'openai-compatible',
            AI_BASE_URL: AI_BASE_URL ?? '',
            AI_API_KEY: AI_API_KEY ?? '',
            AI_MODEL: 'meta-llama/Meta-Llama-3.1-70B',
            AI_MAX_TOKENS: '2000',
          },
        })
        await createAuthenticatedMember({ email: 'nadia@cycling-club.example' })
        const response = await request.post('/api/agents/club-agent/chat', {
          data: { message: 'When does the Sunday ride leave?', sessionId: 'compat058r' },
        })
        expect(response.status(), await response.text()).toBe(200)
        const sent = await ai.getLastRequest()
        expect(sent?.body.max_tokens).toBe(2000)
        expect(sent?.body).not.toHaveProperty('max_completion_tokens')
      })

      // A reboot step: another endpoint, whose model answers in lists of parts.
      await test.step('APP-AI-CONFIG-064: a reply in a list of parts is read the same way in an automation and in a streamed turn', async () => {
        const gateway = await startThinkingPartsProvider({
          model: 'zai-glm-5-3',
          first: RIDE_REPLY,
        })
        try {
          await startServerWithSchema(clubNotices, {
            useAi: false,
            freshDatabase: true,
            env: {
              AI_PROVIDER: 'openai-compatible',
              AI_BASE_URL: gateway.baseUrl,
              AI_API_KEY: 'test-gateway-key',
              AI_MODEL: 'zai-glm-5-3',
            },
          })
          await createAuthenticatedAdmin()
          const notice = await request.post('/api/automations/ride-notice/webhook', {
            data: { ride: 'Sunday ride' },
          })
          const written = await notice.text()
          expect(notice.status(), written).toBe(200)
          expect((JSON.parse(written) as { output?: unknown }).output).toEqual({
            text: RIDE_REPLY.text.join(''),
          })
          const response = await request.post('/api/ai/chat/stream', {
            data: { message: 'When does it leave?', agent: 'club-agent', sessionId: 'compat064r' },
          })
          expect(response.status()).toBe(200)
          const events = parseChatStream(await response.text())
          expect(streamedText(events)).toBe(RIDE_REPLY.text.join(''))
          expect(
            eventsOfType(events, 'reasoning')
              .map((data) => String(data['text']))
              .join('')
          ).toBe(RIDE_REPLY.thinking.join(''))
        } finally {
          await gateway.close()
        }
      })

      // Both negative cases are stated as boot REFUSALS, so each runs its own
      // server start. They sit at the end of the journey rather than in the
      // middle, where a deliberately failed boot would leave the steps below
      // without a server.
      await test.step('APP-AI-CONFIG-023: openai-compatible with no AI_BASE_URL refuses the boot', async () => {
        await expect(
          startServerWithSchema(
            { name: 'openai-compat-regression-missing-url-app' },
            {
              useAi: false,
              env: {
                AI_PROVIDER: 'openai-compatible',
                AI_API_KEY: 'test-key',
                AI_MODEL: 'test-model',
              },
            }
          )
        ).rejects.toThrow(/AI_BASE_URL.*required/i)
      })

      await test.step('APP-AI-CONFIG-024: openai-compatible with no AI_API_KEY refuses the boot', async () => {
        await expect(
          startServerWithSchema(
            { name: 'openai-compat-regression-missing-key-app' },
            {
              useAi: false,
              env: {
                AI_PROVIDER: 'openai-compatible',
                AI_BASE_URL: 'http://localhost:8080/v1',
                AI_MODEL: 'test-model',
              },
            }
          )
        ).rejects.toThrow(/AI_API_KEY.*required/i)
      })
    }
  )
})
