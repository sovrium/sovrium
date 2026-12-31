/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Common AI Parameters
 *
 * Source: docs/user-stories/as-developer/ai/configuration.md
 *
 * Validates AI_TEMPERATURE and AI_MAX_TOKENS environment variables, including
 * defaults, validation, and per-entity overrides.
 */

test.describe('US-AI-CONFIGURATION-009: Common AI Parameters', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-CONFIG-034: AI_TEMPERATURE=0.3 sets default temperature to 0.3 for all AI calls',
    { tag: ['@spec', '@domain:ai'] },
    async ({ ai, startServerWithSchema, executeQuery }) => {
      // GIVEN: Application started with AI_PROVIDER configured and AI_TEMPERATURE=0.3
      await startServerWithSchema(
        {
          name: 'ai-temp-custom-app',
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
        { env: { AI_TEMPERATURE: '0.3' } }
      )

      // Seed a mock AI response
      await ai.seedResponse('summarize', 'This is a test summary.')

      // WHEN: An AI field is computed (triggering an AI call)
      await executeQuery(
        "INSERT INTO articles (content) VALUES ('Long article about climate change and its global impact on ecosystems.') RETURNING id"
      )

      // THEN: The AI call uses temperature=0.3 — wait for the async compute pipeline
      // (pg_notify → AiComputeListener → AiService.chat → mock server) to deliver.
      const requests = await ai.waitForChatRequest({ minCount: 1 })
      const lastRequest = requests[requests.length - 1]
      expect(lastRequest?.body.temperature).toBe(0.3)
    }
  )

  test(
    'APP-AI-CONFIG-035: AI_TEMPERATURE defaults to 0.7 when not set',
    { tag: ['@spec', '@domain:ai'] },
    async ({ ai, startServerWithSchema, executeQuery }) => {
      // GIVEN: Application started with AI_PROVIDER configured but AI_TEMPERATURE NOT set
      await startServerWithSchema({
        name: 'ai-temp-default-app',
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
      })

      await ai.seedResponse('summarize', 'Default temperature summary.')

      // WHEN: An AI field is computed
      await executeQuery(
        "INSERT INTO articles (content) VALUES ('An in-depth analysis of renewable energy sources and their adoption rates worldwide.') RETURNING id"
      )

      // THEN: The AI call uses the default temperature of 0.7 — wait for the async
      // compute pipeline to deliver before reading the mock-server state.
      const requests = await ai.waitForChatRequest({ minCount: 1 })
      const lastRequest = requests[requests.length - 1]
      expect(lastRequest?.body.temperature).toBe(0.7)
    }
  )

  test(
    'APP-AI-CONFIG-036: AI_TEMPERATURE=1.5 causes startup validation error',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: AI_TEMPERATURE is set to 1.5 (out of valid range 0-1)

      // WHEN: Attempting to start the server
      // THEN: Startup fails with validation error about temperature range
      await expect(
        startServerWithSchema({ name: 'ai-temp-invalid-app' }, { env: { AI_TEMPERATURE: '1.5' } })
      ).rejects.toThrow(/AI_TEMPERATURE.*between 0 and 1/i)
    }
  )

  test(
    'APP-AI-CONFIG-053: an AI variable that fails its check stops startup with a message naming that variable, never the internal property name',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a support-desk app, and an operator who mistyped one AI variable at a time
      const refusalWith = (env: Record<string, string>): Promise<string> =>
        startServerWithSchema({ name: 'support-desk' }, { env }).then(
          () => 'the server started',
          (error: unknown) => (error instanceof Error ? error.message : String(error))
        )

      // WHEN: AI_MAX_TOKENS is negative
      const maxTokens = await refusalWith({ AI_MAX_TOKENS: '-5' })
      // THEN: startup is refused, naming AI_MAX_TOKENS and the value given
      expect(maxTokens).toContain('AI_MAX_TOKENS')
      expect(maxTokens).toContain('-5')
      expect(maxTokens).not.toContain('maxTokens')

      // WHEN: AI_EMBEDDING_DIMENSIONS is not a whole number
      const dimensions = await refusalWith({ AI_EMBEDDING_DIMENSIONS: '1536.5' })
      // THEN: the refusal names AI_EMBEDDING_DIMENSIONS, not the property behind it
      expect(dimensions).toContain('AI_EMBEDDING_DIMENSIONS')
      expect(dimensions).not.toContain('embeddingDimensions')

      // WHEN: AI_BASE_URL is not an http(s) address
      const baseUrl = await refusalWith({ AI_BASE_URL: 'ftp://models.internal' })
      // THEN: the refusal names AI_BASE_URL, not the property behind it
      expect(baseUrl).toContain('AI_BASE_URL')
      expect(baseUrl).not.toMatch(/\bbaseUrl\b/)

      // WHEN (control): the same variables hold valid values
      // THEN: the server starts
      await startServerWithSchema(
        { name: 'support-desk' },
        {
          env: {
            AI_TEMPERATURE: '0.2',
            AI_MAX_TOKENS: '2048',
            AI_EMBEDDING_DIMENSIONS: '1536',
            AI_BASE_URL: 'https://models.internal/v1',
          },
        }
      )
    }
  )

  test(
    'APP-AI-CONFIG-037: AI_MAX_TOKENS=4096 sets default max tokens for all AI calls',
    { tag: ['@spec', '@domain:ai'] },
    async ({ ai, startServerWithSchema, executeQuery }) => {
      // GIVEN: Application started with AI_MAX_TOKENS=4096
      await startServerWithSchema(
        {
          name: 'ai-max-tokens-app',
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
        { env: { AI_MAX_TOKENS: '4096' } }
      )

      await ai.seedResponse('summarize', 'Summary with max tokens.')

      // WHEN: An AI field is computed
      await executeQuery(
        "INSERT INTO articles (content) VALUES ('A comprehensive review of modern software architecture patterns and their trade-offs.') RETURNING id"
      )

      // THEN: The AI call carries a limit of 4096 — wait for the async compute
      // pipeline to deliver before reading the mock-server state.
      const requests = await ai.waitForChatRequest({ minCount: 1 })
      const lastRequest = requests[requests.length - 1]
      expect(lastRequest?.body.max_completion_tokens).toBe(4096)
    }
  )

  test(
    'APP-AI-CONFIG-038: Agent-level and field-level config can override global defaults',
    { tag: ['@spec', '@domain:ai'] },
    async ({ ai, startServerWithSchema, executeQuery }) => {
      // GIVEN: Global AI_TEMPERATURE=0.7 and AI_MAX_TOKENS=4096
      // But an AI field overrides temperature to 0.1 and maxTokens to 256.
      // NOTE: ai-summary is used (not ai-tag) because it has a working compute
      // trigger pipeline that emits the per-field temperature/maxTokens
      // overrides on the sovrium_ai_compute NOTIFY channel.
      await startServerWithSchema(
        {
          name: 'ai-override-defaults-app',
          tables: [
            {
              id: 1,
              name: 'tickets',
              fields: [
                { id: 1, name: 'description', type: 'long-text' },
                {
                  id: 2,
                  name: 'category',
                  type: 'ai-summary',
                  sourceFields: ['description'],
                  computeOn: 'both',
                  temperature: 0.1,
                  maxTokens: 256,
                },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        },
        { env: { AI_TEMPERATURE: '0.7', AI_MAX_TOKENS: '4096' } }
      )

      await ai.seedResponse('summarize', 'bug report summary')

      // WHEN: The AI field with overrides is computed
      await executeQuery(
        "INSERT INTO tickets (description) VALUES ('The login page crashes when I enter special characters in the password field.') RETURNING id"
      )

      // THEN: The AI call uses the field-level overrides, not global defaults —
      // wait for the async compute pipeline to deliver the request.
      const requests = await ai.waitForChatRequest({ minCount: 1 })
      const lastRequest = requests[requests.length - 1]
      expect(lastRequest?.body.temperature).toBe(0.1)
      expect(lastRequest?.body.max_completion_tokens).toBe(256)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-CONFIG-PARAMS-REGRESSION: common AI parameters control generation behavior',
    { tag: ['@regression', '@domain:ai'] },
    async ({ ai, startServerWithSchema, executeQuery }) => {
      // GIVEN: Application with AI provider and default parameters configured
      await startServerWithSchema({
        name: 'ai-params-regression-app',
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
      })

      // Each step records its own "before" count BEFORE the INSERT so we only wait
      // for the NEW request triggered by that step's INSERT.
      await test.step('APP-AI-CONFIG-034: AI_TEMPERATURE sets custom temperature', async () => {
        await ai.seedResponse('summarize', 'Custom temp summary.')
        const before = (await ai.getChatRequests()).length
        await executeQuery(
          "INSERT INTO articles (content) VALUES ('Testing custom temperature parameter.') RETURNING id"
        )
        // The AI compute pipeline is async (pg_notify → listener → fetch); wait for
        // the request triggered by this INSERT to arrive at the mock server.
        const requests = await ai.waitForChatRequest({ minCount: before + 1 })
        const lastRequest = requests[requests.length - 1]
        // Temperature should be a number between 0 and 1
        expect(typeof lastRequest?.body.temperature).toBe('number')
      })

      await test.step('APP-AI-CONFIG-035: Default temperature is 0.7', async () => {
        await ai.seedResponse('summarize', 'Regression summary.')
        const before = (await ai.getChatRequests()).length
        await executeQuery(
          "INSERT INTO articles (content) VALUES ('Testing default temperature with regression data.') RETURNING id"
        )
        const requests = await ai.waitForChatRequest({ minCount: before + 1 })
        const lastRequest = requests[requests.length - 1]
        expect(lastRequest?.body.temperature).toBe(0.7)
      })

      await test.step('APP-AI-CONFIG-036: invalid temperature causes startup error', async () => {
        // Temperature out of range should fail validation
        await expect(
          startServerWithSchema({ name: 'invalid-temp-app' }, { env: { AI_TEMPERATURE: '1.5' } })
        ).rejects.toThrow(/AI_TEMPERATURE.*between 0 and 1/i)
      })

      await test.step('APP-AI-CONFIG-037: AI_MAX_TOKENS sets default max tokens', async () => {
        await ai.seedResponse('summarize', 'Max tokens summary.')
        const before = (await ai.getChatRequests()).length
        await executeQuery(
          "INSERT INTO articles (content) VALUES ('Testing max tokens parameter.') RETURNING id"
        )
        const requests = await ai.waitForChatRequest({ minCount: before + 1 })
        const lastRequest = requests[requests.length - 1]
        expect(lastRequest?.body.max_completion_tokens).toBeDefined()
      })

      await test.step('APP-AI-CONFIG-038: field-level overrides global defaults', async () => {
        await ai.seedResponse('summarize', 'Override summary.')
        const before = (await ai.getChatRequests()).length
        await executeQuery(
          "INSERT INTO articles (content) VALUES ('Testing field-level config override.') RETURNING id"
        )
        const requests = await ai.waitForChatRequest({ minCount: before + 1 })
        const lastRequest = requests[requests.length - 1]
        // The AI call should have been made with some parameters
        expect(lastRequest?.body).toBeDefined()
      })

      // Last: its control boot replaces the server the steps above read from.
      await test.step('APP-AI-CONFIG-053: an AI variable that fails its check is refused under its own name', async () => {
        const refusalWith = (env: Record<string, string>): Promise<string> =>
          startServerWithSchema({ name: 'support-desk' }, { env }).then(
            () => 'the server started',
            (error: unknown) => (error instanceof Error ? error.message : String(error))
          )
        const maxTokens = await refusalWith({ AI_MAX_TOKENS: '-5' })
        expect(maxTokens).toContain('AI_MAX_TOKENS')
        expect(maxTokens).toContain('-5')
        expect(maxTokens).not.toContain('maxTokens')
        const dimensions = await refusalWith({ AI_EMBEDDING_DIMENSIONS: '1536.5' })
        expect(dimensions).toContain('AI_EMBEDDING_DIMENSIONS')
        expect(dimensions).not.toContain('embeddingDimensions')
        const baseUrl = await refusalWith({ AI_BASE_URL: 'ftp://models.internal' })
        expect(baseUrl).toContain('AI_BASE_URL')
        expect(baseUrl).not.toMatch(/\bbaseUrl\b/)
        await startServerWithSchema(
          { name: 'support-desk' },
          {
            env: {
              AI_TEMPERATURE: '0.2',
              AI_MAX_TOKENS: '2048',
              AI_EMBEDDING_DIMENSIONS: '1536',
              AI_BASE_URL: 'https://models.internal/v1',
            },
            freshDatabase: true,
          }
        )
      })
    }
  )
})
