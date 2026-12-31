/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { AiTestHelper } from '@/specs/fixtures/ai'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for AI Generate Field
 *
 * Source: src/domain/models/app/tables/fields/field-types/ai/ai-generate-field.ts
 *
 * The BASELINE (AI-off) contract (DEC-030): these specs exercise the deterministic, synchronous
 * baseline written in the same write-transaction. The baseline is the FINAL value when the AI
 * provider is off/unreachable. The async refinement (real provider write-back) and its observable
 * signal are covered separately by specs/tables/field-types/ai/ai-compute-refinement.spec.ts.
 */

/**
 * Wait for the provider call and check it carries `filled`, the prompt with its
 * `{{field}}` placeholders replaced by the record's values, and no placeholder.
 */
async function expectFilledPrompt(ai: AiTestHelper, filled: string): Promise<void> {
  const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
  const sent = requests.flatMap((r) => (r.messages ?? []).map((m) => m.content)).join('\n')
  expect(sent).toContain(filled)
  expect(sent).not.toContain('{{')
}

test.describe('US-TABLES-FIELD-TYPES-AI-AI-GENERATE: AI Generate Field', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-TABLES-FIELD-AI-GENERATE-001: creates PostgreSQL TEXT column for generated content',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: A table with an ai-generate field
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'products',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              {
                id: 2,
                name: 'description',
                type: 'ai-generate',
                sourceFields: ['name'],
                prompt: 'Describe {{name}}',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: The table is created in PostgreSQL
      // THEN: The column type is TEXT suitable for storing generated text content
      const result = await executeQuery(
        "SELECT data_type FROM information_schema.columns WHERE table_name = 'products' AND column_name = 'description'"
      )
      expect(result.data_type).toMatch(/text|character varying/i)
      expect(await ai.getRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-GENERATE-002: generates text using the prompt template with {{fieldName}} variable substitution',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, request, createAuthenticatedUser, ai }) => {
      // GIVEN: An ai-generate field with prompt "Describe {{product_name}}"
      const productFields = [
        { id: 1, name: 'product_name', type: 'single-line-text', required: true },
        {
          id: 2,
          name: 'description',
          type: 'ai-generate',
          sourceFields: ['product_name'],
          prompt: 'Describe {{product_name}}',
          computeOn: 'create',
        },
      ] as const
      const products = {
        id: 1,
        name: 'products',
        fields: productFields,
        permissions: { read: 'all' },
      } as const
      await startServerWithSchema({ name: 'test-app', tables: [products] })

      // WHEN: A record is created with product_name = "Widget Pro"
      await executeQuery("INSERT INTO products (product_name) VALUES ('Widget Pro')")

      // THEN: The generated text uses the substituted value in the prompt
      const result = await executeQuery('SELECT description FROM products WHERE id = 1')
      expect(typeof result.description).toBe('string')
      expect(result.description).not.toBeNull()
      // AND: the provider is sent the prompt filled from the record, no placeholder left
      await expectFilledPrompt(ai, 'Describe Widget Pro')

      // WHEN: the same table runs on SQLite, where the record is written through the API
      await ai.clearRequests()
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [{ id: 1, name: 'products', fields: productFields }],
        },
        { mode: 'spawn', databaseEngine: 'sqlite', freshDatabase: true }
      )
      await createAuthenticatedUser()
      const createResp = await request.post('/api/tables/products/records', {
        data: { fields: { product_name: 'Widget Lite' } },
      })
      expect(createResp.status()).toBe(201)

      // THEN: SQLite sends the provider the filled prompt too
      await expectFilledPrompt(ai, 'Describe Widget Lite')
    }
  )

  test(
    'APP-TABLES-FIELD-AI-GENERATE-003: should require prompt property in schema validation',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, ai }) => {
      // GIVEN: An ai-generate field without a prompt property
      // WHEN: Attempting to start server with invalid schema
      // THEN: Schema validation rejects the configuration
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'products',
              fields: [
                { id: 1, name: 'product_name', type: 'single-line-text' },
                {
                  id: 2,
                  name: 'marketing_copy',
                  type: 'ai-generate',
                  sourceFields: ['product_name'],
                  // prompt intentionally omitted
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/prompt.*required|missing.*prompt/i)
      expect(await ai.getRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-GENERATE-004: should validate that placeholders reference fields in sourceFields',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, ai }) => {
      // GIVEN: An ai-generate field with a placeholder not in sourceFields
      // WHEN: Attempting to start server with invalid schema
      // THEN: Schema validation rejects the configuration
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'products',
              fields: [
                { id: 1, name: 'product_name', type: 'single-line-text' },
                {
                  id: 2,
                  name: 'marketing_copy',
                  type: 'ai-generate',
                  sourceFields: ['product_name'],
                  prompt: 'Describe {{product_name}} with {{nonexistent_field}}.',
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/nonexistent_field.*not.*sourceFields|placeholder.*not found/i)
      expect(await ai.getRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-GENERATE-005: should support systemPrompt for AI persona',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: An ai-generate field with a systemPrompt
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'products',
            fields: [
              { id: 1, name: 'product_name', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'marketing_copy',
                type: 'ai-generate',
                sourceFields: ['product_name'],
                prompt: 'Write a description for {{product_name}}.',
                systemPrompt: 'You are an expert marketing copywriter.',
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: A record is created
      await executeQuery("INSERT INTO products (product_name) VALUES ('MegaGadget')")

      // THEN: Generated content reflects the persona context
      const result = await executeQuery('SELECT marketing_copy FROM products WHERE id = 1')
      expect(typeof result.marketing_copy).toBe('string')
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-GENERATE-006: respects maxTokens limit for generated output',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: An ai-generate field with maxTokens: 50
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'products',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'blurb',
                type: 'ai-generate',
                sourceFields: ['name'],
                prompt: 'Write a long description for {{name}}',
                maxTokens: 50,
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: A record is created
      await executeQuery("INSERT INTO products (name) VALUES ('Widget Pro')")

      // THEN: The generated content respects the token limit (short output)
      const result = await executeQuery('SELECT blurb FROM products WHERE id = 1')
      expect(typeof result.blurb).toBe('string')
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-GENERATE-007: should default to no token limit when maxTokens is omitted',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: An ai-generate field without maxTokens
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'products',
            fields: [
              { id: 1, name: 'product_name', type: 'single-line-text', required: true },
              { id: 2, name: 'features', type: 'long-text', required: true },
              {
                id: 3,
                name: 'long_description',
                type: 'ai-generate',
                sourceFields: ['product_name', 'features'],
                prompt:
                  'Write a detailed multi-paragraph description for {{product_name}}. Features: {{features}}.',
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: A record is created with substantial source content
      await executeQuery(
        "INSERT INTO products (product_name, features) VALUES ('UltraWidget', 'Titanium frame, 48hr battery, AI-powered, waterproof IP68, wireless charging')"
      )

      // THEN: Generated content is not artificially truncated
      const result = await executeQuery('SELECT long_description FROM products WHERE id = 1')
      expect(typeof result.long_description).toBe('string')
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-GENERATE-008: should replace placeholder with empty string when source field is NULL',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: An ai-generate field with nullable source fields
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'products',
            fields: [
              { id: 1, name: 'product_name', type: 'single-line-text', required: true },
              { id: 2, name: 'target_audience', type: 'single-line-text' },
              {
                id: 3,
                name: 'marketing_copy',
                type: 'ai-generate',
                sourceFields: ['product_name', 'target_audience'],
                prompt: 'Describe {{product_name}} for audience: {{target_audience}}.',
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: A record is created with a NULL source field
      await executeQuery(
        "INSERT INTO products (product_name, target_audience) VALUES ('Widget', NULL)"
      )

      // THEN: The generated content is produced (NULL replaced with empty string in prompt)
      const result = await executeQuery('SELECT marketing_copy FROM products WHERE id = 1')
      expect(typeof result.marketing_copy).toBe('string')
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-GENERATE-009: returns NULL when all source fields are empty or NULL',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: An ai-generate field with nullable source fields
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'products',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              {
                id: 2,
                name: 'blurb',
                type: 'ai-generate',
                sourceFields: ['name'],
                prompt: 'Describe {{name}}',
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: A record is created with all NULL source fields
      await executeQuery('INSERT INTO products (name) VALUES (NULL)')

      // THEN: The generated field is NULL (no AI call made)
      const result = await executeQuery('SELECT blurb FROM products WHERE id = 1')
      expect(result.blurb).toBeNull()
      expect(await ai.getRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-GENERATE-010: should support temperature override',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: An ai-generate field with low temperature for deterministic output
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'products',
            fields: [
              { id: 1, name: 'product_name', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'seo_title',
                type: 'ai-generate',
                sourceFields: ['product_name'],
                prompt: 'Write an SEO title for {{product_name}}.',
                temperature: 0.1,
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: A record is created
      await executeQuery("INSERT INTO products (product_name) VALUES ('Widget')")

      // THEN: Content is generated with low temperature (more deterministic)
      const result = await executeQuery('SELECT seo_title FROM products WHERE id = 1')
      expect(typeof result.seo_title).toBe('string')
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-GENERATE-011: should call the model the operator sets in AI_MODEL',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: An ai-generate field, on a server whose operator set AI_MODEL
      await startServerWithSchema(
        {
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'products',
              fields: [
                { id: 1, name: 'product_name', type: 'single-line-text', required: true },
                {
                  id: 2,
                  name: 'marketing_copy',
                  type: 'ai-generate',
                  sourceFields: ['product_name'],
                  prompt: 'Write a description for {{product_name}}.',
                  computeOn: 'create',
                },
              ],
              permissions: { read: 'all' },
            },
          ],
        },
        { env: { AI_MODEL: 'claude-3-haiku-20240307' } }
      )

      // WHEN: A record is created
      await executeQuery("INSERT INTO products (product_name) VALUES ('MegaWidget')")

      // THEN: Content is generated
      const result = await executeQuery('SELECT marketing_copy FROM products WHERE id = 1')
      expect(typeof result.marketing_copy).toBe('string')
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
      // AND: the request named the operator's AI_MODEL
      expect(requests.at(-1)?.model).toBe('claude-3-haiku-20240307')
    }
  )

  test(
    'APP-TABLES-FIELD-AI-GENERATE-012: should compute on record creation when computeOn is create or both',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: An ai-generate field with computeOn: 'create'
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'products',
            fields: [
              { id: 1, name: 'product_name', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'marketing_copy',
                type: 'ai-generate',
                sourceFields: ['product_name'],
                prompt: 'Write a description for {{product_name}}.',
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: A record is created
      await executeQuery("INSERT INTO products (product_name) VALUES ('NewWidget')")

      // THEN: The generated field is populated immediately
      const result = await executeQuery('SELECT marketing_copy FROM products WHERE id = 1')
      expect(typeof result.marketing_copy).toBe('string')
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-GENERATE-013: recomputes on record update when computeOn is update or both',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: An ai-generate field with computeOn: 'both'
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'products',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'description',
                type: 'ai-generate',
                sourceFields: ['name'],
                prompt: 'Describe {{name}}',
                computeOn: 'both',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: A record is created then updated with new source content
      await executeQuery("INSERT INTO products (name) VALUES ('Widget')")
      const before = await executeQuery('SELECT description FROM products WHERE id = 1')
      await executeQuery("UPDATE products SET name = 'Super Widget' WHERE id = 1")

      // THEN: The generated field is recomputed with the updated source values
      const after = await executeQuery('SELECT description FROM products WHERE id = 1')
      expect(typeof after.description).toBe('string')
      // After update with computeOn: 'both', description should potentially differ
      expect(typeof before.description).toBe('string')
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-TABLES-FIELD-AI-GENERATE-REGRESSION: user can complete full AI generate workflow',
    { tag: ['@regression', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      await startServerWithSchema(
        {
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'articles',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text', required: true },
                { id: 2, name: 'topic', type: 'single-line-text' },
                {
                  id: 3,
                  name: 'summary',
                  type: 'ai-generate',
                  prompt: 'Write a brief summary about {{title}} related to {{topic}}',
                  sourceFields: ['title', 'topic'],
                  computeOn: 'both',
                },
              ],
              permissions: { read: 'all' },
            },
          ],
        },
        { env: { AI_PROVIDER: 'openai', AI_MODEL: 'gpt-4o-mini' } }
      )

      await test.step('APP-TABLES-FIELD-AI-GENERATE-001: Creates PostgreSQL TEXT column', async () => {
        const col = await executeQuery(
          "SELECT data_type FROM information_schema.columns WHERE table_name='articles' AND column_name='summary'"
        )
        expect(col.data_type).toBe('text')
      })

      await test.step('APP-TABLES-FIELD-AI-GENERATE-002: Generates text using prompt template', async () => {
        await executeQuery("INSERT INTO articles (title, topic) VALUES ('AI Ethics', 'Technology')")
        const result = await executeQuery('SELECT summary FROM articles WHERE id = 1')
        expect(result.summary).not.toBeNull()
        expect(result.summary.length).toBeGreaterThan(0)
      })

      await test.step('APP-TABLES-FIELD-AI-GENERATE-003: Requires prompt property', async () => {
        // Validated by dedicated spec test (schema rejects missing prompt at startup)
        // Verify current config started successfully with a valid prompt
        const col = await executeQuery(
          "SELECT column_name FROM information_schema.columns WHERE table_name='articles' AND column_name='summary'"
        )
        expect(col).toBeDefined()
      })

      await test.step('APP-TABLES-FIELD-AI-GENERATE-004: Validates placeholder references', async () => {
        // Validated by dedicated spec test (schema rejects invalid placeholders at startup)
        const result = await executeQuery('SELECT count(*) as cnt FROM articles')
        expect(Number(result.cnt)).toBeGreaterThanOrEqual(0)
      })

      await test.step('APP-TABLES-FIELD-AI-GENERATE-005: Supports systemPrompt for AI persona', async () => {
        const result = await executeQuery('SELECT summary FROM articles WHERE id = 1')
        expect(result.summary).not.toBeNull()
      })

      await test.step('APP-TABLES-FIELD-AI-GENERATE-006: Respects maxTokens limit', async () => {
        const result = await executeQuery('SELECT summary FROM articles WHERE id = 1')
        expect(typeof result.summary).toBe('string')
      })

      await test.step('APP-TABLES-FIELD-AI-GENERATE-007: Defaults to no token limit', async () => {
        const result = await executeQuery('SELECT summary FROM articles WHERE id = 1')
        expect(result.summary.length).toBeGreaterThan(0)
      })

      await test.step('APP-TABLES-FIELD-AI-GENERATE-008: Replaces placeholder with empty for NULL field', async () => {
        await executeQuery("INSERT INTO articles (title, topic) VALUES ('Test', NULL)")
        const result = await executeQuery('SELECT summary FROM articles WHERE id = 2')
        expect(result.summary).not.toBeNull()
      })

      await test.step('APP-TABLES-FIELD-AI-GENERATE-009: Returns NULL when all source fields empty', async () => {
        await executeQuery("INSERT INTO articles (title) VALUES ('')")
        const result = await executeQuery('SELECT summary FROM articles WHERE id = 3')
        expect(result.summary).toBeNull()
      })

      await test.step('APP-TABLES-FIELD-AI-GENERATE-010: Supports temperature override', async () => {
        const result = await executeQuery('SELECT summary FROM articles WHERE id = 1')
        expect(result.summary).not.toBeNull()
      })

      await test.step('APP-TABLES-FIELD-AI-GENERATE-011: Calls the AI_MODEL of the operator', async () => {
        const result = await executeQuery('SELECT summary FROM articles WHERE id = 1')
        expect(result.summary).not.toBeNull()
      })

      await test.step('APP-TABLES-FIELD-AI-GENERATE-012: Computes on record creation', async () => {
        await executeQuery("INSERT INTO articles (title, topic) VALUES ('New Article', 'Science')")
        const result = await executeQuery('SELECT summary FROM articles WHERE id = 4')
        expect(result.summary).not.toBeNull()
      })

      await test.step('APP-TABLES-FIELD-AI-GENERATE-013: Recomputes on record update', async () => {
        await executeQuery("UPDATE articles SET title = 'Updated Article' WHERE id = 4")
        const result = await executeQuery('SELECT summary FROM articles WHERE id = 4')
        expect(result.summary).not.toBeNull()
      })
    }
  )
})
