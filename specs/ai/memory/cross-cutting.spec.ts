/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Cross-Cutting AI Memory Configuration
 *
 * Source: docs/user-stories/as-developer/ai/memory/index.md (US-AI-MEMORY-CROSS-001)
 *
 * Cross-cutting concerns that span the whole AI Memory feature: automatic
 * activation when AI_PROVIDER is set, per-user scoping (no cross-user data
 * leak), and storage location in the dedicated `system` PostgreSQL schema.
 *
 * These specs are the activation/isolation contract for `system.ai_conversations`
 * and `system.ai_messages` — individual conversation-history flows are covered
 * by `conversation-history.spec.ts` (APP-AI-MEMORY-001..010).
 */

test.describe('US-AI-MEMORY-CROSS-001: Cross-Cutting Memory Configuration', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-MEMORY-CROSS-001: Memory is automatically active when AI_PROVIDER is configured',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai, executeQuery }) => {
      // GIVEN: An app with AI_PROVIDER configured (the Playwright `startServerWithSchema` fixture
      // auto-wires the per-test AI mock via `ai.getEnv()`, so `ai.seedResponse(...)`
      // deterministically shapes chat completions without the spec needing to pass env
      // explicitly) and no explicit memory configuration in the schema — memory must activate on
      // its own without requiring an opt-in flag.
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })
      await createAuthenticatedUser({
        email: 'memcross1@example.com',
        password: 'SecurePass123!',
        name: 'Cross User 1',
      })
      await ai.seedResponse('auto-activate', 'Memory was activated automatically.')

      // Sanity check: no conversation rows exist before the first chat turn.
      const before = await executeQuery(
        "SELECT COUNT(*) AS count FROM system.ai_conversations WHERE session_id = 'cross_auto_001'"
      )
      expect(Number(before.rows[0].count)).toBe(0)

      // WHEN: The user sends a chat message via the standard endpoint.
      const response = await request.post('/api/ai/chat', {
        data: { message: 'auto-activate this session please', sessionId: 'cross_auto_001' },
      })

      // THEN: The chat succeeds AND a conversation row was implicitly created
      // without the schema declaring `memory: enabled` anywhere — memory is
      // an automatic side-effect of AI_PROVIDER being set.
      expect(response.status()).toBe(200)
      const conversations = await executeQuery(
        "SELECT COUNT(*) AS count FROM system.ai_conversations WHERE session_id = 'cross_auto_001'"
      )
      expect(Number(conversations.rows[0].count)).toBe(1)

      const messages = await executeQuery(
        "SELECT role FROM system.ai_messages WHERE conversation_id IN (SELECT id FROM system.ai_conversations WHERE session_id = 'cross_auto_001') ORDER BY created_at"
      )
      expect(messages.rows.length).toBeGreaterThanOrEqual(2)
      expect(messages.rows[0].role).toBe('user')
      expect(messages.rows[1].role).toBe('assistant')
    }
  )

  test(
    'APP-AI-MEMORY-CROSS-002: Memory storage uses the dedicated PostgreSQL schema for system tables',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai, executeQuery }) => {
      // GIVEN: An app with AI configured and one chat exchange so we have
      // memory rows to inspect.
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })
      await createAuthenticatedUser({
        email: 'memcross2@example.com',
        password: 'SecurePass123!',
        name: 'Cross User 2',
      })
      await ai.seedResponse('schema-isolation', 'Stored in the system schema.')
      const chatResponse = await request.post('/api/ai/chat', {
        data: {
          message: 'schema-isolation: where is this written?',
          sessionId: 'cross_schema_002',
        },
      })
      expect(chatResponse.status()).toBe(200)

      // WHEN: We probe the `information_schema.tables` catalog for the two
      // memory tables.
      const conversationsTable = await executeQuery(
        "SELECT table_schema FROM information_schema.tables WHERE table_name = 'ai_conversations'"
      )
      const messagesTable = await executeQuery(
        "SELECT table_schema FROM information_schema.tables WHERE table_name = 'ai_messages'"
      )

      // THEN: Both tables live in the `system` schema, never in `public`.
      // This isolates Sovrium's framework tables from any user-defined tables
      // the schema author creates in `public`.
      expect(conversationsTable.rows).toHaveLength(1)
      expect(conversationsTable.rows[0].table_schema).toBe('system')
      expect(messagesTable.rows).toHaveLength(1)
      expect(messagesTable.rows[0].table_schema).toBe('system')

      // AND: A `public.ai_conversations` MUST NOT exist (no schema collision).
      const publicCollision = await executeQuery(
        "SELECT COUNT(*) AS count FROM information_schema.tables WHERE table_name = 'ai_conversations' AND table_schema = 'public'"
      )
      expect(Number(publicCollision.rows[0].count)).toBe(0)
    }
  )

  test(
    'APP-AI-MEMORY-CROSS-003: Memory is scoped per-user — one user cannot read or list another user conversations',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, signOut, signUp, signIn, request, ai, executeQuery }) => {
      // GIVEN: Two distinct users (alice + bob) and a third party (carol) on
      // the same app. Each will create their own conversation thread under
      // a different sessionId — there must be no read leakage across users.
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })
      await ai.seedResponse('private-alice', 'Alice secret response.')
      await ai.seedResponse('private-bob', 'Bob secret response.')

      // Alice signs up and writes her thread.
      await signUp({
        email: 'alice-cross@example.com',
        password: 'SecurePass123!',
        name: 'Alice',
      })
      const aliceCreate = await request.post('/api/ai/chat', {
        data: { message: 'private-alice: do not show to bob', sessionId: 'cross_user_alice' },
      })
      expect(aliceCreate.status()).toBe(200)
      await signOut()

      // Bob signs up and writes his thread.
      await signUp({
        email: 'bob-cross@example.com',
        password: 'SecurePass123!',
        name: 'Bob',
      })
      const bobCreate = await request.post('/api/ai/chat', {
        data: { message: 'private-bob: do not show to alice', sessionId: 'cross_user_bob' },
      })
      expect(bobCreate.status()).toBe(200)

      // WHEN: Bob (still authenticated) lists his conversations AND tries to
      // fetch Alice's session by ID.
      const bobList = await request.get('/api/ai/conversations')
      const bobReadAliceSession = await request.get('/api/ai/conversations/cross_user_alice')

      // THEN: Bob only sees his own threads in the list, and trying to read
      // Alice's session by ID returns a 404 not-found response (never Alice's
      // content). 404 is the canonical anti-enumeration code per
      // pre-launch-security-checklist.md.
      expect(bobList.status()).toBe(200)
      const bobBody = await bobList.json()
      const bobSessionIds = (bobBody.conversations as readonly { sessionId: string }[]).map(
        (c) => c.sessionId
      )
      expect(bobSessionIds).toContain('cross_user_bob')
      expect(bobSessionIds).not.toContain('cross_user_alice')

      expect(bobReadAliceSession.status()).toBe(404)

      // AND: A direct DB probe confirms the two rows exist under different
      // userIds, ruling out a coincidental scoping bug at the API layer.
      const dbRows = await executeQuery(
        "SELECT session_id, user_id FROM system.ai_conversations WHERE session_id IN ('cross_user_alice', 'cross_user_bob')"
      )
      expect(dbRows.rows).toHaveLength(2)
      const aliceRow = dbRows.rows.find(
        (r: { session_id: string }) => r.session_id === 'cross_user_alice'
      )
      const bobRow = dbRows.rows.find(
        (r: { session_id: string }) => r.session_id === 'cross_user_bob'
      )
      expect(aliceRow).toBeDefined()
      expect(bobRow).toBeDefined()
      expect(aliceRow!.user_id).not.toBe(bobRow!.user_id)

      // Round-trip: signing back in as Alice exposes only her thread.
      await signOut()
      await signIn({ email: 'alice-cross@example.com', password: 'SecurePass123!' })
      const aliceList = await request.get('/api/ai/conversations')
      expect(aliceList.status()).toBe(200)
      const aliceBody = await aliceList.json()
      const aliceSessionIds = (aliceBody.conversations as readonly { sessionId: string }[]).map(
        (c) => c.sessionId
      )
      expect(aliceSessionIds).toContain('cross_user_alice')
      expect(aliceSessionIds).not.toContain('cross_user_bob')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-MEMORY-CROSS-REGRESSION: cross-cutting memory configuration end-to-end',
    { tag: ['@regression', '@domain:ai'] },
    async ({ startServerWithSchema, signOut, signUp, signIn, request, ai, executeQuery }) => {
      // GIVEN: An app with AI configured and no explicit memory setting.
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })
      await ai.seedResponse('regression', 'Cross-cutting regression response.')

      await test.step('APP-AI-MEMORY-CROSS-001: memory activates without an opt-in flag', async () => {
        await signUp({
          email: 'regr-user-1@example.com',
          password: 'SecurePass123!',
          name: 'Regression User 1',
        })
        const res = await request.post('/api/ai/chat', {
          data: { message: 'regression: turn 1', sessionId: 'cross_reg_001' },
        })
        expect(res.status()).toBe(200)
        const count = await executeQuery(
          "SELECT COUNT(*) AS count FROM system.ai_conversations WHERE session_id = 'cross_reg_001'"
        )
        expect(Number(count.rows[0].count)).toBe(1)
      })

      await test.step('APP-AI-MEMORY-CROSS-002: storage lives in the system schema', async () => {
        const tableSchema = await executeQuery(
          "SELECT table_schema FROM information_schema.tables WHERE table_name IN ('ai_conversations', 'ai_messages')"
        )
        for (const row of tableSchema.rows as readonly { table_schema: string }[]) {
          expect(row.table_schema).toBe('system')
        }
      })

      await test.step('APP-AI-MEMORY-CROSS-003: per-user scoping holds across sign-out / sign-in cycles', async () => {
        await signOut()
        await signUp({
          email: 'regr-user-2@example.com',
          password: 'SecurePass123!',
          name: 'Regression User 2',
        })
        await request.post('/api/ai/chat', {
          data: { message: 'regression: turn 2', sessionId: 'cross_reg_002' },
        })

        const user2List = await request.get('/api/ai/conversations')
        const user2Body = await user2List.json()
        const user2SessionIds = (user2Body.conversations as readonly { sessionId: string }[]).map(
          (c) => c.sessionId
        )
        expect(user2SessionIds).toContain('cross_reg_002')
        expect(user2SessionIds).not.toContain('cross_reg_001')

        await signOut()
        await signIn({ email: 'regr-user-1@example.com', password: 'SecurePass123!' })
        const user1List = await request.get('/api/ai/conversations')
        const user1Body = await user1List.json()
        const user1SessionIds = (user1Body.conversations as readonly { sessionId: string }[]).map(
          (c) => c.sessionId
        )
        expect(user1SessionIds).toContain('cross_reg_001')
        expect(user1SessionIds).not.toContain('cross_reg_002')
      })
    }
  )
})
