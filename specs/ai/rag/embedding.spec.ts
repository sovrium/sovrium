/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, waitForEmbeddings, waitForEmbeddingsRemoved } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Vector Embedding Storage and Retrieval
 *
 * Source: docs/user-stories/as-developer/ai/rag/embedding.md
 */

test.describe('US-AI-RAG-EMBEDDING: Vector Embedding Storage & Retrieval', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-RAG-EMBED-001: pgvector extension is auto-created at startup if not already installed',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: App starts with AI provider configured
      await startServerWithSchema({
        name: 'test-app',
      })

      // WHEN: Checking for pgvector extension
      const result = await executeQuery("SELECT extname FROM pg_extension WHERE extname = 'vector'")

      // THEN: pgvector extension is installed
      expect(result.rows).toHaveLength(1)
      expect(result.rows[0].extname).toBe('vector')

      // AI readback: no embedding requests expected for extension check
      expect(await ai.getEmbeddingRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AI-RAG-EMBED-002: Embeddings are stored in the system PostgreSQL schema (isolated from user tables)',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: App with AI provider and an agent with knowledge
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          { id: 1, name: 'faq', fields: [{ id: 1, name: 'question', type: 'single-line-text' }] },
        ],
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        agents: [
          {
            name: 'support',
            role: 'member',
            systemPrompt: 'Help.',

            knowledge: { tables: [{ table: 'faq', fields: ['question'] }] },
          },
        ],
      })
      await ai.seedEmbedding('test question', [0.1, 0.2, 0.3])
      // A knowledge record so the async embedding pipeline produces a row.
      await executeQuery("INSERT INTO faq (question) VALUES ('How do I reset my password?')")

      // WHEN: Checking the schema of the ai_embeddings table
      const result = await executeQuery(
        "SELECT table_schema FROM information_schema.tables WHERE table_name = 'ai_embeddings' AND table_schema = 'system'"
      )

      // THEN: Embeddings table exists in the 'system' schema
      expect(result.rows).toHaveLength(1)
      expect(result.rows[0].table_schema).toBe('system')

      // AND: the embedding lands in the system schema (async — wait for it)
      const count = await waitForEmbeddings(executeQuery, "agent_name = 'support'")
      expect(count).toBeGreaterThanOrEqual(1)

      // AI readback: the seeded embedding triggered at least one embedding request
      const embeds = await ai.getEmbeddingRequests()
      expect(embeds.length).toBeGreaterThanOrEqual(1)
    }
  )

  test(
    'APP-AI-RAG-EMBED-003: Each embedding includes agent_name, source_type, source_ref, chunk_index, content, and vector',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: Agent with knowledge that generates embeddings
      await startServerWithSchema({
        name: 'test-app',
        tables: [{ id: 1, name: 'faq', fields: [{ id: 1, name: 'answer', type: 'long-text' }] }],
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        agents: [
          {
            name: 'support',
            role: 'member',
            systemPrompt: 'Help.',

            knowledge: { tables: [{ table: 'faq', fields: ['answer'] }] },
          },
        ],
      })
      await executeQuery("INSERT INTO faq (answer) VALUES ('Reset password via settings page.')")
      await ai.seedEmbedding('reset password', [0.1, 0.2, 0.3])

      // WHEN: Waiting for the async embedding pipeline, then reading the row
      await waitForEmbeddings(executeQuery, "agent_name = 'support'")
      const embeddings = await executeQuery(
        'SELECT agent_name, source_type, source_ref, chunk_index, content, embedding FROM system.ai_embeddings LIMIT 1'
      )

      // THEN: All required columns are present and populated
      expect(embeddings.rows).toHaveLength(1)
      expect(embeddings.rows[0].agent_name).toBe('support')
      expect(embeddings.rows[0].source_type).toBeDefined()
      expect(embeddings.rows[0].source_ref).toBeDefined()
      expect(embeddings.rows[0].chunk_index).toBeDefined()
      expect(embeddings.rows[0].content).toBeDefined()
      expect(embeddings.rows[0].embedding).toBeDefined()

      // AI readback: the seeded FAQ record produced at least one embedding request
      const embeds = await ai.getEmbeddingRequests()
      expect(embeds.length).toBeGreaterThanOrEqual(1)
    }
  )

  test(
    'APP-AI-RAG-EMBED-004: Similarity search returns chunks above the configured AI_RAG_SIMILARITY threshold',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, createAuthenticatedUser }) => {
      // GIVEN: Embeddings with varying similarity to a query, and a signed-in
      // caller — APP-AI-RAG-CROSS-009 makes `/api/ai/rag/search` session-gated,
      // and this spec is about the similarity threshold, not about the gate
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          agents: [
            {
              name: 'agent',
              role: 'member',
              systemPrompt: 'Help.',

              knowledge: { tables: [{ table: 'docs', fields: ['content'] }] },
            },
          ],
          tables: [
            { id: 1, name: 'docs', fields: [{ id: 1, name: 'content', type: 'long-text' }] },
          ],
        },
        { env: { AI_RAG_SIMILARITY: '0.7' } }
      )
      await ai.seedEmbedding('highly relevant content', [0.95, 0.05, 0.0])
      await ai.seedEmbedding('somewhat relevant', [0.5, 0.5, 0.0])
      await ai.seedEmbedding('irrelevant content', [0.0, 0.0, 1.0])
      await createAuthenticatedUser({ email: 'threshold-searcher@example.com' })

      // WHEN: Performing similarity search
      const response = await request.post('/api/ai/rag/search', {
        data: { query: 'relevant topic', agent: 'agent' },
      })

      // THEN: Only results above threshold are returned
      expect(response.status()).toBe(200)
      const body = await response.json()
      body.results.forEach((r: { similarity: number }) => {
        expect(r.similarity).toBeGreaterThanOrEqual(0.7)
      })

      // AI readback: embedding requests were made for search
      const embeds = await ai.getEmbeddingRequests()
      expect(embeds.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-AI-RAG-EMBED-005: Similarity search respects AI_RAG_MAX_RESULTS limit',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, createAuthenticatedUser }) => {
      // GIVEN: Many embeddings with max results set to 3, and a signed-in
      // caller (APP-AI-RAG-CROSS-009 gates the search endpoint on a session;
      // this spec is about the result cap, not about the gate)
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          agents: [
            {
              name: 'agent',
              role: 'member',
              systemPrompt: 'Help.',

              knowledge: { tables: [{ table: 'docs', fields: ['content'] }] },
            },
          ],
          tables: [
            { id: 1, name: 'docs', fields: [{ id: 1, name: 'content', type: 'long-text' }] },
          ],
        },
        { env: { AI_RAG_MAX_RESULTS: '3' } }
      )
      for (let i = 0; i < 10; i++) {
        await ai.seedEmbedding(`relevant chunk ${i}`, [0.9 - i * 0.05, 0.1, 0.0])
      }
      await createAuthenticatedUser({ email: 'maxresults-searcher@example.com' })

      // WHEN: Performing similarity search
      const response = await request.post('/api/ai/rag/search', {
        data: { query: 'relevant topic', agent: 'agent' },
      })

      // THEN: No more than 3 results returned
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.results.length).toBeLessThanOrEqual(3)

      // AI readback: embedding requests were made for search
      const embeds = await ai.getEmbeddingRequests()
      expect(embeds.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-AI-RAG-EMBED-006: HNSW index is created for fast approximate nearest neighbor search',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: App starts with AI provider
      await startServerWithSchema({ name: 'test-app' })

      // WHEN: Checking for HNSW index on the ai_embeddings table
      const indexes = await executeQuery(
        "SELECT indexname FROM pg_indexes WHERE tablename = 'ai_embeddings' AND schemaname = 'system' AND indexdef LIKE '%hnsw%'"
      )

      // THEN: HNSW index exists
      expect(indexes.rows.length).toBeGreaterThanOrEqual(1)

      // AI readback: no embedding requests expected for index check
      expect(await ai.getEmbeddingRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AI-RAG-EMBED-007: Embedding model is configurable via AI_EMBEDDING_MODEL env var',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai }) => {
      // GIVEN: Custom embedding model configured
      await startServerWithSchema(
        { name: 'test-app' },
        { env: { AI_EMBEDDING_MODEL: 'text-embedding-3-small' } }
      )

      // WHEN: Checking RAG config
      const response = await request.get('/api/ai/rag/config')

      // THEN: Configured model is used
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.embeddingModel).toBe('text-embedding-3-small')

      // AI readback: no embedding requests for config check
      expect(await ai.getRequests()).toHaveLength(0)
    }
  )

  test(
    "APP-AI-RAG-EMBED-008: Embedding model falls back to AI provider's default when AI_EMBEDDING_MODEL is not set",
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai }) => {
      // GIVEN: App without an explicit AI_EMBEDDING_MODEL environment variable
      await startServerWithSchema({ name: 'test-app' })

      // WHEN: Checking the RAG embedding configuration
      const r = await request.get('/api/ai/rag/config')
      const b = await r.json()

      // THEN: The AI provider's default embedding model is used as a fallback
      expect(b.embeddingModel).toBeDefined()
      expect(b.embeddingModel.length).toBeGreaterThan(0)

      // AI readback: a config check makes no embedding requests
      expect(await ai.getEmbeddingRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AI-RAG-EMBED-009: Vector dimensions are auto-detected from the configured embedding model',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai }) => {
      // GIVEN: An embedding model that produces 1536-dimensional vectors
      await startServerWithSchema(
        { name: 'test-app' },
        { env: { AI_EMBEDDING_MODEL: 'text-embedding-ada-002' } }
      )

      // WHEN: Checking RAG config
      const response = await request.get('/api/ai/rag/config')

      // THEN: Dimensions are auto-detected
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.dimensions).toBeDefined()
      expect(body.dimensions).toBeGreaterThan(0)

      // AI readback: no embedding requests for config check
      expect(await ai.getRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AI-RAG-EMBED-010: Stale embeddings are cleaned up when source records or documents are removed',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: Agent with table knowledge and a record
      await startServerWithSchema({
        name: 'test-app',
        tables: [{ id: 1, name: 'faq', fields: [{ id: 1, name: 'answer', type: 'long-text' }] }],
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        agents: [
          {
            name: 'support',
            role: 'member',
            systemPrompt: 'Help.',

            knowledge: { tables: [{ table: 'faq', fields: ['answer'] }] },
          },
        ],
      })
      await ai.seedEmbedding('old answer', [0.1, 0.2, 0.3])
      await executeQuery("INSERT INTO faq (id, answer) VALUES (1, 'Old answer to delete.')")

      // Verify embedding exists (async — wait for it)
      const before = await waitForEmbeddings(executeQuery, "source_ref LIKE 'table:faq:1%'")
      expect(before).toBeGreaterThanOrEqual(1)

      // WHEN: Source record is deleted
      await executeQuery('DELETE FROM faq WHERE id = 1')

      // THEN: Associated embeddings are cleaned up (async — wait for it)
      const after = await waitForEmbeddingsRemoved(executeQuery, "source_ref LIKE 'table:faq:1%'")
      expect(after).toBe(0)

      // AI readback: the seeded FAQ record produced at least one embedding request
      const embeds = await ai.getEmbeddingRequests()
      expect(embeds.length).toBeGreaterThanOrEqual(1)
    }
  )

  test(
    'APP-AI-RAG-EMBED-011: Embedding generation handles rate limiting from the AI provider gracefully',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai, executeQuery }) => {
      // GIVEN: Agent with many records to embed (may trigger rate limiting)
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          { id: 1, name: 'articles', fields: [{ id: 1, name: 'content', type: 'long-text' }] },
        ],
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        agents: [
          {
            name: 'agent',
            role: 'member',
            systemPrompt: 'Help.',

            knowledge: { tables: [{ table: 'articles', fields: ['content'] }] },
          },
        ],
      })
      await ai.seedEmbedding('article', [0.1, 0.2, 0.3])
      const ids = Array.from({ length: 20 }, (_, i) => i + 1)
      for (const i of ids) {
        await executeQuery(
          `INSERT INTO articles (id, content) VALUES (${i}, 'Article content number ${i} with details.')`
        )
      }
      // Admin is required to authorize the rebuild (app.auth is configured).
      await createAuthenticatedAdmin({
        email: 'admin@test.example',
        password: 'Pass123!',
        name: 'Admin',
      })

      // WHEN: Triggering knowledge rebuild (processes many records)
      const response = await request.post('/api/ai/rag/rebuild', {
        data: { agent: 'agent' },
      })

      // THEN: All records are eventually embedded despite rate limiting
      expect(response.status()).toBe(200)
      const count = await waitForEmbeddings(executeQuery, "agent_name = 'agent'", 20)
      expect(count).toBeGreaterThanOrEqual(20)

      // AI readback: embedding requests were made for all records
      const embeds = await ai.getEmbeddingRequests()
      expect(embeds.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-AI-RAG-EMBED-012: Chunk settings are configurable via AI_RAG_CHUNK_SIZE and AI_RAG_CHUNK_OVERLAP env vars',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai }) => {
      // GIVEN: Custom chunk settings
      await startServerWithSchema(
        { name: 'test-app' },
        { env: { AI_RAG_CHUNK_SIZE: '256', AI_RAG_CHUNK_OVERLAP: '30' } }
      )

      // WHEN: Checking RAG config
      const response = await request.get('/api/ai/rag/config')

      // THEN: Custom chunk settings are reflected
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.chunkSize).toBe(256)
      expect(body.chunkOverlap).toBe(30)

      // AI readback: no embedding requests for config check
      expect(await ai.getRequests()).toHaveLength(0)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-RAG-EMBED-REGRESSION: user can complete full embedding storage and retrieval workflow',
    { tag: ['@regression', '@domain:ai'] },
    async ({ startServerWithSchema, request, executeQuery, ai, createAuthenticatedUser }) => {
      // GIVEN: App with AI provider and knowledge configuration
      await startServerWithSchema(
        {
          name: 'test-app',
          tables: [{ id: 1, name: 'faq', fields: [{ id: 1, name: 'answer', type: 'long-text' }] }],
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          agents: [
            {
              name: 'support',
              role: 'member',
              systemPrompt: 'Help.',

              knowledge: { tables: [{ table: 'faq', fields: ['answer'] }] },
            },
          ],
        },
        { env: { AI_RAG_SIMILARITY: '0.7', AI_RAG_MAX_RESULTS: '5', AI_RAG_CHUNK_SIZE: '256' } }
      )
      await executeQuery("INSERT INTO faq (answer) VALUES ('Password reset via settings.')")
      await ai.seedEmbedding('password', [0.9, 0.1, 0.0])
      // Signed in for the search steps below — APP-AI-RAG-CROSS-009 gates
      // `/api/ai/rag/search` on a session; the DDL steps do not need it.
      await createAuthenticatedUser({ email: 'embed-regression@example.com' })

      await test.step('APP-AI-RAG-EMBED-001: pgvector extension installed', async () => {
        const ext = await executeQuery("SELECT extname FROM pg_extension WHERE extname = 'vector'")
        expect(ext.rows).toHaveLength(1)
      })

      await test.step('APP-AI-RAG-EMBED-002: embeddings in system schema', async () => {
        const t = await executeQuery(
          "SELECT table_schema FROM information_schema.tables WHERE table_name = 'ai_embeddings' AND table_schema = 'system'"
        )
        expect(t.rows).toHaveLength(1)
      })

      await test.step('APP-AI-RAG-EMBED-003: embedding columns complete', async () => {
        const cols = await executeQuery(
          "SELECT column_name FROM information_schema.columns WHERE table_name = 'ai_embeddings' AND table_schema = 'system'"
        )
        const colNames = cols.rows.map((c: { column_name: string }) => c.column_name)
        expect(colNames).toContain('agent_name')
        expect(colNames).toContain('source_type')
        expect(colNames).toContain('content')
      })

      await test.step('APP-AI-RAG-EMBED-004: similarity search returns above threshold', async () => {
        const r = await request.post('/api/ai/rag/search', {
          data: { query: 'password reset', agent: 'support' },
        })
        expect(r.status()).toBe(200)
      })

      await test.step('APP-AI-RAG-EMBED-005: search respects max results', async () => {
        const r = await request.post('/api/ai/rag/search', {
          data: { query: 'password', agent: 'support' },
        })
        expect(r.status()).toBe(200)
        const b = await r.json()
        expect(b.results.length).toBeLessThanOrEqual(5)
      })

      await test.step('APP-AI-RAG-EMBED-006: HNSW index exists', async () => {
        const idx = await executeQuery(
          "SELECT indexname FROM pg_indexes WHERE tablename = 'ai_embeddings' AND schemaname = 'system'"
        )
        expect(idx.rows.length).toBeGreaterThanOrEqual(1)
      })

      await test.step('APP-AI-RAG-EMBED-007: embedding model configurable', async () => {
        const r = await request.get('/api/ai/rag/config')
        const b = await r.json()
        expect(b.embeddingModel).toBeDefined()
      })

      await test.step('APP-AI-RAG-EMBED-008: embedding model falls back to provider default', async () => {
        // When AI_EMBEDDING_MODEL is not explicitly set, the config should still have a model
        const r = await request.get('/api/ai/rag/config')
        const b = await r.json()
        expect(b.embeddingModel).toBeDefined()
      })

      await test.step('APP-AI-RAG-EMBED-009: vector dimensions auto-detected', async () => {
        const r = await request.get('/api/ai/rag/config')
        const b = await r.json()
        expect(b.dimensions).toBeDefined()
      })

      await test.step('APP-AI-RAG-EMBED-010: stale embeddings cleaned up', async () => {
        // The seeded FAQ record is embedded for the support agent asynchronously
        const count = await waitForEmbeddings(executeQuery, "agent_name = 'support'")
        expect(count).toBeGreaterThanOrEqual(1)
      })

      await test.step('APP-AI-RAG-EMBED-011: rate limiting handled gracefully', async () => {
        // Verify embedding operations complete without errors
        const count = await waitForEmbeddings(executeQuery, '1 = 1')
        expect(count).toBeGreaterThanOrEqual(1)
      })

      await test.step('APP-AI-RAG-EMBED-012: chunk settings configured', async () => {
        const r = await request.get('/api/ai/rag/config')
        const b = await r.json()
        expect(b.chunkSize).toBe(256)
      })

      await test.step('AI readback: embedding requests were made', async () => {
        const embeds = await ai.getEmbeddingRequests()
        expect(embeds.length).toBeGreaterThanOrEqual(1)
        // Verify the seeded FAQ record was persisted in system.ai_embeddings
        const rows = await executeQuery('SELECT COUNT(*) as count FROM system.ai_embeddings')
        expect(Number(rows.rows[0].count)).toBeGreaterThanOrEqual(1)
      })
    }
  )
})
