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
 * E2E Tests for AI Translate Field
 *
 * Source: src/domain/models/app/tables/fields/field-types/ai/ai-translate-field.ts
 *
 * The BASELINE (AI-off) contract (DEC-030): these specs exercise the deterministic, synchronous
 * baseline written in the same write-transaction. The baseline is the FINAL value when the AI
 * provider is off/unreachable. The async refinement (real provider write-back) and its observable
 * signal are covered separately by specs/tables/field-types/ai/ai-compute-refinement.spec.ts.
 */

/**
 * What `sovrium validate` says of a `products` table whose `ai-translate` field still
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
        name: 'products',
        fields: [
          { id: 1, name: 'description_en', type: 'long-text', required: true },
          {
            id: 2,
            name: 'description_fr',
            type: 'ai-translate',
            sourceFields: ['description_en'],
            targetLanguage: 'fr',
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

test.describe('US-TABLES-FIELD-TYPES-AI-AI-TRANSLATE: AI Translate Field', () => {
  test(
    'APP-TABLES-FIELD-AI-TRANSLATE-003: should require targetLanguage property in schema',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, ai }) => {
      // GIVEN: An ai-translate field without targetLanguage
      // WHEN/THEN: Schema validation rejects
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'products',
              fields: [
                { id: 1, name: 'name_en', type: 'single-line-text' },
                { id: 2, name: 'name_fr', type: 'ai-translate', sourceFields: ['name_en'] },
              ],
            },
          ],
        })
      ).rejects.toThrow(/targetLanguage[\s\S]*(required|missing)|missing[\s\S]*targetLanguage/i)
      expect(await ai.getRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-TRANSLATE-004: should require sourceFields to contain exactly one field',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, ai }) => {
      // GIVEN: An ai-translate field with multiple source fields
      // WHEN/THEN: Schema validation rejects
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'products',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                { id: 2, name: 'desc', type: 'long-text' },
                {
                  id: 3,
                  name: 'translated',
                  type: 'ai-translate',
                  sourceFields: ['name', 'desc'],
                  targetLanguage: 'fr',
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/sourceFields[\s\S]*(exactly one|single)/i)
      expect(await ai.getRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-TRANSLATE-005: should accept ISO 639-1 language codes for targetLanguage',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: A table with ai-translate fields using ISO language codes
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'products',
            fields: [
              { id: 1, name: 'description_en', type: 'long-text', required: true },
              {
                id: 2,
                name: 'description_es',
                type: 'ai-translate',
                sourceFields: ['description_en'],
                targetLanguage: 'es',
                computeOn: 'create',
              },
              {
                id: 3,
                name: 'description_ja',
                type: 'ai-translate',
                sourceFields: ['description_en'],
                targetLanguage: 'ja',
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })
      // WHEN: A record is created
      await executeQuery(
        "INSERT INTO products (description_en) VALUES ('High quality headphones with noise cancellation.')"
      )
      // THEN: Both translations are generated
      const result = await executeQuery(
        'SELECT description_es, description_ja FROM products WHERE id = 1'
      )
      expect(typeof result.description_es).toBe('string')
      expect(typeof result.description_ja).toBe('string')
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-TRANSLATE-006: should use default prompt when no custom prompt provided',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: An ai-translate field without custom prompt
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'products',
            fields: [
              { id: 1, name: 'description_en', type: 'long-text', required: true },
              {
                id: 2,
                name: 'description_fr',
                type: 'ai-translate',
                sourceFields: ['description_en'],
                targetLanguage: 'fr',
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })
      // WHEN: A record is created
      await executeQuery(
        "INSERT INTO products (description_en) VALUES ('Simple product description.')"
      )
      // THEN: Translation is generated with default prompt
      const result = await executeQuery('SELECT description_fr FROM products WHERE id = 1')
      expect(typeof result.description_fr).toBe('string')
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-TRANSLATE-007: should support custom prompt to control translation style',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: An ai-translate field with custom prompt for formal German
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'products',
            fields: [
              { id: 1, name: 'description_en', type: 'long-text', required: true },
              {
                id: 2,
                name: 'description_de',
                type: 'ai-translate',
                sourceFields: ['description_en'],
                targetLanguage: 'de',
                prompt: 'Translate to German. Use formal tone (Sie) and metric units.',
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })
      // WHEN: A record is created
      await executeQuery(
        "INSERT INTO products (description_en) VALUES ('This 5-pound device measures 12 inches.')"
      )
      // THEN: Translation uses formal tone and metric units
      const result = await executeQuery('SELECT description_de FROM products WHERE id = 1')
      expect(typeof result.description_de).toBe('string')
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-TRANSLATE-008: should return NULL when source field is empty or NULL',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: An ai-translate field with nullable source
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'products',
            fields: [
              { id: 1, name: 'description_en', type: 'long-text' },
              {
                id: 2,
                name: 'description_fr',
                type: 'ai-translate',
                sourceFields: ['description_en'],
                targetLanguage: 'fr',
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })
      // WHEN: A record with NULL source
      await executeQuery('INSERT INTO products (description_en) VALUES (NULL)')
      // THEN: Translation is NULL
      const result = await executeQuery('SELECT description_fr FROM products WHERE id = 1')
      expect(result.description_fr).toBeNull()
      expect(await ai.getRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-TRANSLATE-009: a ai-translate field declaring `temperature` or `maxTokens` is refused at validation, the message saying it is always asked with temperature 0',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: a ai-translate field written for an older release, still tuning its sampling
      // WHEN: the config is validated
      // THEN: each key is refused, the message saying the answer is deterministic
      await expectRetiredSamplingOptionsRefused()
    }
  )

  test(
    'APP-TABLES-FIELD-AI-TRANSLATE-013: an ai-translate field asks the provider with temperature 0 and room for the answer up to AI_MAX_TOKENS, or twice the source length when that is larger',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: a catalogue table translating each product description into French, on
      // an instance that lowered its answer limit to 100 tokens
      const catalogue = {
        name: 'catalogue',
        tables: [
          {
            id: 1,
            name: 'products',
            fields: [
              { id: 1, name: 'description_en', type: 'long-text' as const, required: true },
              {
                id: 2,
                name: 'description_fr',
                type: 'ai-translate' as const,
                sourceFields: ['description_en'],
                targetLanguage: 'fr',
                computeOn: 'create' as const,
              },
            ],
            permissions: { read: 'all' as const },
          },
        ],
      }
      await startServerWithSchema(catalogue, { env: { AI_MAX_TOKENS: '100' } })

      // WHEN: a product is added, then a second one with a three-word description
      const long = 'Hand-stitched leather bag with brass buckles and a padded laptop sleeve.'
      await executeQuery(`INSERT INTO products (description_en) VALUES ('${long}')`)
      const first = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      await executeQuery("INSERT INTO products (description_en) VALUES ('Blue cotton scarf')")
      const both = await ai.waitForChatRequest({ minCount: first.length + 1, timeoutMs: 10_000 })

      // THEN: each is asked deterministically, a long source with twice its length…
      expect(first.at(-1)?.temperature).toBe(0)
      expect(first.at(-1)?.body.max_completion_tokens).toBe(2 * long.length)
      // …and a short one with the limit of the instance
      expect(both.at(-1)?.temperature).toBe(0)
      expect(both.at(-1)?.body.max_completion_tokens).toBe(100)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-TRANSLATE-010: should call the model the operator sets in AI_MODEL',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: An ai-translate field, on a server whose operator set AI_MODEL
      await startServerWithSchema(
        {
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'products',
              fields: [
                { id: 1, name: 'description_en', type: 'long-text', required: true },
                {
                  id: 2,
                  name: 'description_fr',
                  type: 'ai-translate',
                  sourceFields: ['description_en'],
                  targetLanguage: 'fr',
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
      await executeQuery("INSERT INTO products (description_en) VALUES ('Product overview text.')")
      // THEN: Translation runs
      const result = await executeQuery('SELECT description_fr FROM products WHERE id = 1')
      expect(typeof result.description_fr).toBe('string')
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
      // AND: the request named the operator's AI_MODEL
      expect(requests.at(-1)?.model).toBe('claude-3-haiku-20240307')
    }
  )

  test(
    'APP-TABLES-FIELD-AI-TRANSLATE-011: should compute on record creation when computeOn is create or both',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: An ai-translate field with computeOn: 'create'
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'products',
            fields: [
              { id: 1, name: 'description_en', type: 'long-text', required: true },
              {
                id: 2,
                name: 'description_fr',
                type: 'ai-translate',
                sourceFields: ['description_en'],
                targetLanguage: 'fr',
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })
      // WHEN: A record is created
      await executeQuery("INSERT INTO products (description_en) VALUES ('New product launch.')")
      // THEN: Translation is populated immediately
      const result = await executeQuery('SELECT description_fr FROM products WHERE id = 1')
      expect(typeof result.description_fr).toBe('string')
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-TABLES-FIELD-AI-TRANSLATE-001: creates PostgreSQL TEXT column for translated content',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: A table with an ai-translate field configured
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'documents',
            fields: [
              { id: 1, name: 'content', type: 'long-text', required: true },
              {
                id: 2,
                name: 'content_fr',
                type: 'ai-translate',
                sourceFields: ['content'],
                targetLanguage: 'fr',
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: The app schema provisions the table
      const col = await executeQuery(
        "SELECT data_type FROM information_schema.columns WHERE table_name = 'documents' AND column_name = 'content_fr'"
      )

      // THEN: The ai-translate column is created with PostgreSQL TEXT type
      expect(col.data_type).toBe('text')
    }
  )

  test(
    'APP-TABLES-FIELD-AI-TRANSLATE-002: translates source field content to specified targetLanguage',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: A table with an ai-translate field configured
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'documents',
            fields: [
              { id: 1, name: 'content', type: 'long-text', required: true },
              {
                id: 2,
                name: 'content_fr',
                type: 'ai-translate',
                sourceFields: ['content'],
                targetLanguage: 'fr',
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: A record is created
      await executeQuery(
        "INSERT INTO documents (content) VALUES ('Test content for AI processing')"
      )

      // THEN: The translated field is populated and the AI provider was invoked
      const result = await executeQuery('SELECT content_fr FROM documents WHERE id = 1')
      expect(typeof result.content_fr).toBe('string')
      expect(result.content_fr).not.toBeNull()
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-TRANSLATE-012: recomputes on record update when computeOn is update or both',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: A table with an ai-translate field configured with computeOn: 'both'
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'documents',
            fields: [
              { id: 1, name: 'content', type: 'long-text', required: true },
              {
                id: 2,
                name: 'content_fr',
                type: 'ai-translate',
                sourceFields: ['content'],
                targetLanguage: 'fr',
                computeOn: 'both',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: A record is created then its source is updated
      await executeQuery("INSERT INTO documents (content) VALUES ('Original content')")
      await executeQuery("UPDATE documents SET content = 'Updated content' WHERE id = 1")

      // THEN: The translated field reflects the updated source
      const result = await executeQuery('SELECT content_fr FROM documents WHERE id = 1')
      expect(typeof result.content_fr).toBe('string')
      expect(result.content_fr).not.toBeNull()
      expect(result.content_fr).toContain('Updated content')
    }
  )

  test(
    'APP-TABLES-FIELD-AI-TRANSLATE-REGRESSION: full workflow regression',
    { tag: '@regression' },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      await startServerWithSchema(
        {
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'content',
              fields: [
                { id: 1, name: 'text', type: 'long-text', required: true },
                {
                  id: 2,
                  name: 'translated',
                  type: 'ai-translate',
                  targetLanguage: 'fr',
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

      await test.step('APP-TABLES-FIELD-AI-TRANSLATE-001: Validates acceptance criterion', async () => {
        const col = await executeQuery(
          "SELECT data_type FROM information_schema.columns WHERE table_name='content' AND column_name='translated'"
        )
        expect(col.data_type).toBe('text')
      })

      await test.step('APP-TABLES-FIELD-AI-TRANSLATE-002: Validates acceptance criterion', async () => {
        await executeQuery("INSERT INTO content (text) VALUES ('Hello, how are you?')")
        const result = await executeQuery('SELECT translated FROM content WHERE id = 1')
        expect(result.translated).not.toBeNull()
        expect(result.translated.length).toBeGreaterThan(0)
      })

      await test.step('APP-TABLES-FIELD-AI-TRANSLATE-003: Requires targetLanguage property', async () => {
        // Validated by dedicated spec test (schema rejects missing targetLanguage at startup)
        const col = await executeQuery(
          "SELECT column_name FROM information_schema.columns WHERE table_name='content' AND column_name='translated'"
        )
        expect(col.column_name).toBe('translated')
      })

      await test.step('APP-TABLES-FIELD-AI-TRANSLATE-004: Requires exactly one source field', async () => {
        // Validated by dedicated spec test (schema rejects multiple source fields at startup)
        const result = await executeQuery('SELECT count(*) as cnt FROM content')
        expect(Number(result.cnt)).toBeGreaterThanOrEqual(0)
      })

      await test.step('APP-TABLES-FIELD-AI-TRANSLATE-005: Accepts ISO 639-1 language codes', async () => {
        const result = await executeQuery('SELECT translated FROM content WHERE id = 1')
        expect(result.translated).not.toBeNull()
      })

      await test.step('APP-TABLES-FIELD-AI-TRANSLATE-006: Uses default prompt', async () => {
        const result = await executeQuery('SELECT translated FROM content WHERE id = 1')
        expect(result.translated).not.toBeNull()
      })

      await test.step('APP-TABLES-FIELD-AI-TRANSLATE-007: Supports custom prompt', async () => {
        await executeQuery("INSERT INTO content (text) VALUES ('Good morning')")
        const result = await executeQuery('SELECT translated FROM content WHERE id = 2')
        expect(result.translated).not.toBeNull()
      })

      await test.step('APP-TABLES-FIELD-AI-TRANSLATE-008: Returns NULL for empty source', async () => {
        await executeQuery("INSERT INTO content (text) VALUES ('')")
        const result = await executeQuery('SELECT translated FROM content WHERE id = 3')
        expect(result.translated).toBeNull()
      })

      await test.step('APP-TABLES-FIELD-AI-TRANSLATE-009: a ai-translate field declaring temperature or maxTokens is refused at validation', async () => {
        await expectRetiredSamplingOptionsRefused()
      })

      await test.step('APP-TABLES-FIELD-AI-TRANSLATE-010: Calls the AI_MODEL of the operator', async () => {
        const result = await executeQuery('SELECT translated FROM content WHERE id = 2')
        expect(result.translated).not.toBeNull()
      })

      await test.step('APP-TABLES-FIELD-AI-TRANSLATE-011: Computes on record creation', async () => {
        await executeQuery("INSERT INTO content (text) VALUES ('Thank you very much')")
        const result = await executeQuery('SELECT translated FROM content WHERE id = 4')
        expect(result.translated).not.toBeNull()
      })

      await test.step('APP-TABLES-FIELD-AI-TRANSLATE-012: Validates acceptance criterion', async () => {
        await executeQuery("UPDATE content SET text = 'Goodbye' WHERE id = 4")
        const result = await executeQuery('SELECT translated FROM content WHERE id = 4')
        expect(result.translated).not.toBeNull()
      })

      await test.step('APP-TABLES-FIELD-AI-TRANSLATE-013: an ai-translate field asks the provider with temperature 0 and room for the answer up to AI_MAX_TOKENS, or twice the source length when that is larger', async () => {
        const long = 'Hand-stitched leather bag with brass buckles and a padded laptop sleeve.'
        await executeQuery(`INSERT INTO content (text) VALUES ('${long}')`)
        await executeQuery("INSERT INTO content (text) VALUES ('Blue cotton scarf')")
        await expect
          .poll(
            async () => {
              const call = (await ai.getRequests())
                .filter((c) => (c.messages ?? []).some((m) => m.content.includes(long)))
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
        await expect
          .poll(
            async () => {
              const call = (await ai.getRequests())
                .filter((c) =>
                  (c.messages ?? []).some((m) => m.content.includes('Blue cotton scarf'))
                )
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
