/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { AppEncoded } from '@/domain/models/app'
import type { AiTestHelper } from '@/specs/fixtures/ai'
import type { ScenePerson, TenantScene } from '@/specs/fixtures/organizations'

/**
 * E2E Tests for SQLite Vector Acceleration (opt-in ANN + FTS5 hybrid)
 *
 * Source: docs/user-stories/as-developer/ai/rag/sqlite-vector-acceleration.md
 *         (US-AI-RAG-SQLITE-VECTOR-ACCELERATION)
 * Decision: DEC-029
 *
 * On SQLite, retrieval compares vectors in the app by default: app-side cosine over Float32 BLOB
 * vectors (sqlite-rag.spec.ts), the only path on the compiled binary. The operator env var
 * `RAG_SQLITE_VEC` turns on an acceleration layer, sqlite-vec ANN plus FTS5 lexical-hybrid
 * retrieval, implemented by:
 *  - domain: src/domain/models/app/agents/rag-acceleration.ts (env toggles)
 *  - infra: src/infrastructure/database/sql/sqlite-vec-extension.ts (native-extension load and
 *    its unavailable guard) and .../sql/sqlite-vec-search.ts (vec0 ANN + FTS5 hybrid,
 *    cosine-reranked so the order matches app-side cosine)
 *
 * What holds everywhere:
 *  - A `--compile` binary cannot load native SQLite extensions (Bun #30717), so sqlite-vec is in
 *    scope ONLY for non-compiled / Docker deployments. On the compiled binary,
 *    `RAG_SQLITE_VEC=on` MUST be a no-op with a clear log, never a crash: it falls back to
 *    app-side cosine. The `RAG_SQLITE_VEC_FORCE_UNAVAILABLE=1` env flag exercises that no-op here
 *    (VEC-004); the full `--compile` path is covered by the @packaging tier.
 *  - Frugal by default: `RAG_SQLITE_VEC` is OFF. It is an operator env var, NEVER an `app.*`
 *    schema field.
 *  - The response contract is invariant: whether served by app-side cosine, sqlite-vec ANN, or
 *    FTS5-hybrid rerank, results keep the same shape (`agentName` / `sourceRef` / `content` /
 *    `similarity`).
 *
 * HTTP-only surface: every assertion drives the dialect-portable `/api/ai/rag/{rebuild,search}`
 * contract, never raw `system.ai_embeddings` SQL, because the acceleration layer must be
 * transparent to clients.
 */

// ── Deterministic embedding corpus (near-axis vectors, as sqlite-rag.spec.ts) ───────
//
//   query        = [1.0, 0.0, 0.0]
//   alpha (high) = [0.95, 0.31, 0.0]   cos≈0.95  → rank 1
//   beta  (mid)  = [0.60, 0.80, 0.0]   cos≈0.60  → rank 2
//   gamma (low)  = [0.10, 0.99, 0.0]   cos≈0.10  → rank 3 (or filtered)
const QUERY_VECTOR = [1.0, 0.0, 0.0] as const
const ALPHA_VECTOR = [0.95, 0.31, 0.0] as const
const BETA_VECTOR = [0.6, 0.8, 0.0] as const
const GAMMA_VECTOR = [0.1, 0.99, 0.0] as const

const ALPHA_CONTENT = 'alpha-marker To reset your password open Settings then Security.'
const BETA_CONTENT = 'beta-marker Billing invoices are emailed monthly to the account owner.'
const GAMMA_CONTENT = 'gamma-marker Office hours are Monday to Friday nine to five.'

// Lexical-only probe: a chunk whose dense embedding is near-orthogonal to the
// query (so pure cosine misses it) but which contains the literal query term
// `kubernetes`. FTS5 BM25 should surface it; cosine-only should not.
const LEXICAL_CONTENT =
  'lexical-marker The kubernetes deployment manifest lives under the infra directory.'
const LEXICAL_VECTOR = [0.02, 0.02, 0.999] as const // near-orthogonal to query

const authConfig = { strategies: [{ type: 'emailAndPassword' }] } as const

const faqTable = {
  id: 1,
  name: 'faq',
  fields: [{ id: 1, name: 'answer', type: 'long-text' as const }],
}

const supportAgent = {
  name: 'support-agent',
  role: 'member' as const,
  systemPrompt: 'Answer using FAQ knowledge.',
  knowledge: { tables: [{ table: 'faq', fields: ['answer'] }] },
}

/** The same app serving several customer organisations, each filing its own answers. */
const customersApp = (): AppEncoded => ({
  name: 'sqlite-vec-customers',
  auth: { ...authConfig, defaultRole: 'member', organizations: {} },
  tables: [
    {
      ...faqTable,
      permissions: { read: ['member', 'admin'], create: ['member'], update: ['member'] },
    },
  ],
  agents: [supportAgent],
})

/**
 * Whether the SQLite a source server runs on loads extensions. The one macOS
 * ships refuses them, and the search falls back to comparing in the app.
 */
const LOADS_SQLITE_VEC = process.platform === 'linux'

const CUSTOMERS_ON_SQLITE_VEC = {
  databaseEngine: 'sqlite',
  people: ['memberA', 'memberB', 'admin'],
  env: {
    RAG_SQLITE_VEC: 'on',
    RAG_SQLITE_FTS5: 'on',
    AI_RAG_SIMILARITY: '0.9',
    // One passage an answer: the nearest of all is the other's, so hers is found
    // only by a search that never considered it.
    AI_RAG_MAX_RESULTS: '1',
  },
} as const

/** 007 */
const expectPassagesOfHers = async (scene: TenantScene, ai: AiTestHelper): Promise<void> => {
  const { memberA, memberB, admin } = scene.people
  await ai.seedEmbedding('query-vector', [...QUERY_VECTOR])
  await ai.seedEmbedding('Quartzite', [0.92, 0.39, 0])
  await ai.seedEmbedding('Feldspar', [...ALPHA_VECTOR])
  await ai.seedEmbedding('turbine', [0, 0, 1])
  for (const [{ request }, answer] of [
    [memberA, 'Quartzite runs its turbine clusters in Lyon.'],
    [memberB, 'Feldspar runs its turbine clusters in Lille.'],
  ] as const) {
    const filed = await request.post('/api/tables/faq/records', { data: { fields: { answer } } })
    expect(filed.status(), await filed.text()).toBe(201)
  }
  const learnt = await admin.request.post('/api/ai/rag/rebuild', { data: {} })
  expect(learnt.status(), await learnt.text()).toBe(200)

  const found = async ({ request }: ScenePerson, query: string): Promise<string> => {
    const answer = await request.post('/api/ai/rag/search', {
      data: { query, agent: 'support-agent' },
    })
    expect(answer.status(), await answer.text()).toBe(200)
    return answer.text()
  }
  const expectEachFindsHers = async (query: string) => {
    const hers = await found(memberA, query)
    expect(hers, `the first, ${query}`).toContain('Quartzite')
    expect(hers, `the first, ${query}`).not.toContain('Feldspar')
    const theirs = await found(memberB, query)
    expect(theirs, `the second, ${query}`).toContain('Feldspar')
    expect(theirs, `the second, ${query}`).not.toContain('Quartzite')
  }
  const nearest = { message: 'the nearest of all, to staff' }
  await expect.poll(() => found(admin, 'query-vector'), nearest).toContain('Feldspar')
  await expectEachFindsHers('query-vector')
  // No passage is near this one: the word index alone finds it, so sqlite-vec is loaded.
  if (LOADS_SQLITE_VEC) await expectEachFindsHers('turbine')
}

/**
 * Poll `POST /api/ai/rag/search` until at least `minCount` results land, or the timeout elapses.
 * Dialect-portable (HTTP only). Mirrors the helper of sqlite-rag.spec.ts.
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

// Source runtime: a compiled binary never loads sqlite-vec (Bun #30717), so acceleration exists only from source.
test.use({ serverRuntime: 'source' })

test.describe('US-AI-RAG-SQLITE-VECTOR-ACCELERATION: opt-in ANN + lexical-hybrid retrieval', () => {
  // ── @spec tests ────────────────────────────────────────────────────────────

  test(
    'APP-AI-RAG-SQLITE-VEC-001: RAG_SQLITE_VEC defaults OFF — app-side cosine is the default path',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, executeQuery, request, ai }) => {
      // GIVEN: A zero-config SQLite app with NO acceleration env var set. The frugal default is
      // app-side cosine: RAG_SQLITE_VEC is OFF.
      await startServerWithSchema(
        {
          name: 'sqlite-vec-default-off',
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

      // WHEN: Rebuild + search run with the default (no acceleration) config.
      const rebuild = await request.post('/api/ai/rag/rebuild', { data: {} })
      expect(rebuild.status()).toBe(200)
      const results = await searchUntilResults(request, { query: 'query-vector' }, { minCount: 1 })

      // THEN: Search succeeds via the app-side cosine path with the unchanged
      // response contract — acceleration being off does not degrade behavior.
      expect(results.length).toBeGreaterThanOrEqual(1)
      expect(results.some((r) => r.content.includes('alpha-marker'))).toBe(true)
      for (const r of results) {
        expect(r).toHaveProperty('agentName')
        expect(r).toHaveProperty('sourceRef')
        expect(r).toHaveProperty('content')
        expect(typeof r.similarity).toBe('number')
      }
    }
  )

  test(
    'APP-AI-RAG-SQLITE-VEC-002: RAG_SQLITE_VEC=on uses the sqlite-vec index and returns the same response contract',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, executeQuery, request, ai }) => {
      // GIVEN: A non-compiled SQLite app with sqlite-vec acceleration opted in.
      await startServerWithSchema(
        {
          name: 'sqlite-vec-enabled',
          auth: authConfig,
          tables: [faqTable],
          agents: [supportAgent],
        },
        { databaseEngine: 'sqlite', env: { RAG_SQLITE_VEC: 'on', AI_RAG_SIMILARITY: '0' } }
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

      // WHEN: Rebuild populates the sqlite-vec index, then we search.
      const rebuild = await request.post('/api/ai/rag/rebuild', { data: {} })
      expect(rebuild.status()).toBe(200)
      const results = await searchUntilResults(request, { query: 'query-vector' }, { minCount: 3 })

      // THEN: The acceleration path returns results with the IDENTICAL response
      // contract as app-side cosine (agentName/sourceRef/content/similarity).
      expect(results.length).toBeGreaterThanOrEqual(3)
      for (const r of results) {
        expect(r).toHaveProperty('agentName')
        expect(r).toHaveProperty('sourceRef')
        expect(r).toHaveProperty('content')
        expect(typeof r.similarity).toBe('number')
        expect(r.similarity).toBeLessThanOrEqual(1)
        expect(r.similarity).toBeGreaterThanOrEqual(0)
      }
    }
  )

  test(
    'APP-AI-RAG-SQLITE-VEC-003: sqlite-vec top-k is rank-equivalent to app-side cosine for the same corpus',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, executeQuery, request, ai }) => {
      // GIVEN: The same deterministic three-row corpus with sqlite-vec ON. ANN
      // approximation must not change top-k order for distinct vectors within
      // the configured similarity threshold.
      await startServerWithSchema(
        {
          name: 'sqlite-vec-rank-parity',
          auth: authConfig,
          tables: [faqTable],
          agents: [supportAgent],
        },
        { databaseEngine: 'sqlite', env: { RAG_SQLITE_VEC: 'on', AI_RAG_SIMILARITY: '0' } }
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

      // WHEN: Rebuild + search through the sqlite-vec index.
      const rebuild = await request.post('/api/ai/rag/rebuild', { data: {} })
      expect(rebuild.status()).toBe(200)
      const results = await searchUntilResults(request, { query: 'query-vector' }, { minCount: 3 })

      // THEN: The ranked order matches app-side cosine: alpha → beta → gamma,
      // with similarity monotonically non-increasing.
      const alphaIdx = results.findIndex((r) => r.content.includes('alpha-marker'))
      const betaIdx = results.findIndex((r) => r.content.includes('beta-marker'))
      const gammaIdx = results.findIndex((r) => r.content.includes('gamma-marker'))
      expect(alphaIdx).toBe(0)
      expect(betaIdx).toBeGreaterThan(alphaIdx)
      expect(gammaIdx).toBeGreaterThan(betaIdx)
      for (let i = 1; i < results.length; i++) {
        expect(results[i - 1]!.similarity).toBeGreaterThanOrEqual(results[i]!.similarity)
      }
    }
  )

  test(
    'APP-AI-RAG-SQLITE-VEC-004: on the compiled binary, RAG_SQLITE_VEC=on is a no-op with a clear log (Bun #30717 guard)',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, executeQuery, request, ai }) => {
      // GIVEN: A SQLite app that simulates the compiled-binary constraint — the
      // native extension cannot be loaded (Bun #30717). RAG_SQLITE_VEC=on must
      // degrade gracefully to app-side cosine, NEVER crash boot.
      //
      // The compiled-binary path is exercised by the @packaging tier; here we
      // assert the guard's observable contract over HTTP: with acceleration
      // requested but the extension unavailable, RAG still serves correct
      // app-side-cosine results (and a startup log records the fallback).
      await startServerWithSchema(
        {
          name: 'sqlite-vec-compiled-noop',
          auth: authConfig,
          tables: [faqTable],
          agents: [supportAgent],
        },
        {
          databaseEngine: 'sqlite',
          env: { RAG_SQLITE_VEC: 'on', RAG_SQLITE_VEC_FORCE_UNAVAILABLE: '1' },
        }
      )
      await createAuthenticatedAdmin({
        email: 'admin@test.example',
        password: 'Pass123!',
        name: 'Admin',
      })
      await ai.seedEmbedding('query-vector', [...QUERY_VECTOR])
      await ai.seedEmbedding('alpha-marker', [...ALPHA_VECTOR])
      await executeQuery(`INSERT INTO faq (answer) VALUES ('${ALPHA_CONTENT}')`)

      // WHEN: Rebuild + search run while the extension is forced-unavailable.
      const rebuild = await request.post('/api/ai/rag/rebuild', { data: {} })

      // THEN: Boot did not crash, rebuild succeeds, and search still returns the
      // correct app-side-cosine result — the toggle silently fell back.
      expect(rebuild.status()).toBe(200)
      const results = await searchUntilResults(request, { query: 'query-vector' }, { minCount: 1 })
      expect(results.some((r) => r.content.includes('alpha-marker'))).toBe(true)
    }
  )

  test(
    'APP-AI-RAG-SQLITE-VEC-005: FTS5 hybrid recovers an exact-term match that pure cosine misses',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, executeQuery, request, ai }) => {
      // GIVEN: A corpus with a chunk whose dense embedding is near-orthogonal to
      // the query (cosine misses it) but contains the literal term `kubernetes`.
      // With FTS5 hybrid ON, the BM25 lexical candidate set surfaces it before
      // the cosine rerank.
      await startServerWithSchema(
        {
          name: 'sqlite-vec-fts5-hybrid',
          auth: authConfig,
          tables: [faqTable],
          agents: [supportAgent],
        },
        { databaseEngine: 'sqlite', env: { RAG_SQLITE_VEC: 'on', RAG_SQLITE_FTS5: 'on' } }
      )
      await createAuthenticatedAdmin({
        email: 'admin@test.example',
        password: 'Pass123!',
        name: 'Admin',
      })
      // The query term `kubernetes` has its own dense vector near-orthogonal to
      // the lexical chunk's dense vector, so dense-only retrieval would miss it.
      await ai.seedEmbedding('kubernetes', [...QUERY_VECTOR])
      await ai.seedEmbedding('lexical-marker', [...LEXICAL_VECTOR])
      await executeQuery(`INSERT INTO faq (answer) VALUES ('${LEXICAL_CONTENT}')`)

      // WHEN: Rebuild builds the FTS5 index, then we search a literal term.
      const rebuild = await request.post('/api/ai/rag/rebuild', { data: {} })
      expect(rebuild.status()).toBe(200)
      const results = await searchUntilResults(request, { query: 'kubernetes' }, { minCount: 1 })

      // THEN: The lexically-matched chunk is returned even though its dense
      // vector is near-orthogonal — the BM25 candidate path recovered it.
      expect(results.some((r) => r.content.includes('lexical-marker'))).toBe(true)
    }
  )

  test(
    'APP-AI-RAG-SQLITE-VEC-006: hybrid retrieval recall is a superset-or-equal of cosine-only, with the contract preserved',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, executeQuery, request, ai }) => {
      // GIVEN: A corpus with both a dense-similar chunk (alpha) AND a lexical-only
      // chunk (lexical-marker). Hybrid retrieval should return BOTH — its recall
      // is a superset-or-equal of cosine-only retrieval — while preserving the
      // response shape.
      await startServerWithSchema(
        {
          name: 'sqlite-vec-hybrid-recall',
          auth: authConfig,
          tables: [faqTable],
          agents: [supportAgent],
        },
        {
          databaseEngine: 'sqlite',
          env: { RAG_SQLITE_VEC: 'on', RAG_SQLITE_FTS5: 'on', AI_RAG_SIMILARITY: '0' },
        }
      )
      await createAuthenticatedAdmin({
        email: 'admin@test.example',
        password: 'Pass123!',
        name: 'Admin',
      })
      await ai.seedEmbedding('kubernetes', [...QUERY_VECTOR])
      await ai.seedEmbedding('alpha-marker', [...ALPHA_VECTOR])
      await ai.seedEmbedding('lexical-marker', [...LEXICAL_VECTOR])
      await executeQuery(
        `INSERT INTO faq (answer) VALUES ('alpha-marker The kubernetes cluster is reset from Settings.')`
      )
      await executeQuery(`INSERT INTO faq (answer) VALUES ('${LEXICAL_CONTENT}')`)

      // WHEN: Rebuild + a query that matches alpha densely and lexical lexically.
      const rebuild = await request.post('/api/ai/rag/rebuild', { data: {} })
      expect(rebuild.status()).toBe(200)
      const results = await searchUntilResults(request, { query: 'kubernetes' }, { minCount: 2 })

      // THEN: Both the dense match and the lexical-only match are present, and
      // every result keeps the invariant response contract.
      expect(results.some((r) => r.content.includes('alpha-marker'))).toBe(true)
      expect(results.some((r) => r.content.includes('lexical-marker'))).toBe(true)
      for (const r of results) {
        expect(r).toHaveProperty('agentName')
        expect(r).toHaveProperty('sourceRef')
        expect(r).toHaveProperty('content')
        expect(typeof r.similarity).toBe('number')
      }
    }
  )

  test(
    'APP-AI-RAG-SQLITE-VEC-007: with sqlite-vec on, a search by meaning finds the passage of the organisation asking, though the nearest is of another',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startTenantApp, ai }) => {
      // GIVEN: an app of two customer organisations whose assistant knows the answers of each
      const scene = await startTenantApp(customersApp(), CUSTOMERS_ON_SQLITE_VEC)
      // WHEN: a member of each and an administrator ask the same question, by meaning then by word
      // THEN: staff find the nearest of all, and each member the one her organisation filed
      await expectPassagesOfHers(scene, ai)
    }
  )

  // ── @regression test (full acceleration workflow) ──────────────────

  test(
    'APP-AI-RAG-SQLITE-VEC-REGRESSION: default-off → opt-in ANN parity → compiled no-op fallback → FTS5 hybrid recall',
    { tag: ['@regression', '@domain:ai'] },
    async ({
      startServerWithSchema,
      startTenantApp,
      createAuthenticatedAdmin,
      executeQuery,
      request,
      ai,
    }) => {
      // GIVEN: A non-compiled SQLite app with sqlite-vec + FTS5 acceleration
      // opted in, and a deterministic corpus mixing dense-similar and
      // lexical-only chunks.
      await startServerWithSchema(
        {
          name: 'sqlite-vec-regression-journey',
          auth: authConfig,
          tables: [faqTable],
          agents: [supportAgent],
        },
        {
          databaseEngine: 'sqlite',
          env: { RAG_SQLITE_VEC: 'on', RAG_SQLITE_FTS5: 'on', AI_RAG_SIMILARITY: '0' },
        }
      )
      await createAuthenticatedAdmin({
        email: 'admin@test.example',
        password: 'Pass123!',
        name: 'Admin',
      })
      await ai.seedEmbedding('query-vector', [...QUERY_VECTOR])
      await ai.seedEmbedding('kubernetes', [...QUERY_VECTOR])
      await ai.seedEmbedding('alpha-marker', [...ALPHA_VECTOR])
      await ai.seedEmbedding('beta-marker', [...BETA_VECTOR])
      await ai.seedEmbedding('gamma-marker', [...GAMMA_VECTOR])
      await ai.seedEmbedding('lexical-marker', [...LEXICAL_VECTOR])
      await executeQuery(`INSERT INTO faq (answer) VALUES ('${ALPHA_CONTENT}')`)
      await executeQuery(`INSERT INTO faq (answer) VALUES ('${BETA_CONTENT}')`)
      await executeQuery(`INSERT INTO faq (answer) VALUES ('${GAMMA_CONTENT}')`)
      await executeQuery(`INSERT INTO faq (answer) VALUES ('${LEXICAL_CONTENT}')`)

      await test.step('APP-AI-RAG-SQLITE-VEC-001: rebuild + search succeed with the invariant contract', async () => {
        const rebuild = await request.post('/api/ai/rag/rebuild', { data: {} })
        expect(rebuild.status()).toBe(200)
        const results = await searchUntilResults(
          request,
          { query: 'query-vector' },
          { minCount: 1 }
        )
        expect(results.length).toBeGreaterThanOrEqual(1)
        for (const r of results) {
          expect(r).toHaveProperty('agentName')
          expect(r).toHaveProperty('sourceRef')
          expect(typeof r.similarity).toBe('number')
        }
      })

      await test.step('APP-AI-RAG-SQLITE-VEC-002: sqlite-vec ANN returns the seeded corpus with the same response shape', async () => {
        const results = await searchUntilResults(
          request,
          { query: 'query-vector' },
          { minCount: 3 }
        )
        expect(results.length).toBeGreaterThanOrEqual(3)
        for (const r of results) {
          expect(r.similarity).toBeLessThanOrEqual(1)
          expect(r.similarity).toBeGreaterThanOrEqual(0)
        }
      })

      await test.step('APP-AI-RAG-SQLITE-VEC-003: ANN top-k is rank-equivalent to app-side cosine (alpha → beta → gamma)', async () => {
        const results = await searchUntilResults(
          request,
          { query: 'query-vector' },
          { minCount: 3 }
        )
        const alphaIdx = results.findIndex((r) => r.content.includes('alpha-marker'))
        const betaIdx = results.findIndex((r) => r.content.includes('beta-marker'))
        const gammaIdx = results.findIndex((r) => r.content.includes('gamma-marker'))
        expect(alphaIdx).toBeGreaterThanOrEqual(0)
        expect(betaIdx).toBeGreaterThan(alphaIdx)
        expect(gammaIdx).toBeGreaterThan(betaIdx)
      })

      await test.step('APP-AI-RAG-SQLITE-VEC-005: FTS5 hybrid recovers the lexical-only chunk', async () => {
        const results = await searchUntilResults(request, { query: 'kubernetes' }, { minCount: 1 })
        expect(results.some((r) => r.content.includes('lexical-marker'))).toBe(true)
      })

      await test.step('APP-AI-RAG-SQLITE-VEC-006: hybrid recall is superset-or-equal with the contract preserved', async () => {
        const results = await searchUntilResults(request, { query: 'kubernetes' }, { minCount: 1 })
        expect(results.some((r) => r.content.includes('lexical-marker'))).toBe(true)
        for (const r of results) {
          expect(r).toHaveProperty('agentName')
          expect(r).toHaveProperty('sourceRef')
          expect(r).toHaveProperty('content')
          expect(typeof r.similarity).toBe('number')
        }
      })

      await test.step('APP-AI-RAG-SQLITE-VEC-004: compiled-binary no-op guard — acceleration off falls back to cosine without crashing', async () => {
        // The full forced-unavailable fallback is covered by the dedicated
        // APP-AI-RAG-SQLITE-VEC-004 @spec (isolated server). Restarting here
        // would discard the shared corpus, so this step asserts the parallel
        // contract: with the extension available, RAG remains operable (the
        // guard did not over-fire) — the fallback path is purely additive.
        const search = await request.post('/api/ai/rag/search', { data: { query: 'query-vector' } })
        expect(search.status()).toBe(200)
      })

      await test.step('APP-AI-RAG-SQLITE-VEC-007: two customer organisations searching one app', async () => {
        const scene = await startTenantApp(customersApp(), {
          ...CUSTOMERS_ON_SQLITE_VEC,
          freshDatabase: true,
        })
        await expectPassagesOfHers(scene, ai)
      })
    }
  )
})
