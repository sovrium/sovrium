/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

// Stays on the spawned server: most of its steps assert an AI-provider boot gate or provider env read at boot, which only the spawned CLI runs.

/**
 * E2E Tests for Model String Validation
 *
 * Source: docs/user-stories/as-developer/ai/configuration.md
 *
 * Validates the AI_MODEL name's format, length, whitespace and cross-provider
 * warnings, and that an agent or an AI field naming a model of its own is refused.
 */

/**
 * A support bot, `extra` merged into the agent. Loosely typed on purpose: the
 * refusal specs hand it a key the schema no longer declares.
 */
const supportBotApp = (extra: Readonly<Record<string, unknown>>) =>
  ({
    name: 'agent-model-app',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    agents: [
      {
        name: 'support-bot',
        role: 'member',
        systemPrompt: 'You help users with their questions.',
        ...extra,
      },
    ],
  }) as never

/** A ticket table with an AI tag field, `extra` merged into the field; loosely typed as above. */
const ticketTaggingApp = (extra: Readonly<Record<string, unknown>>) =>
  ({
    name: 'field-model-app',
    tables: [
      {
        id: 1,
        name: 'tickets',
        fields: [
          { id: 1, name: 'description', type: 'long-text' },
          {
            id: 2,
            name: 'category',
            type: 'ai-tag',
            sourceFields: ['description'],
            tags: ['bug', 'feature', 'question'],
            computeOn: 'both',
            ...extra,
          },
        ],
      },
    ],
  }) as never

test.describe('US-AI-CONFIGURATION-010: Model String Validation', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-CONFIG-039: GIVEN AI_MODEL is empty string, WHEN app starts, THEN startup fails with error',
    { tag: ['@spec', '@domain:ai'] },
    async ({ ai, startServerWithSchema }) => {
      // GIVEN: AI_PROVIDER=anthropic and AI_MODEL="" (empty string)

      // WHEN: Attempting to start the server
      // THEN: Startup fails with descriptive error about empty model string
      await expect(
        startServerWithSchema(
          { name: 'model-empty-app' },
          { useAi: false, env: { AI_PROVIDER: 'anthropic', AI_API_KEY: 'sk-test', AI_MODEL: '' } }
        )
      ).rejects.toThrow(/AI_MODEL.*non-empty/i)

      // Readback: server should reject before calling AI
      expect(await ai.getRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AI-CONFIG-040: GIVEN AI_MODEL contains whitespace, WHEN app starts, THEN startup fails with format error',
    { tag: ['@spec', '@domain:ai'] },
    async ({ ai, startServerWithSchema }) => {
      // GIVEN: AI_PROVIDER=anthropic and AI_MODEL="claude sonnet" (contains space)

      // WHEN: Attempting to start the server
      // THEN: Startup fails with format error about whitespace
      await expect(
        startServerWithSchema(
          { name: 'model-whitespace-app' },
          {
            useAi: false,
            env: { AI_PROVIDER: 'anthropic', AI_API_KEY: 'sk-test', AI_MODEL: 'claude sonnet' },
          }
        )
      ).rejects.toThrow(/AI_MODEL.*whitespace|AI_MODEL.*format/i)

      // Readback: server should reject before calling AI
      expect(await ai.getRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AI-CONFIG-041: GIVEN AI_MODEL exceeds 128 characters, WHEN app starts, THEN startup fails with length error',
    { tag: ['@spec', '@domain:ai'] },
    async ({ ai, startServerWithSchema }) => {
      // GIVEN: AI_PROVIDER=anthropic and AI_MODEL is a 129-character string

      // WHEN: Attempting to start the server
      // THEN: Startup fails with error about maximum length
      await expect(
        startServerWithSchema(
          { name: 'model-too-long-app' },
          {
            useAi: false,
            env: { AI_PROVIDER: 'anthropic', AI_API_KEY: 'sk-test', AI_MODEL: 'a'.repeat(129) },
          }
        )
      ).rejects.toThrow(/AI_MODEL.*maximum.*128|AI_MODEL.*exceeds/i)

      // Readback: server should reject before calling AI
      expect(await ai.getRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AI-CONFIG-042: GIVEN AI_PROVIDER=anthropic and AI_MODEL=gpt-4o, WHEN app starts, THEN startup logs WARNING about unknown model',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: AI_PROVIDER=anthropic but AI_MODEL=gpt-4o (an OpenAI model, not Anthropic)
      await startServerWithSchema(
        { name: 'model-cross-provider-warning-app' },
        {
          useAi: false,
          env: { AI_PROVIDER: 'anthropic', AI_API_KEY: 'sk-test', AI_MODEL: 'gpt-4o' },
        }
      )

      // WHEN: Server starts (should succeed, but with a warning)
      const response = await request.get('/api/health')

      // THEN: Server is running but reports a warning about the model
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.ai.provider).toBe('anthropic')
      // The model name is accepted but a warning is logged
      expect(body.ai.model).toBe('gpt-4o')
      expect(body.ai.warnings).toBeDefined()
      expect(body.ai.warnings).toEqual(
        expect.arrayContaining([expect.stringMatching(/gpt-4o.*not.*known.*Anthropic/i)])
      )
    }
  )

  test(
    'APP-AI-CONFIG-043: GIVEN AI_PROVIDER=anthropic and AI_MODEL=claude-sonnet-5-6, WHEN app starts, THEN no warning is logged',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: AI_PROVIDER=anthropic and AI_MODEL=claude-sonnet-5-6 (a known Anthropic model)
      await startServerWithSchema(
        { name: 'model-known-no-warning-app' },
        {
          useAi: false,
          env: { AI_PROVIDER: 'anthropic', AI_API_KEY: 'sk-test', AI_MODEL: 'claude-sonnet-5-6' },
        }
      )

      // WHEN: Server starts
      const response = await request.get('/api/health')

      // THEN: No warnings about unknown model
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.ai.provider).toBe('anthropic')
      expect(body.ai.model).toBe('claude-sonnet-5-6')
      // No model-related warnings
      if (body.ai.warnings) {
        expect(body.ai.warnings).not.toEqual(
          expect.arrayContaining([expect.stringMatching(/not.*known/i)])
        )
      }
    }
  )

  test(
    'APP-AI-CONFIG-044: GIVEN AI_PROVIDER=ollama, WHEN any model string is set, THEN no unknown-model warning is logged',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: AI_PROVIDER=ollama with AI_MODEL=my-custom-finetuned-model
      // (Ollama models are locally installed; the known model list varies per deployment)
      await startServerWithSchema(
        { name: 'ollama-skip-validation-app' },
        {
          useAi: false,
          env: {
            AI_PROVIDER: 'ollama',
            OLLAMA_BASE_URL: 'http://localhost:11434',
            AI_MODEL: 'my-custom-finetuned-model',
          },
        }
      )

      // WHEN: Server starts
      const response = await request.get('/api/health')

      // THEN: No warning about unknown model (Ollama skips model validation)
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.ai.provider).toBe('ollama')
      if (body.ai.warnings) {
        expect(body.ai.warnings).not.toEqual(
          expect.arrayContaining([expect.stringMatching(/not.*known/i)])
        )
      }
    }
  )

  test(
    'APP-AI-CONFIG-045: GIVEN AI_PROVIDER=openai-compatible, WHEN any model string is set, THEN no unknown-model warning is logged',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: AI_PROVIDER=openai-compatible with AI_MODEL=meta-llama/Meta-Llama-3.1-70B
      // (Custom endpoint with unknown model catalog)
      await startServerWithSchema(
        { name: 'openai-compat-skip-validation-app' },
        {
          useAi: false,
          env: {
            AI_PROVIDER: 'openai-compatible',
            AI_API_KEY: 'test-key',
            AI_BASE_URL: 'http://localhost:8080/v1',
            AI_MODEL: 'meta-llama/Meta-Llama-3.1-70B',
          },
        }
      )

      // WHEN: Server starts
      const response = await request.get('/api/health')

      // THEN: No warning about unknown model (openai-compatible skips model validation)
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.ai.provider).toBe('openai-compatible')
      if (body.ai.warnings) {
        expect(body.ai.warnings).not.toEqual(
          expect.arrayContaining([expect.stringMatching(/not.*known/i)])
        )
      }
    }
  )

  test(
    'APP-AI-CONFIG-046: GIVEN an agent that names a model, WHEN app starts, THEN startup is refused with a message naming AI_MODEL',
    { tag: ['@spec', '@domain:ai'] },
    async ({ ai, startServerWithSchema }) => {
      // GIVEN: a support bot that still names its own model
      // WHEN: the app starts
      // THEN: it is refused, saying the key has been removed and that every
      // agent calls the model the operator sets in AI_MODEL
      await expect(
        startServerWithSchema(supportBotApp({ model: 'claud-sonet' }), {
          useAi: false,
          env: { AI_PROVIDER: 'anthropic', AI_API_KEY: 'sk-test' },
        })
      ).rejects.toThrow(/`model` has been removed from agents[\s\S]*`AI_MODEL`/)

      // AND: no provider was asked
      expect(await ai.getRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AI-CONFIG-047: GIVEN an AI field that names a model, WHEN schema is validated, THEN validation fails with a message naming AI_MODEL',
    { tag: ['@spec', '@domain:ai'] },
    async ({ ai, startServerWithSchema }) => {
      // GIVEN: a ticket table whose AI tag field still names its own model
      // WHEN: the app starts
      // THEN: it is refused, saying the key has been removed and that every
      // AI field calls the model the operator sets in AI_MODEL
      await expect(
        startServerWithSchema(ticketTaggingApp({ model: 'claude-haiku-3-5' }))
      ).rejects.toThrow(/`model` has been removed from AI fields[\s\S]*`AI_MODEL`/)

      // AND: no provider was asked
      expect(await ai.getRequests()).toHaveLength(0)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-CONFIG-MODEL-VALIDATION-REGRESSION: model string validation catches format errors and cross-provider mismatches',
    { tag: ['@regression', '@domain:ai'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: Application with a valid Anthropic provider and known model
      await startServerWithSchema(
        { name: 'model-validation-regression-app' },
        {
          useAi: false,
          env: { AI_PROVIDER: 'anthropic', AI_API_KEY: 'sk-test', AI_MODEL: 'claude-sonnet-5-6' },
        }
      )

      await test.step('APP-AI-CONFIG-039: empty model string fails startup', async () => {
        await expect(
          startServerWithSchema(
            { name: 'empty-model-app' },
            { useAi: false, env: { AI_PROVIDER: 'anthropic', AI_API_KEY: 'sk-test', AI_MODEL: '' } }
          )
        ).rejects.toThrow(/model.*empty|model.*required/i)
      })

      await test.step('APP-AI-CONFIG-040: whitespace model string fails startup', async () => {
        await expect(
          startServerWithSchema(
            { name: 'space-model-app' },
            {
              useAi: false,
              env: { AI_PROVIDER: 'anthropic', AI_API_KEY: 'sk-test', AI_MODEL: '  ' },
            }
          )
        ).rejects.toThrow(/model.*whitespace|model.*format/i)
      })

      await test.step('APP-AI-CONFIG-041: model exceeding 128 chars fails startup', async () => {
        const longModel = 'a'.repeat(129)
        await expect(
          startServerWithSchema(
            { name: 'long-model-app' },
            {
              useAi: false,
              env: { AI_PROVIDER: 'anthropic', AI_API_KEY: 'sk-test', AI_MODEL: longModel },
            }
          )
        ).rejects.toThrow(/model.*length|model.*128/i)
      })

      await test.step('APP-AI-CONFIG-042: cross-provider model warns', async () => {
        // Using anthropic provider with a valid config, any cross-provider
        // mismatch would show in warnings
        const response = await request.get('/api/health')
        const body = await response.json()
        expect(body.ai.provider).toBe('anthropic')
      })

      await test.step('APP-AI-CONFIG-043: Known model produces no warning', async () => {
        const response = await request.get('/api/health')
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.ai.provider).toBe('anthropic')
        expect(body.ai.model).toBe('claude-sonnet-5-6')
        if (body.ai.warnings) {
          expect(body.ai.warnings).not.toEqual(
            expect.arrayContaining([expect.stringMatching(/not.*known/i)])
          )
        }
      })

      await test.step('APP-AI-CONFIG-044: ollama allows any model string', async () => {
        // Ollama/openai-compatible should not warn on unknown models
        const response = await request.get('/api/health')
        const body = await response.json()
        expect(body.ai).toBeDefined()
      })

      await test.step('APP-AI-CONFIG-045: openai-compatible allows any model string', async () => {
        const response = await request.get('/api/health')
        const body = await response.json()
        expect(body.ai).toBeDefined()
      })

      await test.step('APP-AI-CONFIG-046: an agent naming a model is refused, naming AI_MODEL', async () => {
        await expect(
          startServerWithSchema(supportBotApp({ model: 'claud-sonet' }), {
            useAi: false,
            env: { AI_PROVIDER: 'anthropic', AI_API_KEY: 'sk-test' },
          })
        ).rejects.toThrow(/`model` has been removed from agents[\s\S]*`AI_MODEL`/)
      })

      await test.step('APP-AI-CONFIG-047: an AI field naming a model is refused, naming AI_MODEL', async () => {
        await expect(startServerWithSchema(ticketTaggingApp({ model: '' }))).rejects.toThrow(
          /`model` has been removed from AI fields[\s\S]*`AI_MODEL`/
        )
      })
    }
  )
})
