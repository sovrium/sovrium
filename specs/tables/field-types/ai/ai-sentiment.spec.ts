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
 * E2E Tests for AI Sentiment Field
 *
 * Source: src/domain/models/app/tables/fields/field-types/ai/ai-sentiment-field.ts
 *
 * The BASELINE (AI-off) contract (DEC-030): these specs exercise the deterministic, synchronous
 * baseline written in the same write-transaction. The baseline is the FINAL value when the AI
 * provider is off/unreachable. The async refinement (real provider write-back) and its observable
 * signal are covered separately by specs/tables/field-types/ai/ai-compute-refinement.spec.ts.
 */

/**
 * What `sovrium validate` says of a `reviews` table whose `ai-sentiment` field still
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
        name: 'reviews',
        fields: [
          { id: 1, name: 'text', type: 'long-text', required: true },
          {
            id: 2,
            name: 'sentiment',
            type: 'ai-sentiment',
            sourceFields: ['text'],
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

test.describe('US-TABLES-FIELD-TYPES-AI-AI-SENTIMENT: AI Sentiment Field', () => {
  test(
    'APP-TABLES-FIELD-AI-SENTIMENT-001: creates PostgreSQL JSONB column for sentiment analysis result',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: A table with an ai-sentiment field
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'reviews',
            fields: [
              { id: 1, name: 'text', type: 'long-text' },
              { id: 2, name: 'sentiment', type: 'ai-sentiment', sourceFields: ['text'] },
            ],
            permissions: { read: 'all' },
          },
        ],
      })
      // WHEN: The table is created in PostgreSQL
      // THEN: The column type is JSONB to store structured sentiment data
      const result = await executeQuery(
        "SELECT data_type FROM information_schema.columns WHERE table_name = 'reviews' AND column_name = 'sentiment'"
      )
      expect(result.data_type).toMatch(/jsonb|json/i)
      expect(await ai.getRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-SENTIMENT-002: returns structured JSON with label, score, and explanation fields',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: A table with an ai-sentiment field and a record with text content
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'reviews',
            fields: [
              { id: 1, name: 'text', type: 'long-text', required: true },
              {
                id: 2,
                name: 'sentiment',
                type: 'ai-sentiment',
                sourceFields: ['text'],
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })
      // WHEN: Sentiment analysis is computed
      await executeQuery("INSERT INTO reviews (text) VALUES ('This product is amazing!')")
      // THEN: The result contains { label, score, explanation } structure
      const result = await executeQuery('SELECT sentiment FROM reviews WHERE id = 1')
      const sentiment = result.sentiment
      expect(sentiment).toHaveProperty('label')
      expect(sentiment).toHaveProperty('score')
      expect(sentiment).toHaveProperty('explanation')
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-SENTIMENT-003: label is one of positive, negative, neutral, or mixed',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: Multiple records with varying sentiment content
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'reviews',
            fields: [
              { id: 1, name: 'text', type: 'long-text', required: true },
              {
                id: 2,
                name: 'sentiment',
                type: 'ai-sentiment',
                sourceFields: ['text'],
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })
      // WHEN: Sentiment analysis is computed for each
      await executeQuery("INSERT INTO reviews (text) VALUES ('I love this!')")
      await executeQuery("INSERT INTO reviews (text) VALUES ('This is terrible.')")
      // THEN: The label field is always one of the four allowed values
      const results = await executeQuery('SELECT sentiment FROM reviews ORDER BY id')
      for (const row of results.rows) {
        expect(['positive', 'negative', 'neutral', 'mixed']).toContain(row.sentiment.label)
      }
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-SENTIMENT-004: score is a float between 0.0 and 1.0 representing confidence',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: A record with clear positive sentiment
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'reviews',
            fields: [
              { id: 1, name: 'text', type: 'long-text', required: true },
              {
                id: 2,
                name: 'sentiment',
                type: 'ai-sentiment',
                sourceFields: ['text'],
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })
      // WHEN: Sentiment analysis is computed
      await executeQuery("INSERT INTO reviews (text) VALUES ('Absolutely wonderful experience!')")
      // THEN: The score is between 0.0 and 1.0 inclusive
      const result = await executeQuery('SELECT sentiment FROM reviews WHERE id = 1')
      expect(result.sentiment.score).toBeGreaterThanOrEqual(0)
      expect(result.sentiment.score).toBeLessThanOrEqual(1)
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-SENTIMENT-005: should include explanation justifying the classification',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: A table with ai-sentiment field
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'reviews',
            fields: [
              { id: 1, name: 'text', type: 'long-text', required: true },
              {
                id: 2,
                name: 'sentiment',
                type: 'ai-sentiment',
                sourceFields: ['text'],
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })
      // WHEN: A record is created
      await executeQuery(
        "INSERT INTO reviews (text) VALUES ('The food was great but the service was slow.')"
      )
      // THEN: Explanation is a non-empty string
      const result = await executeQuery('SELECT sentiment FROM reviews WHERE id = 1')
      const sentiment =
        typeof result.sentiment === 'string' ? JSON.parse(result.sentiment) : result.sentiment
      expect(typeof sentiment.explanation).toBe('string')
      expect(sentiment.explanation.length).toBeGreaterThan(0)
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-SENTIMENT-006: should validate AI output matches JSONB structure',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: A table with ai-sentiment field
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'reviews',
            fields: [
              { id: 1, name: 'text', type: 'long-text', required: true },
              {
                id: 2,
                name: 'sentiment',
                type: 'ai-sentiment',
                sourceFields: ['text'],
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })
      // WHEN: A record is created
      await executeQuery("INSERT INTO reviews (text) VALUES ('Decent product for the price.')")
      // THEN: Output is valid JSONB with expected structure (or NULL if validation failed)
      const result = await executeQuery('SELECT sentiment FROM reviews WHERE id = 1')
      if (result.sentiment !== null) {
        const sentiment =
          typeof result.sentiment === 'string' ? JSON.parse(result.sentiment) : result.sentiment
        expect(sentiment).toHaveProperty('label')
        expect(sentiment).toHaveProperty('score')
        expect(sentiment).toHaveProperty('explanation')
      }
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-SENTIMENT-007: should use default prompt when no custom prompt provided',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: An ai-sentiment field without custom prompt
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'reviews',
            fields: [
              { id: 1, name: 'text', type: 'long-text', required: true },
              {
                id: 2,
                name: 'sentiment',
                type: 'ai-sentiment',
                sourceFields: ['text'],
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })
      // WHEN: A record is created
      await executeQuery("INSERT INTO reviews (text) VALUES ('I love this product!')")
      // THEN: Sentiment is computed with default prompt
      const result = await executeQuery('SELECT sentiment FROM reviews WHERE id = 1')
      expect(result.sentiment).toBeTruthy()
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-SENTIMENT-008: should support custom prompt to adjust analysis focus',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: An ai-sentiment field with custom prompt
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'reviews',
            fields: [
              { id: 1, name: 'text', type: 'long-text', required: true },
              {
                id: 2,
                name: 'support_tone',
                type: 'ai-sentiment',
                sourceFields: ['text'],
                prompt: "Analyze the customer's emotional state and urgency level",
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })
      // WHEN: A record is created
      await executeQuery(
        "INSERT INTO reviews (text) VALUES ('This is URGENT! My order has been lost and nobody is helping!')"
      )
      // THEN: Sentiment reflects custom analysis focus
      const result = await executeQuery('SELECT support_tone FROM reviews WHERE id = 1')
      expect(result.support_tone).toBeTruthy()
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-SENTIMENT-009: should return NULL when all source fields are empty or NULL',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: An ai-sentiment field with nullable source
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'reviews',
            fields: [
              { id: 1, name: 'text', type: 'long-text' },
              {
                id: 2,
                name: 'sentiment',
                type: 'ai-sentiment',
                sourceFields: ['text'],
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })
      // WHEN: A record with NULL source
      await executeQuery('INSERT INTO reviews (text) VALUES (NULL)')
      // THEN: Sentiment is NULL
      const result = await executeQuery('SELECT sentiment FROM reviews WHERE id = 1')
      expect(result.sentiment).toBeNull()
      expect(await ai.getRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-SENTIMENT-010: a ai-sentiment field declaring `temperature` or `maxTokens` is refused at validation, the message saying it is always asked with temperature 0',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: a ai-sentiment field written for an older release, still tuning its sampling
      // WHEN: the config is validated
      // THEN: each key is refused, the message saying the answer is deterministic
      await expectRetiredSamplingOptionsRefused()
    }
  )

  test(
    'APP-TABLES-FIELD-AI-SENTIMENT-014: an ai-sentiment field asks the provider with temperature 0 and room for the answer up to AI_MAX_TOKENS',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: a shop's reviews table reading the tone of each review
      await startServerWithSchema({
        name: 'shop-reviews',
        tables: [
          {
            id: 1,
            name: 'reviews',
            fields: [
              { id: 1, name: 'text', type: 'long-text', required: true },
              {
                id: 2,
                name: 'sentiment',
                type: 'ai-sentiment',
                sourceFields: ['text'],
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: a review is posted
      await executeQuery(
        "INSERT INTO reviews (text) VALUES ('Outstanding quality and fast shipping.')"
      )

      // THEN: the provider is asked deterministically, with the default limit of an answer
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.at(-1)?.temperature).toBe(0)
      expect(requests.at(-1)?.body.max_completion_tokens).toBe(12_288)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-SENTIMENT-011: should call the model the operator sets in AI_MODEL',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: An ai-sentiment field, on a server whose operator set AI_MODEL
      await startServerWithSchema(
        {
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'reviews',
              fields: [
                { id: 1, name: 'text', type: 'long-text', required: true },
                {
                  id: 2,
                  name: 'sentiment',
                  type: 'ai-sentiment',
                  sourceFields: ['text'],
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
      await executeQuery(
        "INSERT INTO reviews (text) VALUES ('Average experience, nothing special.')"
      )
      // THEN: Sentiment is generated
      const result = await executeQuery('SELECT sentiment FROM reviews WHERE id = 1')
      expect(result.sentiment).toBeTruthy()
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
      // AND: the request named the operator's AI_MODEL
      expect(requests.at(-1)?.model).toBe('claude-3-haiku-20240307')
    }
  )

  test(
    'APP-TABLES-FIELD-AI-SENTIMENT-012: should compute on record creation when computeOn is create or both',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: An ai-sentiment field with computeOn: 'create'
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'reviews',
            fields: [
              { id: 1, name: 'text', type: 'long-text', required: true },
              {
                id: 2,
                name: 'sentiment',
                type: 'ai-sentiment',
                sourceFields: ['text'],
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })
      // WHEN: A record is created
      await executeQuery("INSERT INTO reviews (text) VALUES ('Great product!')")
      // THEN: Sentiment is populated immediately
      const result = await executeQuery('SELECT sentiment FROM reviews WHERE id = 1')
      expect(result.sentiment).toBeTruthy()
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-SENTIMENT-013: should support JSON path queries on sentiment JSONB data',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: A table with ai-sentiment field populated
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'reviews',
            fields: [
              { id: 1, name: 'text', type: 'long-text', required: true },
              {
                id: 2,
                name: 'sentiment',
                type: 'ai-sentiment',
                sourceFields: ['text'],
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })
      // WHEN: Multiple records are created
      await executeQuery(
        "INSERT INTO reviews (text) VALUES ('Amazing product!'), ('Terrible experience.')"
      )
      // THEN: Can query by sentiment label using JSONB path
      const positive = await executeQuery(
        "SELECT COUNT(*) as count FROM reviews WHERE sentiment->>'label' = 'positive'"
      )
      const negative = await executeQuery(
        "SELECT COUNT(*) as count FROM reviews WHERE sentiment->>'label' = 'negative'"
      )
      expect(Number(positive.count) + Number(negative.count)).toBeGreaterThan(0)
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-TABLES-FIELD-AI-SENTIMENT-REGRESSION: user can complete full AI sentiment workflow',
    { tag: ['@regression', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      await startServerWithSchema(
        {
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'reviews',
              fields: [
                { id: 1, name: 'text', type: 'long-text', required: true },
                {
                  id: 2,
                  name: 'sentiment',
                  type: 'ai-sentiment',
                  sourceFields: ['text'],
                  computeOn: 'both',
                },
              ],
              permissions: { read: 'all' },
            },
          ],
        },
        { env: { AI_PROVIDER: 'openai', AI_MODEL: 'gpt-4o-mini' } }
      )

      await test.step('APP-TABLES-FIELD-AI-SENTIMENT-001: Creates JSONB column', async () => {
        const col = await executeQuery(
          "SELECT data_type FROM information_schema.columns WHERE table_name='reviews' AND column_name='sentiment'"
        )
        expect(col.data_type).toBe('jsonb')
      })

      await test.step('APP-TABLES-FIELD-AI-SENTIMENT-002: Returns structured JSON', async () => {
        await executeQuery("INSERT INTO reviews (text) VALUES ('This product is amazing!')")
        const result = await executeQuery('SELECT sentiment FROM reviews WHERE id = 1')
        expect(result.sentiment).toHaveProperty('label')
        expect(result.sentiment).toHaveProperty('score')
      })

      await test.step('APP-TABLES-FIELD-AI-SENTIMENT-003: Label is one of positive/negative/neutral/mixed', async () => {
        const result = await executeQuery('SELECT sentiment FROM reviews WHERE id = 1')
        expect(['positive', 'negative', 'neutral', 'mixed']).toContain(result.sentiment.label)
      })

      await test.step('APP-TABLES-FIELD-AI-SENTIMENT-004: Score is between 0.0 and 1.0', async () => {
        const result = await executeQuery('SELECT sentiment FROM reviews WHERE id = 1')
        expect(result.sentiment.score).toBeGreaterThanOrEqual(0)
        expect(result.sentiment.score).toBeLessThanOrEqual(1)
      })

      await test.step('APP-TABLES-FIELD-AI-SENTIMENT-005: Includes explanation', async () => {
        const result = await executeQuery('SELECT sentiment FROM reviews WHERE id = 1')
        expect(result.sentiment).toHaveProperty('explanation')
        expect(result.sentiment.explanation.length).toBeGreaterThan(0)
      })

      await test.step('APP-TABLES-FIELD-AI-SENTIMENT-006: Validates AI output structure', async () => {
        const result = await executeQuery('SELECT sentiment FROM reviews WHERE id = 1')
        expect(typeof result.sentiment).toBe('object')
      })

      await test.step('APP-TABLES-FIELD-AI-SENTIMENT-007: Uses default prompt', async () => {
        const result = await executeQuery('SELECT sentiment FROM reviews WHERE id = 1')
        expect(result.sentiment).not.toBeNull()
      })

      await test.step('APP-TABLES-FIELD-AI-SENTIMENT-008: Supports custom prompt', async () => {
        await executeQuery("INSERT INTO reviews (text) VALUES ('The service was terrible')")
        const result = await executeQuery('SELECT sentiment FROM reviews WHERE id = 2')
        expect(result.sentiment).not.toBeNull()
      })

      await test.step('APP-TABLES-FIELD-AI-SENTIMENT-009: Returns NULL for empty source', async () => {
        await executeQuery("INSERT INTO reviews (text) VALUES ('')")
        const result = await executeQuery('SELECT sentiment FROM reviews WHERE id = 3')
        expect(result.sentiment).toBeNull()
      })

      await test.step('APP-TABLES-FIELD-AI-SENTIMENT-010: a ai-sentiment field declaring temperature or maxTokens is refused at validation', async () => {
        await expectRetiredSamplingOptionsRefused()
      })

      await test.step('APP-TABLES-FIELD-AI-SENTIMENT-011: Calls the AI_MODEL of the operator', async () => {
        const result = await executeQuery('SELECT sentiment FROM reviews WHERE id = 2')
        expect(result.sentiment).not.toBeNull()
      })

      await test.step('APP-TABLES-FIELD-AI-SENTIMENT-012: Computes on record creation', async () => {
        await executeQuery("INSERT INTO reviews (text) VALUES ('Great experience overall')")
        const result = await executeQuery('SELECT sentiment FROM reviews WHERE id = 4')
        expect(result.sentiment).not.toBeNull()
      })

      await test.step('APP-TABLES-FIELD-AI-SENTIMENT-013: Supports JSON path queries', async () => {
        const result = await executeQuery(
          "SELECT sentiment->>'label' AS label FROM reviews WHERE id = 1"
        )
        expect(['positive', 'negative', 'neutral', 'mixed']).toContain(result.label)
      })

      await test.step('APP-TABLES-FIELD-AI-SENTIMENT-014: an ai-sentiment field asks the provider with temperature 0 and room for the answer up to AI_MAX_TOKENS', async () => {
        await executeQuery(
          "INSERT INTO reviews (text) VALUES ('Outstanding quality and fast shipping.')"
        )
        await expect
          .poll(
            async () => {
              const call = (await ai.getRequests())
                .filter((c) => (c.messages ?? []).some((m) => m.content.includes('fast shipping')))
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
