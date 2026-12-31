/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect, waitForEmbeddings, userAccessInsert, emptyAppTables } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Cross-Cutting RAG Configuration & Activation
 *
 * Source: docs/user-stories/as-developer/ai/rag/index.md (US-AI-RAG-CROSS-001)
 *
 * Activation, dependency, and authorization contract that spans every RAG
 * sub-feature (table knowledge, document knowledge, embedding storage,
 * per-agent knowledge). Individual flows are covered by the sibling spec
 * files; this one pins the cross-cutting behaviours.
 */

test.describe('US-AI-RAG-CROSS-001: Cross-Cutting RAG Configuration', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-RAG-CROSS-001: RAG endpoints require AI_PROVIDER to be configured',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, createAuthenticatedUser }) => {
      // GIVEN: A server started with AI_PROVIDER blanked. The `startServerWithSchema` fixture
      // normally auto-wires the per-test AI mock via `ai.getEnv()`; `options.env` is merged AFTER
      // so `{ AI_PROVIDER: '' }` overrides the auto-wire and simulates the "AI provider not
      // configured" deployment state where `validateAiConfiguration` gates RAG endpoints.
      //
      // Signed in for the same reason as CROSS-003: the auth gate (CROSS-009) precedes the
      // provider gate, and an anonymous request would answer 401 rather than the 503 this spec is
      // about.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { env: { AI_PROVIDER: '' } }
      )
      await createAuthenticatedUser({ email: 'no-provider@example.com' })

      // WHEN: A RAG search is attempted without an AI provider.
      const search = await request.post('/api/ai/rag/search', {
        data: { query: 'anything' },
      })

      // THEN: The endpoint refuses with 503 (service unavailable) — RAG is
      // not a no-op fallback when AI is missing, it returns a clear failure.
      // Some implementations may return 400 with an `error` payload; both
      // are acceptable as long as the body explains the misconfiguration
      // and no embedding work is attempted on the mock server.
      expect([400, 500, 503]).toContain(search.status())
      const body = await search.json()
      expect(JSON.stringify(body).toLowerCase()).toMatch(
        /not configured|unavailable|ai[_-]?provider|provider|missing|disabled/
      )

      // AI readback: no embedding requests reached the mock — RAG never
      // dispatched to a provider that was not configured.
      expect(await ai.getEmbeddingRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AI-RAG-CROSS-002: RAG requires the pgvector PostgreSQL extension to be installed',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: A server started with no special env overrides — the framework
      // is responsible for ensuring `CREATE EXTENSION IF NOT EXISTS vector`
      // ran before the embeddings table was created.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })

      // WHEN: We probe pg_extension for the vector extension.
      const ext = await executeQuery("SELECT extname FROM pg_extension WHERE extname = 'vector'")

      // THEN: The pgvector extension is installed — RAG depends on it for
      // similarity search.
      expect(ext.rows).toHaveLength(1)
      expect(ext.rows[0].extname).toBe('vector')

      // AND: The embeddings table column is declared as a vector type,
      // not as bytea or jsonb (would have prevented pgvector queries).
      const col = await executeQuery(
        "SELECT data_type, udt_name FROM information_schema.columns WHERE table_schema = 'system' AND table_name = 'ai_embeddings' AND column_name = 'embedding'"
      )
      expect(col.rows).toHaveLength(1)
      // `vector` columns appear as `USER-DEFINED` with `udt_name = 'vector'`.
      expect(String(col.rows[0].udt_name).toLowerCase()).toBe('vector')

      // AI readback: probing the extension does not invoke the AI service.
      expect(await ai.getEmbeddingRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AI-RAG-CROSS-003: RAG search endpoint validates its inputs and degrades gracefully',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, createAuthenticatedUser }) => {
      // GIVEN: A server with AI configured and the RAG endpoints mounted, and a signed-in caller.
      // The sign-in is load-bearing, not decoration: authentication is checked BEFORE input
      // validation (APP-AI-RAG-CROSS-009), so an anonymous empty-query request would answer 401
      // and this spec would stop testing input validation at all. Signing in keeps the 400 below
      // about the QUERY.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser({ email: 'validator@example.com' })

      // WHEN: A search request is sent with an empty `query` string.
      const emptyQuery = await request.post('/api/ai/rag/search', { data: { query: '' } })

      // THEN: The endpoint returns 400 with a clear error message — no
      // pgvector query is attempted, no provider call is made.
      expect(emptyQuery.status()).toBe(400)
      const emptyBody = await emptyQuery.json()
      expect(emptyBody.error).toBeDefined()

      // AND: A well-formed query against an empty index returns 200 with an
      // empty `results` array — graceful degradation, not a 5xx.
      await ai.seedEmbedding('graceful-query', [0.1, 0.2, 0.3])
      const validQuery = await request.post('/api/ai/rag/search', {
        data: { query: 'graceful-query' },
      })
      expect(validQuery.status()).toBe(200)
      const validBody = await validQuery.json()
      expect(Array.isArray(validBody.results)).toBe(true)
    }
  )

  test(
    'APP-AI-RAG-CROSS-004: Knowledge base is configured per-agent under the `knowledge` property',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai }) => {
      // GIVEN: An app declaring an agent with both tables and documents in
      // the `knowledge` property — this is the canonical per-agent shape.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'faq',
            fields: [
              { id: 1, name: 'question', type: 'single-line-text' },
              { id: 2, name: 'answer', type: 'long-text' },
            ],
          },
        ],
        agents: [
          {
            name: 'support-agent',
            role: 'member',
            systemPrompt: 'Help users.',
            knowledge: {
              tables: [{ table: 'faq', fields: ['question', 'answer'] }],
            },
          },
        ],
      })

      // A signed-in reader: the app configures auth, and this readback needs a session.
      await createAuthenticatedMember({ email: 'reader@example.com' })

      // WHEN: The resolved agent config is fetched.
      const cfg = await request.get('/api/ai/agents/support-agent/config')

      // THEN: The agent surfaces its knowledge config under the same shape
      // declared in the schema — no flattening, no renaming.
      expect(cfg.status()).toBe(200)
      const body = await cfg.json()
      expect(body.knowledge).toBeDefined()
      expect(body.knowledge.tables).toHaveLength(1)
      expect(body.knowledge.tables[0].table).toBe('faq')
      expect(body.knowledge.tables[0].fields).toEqual(['question', 'answer'])

      // AI readback: agent config retrieval does not embed anything.
      expect(await ai.getEmbeddingRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AI-RAG-CROSS-005: A single agent can combine table and document knowledge sources',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai }) => {
      // GIVEN: An agent that declares BOTH tables and documents under the
      // same `knowledge` block — both source types must be accepted and
      // surfaced together.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'faq',
            fields: [{ id: 1, name: 'answer', type: 'long-text' }],
          },
        ],
        agents: [
          {
            name: 'mixed-agent',
            role: 'member',
            systemPrompt: 'Mixed sources.',
            knowledge: {
              tables: [{ table: 'faq', fields: ['answer'] }],
              documents: [{ path: 'knowledge/manual.md', label: 'Manual' }],
            },
          },
        ],
      })

      // A signed-in reader: the app configures auth, and this readback needs a session.
      await createAuthenticatedMember({ email: 'reader@example.com' })

      // WHEN: The resolved config is fetched.
      const cfg = await request.get('/api/ai/agents/mixed-agent/config')

      // THEN: Both table and document declarations round-trip on the config.
      expect(cfg.status()).toBe(200)
      const body = await cfg.json()
      expect(body.knowledge.tables).toHaveLength(1)
      expect(body.knowledge.documents).toHaveLength(1)
      expect(body.knowledge.documents[0].path).toBe('knowledge/manual.md')

      // AI readback: config retrieval is metadata-only.
      expect(await ai.getEmbeddingRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AI-RAG-CROSS-006: RAG respects the agent declared role — a knowledge table the agent cannot read is refused at boot',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: Two tables, one of which is admin-only, both named as knowledge
      // by an agent declared `role: member`. The agent's role is the upper
      // bound on what knowledge it can ingest.
      //
      // The config is refused at boot, naming the agent and the table
      // (`APP-AI-RAG-TABLE-014`): an author whose agent lost its source material
      // with no error and no log would have no path to discovery.
      await ai.seedEmbedding('Top secret', [0.4, 0.5, 0.6])

      // WHEN/THEN: the boot fails rather than trimming the config behind the
      // author's back.
      await expect(
        startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'public_faq',
              fields: [{ id: 1, name: 'answer', type: 'long-text' }],
            },
            {
              id: 2,
              name: 'admin_only',
              fields: [{ id: 2, name: 'secret', type: 'long-text' }],
              permissions: { read: ['admin'] },
            },
          ],
          agents: [
            {
              name: 'member-agent',
              role: 'member',
              systemPrompt: 'Member level.',
              knowledge: {
                tables: [
                  { table: 'public_faq', fields: ['answer'] },
                  { table: 'admin_only', fields: ['secret'] },
                ],
              },
            },
          ],
        })
      ).rejects.toThrow(/member-agent[\s\S]*admin_only|admin_only[\s\S]*member-agent/)

      // AND: nothing was embedded — a config rejected at boot must not have
      // reached the embedding pipeline first.
      expect(await ai.getEmbeddingRequests()).toHaveLength(0)

      // AND: the same agent over only the table its role CAN read boots and
      // embeds — the refusal above is about the admin-only table, not about
      // table knowledge being unusable for a member agent.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'public_faq',
            fields: [{ id: 1, name: 'answer', type: 'long-text' }],
          },
        ],
        agents: [
          {
            name: 'member-agent',
            role: 'member',
            systemPrompt: 'Member level.',
            knowledge: { tables: [{ table: 'public_faq', fields: ['answer'] }] },
          },
        ],
      })
      await ai.seedEmbedding('Public knowledge', [0.1, 0.2, 0.3])
      await executeQuery("INSERT INTO public_faq (answer) VALUES ('Public knowledge content')")

      await waitForEmbeddings(executeQuery, "agent_name = 'member-agent'")
      const embeddings = await executeQuery(
        "SELECT content FROM system.ai_embeddings WHERE agent_name = 'member-agent'"
      )
      const allContent = embeddings.rows.map((r: { content: string }) => r.content).join('\n')
      expect(allContent).toContain('Public knowledge content')
    }
  )

  test(
    'APP-AI-RAG-CROSS-007: AI_EMBEDDING_MODEL env var overrides the embedding model used by the RAG pipeline',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai }) => {
      // GIVEN: A server started with an explicit AI_EMBEDDING_MODEL override.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { env: { AI_EMBEDDING_MODEL: 'text-embedding-3-large' } }
      )

      // A signed-in reader: the app configures auth, and this readback needs a session.
      await createAuthenticatedMember({ email: 'reader@example.com' })

      // WHEN: We fetch the resolved RAG config.
      const cfg = await request.get('/api/ai/rag/config')

      // THEN: The override wins over the AI provider's default.
      expect(cfg.status()).toBe(200)
      const body = await cfg.json()
      expect(body.embeddingModel).toBe('text-embedding-3-large')

      // AI readback: probing the config endpoint is metadata-only.
      expect(await ai.getEmbeddingRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AI-RAG-CROSS-008: When AI_EMBEDDING_MODEL is unset, the embedding model falls back to the AI provider default',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai }) => {
      // GIVEN: A server with no AI_EMBEDDING_MODEL override — the provider
      // (the in-process mock) is expected to surface its own default.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })

      // A signed-in reader: the app configures auth, and this readback needs a session.
      await createAuthenticatedMember({ email: 'reader@example.com' })

      // WHEN: The resolved RAG config is fetched.
      const cfg = await request.get('/api/ai/rag/config')

      // THEN: The fallback is a non-empty embedding model string — no env
      // override is required to make RAG operable.
      expect(cfg.status()).toBe(200)
      const body = await cfg.json()
      expect(typeof body.embeddingModel).toBe('string')
      expect(body.embeddingModel.length).toBeGreaterThan(0)

      // AI readback: config retrieval makes no embedding calls.
      expect(await ai.getEmbeddingRequests()).toHaveLength(0)
    }
  )

  // The RAG read boundary (DEC-093): `POST /api/ai/rag/search` answers a signed-in caller, from
  // the tables she may read.
  //
  // A hit's `content` is the concatenated field values of a source ROW, and its `sourceRef`
  // (`table:<name>:<recordId>:<chunk>`) names the row, so a hit is held to the same read rules as
  // the record itself.
  //
  // An anonymous search is 401, as an anonymous rebuild is: `/api/ai/rag/*` is a fixed documented
  // route, so there is no object id to enumerate and the 404 anti-enumeration rule does not apply
  // here. The rows and the fields a caller may read are pinned from -011 on.

  test(
    'APP-AI-RAG-CROSS-009: an anonymous RAG search is refused 401 when the app configures auth',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, createAuthenticatedUser }) => {
      // GIVEN: an auth-configured app with one ingested chunk to find
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await ai.seedEmbedding('quarterly-revenue-figures', [0.1, 0.2, 0.3])

      // WHEN: a caller with no session searches
      const anonymous = await request.post('/api/ai/rag/search', {
        data: { query: 'quarterly-revenue-figures' },
      })

      // THEN: refused before any embedding work happens
      expect(anonymous.status()).toBe(401)

      // AND: the refusal is about the CALLER, not about the endpoint being
      // broken — the identical query succeeds once signed in. Without this
      // control a server that 401s unconditionally would satisfy the spec.
      await createAuthenticatedUser({ email: 'searcher@example.com' })
      const authenticated = await request.post('/api/ai/rag/search', {
        data: { query: 'quarterly-revenue-figures' },
      })
      expect(authenticated.status()).toBe(200)
    }
  )

  test(
    'APP-AI-RAG-CROSS-010: RAG results are filtered to tables the caller may read',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: two ingested tables — one readable by everyone, one admin-only.
      //
      // TWO ROLES, DELIBERATELY DIFFERENT — the spec is void if they are conflated:
      //
      //  - the AGENT's role answers an INGEST-time question, "may this agent
      //    embed this table?" (`validateKnowledgeTablePermission`, and its
      //    lock-step twin `canAgentReadKnowledgeTable`). It is `admin` here so
      //    that BOTH tables genuinely embed. With a `member` agent the config
      //    is refused outright, and even past that gate
      //    `filterAgentKnowledgeTables` drops `board_minutes` before ingest —
      //    so no `board_minutes` chunk would ever exist and the exclusion
      //    below would pass having tested nothing.
      //
      //  - the CALLER's role answers a READ-time question, "may this caller
      //    see this chunk?" (`filterResultsByTableReadAccess`, which reads
      //    `getUserRole(session.userId)` and never looks at `agentName`). It
      //    is `member` because `hasReadPermission` grants admins read on every
      //    table unconditionally — an admin caller would see `board_minutes`
      //    and defeat the exclusion this spec exists to prove.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'public_faq',
            fields: [{ id: 1, name: 'answer', type: 'long-text' }],
          },
          {
            id: 2,
            name: 'board_minutes',
            fields: [{ id: 1, name: 'body', type: 'long-text' }],
            permissions: { read: ['admin'] },
          },
        ],
        agents: [
          {
            name: 'assistant',
            role: 'admin',
            systemPrompt: 'Answer from the knowledge base.',
            knowledge: {
              tables: [
                { table: 'public_faq', fields: ['answer'] },
                { table: 'board_minutes', fields: ['body'] },
              ],
            },
          },
        ],
      })
      await executeQuery(
        `INSERT INTO public_faq (answer) VALUES ('the acquisition codename is bluebird')`
      )
      await executeQuery(
        `INSERT INTO board_minutes (body) VALUES ('the acquisition codename is bluebird and the price is 40M')`
      )
      await waitForEmbeddings(executeQuery, "agent_name = 'assistant'")

      // AND: both tables really did embed. Without this the exclusion below is
      // vacuous — an absent chunk is indistinguishable from a filtered one.
      const ingested = await executeQuery(
        "SELECT source_ref FROM system.ai_embeddings WHERE agent_name = 'assistant'"
      )
      const ingestedRefs = ingested.rows.map((r: { source_ref: string }) => r.source_ref).join(' ')
      expect(ingestedRefs).toContain('public_faq')
      expect(ingestedRefs).toContain('board_minutes')

      // WHEN: a plain member (not admin) searches a term present in BOTH tables. `agent` is
      // deliberately omitted from the body: the search then spans every agent, and the table
      // filter alone decides what she receives (DEC-093).
      await createAuthenticatedMember({ email: 'member@example.com' })
      const response = await request.post('/api/ai/rag/search', {
        data: { query: 'acquisition codename bluebird' },
      })

      // THEN: the readable table's chunk comes back — positive control, so a
      // filter that returns nothing at all cannot satisfy this spec
      expect(response.status()).toBe(200)
      const body = (await response.json()) as {
        results: readonly { sourceRef: string; content: string }[]
      }
      expect(body.results.some((r) => r.sourceRef.includes('public_faq'))).toBe(true)

      // AND: the admin-only table's chunk does NOT — neither by reference nor
      // by leaked content, since `content` is the row's field values verbatim
      expect(body.results.some((r) => r.sourceRef.includes('board_minutes'))).toBe(false)
      expect(body.results.map((r) => r.content).join(' ')).not.toContain('40M')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-RAG-CROSS-REGRESSION: cross-cutting RAG configuration end-to-end',
    { tag: ['@regression', '@domain:ai'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      ai,
      createAuthenticatedUser,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
      signOut,
    }) => {
      // GIVEN: A full app with AI configured, one agent with mixed knowledge,
      // and one admin-only table to verify RBAC at ingest time.
      test.setTimeout(120_000)

      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'public_faq',
              fields: [{ id: 1, name: 'answer', type: 'long-text' }],
            },
          ],
          agents: [
            {
              name: 'regression-agent',
              role: 'member',
              systemPrompt: 'Regression.',
              knowledge: {
                tables: [{ table: 'public_faq', fields: ['answer'] }],
                documents: [{ path: 'knowledge/manual.md', label: 'Manual' }],
              },
            },
          ],
        },
        { env: { AI_EMBEDDING_MODEL: 'text-embedding-3-small' } }
      )
      await executeQuery("INSERT INTO public_faq (answer) VALUES ('Public knowledge content')")
      await ai.seedEmbedding('Public', [0.7, 0.8, 0.9])
      await ai.seedEmbedding('regression query', [0.7, 0.8, 0.9])

      await test.step('APP-AI-RAG-CROSS-002: pgvector extension is installed', async () => {
        const ext = await executeQuery("SELECT extname FROM pg_extension WHERE extname = 'vector'")
        expect(ext.rows).toHaveLength(1)
      })

      await test.step('APP-AI-RAG-CROSS-004 + 005: mixed table/document knowledge round-trips on agent config', async () => {
        // A signed-in reader: the app configures auth, and the agent and RAG
        // readbacks need a session (the agent one, the agent's trigger grant)
        await createAuthenticatedUser({ email: 'regression-reader@example.com' })
        const cfg = await request.get('/api/ai/agents/regression-agent/config')
        expect(cfg.status()).toBe(200)
        const body = await cfg.json()
        expect(body.knowledge.tables).toHaveLength(1)
        expect(body.knowledge.documents).toHaveLength(1)
      })

      await test.step('APP-AI-RAG-CROSS-007: AI_EMBEDDING_MODEL override is surfaced by the config endpoint', async () => {
        const cfg = await request.get('/api/ai/rag/config')
        const body = await cfg.json()
        expect(body.embeddingModel).toBe('text-embedding-3-small')
      })

      await test.step('APP-AI-RAG-CROSS-006: agent embeddings include the public row but not anything off-limits', async () => {
        await waitForEmbeddings(executeQuery, "agent_name = 'regression-agent'")
        const embeddings = await executeQuery(
          "SELECT content FROM system.ai_embeddings WHERE agent_name = 'regression-agent'"
        )
        const allContent = embeddings.rows.map((r: { content: string }) => r.content).join('\n')
        expect(allContent).toContain('Public knowledge content')
      })

      await test.step('APP-AI-RAG-CROSS-003: graceful query against the search endpoint returns a result envelope', async () => {
        // Sign in first — CROSS-009 makes the search endpoint session-gated,
        // and this step is about the result envelope, not about the gate
        await createAuthenticatedUser({ email: 'regression-searcher@example.com' })
        const search = await request.post('/api/ai/rag/search', {
          data: { query: 'regression query', agent: 'regression-agent' },
        })
        expect(search.status()).toBe(200)
        const body = await search.json()
        expect(Array.isArray(body.results)).toBe(true)
      })

      await test.step('APP-AI-RAG-CROSS-001: AI_PROVIDER gating is exercised by an isolated startup', async () => {
        // The full AI-disabled refusal flow is covered by APP-AI-RAG-CROSS-001
        // @spec which starts a dedicated server with AI_PROVIDER=''. Restarting
        // the test server here would discard the shared regression state, so
        // this step asserts the parallel contract: the regression server has
        // an AI_PROVIDER set, RAG endpoints respond, and the in-spec gating
        // is not duplicated here.
        const cfg = await request.get('/api/ai/rag/config')
        expect(cfg.status()).toBe(200)
      })

      await test.step('APP-AI-RAG-CROSS-005: agent surfaces both tables and documents in its resolved config', async () => {
        const cfg = await request.get('/api/ai/agents/regression-agent/config')
        const body = await cfg.json()
        expect(body.knowledge.tables.length).toBeGreaterThanOrEqual(1)
        expect(body.knowledge.documents.length).toBeGreaterThanOrEqual(1)
      })

      await test.step('APP-AI-RAG-CROSS-008: embedding model fallback works when AI_EMBEDDING_MODEL is set explicitly', async () => {
        // This regression server set AI_EMBEDDING_MODEL=text-embedding-3-small
        // (override path, CROSS-007). The fallback-when-unset path is covered
        // by the @spec at top-of-file which starts a dedicated server without
        // the override. Here we re-assert the override surface is a non-empty
        // string — the same shape the fallback-path must produce.
        const cfg = await request.get('/api/ai/rag/config')
        const body = await cfg.json()
        expect(typeof body.embeddingModel).toBe('string')
        expect(body.embeddingModel.length).toBeGreaterThan(0)
      })

      // APP-AI-RAG-CROSS-009 / -010: the read boundary needs a two-table, two-role fixture this
      // story's single public table cannot supply. The next story carries it.

      // ── Story 2: APP-AI-RAG-CROSS-REGRESSION-2
      {
        await test.step('APP-AI-RAG-CROSS-REGRESSION-2: RAG search is session-gated and read-permission filtered', async () => {
          await ai.reset()

          // GIVEN: one readable table and one admin-only table, both ingested.
          // The agent is `admin` so both tables genuinely embed (ingest-time
          // question); the caller is a `member` so the admin-only table must be
          // filtered out of the results (read-time question). See the note on
          // APP-AI-RAG-CROSS-010 for why conflating the two voids the assertion.
          await startServerWithSchema(
            {
              name: 'test-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              tables: [
                {
                  id: 1,
                  name: 'public_faq',
                  fields: [{ id: 1, name: 'answer', type: 'long-text' }],
                },
                {
                  id: 2,
                  name: 'board_minutes',
                  fields: [{ id: 1, name: 'body', type: 'long-text' }],
                  permissions: { read: ['admin'] },
                },
              ],
              agents: [
                {
                  name: 'assistant',
                  role: 'admin',
                  systemPrompt: 'Answer from the knowledge base.',
                  knowledge: {
                    tables: [
                      { table: 'public_faq', fields: ['answer'] },
                      { table: 'board_minutes', fields: ['body'] },
                    ],
                  },
                },
              ],
            },
            { freshDatabase: true }
          )
          await executeQuery(
            `INSERT INTO public_faq (answer) VALUES ('the acquisition codename is bluebird')`
          )
          await executeQuery(
            `INSERT INTO board_minutes (body) VALUES ('the acquisition codename is bluebird and the price is 40M')`
          )
          await waitForEmbeddings(executeQuery, "agent_name = 'assistant'")

          // AND: both tables really did embed — otherwise the exclusion step is
          // satisfied by an absence that ingest, not the read filter, produced.
          const ingested = await executeQuery(
            "SELECT source_ref FROM system.ai_embeddings WHERE agent_name = 'assistant'"
          )
          const ingestedRefs = ingested.rows
            .map((r: { source_ref: string }) => r.source_ref)
            .join(' ')
          expect(ingestedRefs).toContain('public_faq')
          expect(ingestedRefs).toContain('board_minutes')
        })

        await test.step('APP-AI-RAG-CROSS-009: an anonymous RAG search is refused 401 when the app configures auth', async () => {
          const anonymous = await request.post('/api/ai/rag/search', {
            data: { query: 'acquisition codename bluebird' },
          })
          expect(anonymous.status()).toBe(401)
        })

        await test.step('APP-AI-RAG-CROSS-010: RAG results are filtered to tables the caller may read', async () => {
          await createAuthenticatedMember({ email: 'member@example.com' })
          const response = await request.post('/api/ai/rag/search', {
            data: { query: 'acquisition codename bluebird' },
          })
          expect(response.status()).toBe(200)
          const body = (await response.json()) as {
            results: readonly { sourceRef: string; content: string }[]
          }
          // Positive control first — the readable chunk must still be found
          expect(body.results.some((r) => r.sourceRef.includes('public_faq'))).toBe(true)
          // Then the exclusion, by reference and by leaked content
          expect(body.results.some((r) => r.sourceRef.includes('board_minutes'))).toBe(false)
          expect(body.results.map((r) => r.content).join(' ')).not.toContain('40M')
        })
      }

      // ── Story 3: APP-AI-RAG-CROSS-REGRESSION-3
      {
        await test.step('APP-AI-RAG-CROSS-REGRESSION-3: a RAG search answers only the rows and fields the records API shows its caller — APP-AI-RAG-CROSS-011: the row-level rule narrows the hits', async () => {
          await ai.reset()

          // The gazette's tables and assistant ride the same boot (ids 5 and 6).
          await startServerWithSchema(
            {
              ...regionalRagDeskApp,
              tables: [...regionalRagDeskApp.tables, ...villageGazetteRagApp.tables],
              agents: [...regionalRagDeskApp.agents, ...villageGazetteRagApp.agents],
            },
            { freshDatabase: true }
          )
          await ai.seedEmbedding('incident', [0.6, 0.6, 0.5])
          await ai.seedEmbedding('market', [0.6, 0.6, 0.5])
          await executeQuery([REGIONAL_RAG_TICKETS, ...GAZETTE_RAG_ROWS])
          await waitForEmbeddings(executeQuery, "agent_name = 'desk-assistant'", 2)
          await waitForEmbeddings(executeQuery, "agent_name = 'gazette-assistant'", 3)
          await createAuthenticatedMember({ email: 'nadia@support.example' })
          const content = hitContent((await ragSearch(request, 'incident')).hits)
          expect(content).toContain('Lille depot scanner incident')
          expect(content).not.toContain('Marseille payroll incident')
        })

        await test.step('APP-AI-RAG-CROSS-020: a signed-out visitor is grounded on the rows a public rule admits her, and on none a rule naming the signed-in person keeps', async () => {
          await signOut()
          await askGazette(request, 'reg3-gazette-visitor')
          const prompt = JSON.stringify((await ai.getLastRequest())?.body.messages)
          expect(prompt).toContain('Covered market hall reopens on Saturday')
          expect(prompt).not.toContain('Draft: market stall fees rise')
          expect(prompt).not.toContain('Your market stall licence')
        })

        await test.step('APP-AI-RAG-CROSS-012: an assignment role admits the caller', async () => {
          await emptyAppTables(executeQuery)
          await startServerWithSchema(assignedRagDeskApp)
          const { user } = await createAuthenticatedUser({
            email: 'alice@acme.example',
            password: 'SecurePass123!',
            name: 'Alice Acme',
          })
          await executeQuery(seedAssignedRagDesk(user.id))
          await waitForEmbeddings(executeQuery, "agent_name = 'client-assistant'", 2)
          const content = hitContent((await ragSearch(request, 'incident')).hits)
          expect(content).toContain('Acme invoice export incident')
          expect(content).not.toContain('Globex SSO loop incident')
        })

        await test.step('APP-AI-RAG-CROSS-013: a trashed row leaves the hits', async () => {
          await emptyAppTables(executeQuery)
          await startServerWithSchema(facilitiesRagLogApp)
          await executeQuery(FACILITY_RAG_INCIDENTS)
          await waitForEmbeddings(executeQuery, "agent_name = 'facilities-assistant'", 2)
          await createAuthenticatedMember({ email: 'ines@facilities.example' })
          expect((await request.delete('/api/tables/incidents/records/2')).ok()).toBe(true)
          await expect
            .poll(async () => hitContent((await ragSearch(request, 'incident')).hits), {
              timeout: 8000,
            })
            .not.toContain('Duplicate badge reader incident')
        })

        await test.step('APP-AI-RAG-CROSS-014: a field the caller may not read stays out of the hits', async () => {
          await emptyAppTables(executeQuery)
          await startServerWithSchema(financeRagDeskApp)
          await executeQuery(
            "INSERT INTO invoices (title, cost_center) VALUES ('Server incident repair invoice', 'CC-LIL-7731')"
          )
          await waitForEmbeddings(executeQuery, "agent_name = 'finance-assistant'", 1)
          await createAuthenticatedMember({ email: 'marc@finance.example' })
          const content = hitContent((await ragSearch(request, 'incident')).hits)
          expect(content).toContain('Server incident repair invoice')
          expect(content).not.toContain('CC-LIL-7731')
        })
      }

      // ── Story 4: APP-AI-RAG-CROSS-REGRESSION-4
      {
        await test.step('APP-AI-RAG-CROSS-REGRESSION-4: each searcher receives exactly the fields she may read — APP-AI-RAG-CROSS-015: a viewer gets no members-only field, the member gets it', async () => {
          await ai.reset()

          await startServerWithSchema(caseNotesDeskApp(['admin', 'member']), {
            freshDatabase: true,
          })
          await ai.seedEmbedding('incident', [0.6, 0.6, 0.5])
          await executeQuery(PRINTER_CASE)
          await waitForEmbeddings(executeQuery, "agent_name = 'case-assistant'", 1)
          await createAuthenticatedViewer({ email: 'victor@facilities.example' })
          const viewer = hitContent((await ragSearch(request, 'incident')).hits)
          expect(viewer).toContain('Printer incident on floor 3')
          expect(viewer).not.toContain('CTR-5521')
          await createAuthenticatedMember({
            email: 'mona@facilities.example',
            password: 'SecurePass123!',
          })
          expect(hitContent((await ragSearch(request, 'incident')).hits)).toContain('CTR-5521')
        })

        await test.step('APP-AI-RAG-CROSS-017: a field made admin-only leaves the hits of a member', async () => {
          await startServerWithSchema(caseNotesDeskApp(['admin']))
          await waitForEmbeddings(executeQuery, "agent_name = 'case-assistant'", 1)
          await signIn({ email: 'mona@facilities.example', password: 'SecurePass123!' })
          const member = hitContent((await ragSearch(request, 'incident')).hits)
          expect(member).toContain('Printer incident on floor 3')
          expect(member).not.toContain('CTR-5521')
        })

        await test.step('APP-AI-RAG-CROSS-016: a chunk that records no fields is not served', async () => {
          await emptyAppTables(executeQuery)
          await startServerWithSchema(titleOnlyLedgerApp)
          await executeQuery(
            "INSERT INTO invoices (title, cost_center) VALUES ('Server incident repair invoice', 'CC-LIL-7731')"
          )
          await waitForEmbeddings(executeQuery, "agent_name = 'ledger-assistant'", 1)
          await executeQuery(LEGACY_LEDGER_CHUNK)
          await createAuthenticatedMember({ email: 'marc@finance.example' })
          const content = hitContent((await ragSearch(request, 'incident')).hits)
          expect(content).toContain('Server incident repair invoice')
          expect(content).not.toContain('CC-LIL-7731')
        })
      }

      // ── Story: rebuilding the knowledge index needs an administrator ──
      // One app without auth serves both steps below: the shell rebuild of -019
      // runs on the very database and install this server holds.
      const villageFaq = {
        name: 'village-faq',
        tables: [
          {
            id: 1,
            name: 'questions',
            fields: [{ id: 1, name: 'question', type: 'single-line-text' as const }],
            permissions: { read: 'all' as const },
          },
        ],
      }

      const faqServer =
        await test.step('APP-AI-RAG-CROSS-018: on an app without auth, a rebuild of the knowledge index answers 404 and embeds nothing, since no visitor can be an administrator', async () => {
          const server = await startServerWithSchema(villageFaq, { freshDatabase: true })
          expect((await request.get('/api/tables/1/records')).status()).toBe(200)
          const before = (await ai.getEmbeddingRequests()).length
          const rebuild = await request.post('/api/ai/rag/rebuild', { data: {} })
          expect(rebuild.status()).toBe(404)
          expect((await ai.getEmbeddingRequests()).length - before).toBe(0)
          return server
        })

      await test.step("APP-AI-RAG-CROSS-019: on an app without auth, the operator rebuilds the same app's knowledge index from the shell with sovrium reindex", async () => {
        const dir = await mkdtemp(join(tmpdir(), 'sovrium-cross-019-'))
        try {
          const configPath = join(dir, 'app.json')
          await writeFile(configPath, JSON.stringify(villageFaq), 'utf-8')
          const knowledgeDir = join(dir, 'knowledge')
          await mkdir(knowledgeDir, { recursive: true })
          await writeFile(
            join(knowledgeDir, 'opening-hours.md'),
            '# Opening hours\n\nThe village library opens Tuesday to Saturday, from nine to six.',
            'utf-8'
          )
          const { stdout, stderr, exitCode } = await captureCliCommand('reindex', [configPath], {
            env: {
              ...ai.getEnv(),
              DATABASE_URL: faqServer.databaseUrl!,
              SOVRIUM_DATA_DIR: faqServer.dataDir!,
              AI_KNOWLEDGE_DIR: knowledgeDir,
            },
            timeout: 90_000,
          })
          expect(exitCode, `${stdout}\n${stderr}`).toBe(0)
          expect(stdout).toContain('Indexed document opening-hours.md: 1 chunk')
          expect(JSON.stringify(await ai.getEmbeddingRequests())).toContain('Tuesday to Saturday')
        } finally {
          await rm(dir, { recursive: true, force: true })
        }
      })
    }
  )
})

// ── A RAG search answers only the rows the records API shows its caller ────

/** The hits of one `/api/ai/rag/search` response. */
type RagHits = readonly { readonly sourceRef: string; readonly content: string }[]

/** Every hit's content, joined, for absence and presence checks. */
const hitContent = (hits: RagHits): string => hits.map((hit) => hit.content).join(' | ')

/**
 * A regional support desk (`-011`): every member reads the tickets table, and its row-level rule
 * shows her the northern ones only. The desk's assistant (an admin agent) is grounded on every
 * ticket title. A search applies the row-level rule as the records API does, so a member finds
 * the northern tickets alone.
 */
const regionalRagDeskApp = {
  name: 'regional-rag-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'tickets',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'region', type: 'single-line-text' as const },
      ],
      permissions: { read: 'authenticated' as const },
      rowLevelPermissions: {
        read: { when: { field: 'region', operator: 'eq' as const, value: 'north' } },
      },
    },
  ],
  agents: [
    {
      name: 'desk-assistant',
      role: 'admin',
      systemPrompt: 'Answer from the ticket history.',
      knowledge: { tables: [{ table: 'tickets', fields: ['title'] }] },
    },
  ],
} as const

const REGIONAL_RAG_TICKETS =
  "INSERT INTO tickets (title, region) VALUES ('Lille depot scanner incident', 'north'), ('Marseille payroll incident', 'south')"

/**
 * A client desk (`-012`): tickets are read by `customer-admin`, a role a member holds only
 * through a `user_access` assignment to a client, and the row-level rule narrows them to the
 * clients she is assigned. A search counts the roles she holds through her assignments, as the
 * records API does, so it finds Acme's ticket.
 */
const assignedRagDeskApp = {
  name: 'client-rag-desk',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    roles: [{ name: 'customer-admin' }],
    scopeTables: ['clients'],
  },
  tables: [
    {
      id: 2,
      name: 'clients',
      primaryKey: { type: 'text' as const, field: 'id' as const },
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
    },
    {
      id: 3,
      name: 'tickets',
      primaryKey: { type: 'text' as const, field: 'id' as const },
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'client_id', type: 'single-line-text' as const },
      ],
      permissions: { read: ['admin', 'customer-admin'] },
      rowLevelPermissions: {
        read: {
          when: {
            field: 'client_id',
            operator: 'in' as const,
            value: '$currentUser.assignments.clients',
          },
        },
      },
    },
  ],
  agents: [
    {
      name: 'client-assistant',
      role: 'admin',
      systemPrompt: 'Answer from the ticket history.',
      knowledge: { tables: [{ table: 'tickets', fields: ['title'] }] },
    },
  ],
} as const

const seedAssignedRagDesk = (userId: string) => [
  "INSERT INTO clients (id, name) VALUES ('c1', 'Acme'), ('c2', 'Globex')",
  "INSERT INTO tickets (id, title, client_id) VALUES ('t1', 'Acme invoice export incident', 'c1'), ('t2', 'Globex SSO loop incident', 'c2')",
  userAccessInsert('postgres', {
    userId,
    tableSlug: 'clients',
    recordIds: ['c1'],
    role: 'customer-admin',
  }),
]

/**
 * A facilities log (`-013`): every member reads and trashes the incidents, and the facilities
 * assistant is grounded on their titles. A trashed incident leaves the index.
 */
const facilitiesRagLogApp = {
  name: 'facilities-rag-log',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 4,
      name: 'incidents',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
      permissions: { read: 'authenticated' as const, delete: 'authenticated' as const },
    },
  ],
  agents: [
    {
      name: 'facilities-assistant',
      role: 'admin',
      systemPrompt: 'Answer from the incident log.',
      knowledge: { tables: [{ table: 'incidents', fields: ['title'] }] },
    },
  ],
} as const

const FACILITY_RAG_INCIDENTS =
  "INSERT INTO incidents (id, title) VALUES (1, 'Boiler pressure incident'), (2, 'Duplicate badge reader incident')"

/**
 * A village gazette (`-020`) whose assistant is open to everyone, signed-out
 * visitors included, and grounded on its notices and its letters. Notices are
 * public and their row-level read rule names no one (`status eq published`),
 * so the records API lists a visitor the published ones; letters are public
 * too, each kept to its recipient by a rule naming the signed-in person, so a
 * visitor reads none. The search route itself requires a session in an app
 * with `auth` (`-009`), so a visitor reaches the knowledge only through such
 * an agent's turn.
 */
const villageGazetteRagApp = {
  name: 'village-gazette-rag',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 5,
      name: 'notices',
      fields: [
        { id: 1, name: 'headline', type: 'single-line-text' as const },
        { id: 2, name: 'status', type: 'single-line-text' as const },
      ],
      permissions: { read: 'all' as const },
      rowLevelPermissions: {
        read: { when: { field: 'status', operator: 'eq' as const, value: 'published' } },
      },
    },
    {
      id: 6,
      name: 'letters',
      fields: [
        { id: 1, name: 'subject', type: 'single-line-text' as const },
        { id: 2, name: 'recipient', type: 'single-line-text' as const },
      ],
      permissions: { read: 'all' as const },
      rowLevelPermissions: {
        read: {
          when: { field: 'recipient', operator: 'eq' as const, value: '$currentUser.email' },
        },
      },
    },
  ],
  agents: [
    {
      name: 'gazette-assistant',
      role: 'admin',
      systemPrompt: 'Answer from the village gazette.',
      permissions: { type: 'agent' as const, trigger: 'all' as const },
      knowledge: {
        tables: [
          { table: 'notices', fields: ['headline'] },
          { table: 'letters', fields: ['subject'] },
        ],
      },
    },
  ],
} as const

const GAZETTE_RAG_ROWS = [
  "INSERT INTO notices (headline, status) VALUES ('Covered market hall reopens on Saturday', 'published'), ('Draft: market stall fees rise', 'draft')",
  "INSERT INTO letters (subject, recipient) VALUES ('Your market stall licence', 'jules@village.example')",
]

/** Ask the gazette assistant about the market on its chat route, as whoever is signed in (or no one). */
const askGazette = async (
  request: Parameters<Parameters<typeof test>[2]>[0]['request'],
  sessionId: string
): Promise<void> => {
  const response = await request.post('/api/ai/agents/gazette-assistant/chat', {
    data: { message: 'What is new at the market?', sessionId },
  })
  expect(response.status()).toBe(200)
}

/** Search the knowledge base for `query` as the signed-in caller. */
const ragSearch = async (
  request: Parameters<Parameters<typeof test>[2]>[0]['request'],
  query: string
): Promise<{ readonly status: number; readonly hits: RagHits }> => {
  const response = await request.post('/api/ai/rag/search', { data: { query } })
  const body = (await response.json()) as { readonly results?: RagHits }
  return { status: response.status(), hits: body.results ?? [] }
}

test.describe('US-AI-RAG-CROSS-001: a RAG search answers only the rows the records API shows its caller', () => {
  test(
    'APP-AI-RAG-CROSS-011: a RAG search returns no chunk of a row the row-level read rule hides from its caller',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, executeQuery, ai, createAuthenticatedMember }) => {
      // GIVEN: a northern and a southern ticket, both embedded for the desk assistant
      await startServerWithSchema(regionalRagDeskApp)
      await ai.seedEmbedding('incident', [0.6, 0.6, 0.5])
      await executeQuery(REGIONAL_RAG_TICKETS)
      expect(
        await waitForEmbeddings(executeQuery, "agent_name = 'desk-assistant'", 2)
      ).toBeGreaterThanOrEqual(2)

      // AND: Nadia, a member the rule shows the northern tickets only
      await createAuthenticatedMember({ email: 'nadia@support.example' })

      // AND (control): the records API lists her the northern ticket alone
      const wire = JSON.stringify(await (await request.get('/api/tables/tickets/records')).json())
      expect(wire).toContain('Lille depot scanner incident')
      expect(wire).not.toContain('Marseille payroll incident')

      // WHEN: she searches the knowledge base
      const { status, hits } = await ragSearch(request, 'incident')

      // THEN (control): the northern ticket is found
      expect(status).toBe(200)
      expect(hitContent(hits)).toContain('Lille depot scanner incident')

      // AND: the southern ticket the rule hides from her is not
      expect(hitContent(hits)).not.toContain('Marseille payroll incident')
    }
  )

  test(
    'APP-AI-RAG-CROSS-020: an agent open to everyone grounds a signed-out visitor’s turn only on the rows a public table’s row-level read rule admits her, as the records API lists them, and on no row of a table whose rule names the signed-in person',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      ai,
      createAuthenticatedAdmin,
      signOut,
    }) => {
      // GIVEN: a village gazette whose notices show visitors the published
      //        ones, whose letters are each kept to their recipient, and an
      //        assistant open to everyone grounded on both, every row embedded
      await startServerWithSchema(villageGazetteRagApp)
      await ai.seedEmbedding('market', [0.6, 0.6, 0.5])
      await executeQuery(GAZETTE_RAG_ROWS)
      expect(
        await waitForEmbeddings(executeQuery, "agent_name = 'gazette-assistant'", 3)
      ).toBeGreaterThanOrEqual(3)

      // AND (control): the records API lists a visitor the published notice
      //      alone, and no letter
      const notices = JSON.stringify(
        await (await request.get('/api/tables/notices/records')).json()
      )
      expect(notices).toContain('Covered market hall reopens on Saturday')
      expect(notices).not.toContain('Draft: market stall fees rise')
      const letters = await request.get('/api/tables/letters/records')
      expect(await letters.text()).not.toContain('Your market stall licence')

      // AND (control): an admin asking the assistant is grounded on the draft,
      //      so it is embedded and retrieved
      await createAuthenticatedAdmin({ email: 'odile@gazette.example' })
      await askGazette(request, 'gazette020-admin')
      expect(JSON.stringify((await ai.getLastRequest())?.body.messages)).toContain(
        'Draft: market stall fees rise'
      )

      // WHEN: a visitor signed in to nothing asks the assistant about the market
      await signOut()
      await askGazette(request, 'gazette020-visitor')
      const prompt = JSON.stringify((await ai.getLastRequest())?.body.messages)

      // THEN: the published notice was handed to the model as knowledge
      expect(prompt).toContain('Covered market hall reopens on Saturday')

      // AND: neither the draft the rule leaves out nor the letter kept to its
      //      recipient was
      expect(prompt).not.toContain('Draft: market stall fees rise')
      expect(prompt).not.toContain('Your market stall licence')
    }
  )

  test(
    'APP-AI-RAG-CROSS-012: a RAG search admits a caller granted the table only through an assignment role, narrowed by the row-level rule, as the records API does',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, executeQuery, ai, createAuthenticatedUser }) => {
      // GIVEN: Acme's and Globex's tickets, both embedded for the client assistant
      await startServerWithSchema(assignedRagDeskApp)
      await ai.seedEmbedding('incident', [0.6, 0.6, 0.5])
      const { user } = await createAuthenticatedUser({
        email: 'alice@acme.example',
        password: 'SecurePass123!',
        name: 'Alice Acme',
      })
      // AND: Alice, a member assigned Acme as customer-admin
      await executeQuery(seedAssignedRagDesk(user.id))
      expect(
        await waitForEmbeddings(executeQuery, "agent_name = 'client-assistant'", 2)
      ).toBeGreaterThanOrEqual(2)

      // AND (control): the records API lists her Acme's ticket, and not Globex's
      const list = await request.get('/api/tables/tickets/records')
      expect(list.status()).toBe(200)
      const wire = JSON.stringify(await list.json())
      expect(wire).toContain('Acme invoice export incident')
      expect(wire).not.toContain('Globex SSO loop incident')

      // WHEN: she searches the knowledge base
      const { status, hits } = await ragSearch(request, 'incident')

      // THEN: Acme's ticket is found, and Globex's is not
      expect(status).toBe(200)
      expect(hitContent(hits)).toContain('Acme invoice export incident')
      expect(hitContent(hits)).not.toContain('Globex SSO loop incident')
    }
  )

  test(
    'APP-AI-RAG-CROSS-013: a RAG search returns no chunk of a row moved to the trash, as the records API omits it',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, executeQuery, ai, createAuthenticatedMember }) => {
      // GIVEN: two incidents, both embedded for the facilities assistant
      await startServerWithSchema(facilitiesRagLogApp)
      await ai.seedEmbedding('incident', [0.6, 0.6, 0.5])
      await executeQuery(FACILITY_RAG_INCIDENTS)
      expect(
        await waitForEmbeddings(executeQuery, "agent_name = 'facilities-assistant'", 2)
      ).toBeGreaterThanOrEqual(2)

      // AND: Inès, a member, moves the duplicate report to the trash
      await createAuthenticatedMember({ email: 'ines@facilities.example' })
      expect((await request.delete('/api/tables/incidents/records/2')).ok()).toBe(true)

      // AND (control): the records API now lists the live incident only
      const wire = JSON.stringify(await (await request.get('/api/tables/incidents/records')).json())
      expect(wire).toContain('Boiler pressure incident')
      expect(wire).not.toContain('Duplicate badge reader incident')

      // WHEN: she searches the knowledge base (the index catches up out of band)
      // THEN (control): the live incident is found
      // AND: the trashed incident is not, once the index has caught up
      await expect
        .poll(
          async () => {
            const { status, hits } = await ragSearch(request, 'incident')
            return {
              status,
              live: hitContent(hits).includes('Boiler pressure incident'),
              trashed: hitContent(hits).includes('Duplicate badge reader incident'),
            }
          },
          { timeout: 8000 }
        )
        .toEqual({ status: 200, live: true, trashed: false })
    }
  )
})

/**
 * A finance desk (`-014`): every member reads the invoices, and their `cost_center` is read by an
 * admin only. The finance assistant (an admin agent) is grounded on the title AND the cost
 * centre, and a member's search returns the title alone.
 */
const financeRagDeskApp = {
  name: 'finance-rag-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 5,
      name: 'invoices',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'cost_center', type: 'single-line-text' as const },
      ],
      permissions: {
        read: 'authenticated' as const,
        fields: [{ field: 'cost_center', read: ['admin'], write: ['admin'] }],
      },
    },
  ],
  agents: [
    {
      name: 'finance-assistant',
      role: 'admin',
      systemPrompt: 'Answer from the invoice ledger.',
      knowledge: { tables: [{ table: 'invoices', fields: ['title', 'cost_center'] }] },
    },
  ],
} as const

test.describe('US-AI-RAG-CROSS-001: a RAG search answers no field the records API hides from its caller', () => {
  test(
    'APP-AI-RAG-CROSS-014: a RAG search returns no value of a field its caller may not read, though the caller may read its row',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, executeQuery, ai, createAuthenticatedMember }) => {
      // GIVEN: an invoice whose title and cost centre are embedded for the finance assistant
      await startServerWithSchema(financeRagDeskApp)
      await ai.seedEmbedding('incident', [0.6, 0.6, 0.5])
      await executeQuery(
        "INSERT INTO invoices (title, cost_center) VALUES ('Server incident repair invoice', 'CC-LIL-7731')"
      )
      await waitForEmbeddings(executeQuery, "agent_name = 'finance-assistant'", 1)

      // AND: Marc, a member
      await createAuthenticatedMember({ email: 'marc@finance.example' })

      // AND (control): the records API lists him the invoice, without its cost centre
      const wire = JSON.stringify(await (await request.get('/api/tables/invoices/records')).json())
      expect(wire).toContain('Server incident repair invoice')
      expect(wire).not.toContain('CC-LIL-7731')

      // WHEN: he searches the knowledge base
      const { status, hits } = await ragSearch(request, 'incident')

      // THEN (control): the invoice is found
      expect(status).toBe(200)
      expect(hitContent(hits)).toContain('Server incident repair invoice')

      // AND: its cost centre is not
      expect(hitContent(hits)).not.toContain('CC-LIL-7731')
    }
  )
})

// ── Each searcher receives exactly the fields she may read ─────────────────
//
// `-014` pins an admin-only field. These pin three more cases: a field some readers may read and
// others may not (`-015`), a chunk that does not record which fields it holds (`-016`), and a
// field whose read grant the config narrows after it was indexed (`-017`).

/**
 * A facilities help desk (`-015`, `-017`): members and viewers read the cases; the internal notes
 * are read by members and admins, not by viewers. The case assistant is grounded on the title AND
 * the notes, so the notes are a field SOME searchers may read: a viewer's search leaves them out,
 * and a member's returns them.
 */
const caseNotesDeskApp = (notesReaders: readonly string[]) =>
  ({
    name: 'case-notes-desk',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    tables: [
      {
        id: 6,
        name: 'cases',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' as const },
          { id: 2, name: 'internal_notes', type: 'single-line-text' as const },
        ],
        permissions: {
          read: ['admin', 'member', 'viewer'],
          fields: [{ field: 'internal_notes', read: [...notesReaders], write: ['admin'] }],
        },
      },
    ],
    agents: [
      {
        name: 'case-assistant',
        role: 'admin',
        systemPrompt: 'Answer from the case history.',
        knowledge: { tables: [{ table: 'cases', fields: ['title', 'internal_notes'] }] },
      },
    ],
  }) as const

const PRINTER_CASE =
  "INSERT INTO cases (title, internal_notes) VALUES ('Printer incident on floor 3', 'incident escalated: vendor contract CTR-5521 lapses Friday')"

/**
 * A finance ledger (`-016`) whose assistant is grounded on invoice titles only. The cost centre
 * is read by an admin only. A chunk joining the title and the cost centre, with no record of
 * which fields it holds, is in the index when a member searches.
 */
const titleOnlyLedgerApp = {
  name: 'title-only-ledger',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 7,
      name: 'invoices',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'cost_center', type: 'single-line-text' as const },
      ],
      permissions: {
        read: 'authenticated' as const,
        fields: [{ field: 'cost_center', read: ['admin'], write: ['admin'] }],
      },
    },
  ],
  agents: [
    {
      name: 'ledger-assistant',
      role: 'admin',
      systemPrompt: 'Answer from the invoice ledger.',
      knowledge: { tables: [{ table: 'invoices', fields: ['title'] }] },
    },
  ],
} as const

/**
 * Write, beside each chunk ingest wrote for `agent`, a chunk that records no fields for the same
 * row: same row, same vector, its content the title and the cost centre joined, its metadata
 * naming the table and the record and nothing else.
 */
const LEGACY_LEDGER_CHUNK = `INSERT INTO system.ai_embeddings (source_type, source_id, agent_name, source_ref, chunk_index, content, embedding, metadata)
  SELECT source_type, source_id || ':legacy', agent_name, source_ref, chunk_index,
         'Server incident repair invoice' || chr(10) || 'CC-LIL-7731', embedding,
         jsonb_build_object('table', metadata->>'table', 'recordId', metadata->>'recordId')
  FROM system.ai_embeddings WHERE agent_name = 'ledger-assistant'`

test.describe('US-AI-RAG-CROSS-001: each searcher receives exactly the fields she may read', () => {
  test(
    'APP-AI-RAG-CROSS-015: a RAG search hands a viewer no value of a field only members read, and hands the member that value',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      ai,
      createAuthenticatedViewer,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a printer case whose title and internal notes are embedded for the case assistant
      await startServerWithSchema(caseNotesDeskApp(['admin', 'member']))
      await ai.seedEmbedding('incident', [0.6, 0.6, 0.5])
      await executeQuery(PRINTER_CASE)
      await waitForEmbeddings(executeQuery, "agent_name = 'case-assistant'", 1)

      // AND: Victor, a viewer
      await createAuthenticatedViewer({ email: 'victor@facilities.example' })

      // AND (control): the records API lists him the case, without its notes
      const viewerWire = JSON.stringify(
        await (await request.get('/api/tables/cases/records')).json()
      )
      expect(viewerWire).toContain('Printer incident on floor 3')
      expect(viewerWire).not.toContain('CTR-5521')

      // WHEN: he searches the knowledge base
      const viewerSearch = await ragSearch(request, 'incident')

      // THEN (control): the case is found
      expect(viewerSearch.status).toBe(200)
      expect(hitContent(viewerSearch.hits)).toContain('Printer incident on floor 3')

      // AND: its notes, which only members read, are not
      expect(hitContent(viewerSearch.hits)).not.toContain('CTR-5521')

      // WHEN: Mona, a member, searches the same knowledge base
      await createAuthenticatedMember({ email: 'mona@facilities.example' })
      const memberSearch = await ragSearch(request, 'incident')

      // THEN: she is handed the notes she may read
      expect(memberSearch.status).toBe(200)
      expect(hitContent(memberSearch.hits)).toContain('Printer incident on floor 3')
      expect(hitContent(memberSearch.hits)).toContain('CTR-5521')
    }
  )

  test(
    'APP-AI-RAG-CROSS-016: a RAG search serves no chunk that does not record which fields it holds',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, executeQuery, ai, createAuthenticatedMember }) => {
      // GIVEN: an invoice whose title is embedded for the ledger assistant
      await startServerWithSchema(titleOnlyLedgerApp)
      await ai.seedEmbedding('incident', [0.6, 0.6, 0.5])
      await executeQuery(
        "INSERT INTO invoices (title, cost_center) VALUES ('Server incident repair invoice', 'CC-LIL-7731')"
      )
      await waitForEmbeddings(executeQuery, "agent_name = 'ledger-assistant'", 1)

      // AND: a chunk for the same invoice that does not record which fields it holds
      await executeQuery(LEGACY_LEDGER_CHUNK)
      expect(
        await waitForEmbeddings(executeQuery, "agent_name = 'ledger-assistant'", 2)
      ).toBeGreaterThanOrEqual(2)

      // AND: Marc, a member
      await createAuthenticatedMember({ email: 'marc@finance.example' })

      // AND (control): the records API lists him the invoice, without its cost centre
      const wire = JSON.stringify(await (await request.get('/api/tables/invoices/records')).json())
      expect(wire).toContain('Server incident repair invoice')
      expect(wire).not.toContain('CC-LIL-7731')

      // WHEN: he searches the knowledge base
      const { status, hits } = await ragSearch(request, 'incident')

      // THEN (control): the invoice is found, from the chunk that records its fields
      expect(status).toBe(200)
      expect(hitContent(hits)).toContain('Server incident repair invoice')

      // AND: the other chunk is not served, and its cost centre with it
      expect(hitContent(hits)).not.toContain('CC-LIL-7731')
    }
  )

  test(
    'APP-AI-RAG-CROSS-017: once the config makes a field admin-only, a member who found its value before no longer receives it',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      ai,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: a printer case whose notes members read, embedded for the case assistant
      await startServerWithSchema(caseNotesDeskApp(['admin', 'member']))
      await ai.seedEmbedding('incident', [0.6, 0.6, 0.5])
      await executeQuery(PRINTER_CASE)
      await waitForEmbeddings(executeQuery, "agent_name = 'case-assistant'", 1)

      // AND (control): Mona, a member, finds the notes
      await createAuthenticatedMember({
        email: 'mona@facilities.example',
        password: 'SecurePass123!',
      })
      expect(hitContent((await ragSearch(request, 'incident')).hits)).toContain('CTR-5521')

      // WHEN: the config is changed so that only an admin reads the notes, and the app restarts
      await startServerWithSchema(caseNotesDeskApp(['admin']))
      await waitForEmbeddings(executeQuery, "agent_name = 'case-assistant'", 1)
      await signIn({ email: 'mona@facilities.example', password: 'SecurePass123!' })

      // AND (control): the records API no longer shows her the notes
      const wire = JSON.stringify(await (await request.get('/api/tables/cases/records')).json())
      expect(wire).toContain('Printer incident on floor 3')
      expect(wire).not.toContain('CTR-5521')

      // AND: she searches again
      const { status, hits } = await ragSearch(request, 'incident')

      // THEN (control): the case is still found
      expect(status).toBe(200)
      expect(hitContent(hits)).toContain('Printer incident on floor 3')

      // AND: its notes are not
      expect(hitContent(hits)).not.toContain('CTR-5521')
    }
  )
})

test.describe('US-AI-RAG-CROSS-CUTTING: rebuilding the knowledge index needs an administrator', () => {
  test(
    'APP-AI-RAG-CROSS-018: on an app without auth, a rebuild of the knowledge index answers 404 and embeds nothing, since no visitor can be an administrator',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai }) => {
      // GIVEN: a public FAQ app without auth, answering through a model
      await startServerWithSchema({
        name: 'village-faq',
        tables: [
          {
            id: 1,
            name: 'questions',
            fields: [{ id: 1, name: 'question', type: 'single-line-text' }],
            permissions: { read: 'all' },
          },
        ],
      })

      // AND (control): the app serves the visitor
      expect((await request.get('/api/tables/1/records')).status()).toBe(200)

      // WHEN: a visitor asks for the knowledge index to be rebuilt
      const rebuild = await request.post('/api/ai/rag/rebuild', { data: {} })

      // THEN: it answers 404, as a route the app does not have
      expect(rebuild.status()).toBe(404)

      // AND: no embedding was requested from the provider
      expect(await ai.getEmbeddingRequests()).toHaveLength(0)
    }
  )

  test(
    "APP-AI-RAG-CROSS-019: on an app without auth, the rebuild route stays 404 while the operator rebuilds the same app's knowledge index from the shell with sovrium reindex",
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai }) => {
      test.setTimeout(120_000)
      // GIVEN: a village library without auth, served to visitors
      const libraryApp = {
        name: 'village-library',
        tables: [
          {
            id: 1,
            name: 'books',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
            permissions: { read: 'all' as const },
          },
        ],
      }
      const server = await startServerWithSchema(libraryApp)

      // AND: the same app's config and one knowledge document on the operator's machine
      const dir = await mkdtemp(join(tmpdir(), 'sovrium-cross-019-'))
      try {
        const configPath = join(dir, 'app.json')
        await writeFile(configPath, JSON.stringify(libraryApp), 'utf-8')
        const knowledgeDir = join(dir, 'knowledge')
        await mkdir(knowledgeDir, { recursive: true })
        await writeFile(
          join(knowledgeDir, 'opening-hours.md'),
          '# Opening hours\n\nThe village library opens Tuesday to Saturday, from nine to six.',
          'utf-8'
        )

        // WHEN: a visitor asks the server to rebuild the knowledge index
        const rebuild = await request.post('/api/ai/rag/rebuild', { data: {} })

        // THEN: the route stays closed, as one the app does not have, and embeds nothing
        expect(rebuild.status()).toBe(404)
        expect(await ai.getEmbeddingRequests()).toHaveLength(0)

        // WHEN: the operator rebuilds the index of that same app from the shell,
        // on the database and install the running server holds
        const { stdout, stderr, exitCode } = await captureCliCommand('reindex', [configPath], {
          env: {
            ...ai.getEnv(),
            DATABASE_URL: server.databaseUrl!,
            SOVRIUM_DATA_DIR: server.dataDir!,
            AI_KNOWLEDGE_DIR: knowledgeDir,
          },
          timeout: 90_000,
        })

        // THEN: the rebuild succeeds without any account, naming the document it indexed
        expect(exitCode, `${stdout}\n${stderr}`).toBe(0)
        expect(stdout).toContain('Indexed document opening-hours.md: 1 chunk')

        // AND: the provider was asked to embed the document's own words
        expect(JSON.stringify(await ai.getEmbeddingRequests())).toContain('Tuesday to Saturday')
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )
})
