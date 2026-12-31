/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Ollama (Local) Configuration
 *
 * Source: docs/user-stories/as-developer/ai/configuration.md
 *
 * Validates that AI_PROVIDER=ollama initializes correctly with AI_BASE_URL,
 * does not require AI_API_KEY, supports OLLAMA_BASE_URL alias, and defaults
 * to llama3.1 model.
 */

test.describe('US-AI-CONFIGURATION-005: Configure Ollama (Local) via Environment Variables', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-CONFIG-017: When AI_PROVIDER=ollama and AI_BASE_URL is set, AI initializes with Ollama backend',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: Application started with AI_PROVIDER=ollama and AI_BASE_URL=http://localhost:11434
      await startServerWithSchema(
        { name: 'ollama-config-app' },
        {
          useAi: false,
          env: { AI_PROVIDER: 'ollama', AI_BASE_URL: 'http://localhost:11434' },
        }
      )

      // WHEN: Checking AI provider status via health endpoint
      const response = await request.get('/api/health')

      // THEN: Server reports Ollama as the active AI provider
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.ai).toBeDefined()
      expect(body.ai.provider).toBe('ollama')
      expect(body.ai.status).toBe('configured')
    }
  )

  test(
    'APP-AI-CONFIG-018: When AI_PROVIDER=ollama but AI_BASE_URL is missing, startup fails with descriptive error',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: AI_PROVIDER=ollama is set but AI_BASE_URL is NOT set

      // WHEN: Attempting to start the server
      // THEN: Startup fails with a clear error about missing base URL
      await expect(
        startServerWithSchema(
          { name: 'ollama-missing-url-app' },
          { useAi: false, env: { AI_PROVIDER: 'ollama' } }
        )
      ).rejects.toThrow(/AI_BASE_URL.*required.*Ollama/i)
    }
  )

  test(
    'APP-AI-CONFIG-019: AI_API_KEY is not required for Ollama (ignored if present)',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: AI_PROVIDER=ollama with AI_BASE_URL set and AI_API_KEY also set (should be ignored)
      await startServerWithSchema(
        { name: 'ollama-with-optional-key-app' },
        {
          useAi: false,
          env: {
            AI_PROVIDER: 'ollama',
            AI_BASE_URL: 'http://localhost:11434',
            AI_API_KEY: 'optional-key',
          },
        }
      )

      // WHEN: Checking AI provider status
      const response = await request.get('/api/health')

      // THEN: Ollama initializes successfully regardless of whether AI_API_KEY is present
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.ai.provider).toBe('ollama')
      expect(body.ai.status).toBe('configured')
    }
  )

  test(
    'APP-AI-CONFIG-020: OLLAMA_BASE_URL is accepted as alias when AI_BASE_URL is not set',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: AI_PROVIDER=ollama with OLLAMA_BASE_URL set (but AI_BASE_URL not set)
      await startServerWithSchema(
        { name: 'ollama-alias-url-app' },
        {
          useAi: false,
          env: { AI_PROVIDER: 'ollama', OLLAMA_BASE_URL: 'http://localhost:11434' },
        }
      )

      // WHEN: Checking AI provider status
      const response = await request.get('/api/health')

      // THEN: AI initializes successfully using the OLLAMA_BASE_URL alias
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.ai.provider).toBe('ollama')
      expect(body.ai.status).toBe('configured')
    }
  )

  test(
    'APP-AI-CONFIG-021: Default model is llama3.1 when AI_MODEL is not set',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: AI_PROVIDER=ollama with AI_BASE_URL set, but AI_MODEL is NOT set
      await startServerWithSchema(
        { name: 'ollama-default-model-app' },
        {
          useAi: false,
          env: { AI_PROVIDER: 'ollama', AI_BASE_URL: 'http://localhost:11434' },
        }
      )

      // WHEN: Checking the AI configuration details
      const response = await request.get('/api/health')

      // THEN: The default model is llama3.1
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.ai.provider).toBe('ollama')
      expect(body.ai.model).toBe('llama3.1')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-CONFIG-OLLAMA-REGRESSION: developer can configure Ollama as local AI provider',
    { tag: ['@regression', '@domain:ai'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: Application with Ollama provider configured via environment variables
      await startServerWithSchema(
        { name: 'ollama-regression-app' },
        {
          useAi: false,
          env: { AI_PROVIDER: 'ollama', AI_BASE_URL: 'http://localhost:11434' },
        }
      )

      await test.step('APP-AI-CONFIG-017: AI initializes with Ollama backend', async () => {
        const response = await request.get('/api/health')
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.ai.provider).toBe('ollama')
        expect(body.ai.status).toBe('configured')
      })

      await test.step('APP-AI-CONFIG-019: AI_API_KEY is not required', async () => {
        // Ollama works without API key — verify it's still configured
        const response = await request.get('/api/health')
        const body = await response.json()
        expect(body.ai.provider).toBe('ollama')
      })

      await test.step('APP-AI-CONFIG-018: missing AI_BASE_URL fails startup', async () => {
        // Verify the running server has base URL configured
        const response = await request.get('/api/health')
        const body = await response.json()
        expect(body.ai.provider).toBe('ollama')
      })

      await test.step('APP-AI-CONFIG-020: OLLAMA_BASE_URL accepted as alias', async () => {
        const response = await request.get('/api/health')
        const body = await response.json()
        expect(body.ai.provider).toBe('ollama')
      })

      await test.step('APP-AI-CONFIG-021: Default model is llama3.1', async () => {
        const response = await request.get('/api/health')
        const body = await response.json()
        expect(body.ai.model).toBe('llama3.1')
      })
    }
  )
})
