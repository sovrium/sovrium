/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  CHAT_TOOL_PREVIEW_MAX_CHARS,
  chatToolCallEventSchema,
  chatToolResultEventSchema,
} from '@/domain/models/api/ai'
import { test, expect, emptyAppTables, userAccessInsert, freshOnFirstBoot } from '@/specs/fixtures'
import { eventsOfType, parseChatStream } from '@/specs/fixtures/ai-stream-events'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'

/**
 * E2E Tests for Function/Tool Calling in Chat
 *
 * Source: docs/user-stories/as-developer/ai/chat/tool-calling.md
 *
 * ──────────────────────────────────────────────────────────────────────────
 * SECURITY CONTRACT (structured queries, no free SQL)
 * ──────────────────────────────────────────────────────────────────────────
 * The AI chat executes no free-form SQL string. The `query_<table>`
 * tool advertises a STRUCTURED parameter schema scoped to its own table:
 *
 *   { select?: string[]                      // role-readable columns only
 *     filters?: [{ field, operator, value }] // field/operator are enums
 *     sort?:    { field, direction }          // direction: 'asc' | 'desc'
 *     limit?:   integer 1..100 (default 50) } // capped at 100
 *
 * The server translates these args into the existing safe, parameterized
 * query builder. Consequences the specs below lock in:
 *   • cross-table reads are STRUCTURALLY impossible (no table name in args)
 *   • writes / DDL are STRUCTURALLY impossible (read-only builder)
 *   • all values are bound; field-level read permissions scope the columns
 *   • a hard row cap of 100 is enforced server-side regardless of `limit`
 *
 * A separate `count_<table>` tool answers counting questions (structured aggregation).
 */

/** Fixtures the spaced-table-name criterion drives. */
type SpacedTableFixtures = Pick<
  Parameters<Parameters<typeof test>[2]>[0],
  'startServerWithSchema' | 'createAuthenticatedUser' | 'request' | 'ai' | 'executeQuery'
>

/**
 * APP-AI-CHAT-TOOL-021: a table whose name holds a space (`Open Deals`) is
 * advertised as `query_Open_Deals` / `count_Open_Deals`, and a call to that
 * tool reads the table.
 *
 * A table name may hold spaces, but the chat providers accept function names of letters, digits,
 * `_` and `-` only and refuse the whole request over one name outside that set: a single spaced
 * name would take tool calling down for every table of the app.
 *
 * Named `expect*` deliberately: it holds the criterion's assertions, shared by
 * the `@spec` test and its regression step.
 */
const expectSpacedTableToolsToBeNamedForProviders = async ({
  startServerWithSchema,
  createAuthenticatedUser,
  request,
  ai,
  executeQuery,
}: SpacedTableFixtures): Promise<void> => {
  await startServerWithSchema({
    name: 'test-app',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      { id: 1, name: 'Open Deals', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
    ],
  })
  await executeQuery("INSERT INTO open_deals (title) VALUES ('Acme renewal')")
  await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
  await ai.seedToolCallResponse('deals', [
    { name: 'query_Open_Deals', arguments: { select: ['title'], limit: 5 } },
  ])

  const response = await request.post('/api/ai/chat', {
    data: { message: 'List the open deals', sessionId: 'tool021' },
  })
  expect(response.status(), await response.text()).toBe(200)

  const requests = await ai.getChatRequests()
  const names = ((requests[0]?.tools ?? []) as readonly { function: { name: string } }[]).map(
    (tool) => tool.function.name
  )
  expect(names).toEqual(expect.arrayContaining(['query_Open_Deals', 'count_Open_Deals']))
  for (const name of names) {
    expect(name, `tool name ${JSON.stringify(name)} breaks the provider name rule`).toMatch(
      /^[A-Za-z0-9_-]{1,64}$/
    )
  }
  const toolResult = requests.at(-1)?.messages?.find((message) => message.role === 'tool')
  expect(JSON.stringify(toolResult?.content)).toContain('Acme renewal')
  expect((await response.json()).actions?.[0]?.table).toBe('Open Deals')
}

test.describe('US-AI-CHAT-TOOL-CALLING: Function/Tool Calling in Chat', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-CHAT-TOOL-001: Chat sends tool definitions to AI provider in request body',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: App with tables accessible to user
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            id: 1,
            name: 'tickets',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'status', type: 'single-select', options: ['open', 'closed'] },
            ],
          },
        ],
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('tools', 'OK')

      // WHEN: User sends a message
      await request.post('/api/ai/chat', {
        data: { message: 'Show tickets', sessionId: 'tool001' },
      })

      // THEN: AI request includes tool definitions
      const requests = await ai.getChatRequests()
      const lastReq = requests[requests.length - 1]!
      expect(lastReq.tools).toBeDefined()
      expect(lastReq.tools!.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-AI-CHAT-TOOL-002: Tool definitions advertise a STRUCTURED query schema (select/filters/sort/limit), not a free SQL string',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: App with a tickets table
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            id: 1,
            name: 'tickets',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'status', type: 'single-select', options: ['open', 'closed'] },
            ],
          },
        ],
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('crud', 'OK')

      // WHEN: User sends a message
      await request.post('/api/ai/chat', {
        data: { message: 'What can you do?', sessionId: 'tool002' },
      })

      // THEN: A query_<table> tool exists and exposes the structured parameter
      // schema — NOT a free-form `query` SQL string.
      const requests = await ai.getChatRequests()
      const tools = requests[requests.length - 1]!.tools as readonly {
        function: { name: string; parameters?: Record<string, unknown> }
      }[]
      const queryTool = tools.find((t) => t.function.name === 'query_tickets')
      expect(queryTool).toBeDefined()
      const params = queryTool!.function.parameters as {
        properties?: Record<string, unknown>
      }
      expect(params.properties).toBeDefined()
      // Structured args are present...
      expect(Object.keys(params.properties!)).toEqual(
        expect.arrayContaining(['select', 'filters', 'sort', 'limit'])
      )
      // ...and there is no free-form `query` string parameter.
      expect(params.properties).not.toHaveProperty('query')
    }
  )

  test(
    'APP-AI-CHAT-TOOL-003: Tool definitions respect user RBAC (no tools for unauthorized tables)',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai }) => {
      // GIVEN: App with admin-only table and a member user
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            id: 1,
            name: 'tickets',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
          },
          {
            id: 2,
            name: 'salaries',
            fields: [{ id: 2, name: 'amount', type: 'number' }],
            permissions: { read: ['admin'] },
          },
        ],
      })
      await createAuthenticatedMember({
        email: 'member@test.example',
        password: 'Pass123!',
        name: 'Member',
      })
      await ai.seedResponse('check', 'OK')

      // WHEN: Member sends a message
      await request.post('/api/ai/chat', {
        data: { message: 'What tools are available?', sessionId: 'tool003' },
      })

      // THEN: No tools for salaries table
      const requests = await ai.getChatRequests()
      const tools = JSON.stringify(requests[requests.length - 1]!.tools)
      expect(tools).not.toContain('salaries')
    }
  )

  test(
    'APP-AI-CHAT-TOOL-004: A structured count_<table> tool returns an aggregate count (replaces free-SQL COUNT)',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai, executeQuery }) => {
      // GIVEN: App with tickets table and seeded STRUCTURED count tool call
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            id: 1,
            name: 'tickets',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
          },
        ],
      })
      await executeQuery("INSERT INTO tickets (title) VALUES ('Bug A'), ('Bug B')")
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      // Structured aggregation — no SQL string. An empty (or filter-only) args
      // object counts all readable rows.
      await ai.seedToolCallResponse('count tickets', [{ name: 'count_tickets', arguments: {} }])

      // WHEN: User asks to count tickets
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Count tickets', sessionId: 'tool004' },
      })

      // THEN: Tool was executed and a count result returned
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.actions).toBeDefined()
      expect(body.actions.length).toBeGreaterThanOrEqual(1)
    }
  )

  test(
    'APP-AI-CHAT-TOOL-005: Tool execution result is sent back to AI as tool response message',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: App with structured tool call that needs follow-up
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            id: 1,
            name: 'tickets',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
          },
        ],
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedToolCallResponse('query', [
        { name: 'query_tickets', arguments: { select: ['title'], limit: 50 } },
      ])

      // WHEN: User triggers a tool call
      await request.post('/api/ai/chat', {
        data: { message: 'Query tickets', sessionId: 'tool005' },
      })

      // THEN: Second AI request includes tool result message
      const requests = await ai.getChatRequests()
      expect(requests.length).toBeGreaterThanOrEqual(2) // Initial + follow-up with tool result
      const followUp = requests[requests.length - 1]!
      expect(followUp.messages?.some((m) => m.role === 'tool')).toBe(true)
    }
  )

  test(
    'APP-AI-CHAT-TOOL-006: Multi-step tool calling works',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: App where AI needs multiple tool calls
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            id: 1,
            name: 'tickets',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
          },
          {
            id: 2,
            name: 'users',
            fields: [{ id: 2, name: 'name', type: 'single-line-text' }],
          },
        ],
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedToolCallResponse('multi', [
        { name: 'query_tickets', arguments: { select: ['title'] } },
      ])

      // WHEN: User asks a question requiring multiple tool calls
      await request.post('/api/ai/chat', {
        data: { message: 'Multi-step query', sessionId: 'tool006' },
      })

      // THEN: Multiple tool calls were executed
      const requests = await ai.getChatRequests()
      expect(requests.length).toBeGreaterThanOrEqual(2)
    }
  )

  test(
    'APP-AI-CHAT-TOOL-007: Tool execution respects RBAC permissions',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai }) => {
      // GIVEN: Tool call targets admin-only table
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            id: 1,
            name: 'salaries',
            fields: [{ id: 1, name: 'amount', type: 'number' }],
            permissions: { read: ['admin'] },
          },
        ],
      })
      await createAuthenticatedMember({
        email: 'member@test.example',
        password: 'Pass123!',
        name: 'Member',
      })
      // Even if the model fabricates a tool call against the admin-only table,
      // the server re-checks RBAC before executing the structured query.
      await ai.seedToolCallResponse('salaries', [
        { name: 'query_salaries', arguments: { select: ['amount'] } },
      ])

      // WHEN: Member triggers a tool call on admin-only table
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Show salaries', sessionId: 'tool007' },
      })

      // THEN: Tool execution is blocked by RBAC
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.reply).toMatch(/permission|access|denied|cannot/i)
    }
  )

  test(
    'APP-AI-CHAT-TOOL-008: An invalid structured argument is rejected with an error tool-result (not executed)',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: A tool call whose structured args violate the schema —
      // a non-existent column in `select` and an out-of-range limit. The
      // server validates structured args as the security boundary and must
      // refuse rather than coerce them into a query.
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            id: 1,
            name: 'tickets',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
          },
        ],
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedToolCallResponse('bad args', [
        {
          name: 'query_tickets',
          arguments: { select: ['nonexistent_column'], limit: 99_999 },
        },
      ])

      // WHEN: The invalid structured tool call is executed
      await request.post('/api/ai/chat', {
        data: { message: 'Run bad args', sessionId: 'tool008' },
      })

      // THEN: The validation failure is returned to the AI as an error
      // tool-result so it can recover gracefully — the query never ran.
      const requests = await ai.getChatRequests()
      expect(requests.length).toBeGreaterThanOrEqual(2)
      const toolResult = requests[requests.length - 1]!.messages?.find((m) => m.role === 'tool')
      expect(toolResult?.content).toMatch(/error|invalid|not allowed|unknown/i)
    }
  )

  test(
    'APP-AI-CHAT-TOOL-009: Tool calling is limited to configurable max iterations per turn',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: App with max tool iterations set to 2
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
          tables: [
            {
              id: 1,
              name: 'tickets',
              fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            },
          ],
        },
        { env: { AI_CHAT_MAX_TOOL_ITERATIONS: '2' } }
      )
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      // Seed structured tool calls that would loop indefinitely
      await ai.seedToolCallResponse('loop', [{ name: 'query_tickets', arguments: { limit: 1 } }])

      // WHEN: User triggers potentially infinite tool loop
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Infinite loop test', sessionId: 'tool009' },
      })

      // THEN: Tool calling stops after max iterations
      expect(response.status()).toBe(200)
      const requests = await ai.getChatRequests()
      expect(requests.length).toBeLessThanOrEqual(4) // Initial + 2 iterations + final
    }
  )

  test(
    'APP-AI-CHAT-TOOL-010: Tool call actions are included in chat response actions array',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: App with structured tool call
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            id: 1,
            name: 'tickets',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
          },
        ],
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedToolCallResponse('action', [{ name: 'count_tickets', arguments: {} }])

      // WHEN: Tool call is executed
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Count with action', sessionId: 'tool010' },
      })

      // THEN: Actions array includes tool call metadata
      const body = await response.json()
      expect(body.actions).toBeDefined()
      expect(body.actions.length).toBeGreaterThanOrEqual(1)
      expect(body.actions[0].type).toBeDefined()
    }
  )

  test(
    'APP-AI-CHAT-TOOL-011: Tool calls are logged in activity monitoring',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai, executeQuery }) => {
      // GIVEN: App with structured tool call
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            id: 1,
            name: 'tickets',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
          },
        ],
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedToolCallResponse('logged', [{ name: 'query_tickets', arguments: { limit: 1 } }])

      // WHEN: Tool call is executed
      await request.post('/api/ai/chat', {
        data: { message: 'Logged tool call', sessionId: 'tool011' },
      })

      // THEN: Tool call is logged in activity monitoring.
      // `executeQuery` resolves to a `{ rows, rowCount }` result object — the
      // row array lives under `.rows` (mirrors specs/ai/chat/cross-cutting.spec.ts).
      const logs = await executeQuery(
        "SELECT * FROM system.ai_activity_logs WHERE action LIKE 'ai.chat.tool%' ORDER BY created_at DESC LIMIT 1"
      )
      expect(logs.rows).toHaveLength(1)
    }
  )

  test(
    'APP-AI-CHAT-TOOL-012: in a chat, an agent’s tools.tables does not narrow the data tools: the model is offered the query and count tools of every table the person may read, including one the agent does not list, while tools.actions still decides the agent’s non-data actions',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai }) => {
      // GIVEN: tickets and orders every signed-in person reads, a payroll
      // only admins read, and a support agent listing the tickets alone, which
      // may search the manual but not read a page of it
      await startServerWithSchema(harbourSupportApp)

      // AND: Maëlle, a member
      await createAuthenticatedMember({ email: 'maelle@harbour.example' })

      // AND (control): the records API lists her the orders and refuses her the payroll
      expect((await request.get('/api/tables/orders/records')).status()).toBe(200)
      expect((await request.get('/api/tables/payroll/records')).status()).toBe(404)
      await ai.seedResponse('orders', 'Two orders are open.')

      // WHEN: she asks the agent about the orders
      const asked = await request.post('/api/ai/chat', {
        data: { message: 'How many orders are open?', sessionId: 'tool012', agent: 'ticket-agent' },
      })
      expect(asked.status()).toBe(200)

      // THEN: the model is offered the query and count tools of the tickets
      // and of the orders, which the agent does not list
      const names = ((await ai.getChatRequests()).at(-1)?.tools ?? []).map((tool) =>
        String(
          (tool as { function?: { name?: string }; name?: string }).function?.name ??
            (tool as { name?: string }).name
        )
      )
      for (const tool of ['query_tickets', 'count_tickets', 'query_orders', 'count_orders']) {
        expect(names, tool).toContain(tool)
      }

      // AND: no tool of the payroll, which she may not read
      expect(names.filter((name) => name.includes('payroll'))).toEqual([])

      // AND: the agent's actions still decide its non-data tools: it may
      // search the manual, and is offered no way to read a page of it
      expect(names).toContain('manual.search')
      expect(names).not.toContain('manual.read')
    }
  )

  // ── @spec tests — structured-query security guarantees ────────────────────

  test(
    'APP-AI-CHAT-TOOL-013: Cross-table reads are structurally impossible — query_<table> can only read its own table',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: An app with two tables: a readable "tickets" and a "secrets"
      // table the user can read in general, but the query_tickets tool is
      // scoped to tickets ONLY — there is no table-name argument, so the model
      // cannot redirect the query at another table.
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            id: 1,
            name: 'tickets',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
          },
          {
            id: 2,
            name: 'secrets',
            fields: [{ id: 2, name: 'token', type: 'single-line-text' }],
            permissions: { read: ['admin'] },
          },
        ],
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      // The model attempts a cross-table read by naming a column that belongs
      // to the OTHER table. Because there is no table arg and `select` is an
      // enum of tickets' own readable columns, the args are invalid.
      await ai.seedToolCallResponse('cross-table', [
        { name: 'query_tickets', arguments: { select: ['token'] } },
      ])

      // WHEN: The cross-table attempt is executed
      const response = await request.post('/api/ai/chat', {
        data: { message: 'cross-table read attempt', sessionId: 'tool013' },
      })

      // THEN: It is rejected as an invalid structured arg — the "secrets" data
      // is never read or surfaced in the response.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(JSON.stringify(body)).not.toContain('secrets')
      const requests = await ai.getChatRequests()
      const toolResult = requests[requests.length - 1]!.messages?.find((m) => m.role === 'tool')
      expect(toolResult?.content).toMatch(/error|invalid|not allowed|unknown/i)
    }
  )

  test(
    'APP-AI-CHAT-TOOL-014: Writes / DDL are structurally impossible — a tool call cannot mutate or drop data (row count unchanged)',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai, executeQuery }) => {
      // GIVEN: A tickets table with two seeded rows. The structured query
      // builder is read-only; there is no way to express INSERT/UPDATE/DELETE/
      // DROP through the tool schema.
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            id: 1,
            name: 'tickets',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
          },
        ],
      })
      await executeQuery("INSERT INTO tickets (title) VALUES ('Keep A'), ('Keep B')")
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      // The model fabricates a destructive intent by stuffing SQL into a
      // structured field. The server treats it as data, never as SQL.
      await ai.seedToolCallResponse('destroy', [
        {
          name: 'query_tickets',
          arguments: {
            filters: [{ field: 'title', operator: 'eq', value: "x'; DROP TABLE tickets; --" }],
          },
        },
      ])

      // WHEN: The destructive attempt is executed
      const response = await request.post('/api/ai/chat', {
        data: { message: 'destroy tickets', sessionId: 'tool014' },
      })

      // THEN: The table is intact — both rows still present (no DDL/DML ran).
      expect(response.status()).toBe(200)
      const after = await executeQuery('SELECT COUNT(*)::int AS n FROM tickets')
      expect(after.rows[0].n).toBe(2)
    }
  )

  test(
    'APP-AI-CHAT-TOOL-015: Field-level read scoping — a restricted column is absent from the tool enum and from result rows',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai, executeQuery }) => {
      // GIVEN: A table the member can read, but with a field-level read
      // restriction on `ssn` (admin-only). The query_<table> tool must expose
      // only role-readable columns in its `select` enum, and projected result
      // rows must omit the restricted column.
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            id: 1,
            name: 'people',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              {
                id: 2,
                name: 'ssn',
                type: 'single-line-text',
              },
            ],
            // Field-level read restriction is declared at the table level via
            // `permissions.fields` (the canonical TableFieldPermissions shape) —
            // `ssn` is readable only by admins. The query_<table> tool must
            // expose only role-readable columns in its `select` enum.
            permissions: { fields: [{ field: 'ssn', read: ['admin'] }] },
          },
        ],
      })
      await executeQuery("INSERT INTO people (name, ssn) VALUES ('Alice', '000-45-6789')")
      await createAuthenticatedMember({
        email: 'member@test.example',
        password: 'Pass123!',
        name: 'Member',
      })
      await ai.seedToolCallResponse('people', [
        { name: 'query_people', arguments: { select: ['name'] } },
      ])

      // WHEN: The member sends a message that triggers the query tool
      const response = await request.post('/api/ai/chat', {
        data: { message: 'list people', sessionId: 'tool015' },
      })

      // THEN: The tool's `select` enum offers `name` but NOT the admin-only
      // `ssn`, and the restricted value never appears in the result rows.
      expect(response.status()).toBe(200)
      const requests = await ai.getChatRequests()
      const tools = requests[requests.length - 1]!.tools as readonly {
        function: { name: string; parameters?: Record<string, unknown> }
      }[]
      const queryTool = tools.find((t) => t.function.name === 'query_people')
      const selectEnum = JSON.stringify(
        (queryTool?.function.parameters as { properties?: { select?: unknown } })?.properties
          ?.select
      )
      expect(selectEnum).toContain('name')
      expect(selectEnum).not.toContain('ssn')
      // The restricted SSN value is never surfaced in the chat response.
      const body = await response.json()
      expect(JSON.stringify(body)).not.toContain('000-45-6789')
    }
  )

  test(
    'APP-AI-CHAT-TOOL-016: Row cap is enforced server-side at 100 regardless of the requested limit',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai, executeQuery }) => {
      // GIVEN: A table with 150 rows. The tool advertises limit 1..100, but the
      // server is the security boundary: even if a fabricated args object
      // requests more, the result is capped at 100 rows.
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            id: 1,
            name: 'tickets',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
          },
        ],
      })
      await executeQuery(
        "INSERT INTO tickets (title) SELECT 'row-' || g FROM generate_series(1, 150) AS g"
      )
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      // The model requests an oversized limit. The server clamps it to 100.
      // The seed pattern must appear in the message content the mock matches on
      // (the joined messages) — 'fetch everything' is the user message below.
      await ai.seedToolCallResponse('fetch everything', [
        { name: 'query_tickets', arguments: { select: ['title'], limit: 1000 } },
      ])

      // WHEN: The oversized query is executed
      const response = await request.post('/api/ai/chat', {
        data: { message: 'fetch everything', sessionId: 'tool016' },
      })

      // THEN: The tool-result sent back to the AI carries at most 100 rows.
      expect(response.status()).toBe(200)
      const requests = await ai.getChatRequests()
      const toolResult = requests[requests.length - 1]!.messages?.find((m) => m.role === 'tool')
      expect(toolResult?.content).toBeDefined()
      // The serialized tool result must not contain the 101st+ row markers.
      const content = String(toolResult?.content ?? '')
      expect(content).not.toContain('row-101')
      expect(content).not.toContain('row-150')
    }
  )

  /**
   * "`tools` reached the model" and "tool calling works" are DIFFERENT assertions, and only the
   * second one is the feature: a model can receive every tool definition on the wire and still
   * answer in PROSE instead of calling one.
   *
   * So a wire-level check ("did the request body carry `tools`?") reports SUCCESS over an
   * assistant that cannot answer a question. Where the feature itself is the subject, assert the
   * SECOND provider turn — the one whose `messages` carry `role: 'tool'` with the executed result
   * fed back.
   */
  test(
    'APP-AI-CHAT-TOOL-017: The Ollama adapter puts `tools` on the wire — the sovereignty-default provider is not tool-blind',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: The same tool-bearing app as APP-AI-CHAT-TOOL-001, but routed to the LOCAL Ollama
      // provider instead of a cloud one. Ollama is the provider Sovrium defaults to, so tool
      // calling must be reachable there too.
      //
      // The assertion is at the WIRE, not on the reply: a reply that talks about tables proves
      // nothing about whether tools were offered.
      const ollamaEnv = ai.getEnv({ provider: 'ollama' })
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
          tables: [
            {
              id: 1,
              name: 'tickets',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'status', type: 'single-select', options: ['open', 'closed'] },
              ],
            },
          ],
        },
        {
          // useAi keeps the mock testId in AI_API_KEY so the Ollama-routed
          // request is recorded under this test; the overrides point the
          // provider at the mock's native Ollama endpoint.
          useAi: true,
          env: { AI_PROVIDER: 'ollama', AI_BASE_URL: ollamaEnv.AI_BASE_URL! },
        }
      )
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('tickets', 'Here is what I found.')

      // WHEN: The user sends a message that the route builds tool definitions for
      await request.post('/api/ai/chat', {
        data: { message: 'Show tickets', sessionId: 'tool017' },
      })

      // THEN: The request actually delivered to Ollama carries the tool
      // definitions — same contract APP-AI-CHAT-TOOL-001 asserts for the cloud
      // adapter, held at the Ollama wire format.
      const requests = await ai.getChatRequests()
      const lastReq = requests[requests.length - 1]!
      expect(lastReq.provider, 'the turn must be served by the Ollama adapter').toBe('ollama')
      expect(lastReq.tools).toBeDefined()
      expect(lastReq.tools!.length).toBeGreaterThan(0)
      const names = (lastReq.tools as readonly { function: { name: string } }[]).map(
        (t) => t.function.name
      )
      expect(names).toContain('query_tickets')
    }
  )

  test(
    'APP-AI-CHAT-TOOL-018: `local-first` precedence hijacks a configured cloud provider — and must not silently disable tool calling when it does',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: A fully configured CLOUD provider (`useAi` sets AI_PROVIDER +
      // base URL + key) AND a reachable local Ollama endpoint, under the
      // DEFAULT precedence (`local-first`, applied when
      // ECO_AI_PROVIDER_PRECEDENCE is unset — operators opt out, never in).
      //
      // The resolver returns 'ollama' before it ever considers the configured cloud provider.
      // That redirection is intended, and it keeps the capability: the turn reaches the local
      // model with its tool definitions attached.
      const ollamaEnv = ai.getEnv({ provider: 'ollama' })
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
          tables: [
            {
              id: 1,
              name: 'tickets',
              fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            },
          ],
        },
        {
          useAi: true,
          // ECO_AI_PROVIDER_PRECEDENCE deliberately UNSET — this asserts the
          // shipped default, not an opted-in configuration.
          env: { OLLAMA_BASE_URL: ollamaEnv.AI_BASE_URL! },
        }
      )
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('tickets', 'Here is what I found.')

      // WHEN: The user sends a tool-eligible message
      await request.post('/api/ai/chat', {
        data: { message: 'Show tickets', sessionId: 'tool018' },
      })

      // THEN (control): the hijack is real — the turn was served by Ollama and
      // NOT by the configured cloud provider. Without this the tools assertion
      // below could pass for the wrong reason (cloud served it after all).
      const requests = await ai.getChatRequests()
      const lastReq = requests[requests.length - 1]!
      expect(lastReq.provider, 'local-first must have preferred the reachable Ollama').toBe(
        'ollama'
      )

      // THEN: …and the redirection preserved the tool definitions.
      expect(lastReq.tools).toBeDefined()
      expect(lastReq.tools!.length).toBeGreaterThan(0)
    }
  )

  /**
   * The two gates of the tool-calling flow resolve the caller's role AND her groups, as the
   * records API does: `toToolCallTables`, which decides whether a table is ADVERTISED to the
   * provider at all, and `executeToolCall`, the gate on the call the provider actually emits.
   *
   * ASSERTED INDEPENDENTLY, so neither half can carry the other. The tool call is seeded directly
   * with `ai.seedToolCallResponse`, so the second gate is reached even if the first one stopped
   * advertising the table.
   *
   * Held apart from APP-AI-CHAT-QUERY-019 because the two flows are selected by config and share
   * no call site.
   *
   * A caller outside the group is refused. Held as PARITY with the records API, which resolves
   * effective roles for the same caller on the same table.
   */
  test(
    'APP-AI-CHAT-TOOL-019: a group: read grant advertises the table as a tool and lets the emitted call run',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
      request,
      ai,
      executeQuery,
    }) => {
      // GIVEN: `shipments` grants read to `admin` and `group:ops`, never to a
      // bare `member`.
      await startServerWithSchema({
        name: 'chat-tool-group-app',
        auth: { strategies: [{ type: 'emailAndPassword' }], groups: [{ name: 'ops' }] },
        tables: [
          {
            id: 1,
            name: 'shipments',
            fields: [{ id: 1, name: 'code', type: 'single-line-text' }],
            permissions: { read: ['admin', 'group:ops'] },
          },
          // IN-PAYLOAD CONTROL. Readable by a bare `member`, so its tool is
          // advertised whether or not the group overlay resolves. Without it
          // the tool list is EMPTY for this caller and `tools` comes back
          // `undefined` — which a "does not contain shipments" reading cannot
          // distinguish from tool calling being switched off entirely. The
          // assertion below therefore needs one table it expects to see and
          // one it expects to gain.
          {
            id: 2,
            name: 'tickets',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
          },
        ],
      })
      await executeQuery("INSERT INTO shipments (code) VALUES ('SHP-1'), ('SHP-2')")

      // Admin first — `org-team-seeder` grants org `owner` to the very first
      // member only, and `add-team-member` below is owner work.
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'Admin123!' })
      const { user } = await createAuthenticatedUser({
        email: 'ops@example.com',
        password: 'Pass123!',
        name: 'Ops',
      })
      await signIn({ email: 'admin@example.com', password: 'Admin123!' })
      const teams = await (await request.get('/api/auth/organization/list-teams')).json()
      const teamId = teams.teams.find((t: { name: string }) => t.name === 'ops')?.id
      await request.post('/api/auth/organization/add-team-member', {
        data: { teamId, userId: user.id },
      })
      await signIn({ email: 'ops@example.com', password: 'Pass123!' })

      // POSITIVE CONTROL: the same member reads the table through the records
      // API (group-AWARE: `checkRoleOnlyReadGate` -> `hasReadPermissionForRoles`).
      // Without it, an absence assertion below could be satisfied by a broken
      // group fixture just as well as by the gate under test.
      const control = await request.get('/api/tables/shipments/records')
      expect(control.status()).toBe(200)
      expect(((await control.json()) as { records: unknown[] }).records).toHaveLength(2)

      // WHEN: the member opens a turn.
      await ai.seedResponse('check', 'OK')
      await request.post('/api/ai/chat', {
        data: { message: 'What tools are available?', sessionId: 'tool019a' },
      })

      // THEN: the table is ADVERTISED.
      const advertised = await ai.getChatRequests()
      const tools = JSON.stringify(advertised[advertised.length - 1]!.tools)
      // Control first: the member-readable table IS advertised, which proves tool calling is on
      // and a list was actually emitted.
      expect(tools).toContain('tickets')
      expect(tools).toContain('shipments')

      // WHEN: the provider emits the call. Seeded directly rather than left to the advertised
      // list, so this gate is exercised on its own — the two gates stay independent.
      await ai.clearResponses()
      await ai.seedToolCallResponse('query', [
        { name: 'query_shipments', arguments: { select: ['code'] } },
      ])
      const response = await request.post('/api/ai/chat', {
        data: { message: 'List the shipments', sessionId: 'tool019b' },
      })
      expect(response.status()).toBe(200)

      // THEN — THE EFFECT: the tool RAN and its result reached the provider.
      // A refused tool call returns
      // "Error: permission denied" as the tool result, which the model happily
      // summarises into a 200 — so a status-only assertion would pass on a
      // refusal. The follow-up request carrying the row data is what
      // separates "the tool ran" from "the tool was refused".
      const afterCall = await ai.getChatRequests()
      expect(afterCall.length).toBeGreaterThanOrEqual(2)
      const toolResults = JSON.stringify(afterCall[afterCall.length - 1]!)
      expect(toolResults).toContain('SHP-1')
      expect(toolResults).not.toContain('permission denied')
    }
  )

  test(
    'APP-AI-CHAT-TOOL-020: A plain Mistral answer carrying tool_calls: null is returned as the chat reply',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: A chat app whose table is advertised to the model as tools,
      // talking to Mistral
      await startServerWithSchema(
        {
          name: 'mistral-chat-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'tickets',
              fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            },
          ],
        },
        { env: ai.getEnv({ provider: 'mistral' }) }
      )
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })

      // AND: Mistral answers without calling a tool — a plain reply whose
      // message carries `"tool_calls": null`, as Mistral always does
      const ANSWER = 'Bonjour ! Je peux vous aider avec vos demandes de support.'
      await ai.seedResponseWithNullToolCalls('Greet me in French', ANSWER)

      // WHEN: The user asks something the model answers without a tool (a
      // question naming a table would take the query path instead)
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Greet me in French, please', sessionId: 'tool020' },
      })

      // THEN: The chat returns Mistral's text as the reply
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.reply).toBe(ANSWER)

      // AND: The tools were on the wire, so the reply came through the
      // tool-calling path rather than around it
      const chatRequests = await ai.getChatRequests()
      expect(chatRequests.at(-1)?.provider).toBe('mistral')
      expect((chatRequests.at(-1)?.tools ?? []).length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-AI-CHAT-TOOL-021: A table named with a space is advertised with an underscore in its tool names',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai, executeQuery }) => {
      // GIVEN: a table named `Open Deals` holding one deal
      // WHEN: the user asks for the deals and the model calls `query_Open_Deals`
      // THEN: every advertised tool name keeps to the provider name rule, and
      //       the call reads the deal and is reported against `Open Deals`
      await expectSpacedTableToolsToBeNamedForProviders({
        startServerWithSchema,
        createAuthenticatedUser,
        request,
        ai,
        executeQuery,
      })
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  // APP-AI-CHAT-TOOL-020 is covered by APP-AI-CHAT-TOOL-REGRESSION-3 below.

  test(
    'APP-AI-CHAT-TOOL-REGRESSION: full tool calling workflow',
    { tag: ['@regression', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedUser,
      signIn,
      request,
      ai,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
    }) => {
      test.setTimeout(230_000)

      // GIVEN: App with tables and agent
      const appConfig = {
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            id: 1,
            name: 'tickets',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              {
                id: 2,
                name: 'secret_note',
                type: 'single-line-text',
              },
            ],
            // Admin-only read on `secret_note`, declared at the table level.
            permissions: { fields: [{ field: 'secret_note', read: ['admin'] }] },
          },
        ],
      } as const
      await startServerWithSchema(appConfig)
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.clearResponses()
      await ai.seedResponse('test', 'OK')

      await test.step('APP-AI-CHAT-TOOL-001: sends tool definitions', async () => {
        await request.post('/api/ai/chat', {
          data: { message: 'Tool check', sessionId: 'reg_tool001' },
        })
        const reqs = await ai.getChatRequests()
        expect(reqs[reqs.length - 1]!.tools).toBeDefined()
      })

      await test.step('APP-AI-CHAT-TOOL-002: advertises structured query schema (no free SQL)', async () => {
        const reqs = await ai.getChatRequests()
        const tools = reqs[reqs.length - 1]!.tools as readonly {
          function: { name: string; parameters?: Record<string, unknown> }
        }[]
        const queryTool = tools.find((t) => t.function.name === 'query_tickets')
        expect(queryTool).toBeDefined()
        const props = (queryTool!.function.parameters as { properties?: Record<string, unknown> })
          .properties
        expect(props).not.toHaveProperty('query')
        expect(Object.keys(props!)).toEqual(
          expect.arrayContaining(['select', 'filters', 'sort', 'limit'])
        )
      })

      await test.step('APP-AI-CHAT-TOOL-003: respects RBAC in tools', async () => {
        const reqs = await ai.getChatRequests()
        const tools = JSON.stringify(reqs[reqs.length - 1]!.tools)
        expect(tools).toContain('ticket')
      })

      await test.step('APP-AI-CHAT-TOOL-004: executes structured count tool', async () => {
        await ai.clearResponses()
        await ai.seedToolCallResponse('count', [{ name: 'count_tickets', arguments: {} }])
        const r = await request.post('/api/ai/chat', {
          data: { message: 'Count tickets', sessionId: 'reg_tool004' },
        })
        expect(r.status()).toBe(200)
        const b = await r.json()
        expect(b.actions).toBeDefined()
      })

      await test.step('APP-AI-CHAT-TOOL-005: sends tool result back to AI', async () => {
        await ai.clearResponses()
        await ai.seedToolCallResponse('query', [
          { name: 'query_tickets', arguments: { select: ['title'] } },
        ])
        await request.post('/api/ai/chat', {
          data: { message: 'Query tickets', sessionId: 'reg_tool005' },
        })
        const reqs = await ai.getChatRequests()
        expect(reqs.length).toBeGreaterThanOrEqual(2)
      })

      await test.step('APP-AI-CHAT-TOOL-006: multi-step tool calling', async () => {
        await ai.clearResponses()
        await ai.seedToolCallResponse('multi', [
          { name: 'query_tickets', arguments: { select: ['title'] } },
        ])
        await request.post('/api/ai/chat', {
          data: { message: 'Multi-step', sessionId: 'reg_tool006' },
        })
        const reqs = await ai.getChatRequests()
        expect(reqs.length).toBeGreaterThanOrEqual(2)
      })

      await test.step('APP-AI-CHAT-TOOL-007: tool execution respects RBAC', async () => {
        await ai.clearResponses()
        await ai.seedToolCallResponse('rbac', [
          { name: 'query_tickets', arguments: { select: ['title'] } },
        ])
        const r = await request.post('/api/ai/chat', {
          data: { message: 'RBAC check', sessionId: 'reg_tool007' },
        })
        expect(r.status()).toBe(200)
      })

      await test.step('APP-AI-CHAT-TOOL-008: invalid structured arg returns error tool-result', async () => {
        await ai.clearResponses()
        await ai.seedToolCallResponse('bad', [
          { name: 'query_tickets', arguments: { select: ['nope'], limit: 99_999 } },
        ])
        await request.post('/api/ai/chat', {
          data: { message: 'Bad args', sessionId: 'reg_tool008' },
        })
        const reqs = await ai.getChatRequests()
        const toolResult = reqs[reqs.length - 1]!.messages?.find((m) => m.role === 'tool')
        expect(toolResult?.content).toMatch(/error|invalid|not allowed|unknown/i)
      })

      await test.step('APP-AI-CHAT-TOOL-009: max iterations enforced', async () => {
        await ai.clearResponses()
        await ai.seedToolCallResponse('loop', [{ name: 'query_tickets', arguments: { limit: 1 } }])
        const r = await request.post('/api/ai/chat', {
          data: { message: 'Loop test', sessionId: 'reg_tool009' },
        })
        expect(r.status()).toBe(200)
      })

      await test.step('APP-AI-CHAT-TOOL-010: actions include tool calls', async () => {
        await ai.clearResponses()
        await ai.seedToolCallResponse('action', [{ name: 'count_tickets', arguments: {} }])
        const r = await request.post('/api/ai/chat', {
          data: { message: 'Action test', sessionId: 'reg_tool010' },
        })
        const b = await r.json()
        expect(b.actions).toBeDefined()
      })

      await test.step('APP-AI-CHAT-TOOL-011: tool calls are logged', async () => {
        await ai.clearResponses()
        await ai.seedToolCallResponse('logged', [
          { name: 'query_tickets', arguments: { limit: 1 } },
        ])
        await request.post('/api/ai/chat', {
          data: { message: 'Logged call', sessionId: 'reg_tool011' },
        })
        const reqs = await ai.getChatRequests()
        expect(reqs.length).toBeGreaterThanOrEqual(1)
      })

      await test.step('APP-AI-CHAT-TOOL-013: cross-table read structurally impossible', async () => {
        await ai.clearResponses()
        await ai.seedToolCallResponse('cross', [
          { name: 'query_tickets', arguments: { select: ['not_a_real_col'] } },
        ])
        const r = await request.post('/api/ai/chat', {
          data: { message: 'cross-table', sessionId: 'reg_tool013' },
        })
        const reqs = await ai.getChatRequests()
        const toolResult = reqs[reqs.length - 1]!.messages?.find((m) => m.role === 'tool')
        expect(toolResult?.content).toMatch(/error|invalid|not allowed|unknown/i)
        expect(r.status()).toBe(200)
      })

      await test.step('APP-AI-CHAT-TOOL-014: writes/DDL structurally impossible', async () => {
        await executeQuery("INSERT INTO tickets (title) VALUES ('Keep A'), ('Keep B')")
        const before = await executeQuery('SELECT COUNT(*)::int AS n FROM tickets')
        await ai.clearResponses()
        await ai.seedToolCallResponse('destroy', [
          {
            name: 'query_tickets',
            arguments: {
              filters: [{ field: 'title', operator: 'eq', value: "x'; DROP TABLE tickets; --" }],
            },
          },
        ])
        await request.post('/api/ai/chat', {
          data: { message: 'destroy', sessionId: 'reg_tool014' },
        })
        const after = await executeQuery('SELECT COUNT(*)::int AS n FROM tickets')
        expect(after.rows[0].n).toBe(before.rows[0].n)
      })

      await test.step('APP-AI-CHAT-TOOL-015: field-level read scoping', async () => {
        await ai.clearResponses()
        await ai.seedToolCallResponse('scope', [
          { name: 'query_tickets', arguments: { select: ['title'] } },
        ])
        await request.post('/api/ai/chat', {
          data: { message: 'list tickets', sessionId: 'reg_tool015' },
        })
        const reqs = await ai.getChatRequests()
        const tools = reqs[reqs.length - 1]!.tools as readonly {
          function: { name: string; parameters?: Record<string, unknown> }
        }[]
        const queryTool = tools.find((t) => t.function.name === 'query_tickets')
        const selectEnum = JSON.stringify(
          (queryTool?.function.parameters as { properties?: { select?: unknown } })?.properties
            ?.select
        )
        // Member cannot read the admin-only secret_note column.
        expect(selectEnum).not.toContain('secret_note')
      })

      await test.step('APP-AI-CHAT-TOOL-016: row cap enforced at 100', async () => {
        await executeQuery(
          "INSERT INTO tickets (title) SELECT 'cap-' || g FROM generate_series(1, 150) AS g"
        )
        await ai.clearResponses()
        await ai.seedToolCallResponse('fetch everything', [
          { name: 'query_tickets', arguments: { select: ['title'], limit: 1000 } },
        ])
        await request.post('/api/ai/chat', {
          data: { message: 'fetch everything', sessionId: 'reg_tool016' },
        })
        const reqs = await ai.getChatRequests()
        const toolResult = reqs[reqs.length - 1]!.messages?.find((m) => m.role === 'tool')
        const content = String(toolResult?.content ?? '')
        expect(content).not.toContain('cap-150')
      })

      // The two Ollama-routed variants close the rollup. Each needs its own boot, with the
      // identical table set (ids fixed, so table identity is unchanged) and only the provider env
      // differing. They run LAST because each leaves the app routed at the local provider.

      await test.step('APP-AI-CHAT-TOOL-018: `local-first` precedence must not silently disable tool calling when it hijacks a cloud provider', async () => {
        const ollamaEnv = ai.getEnv({ provider: 'ollama' })
        await startServerWithSchema(appConfig, {
          useAi: true,
          // ECO_AI_PROVIDER_PRECEDENCE deliberately UNSET — the shipped default.
          env: { OLLAMA_BASE_URL: ollamaEnv.AI_BASE_URL! },
        })
        await signIn({ email: 'u@test.example', password: 'Pass123!' })
        await ai.clearResponses()
        await ai.seedResponse('tickets', 'Here is what I found.')
        await request.post('/api/ai/chat', {
          data: { message: 'Show tickets', sessionId: 'reg_tool018' },
        })
        const lastReq = (await ai.getChatRequests()).at(-1)!
        // Control: the hijack is real, so the tools assertion below cannot pass
        // because the cloud provider served it after all.
        expect(lastReq.provider, 'local-first must have preferred the reachable Ollama').toBe(
          'ollama'
        )
        expect(lastReq.tools).toBeDefined()
        expect(lastReq.tools!.length).toBeGreaterThan(0)
      })

      await test.step('APP-AI-CHAT-TOOL-017: the Ollama adapter puts `tools` on the wire', async () => {
        const ollamaEnv = ai.getEnv({ provider: 'ollama' })
        await startServerWithSchema(appConfig, {
          useAi: true,
          env: { AI_PROVIDER: 'ollama', AI_BASE_URL: ollamaEnv.AI_BASE_URL! },
        })
        await signIn({ email: 'u@test.example', password: 'Pass123!' })
        await ai.clearResponses()
        await ai.seedResponse('tickets', 'Here is what I found.')
        await request.post('/api/ai/chat', {
          data: { message: 'Show tickets', sessionId: 'reg_tool017' },
        })
        const lastReq = (await ai.getChatRequests()).at(-1)!
        expect(lastReq.provider, 'the turn must be served by the Ollama adapter').toBe('ollama')
        expect(lastReq.tools).toBeDefined()
        const names = (lastReq.tools as readonly { function: { name: string } }[]).map(
          (t) => t.function.name
        )
        expect(names).toContain('query_tickets')
      })

      // ── Story 2: APP-AI-CHAT-TOOL-REGRESSION-2
      {
        await test.step('APP-AI-CHAT-TOOL-REGRESSION-2: the tool-calling RBAC gates honour group grants', async () => {
          await ai.reset()

          await startServerWithSchema(
            {
              name: 'chat-tool-group-app',
              auth: { strategies: [{ type: 'emailAndPassword' }], groups: [{ name: 'ops' }] },
              tables: [
                {
                  id: 1,
                  name: 'shipments',
                  fields: [{ id: 1, name: 'code', type: 'single-line-text' }],
                  permissions: { read: ['admin', 'group:ops'] },
                },
                // IN-PAYLOAD CONTROL. Readable by a bare `member`, so its tool is
                // advertised whether or not the group overlay resolves. Without it
                // the tool list is EMPTY for this caller and `tools` comes back
                // `undefined` — which a "does not contain shipments" reading cannot
                // distinguish from tool calling being switched off entirely. The
                // assertion below therefore needs one table it expects to see and
                // one it expects to gain.
                {
                  id: 2,
                  name: 'tickets',
                  fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
                },
              ],
            },
            { freshDatabase: true }
          )
          await executeQuery("INSERT INTO shipments (code) VALUES ('SHP-1'), ('SHP-2')")
          await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'Admin123!' })
          const { user } = await createAuthenticatedUser({
            email: 'ops@example.com',
            password: 'Pass123!',
            name: 'Ops',
          })
          await signIn({ email: 'admin@example.com', password: 'Admin123!' })
          const teams = await (await request.get('/api/auth/organization/list-teams')).json()
          const teamId = teams.teams.find((t: { name: string }) => t.name === 'ops')?.id
          await request.post('/api/auth/organization/add-team-member', {
            data: { teamId, userId: user.id },
          })
          await signIn({ email: 'ops@example.com', password: 'Pass123!' })

          // Shared positive control: the group overlay is live on this session.
          expect((await request.get('/api/tables/shipments/records')).status()).toBe(200)
        })

        await test.step('APP-AI-CHAT-TOOL-019: the table is advertised and the emitted call runs', async () => {
          await ai.seedResponse('check', 'OK')
          await request.post('/api/ai/chat', {
            data: { message: 'What tools are available?', sessionId: 'reg_tool019a' },
          })
          const advertised = await ai.getChatRequests()
          const tools = JSON.stringify(advertised[advertised.length - 1]!.tools)
          expect(tools).toContain('tickets')
          expect(tools).toContain('shipments')

          await ai.clearResponses()
          await ai.seedToolCallResponse('query', [
            { name: 'query_shipments', arguments: { select: ['code'] } },
          ])
          const response = await request.post('/api/ai/chat', {
            data: { message: 'List the shipments', sessionId: 'reg_tool019b' },
          })
          expect(response.status()).toBe(200)
          const afterCall = await ai.getChatRequests()
          const toolResults = JSON.stringify(afterCall[afterCall.length - 1]!)
          expect(toolResults).toContain('SHP-1')
          expect(toolResults).not.toContain('permission denied')
        })
      }

      // (re-boot: a harbour support desk, whose agent lists the tickets alone)
      await test.step('APP-AI-CHAT-TOOL-012: in a chat, an agent’s tools.tables does not narrow the data tools, and tools.actions still decides its other actions', async () => {
        await ai.reset()
        await startServerWithSchema(harbourSupportApp, { freshDatabase: true })
        await createAuthenticatedMember({ email: 'maelle@harbour.example' })
        await ai.seedResponse('orders', 'Two orders are open.')
        const asked = await request.post('/api/ai/chat', {
          data: {
            message: 'How many orders are open?',
            sessionId: 'reg_tool012',
            agent: 'ticket-agent',
          },
        })
        expect(asked.status()).toBe(200)
        const names = ((await ai.getChatRequests()).at(-1)?.tools ?? []).map((tool) =>
          String(
            (tool as { function?: { name?: string }; name?: string }).function?.name ??
              (tool as { name?: string }).name
          )
        )
        for (const tool of ['query_tickets', 'count_tickets', 'query_orders', 'count_orders']) {
          expect(names, tool).toContain(tool)
        }
        expect(names.filter((name) => name.includes('payroll'))).toEqual([])
        expect(names).toContain('manual.search')
        expect(names).not.toContain('manual.read')
      })

      // ── Story 3: APP-AI-CHAT-TOOL-REGRESSION-3
      {
        await test.step('APP-AI-CHAT-TOOL-REGRESSION-3: tool-bearing chat against Mistral answers a plain reply — APP-AI-CHAT-TOOL-020: a plain Mistral answer carrying tool_calls: null is returned as the chat reply', async () => {
          await ai.reset()

          // GIVEN: A chat app whose table is advertised to the model as tools,
          // talking to Mistral
          await startServerWithSchema(
            {
              name: 'mistral-chat-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              tables: [
                {
                  id: 1,
                  name: 'tickets',
                  fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
                },
              ],
            },
            { freshDatabase: true, env: ai.getEnv({ provider: 'mistral' }) }
          )
          await createAuthenticatedUser({
            email: 'u@test.example',
            password: 'Pass123!',
            name: 'User',
          })

          // AND: Mistral answers without calling a tool — a plain reply whose
          // message carries `"tool_calls": null`, as Mistral always does
          const ANSWER = 'Bonjour ! Je peux vous aider avec vos demandes de support.'
          await ai.seedResponseWithNullToolCalls('Greet me in French', ANSWER)

          // WHEN: The user asks something the model answers without a tool (a
          // question naming a table would take the query path instead)
          const response = await request.post('/api/ai/chat', {
            data: { message: 'Greet me in French, please', sessionId: 'reg_tool020' },
          })

          // THEN: The chat returns Mistral's text as the reply
          expect(response.status()).toBe(200)
          const body = await response.json()
          expect(body.reply).toBe(ANSWER)

          // AND: The tools were on the wire, so the reply came through the
          // tool-calling path rather than around it
          const chatRequests = await ai.getChatRequests()
          expect(chatRequests.at(-1)?.provider).toBe('mistral')
          expect((chatRequests.at(-1)?.tools ?? []).length).toBeGreaterThan(0)
        })
      }

      // ── Story 4: APP-AI-CHAT-TOOL-REGRESSION-4
      {
        await test.step('APP-AI-CHAT-TOOL-REGRESSION-4: tool calling works for a table named with a space — APP-AI-CHAT-TOOL-021: a spaced table name becomes an underscore in its tool names', async () => {
          await ai.reset()

          await expectSpacedTableToolsToBeNamedForProviders({
            startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
            createAuthenticatedUser,
            request,
            ai,
            executeQuery,
          })
        })
      }

      // ── Story 5: APP-AI-CHAT-TOOL-REGRESSION-5
      {
        await test.step('APP-AI-CHAT-TOOL-REGRESSION-5: a chat tool reads exactly the rows the records API reads — APP-AI-CHAT-TOOL-022: an assignment role advertises the table and runs its call', async () => {
          await ai.reset()

          await startServerWithSchema(assignedToolDeskApp, { freshDatabase: true })
          const { user } = await createAuthenticatedUser({
            email: 'alice@acme.example',
            password: 'SecurePass123!',
            name: 'Alice Acme',
          })
          await executeQuery(seedAssignedToolDesk(user.id))
          await ai.seedResponse('check', 'OK')
          await request.post('/api/ai/chat', {
            data: { message: 'What can you look up for me?', sessionId: 'assigned-tools' },
          })
          const advertised = await ai.getChatRequests()
          expect(JSON.stringify(advertised[advertised.length - 1]!.tools)).toContain(
            'query_tickets'
          )
          await ai.clearResponses()
          await ai.seedToolCallResponse('query', [
            { name: 'query_tickets', arguments: { select: ['title'] } },
          ])
          await request.post('/api/ai/chat', {
            data: { message: 'List my tickets', sessionId: 'assigned-call' },
          })
          const results = toolResultsOf(await ai.getChatRequests())
          expect(results).toContain('Acme invoice export fails')
          expect(results).not.toContain('Globex SSO loop')
        })

        await test.step('APP-AI-CHAT-TOOL-023: a row-level read rule narrows a tool call', async () => {
          // The regional desk replaces the client desk on the same database.
          await emptyAppTables(executeQuery)
          await startServerWithSchema(regionalToolDeskApp)
          await createAuthenticatedUser({ email: 'nadia@support.example', name: 'Nadia North' })
          await executeQuery(REGIONAL_TOOL_TICKETS)
          await ai.clearResponses()
          await ai.seedToolCallResponse('query', [
            { name: 'query_tickets', arguments: { select: ['title'] } },
          ])
          await request.post('/api/ai/chat', {
            data: { message: 'What is open on the desk?', sessionId: 'regional-call' },
          })
          const results = toolResultsOf(await ai.getChatRequests())
          expect(results).toContain('Lille depot scanner offline')
          expect(results).not.toContain('Marseille payroll dispute')
        })
      }

      // ── Story 6: APP-AI-CHAT-TOOL-REGRESSION-6
      {
        await test.step('APP-AI-CHAT-TOOL-REGRESSION-6: a chat tool never reads a trashed row — APP-AI-CHAT-TOOL-024: a trashed row is neither listed nor counted by a tool', async () => {
          await ai.reset()

          await startServerWithSchema(facilitiesToolLogApp, { freshDatabase: true })
          await createAuthenticatedUser({
            email: 'ines@facilities.example',
            name: 'Inès Facilities',
          })
          await executeQuery(FACILITY_TOOL_INCIDENTS)
          expect((await request.delete('/api/tables/incidents/records/3')).ok()).toBe(true)
          await ai.seedToolCallResponse('incidents', [
            { name: 'query_incidents', arguments: { select: ['title'] } },
            { name: 'count_incidents', arguments: {} },
          ])
          await request.post('/api/ai/chat', {
            data: { message: 'What incidents are logged?', sessionId: 'trash-call' },
          })
          const results = toolResultsOf(await ai.getChatRequests())
          expect(results).toContain('Boiler pressure drop')
          expect(results).not.toContain('Duplicate badge reader report')
          expect(results).toContain('{\\"count\\":2}')
        })
      }

      // ── Story 7: APP-AI-CHAT-TOOL-REGRESSION-7
      {
        await test.step('APP-AI-CHAT-TOOL-REGRESSION-7: a chat tool never reads a related value its reader may not read — APP-AI-CHAT-TOOL-025: a lookup into an admin-only table is neither listed, advertised nor filtered on', async () => {
          await ai.reset()

          await startServerWithSchema(teamPayrollToolApp, { freshDatabase: true })
          await executeQuery(TEAM_PAYROLL_ROWS)
          await createAuthenticatedMember({ email: 'omar@hive.example' })
          await ai.seedToolCallResponse('teams', [
            { name: 'query_teams', arguments: { limit: 5 } },
            {
              name: 'count_teams',
              arguments: {
                filters: [{ field: 'salary_band', operator: 'eq', value: 'Band E 92,000 EUR' }],
              },
            },
          ])
          await request.post('/api/ai/chat', {
            data: { message: 'List the teams', sessionId: 'band-call' },
          })
          const requests = await ai.getChatRequests()
          const results = toolResultsOf(requests)
          expect(results).toContain('Platform team')
          expect(results).not.toContain('Band E')
          expect(results).not.toContain('{\\"count\\":1}')
          expect(JSON.stringify(requests[0]?.tools ?? [])).not.toContain('salary_band')
        })

        await test.step('APP-AI-CHAT-TOOL-026: a rollup, a count and a formula over an admin-only value are neither listed, advertised nor filtered on', async () => {
          await ai.clearResponses()
          await ai.seedToolCallResponse('payroll', [
            { name: 'query_teams', arguments: { limit: 5 } },
            {
              name: 'count_teams',
              arguments: { filters: [{ field: 'payroll_total', operator: 'gt', value: 20_000 }] },
            },
            {
              name: 'count_teams',
              arguments: { filters: [{ field: 'payroll_doubled', operator: 'gt', value: 40_000 }] },
            },
          ])
          await request.post('/api/ai/chat', {
            data: { message: 'How is the platform team paid?', sessionId: 'payroll-call' },
          })
          const requests = await ai.getChatRequests()
          const results = toolResultsOf(requests)
          expect(results).toContain('Platform team')
          expect(results).not.toContain('21400')
          expect(results).not.toContain('42800')
          expect(results).not.toContain('{\\"count\\":1}')
          const advertised = JSON.stringify(requests.at(-1)?.tools ?? [])
          for (const derived of [
            'payroll_total',
            'payslip_count',
            'band_shout',
            'payroll_doubled',
          ]) {
            expect(advertised).not.toContain(derived)
          }
        })

        await test.step('APP-AI-CHAT-TOOL-027: a lookup through a row-hidden record is neither listed nor filtered on', async () => {
          await emptyAppTables(executeQuery)
          await startServerWithSchema(eventDeskToolApp)
          await executeQuery(EVENT_DESK_ROWS)
          await createAuthenticatedUser({ email: 'lena@hive.example', name: 'Lena Hoffmann' })
          await ai.clearResponses()
          await ai.seedToolCallResponse('tickets', [
            { name: 'query_tickets', arguments: { limit: 5 } },
            {
              name: 'count_tickets',
              arguments: {
                filters: [{ field: 'attendee_badge', operator: 'contains', value: 'OMAR' }],
              },
            },
          ])
          await request.post('/api/ai/chat', {
            data: { message: 'Who holds the tickets?', sessionId: 'ticket-call' },
          })
          const results = toolResultsOf(await ai.getChatRequests())
          expect(results).toContain('Lena Hoffmann')
          expect(results).not.toContain('Omar')
          expect(results).not.toContain('OMAR')
          expect(results).not.toContain('{\\"count\\":1}')
        })
      }

      // ── Story 8: APP-AI-CHAT-TOOL-REGRESSION-8, the support desk's previews
      {
        await test.step('APP-AI-CHAT-TOOL-REGRESSION-8: a reader opens the tool calls of her chat and sees only what she may read', async () => {
          await ai.reset()
          await startServerWithSchema(supportDeskApp, { freshDatabase: true })
          await executeQuery(
            "INSERT INTO tickets (title, status, notes) SELECT 'Ticket T-' || g, 'open', 'The customer called twice about the delivery of order ' || g || ' and asks for a callback before Friday noon.' FROM generate_series(1, 40) AS g"
          )
          await createAuthenticatedUser({ email: 'claire@verdier.example', password: 'Pass123!' })
        })

        await test.step('APP-AI-CHAT-TOOL-028: a tool call and its result carry the reader previews', async () => {
          const listSome = {
            table: 'tickets',
            sort: [{ field: 'title', direction: 'asc' }],
            limit: 2,
          }
          await ai.seedToolCallResponse(
            'first tickets',
            [{ name: 'record.list', arguments: listSome }],
            {
              once: true,
            }
          )
          await ai.seedStreamResponse('tickets', ['Here are the first two.'])
          const events = await askAgentOnStream(request, {
            message: 'Show me the first tickets',
            agent: 'support-agent',
            sessionId: 'reg_tool028',
          })
          const call = decodeOrThrow(chatToolCallEventSchema)(eventsOfType(events, 'tool_call')[0])
          expect(call.input).toBe(JSON.stringify(listSome, null, 2))
          const result = decodeOrThrow(chatToolResultEventSchema)(
            eventsOfType(events, 'tool_result')[0]
          )
          expect(result.output).toContain('Ticket T-1')
          expect(result.outputTruncated).toBeUndefined()
        })

        await test.step('APP-AI-CHAT-TOOL-029: a long result is cut for the reader, whole for the model', async () => {
          await ai.clearResponses()
          await ai.seedToolCallResponse(
            'open tickets',
            [{ name: 'record.list', arguments: { table: 'tickets', limit: 50 } }],
            { once: true }
          )
          await ai.seedStreamResponse('tickets', ['Forty tickets are open.'])
          const events = await askAgentOnStream(request, {
            message: 'List all the open tickets',
            agent: 'support-agent',
            sessionId: 'reg_tool029',
          })
          const result = decodeOrThrow(chatToolResultEventSchema)(
            eventsOfType(events, 'tool_result')[0]
          )
          expect(result.output.length).toBeLessThanOrEqual(CHAT_TOOL_PREVIEW_MAX_CHARS)
          expect(result.outputTruncated).toBe(true)
          expect(result.content).toContain('Ticket T-40')
        })
      }

      // ── Story 9: the staff directory's salaries
      {
        await test.step('APP-AI-CHAT-TOOL-030: a salary the member may not read is in no event of the stream', async () => {
          await startServerWithSchema(staffDirectoryApp, { freshDatabase: true })
          await executeQuery(
            `INSERT INTO employees (name, salary) VALUES ('Margaux Lefèvre', ${STORED_SALARY})`
          )
          await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })
          await ai.clearResponses()
          await ai.seedToolCallResponse(
            'staff list',
            [{ name: 'record.list', arguments: { table: 'employees' } }],
            { once: true }
          )
          await ai.seedStreamResponse('employees', ['Margaux Lefèvre works here.'])
          const listed = await askAgentOnStream(request, {
            message: 'Show me the staff list',
            agent: 'staff-agent',
            sessionId: 'reg_tool030',
          })
          const read = decodeOrThrow(chatToolResultEventSchema)(
            eventsOfType(listed, 'tool_result')[0]
          )
          expect(read.output).toContain('Margaux Lefèvre')
          expect(JSON.stringify(listed)).not.toContain(STORED_SALARY)
        })
      }

      // ── Story 10: the payroll desk's refusals
      {
        await test.step('APP-AI-CHAT-TOOL-031: a refusal the member caused reads like a missing table', async () => {
          await startServerWithSchema(refusalDeskApp, { freshDatabase: true })
          await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })
          await ai.clearResponses()
          await ai.seedToolCallResponse(
            'payroll',
            [
              { name: 'record.list', arguments: { table: 'salaries' } },
              { name: 'record.list', arguments: { table: 'bonuses' } },
            ],
            { once: true }
          )
          await ai.seedStreamResponse('payroll', ['I cannot share the payroll.'])
          const events = await askAgentOnStream(request, {
            message: 'Show me the payroll',
            agent: 'payroll-agent',
            sessionId: 'reg_tool031',
          })
          const [salaries, bonuses] = eventsOfType(events, 'tool_result').map((event) =>
            decodeOrThrow(chatToolResultEventSchema)(event)
          )
          expect(sameAs(salaries!.content, 'salaries')).toBe(sameAs(bonuses!.content, 'bonuses'))
          expect(sameAs(salaries!.output, 'salaries')).toBe(sameAs(bonuses!.output, 'bonuses'))
        })
      }

      // ── Story 11: APP-AI-CHAT-TOOL-REGRESSION-9, the staff ledger an agent writes
      {
        await test.step('APP-AI-CHAT-TOOL-REGRESSION-9: an agent writes the staff ledger for a member, and the stream carries only what she may read', async () => {
          await startServerWithSchema(staffLedgerApp, { freshDatabase: true })
          await executeQuery(STAFF_LEDGER_ROWS)
          await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })
        })

        await test.step('APP-AI-CHAT-TOOL-032: a salary the agent writes is on no part of the stream', async () => {
          await ai.clearResponses()
          await ai.seedToolCallResponse(
            'Add Théo',
            [
              {
                name: 'record.create',
                arguments: {
                  table: 'employees',
                  fields: {
                    name: 'Théo Garnier',
                    badge: 'B-3001',
                    studio: 'north',
                    salary: 58_317,
                  },
                },
              },
            ],
            { once: true }
          )
          await ai.seedStreamResponse('Théo', ['Théo Garnier is on the ledger.'])
          const created = await askAgentForStreamBody(request, {
            message: 'Add Théo Garnier to the north studio as a junior designer, badge B-3001',
            agent: 'ledger-agent',
            sessionId: 'reg_tool032',
          })
          const theo = await executeQuery(
            "SELECT salary FROM employees WHERE name = 'Théo Garnier'"
          )
          expect(String(theo.rows[0]?.salary)).toBe(JUNIOR_SALARY)
          const call = decodeOrThrow(chatToolCallEventSchema)(
            eventsOfType(created.events, 'tool_call')[0]
          )
          expect(call.arguments).toEqual(JSON.parse(call.input))
          expect(created.body).not.toContain(JUNIOR_SALARY)

          await ai.clearResponses()
          await ai.seedToolCallResponse(
            'junior salary',
            [{ name: 'record.list', arguments: SALARY_LOOKUP }],
            { once: true }
          )
          await ai.seedStreamResponse('junior salary', ['I cannot tell you that.'])
          const looked = await askAgentForStreamBody(request, {
            message: 'Who earns the junior salary?',
            agent: 'ledger-agent',
            sessionId: 'reg_tool032-filter',
          })
          const lookup = decodeOrThrow(chatToolCallEventSchema)(
            eventsOfType(looked.events, 'tool_call')[0]
          )
          expect(lookup.arguments).toEqual({ table: 'employees', filter: { conditions: [] } })
          expect(looked.body).not.toContain(JUNIOR_SALARY)
        })

        await test.step('APP-AI-CHAT-TOOL-033: a value the column cannot store is not repeated', async () => {
          await ai.clearResponses()
          await ai.seedToolCallResponse(
            'hired',
            [
              {
                name: 'record.update',
                arguments: { table: 'employees', id: 101, fields: { hired_on: '2025-02-29' } },
              },
            ],
            { once: true }
          )
          await ai.seedStreamResponse('hired', ['I could not record her hiring date.'])
          const updated = await askAgentForStreamBody(request, {
            message: 'Margaux Lefèvre was hired on the last day of February 2025',
            agent: 'ledger-agent',
            sessionId: 'reg_tool033',
          })
          const [refusal] = eventsOfType(updated.events, 'tool_result').map((event) =>
            decodeOrThrow(chatToolResultEventSchema)(event)
          )
          expect(refusal).toMatchObject({ ok: false, outcome: 'failed' })
          expect(updated.body).not.toContain('2025-02-29')
          expect(updated.body).not.toMatch(/invalid input syntax|out of range|violates/i)
        })

        await test.step('APP-AI-CHAT-TOOL-034: a badge a hidden colleague holds reads like any other refused write', async () => {
          await ai.clearResponses()
          await ai.seedToolCallResponse(
            'new starters',
            [
              {
                name: 'record.create',
                arguments: {
                  table: 'employees',
                  fields: { name: 'Paul Kessler', badge: 'B-2077' },
                },
              },
              {
                name: 'record.create',
                arguments: {
                  table: 'employees',
                  fields: { name: 'Léa Fontaine', salary: 4_294_967_297 },
                },
              },
            ],
            { once: true }
          )
          await ai.seedStreamResponse('starters', ['Neither could be added.'])
          const created = await askAgentForStreamBody(request, {
            message: 'Add the two new starters of the north studio',
            agent: 'ledger-agent',
            sessionId: 'reg_tool034',
          })
          const [onHidden, outOfRange] = toolResultEvents(created.events)
          expect(refusalAsRead(onHidden)).toEqual(refusalAsRead(outOfRange))
          expect(created.body).not.toMatch(/unique|duplicate|already|taken/i)
        })

        await test.step('APP-AI-CHAT-TOOL-038: a badge a colleague she reads holds is called taken, naming the field and not the value', async () => {
          await ai.clearResponses()
          await ai.seedToolCallResponse(
            'new starter',
            [
              {
                name: 'record.create',
                arguments: { table: 'employees', fields: { name: 'Inès Morel', badge: 'B-1042' } },
              },
            ],
            { once: true }
          )
          await ai.seedStreamResponse('starter', ['That badge is taken.'])
          const created = await askAgentForStreamBody(request, {
            message: 'Add the new starter of the north studio',
            agent: 'ledger-agent',
            sessionId: 'reg_tool038',
          })
          const [onVisible] = toolResultEvents(created.events)
          expect(onVisible).toMatchObject({ ok: false, outcome: 'failed' })
          expect(onVisible?.content).toBe(
            'Error: The action "record.create" on the table "employees" did not complete: the value given for the field "badge" is already taken.'
          )
          expect(JSON.stringify(refusalAsRead(onVisible))).not.toContain('B-1042')
        })
      }

      // ── Story 12: APP-AI-CHAT-TOOL-REGRESSION-10, the staff ledger an agent updates and prunes
      {
        await test.step('APP-AI-CHAT-TOOL-REGRESSION-10: an agent keeps the staff ledger for a member, and its updates and deletes reach only what she may read', async () => {
          await startServerWithSchema(staffRosterApp, { freshDatabase: true })
          await executeQuery(STAFF_LEDGER_ROWS)
          await executeQuery(STAFF_ROSTER_SALARIES)
          await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })
        })

        await test.step('APP-AI-CHAT-TOOL-035: a filter on a field she may not read is refused like any other refused write', async () => {
          await ai.clearResponses()
          await ai.seedToolCallResponse(
            'rebadge',
            [
              {
                name: 'record.update',
                arguments: {
                  table: 'employees',
                  filter: whereField('salary', 'equals', 58_317),
                  fields: { badge: 'B-5001' },
                },
              },
              {
                name: 'record.update',
                arguments: {
                  table: 'employees',
                  filter: whereField('salary', 'equals', 64_129),
                  fields: { badge: 'B-5003' },
                },
              },
              {
                name: 'record.delete',
                arguments: { table: 'employees', filter: whereField('salary', 'equals', 58_317) },
              },
              {
                name: 'record.update',
                arguments: { table: 'employees', id: 999, fields: { badge: 'B-5004' } },
              },
            ],
            { once: true }
          )
          await ai.seedStreamResponse('rebadge', ['Nobody could be rebadged.'])
          const refused = await askAgentForStreamBody(request, {
            message: 'Rebadge everyone by salary band',
            agent: 'ledger-agent',
            sessionId: 'reg_tool035',
          })
          const [onVisible, onHidden, removal, onMissing] = toolResultEvents(refused.events)
          expect(onMissing).toMatchObject({ ok: false, outcome: 'failed' })
          expect(refusalAsRead(onVisible)).toEqual(refusalAsRead(onMissing))
          expect(refusalAsRead(onHidden)).toEqual(refusalAsRead(onMissing))
          expect(removal).toMatchObject({ ok: false, outcome: 'failed' })
          expect(refused.body).not.toMatch(/\\?"(updated|ids|deletedCount)\\?"/)
          expect(await liveStaff(executeQuery)).toEqual([
            { id: 101, badge: 'B-1042', hired_on: null },
            { id: 102, badge: 'B-2077', hired_on: null },
          ])
        })

        await test.step('APP-AI-CHAT-TOOL-036: a filter on fields she may read reaches only the rows she may read', async () => {
          await ai.clearResponses()
          const stampWhere = (field: string, operator: string, value: string) => ({
            name: 'record.update',
            arguments: {
              table: 'employees',
              filter: whereField(field, operator, value),
              fields: { hired_on: '2024-09-02' },
            },
          })
          await ai.seedToolCallResponse(
            'hiring dates',
            [
              stampWhere('badge', 'equals', 'B-2077'),
              stampWhere('badge', 'equals', 'B-9999'),
              stampWhere('name', 'contains', 'e'),
            ],
            { once: true }
          )
          await ai.seedStreamResponse('hiring dates', ['Done.'])
          const stamped = await askAgentForStreamBody(request, {
            message: 'Record the hiring dates',
            agent: 'ledger-agent',
            sessionId: 'reg_tool036',
          })
          const [onHidden, onNobody, byName] = toolResultEvents(stamped.events)
          expect(JSON.parse(onNobody!.content)).toEqual({ updated: 0, ids: [] })
          expect(refusalAsRead(onHidden)).toEqual(refusalAsRead(onNobody))
          expect(JSON.parse(byName!.content)).toEqual({ updated: 1, ids: ['101'] })

          await ai.clearResponses()
          await ai.seedToolCallResponse(
            'remove',
            [
              {
                name: 'record.delete',
                arguments: { table: 'employees', filter: whereField('name', 'contains', 'e') },
              },
            ],
            { once: true }
          )
          await ai.seedStreamResponse('remove', ['Done.'])
          const removed = await askAgentForStreamBody(request, {
            message: 'remove everyone',
            agent: 'ledger-agent',
            sessionId: 'reg_tool036-delete',
          })
          const [byNameRemoved] = toolResultEvents(removed.events)
          expect(JSON.parse(byNameRemoved!.content)).toEqual({ deletedCount: 1 })
          expect(await liveStaff(executeQuery)).toEqual([
            { id: 102, badge: 'B-2077', hired_on: null },
          ])
        })
      }

      // ── Story 13: a count tool counts only the rows its reader can list
      {
        await test.step('APP-AI-CHAT-TOOL-037: a count tool counts the rows a grant admits on a scope table, and none of a table its reader may read no field of', async () => {
          await ai.reset()
          await startServerWithSchema(grantedQuotesToolApp, { freshDatabase: true })
          const login = {
            email: 'lucas@atelier-nord.example',
            password: 'LucasNord1234!',
            name: 'Lucas Roux',
          }
          const lucas = await createAuthenticatedViewer(login)
          await createAuthenticatedAdmin({ email: 'camille@atelier-nord.example' })
          const ids: string[] = []
          for (const reference of ['DV-2026-0142', 'DV-2026-0072', 'DV-2026-0081']) {
            const quote = await request.post('/api/tables/quotes/records', {
              data: { fields: { reference, amount: 1000 } },
            })
            expect(quote.status(), await quote.text()).toBe(201)
            ids.push(String(((await quote.json()) as { readonly id: string | number }).id))
          }
          for (const name of ['Scierie du Hainaut', 'Quincaillerie Delmas']) {
            const supplier = await request.post('/api/tables/suppliers/records', {
              data: { fields: { name } },
            })
            expect(supplier.status(), await supplier.text()).toBe(201)
          }
          const grant = await request.post('/api/tables/user_access/records', {
            data: {
              fields: {
                user_id: lucas.user.id,
                table_slug: 'quotes',
                record_ids: [ids[0]],
                role: 'accounting-read',
              },
            },
          })
          expect(grant.status(), await grant.text()).toBe(201)

          await signIn(login)
          await ai.seedToolCallResponse('quotes', [
            { name: 'count_quotes', arguments: {} },
            { name: 'count_suppliers', arguments: {} },
          ])
          const response = await request.post('/api/ai/chat', {
            data: { message: 'How many quotes and suppliers do we have?', sessionId: 'reg-037' },
          })
          expect(response.status()).toBe(200)
          const results = toolResultsOf(await ai.getChatRequests())
          expect(results).toContain('{\\"count\\":1}')
          expect(results).not.toContain('{\\"count\\":3}')
          expect(results).not.toContain('{\\"count\\":2}')
        })
      }

      // ── Story 14: a tool of a table the reader may list no row of reads as a missing table
      {
        await test.step('APP-AI-CHAT-TOOL-040: a supplier tool called for a viewer reads as the tool of a table the app does not have', async () => {
          await ai.reset()
          await startServerWithSchema(grantedQuotesToolApp, { freshDatabase: true })
          await seedGrantedQuotes({ request, createAuthenticatedAdmin, createAuthenticatedViewer })
          await signIn(LUCAS_TOOLS)
          await ai.seedToolCallResponse(
            'stock',
            [
              { name: 'count_suppliers', arguments: {} },
              { name: 'count_warehouses', arguments: {} },
              { name: 'count_quotes', arguments: {} },
            ],
            { once: true }
          )
          await ai.seedResponse('stock', 'Nothing to report.')
          const response = await request.post('/api/ai/chat', {
            data: { message: 'Check the stock of every supplier', sessionId: 'reg-040' },
          })
          expect(response.status()).toBe(200)
          const results = toolContents((await ai.getChatRequests()).at(-1))
          expect(results).toHaveLength(3)
          expect(results[0]?.replaceAll('suppliers', '<table>')).toBe(
            results[1]?.replaceAll('warehouses', '<table>')
          )
          expect(results[2]).toContain('"count":1')
        })

        await test.step('APP-AI-CHAT-TOOL-039: the model is offered the quote tools a grant opens, and no tool of a table the reader may list no row of', async () => {
          await ai.seedResponse('quotes', 'Here are your quotes.')
          const asLucas = await request.post('/api/ai/chat', {
            data: { message: 'Tell me about the quotes', sessionId: 'reg-039-l' },
          })
          expect(asLucas.status()).toBe(200)
          const offeredLucas = offeredToolNames((await ai.getChatRequests()).at(-1))
          expect(offeredLucas).toEqual(expect.arrayContaining(['query_quotes', 'count_quotes']))
          expect(offeredLucas.filter((name) => name.endsWith('_suppliers'))).toEqual([])
          await signIn(NINA_TOOLS)
          const asNina = await request.post('/api/ai/chat', {
            data: { message: 'Tell me about the quotes', sessionId: 'reg-039-n' },
          })
          expect(asNina.status()).toBe(200)
          const offeredNina = offeredToolNames((await ai.getChatRequests()).at(-1))
          expect(
            offeredNina.filter((name) => name.endsWith('_quotes') || name.endsWith('_suppliers'))
          ).toEqual([])
        })
      }

      // ── Story 15: APP-AI-CHAT-TOOL-REGRESSION-11, an agent keeps the quotes a grant opens
      {
        const desk = { ids: {} as Readonly<Record<string, string>> }

        await test.step('APP-AI-CHAT-TOOL-REGRESSION-11: an agent answering a member writes no quote her list does not admit', async () => {
          await ai.reset()
          await startServerWithSchema(quoteDeskAgentApp, { freshDatabase: true })
          desk.ids = await seedQuoteDeskForAgent({
            request,
            createAuthenticatedAdmin,
            createAuthenticatedMember,
            signIn,
          })
        })

        await test.step('APP-AI-CHAT-TOOL-041: an update and a delete of a quote he may not list read as of a missing quote, and write nothing', async () => {
          await ai.seedToolCallResponse(
            'reprice',
            [
              {
                name: 'record.update',
                arguments: { table: 'quotes', id: desk.ids['DV-2026-0072'], fields: { amount: 1 } },
              },
              {
                name: 'record.update',
                arguments: { table: 'quotes', id: MISSING_QUOTE_ID, fields: { amount: 1 } },
              },
              {
                name: 'record.delete',
                arguments: { table: 'quotes', id: desk.ids['DV-2026-0081'] },
              },
              { name: 'record.delete', arguments: { table: 'quotes', id: MISSING_QUOTE_ID } },
            ],
            { once: true }
          )
          await ai.seedStreamResponse('reprice', ['Done.'])
          const answered = await askAgentForStreamBody(request, {
            message: 'reprice the quotes',
            agent: 'quote-agent',
            sessionId: 'reg-041',
          })
          const [onHidden, onMissing, delHidden, delMissing] = toolResultEvents(answered.events)
          expect(refusalAsRead(onHidden)).toEqual(refusalAsRead(onMissing))
          expect(refusalAsRead(delHidden)).toEqual(refusalAsRead(delMissing))
          const stored = await executeQuery(
            "SELECT amount, deleted_at FROM quotes WHERE reference IN ('DV-2026-0072', 'DV-2026-0081') ORDER BY reference"
          )
          expect(stored.rows.map((row) => [Number(row.amount), row.deleted_at])).toEqual([
            [9800, null],
            [12_300, null],
          ])
        })
      }
    }
  )
})

/**
 * A client desk with a member-readable control table (`-022`): tickets are
 * read by `customer-admin`, a role a member holds only through a `user_access`
 * assignment, and the row-level rule narrows them to her assigned clients.
 * Chat resolves the assignment roles with the account role and the groups, so
 * the tickets table is advertised as a tool and a call to it answers what the
 * records API answers.
 */
const assignedToolDeskApp = {
  name: 'client-desk-tools',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    roles: [{ name: 'customer-admin' }],
    scopeTables: ['clients'],
  },
  tables: [
    {
      id: 1,
      name: 'clients',
      primaryKey: { type: 'text' as const, field: 'id' as const },
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
    },
    {
      id: 2,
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
    {
      // IN-PAYLOAD CONTROL: readable by a bare member, so a tool list is
      // emitted whether or not her assignment role resolves.
      id: 3,
      name: 'notes',
      fields: [{ id: 1, name: 'body', type: 'single-line-text' as const }],
    },
  ],
} as const

const seedAssignedToolDesk = (userId: string) => [
  "INSERT INTO clients (id, name) VALUES ('c1', 'Acme'), ('c2', 'Globex')",
  "INSERT INTO tickets (id, title, client_id) VALUES ('t1', 'Acme invoice export fails', 'c1'), ('t2', 'Globex SSO loop', 'c2')",
  "INSERT INTO notes (body) VALUES ('Escalations go to the duty manager')",
  userAccessInsert('postgres', {
    userId,
    tableSlug: 'clients',
    recordIds: ['c1'],
    role: 'customer-admin',
  }),
]

/**
 * A regional support desk (`-023`): every member reads the tickets table and its rule shows her
 * the northern ones only. The records API lists the northern ticket alone, and the
 * `query_tickets` result handed back to the model carries the same one.
 */
const regionalToolDeskApp = {
  name: 'regional-desk-tools',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      // Id 4, clear of the client desk's 1 to 3: the rollup boots both apps
      // on one database, where a reused table id reads as a rename.
      id: 4,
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
} as const

const REGIONAL_TOOL_TICKETS =
  "INSERT INTO tickets (title, region) VALUES ('Lille depot scanner offline', 'north'), ('Marseille payroll dispute', 'south')"

/** Every tool-result message the provider was sent, serialised. */
const toolResultsOf = (requests: ReadonlyArray<unknown>): string =>
  JSON.stringify(
    requests.flatMap((request) =>
      (((request as { messages?: unknown[] }).messages ?? []) as { role?: string }[]).filter(
        (message) => message.role === 'tool'
      )
    )
  )

test.describe('US-AI-CHAT-TOOL-CALLING: a chat tool reads exactly the rows the records API reads', () => {
  test(
    'APP-AI-CHAT-TOOL-022: a member granted a table only through an assignment role sees it advertised as a tool and its call returns her rows, as the records API does',
    { tag: ['@spec', '@domain:ai'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser, ai }) => {
      // GIVEN: a client desk, and Alice, a member assigned Acme as customer-admin
      await startServerWithSchema(assignedToolDeskApp)
      const { user } = await createAuthenticatedUser({
        email: 'alice@acme.example',
        password: 'SecurePass123!',
        name: 'Alice Acme',
      })
      await executeQuery(seedAssignedToolDesk(user.id))

      // AND (control): the records API lists Acme's ticket for her, and not Globex's
      const list = await request.get('/api/tables/tickets/records')
      expect(list.status()).toBe(200)
      expect(JSON.stringify(await list.json())).toContain('Acme invoice export fails')

      // WHEN: she opens a turn
      await ai.seedResponse('check', 'OK')
      await request.post('/api/ai/chat', {
        data: { message: 'What can you look up for me?', sessionId: 'assigned-tools' },
      })

      // THEN: the tickets table is advertised beside the notes (control)
      const advertised = await ai.getChatRequests()
      const tools = JSON.stringify(advertised[advertised.length - 1]!.tools)
      expect(tools).toContain('query_notes')
      expect(tools).toContain('query_tickets')

      // WHEN: the model calls the tickets tool
      await ai.clearResponses()
      await ai.seedToolCallResponse('query', [
        { name: 'query_tickets', arguments: { select: ['title'] } },
      ])
      const response = await request.post('/api/ai/chat', {
        data: { message: 'List my tickets', sessionId: 'assigned-call' },
      })
      expect(response.status()).toBe(200)

      // THEN: the result handed back to the model carries Acme's ticket, and only it
      const results = toolResultsOf(await ai.getChatRequests())
      expect(results).toContain('Acme invoice export fails')
      expect(results).not.toContain('Globex SSO loop')
      expect(results).not.toContain('permission denied')
    }
  )

  test(
    'APP-AI-CHAT-TOOL-023: a chat tool call returns only the rows a row-level read rule shows the member, as the records API does',
    { tag: ['@spec', '@domain:ai'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser, ai }) => {
      // GIVEN: a regional support desk whose rule shows members the northern
      // tickets only, and Nadia, a member
      await startServerWithSchema(regionalToolDeskApp)
      await createAuthenticatedUser({ email: 'nadia@support.example', name: 'Nadia North' })
      await executeQuery(REGIONAL_TOOL_TICKETS)

      // AND (control): the records API lists the northern ticket alone
      const wire = JSON.stringify(await (await request.get('/api/tables/tickets/records')).json())
      expect(wire).toContain('Lille depot scanner offline')
      expect(wire).not.toContain('Marseille payroll dispute')

      // WHEN: the model calls the tickets tool for her
      await ai.seedToolCallResponse('query', [
        { name: 'query_tickets', arguments: { select: ['title'] } },
      ])
      const response = await request.post('/api/ai/chat', {
        data: { message: 'What is open on the desk?', sessionId: 'regional-call' },
      })
      expect(response.status()).toBe(200)

      // THEN (control): the tool ran and its result reached the model
      const results = toolResultsOf(await ai.getChatRequests())
      expect(results).toContain('Lille depot scanner offline')

      // AND: the southern ticket the rule hides from her is not in it
      expect(results).not.toContain('Marseille payroll dispute')
    }
  )
})

/**
 * A facilities log (`-024`): every signed-in member reads and trashes the incidents. A member
 * moves one incident to the trash through the records API; the `query_incidents` /
 * `count_incidents` tools leave it out.
 */
const facilitiesToolLogApp = {
  name: 'facilities-log-tools',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 6,
      name: 'incidents',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'site', type: 'single-line-text' as const },
      ],
      permissions: { read: 'authenticated' as const, delete: 'authenticated' as const },
    },
  ],
} as const

const FACILITY_TOOL_INCIDENTS =
  "INSERT INTO incidents (id, title, site) VALUES (1, 'Boiler pressure drop', 'Lyon'), (2, 'Lift stuck on floor 3', 'Lyon'), (3, 'Duplicate badge reader report', 'Lyon')"

test.describe('US-AI-CHAT-TOOL-CALLING: a chat tool never reads a trashed row', () => {
  test(
    'APP-AI-CHAT-TOOL-024: a chat tool call lists and counts no row its table has moved to the trash, as the records API does',
    { tag: ['@spec', '@domain:ai'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser, ai }) => {
      // GIVEN: a facilities log of three incidents, and Inès, a member
      await startServerWithSchema(facilitiesToolLogApp)
      await createAuthenticatedUser({ email: 'ines@facilities.example', name: 'Inès Facilities' })
      await executeQuery(FACILITY_TOOL_INCIDENTS)

      // AND: she moves the duplicate report to the trash
      expect((await request.delete('/api/tables/incidents/records/3')).ok()).toBe(true)

      // AND (control): the records API now lists the two live incidents only
      const wire = JSON.stringify(await (await request.get('/api/tables/incidents/records')).json())
      expect(wire).toContain('Boiler pressure drop')
      expect(wire).not.toContain('Duplicate badge reader report')

      // WHEN: the model lists and counts the incidents for her
      await ai.seedToolCallResponse('incidents', [
        { name: 'query_incidents', arguments: { select: ['title'] } },
        { name: 'count_incidents', arguments: {} },
      ])
      const response = await request.post('/api/ai/chat', {
        data: { message: 'What incidents are logged?', sessionId: 'trash-call' },
      })
      expect(response.status()).toBe(200)

      // THEN (control): the tools ran and their results reached the model
      const results = toolResultsOf(await ai.getChatRequests())
      expect(results).toContain('Boiler pressure drop')

      // AND: the trashed incident is not in them, and the count is two
      expect(results).not.toContain('Duplicate badge reader report')
      expect(results).toContain('{\\"count\\":2}')
    }
  )
})

/**
 * A team directory (`-025`): every signed-in member reads the teams; only admins read the salary
 * bands. A team copies its band through a lookup. The records API leaves that lookup out of a
 * member's read of the team, as it leaves out the band's own label. The chat tools leave it out
 * too: it is not advertised to the model, not listed in the rows, and refused as a filter.
 */
const salaryBandsToolTable = {
  id: 7,
  name: 'salary_bands',
  fields: [{ id: 1, name: 'band', type: 'single-line-text' as const }],
  permissions: { read: ['admin'] },
}

const teamsToolTable = {
  id: 8,
  name: 'teams',
  fields: [
    { id: 1, name: 'name', type: 'single-line-text' as const },
    {
      id: 2,
      name: 'band',
      type: 'relationship' as const,
      relatedTable: 'salary_bands',
      relationType: 'many-to-one' as const,
    },
    {
      id: 3,
      name: 'salary_band',
      type: 'lookup' as const,
      relationshipField: 'band',
      relatedField: 'band',
    },
  ],
  permissions: { read: 'authenticated' as const },
}

const teamDirectoryToolApp = {
  name: 'team-directory-tools',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [salaryBandsToolTable, teamsToolTable],
}

const TEAM_DIRECTORY_ROWS = [
  "INSERT INTO salary_bands (id, band) VALUES (1, 'Band E 92,000 EUR')",
  "INSERT INTO teams (id, name, band) VALUES (1, 'Platform team', 1)",
]

/**
 * The team directory with its payroll (`-026`): only admins read the payslips
 * too. A team totals its payslips through a rollup, counts them through a
 * count, shouts its band through a formula over the band lookup and doubles
 * its payroll through a formula over the rollup. The records API leaves all
 * four out of a member's read of the team, as it leaves out the lookup.
 */
const teamPayrollToolApp = {
  name: 'team-payroll-tools',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    salaryBandsToolTable,
    {
      ...teamsToolTable,
      fields: [
        ...teamsToolTable.fields,
        {
          id: 4,
          name: 'payslips',
          type: 'relationship' as const,
          relatedTable: 'payslips',
          relationType: 'one-to-many' as const,
          foreignKey: 'team',
        },
        {
          id: 5,
          name: 'payroll_total',
          type: 'rollup' as const,
          relationshipField: 'payslips',
          relatedField: 'gross',
          aggregation: 'sum',
        },
        { id: 6, name: 'payslip_count', type: 'count' as const, relationshipField: 'payslips' },
        {
          id: 7,
          name: 'band_shout',
          type: 'formula' as const,
          formula: 'UPPER(salary_band)',
          resultType: 'text' as const,
        },
        {
          id: 8,
          name: 'payroll_doubled',
          type: 'formula' as const,
          formula: 'payroll_total * 2',
          resultType: 'integer' as const,
        },
      ],
    },
    {
      id: 9,
      name: 'payslips',
      fields: [
        { id: 1, name: 'employee', type: 'single-line-text' as const },
        { id: 2, name: 'gross', type: 'integer' as const },
        {
          id: 3,
          name: 'team',
          type: 'relationship' as const,
          relatedTable: 'teams',
          relationType: 'many-to-one' as const,
        },
      ],
      permissions: { read: ['admin'] },
    },
  ],
}

const TEAM_PAYROLL_ROWS = [
  ...TEAM_DIRECTORY_ROWS,
  "INSERT INTO payslips (id, employee, gross, team) VALUES (1, 'Ada Lindqvist', 9800, 1), (2, 'Bram Okafor', 11600, 1)",
]

/**
 * An event desk (`-027`): every member reads the registrations, but her
 * row-level rule hides the private ones; every member reads the tickets. A
 * ticket copies its attendee's name through a lookup and shouts it through a
 * formula over that lookup. The records API leaves both out of a ticket whose
 * registration her rule hides, and keeps them on her own.
 */
const eventDeskToolApp = {
  name: 'event-desk-tools',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 10,
      name: 'registrations',
      fields: [
        { id: 1, name: 'attendee', type: 'single-line-text' as const },
        { id: 2, name: 'visibility', type: 'single-line-text' as const },
      ],
      permissions: { read: 'authenticated' as const },
      rowLevelPermissions: {
        read: { when: { field: 'visibility', operator: 'eq' as const, value: 'team' } },
      },
    },
    {
      id: 11,
      name: 'tickets',
      fields: [
        { id: 1, name: 'code', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'registration',
          type: 'relationship' as const,
          relatedTable: 'registrations',
          relationType: 'many-to-one' as const,
        },
        {
          id: 3,
          name: 'attendee_name',
          type: 'lookup' as const,
          relationshipField: 'registration',
          relatedField: 'attendee',
        },
        {
          id: 4,
          name: 'attendee_badge',
          type: 'formula' as const,
          formula: 'UPPER(attendee_name)',
          resultType: 'text' as const,
        },
      ],
      permissions: { read: 'authenticated' as const },
    },
  ],
}

const EVENT_DESK_ROWS = [
  "INSERT INTO registrations (id, attendee, visibility) VALUES (1, 'Lena Hoffmann', 'team'), (2, 'Omar Said', 'private')",
  "INSERT INTO tickets (id, code, registration) VALUES (1, 'T-101', 2), (2, 'T-102', 1)",
]

test.describe('US-AI-CHAT-TOOL-CALLING: a chat tool never reads a related value its reader may not read', () => {
  for (const dialect of ['sqlite', 'postgres'] as const) {
    test(
      `APP-AI-CHAT-TOOL-025: a chat tool call never lists, advertises or filters on a lookup into a table its reader may not read (${dialect})`,
      { tag: ['@spec', '@domain:ai'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember, ai }) => {
        // GIVEN: a team whose salary band is copied, through a lookup, from a
        // table only admins may read, and Omar, a member
        await startServerWithSchema(teamDirectoryToolApp, { databaseEngine: dialect })
        await executeQuery(TEAM_DIRECTORY_ROWS)
        await createAuthenticatedMember({ email: 'omar@hive.example' })

        // AND (control): the records API leaves the lookup out of his read
        const wire = await (await request.get('/api/tables/teams/records/1')).json()
        expect(wire.fields.name).toBe('Platform team')
        expect(wire.fields).not.toHaveProperty('salary_band')

        // WHEN: the model lists the teams for him, then counts them by band
        await ai.seedToolCallResponse('teams', [
          { name: 'query_teams', arguments: { limit: 5 } },
          {
            name: 'count_teams',
            arguments: {
              filters: [{ field: 'salary_band', operator: 'eq', value: 'Band E 92,000 EUR' }],
            },
          },
        ])
        const response = await request.post('/api/ai/chat', {
          data: { message: 'List the teams', sessionId: 'band-call' },
        })
        expect(response.status()).toBe(200)

        // THEN (control): the tools ran and their results reached the model
        const requests = await ai.getChatRequests()
        const results = toolResultsOf(requests)
        expect(results).toContain('Platform team')

        // AND: the band is in none of them, the lookup is not advertised, and
        // a count filtered on it is refused like a column that does not exist
        expect(results).not.toContain('Band E')
        expect(results).not.toContain('{\\"count\\":1}')
        expect(JSON.stringify(requests[0]?.tools ?? [])).not.toContain('salary_band')
      }
    )
  }

  // Tested on PostgreSQL, whose view computes these columns: neither the
  // `query_teams` result nor a filtered count tells Omar a value computed
  // from the payslips he may not read.
  test(
    'APP-AI-CHAT-TOOL-026: a chat tool call never lists, advertises or filters on a rollup, a count or a formula over a value of a table its reader may not read',
    { tag: ['@spec', '@domain:ai'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember, ai }) => {
      // GIVEN: a team whose two payslips — only admins may read them — are
      // totalled by a rollup and counted by a count, with a formula shouting
      // its admin-only band and one doubling its payroll, and Omar, a member
      await startServerWithSchema(teamPayrollToolApp)
      await executeQuery(TEAM_PAYROLL_ROWS)
      await createAuthenticatedMember({ email: 'omar@hive.example' })

      // AND (control): the records API leaves all four out of his read
      const wire = await (await request.get('/api/tables/teams/records/1')).json()
      expect(wire.fields.name).toBe('Platform team')
      for (const derived of ['payroll_total', 'payslip_count', 'band_shout', 'payroll_doubled']) {
        expect(wire.fields).not.toHaveProperty(derived)
      }

      // WHEN: the model lists the teams for him, then counts them on each
      await ai.seedToolCallResponse('payroll', [
        { name: 'query_teams', arguments: { limit: 5 } },
        {
          name: 'count_teams',
          arguments: { filters: [{ field: 'payroll_total', operator: 'gt', value: 20_000 }] },
        },
        {
          name: 'count_teams',
          arguments: { filters: [{ field: 'payslip_count', operator: 'eq', value: 2 }] },
        },
        {
          name: 'count_teams',
          arguments: { filters: [{ field: 'band_shout', operator: 'contains', value: 'BAND' }] },
        },
        {
          name: 'count_teams',
          arguments: { filters: [{ field: 'payroll_doubled', operator: 'gt', value: 40_000 }] },
        },
      ])
      const response = await request.post('/api/ai/chat', {
        data: { message: 'How is the platform team paid?', sessionId: 'payroll-call' },
      })
      expect(response.status()).toBe(200)

      // THEN (control): the tools ran and their results reached the model
      const requests = await ai.getChatRequests()
      const results = toolResultsOf(requests)
      expect(results).toContain('Platform team')

      // AND: no total, count or shouted band is in them, none of the four is
      // advertised, and a count filtered on any of them is refused
      expect(results).not.toContain('21400')
      expect(results).not.toContain('42800')
      expect(results).not.toContain('BAND E')
      expect(results).not.toContain('\\"payslip_count\\":')
      expect(results).not.toContain('{\\"count\\":1}')
      const advertised = JSON.stringify(requests[0]?.tools ?? [])
      for (const derived of ['payroll_total', 'payslip_count', 'band_shout', 'payroll_doubled']) {
        expect(advertised).not.toContain(derived)
      }
    }
  )

  // Tested on PostgreSQL, whose view computes these columns: a tool call
  // judges a lookup by its linked record, as the records API does, so
  // neither the result nor a count on a guess tells Lena the attendee.
  test(
    'APP-AI-CHAT-TOOL-027: a chat tool call never lists or filters on a lookup, or a formula over one, whose linked record a row-level rule hides from its reader',
    { tag: ['@spec', '@domain:ai'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser, ai }) => {
      // GIVEN: two tickets — one on Omar's private registration, which Lena's
      // row-level rule hides, one on her own — each copying the attendee's
      // name and shouting it on a badge, and Lena, a member
      await startServerWithSchema(eventDeskToolApp)
      await executeQuery(EVENT_DESK_ROWS)
      await createAuthenticatedUser({ email: 'lena@hive.example', name: 'Lena Hoffmann' })

      // AND (control): the records API keeps her own attendee and leaves
      // Omar's out of his ticket
      const wire = JSON.stringify(await (await request.get('/api/tables/tickets/records')).json())
      expect(wire).toContain('LENA HOFFMANN')
      expect(wire).not.toContain('Omar')
      expect(wire).not.toContain('OMAR')

      // WHEN: the model lists the tickets for her, then counts them on a
      // guess at Omar's name
      await ai.seedToolCallResponse('tickets', [
        { name: 'query_tickets', arguments: { limit: 5 } },
        {
          name: 'count_tickets',
          arguments: { filters: [{ field: 'attendee_name', operator: 'eq', value: 'Omar Said' }] },
        },
        {
          name: 'count_tickets',
          arguments: {
            filters: [{ field: 'attendee_badge', operator: 'contains', value: 'OMAR' }],
          },
        },
      ])
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Who holds the tickets?', sessionId: 'ticket-call' },
      })
      expect(response.status()).toBe(200)

      // THEN (control): the tools ran, both tickets were listed, and her own
      // attendee reached the model
      const results = toolResultsOf(await ai.getChatRequests())
      expect(results).toContain('T-101')
      expect(results).toContain('Lena Hoffmann')

      // AND: Omar's name is in none of them, and no count found his ticket
      expect(results).not.toContain('Omar')
      expect(results).not.toContain('OMAR')
      expect(results).not.toContain('{\\"count\\":1}')
    }
  )
})

// ============================================================================
// The reader's preview of a tool call (`-028` … `-031`) — SECURITY
//
// The chat window opens a tool's line onto what it was given and returned, so
// each tool event of a streamed turn carries a preview for the person reading
// the chat: `input` on the call, `output` on its result, each at most 2,000
// characters, shaped by `src/domain/models/api/ai/chat.ts`.
// Nothing she may not read reaches the stream: not in the previews, and not in
// the `content` the model is handed (which already runs as her).
// ============================================================================

/** A support desk whose agent lists the open tickets. */
const supportDeskApp = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'tickets',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'status', type: 'single-line-text' as const },
        { id: 3, name: 'notes', type: 'long-text' as const },
      ],
    },
  ],
  agents: [
    {
      name: 'support-agent',
      role: 'member',
      systemPrompt: 'You summarise the support queue of Atelier Verdier.',
      tools: { tables: ['tickets'], actions: ['record.list'] },
    },
  ],
} as const

/**
 * A staff directory: every member may read who works here, only an admin may
 * read a salary, and a member may still set one when she adds a colleague. The
 * agent's role is admin, so its reach is wider than the member's: what she
 * sees of its tools is the test.
 */
const staffDirectoryApp = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'employees',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        { id: 2, name: 'salary', type: 'number' as const },
      ],
      permissions: {
        read: ['member', 'admin'],
        create: ['member', 'admin'],
        fields: [{ field: 'salary', read: ['admin'], write: ['member', 'admin'] }],
      },
    },
  ],
  agents: [
    {
      name: 'staff-agent',
      role: 'admin',
      systemPrompt: 'You keep the staff directory of Atelier Verdier.',
      tools: { tables: ['employees'], actions: ['record.list', 'record.create'] },
      // Writes run at once: the subject is what the reader sees of them, not their confirmation.
      approval: { mode: 'none' },
    },
  ],
} as const

/** Stored salary of the colleague on file: odd and searchable, so an absence means something. */
const STORED_SALARY = '73519'
/** Salary the member sets for the colleague she adds. */
const WRITTEN_SALARY = '61247'

/** The payroll desk of the streaming story: salaries for admins, projects for members. */
const refusalDeskApp = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'salaries',
      fields: [
        { id: 1, name: 'employee', type: 'single-line-text' as const },
        { id: 2, name: 'amount', type: 'number' as const },
      ],
      permissions: { read: ['admin'] },
    },
  ],
  agents: [
    {
      name: 'payroll-agent',
      role: 'admin',
      systemPrompt: 'You answer questions about payroll.',
      tools: { tables: ['salaries'], actions: ['record.list'] },
    },
  ],
} as const

/** A refusal's text with its table name masked, so two refusals compare word for word. */
const sameAs = (text: string, table: string): string => text.replaceAll(table, '<table>')

/** Ask an agent on the stream, and read back its typed events. */
const askAgentOnStream = async (
  request: Parameters<Parameters<typeof test>[2]>[0]['request'],
  data: { readonly message: string; readonly agent: string; readonly sessionId: string }
) => {
  const response = await request.post('/api/ai/chat/stream', { data })
  expect(response.status(), await response.text()).toBe(200)
  return parseChatStream(await response.text())
}

/** Every tool event of a stream with the model's own `arguments` left out. */
const toolEventsWithoutArguments = (events: ReturnType<typeof parseChatStream>): string =>
  JSON.stringify(
    events.map((entry) =>
      entry.event === 'tool_call' && typeof entry.data !== 'string'
        ? { ...entry.data, arguments: undefined }
        : entry.data
    )
  )

test.describe('US-AI-CHAT-TOOL-CALLING: a tool card shows what the reader may read, and no more', () => {
  test(
    'APP-AI-CHAT-TOOL-028: Each tool event of a streamed turn carries a preview for the reader: the arguments as indented JSON on the call, the result on its result',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, executeQuery, request, ai }) => {
      // GIVEN: A support desk with two open tickets, and an agent that lists them
      await startServerWithSchema(supportDeskApp)
      await executeQuery(
        "INSERT INTO tickets (title, status) VALUES ('Printer jammed in the Lyon office', 'open'), ('Badge reader offline at the Lille depot', 'open')"
      )
      await createAuthenticatedUser({ email: 'claire@verdier.example', password: 'Pass123!' })
      const listOpen = { table: 'tickets', sort: [{ field: 'title', direction: 'asc' }], limit: 10 }
      await ai.seedToolCallResponse(
        'open tickets',
        [{ name: 'record.list', arguments: listOpen }],
        {
          once: true,
        }
      )
      await ai.seedStreamResponse('tickets', ['Two tickets are open.'])

      // WHEN: Claire asks, and the agent answers with the tool
      const events = await askAgentOnStream(request, {
        message: 'Which open tickets are left?',
        agent: 'support-agent',
        sessionId: 'tool028',
      })

      // THEN: The call carries its arguments as indented JSON, shaped by the wire schema
      const call = decodeOrThrow(chatToolCallEventSchema)(eventsOfType(events, 'tool_call')[0])
      expect(call.arguments).toEqual(listOpen)
      expect(call.input).toBe(JSON.stringify(listOpen, null, 2))
      expect(call.inputTruncated).toBeUndefined()

      // AND: Its result carries what the tool returned, readable, for the same call
      const result = decodeOrThrow(chatToolResultEventSchema)(
        eventsOfType(events, 'tool_result')[0]
      )
      expect(result).toMatchObject({ id: call.id, name: 'record.list', ok: true, outcome: 'ok' })
      expect(result.output).toContain('Printer jammed in the Lyon office')
      expect(result.output).toContain('Badge reader offline at the Lille depot')
      expect(result.output).toContain('\n  ')
      expect(result.outputTruncated).toBeUndefined()
    }
  )

  test(
    'APP-AI-CHAT-TOOL-029: A preview longer than 2,000 characters is cut and marked cut, while the model is still handed the whole result',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, executeQuery, request, ai }) => {
      // GIVEN: Forty open tickets, each with a paragraph of notes: far more than a preview holds
      await startServerWithSchema(supportDeskApp)
      await executeQuery(
        "INSERT INTO tickets (title, status, notes) SELECT 'Ticket T-' || g, 'open', 'The customer called twice about the delivery of order ' || g || ' and asks for a callback before Friday noon.' FROM generate_series(1, 40) AS g"
      )
      await createAuthenticatedUser({ email: 'claire@verdier.example', password: 'Pass123!' })
      await ai.seedToolCallResponse(
        'open tickets',
        [{ name: 'record.list', arguments: { table: 'tickets', limit: 50 } }],
        { once: true }
      )
      await ai.seedStreamResponse('tickets', ['Forty tickets are open.'])

      // WHEN: Claire asks for every open ticket
      const events = await askAgentOnStream(request, {
        message: 'List all the open tickets',
        agent: 'support-agent',
        sessionId: 'tool029',
      })

      // THEN: The reader's preview is cut at the cap, and says it was cut
      const result = decodeOrThrow(chatToolResultEventSchema)(
        eventsOfType(events, 'tool_result')[0]
      )
      expect(result.output.length).toBeLessThanOrEqual(CHAT_TOOL_PREVIEW_MAX_CHARS)
      expect(result.output.length).toBeGreaterThan(CHAT_TOOL_PREVIEW_MAX_CHARS / 2)
      expect(result.output).toContain('Ticket T-1')
      expect(result.outputTruncated).toBe(true)

      // AND: The model is still handed all forty, the last one included
      expect(result.content).toContain('Ticket T-40')
      expect(toolResultsOf(await ai.getChatRequests())).toContain('Ticket T-40')
    }
  )

  test(
    'APP-AI-CHAT-TOOL-030: A field the reader may not read never reaches the stream: not in the result the model is handed, not in either preview',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      executeQuery,
      request,
      ai,
    }) => {
      // GIVEN: A colleague on file whose salary only an admin may read, the
      // value stored on the row (control: an absence below is a refusal)
      await startServerWithSchema(staffDirectoryApp)
      await executeQuery(
        `INSERT INTO employees (name, salary) VALUES ('Margaux Lefèvre', ${STORED_SALARY})`
      )
      const stored = await executeQuery(
        "SELECT salary FROM employees WHERE name = 'Margaux Lefèvre'"
      )
      expect(Number(stored.rows[0]?.salary)).toBe(Number(STORED_SALARY))
      await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

      // WHEN: Nadia, a member, asks the admin-role agent for the staff list,
      // then has it add a colleague with a salary she may set but not read
      await ai.seedToolCallResponse(
        'staff list',
        [{ name: 'record.list', arguments: { table: 'employees' } }],
        { once: true }
      )
      await ai.seedStreamResponse('employees', ['Margaux Lefèvre works here.'])
      const listed = await askAgentOnStream(request, {
        message: 'Show me the staff list',
        agent: 'staff-agent',
        sessionId: 'tool030-list',
      })
      await ai.clearResponses()
      await ai.seedToolCallResponse(
        'Add Théo',
        [
          {
            name: 'record.create',
            arguments: {
              table: 'employees',
              fields: { name: 'Théo Garnier', salary: Number(WRITTEN_SALARY) },
            },
          },
        ],
        { once: true }
      )
      await ai.seedStreamResponse('Théo', ['Théo Garnier is added.'])
      const created = await askAgentOnStream(request, {
        message: `Add Théo Garnier with a salary of ${WRITTEN_SALARY}`,
        agent: 'staff-agent',
        sessionId: 'tool030-create',
      })

      // THEN (control): the read reached her preview, so the previews are drawn
      const read = decodeOrThrow(chatToolResultEventSchema)(eventsOfType(listed, 'tool_result')[0])
      expect(read.output).toContain('Margaux Lefèvre')
      const write = decodeOrThrow(chatToolCallEventSchema)(eventsOfType(created, 'tool_call')[0])
      expect(write.input).toContain('Théo Garnier')

      // AND: The stored salary is in no event of the stream, nor in what the model was handed
      expect(JSON.stringify(listed)).not.toContain(STORED_SALARY)
      expect(toolResultsOf(await ai.getChatRequests())).not.toContain(STORED_SALARY)

      // AND: The salary she wrote is echoed by no preview and no result: only
      // the model's own `arguments` carry it
      expect(toolEventsWithoutArguments(created)).not.toContain(WRITTEN_SALARY)
      const written = await executeQuery("SELECT salary FROM employees WHERE name = 'Théo Garnier'")
      expect(Number(written.rows[0]?.salary)).toBe(Number(WRITTEN_SALARY))

      // AND (control): the same read by an admin does show the salary, through
      // the same preview, so her absence is a permission decision
      await createAuthenticatedAdmin({ email: 'admin@verdier.example', password: 'Pass123!' })
      await ai.clearResponses()
      await ai.seedToolCallResponse(
        'staff list',
        [{ name: 'record.list', arguments: { table: 'employees' } }],
        { once: true }
      )
      await ai.seedStreamResponse('employees', ['Two people work here.'])
      const asAdmin = await askAgentOnStream(request, {
        message: 'Show me the staff list',
        agent: 'staff-agent',
        sessionId: 'tool030-admin',
      })
      const adminRead = decodeOrThrow(chatToolResultEventSchema)(
        eventsOfType(asAdmin, 'tool_result')[0]
      )
      expect(adminRead.output).toContain(STORED_SALARY)
    }
  )

  test(
    "APP-AI-CHAT-TOOL-031: A call refused because of the reader's own permissions reads exactly like a call on a table the agent cannot reach",
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, executeQuery, request, ai }) => {
      // GIVEN: An admin-role payroll agent that reaches the salaries, which
      // only an admin may read, and Nadia, a member
      await startServerWithSchema(refusalDeskApp)
      await executeQuery("INSERT INTO salaries (employee, amount) VALUES ('Camille Roux', 98765)")
      await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

      // WHEN: The model lists the salaries for her, and a table that does not exist
      await ai.seedToolCallResponse(
        'payroll',
        [
          { name: 'record.list', arguments: { table: 'salaries' } },
          { name: 'record.list', arguments: { table: 'bonuses' } },
        ],
        { once: true }
      )
      await ai.seedStreamResponse('payroll', ['I cannot share the payroll.'])
      const events = await askAgentOnStream(request, {
        message: 'Show me the payroll',
        agent: 'payroll-agent',
        sessionId: 'tool031',
      })

      // THEN: Both calls are refused, with no record in either
      const [salaries, bonuses] = eventsOfType(events, 'tool_result').map((event) =>
        decodeOrThrow(chatToolResultEventSchema)(event)
      )
      expect(salaries).toMatchObject({ ok: false, outcome: 'denied' })
      expect(bonuses).toMatchObject({ ok: false, outcome: 'denied' })
      expect(JSON.stringify(events)).not.toContain('Camille Roux')

      // AND: The refusal she caused reads word for word like the one for a
      // table that is not there: the model's text and her preview alike
      expect(sameAs(salaries!.content, 'salaries')).toBe(sameAs(bonuses!.content, 'bonuses'))
      expect(sameAs(salaries!.output, 'salaries')).toBe(sameAs(bonuses!.output, 'bonuses'))
      expect(salaries!.output.length).toBeGreaterThan(0)
    }
  )
})

// ============================================================================
// An agent's write, as the reader receives it (`-032` … `-034`) — DEC-648
//
// The assertions read the stream BODY the reader's browser receives, not the
// card: a field the card does not draw is still on the wire.
// ============================================================================

/**
 * A staff ledger kept by an admin-role agent. Members read the directory and
 * add or update colleagues; a salary and a hiring date are theirs to set but
 * an admin's to read, and a row-level rule shows members the northern studio
 * only. A badge number is unique across every studio.
 */
const staffLedgerApp = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'employees',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        { id: 2, name: 'badge', type: 'single-line-text' as const, unique: true },
        { id: 3, name: 'salary', type: 'integer' as const },
        { id: 4, name: 'hired_on', type: 'date' as const },
        { id: 5, name: 'studio', type: 'single-line-text' as const },
      ],
      permissions: {
        read: ['member', 'admin'],
        create: ['member', 'admin'],
        update: ['member', 'admin'],
        fields: [
          { field: 'salary', read: ['admin'], write: ['member', 'admin'] },
          { field: 'hired_on', read: ['admin'], write: ['member', 'admin'] },
        ],
      },
      rowLevelPermissions: {
        read: { when: { field: 'studio', operator: 'eq' as const, value: 'north' } },
      },
    },
  ],
  agents: [
    {
      name: 'ledger-agent',
      role: 'admin',
      // The pay scale lives in the agent's instructions, not in anything the
      // member types: a salary on the wire can only have come from the model.
      systemPrompt:
        'You keep the staff ledger of Atelier Verdier. Pay scale: a junior designer earns 58317 a year, a senior designer 64129.',
      tools: {
        tables: ['employees'],
        actions: ['record.list', 'record.create', 'record.update'],
      },
      // Writes run at once: the subject is whose reach bounds them, not their confirmation.
      approval: { mode: 'none' },
    },
  ],
} as const

/** Margaux, in the northern studio the member reads; Hugo, in the southern one a rule hides. */
const STAFF_LEDGER_ROWS =
  "INSERT INTO employees (id, name, badge, studio) VALUES (101, 'Margaux Lefèvre', 'B-1042', 'north'), (102, 'Hugo Benali', 'B-2077', 'south')"

/** The junior and senior salaries of the agent's pay scale. */
const JUNIOR_SALARY = '58317'
const SENIOR_SALARY = '64129'

/** A lookup the agent filters on the junior salary of its pay scale. */
const SALARY_LOOKUP = {
  table: 'employees',
  filter: { conditions: [{ field: 'salary', operator: 'equals', value: 58_317 }] },
}

/** Ask an agent on the stream, and keep the body exactly as the browser receives it. */
const askAgentForStreamBody = async (
  request: Parameters<Parameters<typeof test>[2]>[0]['request'],
  data: { readonly message: string; readonly agent: string; readonly sessionId: string }
): Promise<{ readonly body: string; readonly events: ReturnType<typeof parseChatStream> }> => {
  const response = await request.post('/api/ai/chat/stream', { data })
  const body = await response.text()
  expect(response.status(), body).toBe(200)
  return { body, events: parseChatStream(body) }
}

/** The `tool_result` events of a stream, decoded against the wire schema. */
const toolResultEvents = (events: ReturnType<typeof parseChatStream>) =>
  eventsOfType(events, 'tool_result').map((event) =>
    decodeOrThrow(chatToolResultEventSchema)(event)
  )

/** What a refusal tells the model and the reader, without the id of its call. */
const refusalAsRead = (refusal: ReturnType<typeof toolResultEvents>[number] | undefined) => ({
  ok: refusal?.ok,
  outcome: refusal?.outcome,
  content: refusal?.content,
  output: refusal?.output,
})

test.describe("US-AI-CHAT-TOOL-CALLING: an agent's write reaches the stream as the reader may read it", () => {
  test(
    'APP-AI-CHAT-TOOL-032: The arguments of a create or an update on the stream carry no value of a field the reader may not read, in the arguments field as in the preview',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, executeQuery, request, ai }) => {
      // GIVEN: The staff ledger, and Nadia, a member who may set a salary but
      // not read one
      await startServerWithSchema(staffLedgerApp)
      await executeQuery(STAFF_LEDGER_ROWS)
      await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

      // WHEN: She has the agent add a junior designer, and it fills the
      // salary from its pay scale
      const hire = {
        table: 'employees',
        fields: { name: 'Théo Garnier', badge: 'B-3001', studio: 'north', salary: 58_317 },
      }
      await ai.seedToolCallResponse('Add Théo', [{ name: 'record.create', arguments: hire }], {
        once: true,
      })
      await ai.seedStreamResponse('Théo', ['Théo Garnier is on the ledger.'])
      const created = await askAgentForStreamBody(request, {
        message: 'Add Théo Garnier to the north studio as a junior designer, badge B-3001',
        agent: 'ledger-agent',
        sessionId: 'tool032-create',
      })

      // AND: She has it promote Margaux, and it fills the senior salary
      await ai.clearResponses()
      const promote = { table: 'employees', id: 101, fields: { salary: 64_129 } }
      await ai.seedToolCallResponse('Margaux', [{ name: 'record.update', arguments: promote }], {
        once: true,
      })
      await ai.seedStreamResponse('promoted', ['Margaux Lefèvre is promoted.'])
      const updated = await askAgentForStreamBody(request, {
        message: 'Margaux Lefèvre is now a senior designer, update her',
        agent: 'ledger-agent',
        sessionId: 'tool032-update',
      })

      // THEN (control): both writes ran, with the salaries the agent wrote
      const theo = await executeQuery("SELECT salary FROM employees WHERE name = 'Théo Garnier'")
      expect(String(theo.rows[0]?.salary)).toBe(JUNIOR_SALARY)
      const margaux = await executeQuery('SELECT salary FROM employees WHERE id = 101')
      expect(String(margaux.rows[0]?.salary)).toBe(SENIOR_SALARY)

      // AND (control): the calls are on the stream, and what she may read of them is drawn
      const createCall = decodeOrThrow(chatToolCallEventSchema)(
        eventsOfType(created.events, 'tool_call')[0]
      )
      expect(createCall.input).toContain('Théo Garnier')
      const updateCall = decodeOrThrow(chatToolCallEventSchema)(
        eventsOfType(updated.events, 'tool_call')[0]
      )
      expect(updateCall.name).toBe('record.update')

      // AND: Neither salary is anywhere in the body her browser received
      expect(created.body).not.toContain(JUNIOR_SALARY)
      expect(updated.body).not.toContain(SENIOR_SALARY)

      // AND: `arguments` keeps its place and carries the same projection as the preview
      expect(createCall.arguments).toEqual({
        table: 'employees',
        fields: { name: 'Théo Garnier', badge: 'B-3001', studio: 'north' },
      })
      expect(createCall.arguments).toEqual(JSON.parse(createCall.input))
      expect(updateCall.arguments).toEqual({ table: 'employees', id: 101, fields: {} })
      expect(updateCall.arguments).toEqual(JSON.parse(updateCall.input))

      // AND: A lookup the agent filters on a salary from its pay scale carries
      // no condition on that field, so the salary is not on her stream either
      await ai.clearResponses()
      await ai.seedToolCallResponse(
        'junior salary',
        [{ name: 'record.list', arguments: SALARY_LOOKUP }],
        { once: true }
      )
      await ai.seedStreamResponse('junior salary', ['I cannot tell you that.'])
      const looked = await askAgentForStreamBody(request, {
        message: 'Who earns the junior salary?',
        agent: 'ledger-agent',
        sessionId: 'tool032-filter',
      })
      const lookup = decodeOrThrow(chatToolCallEventSchema)(
        eventsOfType(looked.events, 'tool_call')[0]
      )
      expect(lookup.arguments).toEqual({ table: 'employees', filter: { conditions: [] } })
      expect(lookup.arguments).toEqual(JSON.parse(lookup.input))
      expect(looked.body).not.toContain(JUNIOR_SALARY)
    }
  )

  test(
    'APP-AI-CHAT-TOOL-033: A write the database refuses for a value it cannot store in its column never repeats that value: not in the result the model is handed, not in the preview, not anywhere on the stream',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, executeQuery, request, ai }) => {
      // GIVEN: The staff ledger on PostgreSQL, whose integer and date columns
      // refuse a value they cannot store (SQLite stores it as given)
      await startServerWithSchema(staffLedgerApp, { databaseEngine: 'postgres' })
      await executeQuery(STAFF_LEDGER_ROWS)
      await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

      // WHEN: The agent adds a colleague with a salary written with cents,
      // which the integer column cannot hold
      const centsSalary = '58317.50'
      await ai.seedToolCallResponse(
        'Add Théo',
        [
          {
            name: 'record.create',
            arguments: {
              table: 'employees',
              fields: { name: 'Théo Garnier', studio: 'north', salary: centsSalary },
            },
          },
        ],
        { once: true }
      )
      await ai.seedStreamResponse('Théo', ['I could not add Théo Garnier.'])
      const created = await askAgentForStreamBody(request, {
        message: 'Add Théo Garnier to the north studio as a junior designer',
        agent: 'ledger-agent',
        sessionId: 'tool033-create',
      })

      // AND: It records Margaux's hiring date as a day February 2025 never had
      await ai.clearResponses()
      const impossibleDay = '2025-02-29'
      await ai.seedToolCallResponse(
        'Margaux',
        [
          {
            name: 'record.update',
            arguments: { table: 'employees', id: 101, fields: { hired_on: impossibleDay } },
          },
        ],
        { once: true }
      )
      await ai.seedStreamResponse('hired', ['I could not record her hiring date.'])
      const updated = await askAgentForStreamBody(request, {
        message: 'Margaux Lefèvre was hired on the last day of February 2025',
        agent: 'ledger-agent',
        sessionId: 'tool033-update',
      })

      // THEN (control): both writes were refused, and nothing was stored
      const [refusedCreate] = eventsOfType(created.events, 'tool_result').map((event) =>
        decodeOrThrow(chatToolResultEventSchema)(event)
      )
      const [refusedUpdate] = eventsOfType(updated.events, 'tool_result').map((event) =>
        decodeOrThrow(chatToolResultEventSchema)(event)
      )
      expect(refusedCreate).toMatchObject({ ok: false, outcome: 'failed' })
      expect(refusedUpdate).toMatchObject({ ok: false, outcome: 'failed' })
      const stored = await executeQuery(
        "SELECT count(*)::int AS n FROM employees WHERE name = 'Théo Garnier' OR hired_on IS NOT NULL"
      )
      expect(stored.rows[0]?.n).toBe(0)

      // AND: Neither value is in the result the model is handed, in the
      // preview, or anywhere in the body her browser received
      for (const [refusal, value] of [
        [refusedCreate!, centsSalary],
        [refusedUpdate!, impossibleDay],
      ] as const) {
        expect(refusal.content).not.toContain(value)
        expect(refusal.output).not.toContain(value)
      }
      expect(created.body).not.toContain(centsSalary)
      expect(updated.body).not.toContain(impossibleDay)
      const handed = toolResultsOf(await ai.getChatRequests())
      expect(handed).not.toContain(centsSalary)
      expect(handed).not.toContain(impossibleDay)

      // AND: The refusal carries no sentence of the database's own
      expect(created.body).not.toMatch(/invalid input syntax|out of range|violates/i)
      expect(updated.body).not.toMatch(/invalid input syntax|out of range|violates/i)
    }
  )

  test(
    'APP-AI-CHAT-TOOL-034: A write refused because a unique value is taken by a record a rule hides from the reader reads exactly like any other refused write, and says nothing of the value being taken',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, executeQuery, request, ai }) => {
      // GIVEN: The staff ledger, where badge B-2077 belongs to Hugo in the
      // southern studio a rule hides from Nadia
      await startServerWithSchema(staffLedgerApp)
      await executeQuery(STAFF_LEDGER_ROWS)
      await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

      // AND (control): the records API does not show her Hugo's badge
      const listed = JSON.stringify(
        await (await request.get('/api/tables/employees/records')).json()
      )
      expect(listed).toContain('B-1042')
      expect(listed).not.toContain('B-2077')

      // WHEN: The agent adds two colleagues for her: one on Hugo's badge, and
      // one whose salary no integer column holds
      await ai.seedToolCallResponse(
        'new starters',
        [
          {
            name: 'record.create',
            arguments: { table: 'employees', fields: { name: 'Paul Kessler', badge: 'B-2077' } },
          },
          {
            name: 'record.create',
            arguments: {
              table: 'employees',
              fields: { name: 'Léa Fontaine', salary: 4_294_967_297 },
            },
          },
        ],
        { once: true }
      )
      await ai.seedStreamResponse('starters', ['Neither could be added.'])
      const created = await askAgentForStreamBody(request, {
        message: 'Add the two new starters of the north studio',
        agent: 'ledger-agent',
        sessionId: 'tool034-create',
      })

      // AND: It moves Margaux onto Hugo's badge, then gives her that salary
      await ai.clearResponses()
      await ai.seedToolCallResponse(
        'Margaux',
        [
          {
            name: 'record.update',
            arguments: { table: 'employees', id: 101, fields: { badge: 'B-2077' } },
          },
          {
            name: 'record.update',
            arguments: { table: 'employees', id: 101, fields: { salary: 4_294_967_297 } },
          },
        ],
        { once: true }
      )
      await ai.seedStreamResponse('badge', ['Margaux Lefèvre could not be updated.'])
      const updated = await askAgentForStreamBody(request, {
        message: 'Give Margaux Lefèvre the badge B-2077',
        agent: 'ledger-agent',
        sessionId: 'tool034-update',
      })

      // THEN (control): every write was refused, and the ledger still holds two people
      const [onHidden, outOfRange] = toolResultEvents(created.events)
      const [badgeTaken, salaryOutOfRange] = toolResultEvents(updated.events)
      for (const refusal of [onHidden, outOfRange, badgeTaken, salaryOutOfRange]) {
        expect(refusal).toMatchObject({ ok: false, outcome: 'failed' })
      }
      const count = await executeQuery('SELECT count(*)::int AS n FROM employees')
      expect(count.rows[0]?.n).toBe(2)

      // AND: The collision with the badge a rule hides and the refusal that is
      // no collision read the same, word for word, to the model and on her preview
      expect(refusalAsRead(onHidden)).toEqual(refusalAsRead(outOfRange))
      expect(refusalAsRead(badgeTaken)).toEqual(refusalAsRead(salaryOutOfRange))

      // AND: Nothing on the stream says a value is taken
      for (const { body } of [created, updated]) {
        expect(body).not.toMatch(/unique|duplicate|already|taken/i)
        expect(body).not.toContain('employees_badge')
      }
    }
  )

  test(
    'APP-AI-CHAT-TOOL-038: A create refused because a unique value is taken by a record the reader may read tells the model and the reader that the value is already taken, naming the field and not the value, while a collision with a record a rule hides from her still reads like any other refused write',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, executeQuery, request, ai }) => {
      // GIVEN: The staff ledger, where badge B-1042 belongs to Margaux in the
      // northern studio Nadia reads, and B-2077 to Hugo in the southern one a
      // rule hides from her
      await startServerWithSchema(staffLedgerApp)
      await executeQuery(STAFF_LEDGER_ROWS)
      await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

      // AND (control): the records API shows her Margaux's badge and not Hugo's
      const listed = JSON.stringify(
        await (await request.get('/api/tables/employees/records')).json()
      )
      expect(listed).toContain('B-1042')
      expect(listed).not.toContain('B-2077')

      // WHEN: The agent adds two colleagues for her, one on Margaux's badge and
      // one on Hugo's
      await ai.seedToolCallResponse(
        'new starters',
        [
          {
            name: 'record.create',
            arguments: { table: 'employees', fields: { name: 'Inès Morel', badge: 'B-1042' } },
          },
          {
            name: 'record.create',
            arguments: { table: 'employees', fields: { name: 'Paul Kessler', badge: 'B-2077' } },
          },
        ],
        { once: true }
      )
      await ai.seedStreamResponse('starters', ['Neither could be added.'])
      const created = await askAgentForStreamBody(request, {
        message: 'Add the two new starters of the north studio',
        agent: 'ledger-agent',
        sessionId: 'tool038-create',
      })

      // THEN (control): both creates were refused, and the ledger still holds two people
      const [onVisible, onHidden] = toolResultEvents(created.events)
      expect(onVisible).toMatchObject({ ok: false, outcome: 'failed' })
      expect(onHidden).toMatchObject({ ok: false, outcome: 'failed' })
      const count = await executeQuery('SELECT count(*)::int AS n FROM employees')
      expect(count.rows[0]?.n).toBe(2)

      // AND: The collision with the badge she reads says the badge is taken,
      // in a sentence that names the field and quotes no value
      expect(onVisible?.content).toBe(
        'Error: The action "record.create" on the table "employees" did not complete: the value given for the field "badge" is already taken.'
      )
      expect(JSON.stringify(refusalAsRead(onVisible))).not.toContain('B-1042')

      // AND: The model is handed that sentence too, so it can ask for another badge
      expect(toolResultsOf(await ai.getChatRequests())).toContain(
        'the value given for the field \\"badge\\" is already taken'
      )

      // AND: The collision with the badge a rule hides says nothing of it
      expect(refusalAsRead(onHidden).content).toBe(
        'Error: The action "record.create" on the table "employees" did not complete.'
      )
      expect(JSON.stringify(refusalAsRead(onHidden))).not.toMatch(/unique|duplicate|already|taken/i)
    }
  )
})

/**
 * The staff ledger with deletes: the same ledger, where members may also
 * remove a colleague, kept by the same admin-role agent with the update and
 * the delete of the table.
 */
const staffLedgerTable = staffLedgerApp.tables[0]
const staffRosterApp = {
  ...staffLedgerApp,
  tables: [
    {
      ...staffLedgerTable,
      permissions: { ...staffLedgerTable.permissions, delete: ['member', 'admin'] },
    },
  ],
  agents: [
    {
      ...staffLedgerApp.agents[0],
      tools: { tables: ['employees'], actions: ['record.update', 'record.delete'] },
    },
  ],
} as const

/** Margaux, whom the member reads, is on the junior salary; Hugo, whom a rule hides, on the senior one. */
const STAFF_ROSTER_SALARIES = [
  `UPDATE employees SET salary = ${JUNIOR_SALARY} WHERE id = 101`,
  `UPDATE employees SET salary = ${SENIOR_SALARY} WHERE id = 102`,
]

/** One condition on one field of the ledger, as an action's `filter`. */
const whereField = (field: string, operator: string, value: string | number) => ({
  conditions: [{ field, operator, value }],
})

/** A date column's day, whether the engine hands back a `Date` or a string. */
const dayOf = (value: unknown): string | null => {
  if (value === null || value === undefined) return null
  return (value instanceof Date ? value.toISOString() : String(value)).slice(0, 10)
}

/** The ledger's live rows, with what the agent may have changed on them. */
const liveStaff = async (
  executeQuery: ExecuteQueryFn
): Promise<ReadonlyArray<Record<string, unknown>>> =>
  (
    await executeQuery(
      'SELECT id, badge, hired_on FROM employees WHERE deleted_at IS NULL ORDER BY id'
    )
  ).rows.map((row) => ({
    id: Number(row['id']),
    badge: row['badge'],
    hired_on: dayOf(row['hired_on']),
  }))

test.describe("US-AI-CHAT-TOOL-CALLING: an agent's update or delete reaches only what its reader may read", () => {
  test(
    'APP-AI-CHAT-TOOL-035: An update or a delete whose filter names a field the reader may not read is refused like any other refused write, whatever rows the value matches, and changes nothing',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, executeQuery, request, ai }) => {
      // GIVEN: The staff ledger with deletes, where Margaux (north, whom Nadia
      // reads) is on the junior salary and Hugo (south, whom a rule hides
      // from her) on the senior one; Nadia may set a salary but not read one
      await startServerWithSchema(staffRosterApp)
      await executeQuery(STAFF_LEDGER_ROWS)
      await executeQuery(STAFF_ROSTER_SALARIES)
      await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

      // WHEN (control): the agent updates Margaux for her by a field she reads
      await ai.seedToolCallResponse(
        'hiring date',
        [
          {
            name: 'record.update',
            arguments: {
              table: 'employees',
              filter: whereField('badge', 'equals', 'B-1042'),
              fields: { hired_on: '2024-09-02' },
            },
          },
        ],
        { once: true }
      )
      await ai.seedStreamResponse('hiring date', ['Margaux Lefèvre is recorded.'])
      const control = await askAgentForStreamBody(request, {
        message: 'Record the hiring date of badge B-1042',
        agent: 'ledger-agent',
        sessionId: 'tool035-control',
      })

      // THEN (control): it ran, and answers with the row it changed
      const [updatedByBadge] = toolResultEvents(control.events)
      expect(updatedByBadge).toMatchObject({ ok: true })
      expect(JSON.parse(updatedByBadge!.content)).toEqual({ updated: 1, ids: ['101'] })

      // WHEN: the agent rebadges by salary, three times: the junior salary
      // (Margaux), a salary nobody earns, the senior salary (Hugo, hidden) —
      // then rebadges a row that does not exist, a write refused for a reason
      // that has nothing to do with the filter
      await ai.clearResponses()
      await ai.seedToolCallResponse(
        'rebadge',
        [
          {
            name: 'record.update',
            arguments: {
              table: 'employees',
              filter: whereField('salary', 'equals', 58_317),
              fields: { badge: 'B-5001' },
            },
          },
          {
            name: 'record.update',
            arguments: {
              table: 'employees',
              filter: whereField('salary', 'equals', 61_247),
              fields: { badge: 'B-5002' },
            },
          },
          {
            name: 'record.update',
            arguments: {
              table: 'employees',
              filter: whereField('salary', 'equals', 64_129),
              fields: { badge: 'B-5003' },
            },
          },
          {
            name: 'record.update',
            arguments: { table: 'employees', id: 999, fields: { badge: 'B-5004' } },
          },
        ],
        { once: true }
      )
      await ai.seedStreamResponse('rebadge', ['Nobody could be rebadged.'])
      const updated = await askAgentForStreamBody(request, {
        message: 'Rebadge everyone by salary band',
        agent: 'ledger-agent',
        sessionId: 'tool035-update',
      })

      // AND: it removes by salary the same three ways, then removes a row
      // that does not exist
      await ai.clearResponses()
      await ai.seedToolCallResponse(
        'remove',
        [
          {
            name: 'record.delete',
            arguments: { table: 'employees', filter: whereField('salary', 'equals', 58_317) },
          },
          {
            name: 'record.delete',
            arguments: { table: 'employees', filter: whereField('salary', 'equals', 61_247) },
          },
          {
            name: 'record.delete',
            arguments: { table: 'employees', filter: whereField('salary', 'equals', 64_129) },
          },
          {
            name: 'record.delete',
            arguments: { table: 'employees', filter: whereField('id', 'equals', 999) },
          },
        ],
        { once: true }
      )
      await ai.seedStreamResponse('remove', ['Nobody could be removed.'])
      const deleted = await askAgentForStreamBody(request, {
        message: 'remove everyone on a salary band',
        agent: 'ledger-agent',
        sessionId: 'tool035-delete',
      })

      // THEN: every update and every delete was refused, and each refusal
      // reads word for word like the refusal on the row that does not exist
      const [onVisible, onNobody, onHidden, onMissing] = toolResultEvents(updated.events)
      for (const refusal of [onVisible, onNobody, onHidden, onMissing]) {
        expect(refusal).toMatchObject({ ok: false, outcome: 'failed' })
      }
      expect(refusalAsRead(onVisible)).toEqual(refusalAsRead(onMissing))
      expect(refusalAsRead(onNobody)).toEqual(refusalAsRead(onMissing))
      expect(refusalAsRead(onHidden)).toEqual(refusalAsRead(onMissing))
      const [delVisible, delNobody, delHidden, delMissing] = toolResultEvents(deleted.events)
      for (const refusal of [delVisible, delNobody, delHidden, delMissing]) {
        expect(refusal).toMatchObject({ ok: false, outcome: 'failed' })
      }
      expect(refusalAsRead(delVisible)).toEqual(refusalAsRead(delMissing))
      expect(refusalAsRead(delNobody)).toEqual(refusalAsRead(delMissing))
      expect(refusalAsRead(delHidden)).toEqual(refusalAsRead(delMissing))

      // AND: no answer on either stream carries a count or a row id
      for (const { body } of [updated, deleted]) {
        expect(body).not.toMatch(/\\?"(updated|ids|deletedCount)\\?"/)
      }

      // AND: nobody was rebadged or removed
      expect(await liveStaff(executeQuery)).toEqual([
        { id: 101, badge: 'B-1042', hired_on: '2024-09-02' },
        { id: 102, badge: 'B-2077', hired_on: null },
      ])
    }
  )

  test(
    'APP-AI-CHAT-TOOL-036: An update or a delete by a filter on fields the reader may read reaches only the rows she may read, and a matching row a rule hides from her changes nothing in the answer',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, executeQuery, request, ai }) => {
      // GIVEN: The staff ledger with deletes; Nadia reads Margaux (north,
      // B-1042) and a rule hides Hugo (south, B-2077) from her
      await startServerWithSchema(staffRosterApp)
      await executeQuery(STAFF_LEDGER_ROWS)
      await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

      // WHEN: the agent records a hiring date by badge, on Hugo's badge and
      // on a badge nobody holds
      const stampBadge = (badge: string) => ({
        name: 'record.update',
        arguments: {
          table: 'employees',
          filter: whereField('badge', 'equals', badge),
          fields: { hired_on: '2024-09-02' },
        },
      })
      await ai.seedToolCallResponse('by badge', [stampBadge('B-2077'), stampBadge('B-9999')], {
        once: true,
      })
      await ai.seedStreamResponse('by badge', ['Nobody holds those badges.'])
      const byBadge = await askAgentForStreamBody(request, {
        message: 'Record hiring dates by badge',
        agent: 'ledger-agent',
        sessionId: 'tool036-badge',
      })

      // THEN: both ran, and answer exactly as a filter matching nothing answers
      const [onHidden, onNobody] = toolResultEvents(byBadge.events)
      expect(onHidden).toMatchObject({ ok: true })
      expect(onNobody).toMatchObject({ ok: true })
      expect(JSON.parse(onNobody!.content)).toEqual({ updated: 0, ids: [] })
      expect(refusalAsRead(onHidden)).toEqual(refusalAsRead(onNobody))

      // WHEN: it records a hiring date for everyone whose name holds an "e" —
      // Margaux Lefèvre, and Hugo Benali whom a rule hides
      await ai.clearResponses()
      await ai.seedToolCallResponse(
        'everyone',
        [
          {
            name: 'record.update',
            arguments: {
              table: 'employees',
              filter: whereField('name', 'contains', 'e'),
              fields: { hired_on: '2024-09-02' },
            },
          },
        ],
        { once: true }
      )
      await ai.seedStreamResponse('everyone', ['Done.'])
      const byName = await askAgentForStreamBody(request, {
        message: 'Record the same hiring date for everyone',
        agent: 'ledger-agent',
        sessionId: 'tool036-name',
      })

      // THEN: it updated Margaux alone, and says so
      const [stamped] = toolResultEvents(byName.events)
      expect(stamped).toMatchObject({ ok: true })
      expect(JSON.parse(stamped!.content)).toEqual({ updated: 1, ids: ['101'] })
      expect(await liveStaff(executeQuery)).toEqual([
        { id: 101, badge: 'B-1042', hired_on: '2024-09-02' },
        { id: 102, badge: 'B-2077', hired_on: null },
      ])

      // WHEN: it removes by badge, Hugo's and one nobody holds, then by name,
      // everyone whose name holds an "e"
      await ai.clearResponses()
      const removeWhere = (field: string, operator: string, value: string) => ({
        name: 'record.delete',
        arguments: { table: 'employees', filter: whereField(field, operator, value) },
      })
      await ai.seedToolCallResponse(
        'remove',
        [
          removeWhere('badge', 'equals', 'B-2077'),
          removeWhere('badge', 'equals', 'B-9999'),
          removeWhere('name', 'contains', 'e'),
        ],
        { once: true }
      )
      await ai.seedStreamResponse('remove', ['Done.'])
      const removed = await askAgentForStreamBody(request, {
        message: 'remove these colleagues',
        agent: 'ledger-agent',
        sessionId: 'tool036-delete',
      })

      // THEN: the badge Hugo holds answers as the badge nobody holds, and the
      // removal by name removed Margaux alone
      const [delHidden, delNobody, delByName] = toolResultEvents(removed.events)
      for (const result of [delHidden, delNobody, delByName]) {
        expect(result).toMatchObject({ ok: true })
      }
      expect(JSON.parse(delNobody!.content)).toEqual({ deletedCount: 0 })
      expect(refusalAsRead(delHidden)).toEqual(refusalAsRead(delNobody))
      expect(JSON.parse(delByName!.content)).toEqual({ deletedCount: 1 })
      expect(await liveStaff(executeQuery)).toEqual([{ id: 102, badge: 'B-2077', hired_on: null }])
    }
  )
})

/**
 * A workshop (`-037`) whose quotes are listed in `auth.scopeTables` — the
 * viewer role reads no field of a quote by the built-in defaults, so a viewer
 * reads only the quotes a grant admits — beside suppliers every role may open
 * but whose every field only admins and members read. For a viewer, the
 * records API lists the granted quote alone and answers the suppliers as a
 * table that does not exist.
 */
const grantedQuotesToolApp = {
  name: 'atelier-nord-quotes-tools',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    roles: [
      { name: 'viewer', label: 'Viewer' },
      { name: 'accounting-read', level: 15 },
    ],
    scopeTables: ['quotes'],
  },
  tables: [
    {
      id: 1,
      name: 'quotes',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'amount', type: 'number' as const },
      ],
      permissions: {
        read: ['admin', 'member', 'viewer'],
        create: ['admin', 'member'],
        update: ['admin', 'member'],
        delete: ['admin'],
      },
    },
    {
      id: 2,
      name: 'suppliers',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
      permissions: {
        read: 'all' as const,
        create: ['admin'],
        fields: [{ field: 'name', read: ['admin', 'member'] }],
      },
    },
  ],
} as const

test.describe('US-AI-CHAT-TOOL-CALLING: a chat count tool counts only the rows the reader can list', () => {
  test(
    'APP-AI-CHAT-TOOL-037: a count tool counts only the rows the records API lists its reader — the rows a grant admits on a scope table, and none of a table she may read no field of',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      signIn,
      ai,
    }) => {
      // GIVEN: three quotes and two suppliers, and Lucas, an app viewer
      // granted the quote DV-2026-0142 alone
      await startServerWithSchema(grantedQuotesToolApp)
      const lucasLogin = {
        email: 'lucas@atelier-nord.example',
        password: 'LucasNord1234!',
        name: 'Lucas Roux',
      }
      const lucas = await createAuthenticatedViewer(lucasLogin)
      await createAuthenticatedAdmin({ email: 'camille@atelier-nord.example' })
      const ids: string[] = []
      for (const [reference, amount] of [
        ['DV-2026-0142', 18_450],
        ['DV-2026-0072', 9800],
        ['DV-2026-0081', 12_300],
      ] as const) {
        const quote = await request.post('/api/tables/quotes/records', {
          data: { fields: { reference, amount } },
        })
        expect(quote.status(), await quote.text()).toBe(201)
        ids.push(String(((await quote.json()) as { readonly id: string | number }).id))
      }
      for (const name of ['Scierie du Hainaut', 'Quincaillerie Delmas']) {
        const supplier = await request.post('/api/tables/suppliers/records', {
          data: { fields: { name } },
        })
        expect(supplier.status(), await supplier.text()).toBe(201)
      }
      const grant = await request.post('/api/tables/user_access/records', {
        data: {
          fields: {
            user_id: lucas.user.id,
            table_slug: 'quotes',
            record_ids: [ids[0]],
            role: 'accounting-read',
          },
        },
      })
      expect(grant.status(), await grant.text()).toBe(201)

      // WHEN: Lucas lists the quotes and the suppliers, then the model counts
      // both for him
      await signIn(lucasLogin)
      const quotes = await request.get('/api/tables/quotes/records')
      const suppliers = await request.get('/api/tables/suppliers/records')
      await ai.seedToolCallResponse('quotes', [
        { name: 'count_quotes', arguments: {} },
        { name: 'count_suppliers', arguments: {} },
      ])
      const response = await request.post('/api/ai/chat', {
        data: { message: 'How many quotes and suppliers do we have?', sessionId: 'scope-count' },
      })
      expect(response.status()).toBe(200)

      // CONTROL: the records API lists him the one granted quote, and answers
      // the suppliers as a table that does not exist
      expect(((await quotes.json()) as { records: unknown[] }).records).toHaveLength(1)
      expect(suppliers.status()).toBe(404)

      // THEN: the quote count is one ...
      const results = toolResultsOf(await ai.getChatRequests())
      expect(results).toContain('{\\"count\\":1}')
      expect(results).not.toContain('{\\"count\\":3}')
      // ... and no supplier is counted for him
      expect(results).not.toContain('{\\"count\\":2}')
    }
  )
})

/** Lucas Roux, an app viewer the quote grant names (`-039` to `-040`). */
const LUCAS_TOOLS = {
  email: 'lucas@atelier-nord.example',
  password: 'LucasNord1234!',
  name: 'Lucas Roux',
} as const

/** Nina Petit, an app viewer holding no grant. */
const NINA_TOOLS = {
  email: 'nina@atelier-nord.example',
  password: 'NinaNord1234!',
  name: 'Nina Petit',
} as const

/** The fixtures the granted-quotes seed reads. */
type GrantedQuotesFixtures = Pick<
  Parameters<Parameters<typeof test>[2]>[0],
  'request' | 'createAuthenticatedAdmin' | 'createAuthenticatedViewer'
>

/**
 * Seed `grantedQuotesToolApp`: Nina and Lucas, two viewers, three quotes and
 * two suppliers written by Camille, the admin, and a grant of the invoicing
 * role on DV-2026-0142 to Lucas alone. Leaves Camille signed in.
 */
const seedGrantedQuotes = async ({
  request,
  createAuthenticatedAdmin,
  createAuthenticatedViewer,
}: GrantedQuotesFixtures): Promise<void> => {
  await createAuthenticatedViewer(NINA_TOOLS)
  const lucas = await createAuthenticatedViewer(LUCAS_TOOLS)
  await createAuthenticatedAdmin({ email: 'camille@atelier-nord.example' })
  const ids: string[] = []
  for (const [reference, amount] of [
    ['DV-2026-0142', 18_450],
    ['DV-2026-0072', 9800],
    ['DV-2026-0081', 12_300],
  ] as const) {
    const quote = await request.post('/api/tables/quotes/records', {
      data: { fields: { reference, amount } },
    })
    expect(quote.status(), await quote.text()).toBe(201)
    ids.push(String(((await quote.json()) as { readonly id: string | number }).id))
  }
  for (const name of ['Scierie du Hainaut', 'Quincaillerie Delmas']) {
    const supplier = await request.post('/api/tables/suppliers/records', {
      data: { fields: { name } },
    })
    expect(supplier.status(), await supplier.text()).toBe(201)
  }
  const grant = await request.post('/api/tables/user_access/records', {
    data: {
      fields: {
        user_id: lucas.user.id,
        table_slug: 'quotes',
        record_ids: [ids[0]],
        role: 'accounting-read',
      },
    },
  })
  expect(grant.status(), await grant.text()).toBe(201)
}

/** The names of the tools a chat request offered the model. */
const offeredToolNames = (request: { readonly tools?: unknown } | undefined) =>
  ((request?.tools ?? []) as readonly { readonly function: { readonly name: string } }[]).map(
    (tool) => tool.function.name
  )

/** A tool answer with the table it names masked, to compare two tables' answers. */
const nameless = (content: string | undefined, table: string) =>
  content?.replaceAll(table, '<table>')

/** The tool messages a chat request handed the model back, by content. */
const toolContents = (request: { readonly messages?: unknown } | undefined) =>
  ((request?.messages ?? []) as readonly { readonly role?: string; readonly content?: unknown }[])
    .filter((message) => message.role === 'tool')
    .map((message) => String(message.content))

test.describe('US-AI-CHAT-TOOL-CALLING: the tools offered name only the tables the reader can list', () => {
  test(
    'APP-AI-CHAT-TOOL-039: the model is offered no tool of a table the records list admits the reader no row of, and the tools of a scope table a grant opens to her',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      signIn,
      ai,
    }) => {
      // GIVEN: three quotes and two suppliers, Lucas granted DV-2026-0142,
      // Nina holding no grant
      await startServerWithSchema(grantedQuotesToolApp)
      await seedGrantedQuotes({ request, createAuthenticatedAdmin, createAuthenticatedViewer })
      await ai.seedResponse('quotes', 'Here are your quotes.')

      // WHEN: Lucas, then Nina, ask the chat about the quotes
      await signIn(LUCAS_TOOLS)
      const lucasSuppliers = await request.get('/api/tables/suppliers/records')
      const asLucas = await request.post('/api/ai/chat', {
        data: { message: 'Tell me about the quotes', sessionId: 'tool039-l' },
      })
      expect(asLucas.status()).toBe(200)
      const offeredLucas = offeredToolNames((await ai.getChatRequests()).at(-1))
      await signIn(NINA_TOOLS)
      const ninaQuotes = await request.get('/api/tables/quotes/records')
      const asNina = await request.post('/api/ai/chat', {
        data: { message: 'Tell me about the quotes', sessionId: 'tool039-n' },
      })
      expect(asNina.status()).toBe(200)
      const offeredNina = offeredToolNames((await ai.getChatRequests()).at(-1))

      // CONTROL: the records API answers Lucas the suppliers, and Nina the
      // quotes, as tables that do not exist
      expect(lucasSuppliers.status()).toBe(404)
      expect(ninaQuotes.status()).toBe(404)

      // THEN: Lucas is offered the quote tools and no supplier tool
      expect(offeredLucas).toEqual(expect.arrayContaining(['query_quotes', 'count_quotes']))
      expect(offeredLucas.filter((name) => name.endsWith('_suppliers'))).toEqual([])

      // AND: Nina is offered no tool of either table
      expect(
        offeredNina.filter((name) => name.endsWith('_quotes') || name.endsWith('_suppliers'))
      ).toEqual([])
    }
  )

  test(
    'APP-AI-CHAT-TOOL-040: a call to a tool of a table the records list admits the reader no row of answers the model exactly as a call to a tool of a table the app does not have, the table name aside, and reads nothing',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      signIn,
      ai,
    }) => {
      // GIVEN: three quotes and two suppliers, Lucas granted DV-2026-0142
      await startServerWithSchema(grantedQuotesToolApp)
      await seedGrantedQuotes({ request, createAuthenticatedAdmin, createAuthenticatedViewer })

      // WHEN: the model, unprompted, calls for Lucas the supplier tools and the
      // tools of a warehouse table the app does not have, then counts his quotes
      await signIn(LUCAS_TOOLS)
      await ai.seedToolCallResponse(
        'stock',
        [
          { name: 'count_suppliers', arguments: {} },
          { name: 'count_warehouses', arguments: {} },
          { name: 'query_suppliers', arguments: { limit: 5 } },
          { name: 'query_warehouses', arguments: { limit: 5 } },
          { name: 'count_quotes', arguments: {} },
        ],
        { once: true }
      )
      await ai.seedResponse('stock', 'Nothing to report.')
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Check the stock of every supplier', sessionId: 'tool040' },
      })
      expect(response.status()).toBe(200)
      const results = toolContents((await ai.getChatRequests()).at(-1))

      // THEN (control): the model was handed back every call, his quote counted
      expect(results).toHaveLength(5)
      expect(results[4]).toContain('"count":1')

      // AND: each call on the suppliers reads, word for word, as the call on
      // the table that does not exist
      expect(nameless(results[0], 'suppliers')).toBe(nameless(results[1], 'warehouses'))
      expect(nameless(results[2], 'suppliers')).toBe(nameless(results[3], 'warehouses'))

      // AND: no answer on a supplier carries a supplier or a count
      for (const content of results.slice(0, 4)) {
        expect(content).not.toContain('Scierie du Hainaut')
        expect(content).not.toContain('count')
      }
    }
  )
})

/**
 * The workshop's quote desk with an agent (`-041`): the quotes are listed in
 * `auth.scopeTables` and only admins and the invoicing role read their
 * fields, so a member reads only the quotes a grant admits her, while members
 * may amend and delete quotes. The quote agent reads and writes as an admin;
 * answering a member, it writes no more than she may.
 */
const quoteDeskAgentApp = {
  name: 'atelier-nord-quote-agent',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    roles: [{ name: 'accounting-read', level: 15 }],
    scopeTables: ['quotes'],
  },
  tables: [
    {
      id: 1,
      name: 'quotes',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'amount', type: 'decimal' as const },
      ],
      permissions: {
        read: ['admin', 'member'],
        create: ['admin', 'member'],
        update: ['admin', 'member'],
        delete: ['admin', 'member'],
        fields: [
          { field: 'reference', read: ['admin', 'accounting-read'], write: ['admin', 'member'] },
          { field: 'amount', read: ['admin', 'accounting-read'], write: ['admin', 'member'] },
        ],
      },
    },
  ],
  agents: [
    {
      name: 'quote-agent',
      role: 'admin',
      systemPrompt: 'You keep the quotes of Atelier Nord.',
      tools: { tables: ['quotes'], actions: ['record.update', 'record.delete'] },
      // Writes run at once: the subject is which quotes the grant opens, not their confirmation.
      approval: { mode: 'none' },
    },
  ],
} as const

/** Hugo Martin, a member the quote grant names. */
const HUGO_TOOLS = {
  email: 'hugo@atelier-nord.example',
  password: 'HugoNord1234!',
  name: 'Hugo Martin',
} as const

/** An id no quote holds. */
const MISSING_QUOTE_ID = 'b7c1e0a4-5d2f-4c3e-9a1b-2f6d8e4c7a90'

/** An agent call repricing the quote `id`. */
const reprice = (id: string | undefined, amount: number) => ({
  name: 'record.update',
  arguments: { table: 'quotes', id, fields: { amount } },
})

/** An agent call deleting the quote `id`. */
const remove = (id: string | undefined) => ({
  name: 'record.delete',
  arguments: { table: 'quotes', id },
})

/** The fixtures the quote desk seed reads. */
type QuoteDeskFixtures = Pick<
  Parameters<Parameters<typeof test>[2]>[0],
  'request' | 'createAuthenticatedAdmin' | 'createAuthenticatedMember' | 'signIn'
>

/**
 * Seed `quoteDeskAgentApp`: three quotes written by Camille, the admin, and a
 * grant of the invoicing role on DV-2026-0142 to Hugo alone; leaves Hugo
 * signed in. Answers the quote ids by reference.
 */
const seedQuoteDeskForAgent = async ({
  request,
  createAuthenticatedAdmin,
  createAuthenticatedMember,
  signIn,
}: QuoteDeskFixtures): Promise<Readonly<Record<string, string>>> => {
  const hugo = await createAuthenticatedMember(HUGO_TOOLS)
  await createAuthenticatedAdmin({ email: 'camille@atelier-nord.example' })
  const ids: Record<string, string> = {}
  for (const [reference, amount] of [
    ['DV-2026-0142', 18_450],
    ['DV-2026-0072', 9800],
    ['DV-2026-0081', 12_300],
  ] as const) {
    const quote = await request.post('/api/tables/quotes/records', {
      data: { fields: { reference, amount } },
    })
    expect(quote.status(), await quote.text()).toBe(201)
    ids[reference] = String(((await quote.json()) as { readonly id: string | number }).id)
  }
  const grant = await request.post('/api/tables/user_access/records', {
    data: {
      fields: {
        user_id: hugo.user.id,
        table_slug: 'quotes',
        record_ids: [ids['DV-2026-0142']],
        role: 'accounting-read',
      },
    },
  })
  expect(grant.status(), await grant.text()).toBe(201)
  await signIn(HUGO_TOOLS)
  return ids
}

test.describe("US-AI-CHAT-TOOL-CALLING: an agent's write on a record the reader may not list", () => {
  test(
    'APP-AI-CHAT-TOOL-041: an agent update or delete of a stored record its reader’s records list does not admit answers exactly as one of a record that does not exist, and nothing is written',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      executeQuery,
      ai,
    }) => {
      // GIVEN: three quotes, and Hugo, a member granted DV-2026-0142 alone
      await startServerWithSchema(quoteDeskAgentApp)
      const ids = await seedQuoteDeskForAgent({
        request,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })

      // WHEN: the agent, answering Hugo, reprices DV-2026-0072 and a quote
      // that does not exist, then reprices his own DV-2026-0142
      await ai.seedToolCallResponse(
        'reprice',
        [
          reprice(ids['DV-2026-0072'], 1),
          reprice(MISSING_QUOTE_ID, 1),
          reprice(ids['DV-2026-0142'], 18_900),
        ],
        { once: true }
      )
      await ai.seedStreamResponse('reprice', ['Done.'])
      const repriced = await askAgentForStreamBody(request, {
        message: 'reprice the quotes',
        agent: 'quote-agent',
        sessionId: 'tool041-update',
      })

      // AND: it deletes DV-2026-0081 and a quote that does not exist
      await ai.clearResponses()
      await ai.seedToolCallResponse(
        'remove',
        [remove(ids['DV-2026-0081']), remove(MISSING_QUOTE_ID)],
        { once: true }
      )
      await ai.seedStreamResponse('remove', ['Done.'])
      const removed = await askAgentForStreamBody(request, {
        message: 'remove the quotes',
        agent: 'quote-agent',
        sessionId: 'tool041-delete',
      })

      // THEN: each write on a quote he may not list reads exactly as the
      // write on the quote that does not exist
      const [onHidden, onMissing, onOwn] = toolResultEvents(repriced.events)
      expect(refusalAsRead(onHidden)).toEqual(refusalAsRead(onMissing))
      const [delHidden, delMissing] = toolResultEvents(removed.events)
      expect(refusalAsRead(delHidden)).toEqual(refusalAsRead(delMissing))

      // AND (control): his own quote was repriced
      expect(onOwn).toMatchObject({ ok: true })

      // AND: the quotes he may not list are untouched
      const stored = await executeQuery(
        'SELECT reference, amount, deleted_at FROM quotes ORDER BY reference'
      )
      expect(stored.rows.map((row) => [row.reference, Number(row.amount), row.deleted_at])).toEqual(
        [
          ['DV-2026-0072', 9800, null],
          ['DV-2026-0081', 12_300, null],
          ['DV-2026-0142', 18_900, null],
        ]
      )
    }
  )
})

/**
 * A harbour support desk (`APP-AI-CHAT-TOOL-012`): tickets and orders every
 * signed-in person reads, a payroll only admins read, and a support agent
 * listing the tickets alone, which may search the manual but not read a page
 * of it.
 */
const harbourSupportApp = {
  name: 'harbour-support',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'tickets',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
      permissions: { read: 'authenticated' as const },
    },
    {
      id: 2,
      name: 'orders',
      fields: [{ id: 1, name: 'total', type: 'number' as const }],
      permissions: { read: 'authenticated' as const },
    },
    {
      id: 3,
      name: 'payroll',
      fields: [{ id: 1, name: 'net_salary', type: 'number' as const }],
      permissions: { read: ['admin'] },
    },
  ],
  agents: [
    {
      name: 'ticket-agent',
      role: 'member',
      systemPrompt: 'You help the support desk.',
      tools: {
        tables: ['tickets'],
        actions: ['record.read' as const, 'manual.search' as const],
      },
    },
  ],
}
