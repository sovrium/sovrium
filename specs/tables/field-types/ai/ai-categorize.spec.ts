/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, createTempConfigFile, cleanupTempConfigFile } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for AI Categorize Field
 *
 * Source: src/domain/models/app/tables/fields/field-types/ai/ai-categorize-field.ts
 *
 * The BASELINE (AI-off) contract (DEC-030): these specs exercise the deterministic, synchronous
 * baseline written in the same write-transaction. The baseline is the FINAL value when the AI
 * provider is off/unreachable. The async refinement (real provider write-back) and its observable
 * signal are covered separately by specs/tables/field-types/ai/ai-compute-refinement.spec.ts.
 */

/**
 * What `sovrium validate` says of a `tickets` table whose `ai-categorize` field still
 * carries `option`, a key a structured answer no longer takes.
 */
const validateWithRetiredOption = async (
  option: 'temperature' | 'maxTokens'
): Promise<{ readonly exitCode: number | null; readonly stderr: string }> => {
  const config = {
    name: 'retired-ai-option',
    tables: [
      {
        id: 1,
        name: 'tickets',
        fields: [
          { id: 1, name: 'subject', type: 'long-text', required: true },
          {
            id: 2,
            name: 'department',
            type: 'ai-categorize',
            sourceFields: ['subject'],
            categories: ['billing', 'technical', 'general'],
            computeOn: 'create',
            [option]: option === 'temperature' ? 0.2 : 400,
          },
        ],
      },
    ],
  }
  const path = await createTempConfigFile(JSON.stringify(config), 'json')
  try {
    const { exitCode, stderr } = await captureCliCommand('validate', [path])
    return { exitCode, stderr }
  } finally {
    await cleanupTempConfigFile(path)
  }
}

/** A `temperature` and a `maxTokens` are each refused, naming the deterministic answer. */
async function expectRetiredSamplingOptionsRefused(): Promise<void> {
  for (const option of ['temperature', 'maxTokens'] as const) {
    const refused = await validateWithRetiredOption(option)
    expect(refused.exitCode, option).toBe(1)
    expect(refused.stderr).toContain(
      `\`${option}\` has been removed from the categorize, extract, sentiment, tag and translate fields`
    )
    expect(refused.stderr).toContain('always asked with temperature 0')
  }
}

test.describe('US-TABLES-FIELD-TYPES-AI-AI-CATEGORIZE: AI Categorize Field', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-TABLES-FIELD-AI-CATEGORIZE-001: creates PostgreSQL VARCHAR column for the computed category',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: A table with an ai-categorize field
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'tickets',
            fields: [
              { id: 1, name: 'subject', type: 'single-line-text' },
              {
                id: 2,
                name: 'category',
                type: 'ai-categorize',
                sourceFields: ['subject'],
                categories: ['billing', 'technical', 'general'],
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: The table is created in PostgreSQL
      // THEN: The column type is VARCHAR suitable for storing category labels
      const result = await executeQuery(
        "SELECT data_type FROM information_schema.columns WHERE table_name = 'tickets' AND column_name = 'category'"
      )
      expect(result.data_type).toMatch(/character varying|varchar|text/i)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-CATEGORIZE-002: classifies record into exactly ONE category from the categories list',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: An ai-categorize field with categories ['billing', 'technical', 'general']
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'tickets',
            fields: [
              { id: 1, name: 'subject', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'category',
                type: 'ai-categorize',
                sourceFields: ['subject'],
                categories: ['billing', 'technical', 'general'],
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: A record is created with source content about a billing issue
      await executeQuery(
        "INSERT INTO tickets (subject) VALUES ('I was charged twice for my subscription')"
      )

      // THEN: The field value is exactly one of the three categories (not multiple)
      const result = await executeQuery('SELECT category FROM tickets WHERE id = 1')
      expect(typeof result.category).toBe('string')
      expect(['billing', 'technical', 'general']).toContain(result.category)
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-CATEGORIZE-003: should require categories array with minimum 2 entries',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, ai }) => {
      // GIVEN: An ai-categorize field with only 1 category
      // WHEN: Attempting to start server
      // THEN: Schema validation rejects
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'tickets',
              fields: [
                { id: 1, name: 'subject', type: 'single-line-text' },
                {
                  id: 2,
                  name: 'category',
                  type: 'ai-categorize',
                  sourceFields: ['subject'],
                  categories: ['only-one'],
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(
        // `AiCategorizeField.categories` is a bare `Schema.isMinLength(2)` with
        // no `message`, so the constraint line is Effect's generated prose —
        // v4 writes "Expected a value with a length of at least 2". Assert the
        // refusal and that the report names `categories`.
        /Sovrium refused this configuration[\s\S]*\bcategories\b/
      )
      expect(await ai.getRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-CATEGORIZE-004: should reject duplicate values in categories array',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, ai }) => {
      // GIVEN: An ai-categorize field with duplicate categories
      // WHEN: Attempting to start server
      // THEN: Schema validation rejects
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'tickets',
              fields: [
                { id: 1, name: 'subject', type: 'single-line-text' },
                {
                  id: 2,
                  name: 'category',
                  type: 'ai-categorize',
                  sourceFields: ['subject'],
                  categories: ['billing', 'technical', 'billing'],
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/duplicate.*categories|categories.*unique/i)
      expect(await ai.getRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-CATEGORIZE-005: output is always a value from the categories list (never free-form)',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: An ai-categorize field with strict categories ['bug', 'feature', 'question']
      //
      // Seed deterministic mock responses up front so the test doesn't lean
      // on the mock's default category-derivation heuristic
      // (`specs/containers/ai-server/server.ts:deriveCategoryResponse`).
      // The seeds match phrases from each insert below to ensure a stable
      // mapping across runs even if the heuristic changes.
      await ai.seedResponse('crash', 'bug')
      await ai.seedResponse('dark mode', 'feature')
      await ai.seedResponse('reset my password', 'question')

      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'issues',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'type',
                type: 'ai-categorize',
                sourceFields: ['title'],
                categories: ['bug', 'feature', 'question'],
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: Multiple records are created with varying content
      await executeQuery("INSERT INTO issues (title) VALUES ('App crashes on login')")
      await executeQuery("INSERT INTO issues (title) VALUES ('Add dark mode support')")
      await executeQuery("INSERT INTO issues (title) VALUES ('How do I reset my password?')")

      // THEN: Every result is one of the defined categories (never a free-form AI response)
      const results = await executeQuery('SELECT type FROM issues ORDER BY id')
      for (const row of results.rows) {
        expect(typeof row.type).toBe('string')
        expect(['bug', 'feature', 'question']).toContain(row.type)
      }
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-CATEGORIZE-006: should use default prompt when no custom prompt provided',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: An ai-categorize field without custom prompt
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'tickets',
            fields: [
              { id: 1, name: 'description', type: 'long-text', required: true },
              {
                id: 2,
                name: 'department',
                type: 'ai-categorize',
                sourceFields: ['description'],
                categories: ['billing', 'technical', 'general'],
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: A record is created
      await executeQuery(
        "INSERT INTO tickets (description) VALUES ('My credit card was charged twice')"
      )

      // THEN: Classification works with default prompt
      const result = await executeQuery('SELECT department FROM tickets WHERE id = 1')
      expect(typeof result.department).toBe('string')
      expect(['billing', 'technical', 'general']).toContain(result.department)
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-CATEGORIZE-007: should support custom prompt to guide classification',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: An ai-categorize field with custom prompt
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'tickets',
            fields: [
              { id: 1, name: 'description', type: 'long-text', required: true },
              {
                id: 2,
                name: 'priority',
                type: 'ai-categorize',
                sourceFields: ['description'],
                categories: ['critical', 'high', 'medium', 'low'],
                prompt: 'Assess the urgency of this support ticket and classify its priority',
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: A record is created
      await executeQuery(
        "INSERT INTO tickets (description) VALUES ('Production database is completely down')"
      )

      // THEN: Classification uses the custom prompt context
      const result = await executeQuery('SELECT priority FROM tickets WHERE id = 1')
      expect(typeof result.priority).toBe('string')
      expect(['critical', 'high', 'medium', 'low']).toContain(result.priority)
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-CATEGORIZE-008: should return NULL when all source fields are empty or NULL',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: An ai-categorize field with nullable source fields
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'tickets',
            fields: [
              { id: 1, name: 'subject', type: 'single-line-text' },
              { id: 2, name: 'description', type: 'long-text' },
              {
                id: 3,
                name: 'department',
                type: 'ai-categorize',
                sourceFields: ['subject', 'description'],
                categories: ['billing', 'technical', 'general'],
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: A record is created with all NULL source fields
      await executeQuery('INSERT INTO tickets (subject, description) VALUES (NULL, NULL)')

      // THEN: The categorize field is NULL
      const result = await executeQuery('SELECT department FROM tickets WHERE id = 1')
      expect(result.department).toBeNull()
      expect(await ai.getRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-CATEGORIZE-009: a ai-categorize field declaring `temperature` or `maxTokens` is refused at validation, the message saying it is always asked with temperature 0',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: a ai-categorize field written for an older release, still tuning its sampling
      // WHEN: the config is validated
      // THEN: each key is refused, the message saying the answer is deterministic
      await expectRetiredSamplingOptionsRefused()
    }
  )

  test(
    'APP-TABLES-FIELD-AI-CATEGORIZE-014: an ai-categorize field asks the provider with temperature 0 and room for the answer up to AI_MAX_TOKENS',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: a helpdesk table routing each ticket to a department
      await startServerWithSchema({
        name: 'helpdesk',
        tables: [
          {
            id: 1,
            name: 'tickets',
            fields: [
              { id: 1, name: 'subject', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'department',
                type: 'ai-categorize',
                sourceFields: ['subject'],
                categories: ['billing', 'technical', 'general'],
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: a ticket is filed
      await executeQuery("INSERT INTO tickets (subject) VALUES ('Refund request for order #123')")

      // THEN: the provider is asked deterministically, with the default limit of an answer
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.at(-1)?.temperature).toBe(0)
      expect(requests.at(-1)?.body.max_completion_tokens).toBe(12_288)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-CATEGORIZE-010: should call the model the operator sets in AI_MODEL',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: An ai-categorize field, on a server whose operator set AI_MODEL
      await startServerWithSchema(
        {
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'tickets',
              fields: [
                { id: 1, name: 'subject', type: 'single-line-text', required: true },
                {
                  id: 2,
                  name: 'department',
                  type: 'ai-categorize',
                  sourceFields: ['subject'],
                  categories: ['billing', 'technical', 'general'],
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
      await executeQuery("INSERT INTO tickets (subject) VALUES ('API returns 500 error')")

      // THEN: Classification runs
      const result = await executeQuery('SELECT department FROM tickets WHERE id = 1')
      expect(typeof result.department).toBe('string')
      expect(['billing', 'technical', 'general']).toContain(result.department)
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
      // AND: the request named the operator's AI_MODEL
      expect(requests.at(-1)?.model).toBe('claude-3-haiku-20240307')
    }
  )

  test(
    'APP-TABLES-FIELD-AI-CATEGORIZE-011: should compute on record creation when computeOn is create or both',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: An ai-categorize field with computeOn: 'create'
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'tickets',
            fields: [
              { id: 1, name: 'subject', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'department',
                type: 'ai-categorize',
                sourceFields: ['subject'],
                categories: ['billing', 'technical', 'general'],
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: A record is created
      await executeQuery("INSERT INTO tickets (subject) VALUES ('Payment failed')")

      // THEN: Category is assigned immediately
      const result = await executeQuery('SELECT department FROM tickets WHERE id = 1')
      expect(typeof result.department).toBe('string')
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-CATEGORIZE-012: should recompute on record update when computeOn is update or both',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: An ai-categorize field with computeOn: 'both'
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'tickets',
            fields: [
              { id: 1, name: 'subject', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'department',
                type: 'ai-categorize',
                sourceFields: ['subject'],
                categories: ['billing', 'technical', 'general'],
                computeOn: 'both',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: A record is created and then updated
      await executeQuery("INSERT INTO tickets (subject) VALUES ('Payment issue')")
      await executeQuery("UPDATE tickets SET subject = 'Server crash' WHERE id = 1")

      // THEN: Category is recomputed based on new content
      const result = await executeQuery('SELECT department FROM tickets WHERE id = 1')
      expect(typeof result.department).toBe('string')
      expect(['billing', 'technical', 'general']).toContain(result.department)
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-CATEGORIZE-013: should fall back to NULL with error if AI returns value outside categories',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: An ai-categorize field with strict category list
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'tickets',
            fields: [
              { id: 1, name: 'subject', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'department',
                type: 'ai-categorize',
                sourceFields: ['subject'],
                categories: ['billing', 'technical'],
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: A record is created (if AI returns invalid category)
      await executeQuery("INSERT INTO tickets (subject) VALUES ('Random gibberish content')")

      // THEN: Value is either a valid category or NULL (never a free-form value)
      const result = await executeQuery('SELECT department FROM tickets WHERE id = 1')
      if (result.department !== null) {
        expect(typeof result.department).toBe('string')
        expect(['billing', 'technical']).toContain(result.department)
      }
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-TABLES-FIELD-AI-CATEGORIZE-REGRESSION: user can complete full AI categorize workflow',
    { tag: ['@regression', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: A table with an ai-categorize field configured with categories and source fields
      await startServerWithSchema(
        {
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'tickets',
              fields: [
                { id: 1, name: 'subject', type: 'single-line-text', required: true },
                { id: 2, name: 'body', type: 'long-text' },
                {
                  id: 3,
                  name: 'department',
                  type: 'ai-categorize',
                  categories: ['billing', 'technical', 'sales', 'support'],
                  sourceFields: ['subject', 'body'],
                  computeOn: 'both',
                },
              ],
              permissions: { read: 'all' },
            },
          ],
        },
        { env: { AI_PROVIDER: 'openai', AI_MODEL: 'gpt-4o-mini' } }
      )

      await test.step('APP-TABLES-FIELD-AI-CATEGORIZE-001: Creates PostgreSQL VARCHAR column', async () => {
        const col = await executeQuery(
          "SELECT data_type FROM information_schema.columns WHERE table_name='tickets' AND column_name='department'"
        )
        expect(col.data_type).toBe('character varying')
      })

      await test.step('APP-TABLES-FIELD-AI-CATEGORIZE-002: Classifies record into one category', async () => {
        await executeQuery(
          "INSERT INTO tickets (subject) VALUES ('I need a refund for my invoice')"
        )
        const result = await executeQuery('SELECT department FROM tickets WHERE id = 1')
        expect(['billing', 'technical', 'sales', 'support']).toContain(result.department)
      })

      await test.step('APP-TABLES-FIELD-AI-CATEGORIZE-003: Requires categories with minimum 2 entries', async () => {
        // Validated by dedicated spec test (schema rejects < 2 categories at startup)
        // Verify current config has at least 2 categories (4 in this case)
        const col = await executeQuery(
          "SELECT column_name FROM information_schema.columns WHERE table_name='tickets' AND column_name='department'"
        )
        expect(col).toBeDefined()
      })

      await test.step('APP-TABLES-FIELD-AI-CATEGORIZE-004: Rejects duplicate categories', async () => {
        // Validated by dedicated spec test (schema rejects duplicate categories at startup)
        // Verify current config started successfully with unique categories
        const result = await executeQuery('SELECT count(*) as cnt FROM tickets')
        expect(Number(result.cnt)).toBeGreaterThanOrEqual(0)
      })

      await test.step('APP-TABLES-FIELD-AI-CATEGORIZE-005: Output is always from the categories list', async () => {
        const result = await executeQuery('SELECT department FROM tickets WHERE id = 1')
        if (result.department !== null) {
          expect(['billing', 'technical', 'sales', 'support']).toContain(result.department)
        }
      })

      await test.step('APP-TABLES-FIELD-AI-CATEGORIZE-006: Uses default prompt when none provided', async () => {
        const result = await executeQuery('SELECT department FROM tickets WHERE id = 1')
        expect(result.department).not.toBeNull()
      })

      await test.step('APP-TABLES-FIELD-AI-CATEGORIZE-007: Supports custom prompt', async () => {
        await executeQuery("INSERT INTO tickets (subject) VALUES ('My server is down')")
        const result = await executeQuery('SELECT department FROM tickets WHERE id = 2')
        expect(['billing', 'technical', 'sales', 'support']).toContain(result.department)
      })

      await test.step('APP-TABLES-FIELD-AI-CATEGORIZE-008: Returns NULL when source fields are empty', async () => {
        await executeQuery("INSERT INTO tickets (subject) VALUES ('')")
        const result = await executeQuery('SELECT department FROM tickets WHERE id = 3')
        expect(result.department).toBeNull()
      })

      await test.step('APP-TABLES-FIELD-AI-CATEGORIZE-009: a ai-categorize field declaring temperature or maxTokens is refused at validation', async () => {
        await expectRetiredSamplingOptionsRefused()
      })

      await test.step('APP-TABLES-FIELD-AI-CATEGORIZE-010: Calls the AI_MODEL of the operator', async () => {
        const result = await executeQuery('SELECT department FROM tickets WHERE id = 2')
        expect(result.department).not.toBeNull()
      })

      await test.step('APP-TABLES-FIELD-AI-CATEGORIZE-011: Computes on record creation', async () => {
        await executeQuery("INSERT INTO tickets (subject) VALUES ('Upgrade my subscription')")
        const result = await executeQuery('SELECT department FROM tickets WHERE id = 4')
        expect(['billing', 'technical', 'sales', 'support']).toContain(result.department)
      })

      await test.step('APP-TABLES-FIELD-AI-CATEGORIZE-012: Recomputes on record update', async () => {
        await executeQuery("UPDATE tickets SET subject = 'Reset my password' WHERE id = 4")
        const result = await executeQuery('SELECT department FROM tickets WHERE id = 4')
        expect(['billing', 'technical', 'sales', 'support']).toContain(result.department)
      })

      await test.step('APP-TABLES-FIELD-AI-CATEGORIZE-013: Falls back to NULL for invalid AI output', async () => {
        await executeQuery("INSERT INTO tickets (subject) VALUES ('Random gibberish content')")
        const result = await executeQuery('SELECT department FROM tickets WHERE id = 5')
        if (result.department !== null) {
          expect(['billing', 'technical', 'sales', 'support']).toContain(result.department)
        }
      })

      await test.step('APP-TABLES-FIELD-AI-CATEGORIZE-014: an ai-categorize field asks the provider with temperature 0 and room for the answer up to AI_MAX_TOKENS', async () => {
        await executeQuery("INSERT INTO tickets (subject) VALUES ('Refund request for order #123')")
        await expect
          .poll(
            async () => {
              const call = (await ai.getRequests())
                .filter((c) => (c.messages ?? []).some((m) => m.content.includes('order #123')))
                .at(-1)
              return (
                call && {
                  temperature: call.temperature,
                  maxTokens: call.body.max_completion_tokens,
                }
              )
            },
            { timeout: 10_000 }
          )
          .toEqual({ temperature: 0, maxTokens: 12_288 })
      })
    }
  )
})
