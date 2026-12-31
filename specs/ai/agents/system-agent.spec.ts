/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

// Stays on the spawned server: an environment variable it sets per boot (office, storage, pause or provider) does not reach the in-process server's module state.

/**
 * E2E Tests for the built-in System Agent
 *
 * Source: docs/user-stories/as-developer/ai/agents/system-agent.md
 *
 * Every app carries an agent named `system` without declaring it: a prompt
 * generated from the app, the chat's structured READ tools, scoped to the
 * caller, and never a write. It is reached by name — `POST /api/agents/system/chat`
 * or `POST /api/ai/chat` with `agent: 'system'`.
 *
 * `AI_PROVIDER` is set by DEFAULT in every E2E server (the AI mock helper), so
 * "only AI_PROVIDER configured" is the fixture's default boot of an app that
 * declares no AI. The provider-less case strips it (`useAi: false`).
 */

/**
 * An app declaring NO AI of any kind — no agent, no AI field, no AI action, no `ai-chat` — an app
 * that asks for nothing from a model. `invoices` is readable by `admin` only, for -005.
 */
const CRM_APP = {
  name: 'atelier-nord-crm',
  description: 'Customer relationships and invoicing for the Atelier Nord woodshop',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'customers',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' },
        { id: 2, name: 'city', type: 'single-line-text' },
      ],
    },
    {
      id: 2,
      name: 'invoices',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' },
        { id: 2, name: 'amount', type: 'number' },
      ],
      permissions: { read: ['admin'] },
    },
  ],
} as const

/** The names of the tools an AI request advertised. */
const toolNames = (tools: readonly unknown[] | undefined): readonly string[] =>
  (tools ?? []).map((tool) => (tool as { function: { name: string } }).function.name)

test.describe('US-AI-AGENTS-SYSTEM-AGENT: every app has a read-only assistant once a provider is configured', () => {
  test(
    'APP-AI-AGENT-SYSTEM-001: an app declaring no AI answers a turn naming system, on both transports, with only AI_PROVIDER configured',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai }) => {
      // GIVEN: an app that declares no AI at all, on a host whose AI_PROVIDER
      // is set (the fixture default), and a signed-in admin.
      await startServerWithSchema(CRM_APP)
      await createAuthenticatedAdmin({ email: 'owner@atelier-nord.example' })
      await ai.seedResponse('how many customers', 'You have 3 customers, all in Lyon.')

      // WHEN: the admin asks the System Agent through its own route
      const direct = await request.post('/api/agents/system/chat', {
        data: { message: 'How many customers do we have?' },
      })

      // THEN: the model's reply comes back — the agent exists without being declared
      expect(direct.status()).toBe(200)
      expect((await direct.json()).reply).toBe('You have 3 customers, all in Lyon.')

      // WHEN: the same question goes through the generic chat, naming the agent
      const named = await request.post('/api/ai/chat', {
        data: {
          message: 'How many customers do we have?',
          sessionId: 'system-001',
          agent: 'system',
        },
      })

      // THEN: the same agent answers there too
      expect(named.status()).toBe(200)
      expect((await named.json()).reply).toBe('You have 3 customers, all in Lyon.')
    }
  )

  test(
    'APP-AI-AGENT-SYSTEM-002: the System Agent prompt names the app, its description and the tables the caller can read',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai }) => {
      // GIVEN: the CRM app, and an admin (who can read both tables)
      await startServerWithSchema(CRM_APP)
      await createAuthenticatedAdmin({ email: 'owner@atelier-nord.example' })
      await ai.seedResponse('what is this app', 'It tracks customers and invoices.')

      // WHEN: the admin asks the System Agent about the app
      const response = await request.post('/api/ai/chat', {
        data: { message: 'What is this app for?', sessionId: 'system-002', agent: 'system' },
      })
      expect(response.status()).toBe(200)

      // THEN: the system message the provider received was built from the app
      // itself — nothing was authored, and a stale prompt cannot drift from it
      const last = (await ai.getChatRequests()).at(-1)!
      expect(last.systemPrompt).toContain('atelier-nord-crm')
      expect(last.systemPrompt).toContain(
        'Customer relationships and invoicing for the Atelier Nord woodshop'
      )
      expect(last.systemPrompt).toContain('customers')
      expect(last.systemPrompt).toContain('invoices')
    }
  )

  test(
    'APP-AI-AGENT-SYSTEM-003: the System Agent is offered read tools only, and a query it makes is executed',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai, executeQuery }) => {
      // GIVEN: the CRM app with two customers on file
      await startServerWithSchema(CRM_APP)
      await executeQuery(
        "INSERT INTO customers (name, city) VALUES ('Maison Durand', 'Lyon'), ('Ferme Aubert', 'Annecy')"
      )
      await createAuthenticatedAdmin({ email: 'owner@atelier-nord.example' })
      await ai.seedToolCallResponse('which customers', [
        { name: 'query_customers', arguments: { select: ['name', 'city'], limit: 10 } },
      ])

      // WHEN: the admin asks a question the model answers by querying
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Which customers are in Lyon?', sessionId: 'system-003', agent: 'system' },
      })
      expect(response.status()).toBe(200)

      // THEN: every tool offered to the model is a read tool
      const requests = await ai.getChatRequests()
      const offered = toolNames(requests[0]?.tools)
      expect(offered).toContain('query_customers')
      expect(offered.every((name) => /^(query|count)_/.test(name))).toBe(true)

      // AND: the query ran — the follow-up request carries its rows back
      const toolMessages = (requests.at(-1)?.messages ?? []).filter((m) => m.role === 'tool')
      expect(toolMessages.map((m) => m.content).join('\n')).toContain('Maison Durand')
    }
  )

  test(
    'APP-AI-AGENT-SYSTEM-004: the System Agent never writes — a reply carrying a create or an update changes nothing',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai, executeQuery }) => {
      // GIVEN: one customer on file, and a model that answers with mutations —
      // the exact reply shape the generic chat executes (APP-AI-CHAT-MUTATE-001/002)
      await startServerWithSchema(CRM_APP)
      await executeQuery(
        "INSERT INTO customers (id, name, city) VALUES (1, 'Maison Durand', 'Lyon')"
      )
      await createAuthenticatedAdmin({ email: 'owner@atelier-nord.example' })
      await ai.seedResponse(
        'move maison durand',
        JSON.stringify({
          actions: [
            { type: 'update', table: 'customers', recordId: 1, data: { city: 'Grenoble' } },
            {
              type: 'create',
              table: 'customers',
              data: { name: 'Scierie Blanc', city: 'Chambéry' },
            },
          ],
        })
      )

      // WHEN: the admin asks the System Agent to change data
      const response = await request.post('/api/ai/chat', {
        data: {
          message: 'Move Maison Durand to Grenoble and add Scierie Blanc',
          sessionId: 'system-004',
          agent: 'system',
        },
      })

      // THEN: the turn is answered ...
      expect(response.status()).toBe(200)
      const body = await response.json()

      // ... but no action was applied, and the data is exactly as it was
      expect(body.actions ?? []).toEqual([])
      const rows = (await executeQuery('SELECT name, city FROM customers ORDER BY id')).rows
      expect(rows).toEqual([{ name: 'Maison Durand', city: 'Lyon' }])
    }
  )

  test(
    'APP-AI-AGENT-SYSTEM-005: the System Agent reads as the caller — a member is offered no tool for an admin-only table',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      request,
      ai,
    }) => {
      // GIVEN: the CRM app, whose `invoices` table only `admin` may read. The
      // System Agent's own role is admin, so a turn scoped to the AGENT's role
      // would hand a member the invoices.
      await startServerWithSchema(CRM_APP)
      await ai.seedResponse('invoices', 'Let me look.')

      // WHEN: a member asks the System Agent
      await createAuthenticatedMember({ email: 'apprentice@atelier-nord.example' })
      const asMember = await request.post('/api/ai/chat', {
        data: { message: 'Show me the invoices', sessionId: 'system-005-m', agent: 'system' },
      })
      expect(asMember.status()).toBe(200)
      const memberTools = toolNames((await ai.getChatRequests()).at(-1)?.tools)

      // THEN: the member is offered the customers tools, never the invoices ones
      expect(memberTools).toContain('query_customers')
      expect(memberTools).not.toContain('query_invoices')
      expect(memberTools).not.toContain('count_invoices')

      // WHEN: an admin asks the same question — the control that proves the
      // absence above is the caller's scope, not a missing table
      await createAuthenticatedAdmin({ email: 'owner@atelier-nord.example' })
      const asAdmin = await request.post('/api/ai/chat', {
        data: { message: 'Show me the invoices', sessionId: 'system-005-a', agent: 'system' },
      })
      expect(asAdmin.status()).toBe(200)

      // THEN: the admin is offered the invoices tool
      expect(toolNames((await ai.getChatRequests()).at(-1)?.tools)).toContain('query_invoices')
    }
  )

  test(
    'APP-AI-AGENT-SYSTEM-006: without a provider, a turn naming system answers 503, never 404 and never 500',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: the same app booted with no AI provider at all
      await startServerWithSchema(CRM_APP, { useAi: false })
      await createAuthenticatedAdmin({ email: 'owner@atelier-nord.example' })

      // WHEN: the admin asks the System Agent
      const response = await request.post('/api/agents/system/chat', {
        data: { message: 'How many customers do we have?' },
      })

      // THEN: the agent exists but cannot run — the same graceful 503 a
      // declared agent gives (APP-AI-AGENT-INERT-003), not a "no such agent"
      expect(response.status()).toBe(503)
      expect((await response.json()).error).toMatch(/provider|configured|unavailable/i)
    }
  )

  test(
    'APP-AI-AGENT-SYSTEM-007: default is an ordinary agent name — a declared default runs its own prompt, not the System Agent',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai }) => {
      // GIVEN: an app declaring an agent named `default` — a name the platform does not reserve
      await startServerWithSchema({
        ...CRM_APP,
        agents: [
          {
            name: 'default',
            role: 'admin',
            systemPrompt: 'You are the quoting assistant of the Atelier Nord woodshop.',
          },
        ],
      })
      await createAuthenticatedAdmin({ email: 'owner@atelier-nord.example' })
      await ai.seedResponse('quote', 'A walnut table starts at 1 800 EUR.')

      // WHEN: a turn names `default`
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Give me a quote for a table', sessionId: 'system-007', agent: 'default' },
      })

      // THEN: the declared agent answers with its own prompt
      expect(response.status()).toBe(200)
      expect((await ai.getChatRequests()).at(-1)?.systemPrompt).toContain(
        'quoting assistant of the Atelier Nord woodshop'
      )
    }
  )

  test(
    'APP-AI-AGENT-SYSTEM-REGRESSION: an operator configures a provider on an app with no AI, asks the System Agent about their data, and it answers from what they can read without changing anything',
    { tag: ['@regression', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      request,
      ai,
      executeQuery,
    }) => {
      await startServerWithSchema(CRM_APP)
      await executeQuery(
        "INSERT INTO customers (id, name, city) VALUES (1, 'Maison Durand', 'Lyon'), (2, 'Ferme Aubert', 'Annecy')"
      )
      await createAuthenticatedAdmin({ email: 'owner@atelier-nord.example' })

      await test.step('APP-AI-AGENT-SYSTEM-001: the undeclared system agent answers on both transports', async () => {
        await ai.seedResponse('how many customers', 'You have 2 customers.')
        const direct = await request.post('/api/agents/system/chat', {
          data: { message: 'How many customers do we have?' },
        })
        expect(direct.status()).toBe(200)
        const named = await request.post('/api/ai/chat', {
          data: { message: 'How many customers do we have?', sessionId: 'reg-1', agent: 'system' },
        })
        expect(named.status()).toBe(200)
      })

      await test.step('APP-AI-AGENT-SYSTEM-002: its prompt is built from the app', async () => {
        const last = (await ai.getChatRequests()).at(-1)!
        expect(last.systemPrompt).toContain('atelier-nord-crm')
        expect(last.systemPrompt).toContain('customers')
      })

      await test.step('APP-AI-AGENT-SYSTEM-003: read tools only, and its query runs', async () => {
        await ai.seedToolCallResponse('which customers', [
          { name: 'query_customers', arguments: { select: ['name'], limit: 10 } },
        ])
        const before = (await ai.getChatRequests()).length
        const response = await request.post('/api/ai/chat', {
          data: { message: 'Which customers do we have?', sessionId: 'reg-3', agent: 'system' },
        })
        expect(response.status()).toBe(200)
        const requests = (await ai.getChatRequests()).slice(before)
        expect(toolNames(requests[0]?.tools).every((name) => /^(query|count)_/.test(name))).toBe(
          true
        )
        const toolText = (requests.at(-1)?.messages ?? [])
          .filter((m) => m.role === 'tool')
          .map((m) => m.content)
          .join('\n')
        expect(toolText).toContain('Ferme Aubert')
      })

      await test.step('APP-AI-AGENT-SYSTEM-004: a reply asking for a change changes nothing', async () => {
        await ai.seedResponse(
          'move maison durand',
          JSON.stringify({
            actions: [
              { type: 'update', table: 'customers', recordId: 1, data: { city: 'Grenoble' } },
            ],
          })
        )
        const response = await request.post('/api/ai/chat', {
          data: { message: 'Move Maison Durand to Grenoble', sessionId: 'reg-4', agent: 'system' },
        })
        expect(response.status()).toBe(200)
        expect((await response.json()).actions ?? []).toEqual([])
        const rows = (await executeQuery('SELECT city FROM customers WHERE id = 1')).rows
        expect(rows[0].city).toBe('Lyon')
      })

      await test.step('APP-AI-AGENT-SYSTEM-005: a member is offered no admin-only table', async () => {
        await createAuthenticatedMember({ email: 'apprentice@atelier-nord.example' })
        await ai.seedResponse('invoices', 'Let me look.')
        const response = await request.post('/api/ai/chat', {
          data: { message: 'Show me the invoices', sessionId: 'reg-5', agent: 'system' },
        })
        expect(response.status()).toBe(200)
        expect(toolNames((await ai.getChatRequests()).at(-1)?.tools)).not.toContain(
          'query_invoices'
        )
      })

      await test.step('APP-AI-AGENT-SYSTEM-007: default is an ordinary, declarable name', async () => {
        await startServerWithSchema({
          ...CRM_APP,
          agents: [
            {
              name: 'default',
              role: 'admin',
              systemPrompt: 'You are the quoting assistant of the Atelier Nord woodshop.',
            },
          ],
        })
        await createAuthenticatedAdmin({ email: 'quotes@atelier-nord.example' })
        await ai.seedResponse('quote', 'A walnut table starts at 1 800 EUR.')
        const response = await request.post('/api/ai/chat', {
          data: { message: 'Give me a quote', sessionId: 'reg-7', agent: 'default' },
        })
        expect(response.status()).toBe(200)
        expect((await ai.getChatRequests()).at(-1)?.systemPrompt).toContain('quoting assistant')
      })

      await test.step('APP-AI-AGENT-SYSTEM-006: without a provider the system agent answers 503', async () => {
        await startServerWithSchema(CRM_APP, { useAi: false })
        await createAuthenticatedAdmin({ email: 'offline@atelier-nord.example' })
        const response = await request.post('/api/agents/system/chat', {
          data: { message: 'How many customers do we have?' },
        })
        expect(response.status()).toBe(503)
      })
    }
  )
})
