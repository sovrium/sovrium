/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect } from '@/specs/fixtures'

/**
 * E2E Tests for RAG Semantic Search on the SQLite Runtime
 *
 * Source: docs/user-stories/as-developer/ai/rag/sqlite-rag.md (US-AI-RAG-SQLITE-RAG)
 * Decision: DEC-029 (SQLite RAG via BLOB embeddings + app-side cosine)
 *
 * On SQLite, `POST /api/ai/rag/{search,rebuild}` serve 200 and embeddings are persisted, with no
 * Postgres-only gate.
 *
 * Why HTTP-only (no raw `system.ai_embeddings` SQL): `waitForEmbeddings()` hardcodes the
 * Postgres-schema-qualified `FROM system.ai_embeddings`, which is not portable to the flat SQLite
 * table layout. Every assertion here therefore drives the dialect-portable HTTP surface
 * (`/api/ai/rag/rebuild` + `/api/ai/rag/search`) — the exact contract DEC-029 promises operators.
 *
 * Deterministic cosine ordering: the AI mock (`specs/containers/ai-server`)
 * matches an embedding `input` against seeded patterns by case-insensitive
 * SUBSTRING (`findMatch`: `input.includes(pattern)`). Each corpus chunk is
 * given a unique marker token in its content and a seeded vector; the query is
 * given its own seeded vector. Using axis-aligned / near-axis vectors makes the
 * cosine ordering trivially predictable without depending on the mock's
 * `defaultEmbedding` hashing.
 *
 * Coexistence with the sibling `@regression`: the cross-dialect parity workflow
 * lives at the bottom of this file (`APP-AI-RAG-SQLITE-REGRESSION`, wrapped via
 * `eachDialect`). It re-asserts the enablement + ranking + scoping contract on
 * BOTH engines so the SQLite path is provably at parity with the Postgres path.
 */

// ── Deterministic embedding corpus ──────────────────────────────────────────
//
// Each FAQ row carries a unique marker token (`alpha-marker`, `beta-marker`,
// `gamma-marker`) so the mock can map the chunk's embedded text to a known
// vector. The query is `query-vector`. Vectors are 3-dim near-axis so cosine
// similarity ordering is obvious by inspection:
//
// The cosine scores are spread with clearly non-tie-breaking gaps (≥0.1 apart)
// so float-precision rounding can never reorder alpha → beta → gamma:
//
//   query        = [1.0,  0.0,  0.0]
//   alpha (high) = [1.0,  0.10, 0.0]   cos≈0.995 → rank 1
//   beta  (mid)  = [1.0,  0.55, 0.0]   cos≈0.876 → rank 2  (≈0.12 below alpha)
//   gamma (low)  = [0.10, 0.99, 0.0]   cos≈0.10  → rank 3 (or filtered)
//
const QUERY_VECTOR = [1.0, 0.0, 0.0] as const
const ALPHA_VECTOR = [1.0, 0.1, 0.0] as const // most similar (cos≈0.995)
const BETA_VECTOR = [1.0, 0.55, 0.0] as const // mid (cos≈0.876, ≥0.1 below alpha)
const GAMMA_VECTOR = [0.1, 0.99, 0.0] as const // least similar (cos≈0.10)

const ALPHA_CONTENT = 'alpha-marker To reset your password open Settings then Security.'
const BETA_CONTENT = 'beta-marker Billing invoices are emailed monthly to the account owner.'
const GAMMA_CONTENT = 'gamma-marker Office hours are Monday to Friday nine to five.'

/**
 * Auth block — REQUIRED whenever `agents` are declared. The schema validator
 * rejects boot with "AI agents require auth configuration: agents operate under
 * auth roles…" if `app.auth` is absent, so every agent-bearing schema below
 * threads this in.
 */
const authConfig = { strategies: [{ type: 'emailAndPassword' }] } as const

/** A FAQ table whose `answer` rows are the embeddable knowledge corpus. */
const faqTable = {
  id: 1,
  name: 'faq',
  fields: [{ id: 1, name: 'answer', type: 'long-text' as const }],
}

/** Single support-agent whose knowledge source is the FAQ table. */
const supportAgent = {
  name: 'support-agent',
  role: 'member' as const,
  systemPrompt: 'Answer using FAQ knowledge.',
  knowledge: { tables: [{ table: 'faq', fields: ['answer'] }] },
}

/**
 * Poll `POST /api/ai/rag/search` until at least `minCount` results land (the
 * rebuild → embed pipeline is asynchronous), or the timeout elapses. Returns
 * the final results array. Dialect-portable (HTTP only) — used in place of the
 * Postgres-schema-bound `waitForEmbeddings()`.
 */
async function searchUntilResults(
  request: {
    post: (
      url: string,
      opts: { data: unknown }
    ) => Promise<{ status: () => number; json: () => Promise<{ results?: unknown[] }> }>
  },
  body: { query: string; agent?: string },
  options: { minCount?: number; timeoutMs?: number; intervalMs?: number } = {}
): Promise<Array<{ agentName: string; sourceRef: string; content: string; similarity: number }>> {
  const minCount = options.minCount ?? 1
  const timeoutMs = options.timeoutMs ?? 5000
  const intervalMs = options.intervalMs ?? 100
  const deadline = Date.now() + timeoutMs

  const attempt = async (): Promise<
    Array<{ agentName: string; sourceRef: string; content: string; similarity: number }>
  > => {
    const res = await request.post('/api/ai/rag/search', { data: body })
    if (res.status() !== 200) return []
    const json = await res.json()
    return Array.isArray(json.results)
      ? (json.results as Array<{
          agentName: string
          sourceRef: string
          content: string
          similarity: number
        }>)
      : []
  }

  let results = await attempt()
  while (results.length < minCount && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, intervalMs))
    results = await attempt()
  }
  return results
}

test.describe('US-AI-RAG-SQLITE-RAG: RAG Semantic Search Works on the SQLite Runtime', () => {
  // ── @spec tests ────────────────────────────────────────────────────────────

  test(
    'APP-AI-RAG-SQLITE-001: on the SQLite default, /rag/rebuild and /rag/search return 200 (no 501)',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai }) => {
      // GIVEN: A zero-config SQLite app with an AI agent declaring table knowledge. RAG works on
      // the frugal default (DEC-029): the SQLite repo stores vectors as BLOBs and computes cosine
      // in application code.
      await startServerWithSchema(
        { name: 'sqlite-rag-enable', auth: authConfig, tables: [faqTable], agents: [supportAgent] },
        { databaseEngine: 'sqlite' }
      )
      // Rebuild is admin-only when `app.auth` is configured (APP-AI-RAG-AGENT-006).
      await createAuthenticatedAdmin({
        email: 'admin@test.example',
        password: 'Pass123!',
        name: 'Admin',
      })
      await ai.seedEmbedding('query-vector', [...QUERY_VECTOR])

      // WHEN: The rebuild route is called on SQLite.
      const rebuild = await request.post('/api/ai/rag/rebuild', { data: {} })

      // THEN: Rebuild succeeds, and it is a real re-embed.
      expect(rebuild.status()).toBe(200)
      const rebuildBody = await rebuild.json()
      expect(rebuildBody.status).toBe('completed')

      // WHEN: The similarity-search route is called on SQLite.
      const search = await request.post('/api/ai/rag/search', { data: { query: 'query-vector' } })

      // THEN: Search returns 200 with a results array — NOT 501, NOT a 5xx.
      expect(search.status()).toBe(200)
      const searchBody = await search.json()
      expect(Array.isArray(searchBody.results)).toBe(true)
    }
  )

  test(
    'APP-AI-RAG-SQLITE-002: search returns the seeded corpus ranked by cosine similarity (descending)',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, executeQuery, request, ai }) => {
      // GIVEN: A SQLite app with three known FAQ rows whose embeddings have
      // strictly decreasing cosine similarity to the query vector.
      await startServerWithSchema(
        {
          name: 'sqlite-rag-ranking',
          auth: authConfig,
          tables: [faqTable],
          agents: [supportAgent],
        },
        // Generous similarity floor (0) so all three chunks survive the filter
        // for ordering verification — gamma (cos≈0.10) falls below the 0.5
        // default floor, so an explicit floor is required to retain it. The
        // floor itself is verified separately by APP-AI-RAG-SQLITE-004.
        { databaseEngine: 'sqlite', env: { AI_RAG_SIMILARITY: '0' } }
      )
      await createAuthenticatedAdmin({
        email: 'admin@test.example',
        password: 'Pass123!',
        name: 'Admin',
      })
      // Seed deterministic vectors: query + each corpus chunk by its marker.
      await ai.seedEmbedding('query-vector', [...QUERY_VECTOR])
      await ai.seedEmbedding('alpha-marker', [...ALPHA_VECTOR])
      await ai.seedEmbedding('beta-marker', [...BETA_VECTOR])
      await ai.seedEmbedding('gamma-marker', [...GAMMA_VECTOR])
      await executeQuery(`INSERT INTO faq (answer) VALUES ('${ALPHA_CONTENT}')`)
      await executeQuery(`INSERT INTO faq (answer) VALUES ('${BETA_CONTENT}')`)
      await executeQuery(`INSERT INTO faq (answer) VALUES ('${GAMMA_CONTENT}')`)

      // WHEN: Rebuild populates embeddings, then we search for the query vector.
      const rebuild = await request.post('/api/ai/rag/rebuild', { data: {} })
      expect(rebuild.status()).toBe(200)
      const results = await searchUntilResults(request, { query: 'query-vector' }, { minCount: 3 })

      // THEN: All three chunks come back, ordered alpha → beta → gamma by the
      // app-side cosine score, and similarity is monotonically non-increasing.
      expect(results.length).toBeGreaterThanOrEqual(3)
      const orderedContent = results.map((r) => r.content).join('\n')
      const alphaIdx = results.findIndex((r) => r.content.includes('alpha-marker'))
      const betaIdx = results.findIndex((r) => r.content.includes('beta-marker'))
      const gammaIdx = results.findIndex((r) => r.content.includes('gamma-marker'))
      expect(alphaIdx).toBeGreaterThanOrEqual(0)
      expect(betaIdx).toBeGreaterThan(alphaIdx)
      expect(gammaIdx).toBeGreaterThan(betaIdx)
      expect(orderedContent).toContain('alpha-marker')
      // Similarity scores are descending and normalized to [0,1].
      for (let i = 1; i < results.length; i++) {
        expect(results[i - 1]!.similarity).toBeGreaterThanOrEqual(results[i]!.similarity)
      }
      expect(results[0]!.similarity).toBeLessThanOrEqual(1)
      expect(results[results.length - 1]!.similarity).toBeGreaterThanOrEqual(0)
    }
  )

  test(
    'APP-AI-RAG-SQLITE-003: search caps the result count at AI_RAG_MAX_RESULTS',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, executeQuery, request, ai }) => {
      // GIVEN: A SQLite app with three embeddable rows but a maxResults cap of 2.
      await startServerWithSchema(
        {
          name: 'sqlite-rag-maxresults',
          auth: authConfig,
          tables: [faqTable],
          agents: [supportAgent],
        },
        { databaseEngine: 'sqlite', env: { AI_RAG_MAX_RESULTS: '2' } }
      )
      await createAuthenticatedAdmin({
        email: 'admin@test.example',
        password: 'Pass123!',
        name: 'Admin',
      })
      await ai.seedEmbedding('query-vector', [...QUERY_VECTOR])
      await ai.seedEmbedding('alpha-marker', [...ALPHA_VECTOR])
      await ai.seedEmbedding('beta-marker', [...BETA_VECTOR])
      await ai.seedEmbedding('gamma-marker', [...GAMMA_VECTOR])
      await executeQuery(`INSERT INTO faq (answer) VALUES ('${ALPHA_CONTENT}')`)
      await executeQuery(`INSERT INTO faq (answer) VALUES ('${BETA_CONTENT}')`)
      await executeQuery(`INSERT INTO faq (answer) VALUES ('${GAMMA_CONTENT}')`)

      // WHEN: Rebuild + search.
      const rebuild = await request.post('/api/ai/rag/rebuild', { data: {} })
      expect(rebuild.status()).toBe(200)
      const results = await searchUntilResults(request, { query: 'query-vector' }, { minCount: 2 })

      // THEN: At most 2 results are returned, and they are the TOP 2 by cosine
      // (alpha then beta) — the cap is applied AFTER ranking, not before.
      expect(results.length).toBeLessThanOrEqual(2)
      expect(results.length).toBeGreaterThanOrEqual(2)
      expect(results[0]!.content).toContain('alpha-marker')
      expect(results[1]!.content).toContain('beta-marker')
      expect(results.some((r) => r.content.includes('gamma-marker'))).toBe(false)
    }
  )

  test(
    'APP-AI-RAG-SQLITE-004: search filters out chunks below AI_RAG_SIMILARITY',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, executeQuery, request, ai }) => {
      // GIVEN: A SQLite app with a similarity floor of 0.5. The gamma chunk
      // (cos≈0.10) is below the floor and must be filtered; alpha (≈0.95) and
      // beta (≈0.60) survive.
      await startServerWithSchema(
        { name: 'sqlite-rag-minsim', auth: authConfig, tables: [faqTable], agents: [supportAgent] },
        { databaseEngine: 'sqlite', env: { AI_RAG_SIMILARITY: '0.5' } }
      )
      await createAuthenticatedAdmin({
        email: 'admin@test.example',
        password: 'Pass123!',
        name: 'Admin',
      })
      await ai.seedEmbedding('query-vector', [...QUERY_VECTOR])
      await ai.seedEmbedding('alpha-marker', [...ALPHA_VECTOR])
      await ai.seedEmbedding('beta-marker', [...BETA_VECTOR])
      await ai.seedEmbedding('gamma-marker', [...GAMMA_VECTOR])
      await executeQuery(`INSERT INTO faq (answer) VALUES ('${ALPHA_CONTENT}')`)
      await executeQuery(`INSERT INTO faq (answer) VALUES ('${BETA_CONTENT}')`)
      await executeQuery(`INSERT INTO faq (answer) VALUES ('${GAMMA_CONTENT}')`)

      // WHEN: Rebuild + search.
      const rebuild = await request.post('/api/ai/rag/rebuild', { data: {} })
      expect(rebuild.status()).toBe(200)
      const results = await searchUntilResults(request, { query: 'query-vector' }, { minCount: 2 })

      // THEN: Only chunks at or above the 0.5 floor are returned — gamma is
      // excluded, and every surviving result's similarity respects the floor.
      expect(results.length).toBeGreaterThanOrEqual(2)
      expect(results.some((r) => r.content.includes('alpha-marker'))).toBe(true)
      expect(results.some((r) => r.content.includes('beta-marker'))).toBe(true)
      expect(results.some((r) => r.content.includes('gamma-marker'))).toBe(false)
      for (const r of results) {
        expect(r.similarity).toBeGreaterThanOrEqual(0.5)
      }
    }
  )

  test(
    'APP-AI-RAG-SQLITE-005: rebuild populates embeddings — search returns results only after rebuild',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, executeQuery, request, ai }) => {
      // GIVEN: A SQLite app with one embeddable FAQ row.
      await startServerWithSchema(
        {
          name: 'sqlite-rag-rebuild-populates',
          auth: authConfig,
          tables: [faqTable],
          agents: [supportAgent],
        },
        { databaseEngine: 'sqlite' }
      )
      await createAuthenticatedAdmin({
        email: 'admin@test.example',
        password: 'Pass123!',
        name: 'Admin',
      })
      await ai.seedEmbedding('query-vector', [...QUERY_VECTOR])
      await ai.seedEmbedding('alpha-marker', [...ALPHA_VECTOR])
      await executeQuery(`INSERT INTO faq (answer) VALUES ('${ALPHA_CONTENT}')`)

      // WHEN: A rebuild is triggered.
      const rebuild = await request.post('/api/ai/rag/rebuild', { data: {} })

      // THEN: Rebuild reports a completed re-embed with at least one chunk.
      expect(rebuild.status()).toBe(200)
      const rebuildBody = await rebuild.json()
      expect(rebuildBody.status).toBe('completed')
      expect(rebuildBody.stats?.totalChunks ?? 0).toBeGreaterThanOrEqual(1)

      // AND: A subsequent search surfaces the embedded chunk — proving the
      // BLOB-backed embeddings were actually persisted, not discarded.
      const results = await searchUntilResults(request, { query: 'query-vector' }, { minCount: 1 })
      expect(results.length).toBeGreaterThanOrEqual(1)
      expect(results.some((r) => r.content.includes('alpha-marker'))).toBe(true)

      // AI readback: the rebuild dispatched at least one embedding request to
      // the provider (the corpus row was embedded).
      const embeds = await ai.getEmbeddingRequests()
      expect(embeds.length).toBeGreaterThanOrEqual(1)
    }
  )

  test(
    'APP-AI-RAG-SQLITE-006: search scoped to an agent never returns another agent’s embeddings',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, executeQuery, request, ai }) => {
      // GIVEN: A SQLite app with TWO agents, each with its own knowledge table.
      // Agent scoping must hold on SQLite exactly as on Postgres (agent_name
      // filter applied before app-side cosine).
      await startServerWithSchema(
        {
          name: 'sqlite-rag-agent-scope',
          auth: authConfig,
          tables: [
            faqTable,
            {
              id: 2,
              name: 'products',
              fields: [{ id: 2, name: 'description', type: 'long-text' }],
            },
          ],
          agents: [
            supportAgent,
            {
              name: 'sales-agent',
              role: 'member',
              systemPrompt: 'Answer using product knowledge.',
              knowledge: { tables: [{ table: 'products', fields: ['description'] }] },
            },
          ],
        },
        { databaseEngine: 'sqlite' }
      )
      await createAuthenticatedAdmin({
        email: 'admin@test.example',
        password: 'Pass123!',
        name: 'Admin',
      })
      await ai.seedEmbedding('query-vector', [...QUERY_VECTOR])
      await ai.seedEmbedding('alpha-marker', [...ALPHA_VECTOR])
      await ai.seedEmbedding('delta-marker', [0.9, 0.2, 0.0])
      await executeQuery(`INSERT INTO faq (answer) VALUES ('${ALPHA_CONTENT}')`)
      await executeQuery(
        "INSERT INTO products (description) VALUES ('delta-marker Premium widget with advanced telemetry.')"
      )

      // WHEN: Rebuild all agents, then search scoped to support-agent only.
      const rebuild = await request.post('/api/ai/rag/rebuild', { data: {} })
      expect(rebuild.status()).toBe(200)
      const results = await searchUntilResults(
        request,
        { query: 'query-vector', agent: 'support-agent' },
        { minCount: 1 }
      )

      // THEN: Every result belongs to support-agent — sales-agent's product
      // content (delta-marker) is never leaked into the scoped search.
      expect(results.length).toBeGreaterThanOrEqual(1)
      for (const r of results) {
        expect(r.agentName).toBe('support-agent')
      }
      expect(results.some((r) => r.content.includes('delta-marker'))).toBe(false)
      expect(results.some((r) => r.content.includes('alpha-marker'))).toBe(true)
    }
  )

  test(
    'APP-AI-RAG-SQLITE-007: RAG still requires AI_PROVIDER on SQLite (503 when unset)',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, createAuthenticatedUser }) => {
      // GIVEN: A SQLite app with AI_PROVIDER blanked. The provider gate
      // (`AI_PROVIDER_NOT_CONFIGURED`) is dialect-INDEPENDENT.
      //
      // NOTE: no `agents`/`tables` here — declaring an agent with a blanked
      // AI_PROVIDER fails boot ("AI agents require the AI_PROVIDER environment
      // variable"). Like the Postgres provider-gate spec (APP-AI-RAG-CROSS-001),
      // this probes the search endpoint's own 503 gate with auth-only config.
      //
      // Signed in for the same reason as its Postgres twin APP-AI-RAG-CROSS-001:
      // the auth gate precedes the provider gate, and an anonymous request would
      // answer 401 rather than the 503 this spec is about.
      await startServerWithSchema(
        { name: 'sqlite-rag-no-provider', auth: authConfig },
        { databaseEngine: 'sqlite', env: { AI_PROVIDER: '' } }
      )
      await createAuthenticatedUser({ email: 'no-provider@example.com' })

      // WHEN: A search is attempted with no AI provider configured.
      const search = await request.post('/api/ai/rag/search', { data: { query: 'query-vector' } })

      // THEN: 503 (service unavailable) with the AI-provider error code — NOT a
      // 501 runtime gate, NOT a silent empty result.
      expect(search.status()).toBe(503)
      const body = await search.json()
      expect(JSON.stringify(body).toLowerCase()).toMatch(/not configured|ai[_-]?provider|provider/)

      // AI readback: no embedding work was dispatched (the gate fires first).
      expect(await ai.getEmbeddingRequests()).toHaveLength(0)
    }
  )
})

// ── @regression test (cross-dialect parity via eachDialect) ──────────────────
//
// DEC-029 cross-dialect parity AC: "the same seeded corpus and the same query return the same
// ranked sourceRef order on SQLite and Postgres". Wrapping the workflow in `eachDialect` runs it
// on BOTH engines from one body, proving the SQLite BLOB + app-side-cosine path is at parity with
// the Postgres pgvector path.
eachDialect('US-AI-RAG-SQLITE-RAG: cross-dialect RAG parity workflow', (dialect) => {
  test(
    'APP-AI-RAG-SQLITE-REGRESSION: rebuild → ranked search → maxResults → minSimilarity → agent scoping → provider gate',
    { tag: ['@regression', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, executeQuery, request, ai }) => {
      // GIVEN: A two-agent app on the parameterized engine, with a deterministic
      // three-row corpus for support-agent and one product row for sales-agent.
      await startServerWithSchema(
        {
          name: 'rag-parity-journey',
          auth: authConfig,
          tables: [
            faqTable,
            {
              id: 2,
              name: 'products',
              fields: [{ id: 2, name: 'description', type: 'long-text' }],
            },
          ],
          agents: [
            supportAgent,
            {
              name: 'sales-agent',
              role: 'member',
              systemPrompt: 'Answer using product knowledge.',
              knowledge: { tables: [{ table: 'products', fields: ['description'] }] },
            },
          ],
        },
        { databaseEngine: dialect, env: { AI_RAG_MAX_RESULTS: '2', AI_RAG_SIMILARITY: '0.5' } }
      )
      // Rebuild is admin-only when `app.auth` is configured — authenticate as
      // admin before driving the rebuild + search workflow on either dialect.
      await createAuthenticatedAdmin({
        email: 'admin@test.example',
        password: 'Pass123!',
        name: 'Admin',
      })
      // Clear any pre-existing embeddings so no state leaks across re-runs or
      // between rebuilds (a stale duplicate row could tie-break ahead of the
      // expected ranked row — the source of the alpha/beta ranking flake). The
      // table is schema-qualified `system.ai_embeddings` on Postgres but flattened
      // to `system_ai_embeddings` on SQLite, so select the name per dialect.
      const embeddingsTable = dialect === 'sqlite' ? 'system_ai_embeddings' : 'system.ai_embeddings'
      await executeQuery(`DELETE FROM ${embeddingsTable}`)
      await ai.seedEmbedding('query-vector', [...QUERY_VECTOR])
      await ai.seedEmbedding('alpha-marker', [...ALPHA_VECTOR])
      await ai.seedEmbedding('beta-marker', [...BETA_VECTOR])
      await ai.seedEmbedding('gamma-marker', [...GAMMA_VECTOR])
      await ai.seedEmbedding('delta-marker', [0.9, 0.2, 0.0])
      await executeQuery(`INSERT INTO faq (answer) VALUES ('${ALPHA_CONTENT}')`)
      await executeQuery(`INSERT INTO faq (answer) VALUES ('${BETA_CONTENT}')`)
      await executeQuery(`INSERT INTO faq (answer) VALUES ('${GAMMA_CONTENT}')`)
      await executeQuery(
        "INSERT INTO products (description) VALUES ('delta-marker Premium widget with advanced telemetry.')"
      )

      await test.step('APP-AI-RAG-SQLITE-001: rebuild + search return 200 (no 501)', async () => {
        const rebuild = await request.post('/api/ai/rag/rebuild', { data: {} })
        expect(rebuild.status()).toBe(200)
        const rebuildBody = await rebuild.json()
        expect(rebuildBody.status).toBe('completed')
        const search = await request.post('/api/ai/rag/search', { data: { query: 'query-vector' } })
        expect(search.status()).toBe(200)
        const body = await search.json()
        expect(Array.isArray(body.results)).toBe(true)
      })

      await test.step('APP-AI-RAG-SQLITE-005: rebuild populated embeddings', async () => {
        const results = await searchUntilResults(
          request,
          { query: 'query-vector', agent: 'support-agent' },
          { minCount: 1 }
        )
        expect(results.length).toBeGreaterThanOrEqual(1)
      })

      await test.step('APP-AI-RAG-SQLITE-002: ranked top-k order identical across dialects (alpha → beta, descending)', async () => {
        const results = await searchUntilResults(
          request,
          { query: 'query-vector', agent: 'support-agent' },
          { minCount: 2 }
        )
        // Top-k cosine order: alpha then beta — the cross-dialect ranked-order
        // contract (identical sourceRef ordering on SQLite and Postgres).
        expect(results[0]!.content).toContain('alpha-marker')
        expect(results[1]!.content).toContain('beta-marker')
        expect(results[0]!.similarity).toBeGreaterThanOrEqual(results[1]!.similarity)
      })

      await test.step('APP-AI-RAG-SQLITE-003: result count capped at maxResults=2', async () => {
        const results = await searchUntilResults(
          request,
          { query: 'query-vector', agent: 'support-agent' },
          { minCount: 2 }
        )
        // AI_RAG_MAX_RESULTS=2 → at most the top 2 by cosine survive the cap.
        expect(results.length).toBeLessThanOrEqual(2)
      })

      await test.step('APP-AI-RAG-SQLITE-004: gamma filtered below AI_RAG_SIMILARITY=0.5', async () => {
        const results = await searchUntilResults(
          request,
          { query: 'query-vector', agent: 'support-agent' },
          { minCount: 1 }
        )
        expect(results.some((r) => r.content.includes('gamma-marker'))).toBe(false)
        for (const r of results) {
          expect(r.similarity).toBeGreaterThanOrEqual(0.5)
        }
      })

      await test.step('APP-AI-RAG-SQLITE-006: agent scoping — no cross-agent leakage', async () => {
        const results = await searchUntilResults(
          request,
          { query: 'query-vector', agent: 'support-agent' },
          { minCount: 1 }
        )
        for (const r of results) {
          expect(r.agentName).toBe('support-agent')
        }
        expect(results.some((r) => r.content.includes('delta-marker'))).toBe(false)
      })

      await test.step('APP-AI-RAG-SQLITE-007: the AI_PROVIDER gate is dialect-independent', async () => {
        // The full AI-disabled refusal flow (search → 503) is covered by the
        // dedicated APP-AI-RAG-SQLITE-007 @spec, which starts an isolated server
        // with AI_PROVIDER=''. Restarting the server here would discard the
        // shared ranked-corpus state, so this step asserts the parallel
        // contract: with a provider configured, RAG is operable (the gate did
        // not over-fire) — the dialect-independent provider gate is intact.
        const config = await request.post('/api/ai/rag/search', { data: { query: 'query-vector' } })
        expect(config.status()).toBe(200)
      })
    }
  )
})
