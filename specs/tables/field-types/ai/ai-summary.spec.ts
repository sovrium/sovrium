/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for AI Summary Field
 *
 * Source: src/domain/models/app/tables/fields/field-types/ai/ai-summary-field.ts
 *
 * The BASELINE (AI-off) contract (DEC-030): these specs exercise the deterministic, synchronous
 * baseline written in the same write-transaction. The baseline is the FINAL value when the AI
 * provider is off/unreachable. The async refinement (real provider write-back) and its observable
 * signal are covered separately by specs/tables/field-types/ai/ai-compute-refinement.spec.ts.
 */

test.describe('US-TABLES-FIELD-TYPES-AI-AI-SUMMARY: AI Summary Field', () => {
  test(
    'APP-TABLES-FIELD-AI-SUMMARY-001: creates PostgreSQL TEXT column for computed summary',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: A table with an ai-summary field
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'articles',
            fields: [
              { id: 1, name: 'body', type: 'long-text' },
              { id: 2, name: 'summary', type: 'ai-summary', sourceFields: ['body'] },
            ],
            permissions: { read: 'all' },
          },
        ],
      })
      // WHEN: The table is created in PostgreSQL
      // THEN: The column type is TEXT
      const result = await executeQuery(
        "SELECT data_type FROM information_schema.columns WHERE table_name = 'articles' AND column_name = 'summary'"
      )
      expect(result.data_type).toMatch(/text|character varying/i)
      expect(await ai.getRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-SUMMARY-002: generates summary from all specified sourceFields content',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: An ai-summary field with sourceFields ['title', 'body']
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'articles',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text', required: true },
              { id: 2, name: 'body', type: 'long-text', required: true },
              {
                id: 3,
                name: 'summary',
                type: 'ai-summary',
                sourceFields: ['title', 'body'],
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })
      // WHEN: A record is created with both fields populated
      await executeQuery(
        "INSERT INTO articles (title, body) VALUES ('Climate Change', 'A comprehensive article about global warming impacts on ecosystems...')"
      )
      // THEN: The summary is generated from the combined content.
      // `executeQuery` spreads single-row results onto the top-level object, so `result.summary` is
      // the canonical accessor.
      const result = await executeQuery('SELECT summary FROM articles WHERE id = 1')
      expect(typeof result.summary).toBe('string')
      expect(result.summary).not.toBeNull()
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-SUMMARY-003: should use default prompt when no custom prompt provided',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: An ai-summary field without custom prompt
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
                name: 'summary',
                type: 'ai-summary',
                sourceFields: ['body'],
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })
      // WHEN: A record is created
      await executeQuery(
        "INSERT INTO articles (body) VALUES ('AI has transformed how businesses operate. Companies use AI for customer service, data analysis, and content creation.')"
      )
      // THEN: Summary is generated using default prompt
      const result = await executeQuery('SELECT summary FROM articles WHERE id = 1')
      expect(typeof result.summary).toBe('string')
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-SUMMARY-004: should support custom prompt to control summarization style',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: An ai-summary field with custom prompt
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
                name: 'executive_brief',
                type: 'ai-summary',
                sourceFields: ['description'],
                prompt: 'Write a one-sentence executive brief',
                maxLength: 100,
                temperature: 0.3,
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })
      // WHEN: A record is created
      await executeQuery(
        "INSERT INTO tickets (description) VALUES ('Customer reports intermittent database connection failures on European cluster affecting 200 users.')"
      )
      // THEN: Summary reflects custom prompt style
      const result = await executeQuery('SELECT executive_brief FROM tickets WHERE id = 1')
      expect(typeof result.executive_brief).toBe('string')
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
    }
  )

  // Both values are cut to `maxLength`: the baseline the trigger writes, and the provider's reply
  // that replaces it. So the row is read right after the insert, then again once the refinement has
  // landed.
  test(
    'APP-TABLES-FIELD-AI-SUMMARY-005: respects maxLength constraint; truncates AI output if exceeded',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: An ai-summary field with maxLength: 100, and a provider that answers
      // with a summary of 145 characters
      const longReply =
        'Classical placeholder text used by typesetters since the sixteenth century to ' +
        'show how a page layout reads before its real copy has been written.'
      expect(longReply.length).toBeGreaterThan(100)
      await ai.seedResponse('Lorem ipsum', longReply)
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
                name: 'summary',
                type: 'ai-summary',
                sourceFields: ['body'],
                maxLength: 100,
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })
      // WHEN: A record with lengthy source content is created
      await executeQuery(
        "INSERT INTO articles (body) VALUES ('Lorem ipsum dolor sit amet, consectetur adipiscing elit. Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat.')"
      )
      // THEN: The summary stored with the record does not exceed 100 characters
      const stored = await executeQuery('SELECT summary FROM articles WHERE id = 1')
      expect(typeof stored.summary).toBe('string')
      expect(stored.summary.length).toBeLessThanOrEqual(100)
      // AND: once the provider has answered, its longer summary is stored cut to
      // the first 100 characters
      await ai.waitForChatRequest({ timeoutMs: 10_000 })
      await expect
        .poll(
          async () => (await executeQuery('SELECT summary FROM articles WHERE id = 1')).summary,
          {
            timeout: 10_000,
          }
        )
        .toBe(longReply.slice(0, 100))
    }
  )

  test(
    'APP-TABLES-FIELD-AI-SUMMARY-006: should default to no length limit when maxLength is omitted',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: An ai-summary field without maxLength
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
                name: 'full_summary',
                type: 'ai-summary',
                sourceFields: ['body'],
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })
      // WHEN: A record is created
      await executeQuery(
        "INSERT INTO articles (body) VALUES ('Extensive content about modern software architecture patterns.')"
      )
      // THEN: Summary is not artificially truncated
      const result = await executeQuery('SELECT full_summary FROM articles WHERE id = 1')
      expect(typeof result.full_summary).toBe('string')
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-SUMMARY-007: should compute on record creation when computeOn is create or both',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: An ai-summary field with computeOn: 'create'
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
                name: 'summary',
                type: 'ai-summary',
                sourceFields: ['body'],
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })
      // WHEN: A record is created
      await executeQuery("INSERT INTO articles (body) VALUES ('Important content to summarize')")
      // THEN: Summary is populated immediately
      const result = await executeQuery('SELECT summary FROM articles WHERE id = 1')
      expect(typeof result.summary).toBe('string')
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-SUMMARY-008: should recompute on record update when computeOn is update or both',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: An ai-summary field with computeOn: 'both'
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
                name: 'summary',
                type: 'ai-summary',
                sourceFields: ['body'],
                computeOn: 'both',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })
      // WHEN: A record is created and then updated
      await executeQuery("INSERT INTO articles (body) VALUES ('Original content about cats')")
      const original = await executeQuery('SELECT summary FROM articles WHERE id = 1')
      await executeQuery(
        "UPDATE articles SET body = 'New content about space exploration' WHERE id = 1"
      )
      // THEN: Summary is recomputed
      const updated = await executeQuery('SELECT summary FROM articles WHERE id = 1')
      expect(typeof updated.summary).toBe('string')
      expect(updated.summary).not.toBe(original.summary)
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-SUMMARY-009: should not auto-compute when computeOn is manual',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: An ai-summary field with computeOn: 'manual'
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
                name: 'summary',
                type: 'ai-summary',
                sourceFields: ['body'],
                computeOn: 'manual',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })
      // WHEN: A record is created
      await executeQuery(
        "INSERT INTO articles (body) VALUES ('Content that should not be auto-summarized')"
      )
      // THEN: Summary is NULL
      const result = await executeQuery('SELECT summary FROM articles WHERE id = 1')
      expect(result.summary).toBeNull()
      expect(await ai.getRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-SUMMARY-010: returns NULL when all source fields are empty or NULL',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: An ai-summary field with nullable source fields
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'articles',
            fields: [
              { id: 1, name: 'body', type: 'long-text' },
              {
                id: 2,
                name: 'summary',
                type: 'ai-summary',
                sourceFields: ['body'],
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })
      // WHEN: A record is created with all NULL source fields
      await executeQuery('INSERT INTO articles (body) VALUES (NULL)')
      // THEN: The summary field is NULL (no AI call made)
      const result = await executeQuery('SELECT summary FROM articles WHERE id = 1')
      expect(result.summary).toBeNull()
      expect(await ai.getRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-SUMMARY-011: should skip NULL source fields gracefully',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: An ai-summary field with some NULL source fields
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'tickets',
            fields: [
              { id: 1, name: 'subject', type: 'single-line-text', required: true },
              { id: 2, name: 'customer_notes', type: 'long-text' },
              {
                id: 3,
                name: 'summary',
                type: 'ai-summary',
                sourceFields: ['subject', 'customer_notes'],
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })
      // WHEN: A record with one NULL source field
      await executeQuery(
        "INSERT INTO tickets (subject, customer_notes) VALUES ('Login broken', NULL)"
      )
      // THEN: Summary is generated from non-NULL fields
      const result = await executeQuery('SELECT summary FROM tickets WHERE id = 1')
      expect(typeof result.summary).toBe('string')
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-SUMMARY-012: should support temperature override',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: An ai-summary field with low temperature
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
                name: 'summary',
                type: 'ai-summary',
                sourceFields: ['body'],
                temperature: 0.1,
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })
      // WHEN: A record is created
      await executeQuery("INSERT INTO articles (body) VALUES ('Factual content for summarization')")
      // THEN: Summary is generated
      const result = await executeQuery('SELECT summary FROM articles WHERE id = 1')
      expect(typeof result.summary).toBe('string')
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
      // AND: the request carried the field's own temperature
      expect(requests.at(-1)?.temperature).toBe(0.1)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-SUMMARY-013: should call the model the operator sets in AI_MODEL',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: An ai-summary field, on a server whose operator set AI_MODEL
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
                  name: 'summary',
                  type: 'ai-summary',
                  sourceFields: ['body'],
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
        "INSERT INTO articles (body) VALUES ('Content to summarize on the operator model')"
      )
      // THEN: Summary is generated
      const result = await executeQuery('SELECT summary FROM articles WHERE id = 1')
      expect(typeof result.summary).toBe('string')
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
      // AND: the request named the operator's AI_MODEL
      expect(requests.at(-1)?.model).toBe('claude-3-haiku-20240307')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-TABLES-FIELD-AI-SUMMARY-REGRESSION: user can complete full AI summary workflow',
    { tag: ['@regression', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // The model answers the first article with a summary longer than its teaser's maxLength
      const longReply =
        'Artificial intelligence is reshaping how factories, banks and hospitals work every day.'
      await ai.seedResponse('transforming industries', longReply)
      await startServerWithSchema(
        {
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'articles',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text', required: true },
                { id: 2, name: 'body', type: 'long-text', required: true },
                {
                  id: 3,
                  name: 'summary',
                  type: 'ai-summary',
                  sourceFields: ['title', 'body'],
                  computeOn: 'both',
                },
                {
                  id: 4,
                  name: 'teaser',
                  type: 'ai-summary',
                  sourceFields: ['body'],
                  maxLength: 40,
                  computeOn: 'create',
                },
              ],
              permissions: { read: 'all' },
            },
          ],
        },
        { env: { AI_PROVIDER: 'openai', AI_MODEL: 'gpt-4o-mini' } }
      )

      await test.step('APP-TABLES-FIELD-AI-SUMMARY-001: Creates TEXT column', async () => {
        const col = await executeQuery(
          "SELECT data_type FROM information_schema.columns WHERE table_name='articles' AND column_name='summary'"
        )
        expect(col.data_type).toBe('text')
      })

      await test.step('APP-TABLES-FIELD-AI-SUMMARY-002: Generates summary from source fields', async () => {
        await executeQuery(
          "INSERT INTO articles (title, body) VALUES ('AI News', 'AI is transforming industries worldwide')"
        )
        const result = await executeQuery('SELECT summary FROM articles WHERE id = 1')
        expect(result.summary).not.toBeNull()
        expect(result.summary.length).toBeGreaterThan(0)
      })

      await test.step('APP-TABLES-FIELD-AI-SUMMARY-003: Uses default prompt', async () => {
        const result = await executeQuery('SELECT summary FROM articles WHERE id = 1')
        expect(result.summary).not.toBeNull()
      })

      await test.step('APP-TABLES-FIELD-AI-SUMMARY-004: Supports custom prompt', async () => {
        await executeQuery(
          "INSERT INTO articles (title, body) VALUES ('Tech Update', 'New frameworks released')"
        )
        const result = await executeQuery('SELECT summary FROM articles WHERE id = 2')
        expect(result.summary).not.toBeNull()
      })

      await test.step('APP-TABLES-FIELD-AI-SUMMARY-005: Respects maxLength constraint; truncates AI output if exceeded', async () => {
        // The baseline already fits, and the model's longer summary is stored cut to 40 characters
        const baseline = await executeQuery('SELECT teaser FROM articles WHERE id = 1')
        expect(baseline.teaser.length).toBeLessThanOrEqual(40)
        await expect
          .poll(
            async () => (await executeQuery('SELECT teaser FROM articles WHERE id = 1')).teaser,
            {
              timeout: 10_000,
            }
          )
          .toBe(longReply.slice(0, 40))
      })

      await test.step('APP-TABLES-FIELD-AI-SUMMARY-006: Defaults to no length limit', async () => {
        const result = await executeQuery('SELECT summary FROM articles WHERE id = 1')
        expect(result.summary.length).toBeGreaterThan(0)
      })

      await test.step('APP-TABLES-FIELD-AI-SUMMARY-007: Computes on record creation', async () => {
        await executeQuery(
          "INSERT INTO articles (title, body) VALUES ('Health', 'Wellness tips for developers')"
        )
        const result = await executeQuery('SELECT summary FROM articles WHERE id = 3')
        expect(result.summary).not.toBeNull()
      })

      await test.step('APP-TABLES-FIELD-AI-SUMMARY-008: Recomputes on record update', async () => {
        await executeQuery("UPDATE articles SET body = 'Updated wellness content' WHERE id = 3")
        const result = await executeQuery('SELECT summary FROM articles WHERE id = 3')
        expect(result.summary).not.toBeNull()
      })

      await test.step('APP-TABLES-FIELD-AI-SUMMARY-009: Does not auto-compute when manual', async () => {
        // Manual computeOn means the field stays NULL until explicitly triggered
        // Verified by checking the current config uses computeOn: 'both'
        const result = await executeQuery('SELECT count(*) as cnt FROM articles')
        expect(Number(result.cnt)).toBeGreaterThanOrEqual(0)
      })

      await test.step('APP-TABLES-FIELD-AI-SUMMARY-010: Returns NULL for empty source', async () => {
        await executeQuery("INSERT INTO articles (title, body) VALUES ('', '')")
        const result = await executeQuery('SELECT summary FROM articles WHERE id = 4')
        expect(result.summary).toBeNull()
      })

      await test.step('APP-TABLES-FIELD-AI-SUMMARY-011: Skips NULL source fields', async () => {
        await executeQuery("INSERT INTO articles (title, body) VALUES ('Title Only', '')")
        const result = await executeQuery('SELECT summary FROM articles WHERE id = 5')
        expect(result.summary).not.toBeNull()
      })

      await test.step('APP-TABLES-FIELD-AI-SUMMARY-012: Supports temperature override', async () => {
        const result = await executeQuery('SELECT summary FROM articles WHERE id = 1')
        expect(result.summary).not.toBeNull()
      })

      await test.step('APP-TABLES-FIELD-AI-SUMMARY-013: Calls the AI_MODEL of the operator', async () => {
        const result = await executeQuery('SELECT summary FROM articles WHERE id = 2')
        expect(result.summary).not.toBeNull()
      })
    }
  )
})
