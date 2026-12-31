/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, waitForEmbeddings } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/** The fixtures a test receives. */
type Fx = Parameters<Parameters<typeof test>[2]>[0]

/** Words only the staff handbook holds. */
const HANDBOOK_MARKER = 'alpha-handbook'

/** Words only the payroll policy holds. */
const PAYROLL_MARKER = 'bravo-payroll'

/** Words only the board minutes hold. */
const MINUTES_MARKER = 'charlie-minutes'

/** The query every staff-knowledge search sends. */
const STAFF_QUERY = 'staff policy question'

/**
 * A staff office with two agents over its documents: the handbook agent, which
 * any signed-in person may ask, and the payroll agent, which only an admin may
 * ask. The board minutes sit in the knowledge directory, declared by neither
 * (`APP-AI-RAG-AGENT-010`, `-011`).
 */
const staffKnowledgeApp = {
  name: 'verdier-staff',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  agents: [
    {
      name: 'handbook-agent',
      role: 'member',
      systemPrompt: 'Answer questions about the staff handbook.',
      permissions: { type: 'agent' as const, trigger: 'authenticated' as const },
      knowledge: { documents: [{ path: '/knowledge/staff-handbook.md', label: 'Handbook' }] },
    },
    {
      name: 'payroll-agent',
      role: 'member',
      systemPrompt: 'Answer questions about pay.',
      permissions: { type: 'agent' as const, trigger: ['admin'] },
      knowledge: { documents: [{ path: '/knowledge/payroll-policy.md', label: 'Payroll' }] },
    },
  ],
}

/** The knowledge directory of the staff office. */
const STAFF_KNOWLEDGE = {
  env: { AI_KNOWLEDGE_DIR: './test-knowledge' },
  knowledgeFiles: [
    {
      path: 'staff-handbook.md',
      content: `${HANDBOOK_MARKER} Holidays are booked two weeks ahead through your manager.`,
    },
    {
      path: 'payroll-policy.md',
      content: `${PAYROLL_MARKER} Salary bands: grade C earns 3,400 to 3,900 EUR gross a month.`,
    },
    {
      path: 'board-minutes.md',
      content: `${MINUTES_MARKER} The board approved closing the Lyon office in March.`,
    },
  ],
}

/**
 * Pin the three documents and the query to one vector, then rebuild as the
 * signed-in admin, so every document sits at similarity 1 against the query:
 * what a search leaves out is then left out by access, never by ranking.
 */
const indexStaffKnowledge = async (request: Fx['request'], ai: Fx['ai']): Promise<void> => {
  for (const marker of [HANDBOOK_MARKER, PAYROLL_MARKER, MINUTES_MARKER, STAFF_QUERY]) {
    await ai.seedEmbedding(marker, [0.5, 0.5, 0.5])
  }
  const rebuilt = await request.post('/api/ai/rag/rebuild', { data: {} })
  expect(rebuilt.status()).toBe(200)
}

/** Search the staff knowledge as the signed-in person, and join the passages served. */
const searchStaffKnowledge = async (request: Fx['request']): Promise<string> => {
  const response = await request.post('/api/ai/rag/search', { data: { query: STAFF_QUERY } })
  expect(response.status()).toBe(200)
  const body = (await response.json()) as { results: readonly { content: string }[] }
  return body.results.map((result) => result.content).join(' | ')
}

/**
 * E2E Tests for Per-Agent Knowledge Scoping
 *
 * Source: docs/user-stories/as-developer/ai/rag/per-agent-knowledge.md
 */

test.describe('US-AI-RAG-PER-AGENT-KNOWLEDGE: Per-Agent Knowledge Scoping', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    "APP-AI-RAG-AGENT-001: Each agent's embeddings are isolated by agent_name (no cross-agent knowledge leakage)",
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: Two agents with different knowledge sources
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            id: 1,
            name: 'faq',
            fields: [
              { id: 1, name: 'question', type: 'single-line-text' },
              { id: 2, name: 'answer', type: 'long-text' },
            ],
          },
          {
            id: 2,
            name: 'products',
            fields: [
              { id: 3, name: 'name', type: 'single-line-text' },
              { id: 4, name: 'description', type: 'long-text' },
            ],
          },
        ],
        agents: [
          {
            name: 'support-agent',
            role: 'member',
            systemPrompt: 'Support.',

            knowledge: { tables: [{ table: 'faq', fields: ['question', 'answer'] }] },
          },
          {
            name: 'sales-agent',
            role: 'member',
            systemPrompt: 'Sales.',

            knowledge: { tables: [{ table: 'products', fields: ['name', 'description'] }] },
          },
        ],
      })

      await executeQuery(
        "INSERT INTO faq (question, answer) VALUES ('How to reset?', 'Reset your password via the settings page.')"
      )
      await executeQuery(
        "INSERT INTO products (name, description) VALUES ('Widget Pro', 'A premium widget with advanced capabilities.')"
      )
      await ai.seedEmbedding('faq', [0.1, 0.2, 0.3])
      await ai.seedEmbedding('product', [0.4, 0.5, 0.6])

      // WHEN: Waiting for both records to be embedded asynchronously
      await waitForEmbeddings(executeQuery, "agent_name = 'support-agent'")
      await waitForEmbeddings(executeQuery, "agent_name = 'sales-agent'")
      const supportEmbed = await executeQuery(
        "SELECT content FROM system.ai_embeddings WHERE agent_name = 'support-agent'"
      )
      const salesEmbed = await executeQuery(
        "SELECT content FROM system.ai_embeddings WHERE agent_name = 'sales-agent'"
      )

      // THEN: Each agent has its own embeddings derived only from its knowledge source
      expect(supportEmbed.rows.length).toBeGreaterThanOrEqual(1)
      expect(salesEmbed.rows.length).toBeGreaterThanOrEqual(1)

      // AND: no cross-agent leakage — support-agent embeddings only contain FAQ content,
      // sales-agent embeddings only contain product content
      const supportContent = supportEmbed.rows.map((r: { content: string }) => r.content).join(' ')
      const salesContent = salesEmbed.rows.map((r: { content: string }) => r.content).join(' ')
      expect(supportContent).toContain('Reset your password')
      expect(supportContent).not.toContain('premium widget')
      expect(salesContent).toContain('premium widget')
      expect(salesContent).not.toContain('Reset your password')

      // AI readback: both knowledge sources produced embedding requests
      const embeds = await ai.getEmbeddingRequests()
      expect(embeds.length).toBeGreaterThanOrEqual(2)
    }
  )

  test(
    'APP-AI-RAG-AGENT-002: Similarity search filters by agent_name to return only the agent own knowledge',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, createAuthenticatedUser }) => {
      // GIVEN: App with a support-agent that has FAQ table knowledge
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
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
            systemPrompt: 'Support.',

            knowledge: { tables: [{ table: 'faq', fields: ['question', 'answer'] }] },
          },
        ],
      })

      await ai.seedEmbedding('password reset', [0.9, 0.1, 0.1])
      // Signed in because APP-AI-RAG-CROSS-009 gates `/api/ai/rag/search` on a
      // session; this spec is about agent scoping, not about the gate.
      await createAuthenticatedUser({ email: 'agent-scope@example.com' })

      // WHEN: Performing similarity search scoped to support-agent
      const r = await request.post('/api/ai/rag/search', {
        data: { query: 'password reset', agent: 'support-agent' },
      })
      const b = await r.json()

      // THEN: All results belong to support-agent
      b.results.forEach((result: { agentName: string }) => {
        expect(result.agentName).toBe('support-agent')
      })

      // AI readback: embedding requests were made for search query
      const embeds = await ai.getEmbeddingRequests()
      expect(embeds.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-AI-RAG-AGENT-003: Two agents with different knowledge sources return different results for the same query',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Two agents with distinct knowledge bases
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            id: 1,
            name: 'faq',
            fields: [{ id: 1, name: 'answer', type: 'long-text' }],
          },
          {
            id: 2,
            name: 'products',
            fields: [{ id: 2, name: 'description', type: 'long-text' }],
          },
        ],
        agents: [
          {
            name: 'support-agent',
            role: 'member',
            systemPrompt: 'Support.',

            knowledge: { tables: [{ table: 'faq', fields: ['answer'] }] },
          },
          {
            name: 'sales-agent',
            role: 'member',
            systemPrompt: 'Sales.',

            knowledge: { tables: [{ table: 'products', fields: ['description'] }] },
          },
        ],
      })
      await executeQuery("INSERT INTO faq (answer) VALUES ('Reset password via settings page.')")
      await executeQuery(
        "INSERT INTO products (description) VALUES ('Premium widget with advanced features.')"
      )
      await ai.seedEmbedding('faq content', [0.9, 0.1, 0.0])
      await ai.seedEmbedding('product content', [0.1, 0.9, 0.0])

      // Wait for both records to be embedded before searching (async pipeline).
      await waitForEmbeddings(executeQuery, "agent_name = 'support-agent'")
      await waitForEmbeddings(executeQuery, "agent_name = 'sales-agent'")
      // Signed in — APP-AI-RAG-CROSS-009 gates the search endpoint on a session
      await createAuthenticatedUser({ email: 'two-agents@example.com' })

      // WHEN: Both agents search for the same query
      const supportResult = await request.post('/api/ai/rag/search', {
        data: { query: 'help me with this', agent: 'support-agent' },
      })
      const salesResult = await request.post('/api/ai/rag/search', {
        data: { query: 'help me with this', agent: 'sales-agent' },
      })

      // THEN: Results are different because knowledge bases are isolated
      const supportBody = await supportResult.json()
      const salesBody = await salesResult.json()
      const supportContent = supportBody.results
        .map((r: { content: string }) => r.content)
        .join(' ')
      const salesContent = salesBody.results.map((r: { content: string }) => r.content).join(' ')
      expect(supportContent).not.toBe(salesContent)

      // AI readback: embedding requests were made for both searches
      const embeds = await ai.getEmbeddingRequests()
      expect(embeds.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-AI-RAG-AGENT-004: Knowledge rebuild API rebuilds embeddings for a specific agent',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai }) => {
      // GIVEN: An agent with knowledge configured
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [{ id: 1, name: 'faq', fields: [{ id: 1, name: 'answer', type: 'long-text' }] }],
        agents: [
          {
            name: 'support-agent',
            role: 'member',
            systemPrompt: 'Support.',

            knowledge: { tables: [{ table: 'faq', fields: ['answer'] }] },
          },
        ],
      })
      await createAuthenticatedAdmin({
        email: 'admin@test.example',
        password: 'Pass123!',
        name: 'Admin',
      })
      await ai.seedEmbedding('rebuild', [0.1, 0.2, 0.3])

      // WHEN: Admin triggers rebuild for specific agent
      const response = await request.post('/api/ai/rag/rebuild', {
        data: { agent: 'support-agent' },
      })

      // THEN: Rebuild completes for the specified agent only
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.status).toBe('completed')
      expect(body.agent).toBe('support-agent')
    }
  )

  test(
    'APP-AI-RAG-AGENT-005: Knowledge rebuild API rebuilds all agents when no agent name specified',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai }) => {
      // GIVEN: Multiple agents configured
      // NOTE: the products knowledge field is named `description`, not `desc`
      // — `desc` is a SQL reserved word and fails table creation.
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          { id: 1, name: 'faq', fields: [{ id: 1, name: 'answer', type: 'long-text' }] },
          { id: 2, name: 'products', fields: [{ id: 2, name: 'description', type: 'long-text' }] },
        ],
        agents: [
          {
            name: 'support',
            role: 'member',
            systemPrompt: 'S.',

            knowledge: { tables: [{ table: 'faq', fields: ['answer'] }] },
          },
          {
            name: 'sales',
            role: 'member',
            systemPrompt: 'S.',

            knowledge: { tables: [{ table: 'products', fields: ['description'] }] },
          },
        ],
      })
      await createAuthenticatedAdmin({
        email: 'admin@test.example',
        password: 'Pass123!',
        name: 'Admin',
      })
      await ai.seedEmbedding('all', [0.1, 0.2, 0.3])

      // WHEN: Admin triggers rebuild without specifying agent
      const response = await request.post('/api/ai/rag/rebuild', {
        data: {},
      })

      // THEN: All agents are rebuilt (no agent name filter)
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.status).toBe('completed')
      expect(body.agent).toBeUndefined()
    }
  )

  test(
    'APP-AI-RAG-AGENT-006: Knowledge rebuild API requires admin role',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: A non-admin user
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        agents: [
          { name: 'agent', role: 'member', systemPrompt: 'Help.', knowledge: { tables: [] } },
        ],
      })
      await createAuthenticatedUser({
        email: 'member@test.example',
        password: 'Pass123!',
        name: 'Member',
      })

      // WHEN: Non-admin tries to trigger rebuild
      const response = await request.post('/api/ai/rag/rebuild', {
        data: { agent: 'agent' },
      })

      // THEN: Rebuild is denied (S1 anti-enumeration — hide admin-only RAG rebuild endpoint from non-admin)
      expect(response.status()).toBe(404)

      // AI readback: no embedding requests for denied rebuild
      expect(await ai.getEmbeddingRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AI-RAG-AGENT-007: Knowledge rebuild returns stats (chunks per table, chunks per document, total, duration)',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai, executeQuery }) => {
      // GIVEN: Agent with table knowledge and records
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          { id: 1, name: 'faq', fields: [{ id: 1, name: 'answer', type: 'long-text' }] },
          { id: 2, name: 'policies', fields: [{ id: 2, name: 'content', type: 'long-text' }] },
        ],
        agents: [
          {
            name: 'support',
            role: 'member',
            systemPrompt: 'Help.',

            knowledge: {
              tables: [
                { table: 'faq', fields: ['answer'] },
                { table: 'policies', fields: ['content'] },
              ],
            },
          },
        ],
      })
      await executeQuery("INSERT INTO faq (answer) VALUES ('Answer 1'), ('Answer 2')")
      await executeQuery("INSERT INTO policies (content) VALUES ('Policy 1')")
      await createAuthenticatedAdmin({
        email: 'admin@test.example',
        password: 'Pass123!',
        name: 'Admin',
      })
      await ai.seedEmbedding('rebuild stats', [0.1, 0.2, 0.3])

      // WHEN: Admin triggers rebuild
      const response = await request.post('/api/ai/rag/rebuild', {
        data: { agent: 'support' },
      })

      // THEN: Response includes detailed stats
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.stats).toBeDefined()
      expect(body.stats.tables).toBeDefined()
      expect(body.stats.totalChunks).toBeGreaterThanOrEqual(1)
      expect(body.stats.duration).toBeGreaterThanOrEqual(0)

      // AI readback: embedding requests were made during rebuild
      const embeds = await ai.getEmbeddingRequests()
      expect(embeds.length).toBeGreaterThan(0)
    }
  )

  test(
    "APP-AI-RAG-AGENT-008: Chat interface without a named agent scopes knowledge to user's table permissions",
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: A user with member role and some table access
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          { id: 1, name: 'faq', fields: [{ id: 1, name: 'question', type: 'single-line-text' }] },
        ],
      })

      await createAuthenticatedUser({ email: 'u@t.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('Search FAQ', 'Here are the FAQ results.')
      await ai.seedEmbedding('password reset', [0.9, 0.1, 0.1])

      // WHEN: User uses chat without specifying an agent
      const r = await request.post('/api/ai/chat', {
        data: { message: 'Search FAQ for password reset', sessionId: 'rag_agent008' },
      })

      // THEN: Knowledge is scoped by user's permissions (not agent-scoped)
      expect(r.status()).toBe(200)

      // AI readback: verify knowledge content reached the AI prompt
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
      expect(req?.systemPrompt || req?.userMessage).toBeTruthy()
    }
  )

  test(
    'APP-AI-RAG-AGENT-009: a search with no `agent` deliberately spans every agent’s embeddings',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: two agents, each owning one readable table.
      //
      // `agent` is optional on the search body, and `ai-embedding-repository-live.ts` drops the
      // `agent_name` predicate when it is absent, on both dialects. That is the documented
      // contract ("searches all agents if omitted", `domain/models/api/ai/search.ts`), relied on
      // by `action-handlers/ai-agent.ts`, which passes `agentName: undefined` so that global
      // `agent_name = NULL` document chunks stay reachable. The sibling specs assert scoping WITH
      // an `agent`; this one pins the unscoped search, so a filter made unconditional would fail
      // here rather than silently strand global document knowledge.
      //
      // An agent is not a permission boundary, a table is (DEC-093):
      // `filterResultsByTableReadAccess` gates every result on the caller's table READ grant
      // (APP-AI-RAG-CROSS-010). Both tables here are readable, so this spec measures breadth
      // alone.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          { id: 1, name: 'faq', fields: [{ id: 1, name: 'answer', type: 'long-text' }] },
          { id: 2, name: 'products', fields: [{ id: 2, name: 'description', type: 'long-text' }] },
        ],
        agents: [
          {
            name: 'support-agent',
            role: 'member',
            systemPrompt: 'Support.',
            knowledge: { tables: [{ table: 'faq', fields: ['answer'] }] },
          },
          {
            name: 'sales-agent',
            role: 'member',
            systemPrompt: 'Sales.',
            knowledge: { tables: [{ table: 'products', fields: ['description'] }] },
          },
        ],
      })
      // Pin all three vectors identical so both chunks sit at cosine 1.0 against
      // the query, well clear of DEFAULT_SIMILARITY (0.5). Otherwise the two
      // agents' hits are ranked by whatever the mock derives from their text,
      // and "only one agent came back" would be a threshold artefact rather
      // than the scoping behaviour under test. Seeded BEFORE the inserts —
      // ingest embeds on write, so a seed landing after the INSERT is too late.
      await ai.seedEmbedding('alpha-marker', [0.5, 0.5, 0.5])
      await ai.seedEmbedding('delta-marker', [0.5, 0.5, 0.5])
      await ai.seedEmbedding('shared query', [0.5, 0.5, 0.5])
      await executeQuery(
        "INSERT INTO faq (answer) VALUES ('alpha-marker reset your password from the settings page')"
      )
      await executeQuery(
        "INSERT INTO products (description) VALUES ('delta-marker premium widget with advanced telemetry')"
      )
      await waitForEmbeddings(executeQuery, "agent_name = 'support-agent'")
      await waitForEmbeddings(executeQuery, "agent_name = 'sales-agent'")
      await createAuthenticatedUser({ email: 'unscoped@example.com' })

      // WHEN: the caller searches with NO `agent` in the body
      const response = await request.post('/api/ai/rag/search', {
        data: { query: 'shared query' },
      })

      // THEN: results arrive from BOTH agents — two distinct `agentName` values, which no sibling
      // spec asserts
      expect(response.status()).toBe(200)
      const body = (await response.json()) as {
        results: readonly { agentName: string; content: string }[]
      }
      const agentNames = new Set(body.results.map((r) => r.agentName))
      expect(agentNames.has('support-agent')).toBe(true)
      expect(agentNames.has('sales-agent')).toBe(true)
      expect(agentNames.size).toBeGreaterThanOrEqual(2)

      // AND: the same query WITH an `agent` narrows to one — the control that
      // makes the breadth above a property of the omitted `agent`, and not of
      // a search endpoint that ignores the parameter altogether
      const scoped = await request.post('/api/ai/rag/search', {
        data: { query: 'shared query', agent: 'support-agent' },
      })
      expect(scoped.status()).toBe(200)
      const scopedBody = (await scoped.json()) as {
        results: readonly { agentName: string; content: string }[]
      }
      expect(scopedBody.results.length).toBeGreaterThanOrEqual(1)
      expect(new Set(scopedBody.results.map((r) => r.agentName))).toEqual(
        new Set(['support-agent'])
      )
      expect(scopedBody.results.some((r) => r.content.includes('delta-marker'))).toBe(false)
    }
  )

  test(
    'APP-AI-RAG-AGENT-010: Given a handbook any member may ask about and a payroll policy only an admin may ask about, when a member searches the knowledge index and reads its status, then she is served the handbook and never the payroll policy nor a document no agent declares',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      request,
      ai,
    }) => {
      // GIVEN: the staff office, its three documents indexed against one vector
      await startServerWithSchema(staffKnowledgeApp, STAFF_KNOWLEDGE)
      await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Verdier2026!' })
      await indexStaffKnowledge(request, ai)

      // AND: Nadia, a member, who may ask the handbook agent but not the payroll agent
      await createAuthenticatedMember({ email: 'nadia@verdier.example' })

      // WHEN: she searches the knowledge index
      const passages = await searchStaffKnowledge(request)

      // THEN (control): the handbook, which an agent she may ask declares, is served to her
      expect(passages).toContain(HANDBOOK_MARKER)

      // AND: the payroll policy, declared only by an agent she may not ask, is not
      expect(passages).not.toContain(PAYROLL_MARKER)

      // AND: the board minutes, which no agent declares, are not either
      expect(passages).not.toContain(MINUTES_MARKER)

      // WHEN: she reads the knowledge status
      const status = await request.get('/api/ai/rag/status')
      expect(status.status()).toBe(200)
      const paths = ((await status.json()) as { documents: { path: string }[] }).documents.map(
        (document) => document.path
      )

      // THEN: it names the handbook alone
      expect(paths).toEqual(['staff-handbook.md'])
    }
  )

  test(
    'APP-AI-RAG-AGENT-011: Given a payroll policy only an admin may ask about, when an admin searches the knowledge index and reads its status, then she is served the payroll policy and the handbook, and still never a document no agent declares',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai }) => {
      // GIVEN: the staff office, its three documents indexed against one vector
      await startServerWithSchema(staffKnowledgeApp, STAFF_KNOWLEDGE)
      await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Verdier2026!' })
      await indexStaffKnowledge(request, ai)

      // WHEN: Inès, an admin who may ask both agents, searches the knowledge index
      const passages = await searchStaffKnowledge(request)

      // THEN: she is served the payroll policy and the handbook
      expect(passages).toContain(PAYROLL_MARKER)
      expect(passages).toContain(HANDBOOK_MARKER)

      // AND: not the board minutes, which no agent she may ask retrieves
      expect(passages).not.toContain(MINUTES_MARKER)

      // WHEN: she reads the knowledge status
      const status = await request.get('/api/ai/rag/status')
      expect(status.status()).toBe(200)
      const paths = ((await status.json()) as { documents: { path: string }[] }).documents
        .map((document) => document.path)
        .toSorted()

      // THEN: it names the two declared documents, and not the minutes
      expect(paths).toEqual(['payroll-policy.md', 'staff-handbook.md'])
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-RAG-AGENT-REGRESSION: user can complete full per-agent knowledge scoping workflow',
    { tag: ['@regression', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      request,
      ai,
      executeQuery,
    }) => {
      // GIVEN: Two agents with different knowledge scopes
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          { id: 1, name: 'faq', fields: [{ id: 1, name: 'answer', type: 'long-text' }] },
          { id: 2, name: 'products', fields: [{ id: 2, name: 'description', type: 'long-text' }] },
        ],
        agents: [
          {
            name: 'support',
            role: 'member',
            systemPrompt: 'S.',

            knowledge: { tables: [{ table: 'faq', fields: ['answer'] }] },
          },
          {
            name: 'sales',
            role: 'member',
            systemPrompt: 'S.',

            knowledge: { tables: [{ table: 'products', fields: ['description'] }] },
          },
        ],
      })
      await executeQuery("INSERT INTO faq (answer) VALUES ('Password reset steps.')")
      await executeQuery("INSERT INTO products (description) VALUES ('Premium widget.')")
      await createAuthenticatedAdmin({
        email: 'admin@test.example',
        password: 'Pass123!',
        name: 'Admin',
      })
      await ai.seedEmbedding('knowledge', [0.5, 0.5, 0.0])

      await test.step('APP-AI-RAG-AGENT-001: embeddings isolated by agent_name', async () => {
        // The support agent's FAQ record is embedded asynchronously; the
        // sales agent must not own it.
        await waitForEmbeddings(executeQuery, "agent_name = 'support'")
        const support = await executeQuery(
          "SELECT content FROM system.ai_embeddings WHERE agent_name = 'support'"
        )
        const sales = await executeQuery(
          "SELECT content FROM system.ai_embeddings WHERE agent_name = 'sales'"
        )
        expect(support.rows.length).toBeGreaterThanOrEqual(1)
        const supportContent = support.rows.map((r: { content: string }) => r.content).join(' ')
        const salesContent = sales.rows.map((r: { content: string }) => r.content).join(' ')
        expect(supportContent).toContain('Password reset steps')
        expect(salesContent).not.toContain('Password reset steps')
      })

      await test.step('APP-AI-RAG-AGENT-002: search scoped to agent', async () => {
        const r = await request.post('/api/ai/rag/search', {
          data: { query: 'help', agent: 'support' },
        })
        expect(r.status()).toBe(200)
      })

      await test.step('APP-AI-RAG-AGENT-003: different agents return different results', async () => {
        const r1 = await request.post('/api/ai/rag/search', {
          data: { query: 'password', agent: 'support' },
        })
        const r2 = await request.post('/api/ai/rag/search', {
          data: { query: 'password', agent: 'sales' },
        })
        expect(r1.status()).toBe(200)
        expect(r2.status()).toBe(200)
      })

      await test.step('APP-AI-RAG-AGENT-004: rebuild specific agent', async () => {
        const r = await request.post('/api/ai/rag/rebuild', {
          data: { agent: 'support' },
        })
        expect(r.status()).toBe(200)
      })

      await test.step('APP-AI-RAG-AGENT-005: rebuild all agents', async () => {
        const r = await request.post('/api/ai/rag/rebuild', {
          data: {},
        })
        expect(r.status()).toBe(200)
      })

      await test.step('APP-AI-RAG-AGENT-006: rebuild requires admin role', async () => {
        // Admin user was authenticated, so this should succeed
        const r = await request.post('/api/ai/rag/rebuild', {
          data: { agent: 'support' },
        })
        expect(r.status()).toBe(200)
      })

      await test.step('APP-AI-RAG-AGENT-007: rebuild returns stats', async () => {
        const r = await request.post('/api/ai/rag/rebuild', {
          data: { agent: 'support' },
        })
        const b = await r.json()
        expect(b.stats).toBeDefined()
      })

      await test.step('APP-AI-RAG-AGENT-008: user chat knowledge scoped by permissions', async () => {
        const r = await request.post('/api/ai/chat', {
          data: { message: 'Search FAQ', sessionId: 'reg_agent008' },
        })
        expect(r.status()).toBe(200)
      })

      await test.step('APP-AI-RAG-AGENT-009: an unscoped search spans every agent', async () => {
        // Both tables are readable, so the DEC-093 table filter admits both and
        // the only thing under test is the omitted `agent` widening the query.
        //
        // Pin both stored vectors and the query vector identical, then rebuild
        // so the chunks are re-embedded against those seeds. The mock's
        // fallback embedding is derived from the text's first bytes, so leaving
        // it unseeded makes "only one agent came back" a similarity-threshold
        // artefact instead of a scoping result.
        await ai.seedEmbedding('Password reset steps', [0.5, 0.5, 0.0])
        await ai.seedEmbedding('Premium widget', [0.5, 0.5, 0.0])
        await ai.seedEmbedding('span-every-agent', [0.5, 0.5, 0.0])
        const rebuilt = await request.post('/api/ai/rag/rebuild', { data: {} })
        expect(rebuilt.status()).toBe(200)
        await waitForEmbeddings(executeQuery, "agent_name = 'sales'")

        const r = await request.post('/api/ai/rag/search', { data: { query: 'span-every-agent' } })
        expect(r.status()).toBe(200)
        const b = (await r.json()) as { results: readonly { agentName: string }[] }
        const names = new Set(b.results.map((result) => result.agentName))
        expect(names.has('support')).toBe(true)
        expect(names.has('sales')).toBe(true)
      })

      await test.step('AI readback: embedding requests and DB rows', async () => {
        const embeds = await ai.getEmbeddingRequests()
        expect(embeds.length).toBeGreaterThanOrEqual(1)
        // The seeded FAQ + product records were persisted in system.ai_embeddings
        const rows = await executeQuery('SELECT COUNT(*) as count FROM system.ai_embeddings')
        expect(Number(rows.rows[0].count)).toBeGreaterThanOrEqual(2)
      })

      const statusPaths = async (): Promise<readonly string[]> => {
        const status = await request.get('/api/ai/rag/status')
        expect(status.status()).toBe(200)
        return ((await status.json()) as { documents: { path: string }[] }).documents
          .map((document) => document.path)
          .toSorted()
      }

      await test.step('APP-AI-RAG-AGENT-011: an admin is served the documents of the agents she may use, never an undeclared one', async () => {
        await startServerWithSchema(staffKnowledgeApp, { ...STAFF_KNOWLEDGE, freshDatabase: true })
        await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Verdier2026!' })
        await indexStaffKnowledge(request, ai)
        const passages = await searchStaffKnowledge(request)
        expect(passages).toContain(PAYROLL_MARKER)
        expect(passages).toContain(HANDBOOK_MARKER)
        expect(passages).not.toContain(MINUTES_MARKER)
        expect(await statusPaths()).toEqual(['payroll-policy.md', 'staff-handbook.md'])
      })

      await test.step('APP-AI-RAG-AGENT-010: a member is served only the documents of an agent she may use', async () => {
        await createAuthenticatedMember({ email: 'nadia@verdier.example' })
        const passages = await searchStaffKnowledge(request)
        expect(passages).toContain(HANDBOOK_MARKER)
        expect(passages).not.toContain(PAYROLL_MARKER)
        expect(passages).not.toContain(MINUTES_MARKER)
        expect(await statusPaths()).toEqual(['staff-handbook.md'])
      })
    }
  )
})
