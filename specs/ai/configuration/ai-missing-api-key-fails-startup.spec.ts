/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

// Stays on the spawned server: most of its steps assert an AI-provider boot gate or provider env read at boot, which only the spawned CLI runs.

/**
 * E2E Tests for AI Missing API Key Startup Failure (Consolidated)
 *
 * Source: docs/user-stories/as-developer/ai/configuration.md
 *
 * The missing-key startup failure is asserted here for every provider, which:
 *   (a) makes the contract a single discoverable artifact,
 *   (b) ensures every provider receives the same negative-path treatment,
 *   (c) lets the per-provider config specs focus on POSITIVE wire-format
 *       verification.
 *
 * Contract: When `AI_PROVIDER=<provider>` is set but the corresponding API key
 * env var is missing, `startServerWithSchema()` MUST throw at startup with a
 * descriptive error naming both the provider AND the missing env var. Ollama
 * is the exception — it does not require an API key.
 */

test.describe('US-AI-CONFIGURATION-012: AI Missing API Key Fails Startup', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-CONFIG-MISSING-KEY-001: AI_PROVIDER=openai without AI_API_KEY fails startup',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: An app configured with AI_PROVIDER=openai but no AI_API_KEY env var
      // WHEN: The runtime attempts to start the server
      // THEN: Startup throws an error naming OpenAI and the missing AI_API_KEY (implicit via .rejects.toThrow)
      await expect(
        startServerWithSchema(
          { name: 'openai-missing-key-app' },
          { useAi: false, env: { AI_PROVIDER: 'openai' } }
        )
      ).rejects.toThrow(/AI_API_KEY.*required.*OpenAI/i)
    }
  )

  test(
    'APP-AI-CONFIG-MISSING-KEY-002: AI_PROVIDER=anthropic without AI_API_KEY/ANTHROPIC_API_KEY fails startup',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: An app configured with AI_PROVIDER=anthropic but no AI_API_KEY or ANTHROPIC_API_KEY env var
      // WHEN: The runtime attempts to start the server
      // THEN: Startup throws an error naming Anthropic and the missing key (implicit via .rejects.toThrow)
      await expect(
        startServerWithSchema(
          { name: 'anthropic-missing-key-app' },
          { useAi: false, env: { AI_PROVIDER: 'anthropic' } }
        )
      ).rejects.toThrow(/AI_API_KEY.*required.*Anthropic/i)
    }
  )

  test(
    'APP-AI-CONFIG-MISSING-KEY-003: AI_PROVIDER=gemini without GOOGLE_API_KEY/AI_API_KEY fails startup',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: An app configured with AI_PROVIDER=gemini but no AI_API_KEY or GOOGLE_API_KEY env var
      // WHEN: The runtime attempts to start the server
      // THEN: Startup throws an error naming Gemini and the missing key (implicit via .rejects.toThrow)
      await expect(
        startServerWithSchema(
          { name: 'gemini-missing-key-app' },
          { useAi: false, env: { AI_PROVIDER: 'gemini' } }
        )
      ).rejects.toThrow(/(AI_API_KEY|GOOGLE_API_KEY).*required.*Gemini/i)
    }
  )

  test(
    'APP-AI-CONFIG-MISSING-KEY-004: AI_PROVIDER=mistral without MISTRAL_API_KEY/AI_API_KEY fails startup',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: An app configured with AI_PROVIDER=mistral but no AI_API_KEY or MISTRAL_API_KEY env var
      // WHEN: The runtime attempts to start the server
      // THEN: Startup throws an error naming Mistral and the missing key (implicit via .rejects.toThrow)
      await expect(
        startServerWithSchema(
          { name: 'mistral-missing-key-app' },
          { useAi: false, env: { AI_PROVIDER: 'mistral' } }
        )
      ).rejects.toThrow(/(AI_API_KEY|MISTRAL_API_KEY).*required.*Mistral/i)
    }
  )

  test(
    'APP-AI-CONFIG-MISSING-KEY-005: AI_PROVIDER=openai-compatible without AI_API_KEY fails startup',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: An app configured with AI_PROVIDER=openai-compatible and AI_BASE_URL but no AI_API_KEY
      // WHEN: The runtime attempts to start the server
      // THEN: Startup throws an error naming openai-compatible and the missing AI_API_KEY (implicit via .rejects.toThrow)
      await expect(
        startServerWithSchema(
          { name: 'openai-compat-missing-key-app' },
          {
            useAi: false,
            env: { AI_PROVIDER: 'openai-compatible', AI_BASE_URL: 'http://localhost:8080/v1' },
          }
        )
      ).rejects.toThrow(/AI_API_KEY.*required.*openai-compatible/i)
    }
  )

  test(
    'APP-AI-CONFIG-MISSING-KEY-006: AI_PROVIDER=ollama starts SUCCESSFULLY without an API key (no key required)',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: AI_PROVIDER=ollama with no API key (Ollama doesn't require auth)
      await startServerWithSchema(
        { name: 'ollama-no-key-app' },
        {
          useAi: false,
          env: { AI_PROVIDER: 'ollama', OLLAMA_BASE_URL: 'http://localhost:11434' },
        }
      )

      // WHEN: Health endpoint is queried
      const response = await request.get('/api/health')

      // THEN: Server starts cleanly; provider is reported as Ollama
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.ai?.provider).toBe('ollama')
      expect(body.ai?.status).toBe('configured')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-CONFIG-MISSING-KEY-REGRESSION: missing-key startup failure contract holds across all providers',
    { tag: ['@regression', '@domain:ai'] },
    async ({ startServerWithSchema, request }) => {
      await test.step('APP-AI-CONFIG-MISSING-KEY-001: openai requires AI_API_KEY', async () => {
        await expect(
          startServerWithSchema(
            { name: 'openai-regression-app' },
            { useAi: false, env: { AI_PROVIDER: 'openai' } }
          )
        ).rejects.toThrow(/AI_API_KEY.*required.*OpenAI/i)
      })

      await test.step('APP-AI-CONFIG-MISSING-KEY-002: anthropic requires AI_API_KEY or ANTHROPIC_API_KEY', async () => {
        await expect(
          startServerWithSchema(
            { name: 'anthropic-regression-app' },
            { useAi: false, env: { AI_PROVIDER: 'anthropic' } }
          )
        ).rejects.toThrow(/AI_API_KEY.*required.*Anthropic/i)
      })

      await test.step('APP-AI-CONFIG-MISSING-KEY-003: gemini requires AI_API_KEY or GOOGLE_API_KEY', async () => {
        await expect(
          startServerWithSchema(
            { name: 'gemini-regression-app' },
            { useAi: false, env: { AI_PROVIDER: 'gemini' } }
          )
        ).rejects.toThrow(/(AI_API_KEY|GOOGLE_API_KEY).*required.*Gemini/i)
      })

      await test.step('APP-AI-CONFIG-MISSING-KEY-004: mistral requires AI_API_KEY or MISTRAL_API_KEY', async () => {
        await expect(
          startServerWithSchema(
            { name: 'mistral-regression-app' },
            { useAi: false, env: { AI_PROVIDER: 'mistral' } }
          )
        ).rejects.toThrow(/(AI_API_KEY|MISTRAL_API_KEY).*required.*Mistral/i)
      })

      await test.step('APP-AI-CONFIG-MISSING-KEY-005: openai-compatible requires AI_API_KEY', async () => {
        await expect(
          startServerWithSchema(
            { name: 'openai-compat-regression-app' },
            {
              useAi: false,
              env: { AI_PROVIDER: 'openai-compatible', AI_BASE_URL: 'http://localhost:8080/v1' },
            }
          )
        ).rejects.toThrow(/AI_API_KEY.*required.*openai-compatible/i)
      })

      await test.step('APP-AI-CONFIG-MISSING-KEY-006: ollama starts WITHOUT any API key', async () => {
        await startServerWithSchema(
          { name: 'ollama-regression-app' },
          {
            useAi: false,
            env: { AI_PROVIDER: 'ollama', OLLAMA_BASE_URL: 'http://localhost:11434' },
          }
        )
        const response = await request.get('/api/health')
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.ai?.provider).toBe('ollama')
      })
    }
  )
})
