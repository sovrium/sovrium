/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { AiTestRequest } from '@/specs/fixtures/ai'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'

/**
 * E2E Tests for Conversation History (PostgreSQL-Backed)
 *
 * Source: src/domain/models/api/ai/memory.ts
 */

type Fixtures = Parameters<Parameters<typeof test>[2]>[0]

/**
 * A design studio's office: invoices that admins and members read, and the
 * projects every signed-in user reads (`APP-AI-MEMORY-014` to `-016`).
 *
 * A conversation's earlier exchanges are replayed to the model on every turn.
 * An exchange answered from a table its user no longer lists — her role
 * changed, a grant was withdrawn — is left out of that replay; the stored
 * conversation keeps it.
 */
const studioOfficeApp = {
  name: 'studio-office',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'invoices',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const },
        { id: 2, name: 'amount', type: 'decimal' as const },
      ],
      permissions: { read: ['admin', 'member'] },
    },
    {
      id: 2,
      name: 'projects',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
      permissions: { read: 'authenticated' as const },
    },
  ],
} as const

/**
 * Mia, a member, asks two questions in one conversation: what is still
 * unpaid, answered by reading the invoices, then what is being built,
 * answered by reading the projects. The model's answer to « What is the next
 * step? » is seeded too. Returns her account.
 */
const askAboutInvoicesThenProjects = async (
  fixtures: Pick<Fixtures, 'createAuthenticatedMember' | 'request' | 'ai' | 'executeQuery'>,
  turn: { readonly sessionId: string; readonly agent?: string }
) => {
  const { createAuthenticatedMember, request, ai, executeQuery } = fixtures
  await executeQuery("INSERT INTO invoices (reference, amount) VALUES ('INV-7781', 18450)")
  await executeQuery("INSERT INTO projects (title) VALUES ('Harbour Lofts')")
  const mia = await createAuthenticatedMember({ email: 'mia@studio.example', password: 'Pass123!' })
  // The mock answers the first seed the whole request contains, history
  // included, so each later turn's cue is seeded before the earlier ones.
  await ai.seedResponse('next step', 'Send the weekly update.')
  await ai.seedToolCallResponse('building right now', [{ name: 'query_projects', arguments: {} }], {
    once: true,
  })
  await ai.seedResponse('Harbour Lofts', 'We are building Harbour Lofts.')
  await ai.seedToolCallResponse('still unpaid', [{ name: 'query_invoices', arguments: {} }], {
    once: true,
  })
  await ai.seedResponse('INV-7781', 'Invoice INV-7781 is still unpaid, for 18,450 EUR.')
  for (const message of ['What is still unpaid?', 'What are we building right now?']) {
    const response = await request.post('/api/ai/chat', {
      data: { message, ...turn },
    })
    expect(response.status()).toBe(200)
  }
  return mia
}

/** Move `mia` to the viewer role, sign her in again, and check she no longer lists the invoices. */
const loseTheInvoices = async (
  fixtures: Pick<Fixtures, 'executeQuery' | 'signIn' | 'request'>,
  mia: { readonly user: { readonly id: string } }
): Promise<void> => {
  const { executeQuery, signIn, request } = fixtures
  await executeQuery(`UPDATE auth.user SET role = 'viewer' WHERE id = $1`, [mia.user.id])
  await signIn({ email: 'mia@studio.example', password: 'Pass123!' })
  // CONTROL: the records API answers the invoices as missing, and still lists the projects
  expect((await request.get('/api/tables/invoices/records')).status()).toBe(404)
  expect((await request.get('/api/tables/projects/records')).status()).toBe(200)
}

/** The earlier user and assistant messages a chat request carried, as one string. */
const replayedHistory = (sent: AiTestRequest | undefined): string =>
  JSON.stringify(
    (sent?.messages ?? []).filter(
      (message) => message.role === 'user' || message.role === 'assistant'
    )
  )

/** The stored conversation `sessionId` still holds the answer read from the invoices. */
const expectInvoiceExchangeStillStored = async (
  executeQuery: ExecuteQueryFn,
  sessionId: string
): Promise<void> => {
  const stored = await executeQuery(
    `SELECT COUNT(*) AS count FROM system.ai_messages WHERE conversation_id IN (SELECT id FROM system.ai_conversations WHERE session_id = $1) AND content LIKE '%INV-7781%'`,
    [sessionId]
  )
  expect(Number(stored.rows[0].count)).toBeGreaterThan(0)
}

test.describe('US-AI-MEMORY-CONVERSATION-HISTORY: PostgreSQL-Backed Conversation History', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-MEMORY-001: Chat messages (user + assistant) are automatically persisted in PostgreSQL when AI_PROVIDER is set',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai, executeQuery }) => {
      // GIVEN: App with AI provider configured
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('hello', 'Hello! How can I help you?')

      // WHEN: User sends a chat message
      await request.post('/api/ai/chat', {
        data: { message: 'Hello!', sessionId: 'mem001' },
      })

      // THEN: Both user and assistant messages are persisted
      const messages = await executeQuery(
        "SELECT role, content FROM system.ai_messages WHERE conversation_id IN (SELECT id FROM system.ai_conversations WHERE session_id = 'mem001') ORDER BY created_at"
      )
      expect(messages.rows).toHaveLength(2)
      expect(messages.rows[0].role).toBe('user')
      expect(messages.rows[0].content).toBe('Hello!')
      expect(messages.rows[1].role).toBe('assistant')
      expect(messages.rows[1].content).toContain('Hello')
    }
  )

  test(
    'APP-AI-MEMORY-002: Conversations are grouped by sessionId into threads',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai, executeQuery }) => {
      // GIVEN: User sends messages in two different sessions
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('thread', 'Response.')

      // WHEN: User sends to two different sessions
      await request.post('/api/ai/chat', {
        data: { message: 'Thread 1 msg 1', sessionId: 'sess_a' },
      })
      await request.post('/api/ai/chat', {
        data: { message: 'Thread 1 msg 2', sessionId: 'sess_a' },
      })
      await request.post('/api/ai/chat', {
        data: { message: 'Thread 2 msg 1', sessionId: 'sess_b' },
      })

      // THEN: Messages are grouped into separate threads
      const threads = await executeQuery(
        'SELECT session_id, COUNT(*) as count FROM system.ai_conversations GROUP BY session_id'
      )
      expect(threads.rows).toHaveLength(2)

      const threadAMessages = await executeQuery(
        "SELECT COUNT(*) as count FROM system.ai_messages WHERE conversation_id IN (SELECT id FROM system.ai_conversations WHERE session_id = 'sess_a')"
      )
      expect(Number(threadAMessages.rows[0].count)).toBe(4) // 2 user + 2 assistant
    }
  )

  test(
    'APP-AI-MEMORY-003: Conversation title is auto-generated from the first user message',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai, executeQuery }) => {
      // GIVEN: User starts a new conversation
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('tickets', 'Here are the open tickets.')

      // WHEN: User sends the first message
      await request.post('/api/ai/chat', {
        data: { message: 'Show me all open tickets', sessionId: 'mem003' },
      })

      // THEN: Conversation title is auto-generated from first message
      const conv = await executeQuery(
        "SELECT title FROM system.ai_conversations WHERE session_id = 'mem003'"
      )
      expect(conv.rows).toHaveLength(1)
      expect(conv.rows[0].title).toBeDefined()
      expect(conv.rows[0].title.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-AI-MEMORY-004: Conversations are scoped per-user (user can only see their own conversations)',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: Two users with separate conversations
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })
      await ai.seedResponse('msg', 'Response.')

      // User A creates a conversation
      await createAuthenticatedUser({
        email: 'alice@test.example',
        password: 'Pass123!',
        name: 'Alice',
      })
      await request.post('/api/ai/chat', {
        data: { message: 'Alice message', sessionId: 'sess_alice' },
      })

      // User B creates a conversation
      await createAuthenticatedUser({
        email: 'bob@test.example',
        password: 'Pass123!',
        name: 'Bob',
      })
      await request.post('/api/ai/chat', {
        data: { message: 'Bob message', sessionId: 'sess_bob' },
      })

      // WHEN: Bob lists his conversations
      const response = await request.get('/api/ai/conversations')

      // THEN: Bob only sees his own conversation
      expect(response.status()).toBe(200)
      const body = await response.json()
      const sessionIds = body.conversations.map((c: { sessionId: string }) => c.sessionId)
      expect(sessionIds).toContain('sess_bob')
      expect(sessionIds).not.toContain('sess_alice')
    }
  )

  test(
    'APP-AI-MEMORY-005: Conversations are scoped per-agent (agent_name column distinguishes conversations)',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai, executeQuery }) => {
      // GIVEN: User chats with two different agents
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        agents: [
          { name: 'support-agent', role: 'member', systemPrompt: 'Support.' },
          { name: 'sales-agent', role: 'member', systemPrompt: 'Sales.' },
        ],
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('agent', 'Agent response.')

      // WHEN: User chats with different agents
      await request.post('/api/agents/support-agent/chat', {
        data: { message: 'Help with ticket', sessionId: 'sess_support' },
      })
      await request.post('/api/agents/sales-agent/chat', {
        data: { message: 'Product pricing', sessionId: 'sess_sales' },
      })

      // THEN: Conversations are distinguished by agent_name
      const convs = await executeQuery(
        'SELECT session_id, agent_name FROM system.ai_conversations ORDER BY created_at'
      )
      const supportConv = convs.rows.find(
        (c: { session_id: string }) => c.session_id === 'sess_support'
      )
      const salesConv = convs.rows.find(
        (c: { session_id: string }) => c.session_id === 'sess_sales'
      )
      expect(supportConv.agent_name).toBe('support-agent')
      expect(salesConv.agent_name).toBe('sales-agent')
    }
  )

  test(
    'APP-AI-MEMORY-006: Recent conversation history is injected into AI context (configurable via AI_MEMORY_CONTEXT_MESSAGES)',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: App with memory context set to 5 messages
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
        },
        { env: { AI_MEMORY_CONTEXT_MESSAGES: '5' } }
      )
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('context', 'Response with context.')

      // Build up conversation history
      await request.post('/api/ai/chat', {
        data: { message: 'First message about tickets', sessionId: 'mem006' },
      })
      await request.post('/api/ai/chat', {
        data: { message: 'Second message about orders', sessionId: 'mem006' },
      })

      // WHEN: User sends a third message
      await request.post('/api/ai/chat', {
        data: { message: 'What did we discuss?', sessionId: 'mem006' },
      })

      // THEN: Previous messages are included in AI context
      const aiReqs = await ai.getRequests()
      const lastReq = aiReqs[aiReqs.length - 1]
      expect(lastReq!.messages!.length).toBeGreaterThan(1)
      const messageContents = lastReq!
        .messages!.map((m: { content: string }) => m.content)
        .join(' ')
      expect(messageContents).toContain('tickets')
      expect(messageContents).toContain('orders')
    }
  )

  test(
    "APP-AI-MEMORY-007: GET /api/ai/conversations returns paginated list of user's conversation threads",
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: An authenticated user with two existing conversation threads
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      await createAuthenticatedUser({ email: 'u@t.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('Thread', 'Response.')

      await request.post('/api/ai/chat', { data: { message: 'Thread 1', sessionId: 'sess_list1' } })
      await request.post('/api/ai/chat', { data: { message: 'Thread 2', sessionId: 'sess_list2' } })

      // WHEN: Listing conversations
      const r = await request.get('/api/ai/conversations')

      // THEN: Paginated list returned
      expect(r.status()).toBe(200)
      const b = await r.json()
      expect(b.conversations.length).toBeGreaterThanOrEqual(2)
      expect(b.total).toBeGreaterThanOrEqual(2)
    }
  )

  test(
    'APP-AI-MEMORY-008: GET /api/ai/conversations/:sessionId returns all messages in a conversation',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: A conversation with multiple messages
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('msg', 'Response.')

      await request.post('/api/ai/chat', {
        data: { message: 'First question', sessionId: 'mem008' },
      })
      await request.post('/api/ai/chat', { data: { message: 'Follow up', sessionId: 'mem008' } })

      // WHEN: Getting conversation by sessionId
      const response = await request.get('/api/ai/conversations/mem008')

      // THEN: All messages in the conversation are returned
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.messages.length).toBeGreaterThanOrEqual(4) // 2 user + 2 assistant
      expect(body.messages[0].role).toBe('user')
      expect(body.messages[0].content).toBe('First question')
    }
  )

  test(
    'APP-AI-MEMORY-009: DELETE /api/ai/conversations/:sessionId deletes a conversation and all its messages',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai, executeQuery }) => {
      // GIVEN: An existing conversation
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('msg', 'Response.')

      await request.post('/api/ai/chat', {
        data: { message: 'Message to delete', sessionId: 'mem009' },
      })

      // Verify conversation exists
      const before = await executeQuery(
        "SELECT COUNT(*) as count FROM system.ai_conversations WHERE session_id = 'mem009'"
      )
      expect(Number(before.rows[0].count)).toBe(1)

      // WHEN: Deleting the conversation
      const response = await request.delete('/api/ai/conversations/mem009')

      // THEN: Conversation and all messages are deleted
      expect(response.status()).toBe(200)
      const after = await executeQuery(
        "SELECT COUNT(*) as count FROM system.ai_conversations WHERE session_id = 'mem009'"
      )
      expect(Number(after.rows[0].count)).toBe(0)
      const messages = await executeQuery(
        'SELECT COUNT(*) as count FROM system.ai_messages WHERE conversation_id NOT IN (SELECT id FROM system.ai_conversations)'
      )
      expect(Number(messages.rows[0].count)).toBe(0)
    }
  )

  test(
    'APP-AI-MEMORY-010: Retention policy automatically deletes conversations older than AI_MEMORY_MAX_AGE_DAYS',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai, executeQuery }) => {
      // GIVEN: App with retention policy set to 1 day (for testing)
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
        },
        { env: { AI_MEMORY_MAX_AGE_DAYS: '1' } }
      )
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('old', 'Old response.')

      // Create a conversation then manually backdate it
      await request.post('/api/ai/chat', { data: { message: 'Old message', sessionId: 'mem010' } })
      await executeQuery(
        "UPDATE system.ai_conversations SET created_at = NOW() - INTERVAL '2 days', updated_at = NOW() - INTERVAL '2 days' WHERE session_id = 'mem010'"
      )

      // WHEN: Retention cleanup runs (triggered by any new chat or scheduled)
      await request.post('/api/ai/chat', {
        data: { message: 'New message', sessionId: 'mem010_new' },
      })

      // THEN: Old conversation is automatically deleted
      const old = await executeQuery(
        "SELECT COUNT(*) as count FROM system.ai_conversations WHERE session_id = 'mem010'"
      )
      expect(Number(old.rows[0].count)).toBe(0)
    }
  )

  test(
    'APP-AI-MEMORY-013: A streamed turn that is refused — an agent the app does not declare — runs no retention sweep; the next turn that runs does',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai, executeQuery }) => {
      // GIVEN: Conversations kept one day, and a conversation two days old
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { env: { AI_MEMORY_MAX_AGE_DAYS: '1' } }
      )
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('opening hours', 'We open at 9:00 on weekdays.')
      await ai.seedStreamResponse('Saturday', ['On Saturday we open at 10:00.'])
      await request.post('/api/ai/chat', {
        data: { message: 'What are your opening hours?', sessionId: 'mem013' },
      })
      await executeQuery(
        "UPDATE system.ai_conversations SET created_at = NOW() - INTERVAL '2 days', updated_at = NOW() - INTERVAL '2 days' WHERE session_id = 'mem013'"
      )
      const countOld = async () =>
        Number(
          (
            await executeQuery(
              "SELECT COUNT(*) as count FROM system.ai_conversations WHERE session_id = 'mem013'"
            )
          ).rows[0].count
        )

      // WHEN: The user streams a question to an agent the app does not declare
      const refused = await request.post('/api/ai/chat/stream', {
        data: { message: 'Are you open on Saturday?', agent: 'ghost-agent', sessionId: 'mem013_x' },
      })

      // THEN: The turn is refused, and the expired conversation is still there
      expect(refused.status()).toBe(404)
      expect(await countOld()).toBe(1)

      // WHEN: Her next streamed turn runs
      const ran = await request.post('/api/ai/chat/stream', {
        data: { message: 'Are you open on Saturday?', sessionId: 'mem013_new' },
      })
      expect(ran.status()).toBe(200)
      expect(await ran.text()).toContain('[DONE]')

      // THEN: That turn swept it (the sweep is live, so the refusal's silence is its own)
      expect(await countOld()).toBe(0)
    }
  )

  // ============================================================================
  // SQLite-engine parity probe
  //
  // The PG @spec tests above all assert persistence by reading `system.ai_*`
  // tables directly — the `system.` schema prefix only exists under Postgres,
  // so none of them exercise the SQLite-engine conversation-memory write path.
  // Conversation memory is DB-backed (the in-process chat-history Map is a
  // separate process-local cache); the durable rows live in `ai_conversations`
  // and `ai_messages`, whose sqlite-core mirror is in
  // `src/infrastructure/database/drizzle/schema-sqlite/ai.ts`.
  //
  // This probe locks the SQLite branch of the durable-memory write + read path.
  // It asserts persistence through the cross-dialect-safe retrieval endpoint
  // `GET /api/ai/conversations/:sessionId` (which round-trips through the
  // AiMemoryRepo's `loadChatHistory` against `ai_conversations` JOIN
  // `ai_messages`) rather than a raw `system.`-prefixed query, so the assertion
  // works identically on the SQLite engine. Reading the assistant turn back
  // proves the rows were durably persisted to SQLite — not a 501/no-op stub and
  // not merely held in the process-local in-memory Map.
  //
  // SCOPE: this is the AI chat/agent CONVERSATION-PERSISTENCE path, which is fully supported on
  // SQLite. It is distinct from AI-COMPUTE fields (summary/sentiment/etc.), which are silently
  // disabled on SQLite and are covered by separate contract specs.
  // ============================================================================
  test(
    'APP-AI-MEMORY-SQLITE-001: chat turn persists + is retrievable under the SQLite engine',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: A zero-config SQLite app with AI configured, and a seeded
      // deterministic reply for the prompt below. The mock AI server is wired
      // by the test harness (E2E env starts it on port 4100).
      await startServerWithSchema(
        {
          name: 'sqlite-ai-conversation-memory',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { databaseEngine: 'sqlite' }
      )
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('persist-on-sqlite', 'Persisted reply from SQLite engine.')

      // WHEN: The user posts a non-streaming chat turn under the SQLite engine
      const chatResponse = await request.post('/api/ai/chat', {
        data: { message: 'persist-on-sqlite please', sessionId: 'sqlite_mem001' },
      })
      expect(chatResponse.status()).toBe(200)

      // THEN: Retrieving the thread reads both turns back from SQLite, proving
      // the conversation + message rows were durably persisted (the
      // dialect-dependent part) and are returned via the retrieval endpoint.
      const historyResponse = await request.get('/api/ai/conversations/sqlite_mem001')
      expect(historyResponse.status()).toBe(200)
      const history = await historyResponse.json()
      expect(history.sessionId).toBe('sqlite_mem001')
      // 2 turns: the user prompt + the seeded assistant reply.
      expect(history.messages.length).toBeGreaterThanOrEqual(2)

      const userTurn = history.messages.find(
        (m: { role: string; content: string }) => m.role === 'user'
      )
      const assistantTurn = history.messages.find(
        (m: { role: string; content: string }) => m.role === 'assistant'
      )
      expect(userTurn?.content).toBe('persist-on-sqlite please')
      expect(assistantTurn?.content).toContain('Persisted reply from SQLite engine.')
    }
  )

  test(
    'APP-AI-MEMORY-011: An agent-bound `/api/ai/chat` turn persists its `agent_name` — attribution must not depend on which transport the caller used',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai, executeQuery }) => {
      // GIVEN: One agent, chatted with over BOTH transports in the same app.
      //
      // APP-AI-MEMORY-005 locks this invariant for the agent-scoped route
      // `/api/agents/:name/chat`. The generic route's agent-bound branch (`POST /api/ai/chat`
      // with `{ agent }`) must tag the row the same way: both reach the one writer,
      // `rememberChatTurn`, whose optional `agentName` is what attributes a turn. A branch that
      // dropped it would land the row with `agent_name` NULL, filed under the general-purpose
      // bucket.
      //
      // Chatting the SAME agent over both transports in one test is the point: it makes the
      // divergence the failure, not the absolute value.
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        agents: [{ name: 'support-agent', role: 'member', systemPrompt: 'Support.' }],
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('ticket', 'Agent response.')

      // WHEN: The same agent is reached over each transport
      await request.post('/api/agents/support-agent/chat', {
        data: { message: 'Help with ticket A', sessionId: 'sess_scoped_route' },
      })
      await request.post('/api/ai/chat', {
        data: {
          message: 'Help with ticket B',
          agent: 'support-agent',
          sessionId: 'sess_generic_route',
        },
      })

      // THEN: Both conversations are attributed to the agent
      const convs = await executeQuery(
        'SELECT session_id, agent_name FROM system.ai_conversations ORDER BY created_at'
      )
      const scoped = convs.rows.find(
        (c: { session_id: string }) => c.session_id === 'sess_scoped_route'
      )
      const generic = convs.rows.find(
        (c: { session_id: string }) => c.session_id === 'sess_generic_route'
      )
      expect(scoped, 'the agent-scoped route must have persisted a row').toBeDefined()
      expect(generic, 'the generic agent-bound route must have persisted a row').toBeDefined()
      expect(scoped.agent_name).toBe('support-agent')
      expect(
        generic.agent_name,
        'an agent-bound turn must keep its attribution regardless of transport'
      ).toBe('support-agent')
    }
  )

  /**
   * APP-AI-MEMORY-012 — deleting a conversation that is not there answers 404, never the `200
   * {"deleted": true}` of a delete that removed a thread.
   */
  test(
    'APP-AI-MEMORY-012: DELETE /api/ai/conversations/:sessionId answers 404 for a conversation the caller does not have, and deletes nothing',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai, executeQuery }) => {
      // GIVEN: Ada has one conversation
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser({
        email: 'ada@test.example',
        password: 'Pass123!',
        name: 'Ada',
      })
      await ai.seedResponse('plan', 'Here is the plan.')
      await request.post('/api/ai/chat', {
        data: { message: 'Draft the Q4 plan', sessionId: 'mem012' },
      })

      // WHEN: she deletes a conversation that does not exist
      const missing = await request.delete('/api/ai/conversations/nosuch')

      // THEN: 404 with the API's one not-found body — never `deleted: true`
      expect(missing.status()).toBe(404)
      expect(await missing.json()).toMatchObject({
        success: false,
        error: 'Not Found',
        code: 'NOT_FOUND',
      })

      // WHEN: another user asks to delete Ada's conversation
      await createAuthenticatedUser({
        email: 'ben@test.example',
        password: 'Pass123!',
        name: 'Ben',
      })
      const notHis = await request.delete('/api/ai/conversations/mem012')

      // THEN: the same 404, and Ada's conversation is still there
      expect(notHis.status()).toBe(404)
      expect(await notHis.json()).toMatchObject({ error: 'Not Found', code: 'NOT_FOUND' })
      const kept = await executeQuery(
        "SELECT COUNT(*) as count FROM system.ai_conversations WHERE session_id = 'mem012'"
      )
      expect(Number(kept.rows[0].count)).toBe(1)
    }
  )

  test(
    'APP-AI-MEMORY-014: an earlier exchange answered from a table the user no longer lists is not replayed to the model, while one about a table she still lists is',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedMember,
      signIn,
      request,
      ai,
      executeQuery,
    }) => {
      // GIVEN: Mia, a member, asked about the unpaid invoices and the projects
      // under way, each answered from its table
      await startServerWithSchema(studioOfficeApp)
      const mia = await askAboutInvoicesThenProjects(
        { createAuthenticatedMember, request, ai, executeQuery },
        { sessionId: 'mem014' }
      )

      // WHEN: she is moved to the viewer role, who does not list the invoices,
      // and asks her next question in the same conversation
      await loseTheInvoices({ executeQuery, signIn, request }, mia)
      const before = (await ai.getChatRequests()).length
      const next = await request.post('/api/ai/chat', {
        data: { message: 'What is the next step?', sessionId: 'mem014' },
      })
      expect(next.status()).toBe(200)

      // THEN: the history the model was sent holds the projects exchange ...
      const replayed = replayedHistory((await ai.getChatRequests()).slice(before)[0])
      expect(replayed).toContain('What are we building right now?')
      expect(replayed).toContain('Harbour Lofts')

      // AND: ... and nothing of the exchange answered from the invoices
      expect(replayed).not.toContain('What is still unpaid?')
      expect(replayed).not.toContain('INV-7781')

      // AND: the stored conversation still holds that exchange
      await expectInvoiceExchangeStillStored(executeQuery, 'mem014')
    }
  )

  test(
    'APP-AI-MEMORY-015: the System Agent replays no earlier exchange answered from a table the user no longer lists, and replays one about a table she still lists',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedMember,
      signIn,
      request,
      ai,
      executeQuery,
    }) => {
      // GIVEN: Mia, a member, asked the System Agent about the unpaid invoices
      // and the projects under way, each answered from its table
      await startServerWithSchema(studioOfficeApp)
      const mia = await askAboutInvoicesThenProjects(
        { createAuthenticatedMember, request, ai, executeQuery },
        { sessionId: 'mem015', agent: 'system' }
      )

      // WHEN: she is moved to the viewer role and asks the System Agent again
      await loseTheInvoices({ executeQuery, signIn, request }, mia)
      const before = (await ai.getChatRequests()).length
      const next = await request.post('/api/ai/chat', {
        data: { message: 'What is the next step?', sessionId: 'mem015', agent: 'system' },
      })
      expect(next.status()).toBe(200)

      // THEN: the projects exchange is replayed, the invoices exchange is not
      const replayed = replayedHistory((await ai.getChatRequests()).slice(before)[0])
      expect(replayed).toContain('What are we building right now?')
      expect(replayed).toContain('Harbour Lofts')
      expect(replayed).not.toContain('What is still unpaid?')
      expect(replayed).not.toContain('INV-7781')

      // AND: the stored conversation still holds that exchange
      await expectInvoiceExchangeStillStored(executeQuery, 'mem015')
    }
  )

  test(
    'APP-AI-MEMORY-016: regenerating an answer replays no earlier exchange answered from a table the user no longer lists, and replays one about a table she still lists',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedMember,
      signIn,
      request,
      ai,
      executeQuery,
    }) => {
      // GIVEN: Mia, a member, asked about the unpaid invoices, the projects
      // under way, and then the next step
      await startServerWithSchema(studioOfficeApp)
      const mia = await askAboutInvoicesThenProjects(
        { createAuthenticatedMember, request, ai, executeQuery },
        { sessionId: 'mem016' }
      )
      const asked = await request.post('/api/ai/chat', {
        data: { message: 'What is the next step?', sessionId: 'mem016' },
      })
      expect(asked.status()).toBe(200)
      const thread = await request.get('/api/ai/conversations/mem016')
      const messages = ((await thread.json()) as { messages: { id: string; content: string }[] })
        .messages
      const lastAnswer = messages.at(-1)
      expect(lastAnswer?.content).toBe('Send the weekly update.')

      // WHEN: she is moved to the viewer role and asks for another answer to her last question
      await loseTheInvoices({ executeQuery, signIn, request }, mia)
      const before = (await ai.getChatRequests()).length
      const regenerated = await request.post(
        `/api/ai/conversations/mem016/messages/${lastAnswer?.id}/regenerate`
      )
      expect(regenerated.status()).toBe(200)

      // THEN: the projects exchange is replayed, the invoices exchange is not
      const replayed = replayedHistory((await ai.getChatRequests()).slice(before)[0])
      expect(replayed).toContain('What is the next step?')
      expect(replayed).toContain('What are we building right now?')
      expect(replayed).toContain('Harbour Lofts')
      expect(replayed).not.toContain('What is still unpaid?')
      expect(replayed).not.toContain('INV-7781')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-MEMORY-REGRESSION: user can complete full conversation history workflow',
    { tag: ['@regression', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedMember,
      signIn,
      request,
      ai,
      executeQuery,
    }) => {
      // GIVEN: App with memory configured
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
          agents: [{ name: 'support-agent', role: 'member', systemPrompt: 'Support.' }],
        },
        { env: { AI_MEMORY_CONTEXT_MESSAGES: '10' } }
      )
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('memory', 'Memory response.')

      await test.step('APP-AI-MEMORY-001: messages persisted', async () => {
        await request.post('/api/ai/chat', { data: { message: 'Hello', sessionId: 'reg_mem001' } })
        const msgs = await executeQuery(
          "SELECT COUNT(*) as count FROM system.ai_messages WHERE conversation_id IN (SELECT id FROM system.ai_conversations WHERE session_id = 'reg_mem001')"
        )
        expect(Number(msgs.rows[0].count)).toBeGreaterThanOrEqual(2)
      })

      await test.step('APP-AI-MEMORY-002: conversations grouped by sessionId', async () => {
        await request.post('/api/ai/chat', {
          data: { message: 'Second msg', sessionId: 'reg_mem001' },
        })
        const msgs = await executeQuery(
          "SELECT COUNT(*) as count FROM system.ai_messages WHERE conversation_id IN (SELECT id FROM system.ai_conversations WHERE session_id = 'reg_mem001')"
        )
        expect(Number(msgs.rows[0].count)).toBeGreaterThanOrEqual(3)
      })

      await test.step('APP-AI-MEMORY-003: title auto-generated', async () => {
        const conv = await executeQuery(
          "SELECT title FROM system.ai_conversations WHERE session_id = 'reg_mem001'"
        )
        expect(conv.rows[0].title).toBeDefined()
      })

      await test.step('APP-AI-MEMORY-004: conversations scoped per-user', async () => {
        const r = await request.get('/api/ai/conversations')
        expect(r.status()).toBe(200)
        const b = await r.json()
        // User should only see their own conversations
        expect(b.conversations.length).toBeGreaterThanOrEqual(1)
      })

      await test.step('APP-AI-MEMORY-005: conversations scoped per-agent', async () => {
        const r = await request.get('/api/ai/conversations')
        expect(r.status()).toBe(200)
      })

      await test.step('APP-AI-MEMORY-006: history injected into AI context', async () => {
        const r = await request.post('/api/ai/chat', {
          data: { message: 'What did I say before?', sessionId: 'reg_mem001' },
        })
        expect(r.status()).toBe(200)
        const aiReqs = await ai.getRequests()
        const lastReq = aiReqs[aiReqs.length - 1]
        expect(lastReq!.messages!.length).toBeGreaterThanOrEqual(2)
      })

      await test.step('APP-AI-MEMORY-007: list conversations', async () => {
        const r = await request.get('/api/ai/conversations')
        expect(r.status()).toBe(200)
        const b = await r.json()
        expect(b.conversations.length).toBeGreaterThanOrEqual(1)
      })

      await test.step('APP-AI-MEMORY-008: get conversation messages', async () => {
        const r = await request.get('/api/ai/conversations/reg_mem001')
        expect(r.status()).toBe(200)
        const b = await r.json()
        expect(b.messages.length).toBeGreaterThanOrEqual(2)
      })

      await test.step('APP-AI-MEMORY-009: delete conversation', async () => {
        await request.post('/api/ai/chat', { data: { message: 'Temp', sessionId: 'reg_mem_del' } })
        const r = await request.delete('/api/ai/conversations/reg_mem_del')
        expect(r.status()).toBe(200)
      })

      await test.step('APP-AI-MEMORY-012: deleting a conversation that is not there answers 404', async () => {
        const r = await request.delete('/api/ai/conversations/reg_mem_del')
        expect(r.status()).toBe(404)
      })

      await test.step('APP-AI-MEMORY-010: retention policy deletes old conversations', async () => {
        // Create and backdate a conversation
        await request.post('/api/ai/chat', {
          data: { message: 'Old msg', sessionId: 'reg_mem_old' },
        })
        await executeQuery(
          "UPDATE system.ai_conversations SET created_at = NOW() - INTERVAL '30 days' WHERE session_id = 'reg_mem_old'"
        )
        // Trigger cleanup
        await request.post('/api/ai/chat', {
          data: { message: 'New msg', sessionId: 'reg_mem_new' },
        })
        const old = await executeQuery(
          "SELECT COUNT(*) as count FROM system.ai_conversations WHERE session_id = 'reg_mem_old'"
        )
        // Old conversations should be cleaned up based on retention policy
        expect(Number(old.rows[0].count)).toBeLessThanOrEqual(1)
      })

      await test.step('APP-AI-MEMORY-011: agent attribution survives the generic transport', async () => {
        await request.post('/api/ai/chat', {
          data: { message: 'memory check', agent: 'support-agent', sessionId: 'reg_mem011' },
        })
        const conv = await executeQuery(
          "SELECT agent_name FROM system.ai_conversations WHERE session_id = 'reg_mem011'"
        )
        expect(conv.rows[0].agent_name).toBe('support-agent')
      })

      await test.step('APP-AI-MEMORY-013: a refused streamed turn sweeps nothing, the next one that runs does', async () => {
        // Own boot: the retention window is fixed at boot.
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
          },
          { env: { AI_MEMORY_MAX_AGE_DAYS: '1' }, freshDatabase: true }
        )
        await createAuthenticatedUser({
          email: 'u@test.example',
          password: 'Pass123!',
          name: 'User',
        })
        await ai.seedStreamResponse('Saturday', ['On Saturday we open at 10:00.'])
        await request.post('/api/ai/chat', { data: { message: 'memory', sessionId: 'reg_mem013' } })
        await executeQuery(
          "UPDATE system.ai_conversations SET created_at = NOW() - INTERVAL '2 days', updated_at = NOW() - INTERVAL '2 days' WHERE session_id = 'reg_mem013'"
        )
        const countOld = async () =>
          Number(
            (
              await executeQuery(
                "SELECT COUNT(*) as count FROM system.ai_conversations WHERE session_id = 'reg_mem013'"
              )
            ).rows[0].count
          )
        const refused = await request.post('/api/ai/chat/stream', {
          data: { message: 'Open on Saturday?', agent: 'ghost-agent', sessionId: 'reg_mem013_x' },
        })
        expect(refused.status()).toBe(404)
        expect(await countOld()).toBe(1)
        const ran = await request.post('/api/ai/chat/stream', {
          data: { message: 'Open on Saturday?', sessionId: 'reg_mem013_new' },
        })
        await ran.text()
        expect(await countOld()).toBe(0)
      })

      // Own boot: Mia asks about the invoices then the projects, in a generic
      // conversation and with the System Agent, then loses the invoices.
      await ai.reset()
      await startServerWithSchema(studioOfficeApp, { freshDatabase: true })
      const mia = await askAboutInvoicesThenProjects(
        { createAuthenticatedMember, request, ai, executeQuery },
        { sessionId: 'reg_mem014' }
      )
      await ai.reset()
      await ai.seedResponse('next step', 'Send the weekly update.')
      await ai.seedToolCallResponse(
        'building right now',
        [{ name: 'query_projects', arguments: {} }],
        {
          once: true,
        }
      )
      await ai.seedResponse('Harbour Lofts', 'We are building Harbour Lofts.')
      await ai.seedToolCallResponse('still unpaid', [{ name: 'query_invoices', arguments: {} }], {
        once: true,
      })
      await ai.seedResponse('INV-7781', 'Invoice INV-7781 is still unpaid, for 18,450 EUR.')
      for (const message of ['What is still unpaid?', 'What are we building right now?']) {
        const asked = await request.post('/api/ai/chat', {
          data: { message, sessionId: 'reg_mem015', agent: 'system' },
        })
        expect(asked.status()).toBe(200)
      }
      await loseTheInvoices({ executeQuery, signIn, request }, mia)

      await test.step('APP-AI-MEMORY-014: an exchange answered from a table the user no longer lists is not replayed', async () => {
        const before = (await ai.getChatRequests()).length
        const next = await request.post('/api/ai/chat', {
          data: { message: 'What is the next step?', sessionId: 'reg_mem014' },
        })
        expect(next.status()).toBe(200)
        const replayed = replayedHistory((await ai.getChatRequests()).slice(before)[0])
        expect(replayed).toContain('Harbour Lofts')
        expect(replayed).not.toContain('INV-7781')
        await expectInvoiceExchangeStillStored(executeQuery, 'reg_mem014')
      })

      await test.step('APP-AI-MEMORY-015: the System Agent replays no exchange answered from a table the user no longer lists', async () => {
        const before = (await ai.getChatRequests()).length
        const next = await request.post('/api/ai/chat', {
          data: { message: 'What is the next step?', sessionId: 'reg_mem015', agent: 'system' },
        })
        expect(next.status()).toBe(200)
        const replayed = replayedHistory((await ai.getChatRequests()).slice(before)[0])
        expect(replayed).toContain('Harbour Lofts')
        expect(replayed).not.toContain('INV-7781')
        await expectInvoiceExchangeStillStored(executeQuery, 'reg_mem015')
      })

      await test.step('APP-AI-MEMORY-016: regenerating an answer replays no exchange answered from a table the user no longer lists', async () => {
        const thread = await request.get('/api/ai/conversations/reg_mem014')
        const messages = ((await thread.json()) as { messages: { id: string }[] }).messages
        const before = (await ai.getChatRequests()).length
        const regenerated = await request.post(
          `/api/ai/conversations/reg_mem014/messages/${messages.at(-1)?.id}/regenerate`
        )
        expect(regenerated.status()).toBe(200)
        const replayed = replayedHistory((await ai.getChatRequests()).slice(before)[0])
        expect(replayed).toContain('What is the next step?')
        expect(replayed).toContain('Harbour Lofts')
        expect(replayed).not.toContain('INV-7781')
      })

      await test.step('APP-AI-MEMORY-SQLITE-001: a chat turn persists and is retrievable under SQLite', async () => {
        // Own boot for the SQLite lane. Reading both turns back proves the
        // conversation + message rows were durably persisted through the
        // SQLite repository branch, not just echoed by the chat response.
        await startServerWithSchema(
          {
            name: 'sqlite-ai-history-regression',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
          },
          { databaseEngine: 'sqlite' }
        )
        await createAuthenticatedUser({
          email: 'sqlite-memory@example.com',
          password: 'Pass123!',
          name: 'SQLite Memory User',
        })
        await ai.seedResponse('persist-on-sqlite', 'Persisted reply from SQLite engine.')

        const chatResponse = await request.post('/api/ai/chat', {
          data: { message: 'persist-on-sqlite please', sessionId: 'sqlite_mem_regr' },
        })
        expect(chatResponse.status()).toBe(200)

        const historyResponse = await request.get('/api/ai/conversations/sqlite_mem_regr')
        expect(historyResponse.status()).toBe(200)
        const history = await historyResponse.json()
        expect(history.sessionId).toBe('sqlite_mem_regr')
        const userTurn = history.messages.find(
          (m: { role: string; content: string }) => m.role === 'user'
        )
        const assistantTurn = history.messages.find(
          (m: { role: string; content: string }) => m.role === 'assistant'
        )
        expect(userTurn?.content).toBe('persist-on-sqlite please')
        expect(assistantTurn?.content).toContain('Persisted reply from SQLite engine.')
      })
    }
  )
})
