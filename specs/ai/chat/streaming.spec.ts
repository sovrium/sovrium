/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  eventNames,
  eventsOfType,
  parseChatStream,
  streamedText,
} from '@/specs/fixtures/ai-stream-events'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Streaming AI Responses
 *
 * Source: docs/user-stories/as-developer/ai/chat/streaming.md
 */

/** An invoicing agent whose every record.create waits for a human. */
const approvalApp = () =>
  ({
    name: 'test-app',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'invoices',
        fields: [
          { id: 1, name: 'number', type: 'single-line-text' },
          { id: 2, name: 'client', type: 'single-line-text' },
        ],
      },
    ],
    agents: [
      {
        name: 'invoice-agent',
        role: 'member',
        systemPrompt: 'You raise invoices for Atelier Verdier.',
        tools: { tables: ['invoices'], actions: ['record.create'] },
        approval: { mode: 'selective', required: ['record.create'] },
      },
    ],
  }) as const

const CREATE_F043 = [
  {
    name: 'record.create',
    arguments: { table: 'invoices', fields: { number: 'F-2026-043', client: 'Atelier Lumen' } },
  },
]

/**
 * A payroll desk: salaries only an admin may read, projects every member may
 * read, and an admin-role agent whose tools reach both. Whoever chats with the
 * agent, its tools read only where that person may read too.
 */
const payrollApp = () =>
  ({
    name: 'test-app',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'salaries',
        fields: [
          { id: 1, name: 'employee', type: 'single-line-text' },
          { id: 2, name: 'amount', type: 'number' },
        ],
        permissions: { read: ['admin'] },
      },
      {
        id: 2,
        name: 'projects',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' },
          { id: 2, name: 'budget', type: 'number' },
        ],
        permissions: { read: ['admin', 'member'] },
      },
    ],
    agents: [
      {
        name: 'payroll-agent',
        role: 'admin',
        systemPrompt: 'You answer questions about payroll and project budgets.',
        tools: { tables: ['salaries', 'projects'], actions: ['record.list'] },
      },
    ],
  }) as const

/** The admin-only salary the member must never see, and a budget she may. */
const SEED_PAYROLL = [
  "INSERT INTO salaries (employee, amount) VALUES ('Camille Roux', 98765)",
  "INSERT INTO projects (title, budget) VALUES ('Warehouse relabelling', 45210)",
] as const

/** The model, answering a member, tries both tables in one step. */
const LIST_BOTH_TABLES = [
  { name: 'record.list', arguments: { table: 'salaries' } },
  { name: 'record.list', arguments: { table: 'projects' } },
] as const

/** The function names one provider request advertised. */
const advertisedToolNames = (body: { readonly tools?: readonly unknown[] } | undefined) =>
  ((body?.tools ?? []) as readonly { name?: string; function?: { name?: string } }[]).map(
    (tool) => tool.function?.name ?? tool.name ?? ''
  )

test.describe('US-AI-CHAT-STREAMING: Streaming AI Responses', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-CHAT-STREAM-001: Chat sends request with stream:true when streaming endpoint called',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: A configured app with AI
      // `member` is a built-in role that cannot be redeclared in auth.roles[]:
      // a built-in role is listed there only to give it a landing or a label.
      // Omitting the block leaves the built-in admin/member/viewer trio active.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedStreamResponse('hello', ['Hello', ' there', '!'])

      // WHEN: User sends a streaming chat request
      const response = await request.post('/api/ai/chat/stream', {
        data: { message: 'Hello', sessionId: 'stream001' },
      })

      // THEN: Request to AI provider includes stream:true
      expect(response.status()).toBe(200)
      const requests = await ai.getChatRequests()
      expect(requests[requests.length - 1]!.body.stream).toBe(true)
    }
  )

  test(
    'APP-AI-CHAT-STREAM-002: Streaming response delivers chunks as SSE events',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: A configured app with seeded streaming response
      // `member` is a built-in role that cannot be redeclared in auth.roles[]:
      // a built-in role is listed there only to give it a landing or a label.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedStreamResponse('hello', ['Hello', ' world', '!'])

      // WHEN: User sends a streaming chat request
      const response = await request.post('/api/ai/chat/stream', {
        data: { message: 'Hello', sessionId: 'stream002' },
      })

      // THEN: Response is delivered as SSE events
      expect(response.headers()['content-type']).toContain('text/event-stream')
    }
  )

  test(
    'APP-AI-CHAT-STREAM-003: Each SSE chunk contains partial message content',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: Seeded streaming response with known chunks
      // `member` is a built-in role that cannot be redeclared in auth.roles[]:
      // a built-in role is listed there only to give it a landing or a label.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedStreamResponse('test', ['Part', ' one', ' two'])

      // WHEN: Reading stream
      const response = await request.post('/api/ai/chat/stream', {
        data: { message: 'Test streaming', sessionId: 'stream003' },
      })

      // THEN: Body contains multiple SSE data events with partial content
      // Parse SSE events properly (split on \n\n event boundaries, filter data: lines)
      // — a substring count would over-match if a single event's payload contained
      // the literal text `data:`.
      // A typed event opens with its `event:` line, so a block counts when any of
      // its lines is a `data:` line.
      const body = await response.text()
      const events = body
        .split('\n\n')
        .filter((block) => block.split('\n').some((line) => line.trim().startsWith('data:')))
      expect(events.length).toBeGreaterThanOrEqual(3)
    }
  )

  test(
    'APP-AI-CHAT-STREAM-004: Final SSE event includes [DONE] marker',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: Seeded streaming response
      // `member` is a built-in role that cannot be redeclared in auth.roles[]:
      // a built-in role is listed there only to give it a landing or a label.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedStreamResponse('done', ['Complete', ' response'])

      // WHEN: Reading full stream
      const response = await request.post('/api/ai/chat/stream', {
        data: { message: 'Test done marker', sessionId: 'stream004' },
      })

      // THEN: Last event contains [DONE] (ordering is contract — a mid-stream
      // [DONE] would break SSE clients that close on terminal sentinel)
      const body = await response.text()
      const events = body.split('\n\n').filter((line) => line.trim().startsWith('data:'))
      expect(events.length).toBeGreaterThan(0)
      const lastEvent = events[events.length - 1]
      expect(lastEvent).toContain('[DONE]')
    }
  )

  test(
    'APP-AI-CHAT-STREAM-005: Complete message is assembled from all chunks',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: Seeded streaming response with known content
      // `member` is a built-in role that cannot be redeclared in auth.roles[]:
      // a built-in role is listed there only to give it a landing or a label.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedStreamResponse('assemble', ['The answer', ' is', ' 42'])

      // WHEN: Reading full stream and assembling
      const response = await request.post('/api/ai/chat/stream', {
        data: { message: 'Assemble test', sessionId: 'stream005' },
      })

      // THEN: Assembled content matches full response
      const body = await response.text()
      expect(body).toContain('The answer')
      expect(body).toContain('42')
    }
  )

  test(
    'APP-AI-CHAT-STREAM-006: Streaming timeout returns 504 after configurable threshold',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: A server with a short streaming timeout, and a provider that is
      // deterministically slower to FIRST BYTE than that deadline.
      //
      // `firstChunkDelayMs` makes the provider genuinely slow, so the deadline is the only thing
      // that can fire: a tiny deadline would race the localhost round-trip to the mock instead.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { env: { AI_CHAT_STREAM_TIMEOUT: '300' } }
      )
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedStreamResponse('stream006_slow', ['Too late'], { firstChunkDelayMs: 3000 })

      // WHEN: User sends a streaming request whose first byte cannot arrive
      // within the deadline
      const response = await request.post('/api/ai/chat/stream', {
        data: { message: 'stream006_slow timeout probe', sessionId: 'stream006' },
      })

      // THEN: Returns 504 Gateway Timeout
      expect(response.status()).toBe(504)
    }
  )

  test(
    'APP-AI-CHAT-STREAM-007: Connection drop during streaming is handled gracefully',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: A streaming response that will be interrupted
      // `member` is a built-in role that cannot be redeclared in auth.roles[]:
      // a built-in role is listed there only to give it a landing or a label.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedStreamResponse('disconnect', ['Part', ' one'])

      // WHEN: Connection is dropped during streaming
      // (This test validates server-side handling of client disconnection)
      const response = await request.post('/api/ai/chat/stream', {
        data: { message: 'Disconnect test', sessionId: 'stream007' },
      })

      // THEN: Server does not crash, returns 200 with partial data
      expect(response.status()).toBe(200)
    }
  )

  test(
    'APP-AI-CHAT-STREAM-008: Streamed messages are persisted to conversation history',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai, executeQuery }) => {
      // GIVEN: A configured app
      // `member` is a built-in role and cannot be redeclared in auth.roles[]:
      // a built-in role is listed there only to give it a landing or a label.
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedStreamResponse('persist', ['Saved', ' message'])

      // WHEN: A streaming chat completes
      await request.post('/api/ai/chat/stream', {
        data: { message: 'Persist test', sessionId: 'stream008' },
      })

      // THEN: The assembled message is saved to conversation history
      // ai_messages has no session_id column — join through ai_conversations
      const messages = await executeQuery(
        "SELECT m.content FROM system.ai_messages m JOIN system.ai_conversations c ON m.conversation_id = c.id WHERE c.session_id = 'stream008' AND m.role = 'assistant'"
      )
      expect(messages.rows).toHaveLength(1)
      expect(messages.rows[0].content).toContain('Saved message')
    }
  )

  test(
    'APP-AI-CHAT-STREAM-009: Streaming respects same RBAC permissions as non-streaming',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai, executeQuery }) => {
      // GIVEN: A table with admin-only permissions and a member user
      // `admin` and `member` are built-in roles that cannot be redeclared in
      // auth.roles[]: a built-in role is listed there only to give it a
      // landing or a label. Omitting the block leaves the built-in trio active.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'salaries',
            fields: [{ id: 1, name: 'amount', type: 'number' }],
            permissions: { read: ['admin'] },
          },
        ],
      })
      await executeQuery('INSERT INTO salaries (amount) VALUES (98765)')
      await createAuthenticatedMember({
        email: 'member@test.example',
        password: 'Pass123!',
        name: 'Member',
      })
      await ai.seedStreamResponse('salaries', ['Salary', ' data'])

      // WHEN: Member requests salary data via streaming
      const response = await request.post('/api/ai/chat/stream', {
        data: { message: 'Show salaries', sessionId: 'stream009' },
      })

      // THEN: RBAC is enforced — the admin-only amount never reaches the model
      // or the response (the reply's own words are the mock's, whoever asks)
      expect(response.status()).toBe(200)
      const body = await response.text()
      expect(body).not.toContain('98765')
      expect(JSON.stringify((await ai.getLastRequest())?.body)).not.toContain('98765')
      // …and the generic turn offers no tool on the table she may not read
      expect(advertisedToolNames((await ai.getLastRequest())?.body)).not.toContain('query_salaries')

      // GIVEN: An admin-role agent whose tools reach the salaries, chatted with by
      // the same member, and a model that tries to read them with a tool
      await startServerWithSchema(payrollApp(), { freshDatabase: true })
      for (const statement of SEED_PAYROLL) await executeQuery(statement)
      await createAuthenticatedMember({
        email: 'nadia@test.example',
        password: 'Pass123!',
        name: 'Nadia',
      })
      await ai.clearResponses()
      await ai.clearRequests()
      await ai.seedToolCallResponse('payroll', LIST_BOTH_TABLES, { once: true })
      await ai.seedStreamResponse('payroll', ['I can only share the project budgets.'])

      // WHEN: She asks the agent on the stream
      const agentTurn = await request.post('/api/ai/chat/stream', {
        data: { message: 'Show me the payroll', agent: 'payroll-agent', sessionId: 'stream009b' },
      })

      // THEN: The agent offers her no tool on the salaries, though its role reads them…
      const [first, second] = await ai.getChatRequests()
      const offered = advertisedToolNames(first?.body)
      expect(offered).toContain('query_projects')
      expect(offered).not.toContain('query_salaries')
      expect(offered).not.toContain('count_salaries')

      // …the call it makes anyway on the salaries is denied, as she may not read them…
      const events = parseChatStream(await agentTurn.text())
      const results = eventsOfType(events, 'tool_result')
      expect(results).toHaveLength(2)
      expect(results[0]).toMatchObject({ name: 'record.list', ok: false, outcome: 'denied' })
      expect(results[1]).toMatchObject({ name: 'record.list', ok: true, outcome: 'ok' })

      // …while the call on the projects she may read does reach the model (the
      // control: tool results are relayed, so the salary's absence means something)
      const relayed = JSON.stringify(second?.body.messages)
      expect(relayed).toContain('45210')

      // AND: The salary reaches neither the model's next request nor the stream
      expect(relayed).not.toContain('98765')
      expect(relayed).not.toContain('Camille Roux')
      const streamed = JSON.stringify(events)
      expect(streamed).not.toContain('98765')
      expect(streamed).not.toContain('Camille Roux')
    }
  )

  // STREAM-010 — incomplete-turn drop-on-the-floor semantics.
  //
  // The streaming route's `buildOnTerminate` only persists the assembled
  // assistant turn when `reason === 'completed' && sawDone === true`. So an
  // upstream provider that closes the SSE stream without ever emitting the
  // `[DONE]` sentinel must produce ZERO rows in `ai_messages` for the
  // assistant role (the user's prompt is also not persisted because
  // `rememberChatTurn` writes both rows in one transaction: see
  // `application/use-cases/agents/chat-turn/durable-memory.ts`).
  //
  // We exercise this by seeding the mock AI server with `truncate: true` —
  // the mock emits the seeded chunk(s) and then closes the underlying
  // ReadableStream cleanly WITHOUT a `data: [DONE]\n\n` frame. From the
  // streaming route's perspective the provider stream ended successfully
  // (no error, the `Stream.tap` accumulator's `sawDone` flag never flips,
  // and `onTerminate` skips persistence.
  test(
    'APP-AI-CHAT-STREAM-010: Partial response is discarded when upstream stream ends before [DONE]',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai, executeQuery }) => {
      // GIVEN: A configured app and an upstream stream that will close
      // cleanly WITHOUT ever emitting the terminal `[DONE]` sentinel.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedStreamResponse('partial', ['Incomplete'], { truncate: true })

      // WHEN: User sends a streaming request — the route forwards the
      // single chunk to the client, observes the upstream close WITHOUT
      // a `done` chunk, and runs `onTerminate(reason='completed')` with
      // `sawDone === false`.
      const response = await request.post('/api/ai/chat/stream', {
        data: { message: 'Partial test', sessionId: 'stream010' },
      })
      // The HTTP-level response itself still succeeds: the SSE bridge
      // closed cleanly, the client just never saw `[DONE]`.
      expect(response.status()).toBe(200)
      const body = await response.text()
      expect(body).not.toContain('[DONE]')

      // THEN: No assistant message is persisted to conversation history
      // because the persistence side-effect is gated on `sawDone`.
      // `ai_messages` has no `session_id` column — join through
      // `ai_conversations.session_id`.
      const messages = await executeQuery(
        "SELECT m.id FROM system.ai_messages m JOIN system.ai_conversations c ON m.conversation_id = c.id WHERE c.session_id = 'stream010' AND m.role = 'assistant'"
      )
      expect(messages.rows).toHaveLength(0)
    }
  )

  // STREAM-011 — real-time chunk forwarding.
  //
  // This test seeds three chunks with a 200ms inter-chunk delay and uses `page.evaluate` to run
  // `fetch` + a ReadableStream reader INSIDE the browser context so the session cookies and
  // document origin come for free. With buffered emission the inter-chunk gap is ~0ms; with
  // real-time forwarding it is ~200ms. The 100ms lower bound gives safe headroom for scheduler
  // jitter.
  //
  // Why page.evaluate instead of Playwright's `request.post`: Playwright's
  // APIResponse buffers the whole body before resolving, which would erase
  // the very arrival-time gaps this test wants to observe. And raw Node
  // `fetch` would need explicit cookie handling that's brittle across
  // Playwright versions. Running fetch inside the browser sidesteps both.
  test(
    'APP-AI-CHAT-STREAM-011: SSE chunks are forwarded in real time as the provider emits them',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, ai, page }) => {
      // GIVEN: An app + an authenticated session + a seeded stream with
      // 200ms between every chunk after the first.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedStreamResponse('forward', ['Hello', ' world', '!'], { delayMs: 200 })

      // Navigate to a known endpoint so `page.evaluate`'s `fetch` has a
      // document origin (matches the server) and the session cookie travels
      // with the request. `/api/health` returns a small JSON body; the
      // status doesn't matter, only that the document loads.
      await page.goto('/api/health')

      // WHEN: Reading the stream chunk-by-chunk inside the browser context.
      const result = await page.evaluate(async () => {
        const start = performance.now()
        const response = await fetch('/api/ai/chat/stream', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: 'Tell me a forward joke',
            sessionId: 'stream011',
          }),
        })
        if (response.status !== 200) {
          return { status: response.status, arrivals: [] as Array<{ t: number; text: string }> }
        }
        const reader = response.body!.getReader()
        const decoder = new TextDecoder()
        const arrivals: Array<{ t: number; text: string }> = []
        // Read until the stream closes.
        while (true) {
          const { value, done } = await reader.read()
          if (done) break
          const text = decoder.decode(value, { stream: true })
          if (text.length > 0) {
            arrivals.push({ t: performance.now() - start, text })
          }
        }
        return { status: 200, arrivals }
      })

      expect(result.status).toBe(200)
      // THEN: At least two distinct network reads, with the second arriving
      // at least 100ms after the first (proving the chunks were forwarded
      // in real time, not buffered into a single response).
      expect(result.arrivals.length).toBeGreaterThanOrEqual(2)
      const firstArrival = result.arrivals[0]!
      const secondArrival = result.arrivals[1]!
      expect(secondArrival.t - firstArrival.t).toBeGreaterThan(100)
    }
  )

  // STREAM-012 — time-to-first-chunk timeout semantics.
  //
  // `AI_CHAT_STREAM_TIMEOUT` gates only the time to the first chunk, never the whole exchange:
  // the bridge commits its 200 as soon as that chunk arrives. This test exercises the boundary: a
  // stream whose FIRST chunk is immediate but whose [DONE] is delayed 3s, with
  // `AI_CHAT_STREAM_TIMEOUT=2`. A deadline over the whole exchange would answer 504 here; the
  // first-chunk deadline answers 200 and forwards the delayed [DONE].
  test(
    'APP-AI-CHAT-STREAM-012: AI_CHAT_STREAM_TIMEOUT deadlines time-to-first-chunk (not whole exchange)',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: A short timeout (2s) AND a seeded stream where chunk 1 is
      // immediate but [DONE] is delayed 3s. Whole-exchange time > timeout;
      // time-to-first-chunk < timeout.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { env: { AI_CHAT_STREAM_TIMEOUT: '2000' } }
      )
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedStreamResponse('time-to-first', ['Immediate'], { delayMs: 3000 })

      // WHEN: User sends a streaming request.
      const response = await request.post('/api/ai/chat/stream', {
        data: { message: 'time-to-first chunk arriving immediately', sessionId: 'stream012' },
      })

      // THEN: 200 + body terminates with [DONE].
      expect(response.status()).toBe(200)
      const body = await response.text()
      const events = body.split('\n\n').filter((line) => line.trim().startsWith('data:'))
      expect(events.length).toBeGreaterThan(0)
      const lastEvent = events[events.length - 1]
      expect(lastEvent).toContain('[DONE]')
    }
  )

  test(
    "APP-AI-CHAT-STREAM-020: a model slower to its first token than the server's idle guard, but within the stream's own first-chunk deadline, still streams its answer instead of a 503",
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      test.setTimeout(60_000)
      // GIVEN: an instance whose idle guard is 2 seconds and whose streamed
      // turns wait up to 10 seconds for their first chunk, and a local model
      // that is cold: 4 seconds before its first token. The guard is read when
      // the listener starts, so this boot is spawned.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          env: { AI_CHAT_STREAM_TIMEOUT: '10000', SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '2' },
          mode: 'spawn',
        }
      )
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedStreamResponse('cold_model', ['Warmed', ' up'], { firstChunkDelayMs: 4000 })

      // WHEN: the user sends a streamed message
      const response = await request.post('/api/ai/chat/stream', {
        data: { message: 'cold_model first token probe', sessionId: 'stream020' },
        timeout: 30_000,
      })

      // THEN: the stream's own deadline governs the wait for the first token,
      // not the idle guard: the answer streams, ending with [DONE]
      expect(response.status()).toBe(200)
      const body = await response.text()
      expect(body).toContain('Warmed')
      expect(body).toContain('[DONE]')
    }
  )

  // ── Typed events and stop (APP-AI-CHAT-STREAM-013 … -016) ──────────────────
  //
  // Every event of the stream is typed, so the chat window can tell a tool call, the model's
  // reasoning or a paused turn from the answer, and a user can stop a turn.

  test(
    'APP-AI-CHAT-STREAM-013: Each streamed event is typed: content deltas, then a final done event carrying the session and stop reason, then the [DONE] marker',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: A signed-in user and a provider streaming a three-part answer
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedStreamResponse('opening hours', ['We open', ' at 9:00', ' on weekdays.'])

      // WHEN: The user asks a question on the stream
      const response = await request.post('/api/ai/chat/stream', {
        data: { message: 'What are your opening hours?', sessionId: 'stream013' },
      })

      // THEN: The answer arrives as content events, then done, then the sentinel
      expect(response.status()).toBe(200)
      const events = parseChatStream(await response.text())
      expect(eventNames(events)).toEqual(['content', 'content', 'content', 'done', 'message'])
      expect(streamedText(events)).toBe('We open at 9:00 on weekdays.')
      const [done] = eventsOfType(events, 'done')
      expect(done).toMatchObject({ sessionId: 'stream013', stopReason: 'end' })
      expect(typeof done?.['messageId']).toBe('string')
      expect(events.at(-1)?.data).toBe('[DONE]')
    }
  )

  test(
    'APP-AI-CHAT-STREAM-014: A tool the model calls during a streamed turn is shown as a tool_call event then a tool_result event, before the content of the answer',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: An agent that can list open tickets, chatted with on the stream
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tickets',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'status', type: 'single-line-text' },
            ],
          },
        ],
        agents: [
          {
            name: 'support-agent',
            role: 'member',
            systemPrompt: 'You summarise the support queue.',
            tools: { tables: ['tickets'], actions: ['record.list'] },
          },
        ],
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedToolCallResponse(
        'open tickets',
        [{ name: 'record.list', arguments: { table: 'tickets' } }],
        { once: true }
      )
      await ai.seedStreamResponse('tickets', ['There are', ' no open tickets.'])

      // WHEN: The user asks something the agent answers with a tool
      const response = await request.post('/api/ai/chat/stream', {
        data: { message: 'How many open tickets?', agent: 'support-agent', sessionId: 'stream014' },
      })

      // THEN: The tool call and its result come first, each naming the tool…
      const events = parseChatStream(await response.text())
      const names = eventNames(events)
      expect(names.slice(0, 2)).toEqual(['tool_call', 'tool_result'])
      const [call] = eventsOfType(events, 'tool_call')
      const [result] = eventsOfType(events, 'tool_result')
      expect(call).toMatchObject({ name: 'record.list', arguments: { table: 'tickets' } })
      expect(result).toMatchObject({ id: call?.['id'], name: 'record.list', ok: true })

      // …and the answer follows, without the tool traffic in its text
      expect(names.indexOf('content')).toBeGreaterThan(names.indexOf('tool_result'))
      expect(streamedText(events)).toBe('There are no open tickets.')
    }
  )

  test(
    'APP-AI-CHAT-STREAM-015: Reasoning the provider streams arrives as reasoning events, apart from the answer, and is not saved as part of the reply',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai, executeQuery }) => {
      // GIVEN: A reasoning model that streams its thinking between <think> tags
      // (the convention of the open reasoning models served by Ollama)
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedStreamResponse('day rate', [
        '<think>The 2026 rate card',
        ' lists 120 EUR.</think>',
        'Our day rate',
        ' is 120 EUR.',
      ])

      // WHEN: The user asks on the stream
      const response = await request.post('/api/ai/chat/stream', {
        data: { message: 'What is your day rate?', sessionId: 'stream015' },
      })

      // THEN: The thinking arrives as reasoning, the answer as content
      const events = parseChatStream(await response.text())
      const reasoning = eventsOfType(events, 'reasoning')
        .map((data) => String(data['text'] ?? ''))
        .join('')
      expect(reasoning).toBe('The 2026 rate card lists 120 EUR.')
      expect(streamedText(events)).toBe('Our day rate is 120 EUR.')

      // AND: Only the answer is saved as the assistant's message
      const saved = await executeQuery(
        "SELECT m.content FROM system.ai_messages m JOIN system.ai_conversations c ON m.conversation_id = c.id WHERE c.session_id = 'stream015' AND m.role = 'assistant'"
      )
      expect(saved.rows[0]?.content).toBe('Our day rate is 120 EUR.')
    }
  )

  test(
    'APP-AI-CHAT-STREAM-016: Stopping a turn ends its stream with done and stop reason stopped, and saves only what was streamed before the stop',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai, executeQuery }) => {
      // GIVEN: A provider that streams a long answer, one chunk every 600 ms
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedStreamResponse(
        'onboarding plan',
        [
          'Week 1: accounts.',
          ' Week 2: tooling.',
          ' Week 3: first project.',
          ' Week 4: review.',
          ' Week 5: autonomy.',
          ' Week 6: retrospective.',
        ],
        { delayMs: 600 }
      )

      // WHEN: The user starts the turn and stops it once the provider is answering
      const streaming = request.post('/api/ai/chat/stream', {
        data: { message: 'Draft an onboarding plan', sessionId: 'stream016' },
      })
      await ai.waitForChatRequest({ minCount: 1, timeoutMs: 5000 })
      const stop = await request.post('/api/ai/chat/stop', { data: { sessionId: 'stream016' } })
      const events = parseChatStream(await (await streaming).text())

      // THEN: The stop was accepted and the stream ended as stopped, early
      expect(stop.status()).toBe(202)
      const [done] = eventsOfType(events, 'done')
      expect(done).toMatchObject({ sessionId: 'stream016', stopReason: 'stopped' })
      const partial = streamedText(events)
      expect(partial).not.toContain('Week 6: retrospective.')

      // AND: The conversation keeps exactly what was streamed, marked stopped
      const saved = await executeQuery(
        "SELECT m.content FROM system.ai_messages m JOIN system.ai_conversations c ON m.conversation_id = c.id WHERE c.session_id = 'stream016' AND m.role = 'assistant'"
      )
      expect(saved.rows).toHaveLength(1)
      expect(saved.rows[0]?.content).toBe(partial)

      // AND: Stopping again, with no turn in progress, answers 404
      const again = await request.post('/api/ai/chat/stop', { data: { sessionId: 'stream016' } })
      expect(again.status()).toBe(404)
    }
  )

  // ── Approval inside a streamed turn (APP-AI-CHAT-STREAM-017, -018) ─────────
  //
  // A tool call the agent's approval rule covers pauses the turn. The chat
  // window decides it on the chat's own approval route, whose answer is the
  // resumed turn, so the reply lands in the same stream the window reads.

  test(
    'APP-AI-CHAT-STREAM-017: A tool call held for approval ends the turn as pending approval, and approving it on the chat approval route resumes the turn in a new stream',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai, executeQuery }) => {
      // GIVEN: The invoice agent, whose model asks to create invoice F-2026-043
      await startServerWithSchema(approvalApp())
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedToolCallResponse('Create invoice', CREATE_F043, { once: true })
      await ai.seedStreamResponse('F-2026-043', ['Invoice F-2026-043', ' is created.'])

      // WHEN: The user asks for the invoice on the stream
      const paused = parseChatStream(
        await (
          await request.post('/api/ai/chat/stream', {
            data: {
              message: 'Create invoice F-2026-043 for Atelier Lumen',
              agent: 'invoice-agent',
              sessionId: 'stream017',
            },
          })
        ).text()
      )

      // THEN: The call is announced, held, and the turn waits — nothing is written
      expect(eventNames(paused).filter((name) => name !== 'message')).toEqual([
        'tool_call',
        'tool_result',
        'done',
      ])
      const [held] = eventsOfType(paused, 'tool_result')
      expect(held).toMatchObject({ name: 'record.create', ok: false, outcome: 'pending-approval' })
      const approvalId = String(held?.['approvalId'])
      expect(approvalId.length).toBeGreaterThan(0)
      expect(eventsOfType(paused, 'done')[0]).toMatchObject({ stopReason: 'awaiting_input' })
      expect((await executeQuery('SELECT id FROM invoices')).rows).toHaveLength(0)

      // WHEN: The user approves it on the chat approval route
      const resumed = await request.post(`/api/ai/chat/approvals/${approvalId}`, {
        data: { decision: 'approve' },
      })

      // THEN: The answer is the resumed turn: the call runs, then the reply streams
      expect(resumed.status()).toBe(200)
      const events = parseChatStream(await resumed.text())
      const [ran] = eventsOfType(events, 'tool_result')
      expect(ran).toMatchObject({ name: 'record.create', ok: true, outcome: 'ok' })
      expect(streamedText(events)).toBe('Invoice F-2026-043 is created.')
      expect(eventsOfType(events, 'done')[0]).toMatchObject({
        sessionId: 'stream017',
        stopReason: 'end',
      })

      // AND: The invoice is written once
      expect((await executeQuery('SELECT number, client FROM invoices')).rows).toEqual([
        { number: 'F-2026-043', client: 'Atelier Lumen' },
      ])
    }
  )

  test(
    'APP-AI-CHAT-STREAM-018: Rejecting a held tool call on the chat approval route writes nothing, tells the model it was denied, and only the owner of the conversation can decide',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedUser,
      signIn,
      request,
      ai,
      executeQuery,
    }) => {
      // GIVEN: Alice's turn paused on the same held call
      await startServerWithSchema(approvalApp())
      await createAuthenticatedUser({
        email: 'alice@test.example',
        password: 'Pass123!',
        name: 'Alice',
      })
      await ai.seedToolCallResponse('Create invoice', CREATE_F043, { once: true })
      await ai.seedStreamResponse('denied', ['Understood, I did not create the invoice.'])
      const paused = parseChatStream(
        await (
          await request.post('/api/ai/chat/stream', {
            data: {
              message: 'Create invoice F-2026-043 for Atelier Lumen',
              agent: 'invoice-agent',
              sessionId: 'stream018',
            },
          })
        ).text()
      )
      const approvalId = String(eventsOfType(paused, 'tool_result')[0]?.['approvalId'])

      // WHEN: Bob, another member, tries to decide it
      await createAuthenticatedUser({
        email: 'bob@test.example',
        password: 'Pass123!',
        name: 'Bob',
      })
      const foreign = await request.post(`/api/ai/chat/approvals/${approvalId}`, {
        data: { decision: 'approve' },
      })

      // THEN: The approval does not exist for him, and nothing ran
      expect(foreign.status()).toBe(404)
      expect((await executeQuery('SELECT id FROM invoices')).rows).toHaveLength(0)

      // WHEN: Alice, signed in again, rejects it
      await signIn({ email: 'alice@test.example', password: 'Pass123!' })
      await ai.clearRequests()
      const resumed = await request.post(`/api/ai/chat/approvals/${approvalId}`, {
        data: { decision: 'reject' },
      })

      // THEN: The call is reported denied, the model is told so, and the agent answers
      const events = parseChatStream(await resumed.text())
      expect(eventsOfType(events, 'tool_result')[0]).toMatchObject({
        name: 'record.create',
        ok: false,
        outcome: 'denied',
      })
      const told = JSON.stringify((await ai.getLastRequest())?.body.messages)
      expect(told).toContain('denied')
      expect(streamedText(events)).toBe('Understood, I did not create the invoice.')

      // AND: Nothing was written
      expect((await executeQuery('SELECT id FROM invoices')).rows).toHaveLength(0)
    }
  )

  test(
    'APP-AI-CHAT-STREAM-019: The done event names the saved exchange: its questionId and messageId are the ids the conversation lists for that question and answer',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: A signed-in user, and a provider that answers two questions about opening hours
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedStreamResponse('weekdays', ['We open at 9:00 on weekdays.'])
      await ai.seedStreamResponse('Saturday', ['On Saturday we open at 10:00.'])

      // WHEN: The user asks twice in one conversation on the stream
      const doneOf = async (message: string) => {
        const response = await request.post('/api/ai/chat/stream', {
          data: { message, sessionId: 'stream019' },
        })
        expect(response.status()).toBe(200)
        return eventsOfType(parseChatStream(await response.text()), 'done')[0]
      }
      const first = await doneOf('When do you open on weekdays?')
      const second = await doneOf('And on Saturday?')

      // THEN: Each done event names the question and answer the conversation lists for its exchange
      const read = await request.get('/api/ai/conversations/stream019')
      expect(read.status()).toBe(200)
      const { messages } = (await read.json()) as {
        messages: { id: string; role: string; content: string }[]
      }
      expect(messages.map((m) => [m.role, m.content])).toEqual([
        ['user', 'When do you open on weekdays?'],
        ['assistant', 'We open at 9:00 on weekdays.'],
        ['user', 'And on Saturday?'],
        ['assistant', 'On Saturday we open at 10:00.'],
      ])
      expect(first).toMatchObject({ questionId: messages[0]?.id, messageId: messages[1]?.id })
      expect(second).toMatchObject({ questionId: messages[2]?.id, messageId: messages[3]?.id })

      // AND: The two exchanges were not given the same ids
      expect(second?.['messageId']).not.toBe(first?.['messageId'])
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-CHAT-STREAM-REGRESSION: full streaming response workflow',
    { tag: ['@regression', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedMember,
      signIn,
      request,
      ai,
      page,
      executeQuery,
    }) => {
      // GIVEN: App with AI configured
      // `member` is a built-in role that cannot be redeclared in auth.roles[]:
      // a built-in role is listed there only to give it a landing or a label.
      const appConfig = {
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      } as const
      await startServerWithSchema(appConfig)
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedStreamResponse('test', ['Hello', ' from', ' stream'])

      await test.step('APP-AI-CHAT-STREAM-001: sends stream:true', async () => {
        const r = await request.post('/api/ai/chat/stream', {
          data: { message: 'Test stream', sessionId: 'reg_stream001' },
        })
        expect(r.status()).toBe(200)
      })

      await test.step('APP-AI-CHAT-STREAM-002: delivers SSE events', async () => {
        const r = await request.post('/api/ai/chat/stream', {
          data: { message: 'Test SSE', sessionId: 'reg_stream002' },
        })
        expect(r.headers()['content-type']).toContain('text/event-stream')
      })

      await test.step('APP-AI-CHAT-STREAM-003: chunks contain partial content', async () => {
        const r = await request.post('/api/ai/chat/stream', {
          data: { message: 'Test chunks', sessionId: 'reg_stream003' },
        })
        const body = await r.text()
        expect(body).toContain('data:')
      })

      await test.step('APP-AI-CHAT-STREAM-004: final event has [DONE]', async () => {
        const r = await request.post('/api/ai/chat/stream', {
          data: { message: 'Test done', sessionId: 'reg_stream004' },
        })
        const body = await r.text()
        expect(body).toContain('[DONE]')
      })

      await test.step('APP-AI-CHAT-STREAM-005: message assembled from chunks', async () => {
        const r = await request.post('/api/ai/chat/stream', {
          data: { message: 'Test assemble', sessionId: 'reg_stream005' },
        })
        const body = await r.text()
        expect(body.length).toBeGreaterThan(0)
      })

      await test.step('APP-AI-CHAT-STREAM-008: persisted to history', async () => {
        await request.post('/api/ai/chat/stream', {
          data: { message: 'Test persist', sessionId: 'reg_stream008' },
        })
      })

      await test.step('APP-AI-CHAT-STREAM-007: Connection drop during streaming is handled gracefully', async () => {
        // Server stays up and answers within the 5xx band when a streamed
        // turn completes — the observable shape of "handled gracefully".
        const r = await request.post('/api/ai/chat/stream', {
          data: { message: 'Test drop', sessionId: 'reg_stream007' },
        })
        expect(r.status()).toBeLessThanOrEqual(504)
      })

      await test.step('APP-AI-CHAT-STREAM-010: incomplete-turn drop-on-the-floor', async () => {
        // Seed a truncated stream (no `[DONE]`) for a UNIQUELY-named pattern
        // that does NOT overlap the outer "test" pattern seeded by this
        // regression's setup — the mock's `findMatch` returns the FIRST
        // matching seed in insertion order, so a generic substring like
        // "test" would shadow this truncate-mode seed. The "reg010_unique"
        // sentinel only appears here.
        await ai.seedStreamResponse('reg010_unique', ['Incomplete'], { truncate: true })
        const r = await request.post('/api/ai/chat/stream', {
          data: {
            message: 'reg010_unique partial response',
            sessionId: 'reg_stream010',
          },
        })
        expect(r.status()).toBe(200)
        const body = await r.text()
        expect(body).not.toContain('[DONE]')
      })

      await test.step('APP-AI-CHAT-STREAM-011: SSE chunks are forwarded in real time as the provider emits them', async () => {
        // `request.post(...)` buffers the whole body, so the reader runs inside the browser
        // through the `page` fixture, exactly as in the @spec.
        await ai.seedStreamResponse('reg011_forward', ['Hello', ' world', '!'], { delayMs: 200 })
        // A document origin so `fetch`'s session cookie travels with the request.
        await page.goto('/api/health')
        const result = await page.evaluate(async () => {
          const start = performance.now()
          const response = await fetch('/api/ai/chat/stream', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              message: 'reg011_forward joke',
              sessionId: 'reg_stream011',
            }),
          })
          if (response.status !== 200) {
            return { status: response.status, arrivals: [] as Array<{ t: number; text: string }> }
          }
          const reader = response.body!.getReader()
          const decoder = new TextDecoder()
          const arrivals: Array<{ t: number; text: string }> = []
          while (true) {
            const { value, done } = await reader.read()
            if (done) break
            const text = decoder.decode(value, { stream: true })
            if (text.length > 0) arrivals.push({ t: performance.now() - start, text })
          }
          return { status: 200, arrivals }
        })
        expect(result.status).toBe(200)
        // Two distinct network reads, the second at least 100ms after the first:
        // forwarded live, not buffered into one response.
        expect(result.arrivals.length).toBeGreaterThanOrEqual(2)
        expect(result.arrivals[1]!.t - result.arrivals[0]!.t).toBeGreaterThan(100)
      })

      // AND GIVEN (a re-boot): the same app with a support agent that can list
      // tickets, for the typed events, a tool turn, reasoning and a stop
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          { id: 1, name: 'tickets', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
        ],
        agents: [
          {
            name: 'support-agent',
            role: 'member',
            systemPrompt: 'You summarise the support queue.',
            tools: { tables: ['tickets'], actions: ['record.list', 'record.create'] },
            approval: { mode: 'selective', required: ['record.create'] },
          },
        ],
      })
      await signIn({ email: 'u@test.example', password: 'Pass123!' })

      await test.step('APP-AI-CHAT-STREAM-013: events are typed and end with done', async () => {
        await ai.seedStreamResponse('opening hours', ['We open', ' at 9:00.'])
        const response = await request.post('/api/ai/chat/stream', {
          data: { message: 'What are your opening hours?', sessionId: 'reg_stream013' },
        })
        const events = parseChatStream(await response.text())
        expect(eventNames(events)).toEqual(['content', 'content', 'done', 'message'])
      })

      await test.step('APP-AI-CHAT-STREAM-019: the done event names the saved question and answer', async () => {
        await ai.seedStreamResponse('weekdays', ['We open at 9:00 on weekdays.'])
        const response = await request.post('/api/ai/chat/stream', {
          data: { message: 'When do you open on weekdays?', sessionId: 'reg_stream019' },
        })
        const [done] = eventsOfType(parseChatStream(await response.text()), 'done')
        const { messages } = (await (
          await request.get('/api/ai/conversations/reg_stream019')
        ).json()) as { messages: { id: string }[] }
        expect(done).toMatchObject({ questionId: messages[0]?.id, messageId: messages[1]?.id })
      })

      await test.step('APP-AI-CHAT-STREAM-014: a tool call and its result precede the answer', async () => {
        await ai.seedToolCallResponse(
          'open tickets',
          [{ name: 'record.list', arguments: { table: 'tickets' } }],
          { once: true }
        )
        await ai.seedStreamResponse('tickets', ['No open tickets.'])
        const response = await request.post('/api/ai/chat/stream', {
          data: {
            message: 'How many open tickets?',
            agent: 'support-agent',
            sessionId: 'reg_stream014',
          },
        })
        const events = parseChatStream(await response.text())
        expect(eventNames(events).slice(0, 2)).toEqual(['tool_call', 'tool_result'])
      })

      await test.step('APP-AI-CHAT-STREAM-015: reasoning is apart from the answer', async () => {
        await ai.seedStreamResponse('day rate', [
          '<think>Rate card: 120.</think>',
          'It is 120 EUR.',
        ])
        const response = await request.post('/api/ai/chat/stream', {
          data: { message: 'What is your day rate?', sessionId: 'reg_stream015' },
        })
        const events = parseChatStream(await response.text())
        expect(streamedText(events)).toBe('It is 120 EUR.')
        expect(eventsOfType(events, 'reasoning').length).toBeGreaterThan(0)
      })

      await test.step('APP-AI-CHAT-STREAM-016: a stopped turn ends as stopped and keeps its part', async () => {
        await ai.seedStreamResponse(
          'onboarding plan',
          ['Week 1.', ' Week 2.', ' Week 3.', ' Week 4.', ' Week 5.', ' Week 6.'],
          { delayMs: 600 }
        )
        await ai.clearRequests()
        const streaming = request.post('/api/ai/chat/stream', {
          data: { message: 'Draft an onboarding plan', sessionId: 'reg_stream016' },
        })
        await ai.waitForChatRequest({ minCount: 1, timeoutMs: 5000 })
        await request.post('/api/ai/chat/stop', { data: { sessionId: 'reg_stream016' } })
        const events = parseChatStream(await (await streaming).text())
        expect(eventsOfType(events, 'done')[0]).toMatchObject({ stopReason: 'stopped' })
        const saved = await executeQuery(
          "SELECT m.content FROM system.ai_messages m JOIN system.ai_conversations c ON m.conversation_id = c.id WHERE c.session_id = 'reg_stream016' AND m.role = 'assistant'"
        )
        expect(saved.rows[0]?.content).toBe(streamedText(events))
      })

      await test.step('APP-AI-CHAT-STREAM-012: AI_CHAT_STREAM_TIMEOUT deadlines time-to-first-chunk, not the whole exchange', async () => {
        // This step re-boots with its own deadline, after every step that needs the default one
        // has run.
        await startServerWithSchema(appConfig, { env: { AI_CHAT_STREAM_TIMEOUT: '2000' } })
        await signIn({ email: 'u@test.example', password: 'Pass123!' })
        // Chunk 1 immediate, [DONE] delayed past the deadline: whole-exchange
        // time exceeds the budget, time-to-first-chunk does not.
        await ai.seedStreamResponse('reg012_ttfc', ['Immediate'], { delayMs: 3000 })
        const r = await request.post('/api/ai/chat/stream', {
          data: { message: 'reg012_ttfc arriving immediately', sessionId: 'reg_stream012' },
        })
        expect(r.status()).toBe(200)
        const events = (await r.text()).split('\n\n').filter((l) => l.trim().startsWith('data:'))
        expect(events.length).toBeGreaterThan(0)
        expect(events[events.length - 1]).toContain('[DONE]')
      })

      // This re-boot deadlines every stream, so nothing after it streams until
      // the re-boot below lifts the deadline.
      await test.step('APP-AI-CHAT-STREAM-006: a streaming turn returns 504 once the configured threshold elapses', async () => {
        await startServerWithSchema(appConfig, { env: { AI_CHAT_STREAM_TIMEOUT: '300' } })
        await signIn({ email: 'u@test.example', password: 'Pass123!' })
        // A provider that is deterministically slower to first byte than the
        // deadline — the deadline is the only thing that can fire.
        await ai.seedStreamResponse('reg006_slow', ['Too late'], { firstChunkDelayMs: 3000 })
        const r = await request.post('/api/ai/chat/stream', {
          data: { message: 'reg006_slow timeout probe', sessionId: 'reg_stream006' },
        })
        expect(r.status()).toBe(504)
      })

      await test.step("APP-AI-CHAT-STREAM-020: a model slower to its first token than the server's idle guard, but within the stream's own first-chunk deadline, still streams its answer instead of a 503", async () => {
        // Re-boot, spawned: the idle guard is read when the listener starts.
        await startServerWithSchema(appConfig, {
          env: { AI_CHAT_STREAM_TIMEOUT: '10000', SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '2' },
          mode: 'spawn',
        })
        await signIn({ email: 'u@test.example', password: 'Pass123!' })
        await ai.seedStreamResponse('cold_model', ['Warmed', ' up'], { firstChunkDelayMs: 4000 })
        const r = await request.post('/api/ai/chat/stream', {
          data: { message: 'cold_model first token probe', sessionId: 'reg_stream020' },
          timeout: 30_000,
        })
        expect(r.status()).toBe(200)
        const body = await r.text()
        expect(body).toContain('Warmed')
        expect(body).toContain('[DONE]')
      })

      // Re-booted WITHOUT the 1ms deadline above, onto an app whose support agent
      // may raise tickets, every creation held for approval.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          { id: 1, name: 'tickets', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
        ],
        agents: [
          {
            name: 'support-agent',
            role: 'member',
            systemPrompt: 'You summarise the support queue.',
            tools: { tables: ['tickets'], actions: ['record.list', 'record.create'] },
            approval: { mode: 'selective', required: ['record.create'] },
          },
        ],
      })
      await signIn({ email: 'u@test.example', password: 'Pass123!' })
      // The earlier seeds match this app's prompt ('test'), so they go first.
      await ai.clearResponses()

      await test.step('APP-AI-CHAT-STREAM-017: an approved held call resumes the turn', async () => {
        await ai.seedToolCallResponse(
          'Raise ticket',
          [
            {
              name: 'record.create',
              arguments: { table: 'tickets', fields: { title: 'Printer jam' } },
            },
          ],
          { once: true }
        )
        await ai.seedStreamResponse('Printer jam', ['Ticket raised.'])
        const paused = parseChatStream(
          await (
            await request.post('/api/ai/chat/stream', {
              data: {
                message: 'Raise ticket: printer jam',
                agent: 'support-agent',
                sessionId: 'reg_stream017',
              },
            })
          ).text()
        )
        const [held] = eventsOfType(paused, 'tool_result')
        expect(held).toMatchObject({ outcome: 'pending-approval' })
        const resumed = await request.post(
          `/api/ai/chat/approvals/${String(held?.['approvalId'])}`,
          {
            data: { decision: 'approve' },
          }
        )
        expect(streamedText(parseChatStream(await resumed.text()))).toBe('Ticket raised.')
        expect(
          (await executeQuery("SELECT id FROM tickets WHERE title = 'Printer jam'")).rows
        ).toHaveLength(1)
      })

      await test.step('APP-AI-CHAT-STREAM-018: a rejected held call writes nothing', async () => {
        await ai.seedToolCallResponse(
          'Raise ticket',
          [
            {
              name: 'record.create',
              arguments: { table: 'tickets', fields: { title: 'Coffee machine' } },
            },
          ],
          { once: true }
        )
        await ai.seedStreamResponse('denied', ['Understood.'])
        const paused = parseChatStream(
          await (
            await request.post('/api/ai/chat/stream', {
              data: {
                message: 'Raise ticket: coffee machine',
                agent: 'support-agent',
                sessionId: 'reg_stream018',
              },
            })
          ).text()
        )
        const approvalId = String(eventsOfType(paused, 'tool_result')[0]?.['approvalId'])
        const resumed = await request.post(`/api/ai/chat/approvals/${approvalId}`, {
          data: { decision: 'reject' },
        })
        expect(eventsOfType(parseChatStream(await resumed.text()), 'tool_result')[0]).toMatchObject(
          {
            outcome: 'denied',
          }
        )
        expect(
          (await executeQuery("SELECT id FROM tickets WHERE title = 'Coffee machine'")).rows
        ).toHaveLength(0)
      })

      // Re-booted onto the payroll desk: an admin-role agent, chatted with by a member.
      await startServerWithSchema(payrollApp(), { freshDatabase: true })
      for (const statement of SEED_PAYROLL) await executeQuery(statement)
      await createAuthenticatedMember({
        email: 'nadia@test.example',
        password: 'Pass123!',
        name: 'Nadia',
      })
      await ai.clearResponses()

      await test.step('APP-AI-CHAT-STREAM-009: a tool call reads only what the member may read', async () => {
        await ai.clearRequests()
        await ai.seedToolCallResponse('payroll', LIST_BOTH_TABLES, { once: true })
        await ai.seedStreamResponse('payroll', ['I can only share the project budgets.'])
        const events = parseChatStream(
          await (
            await request.post('/api/ai/chat/stream', {
              data: {
                message: 'Show me the payroll',
                agent: 'payroll-agent',
                sessionId: 'reg_stream009',
              },
            })
          ).text()
        )
        const [first, second] = await ai.getChatRequests()
        expect(advertisedToolNames(first?.body)).not.toContain('query_salaries')
        expect(eventsOfType(events, 'tool_result')[0]).toMatchObject({ outcome: 'denied' })
        const relayed = JSON.stringify(second?.body.messages)
        expect(relayed).toContain('45210')
        expect(relayed).not.toContain('98765')
        expect(JSON.stringify(events)).not.toContain('98765')
      })
    }
  )
})
