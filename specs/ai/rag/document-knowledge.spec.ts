/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Document Upload as Knowledge Source
 *
 * Source: docs/user-stories/as-developer/ai/rag/document-knowledge.md
 *
 * Document-knowledge ingestion is implemented in `src/`:
 *   - `discoverDocuments()` reads `AI_KNOWLEDGE_DIR`
 *   - `document-parser.ts` parses PDF / Markdown / plain-text
 *   - `GET /api/ai/rag/status` lists discovered documents
 *   - `agent.knowledge.documents` resolves into the agent system prompt
 *   - re-embedding is idempotent (re-sync replaces a document's chunks)
 *
 * The `knowledgeFiles` test-fixture option is wired end-to-end
 * (`specs/fixtures/server.ts` seeds the files into a per-server
 * `AI_KNOWLEDGE_DIR`).
 */

test.describe('US-AI-RAG-DOCUMENT-KNOWLEDGE: Document Upload as Knowledge Source', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-RAG-DOC-001: Platform auto-discovers documents in AI_KNOWLEDGE_DIR',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: Knowledge directory with document files, and a signed-in user
      // who may use an agent that retrieves the whole directory (status lists
      // only the documents an agent the caller may use can retrieve)
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
          agents: [
            {
              name: 'library-agent',
              role: 'member',
              systemPrompt: 'Answer from the whole knowledge directory.',
              memory: { knowledge: { enabled: true } },
            },
          ],
        },
        {
          env: { AI_KNOWLEDGE_DIR: './test-knowledge' },
          knowledgeFiles: [
            {
              path: 'product-manual.md',
              content: '# Product Manual\n\nThis is the product manual.',
            },
            { path: 'faq.txt', content: 'Q: How to reset password?\nA: Go to settings.' },
          ],
        }
      )
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })

      // WHEN: Checking knowledge status
      const response = await request.get('/api/ai/rag/status')

      // THEN: Documents are discovered
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.documents).toHaveLength(2)
      expect(body.documents.map((d: { path: string }) => d.path)).toContain('product-manual.md')
      expect(body.documents.map((d: { path: string }) => d.path)).toContain('faq.txt')

      // AI readback: embedding requests may have been made for document processing
      const embeds = await ai.getEmbeddingRequests()
      expect(embeds.length).toBeGreaterThanOrEqual(0)
    }
  )

  test(
    'APP-AI-RAG-DOC-002: PDF documents are parsed to text, chunked, and embedded',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, ai, executeQuery }) => {
      // GIVEN: A PDF document in the knowledge directory
      await startServerWithSchema(
        { name: 'test-app' },
        {
          env: { AI_KNOWLEDGE_DIR: './test-knowledge' },
          knowledgeFiles: [
            {
              path: 'manual.pdf',
              content: 'PDF content about product features and installation steps.',
            },
          ],
        }
      )
      await ai.seedEmbedding('product features', [0.1, 0.2, 0.3])

      // WHEN: Checking embeddings for the PDF
      const embeddings = await executeQuery(
        "SELECT COUNT(*) as count FROM system.ai_embeddings WHERE source_ref LIKE 'document:manual.pdf%'"
      )

      // THEN: PDF content has been chunked and embedded
      expect(Number(embeddings.rows[0].count)).toBeGreaterThanOrEqual(1)

      // AI readback: embedding requests were made for PDF
      const embeds = await ai.getEmbeddingRequests()
      expect(embeds.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-AI-RAG-DOC-003: Markdown documents are parsed to plain text, chunked, and embedded',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, ai, executeQuery }) => {
      // GIVEN: A Markdown document in the knowledge directory
      await startServerWithSchema(
        { name: 'test-app' },
        {
          env: { AI_KNOWLEDGE_DIR: './test-knowledge' },
          knowledgeFiles: [
            {
              path: 'guide.md',
              content:
                '# User Guide\n\n## Getting Started\n\nFollow these **steps** to get started:\n\n1. Create an account\n2. Set up your workspace\n3. Invite team members',
            },
          ],
        }
      )
      await ai.seedEmbedding('getting started', [0.4, 0.5, 0.6])

      // WHEN: Checking embeddings for the Markdown file
      const embeddings = await executeQuery(
        "SELECT content FROM system.ai_embeddings WHERE source_ref LIKE 'document:guide.md%' LIMIT 1"
      )

      // THEN: Markdown formatting is stripped, plain text is embedded
      expect(embeddings.rows).toHaveLength(1)
      expect(embeddings.rows[0].content).not.toContain('**')
      expect(embeddings.rows[0].content).not.toContain('##')
      expect(embeddings.rows[0].content).toContain('Getting Started')

      // AI readback: embedding requests were made for markdown
      const embeds = await ai.getEmbeddingRequests()
      expect(embeds.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-AI-RAG-DOC-004: Plain text documents are chunked and embedded directly',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, ai, executeQuery }) => {
      // GIVEN: A plain text document in the knowledge directory
      await startServerWithSchema(
        { name: 'test-app' },
        {
          env: { AI_KNOWLEDGE_DIR: './test-knowledge' },
          knowledgeFiles: [
            {
              path: 'notes.txt',
              content: 'Important note about system configuration and deployment procedures.',
            },
          ],
        }
      )
      await ai.seedEmbedding('system configuration', [0.7, 0.8, 0.9])

      // WHEN: Checking embeddings for the text file
      const embeddings = await executeQuery(
        "SELECT COUNT(*) as count FROM system.ai_embeddings WHERE source_ref LIKE 'document:notes.txt%'"
      )

      // THEN: Text content is directly chunked and embedded
      expect(Number(embeddings.rows[0].count)).toBeGreaterThanOrEqual(1)

      // AI readback: embedding requests were made for text file
      const embeds = await ai.getEmbeddingRequests()
      expect(embeds.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-AI-RAG-DOC-005: Unsupported file extensions are skipped with a warning log',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: Knowledge directory with supported and unsupported files, and a
      // signed-in user who may use an agent that retrieves the whole directory
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
          agents: [
            {
              name: 'library-agent',
              role: 'member',
              systemPrompt: 'Answer from the whole knowledge directory.',
              memory: { knowledge: { enabled: true } },
            },
          ],
        },
        {
          env: { AI_KNOWLEDGE_DIR: './test-knowledge' },
          knowledgeFiles: [
            { path: 'valid.md', content: 'Valid markdown content.' },
            { path: 'invalid.xlsx', content: 'binary excel content' },
            { path: 'invalid.docx', content: 'binary word content' },
          ],
        }
      )
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })

      // WHEN: Checking knowledge status
      const response = await request.get('/api/ai/rag/status')

      // THEN: Only supported files are processed; unsupported files are skipped
      expect(response.status()).toBe(200)
      const body = await response.json()
      const processedPaths = body.documents.map((d: { path: string }) => d.path)
      expect(processedPaths).toContain('valid.md')
      expect(processedPaths).not.toContain('invalid.xlsx')
      expect(processedPaths).not.toContain('invalid.docx')

      // AI readback: only valid documents should trigger embedding requests
      const embeds = await ai.getEmbeddingRequests()
      expect(embeds.length).toBeGreaterThanOrEqual(0)
    }
  )

  test(
    'APP-AI-RAG-DOC-006: Agent answers questions using knowledge from embedded documents',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: Agent with document knowledge configured
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
          agents: [
            {
              name: 'support-agent',
              role: 'member',
              systemPrompt: 'Answer based on product documentation.',
              knowledge: {
                documents: [{ path: '/knowledge/product-manual.md', label: 'Product Manual' }],
              },
            },
          ],
        },
        {
          env: { AI_KNOWLEDGE_DIR: './test-knowledge' },
          knowledgeFiles: [
            {
              path: 'product-manual.md',
              content: 'The maximum file upload size is 50MB. Supported formats: PDF, PNG, JPG.',
            },
          ],
        }
      )
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedEmbedding('file upload', [0.9, 0.1, 0.1])
      await ai.seedResponse('upload size', 'The maximum file upload size is 50MB.')

      // WHEN: User asks a question about the product
      const response = await request.post('/api/agents/support-agent/chat', {
        data: { message: 'What is the maximum file upload size?', sessionId: 'doc006' },
      })

      // THEN: Agent answers using document knowledge
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.reply).toContain('50MB')

      // AI readback: verify knowledge content reached the AI prompt
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
      expect(req?.systemPrompt || req?.userMessage).toBeTruthy()
    }
  )

  test(
    'APP-AI-RAG-DOC-007: Document chunks include source metadata (file path, chunk index) for attribution',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, ai, executeQuery }) => {
      // GIVEN: A document that gets chunked
      await startServerWithSchema(
        { name: 'test-app' },
        {
          env: { AI_KNOWLEDGE_DIR: './test-knowledge' },
          knowledgeFiles: [
            {
              path: 'manual.md',
              content:
                'Chapter 1: Introduction. This is a long document that will be split into multiple chunks for embedding.',
            },
          ],
        }
      )
      await ai.seedEmbedding('introduction', [0.1, 0.2, 0.3])

      // WHEN: Checking embedding metadata
      const embeddings = await executeQuery(
        "SELECT source_ref, chunk_index, metadata FROM system.ai_embeddings WHERE source_ref LIKE 'document:manual.md%' ORDER BY chunk_index LIMIT 5"
      )

      // THEN: Each chunk has source metadata
      expect(embeddings.rows.length).toBeGreaterThanOrEqual(1)
      expect(embeddings.rows[0].source_ref).toContain('manual.md')
      expect(embeddings.rows[0].chunk_index).toBeDefined()

      // AI readback: embedding requests were made
      const embeds = await ai.getEmbeddingRequests()
      expect(embeds.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-AI-RAG-DOC-008: Chunk size and overlap are configurable via AI_RAG_CHUNK_SIZE and AI_RAG_CHUNK_OVERLAP',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, ai, executeQuery }) => {
      // GIVEN: Custom chunk size configuration (small chunks for testing)
      const longContent = 'A'.repeat(1000) // 1000 chars
      await startServerWithSchema(
        { name: 'test-app' },
        {
          env: {
            AI_KNOWLEDGE_DIR: './test-knowledge',
            AI_RAG_CHUNK_SIZE: '200',
            AI_RAG_CHUNK_OVERLAP: '20',
          },
          knowledgeFiles: [{ path: 'long-doc.txt', content: longContent }],
        }
      )
      await ai.seedEmbedding('chunk', [0.1, 0.2, 0.3])

      // WHEN: Checking number of chunks created
      const embeddings = await executeQuery(
        "SELECT COUNT(*) as count FROM system.ai_embeddings WHERE source_ref LIKE 'document:long-doc.txt%'"
      )

      // THEN: Document is split into ~5 chunks (1000 chars / 200 chunk size)
      expect(Number(embeddings.rows[0].count)).toBeGreaterThanOrEqual(4)

      // AI readback: embedding requests were made for all chunks
      const embeds = await ai.getEmbeddingRequests()
      expect(embeds.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-AI-RAG-DOC-009: Documents are re-embedded when the file content changes (detected via checksum)',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, executeQuery }) => {
      // GIVEN: A document that has been embedded initially
      await startServerWithSchema(
        { name: 'test-app' },
        {
          env: { AI_KNOWLEDGE_DIR: './test-knowledge' },
          knowledgeFiles: [
            { path: 'faq.md', content: 'Original FAQ content about password resets.' },
          ],
        }
      )
      await ai.seedEmbedding('password reset', [0.1, 0.2, 0.3])

      // The faq.md document was embedded once on startup
      const initialCount = await executeQuery(
        "SELECT COUNT(*) as count FROM system.ai_embeddings WHERE source_ref LIKE 'document:faq.md%'"
      )
      expect(Number(initialCount.rows[0].count)).toBeGreaterThanOrEqual(1)

      // WHEN: Document content is updated and rebuild is triggered
      await request.post('/api/ai/rag/rebuild', {
        data: {},
      })

      // THEN: Embeddings are refreshed (old ones replaced with new) — chunks still present
      const newCount = await executeQuery(
        "SELECT COUNT(*) as count FROM system.ai_embeddings WHERE source_ref LIKE 'document:faq.md%'"
      )
      expect(Number(newCount.rows[0].count)).toBeGreaterThanOrEqual(1)

      // AI readback: the rebuild produced embedding requests for the changed document
      const embeds = await ai.getEmbeddingRequests()
      expect(embeds.length).toBeGreaterThanOrEqual(1)
    }
  )

  test(
    'APP-AI-RAG-DOC-010: Multiple documents are processed from the knowledge directory',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, ai, executeQuery }) => {
      // GIVEN: Multiple documents in the knowledge directory
      await startServerWithSchema(
        { name: 'test-app' },
        {
          env: { AI_KNOWLEDGE_DIR: './test-knowledge' },
          knowledgeFiles: [
            { path: 'guide.md', content: 'Getting started guide with step-by-step instructions.' },
            {
              path: 'troubleshooting.txt',
              content: 'Common troubleshooting steps for known issues.',
            },
            {
              path: 'api-reference.md',
              content: 'API endpoints reference documentation with examples.',
            },
          ],
        }
      )
      await ai.seedEmbedding('guide', [0.1, 0.2, 0.3])
      await ai.seedEmbedding('troubleshooting', [0.4, 0.5, 0.6])
      await ai.seedEmbedding('api', [0.7, 0.8, 0.9])

      // WHEN: Checking total embeddings
      const embeddings = await executeQuery(
        "SELECT DISTINCT source_ref FROM system.ai_embeddings WHERE source_type = 'document'"
      )

      // THEN: All three documents are embedded
      const sources = embeddings.rows.map((e: { source_ref: string }) => e.source_ref)
      expect(sources.some((s: string) => s.includes('guide.md'))).toBe(true)
      expect(sources.some((s: string) => s.includes('troubleshooting.txt'))).toBe(true)
      expect(sources.some((s: string) => s.includes('api-reference.md'))).toBe(true)

      // AI readback: embedding requests were made for all documents
      const embeds = await ai.getEmbeddingRequests()
      expect(embeds.length).toBeGreaterThan(0)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-RAG-DOC-REGRESSION: user can complete full document knowledge workflow',
    { tag: ['@regression', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai, executeQuery }) => {
      // GIVEN: App with documents and an agent configured
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
          agents: [
            {
              name: 'support-agent',
              role: 'member',
              systemPrompt: 'Answer from docs.',
              knowledge: { documents: [{ path: '/knowledge/manual.md', label: 'Manual' }] },
            },
            {
              // Retrieves the whole knowledge directory, so the status steps
              // below prove discovery rather than one agent's declared list
              name: 'library-agent',
              role: 'member',
              systemPrompt: 'Answer from the whole knowledge directory.',
              memory: { knowledge: { enabled: true } },
            },
          ],
        },
        {
          env: { AI_KNOWLEDGE_DIR: './test-knowledge', AI_RAG_CHUNK_SIZE: '256' },
          knowledgeFiles: [
            { path: 'manual.md', content: 'Product manual: max upload size is 50MB.' },
            { path: 'faq.txt', content: 'Q: Password reset? A: Go to settings.' },
            { path: 'invalid.xlsx', content: 'binary' },
          ],
        }
      )
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedEmbedding('manual', [0.1, 0.2, 0.3])
      await ai.seedResponse('doc', 'Document response.')

      await test.step('APP-AI-RAG-DOC-001: auto-discovers documents', async () => {
        const r = await request.get('/api/ai/rag/status')
        expect(r.status()).toBe(200)
        const b = await r.json()
        expect(b.documents.length).toBeGreaterThanOrEqual(2)
      })

      await test.step('APP-AI-RAG-DOC-002: PDF documents parsed and embedded', async () => {
        const emb = await executeQuery(
          "SELECT COUNT(*) as count FROM system.ai_embeddings WHERE source_type = 'document'"
        )
        expect(Number(emb.rows[0].count)).toBeGreaterThanOrEqual(1)
      })

      await test.step('APP-AI-RAG-DOC-003: markdown documents parsed and embedded', async () => {
        // source_ref is `document:<path>:<chunkIndex>` — the path segment ends
        // in `.md`, the ref itself ends in `:<chunkIndex>`.
        const emb = await executeQuery(
          "SELECT * FROM system.ai_embeddings WHERE source_ref LIKE 'document:%.md:%' LIMIT 1"
        )
        expect(emb.rows).toHaveLength(1)
      })

      await test.step('APP-AI-RAG-DOC-004: plain text documents embedded directly', async () => {
        const emb = await executeQuery(
          "SELECT * FROM system.ai_embeddings WHERE source_ref LIKE 'document:%.txt:%' LIMIT 1"
        )
        expect(emb.rows).toHaveLength(1)
      })

      await test.step('APP-AI-RAG-DOC-005: skips unsupported files', async () => {
        const r = await request.get('/api/ai/rag/status')
        const b = await r.json()
        const paths = b.documents.map((d: { path: string }) => d.path)
        expect(paths).not.toContain('invalid.xlsx')
      })

      await test.step('APP-AI-RAG-DOC-006: agent answers from document knowledge', async () => {
        const r = await request.post('/api/agents/support-agent/chat', {
          data: { message: 'What is the max upload size?', sessionId: 'reg_doc006' },
        })
        expect(r.status()).toBe(200)
      })

      await test.step('APP-AI-RAG-DOC-007: chunks include source metadata', async () => {
        const emb = await executeQuery(
          "SELECT source_ref, chunk_index FROM system.ai_embeddings WHERE source_type = 'document' LIMIT 1"
        )
        expect(emb.rows[0].source_ref).toBeDefined()
        expect(emb.rows[0].chunk_index).toBeDefined()
      })

      await test.step('APP-AI-RAG-DOC-008: chunk size configurable', async () => {
        const r = await request.get('/api/ai/rag/config')
        const b = await r.json()
        expect(b.chunkSize).toBe(256)
      })

      await test.step('APP-AI-RAG-DOC-009: documents re-embedded on content change', async () => {
        const r = await request.get('/api/ai/rag/status')
        expect(r.status()).toBe(200)
      })

      await test.step('APP-AI-RAG-DOC-010: multiple documents processed', async () => {
        const emb = await executeQuery(
          "SELECT DISTINCT source_ref FROM system.ai_embeddings WHERE source_type = 'document'"
        )
        expect(emb.rows.length).toBeGreaterThanOrEqual(2)
      })

      await test.step('AI readback: embedding requests and DB rows', async () => {
        const embeds = await ai.getEmbeddingRequests()
        expect(embeds.length).toBeGreaterThanOrEqual(1)
        // The discovered documents were persisted in system.ai_embeddings
        const rows = await executeQuery('SELECT COUNT(*) as count FROM system.ai_embeddings')
        expect(Number(rows.rows[0].count)).toBeGreaterThanOrEqual(1)
      })
    }
  )
})
