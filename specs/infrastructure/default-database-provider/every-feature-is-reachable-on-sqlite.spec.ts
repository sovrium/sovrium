/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for "no capability is gated on the database engine".
 *
 * Source story: docs/user-stories/as-developer/infrastructure/default-database-provider.md
 *               (US-INFRASTRUCTURE-DEFAULT-DATABASE-PROVIDER-002)
 * Schema:
 *   - Degradation helpers — src/infrastructure/database/unsupported-in-sqlite.ts
 *     (`UnsupportedInSqliteError`, `isSqliteRuntime`) — the NON-HTTP seam
 *
 * What this file verifies — every capability is reachable on a SQLite instance, and core
 * operations (records CRUD, auth, boot) on the SAME instance still succeed.
 *
 * There is no HTTP-level runtime gate (DEC-029): on SQLite, `/api/ai/rag/*` runs on BLOB
 * embeddings and an app-side cosine, so cases 001 to 003 assert that RAG WORKS there
 * (200). The complete SQLite RAG behavioural contract — ranked results,
 * maxResults/minSimilarity, agent scoping, cross-dialect parity — lives in
 * `specs/ai/rag/sqlite-rag.spec.ts` (`APP-AI-RAG-SQLITE-*`). This file holds only the
 * infra-domain "RAG is reachable on SQLite" slice plus the non-RAG cases (004
 * records CRUD, 005 auth, 006 boot).
 *
 * A route that genuinely cannot serve SQLite raises `UnsupportedInSqliteError`
 * from its own handler; there is no shared middleware to compose.
 */

import { test, expect } from '@/specs/fixtures'

/**
 * A realistic dynamic table so the scoped-CRUD assertions hit a real table.
 *
 * NOTE: `archived` carries NO `default` — the records API rejects writes to
 * any field that has a `default` (`validateDefaultFields`), so a user-writable
 * boolean must be a plain field.
 */
const notesTable = {
  id: 1,
  name: 'notes',
  fields: [
    { id: 1, name: 'body', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'archived', type: 'checkbox' as const },
  ],
}

test.describe('US-INFRASTRUCTURE-DEFAULT-DATABASE-PROVIDER-002: Every feature is reachable on SQLite', () => {
  // DEC-029: RAG works on the SQLite runtime. The full ranked-results,
  // maxResults/minSimilarity, agent-scoping, and cross-dialect-parity coverage
  // lives in `specs/ai/rag/sqlite-rag.spec.ts` (`APP-AI-RAG-SQLITE-*`). These
  // infra-domain probes keep just the "RAG is reachable on SQLite, not gated"
  // slice that this file is responsible for, alongside the non-RAG cases
  // (004/005/006).
  test(
    'API-SQLITE-DEGRADE-001: on SQLite, POST /api/ai/rag/search returns 200',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: A zero-config SQLite app.
      await startServerWithSchema({ name: 'sqlite-rag-search' }, { databaseEngine: 'sqlite' })

      // WHEN: The similarity-search route is called on SQLite.
      const response = await request.post('/api/ai/rag/search', {
        data: { query: 'how do I configure the database?' },
      })

      // THEN: 200 OK — an empty corpus search answers an empty `results` array, NOT
      // a 501.
      expect(response.status()).toBe(200)
      const body = (await response.json()) as { results?: unknown }
      expect(Array.isArray(body.results)).toBe(true)
    }
  )

  test(
    'API-SQLITE-DEGRADE-002: on SQLite, POST /api/ai/rag/rebuild returns 200',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: A SQLite app with auth, and its administrator signed in —
      // rebuilding the index is an administrator's act, refused on an app
      // without auth where nobody can be one.
      await startServerWithSchema(
        { name: 'sqlite-rag-rebuild', auth: { strategies: [{ type: 'emailAndPassword' }] } },
        { databaseEngine: 'sqlite' }
      )
      await createAuthenticatedAdmin({
        email: 'rebuild-admin@sqlite-degrade.example.com',
        password: 'RebuildAdmin123!',
        name: 'Rebuild Admin',
      })

      // WHEN: The re-embed route is called on SQLite.
      const response = await request.post('/api/ai/rag/rebuild', { data: {} })

      // THEN: 200 OK with a completed re-embed — rebuild runs the real
      // (empty-corpus) re-embed.
      expect(response.status()).toBe(200)
      const body = (await response.json()) as { status?: unknown }
      expect(body.status).toBe('completed')
    }
  )

  test(
    'API-SQLITE-DEGRADE-003: the SQLite RAG search body is the standard results envelope, with no error field',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: A zero-config SQLite app.
      await startServerWithSchema({ name: 'sqlite-rag-envelope' }, { databaseEngine: 'sqlite' })

      // WHEN: The RAG search route is called and its body is inspected.
      const response = await request.post('/api/ai/rag/search', {
        data: { query: 'embedding similarity test' },
      })
      expect(response.status()).toBe(200)
      const body = (await response.json()) as Record<string, unknown>

      // THEN: The body is the ordinary RAG search envelope (`{ results: [...] }`),
      // NOT a `{ success: false, error: 'requires-postgres' }` envelope — the
      // feature is first-class on SQLite.
      expect(Array.isArray(body['results'])).toBe(true)
      expect(body['error']).toBeUndefined()
    }
  )

  // API-SQLITE-DEGRADE-004 verifies that records CRUD is unaffected on the same
  // SQLite instance that serves RAG. Its embedded RAG probe asserts 200
  // (DEC-029): RAG and core CRUD COEXIST on the same instance.
  test(
    'API-SQLITE-DEGRADE-004: on the same SQLite instance, a records-create request still succeeds (2xx)',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: A SQLite app with a dynamic `notes` table — the same instance
      // that also serves RAG.
      await startServerWithSchema(
        {
          name: 'sqlite-scoped-crud',
          tables: [
            {
              ...notesTable,
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        },
        { databaseEngine: 'sqlite' }
      )

      // WHEN: The RAG route works (200), then a records-create request is made.
      const ragResponse = await request.post('/api/ai/rag/search', {
        data: { query: 'scoped coexistence check' },
      })
      expect(ragResponse.status()).toBe(200)
      const createResponse = await request.post('/api/tables/1/records', {
        data: { fields: { body: 'A note that proves CRUD still works', archived: false } },
      })

      // THEN: Records CRUD succeeds — RAG and core CRUD coexist on SQLite.
      expect(createResponse.status()).toBe(201)
      const created = await createResponse.json()
      expect(created.fields.body).toBe('A note that proves CRUD still works')
    }
  )

  test(
    'API-SQLITE-DEGRADE-005: on the same SQLite instance, Better Auth email/password sign-up still succeeds (2xx)',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, request, signUp }) => {
      // GIVEN: A SQLite app with email/password auth — the same instance class
      // that also serves RAG.
      await startServerWithSchema(
        {
          name: 'sqlite-auth-not-degraded',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { databaseEngine: 'sqlite' }
      )

      // WHEN: A new user signs up, then the RAG route is probed.
      const result = await signUp({
        email: 'degrade-signup@sqlite-degrade.example.com',
        password: 'DegradeSignup123!',
        name: 'Degrade Signup',
      })
      const ragResponse = await request.post('/api/ai/rag/search', {
        data: { query: 'auth-coexistence check' },
      })

      // THEN: Sign-up succeeded (auth is core) and the RAG route works (200, empty
      // corpus) on the same SQLite instance — auth and RAG both function
      // independently (DEC-029).
      expect(result.user.email).toBe('degrade-signup@sqlite-degrade.example.com')
      expect(ragResponse.status()).toBe(200)
    }
  )

  test(
    'API-SQLITE-DEGRADE-006: a SQLite server completes startup cleanly with a RAG agent configured',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: A SQLite app declaring a RAG agent with table knowledge — the
      // AI knowledge listeners must wire their SQLite-compatible path (DEC-029)
      // rather than crash on PL/pgSQL trigger setup that SQLite cannot support.
      await startServerWithSchema(
        {
          name: 'sqlite-clean-startup',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [notesTable],
          agents: [
            {
              name: 'notes-helper',
              role: 'member',
              systemPrompt: 'You answer questions using the notes table knowledge.',
              knowledge: { tables: [{ table: 'notes', fields: ['body'] }] },
            },
          ],
        },
        { databaseEngine: 'sqlite' }
      )

      // WHEN: The server is polled after a boot that included RAG-dependent
      // config.
      const response = await request.get('/api/health')

      // THEN: The server booted cleanly and serves health 200 — the AI
      // listeners wired their SQLite path instead of crashing startup.
      expect(response.status()).toBe(200)
    }
  )

  // Consolidated journey covering every @spec criterion in this file. The three
  // RAG cases (001/002/003) assert "works on SQLite (200)" (DEC-029); the
  // non-RAG cases are 004 records CRUD, 005 auth and 006 boot.
  test(
    'API-SQLITE-DEGRADE-REGRESSION: full journey — RAG works on SQLite (200), core CRUD + auth still 2xx',
    { tag: ['@regression', '@domain:infrastructure'] },
    async ({ startServerWithSchema, request, signUp, createAuthenticatedAdmin }) => {
      // Consolidated workflow exercising every @spec criterion in this file:
      //
      // Coverage map — this regression touches every @spec in the file:
      //   API-SQLITE-DEGRADE-001 (RAG search 200) — RAG search step
      //   API-SQLITE-DEGRADE-002 (RAG rebuild 200) — RAG rebuild step
      //   API-SQLITE-DEGRADE-003 (results envelope, no 501 envelope) — envelope-assertion step
      //   API-SQLITE-DEGRADE-004 (records CRUD still 2xx) — records-create step
      //   API-SQLITE-DEGRADE-005 (auth sign-up still 2xx) — sign-up step
      //   API-SQLITE-DEGRADE-006 (clean startup) — boot step (server reaches health 200)

      await test.step('API-SQLITE-DEGRADE-006: a SQLite server boots cleanly with a RAG agent configured', async () => {
        await startServerWithSchema(
          {
            name: 'sqlite-degrade-journey',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [notesTable],
            agents: [
              {
                name: 'journey-helper',
                role: 'member',
                systemPrompt: 'You answer questions using the notes table knowledge.',
                knowledge: { tables: [{ table: 'notes', fields: ['body'] }] },
              },
            ],
          },
          { databaseEngine: 'sqlite' }
        )
        // THEN: startup completed — health is 200 with a RAG agent configured.
        const health = await request.get('/api/health')
        expect(health.status()).toBe(200)
      })

      await test.step('API-SQLITE-DEGRADE-005: a user signs up — auth is NOT degraded on SQLite', async () => {
        const result = await signUp({
          email: 'degrade-journey@sqlite-degrade.example.com',
          password: 'DegradeJourney123!',
          name: 'Degrade Journey',
        })
        expect(result.user.email).toBe('degrade-journey@sqlite-degrade.example.com')
      })

      await test.step('API-SQLITE-DEGRADE-001 + API-SQLITE-DEGRADE-003: POST /api/ai/rag/search returns 200 with the standard results envelope (RAG works on SQLite)', async () => {
        const searchResponse = await request.post('/api/ai/rag/search', {
          data: { query: 'journey search probe' },
        })
        // DEC-029: RAG is first-class on SQLite. An empty corpus answers an empty
        // results array, not a degradation envelope.
        expect(searchResponse.status()).toBe(200)
        const body = (await searchResponse.json()) as Record<string, unknown>
        expect(Array.isArray(body['results'])).toBe(true)
        expect(body['error']).toBeUndefined()
      })

      await test.step('API-SQLITE-DEGRADE-002: POST /api/ai/rag/rebuild also returns 200 (RAG works on SQLite)', async () => {
        // Rebuild is admin-only when `app.auth` is configured (APP-AI-RAG-AGENT-006);
        // authenticate as admin first so the probe exercises the RAG rebuild path
        // (200 = works on SQLite) rather than the role gate (404).
        await createAuthenticatedAdmin({
          email: 'degrade-admin@sqlite-degrade.example.com',
          password: 'DegradeAdmin123!',
          name: 'Degrade Admin',
        })
        const rebuildResponse = await request.post('/api/ai/rag/rebuild', { data: {} })
        expect(rebuildResponse.status()).toBe(200)
        const rebuildBody = (await rebuildResponse.json()) as Record<string, unknown>
        expect(rebuildBody['status']).toBe('completed')
      })

      await test.step('API-SQLITE-DEGRADE-004: records CRUD on the same SQLite instance still succeeds (2xx)', async () => {
        const createResponse = await request.post('/api/tables/1/records', {
          data: { fields: { body: 'Journey note — core still works', archived: false } },
        })
        expect(createResponse.status()).toBe(201)
        const created = await createResponse.json()
        expect(created.fields.body).toBe('Journey note — core still works')
      })
    }
  )
})
