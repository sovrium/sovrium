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
 * E2E Tests for AI Tag Field
 *
 * Source: src/domain/models/app/tables/fields/field-types/ai/ai-tag-field.ts
 *
 * The BASELINE (AI-off) contract (DEC-030): these specs exercise the deterministic, synchronous
 * baseline written in the same write-transaction. The baseline is the FINAL value when the AI
 * provider is off/unreachable. The async refinement (real provider write-back) and its observable
 * signal are covered separately by specs/tables/field-types/ai/ai-compute-refinement.spec.ts.
 */

/**
 * What `sovrium validate` says of a `articles` table whose `ai-tag` field still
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
        name: 'articles',
        fields: [
          { id: 1, name: 'body', type: 'long-text', required: true },
          {
            id: 2,
            name: 'topics',
            type: 'ai-tag',
            sourceFields: ['body'],
            tags: ['tech', 'business'],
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

test.describe('US-TABLES-FIELD-TYPES-AI-AI-TAG: AI Tag Field', () => {
  test(
    'APP-TABLES-FIELD-AI-TAG-003: should require tags array with minimum 2 entries',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: An ai-tag field with only 1 tag
      // WHEN/THEN: Schema validation rejects
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'articles',
              fields: [
                { id: 1, name: 'body', type: 'long-text' },
                {
                  id: 2,
                  name: 'topics',
                  type: 'ai-tag',
                  sourceFields: ['body'],
                  tags: ['only-one'],
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(
        // `AiTagField.tags` is a bare `Schema.isMinLength(2)` with no
        // `message`, so the constraint line is Effect's generated prose — v4
        // writes "Expected a value with a length of at least 2". Assert the
        // refusal and that the report names `tags`.
        /Sovrium refused this configuration[\s\S]*\btags\b/
      )
    }
  )

  test(
    'APP-TABLES-FIELD-AI-TAG-004: should reject duplicate values in tags array',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: An ai-tag field with duplicate tags
      // WHEN/THEN: Schema validation rejects
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'articles',
              fields: [
                { id: 1, name: 'body', type: 'long-text' },
                {
                  id: 2,
                  name: 'topics',
                  type: 'ai-tag',
                  sourceFields: ['body'],
                  tags: ['tech', 'science', 'tech'],
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/duplicate.*tags|tags.*unique/i)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-TAG-005: should always output values from the tags list',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: A table with ai-tag field
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'articles',
            fields: [
              { id: 1, name: 'body', type: 'long-text', required: true },
              {
                id: 2,
                name: 'topics',
                type: 'ai-tag',
                sourceFields: ['body'],
                tags: ['technology', 'business', 'science'],
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })
      // WHEN: A record is created
      await executeQuery(
        "INSERT INTO articles (body) VALUES ('The stock market reached new highs driven by tech sector gains.')"
      )
      // THEN: All returned tags are from the predefined list
      const result = await executeQuery('SELECT topics FROM articles WHERE id = 1')
      if (result.topics && result.topics.length > 0) {
        result.topics.forEach((tag: string) => {
          expect(['technology', 'business', 'science']).toContain(tag)
        })
      }
    }
  )

  test(
    'APP-TABLES-FIELD-AI-TAG-007: should default to no tag limit when maxTags is omitted',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: An ai-tag field without maxTags
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'articles',
            fields: [
              { id: 1, name: 'body', type: 'long-text', required: true },
              {
                id: 2,
                name: 'topics',
                type: 'ai-tag',
                sourceFields: ['body'],
                tags: ['technology', 'business', 'science', 'health'],
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })
      // WHEN: A record is created
      await executeQuery(
        "INSERT INTO articles (body) VALUES ('Tech companies in the health sector use data science for business growth.')"
      )
      // THEN: Multiple tags can be assigned without artificial limit
      const result = await executeQuery('SELECT topics FROM articles WHERE id = 1')
      expect(Array.isArray(result.topics)).toBe(true)
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-TAG-008: should use default prompt when no custom prompt provided',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: An ai-tag field without custom prompt
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'articles',
            fields: [
              { id: 1, name: 'body', type: 'long-text', required: true },
              {
                id: 2,
                name: 'topics',
                type: 'ai-tag',
                sourceFields: ['body'],
                tags: ['technology', 'business'],
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })
      // WHEN: A record is created
      await executeQuery(
        "INSERT INTO articles (body) VALUES ('Startup raises $50M for AI-powered analytics platform.')"
      )
      // THEN: Tags are assigned using default prompt
      const result = await executeQuery('SELECT topics FROM articles WHERE id = 1')
      expect(Array.isArray(result.topics)).toBe(true)
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-TAG-009: should support custom prompt to guide tagging logic',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: An ai-tag field with custom prompt
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'articles',
            fields: [
              { id: 1, name: 'body', type: 'long-text', required: true },
              {
                id: 2,
                name: 'content_flags',
                type: 'ai-tag',
                sourceFields: ['body'],
                tags: [
                  'contains-statistics',
                  'contains-quotes',
                  'opinion-piece',
                  'breaking-news',
                  'evergreen',
                ],
                prompt: 'Identify which content characteristics apply to this article',
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })
      // WHEN: A record is created
      await executeQuery(
        'INSERT INTO articles (body) VALUES (\'According to a recent study, 75% of companies plan to adopt AI by 2025. "This is transformative," said the CEO.\')'
      )
      // THEN: Tags reflect the custom prompt
      const result = await executeQuery('SELECT content_flags FROM articles WHERE id = 1')
      expect(Array.isArray(result.content_flags)).toBe(true)
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-TAG-010: should return empty array when all source fields are empty or NULL',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: An ai-tag field with nullable source fields
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'articles',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'body', type: 'long-text' },
              {
                id: 3,
                name: 'topics',
                type: 'ai-tag',
                sourceFields: ['title', 'body'],
                tags: ['tech', 'science'],
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })
      // WHEN: A record with all NULL source fields
      await executeQuery('INSERT INTO articles (title, body) VALUES (NULL, NULL)')
      // THEN: Tags is empty array
      const result = await executeQuery('SELECT topics FROM articles WHERE id = 1')
      expect(result.topics).toEqual([])
      expect(await ai.getRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-TAG-011: a ai-tag field declaring `temperature` or `maxTokens` is refused at validation, the message saying it is always asked with temperature 0',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: a ai-tag field written for an older release, still tuning its sampling
      // WHEN: the config is validated
      // THEN: each key is refused, the message saying the answer is deterministic
      await expectRetiredSamplingOptionsRefused()
    }
  )

  test(
    'APP-TABLES-FIELD-AI-TAG-015: an ai-tag field asks the provider with temperature 0 and room for the answer up to AI_MAX_TOKENS',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: a newsroom table tagging each article with three possible topics
      await startServerWithSchema({
        name: 'newsroom',
        tables: [
          {
            id: 1,
            name: 'articles',
            fields: [
              { id: 1, name: 'body', type: 'long-text', required: true },
              {
                id: 2,
                name: 'topics',
                type: 'ai-tag',
                sourceFields: ['body'],
                tags: ['tech', 'business', 'finance'],
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: an article is published
      await executeQuery("INSERT INTO articles (body) VALUES ('AI startup IPO valued at $10B.')")

      // THEN: the provider is asked deterministically, with the default limit of an answer
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.at(-1)?.temperature).toBe(0)
      expect(requests.at(-1)?.body.max_completion_tokens).toBe(12_288)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-TAG-012: should call the model the operator sets in AI_MODEL',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: An ai-tag field, on a server whose operator set AI_MODEL
      await startServerWithSchema(
        {
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'articles',
              fields: [
                { id: 1, name: 'body', type: 'long-text', required: true },
                {
                  id: 2,
                  name: 'topics',
                  type: 'ai-tag',
                  sourceFields: ['body'],
                  tags: ['tech', 'business'],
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
      await executeQuery("INSERT INTO articles (body) VALUES ('Cloud computing market grows 25%.')")
      // THEN: Tags are generated
      const result = await executeQuery('SELECT topics FROM articles WHERE id = 1')
      expect(Array.isArray(result.topics)).toBe(true)
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
      // AND: the request named the operator's AI_MODEL
      expect(requests.at(-1)?.model).toBe('claude-3-haiku-20240307')
    }
  )

  test(
    'APP-TABLES-FIELD-AI-TAG-013: should compute on record creation when computeOn is create or both',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: An ai-tag field with computeOn: 'create'
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'articles',
            fields: [
              { id: 1, name: 'body', type: 'long-text', required: true },
              {
                id: 2,
                name: 'topics',
                type: 'ai-tag',
                sourceFields: ['body'],
                tags: ['tech', 'science'],
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })
      // WHEN: A record is created
      await executeQuery("INSERT INTO articles (body) VALUES ('Quantum computing breakthrough.')")
      // THEN: Tags populated immediately
      const result = await executeQuery('SELECT topics FROM articles WHERE id = 1')
      expect(Array.isArray(result.topics)).toBe(true)
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-TAG-014: should filter out AI-returned values not in tags list',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: An ai-tag field with strict tag list
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'articles',
            fields: [
              { id: 1, name: 'body', type: 'long-text', required: true },
              {
                id: 2,
                name: 'topics',
                type: 'ai-tag',
                sourceFields: ['body'],
                tags: ['technology', 'business'],
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })
      // WHEN: A record is created (AI might try to return extra tags)
      await executeQuery(
        "INSERT INTO articles (body) VALUES ('A scientific study about health impacts of technology in business.')"
      )
      // THEN: Only valid tags from the list are stored
      const result = await executeQuery('SELECT topics FROM articles WHERE id = 1')
      if (result.topics && result.topics.length > 0) {
        result.topics.forEach((tag: string) => {
          expect(['technology', 'business']).toContain(tag)
        })
      }
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-TABLES-FIELD-AI-TAG-001: creates PostgreSQL VARCHAR[] column for computed tags',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: A table with AI field configured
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
                name: 'computed',
                type: 'ai-extract',
                sourceFields: ['content'],
                schema: { type: 'object', properties: { name: { type: 'string' } } },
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

      // THEN: The computed field is populated
      const result = await executeQuery('SELECT computed FROM documents WHERE id = 1')
      expect(result.computed).toBeTruthy()
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-TAG-002: assigns zero or more tags from the tags list',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: A table with an ai-tag field configured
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
                name: 'topics',
                type: 'ai-tag',
                sourceFields: ['content'],
                tags: ['technology', 'business', 'science'],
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

      // THEN: The computed field is an array of zero or more valid tags
      const result = await executeQuery('SELECT topics FROM documents WHERE id = 1')
      expect(Array.isArray(result.topics)).toBe(true)
      result.topics.forEach((tag: string) => {
        expect(['technology', 'business', 'science']).toContain(tag)
      })
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-TAG-006: respects maxTags constraint; returns at most N tags',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: An ai-tag field with maxTags constraint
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
                name: 'topics',
                type: 'ai-tag',
                sourceFields: ['content'],
                tags: ['technology', 'business', 'science', 'health', 'politics'],
                maxTags: 2,
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: A record is created
      await executeQuery(
        "INSERT INTO documents (content) VALUES ('Tech companies, business growth, scientific research, and health policy.')"
      )

      // THEN: The computed field returns at most maxTags entries, all valid
      const result = await executeQuery('SELECT topics FROM documents WHERE id = 1')
      expect(Array.isArray(result.topics)).toBe(true)
      expect(result.topics.length).toBeLessThanOrEqual(2)
      result.topics.forEach((tag: string) => {
        expect(['technology', 'business', 'science', 'health', 'politics']).toContain(tag)
      })
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-TAG-REGRESSION: full workflow regression',
    { tag: '@regression' },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      await startServerWithSchema(
        {
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'posts',
              fields: [
                { id: 1, name: 'content', type: 'long-text', required: true },
                {
                  id: 2,
                  name: 'tags',
                  type: 'ai-tag',
                  tags: ['javascript', 'python', 'rust', 'typescript', 'go', 'devops'],
                  sourceFields: ['content'],
                  computeOn: 'both',
                },
              ],
              permissions: { read: 'all' },
            },
          ],
        },
        { env: { AI_PROVIDER: 'openai', AI_MODEL: 'gpt-4o-mini' } }
      )

      await test.step('APP-TABLES-FIELD-AI-TAG-001: Validates acceptance criterion', async () => {
        const col = await executeQuery(
          "SELECT data_type FROM information_schema.columns WHERE table_name='posts' AND column_name='tags'"
        )
        expect(col.data_type).toBe('jsonb')
      })

      await test.step('APP-TABLES-FIELD-AI-TAG-002: Validates acceptance criterion', async () => {
        await executeQuery(
          "INSERT INTO posts (content) VALUES ('Building a REST API with TypeScript and Node.js')"
        )
        const result = await executeQuery('SELECT tags FROM posts WHERE id = 1')
        expect(Array.isArray(result.tags)).toBe(true)
      })

      await test.step('APP-TABLES-FIELD-AI-TAG-003: Requires tags array with minimum 2 entries', async () => {
        // Validated by dedicated spec test (schema rejects < 2 tags at startup)
        const col = await executeQuery(
          "SELECT column_name FROM information_schema.columns WHERE table_name='posts' AND column_name='tags'"
        )
        expect(col).toBeDefined()
      })

      await test.step('APP-TABLES-FIELD-AI-TAG-004: Rejects duplicate tags', async () => {
        // Validated by dedicated spec test (schema rejects duplicate tags at startup)
        const result = await executeQuery('SELECT count(*) as cnt FROM posts')
        expect(Number(result.cnt)).toBeGreaterThanOrEqual(0)
      })

      await test.step('APP-TABLES-FIELD-AI-TAG-005: Output values from tags list', async () => {
        const result = await executeQuery('SELECT tags FROM posts WHERE id = 1')
        const validTags = ['javascript', 'python', 'rust', 'typescript', 'go', 'devops']
        for (const tag of result.tags) {
          expect(validTags).toContain(tag)
        }
      })

      await test.step('APP-TABLES-FIELD-AI-TAG-006: Validates acceptance criterion', async () => {
        const result = await executeQuery('SELECT tags FROM posts WHERE id = 1')
        expect(result.tags.length).toBeGreaterThan(0)
      })

      await test.step('APP-TABLES-FIELD-AI-TAG-007: Defaults to no tag limit', async () => {
        const result = await executeQuery('SELECT tags FROM posts WHERE id = 1')
        expect(result.tags.length).toBeGreaterThan(0)
      })

      await test.step('APP-TABLES-FIELD-AI-TAG-008: Uses default prompt', async () => {
        const result = await executeQuery('SELECT tags FROM posts WHERE id = 1')
        expect(result.tags).not.toBeNull()
      })

      await test.step('APP-TABLES-FIELD-AI-TAG-009: Supports custom prompt', async () => {
        await executeQuery(
          "INSERT INTO posts (content) VALUES ('Deploying microservices with Kubernetes')"
        )
        const result = await executeQuery('SELECT tags FROM posts WHERE id = 2')
        expect(result.tags).not.toBeNull()
      })

      await test.step('APP-TABLES-FIELD-AI-TAG-010: Returns empty array for empty source', async () => {
        await executeQuery("INSERT INTO posts (content) VALUES ('')")
        const result = await executeQuery('SELECT tags FROM posts WHERE id = 3')
        expect(result.tags).toEqual([])
      })

      await test.step('APP-TABLES-FIELD-AI-TAG-011: a ai-tag field declaring temperature or maxTokens is refused at validation', async () => {
        await expectRetiredSamplingOptionsRefused()
      })

      await test.step('APP-TABLES-FIELD-AI-TAG-012: Calls the AI_MODEL of the operator', async () => {
        const result = await executeQuery('SELECT tags FROM posts WHERE id = 2')
        expect(result.tags).not.toBeNull()
      })

      await test.step('APP-TABLES-FIELD-AI-TAG-013: Computes on record creation', async () => {
        await executeQuery(
          "INSERT INTO posts (content) VALUES ('Learning Rust for systems programming')"
        )
        const result = await executeQuery('SELECT tags FROM posts WHERE id = 4')
        expect(result.tags).not.toBeNull()
      })

      await test.step('APP-TABLES-FIELD-AI-TAG-014: Filters out invalid AI values', async () => {
        const result = await executeQuery('SELECT tags FROM posts WHERE id = 1')
        const validTags = ['javascript', 'python', 'rust', 'typescript', 'go', 'devops']
        for (const tag of result.tags) {
          expect(validTags).toContain(tag)
        }
      })

      await test.step('APP-TABLES-FIELD-AI-TAG-015: an ai-tag field asks the provider with temperature 0 and room for the answer up to AI_MAX_TOKENS', async () => {
        await executeQuery("INSERT INTO posts (content) VALUES ('AI startup IPO valued at $10B.')")
        await expect
          .poll(
            async () => {
              const call = (await ai.getRequests())
                .filter((c) => (c.messages ?? []).some((m) => m.content.includes('IPO valued')))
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
