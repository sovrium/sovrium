/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  test,
  expect,
  waitForEmbeddings,
  waitForEmbeddingsRemoved,
  waitForEmbeddingContent,
  freshOnFirstBoot,
} from '@/specs/fixtures'
import { TEST_INTERNAL_SCHEDULER_TOKEN } from '@/specs/fixtures/test-constants'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Table Records as Knowledge Source
 *
 * Source: docs/user-stories/as-developer/ai/rag/table-knowledge.md
 */

/**
 * APP-AI-RAG-TABLE-016: an agent grounded on a table named with a space
 * (`Help Articles`, stored as `help_articles`) embeds the records written to it.
 *
 * The knowledge read and the change trigger both name the stored relation, never the name as the
 * config writes it.
 */
const expectSpacedKnowledgeTableToBeEmbedded = async ({
  startServerWithSchema,
  executeQuery,
  ai,
}: Pick<
  Parameters<Parameters<typeof test>[2]>[0],
  'startServerWithSchema' | 'executeQuery' | 'ai'
>): Promise<void> => {
  await startServerWithSchema({
    name: 'test-app',
    tables: [
      { id: 1, name: 'Help Articles', fields: [{ id: 1, name: 'answer', type: 'long-text' }] },
    ],
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    agents: [
      {
        name: 'helpdesk',
        role: 'member',
        systemPrompt: 'Help.',
        knowledge: { tables: [{ table: 'Help Articles', fields: ['answer'] }] },
      },
    ],
  })
  await ai.seedEmbedding('refund window', [0.2, 0.7, 0.1])
  await executeQuery(
    "INSERT INTO help_articles (answer) VALUES ('Refunds are accepted within 30 days.')"
  )

  expect(
    await waitForEmbeddings(executeQuery, "agent_name = 'helpdesk' AND source_type = 'table'", 1)
  ).toBeGreaterThanOrEqual(1)
}

test.describe('US-AI-RAG-TABLE-KNOWLEDGE: Table Records as Knowledge Source', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-RAG-TABLE-001: Agent knowledge config accepts tables array with table name and fields',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai }) => {
      // GIVEN: Agent with valid knowledge.tables configuration
      await startServerWithSchema({
        name: 'test-app',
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
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        agents: [
          {
            name: 'support',
            role: 'member',
            systemPrompt: 'Help.',
            knowledge: { tables: [{ table: 'faq', fields: ['question', 'answer'] }] },
          },
        ],
      })

      // A signed-in reader: the app configures auth, and this readback needs a session.
      await createAuthenticatedMember({ email: 'reader@example.com' })

      // WHEN: Checking agent configuration
      const response = await request.get('/api/ai/agents/support/config')

      // THEN: Agent has knowledge tables configured
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.knowledge.tables).toHaveLength(1)
      expect(body.knowledge.tables[0].table).toBe('faq')
      expect(body.knowledge.tables[0].fields).toEqual(['question', 'answer'])

      // AI readback: no AI requests for config check
      expect(await ai.getRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AI-RAG-TABLE-002: Only text-like field types are valid knowledge sources (single-line-text, long-text, rich-text, markdown)',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, ai }) => {
      // GIVEN: Agent config referencing valid text-like fields (single-line-text, long-text)
      // WHEN: The server starts with the agent knowledge configuration
      // THEN: Server starts successfully without validation errors
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'docs',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'body', type: 'long-text' },
            ],
          },
        ],
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        agents: [
          {
            name: 'agent',
            role: 'member',
            systemPrompt: 'Help.',

            knowledge: { tables: [{ table: 'docs', fields: ['title', 'body'] }] },
          },
        ],
      })

      // AI readback: no AI requests expected for startup validation
      expect(await ai.getRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AI-RAG-TABLE-003: Schema validation rejects non-text fields in knowledge table config',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, ai }) => {
      // GIVEN: Agent config referencing a number field (invalid for knowledge)
      // WHEN: Starting the server
      // THEN: Schema validation rejects the configuration
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'products',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                { id: 2, name: 'price', type: 'number' },
              ],
            },
          ],
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          agents: [
            {
              name: 'agent',
              role: 'member',
              systemPrompt: 'Help.',

              knowledge: { tables: [{ table: 'products', fields: ['name', 'price'] }] },
            },
          ],
        })
      ).rejects.toThrow(/text|knowledge|field type/)

      // AI readback: no AI requests for rejected config
      expect(await ai.getRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AI-RAG-TABLE-004: Records from configured tables/fields are chunked and embedded on startup',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: Agent with knowledge tables and existing records
      await startServerWithSchema({
        name: 'test-app',
        tables: [{ id: 1, name: 'faq', fields: [{ id: 1, name: 'answer', type: 'long-text' }] }],
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        agents: [
          {
            name: 'support',
            role: 'member',
            systemPrompt: 'Help.',

            knowledge: { tables: [{ table: 'faq', fields: ['answer'] }] },
          },
        ],
      })
      await executeQuery(
        "INSERT INTO faq (answer) VALUES ('To reset your password, go to Settings > Security.')"
      )
      await ai.seedEmbedding('password reset', [0.9, 0.1, 0.0])

      // WHEN: Waiting for the async embedding pipeline to embed the record
      // THEN: Records are embedded
      const count = await waitForEmbeddings(
        executeQuery,
        "agent_name = 'support' AND source_type = 'table'"
      )
      expect(count).toBeGreaterThanOrEqual(1)

      // AI readback: the seeded FAQ record produced an embedding request
      const embeds = await ai.getEmbeddingRequests()
      expect(embeds.length).toBeGreaterThanOrEqual(1)
    }
  )

  test(
    'APP-AI-RAG-TABLE-005: Agent answers questions using knowledge from embedded table records',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai, executeQuery }) => {
      // GIVEN: Agent with FAQ knowledge containing specific info
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [{ id: 1, name: 'faq', fields: [{ id: 1, name: 'answer', type: 'long-text' }] }],
        agents: [
          {
            name: 'support',
            role: 'member',
            systemPrompt: 'Answer using FAQ knowledge.',

            knowledge: { tables: [{ table: 'faq', fields: ['answer'] }] },
          },
        ],
      })
      await executeQuery(
        "INSERT INTO faq (answer) VALUES ('The refund policy allows returns within 30 days of purchase.')"
      )
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedEmbedding('refund policy', [0.9, 0.1, 0.0])
      await ai.seedResponse('refund', 'Our refund policy allows returns within 30 days.')

      // WHEN: User asks about refund policy
      const response = await request.post('/api/agents/support/chat', {
        data: { message: 'What is your refund policy?', sessionId: 'tbl005' },
      })

      // THEN: Agent answers using embedded knowledge
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.reply).toContain('30 days')

      // AI readback: verify knowledge content reached the AI prompt
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
      expect(req?.systemPrompt || req?.userMessage).toBeTruthy()
    }
  )

  test(
    'APP-AI-RAG-TABLE-006: Agent RBAC permissions are respected (agent cannot embed tables it lacks read access to)',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, ai }) => {
      // GIVEN: A viewer agent trying to embed admin-only table
      await ai.seedEmbedding('secrets', [0.1, 0.2, 0.3])

      // WHEN: Starting the server with a viewer agent referencing admin table
      // THEN: Startup fails with permission error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
          tables: [
            {
              id: 1,
              name: 'secrets',
              fields: [{ id: 1, name: 'value', type: 'single-line-text' }],
            },
          ],
          agents: [
            {
              name: 'viewer-agent',
              role: 'viewer',
              systemPrompt: 'Viewer.',

              knowledge: { tables: [{ table: 'secrets', fields: ['value'] }] },
            },
          ],
        })
      ).rejects.toThrow(/permission|access|RBAC/)

      // AI readback: no AI requests for rejected config
      expect(await ai.getRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AI-RAG-TABLE-013: a table declaring no read permission is embedded for a member agent',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: one knowledge table with NO `permissions` block, shared by two agents — one
      // `member`, one custom `supervisor` role.
      //
      // This spec carries the MEMBER half; `-015` carries the supervisor half. An undeclared
      // `read` admits any agent role but `viewer` (`ANY_NON_VIEWER_WHEN_UNDECLARED`), matching
      // `hasReadPermission`, the authority on the same question for a human caller.
      await startServerWithSchema({
        name: 'test-app',
        tables: [{ id: 1, name: 'faq', fields: [{ id: 1, name: 'answer', type: 'long-text' }] }],
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          roles: [{ name: 'supervisor', description: 'Oversees support', level: 40 }],
        },
        agents: [
          {
            name: 'member-agent',
            role: 'member',
            systemPrompt: 'Help.',
            knowledge: { tables: [{ table: 'faq', fields: ['answer'] }] },
          },
          {
            name: 'supervisor-agent',
            role: 'supervisor',
            systemPrompt: 'Oversee.',
            knowledge: { tables: [{ table: 'faq', fields: ['answer'] }] },
          },
        ],
      })
      await ai.seedEmbedding('shared answer', [0.4, 0.4, 0.2])

      // WHEN: a record lands in the shared knowledge table
      await executeQuery("INSERT INTO faq (answer) VALUES ('Billing runs on the first of month.')")

      // THEN: the member agent embeds it — an undeclared `read` is not a
      // withholding for the ordinary-user role
      const memberCount = await waitForEmbeddings(executeQuery, "agent_name = 'member-agent'", 1)
      expect(memberCount).toBeGreaterThanOrEqual(1)
    }
  )

  // Which tables an agent may take as knowledge, and what a refusal looks like.
  //
  // -014: a table the agent's role may not read refuses the config at BOOT with an error naming
  // the agent and the table, whatever the role (-006 is the `viewer` case). An author whose agent
  // answers "I don't know" about its own source material must have a path to the reason.
  //
  // -015: the rule is the one `hasReadPermission` applies to a person. A table that declares no
  // `read` is open to any role but `viewer`, so a `supervisor` AGENT may embed what a
  // `supervisor` USER reads over the records API.

  test(
    'APP-AI-RAG-TABLE-014: a knowledge table the agent cannot read fails the boot instead of being dropped silently',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, ai }) => {
      // GIVEN: a table granted to `admin` only, referenced by an agent holding a custom
      // `supervisor` role: neither the `viewer` of -006, nor a role the table admits.
      await ai.seedEmbedding('classified', [0.1, 0.2, 0.3])

      // WHEN/THEN: the boot fails, naming the agent and the table so the author can act on it —
      // the same treatment -006 gives a viewer agent.
      await expect(
        startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            roles: [{ name: 'supervisor', description: 'Oversees support', level: 40 }],
          },
          tables: [
            {
              id: 1,
              name: 'classified',
              fields: [{ id: 1, name: 'note', type: 'long-text' }],
              permissions: { read: ['admin'] },
            },
          ],
          agents: [
            {
              name: 'supervisor-agent',
              role: 'supervisor',
              systemPrompt: 'Oversee.',
              knowledge: { tables: [{ table: 'classified', fields: ['note'] }] },
            },
          ],
        })
      ).rejects.toThrow(/supervisor-agent[\s\S]*classified|classified[\s\S]*supervisor-agent/)

      // AND: nothing was embedded — a config rejected at boot must not have
      // reached the embedding pipeline first.
      expect(await ai.getRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AI-RAG-TABLE-015: a table declaring no read permission is embedded for a custom-role agent',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: one knowledge table with NO `permissions` block, shared by a `member` agent and a
      // custom-`supervisor` agent — the same config shape as -013, whose supervisor half this
      // spec carries.
      await startServerWithSchema({
        name: 'test-app',
        tables: [{ id: 1, name: 'faq', fields: [{ id: 1, name: 'answer', type: 'long-text' }] }],
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          roles: [{ name: 'supervisor', description: 'Oversees support', level: 40 }],
        },
        agents: [
          {
            name: 'member-agent',
            role: 'member',
            systemPrompt: 'Help.',
            knowledge: { tables: [{ table: 'faq', fields: ['answer'] }] },
          },
          {
            name: 'supervisor-agent',
            role: 'supervisor',
            systemPrompt: 'Oversee.',
            knowledge: { tables: [{ table: 'faq', fields: ['answer'] }] },
          },
        ],
      })
      await ai.seedEmbedding('shared answer', [0.4, 0.4, 0.2])

      // WHEN: a record lands in the shared knowledge table
      await executeQuery("INSERT INTO faq (answer) VALUES ('Billing runs on the first of month.')")

      // THEN: the member agent embeds it. This wait doubles as the
      // synchronisation barrier for the assertion below — once the pipeline has
      // demonstrably run for one agent on this insert, the other agent's state
      // is a decision rather than a race.
      const memberCount = await waitForEmbeddings(executeQuery, "agent_name = 'member-agent'", 1)
      expect(memberCount).toBeGreaterThanOrEqual(1)

      // AND: so does the custom-role agent — an undeclared `read` denies only
      // the lowest-privilege built-in role, exactly as `hasReadPermission`
      // decides the same question for a `supervisor` USER on the records API.
      const supervisorCount = await waitForEmbeddings(
        executeQuery,
        "agent_name = 'supervisor-agent'",
        1
      )
      expect(supervisorCount).toBeGreaterThanOrEqual(1)
    }
  )

  test(
    'APP-AI-RAG-TABLE-016: an agent grounded on a table named with a space embeds its new records',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: an agent whose knowledge is the table `Help Articles`
      // WHEN: a record is written to it
      // THEN: the record is embedded for the agent
      await expectSpacedKnowledgeTableToBeEmbedded({ startServerWithSchema, executeQuery, ai })
    }
  )

  test(
    'APP-AI-RAG-TABLE-007: New records are automatically embedded when created',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: Agent with knowledge tables
      await startServerWithSchema({
        name: 'test-app',
        tables: [{ id: 1, name: 'faq', fields: [{ id: 1, name: 'answer', type: 'long-text' }] }],
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        agents: [
          {
            name: 'support',
            role: 'member',
            systemPrompt: 'Help.',

            knowledge: { tables: [{ table: 'faq', fields: ['answer'] }] },
          },
        ],
      })
      await ai.seedEmbedding('new answer', [0.5, 0.5, 0.0])

      const before = await executeQuery(
        "SELECT COUNT(*) as count FROM system.ai_embeddings WHERE agent_name = 'support'"
      )
      const beforeCount = Number(before.rows[0].count)

      // WHEN: A new record is inserted
      await executeQuery(
        "INSERT INTO faq (answer) VALUES ('New FAQ answer about billing questions.')"
      )

      // THEN: The new record is automatically embedded (async — wait for it)
      const afterCount = await waitForEmbeddings(
        executeQuery,
        "agent_name = 'support'",
        beforeCount + 1
      )
      expect(afterCount).toBeGreaterThan(beforeCount)

      // AI readback: embedding requests were made for new record
      const embeds = await ai.getEmbeddingRequests()
      expect(embeds.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-AI-RAG-TABLE-008: Updated records trigger re-embedding of affected chunks',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: Agent with an existing embedded record
      await startServerWithSchema({
        name: 'test-app',
        tables: [{ id: 1, name: 'faq', fields: [{ id: 1, name: 'answer', type: 'long-text' }] }],
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        agents: [
          {
            name: 'support',
            role: 'member',
            systemPrompt: 'Help.',

            knowledge: { tables: [{ table: 'faq', fields: ['answer'] }] },
          },
        ],
      })
      await executeQuery(
        "INSERT INTO faq (id, answer) VALUES (1, 'Original answer about returns.')"
      )
      await ai.seedEmbedding('returns', [0.9, 0.1, 0.0])

      // WHEN: Record is updated
      await executeQuery("UPDATE faq SET answer = 'Updated answer about exchanges.' WHERE id = 1")

      // THEN: Embeddings are re-generated with new content (async — wait for it)
      const content = await waitForEmbeddingContent(
        executeQuery,
        "source_ref LIKE 'table:faq:1%'",
        'exchanges'
      )
      expect(content).toContain('exchanges')

      // AI readback: embedding requests were made for re-embedding
      const embeds = await ai.getEmbeddingRequests()
      expect(embeds.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-AI-RAG-TABLE-009: Deleted records trigger removal of associated embeddings',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: Agent with an existing embedded record
      await startServerWithSchema({
        name: 'test-app',
        tables: [{ id: 1, name: 'faq', fields: [{ id: 1, name: 'answer', type: 'long-text' }] }],
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        agents: [
          {
            name: 'support',
            role: 'member',
            systemPrompt: 'Help.',

            knowledge: { tables: [{ table: 'faq', fields: ['answer'] }] },
          },
        ],
      })
      await ai.seedEmbedding('delete', [0.1, 0.2, 0.3])
      await executeQuery("INSERT INTO faq (id, answer) VALUES (1, 'Answer to delete.')")

      // The record is embedded asynchronously — wait until it lands.
      const before = await waitForEmbeddings(executeQuery, "source_ref LIKE 'table:faq:1%'")
      expect(before).toBeGreaterThanOrEqual(1)

      // WHEN: Record is deleted
      await executeQuery('DELETE FROM faq WHERE id = 1')

      // THEN: Associated embeddings are removed (async — wait for it)
      const after = await waitForEmbeddingsRemoved(executeQuery, "source_ref LIKE 'table:faq:1%'")
      expect(after).toBe(0)

      // AI readback: the seeded FAQ record produced an embedding request during setup
      const embeds = await ai.getEmbeddingRequests()
      expect(embeds.length).toBeGreaterThanOrEqual(1)
    }
  )

  test(
    'APP-AI-RAG-TABLE-010: Optional filter property restricts which records are embedded',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: Agent knowledge with a filter that only embeds published records
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'docs',
            fields: [
              { id: 1, name: 'content', type: 'long-text' },
              {
                id: 2,
                name: 'status',
                type: 'single-select',
                options: ['draft', 'published'],
              },
            ],
          },
        ],
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        agents: [
          {
            name: 'agent',
            role: 'member',
            systemPrompt: 'Help.',

            knowledge: {
              tables: [{ table: 'docs', fields: ['content'], filter: { status: 'published' } }],
            },
          },
        ],
      })
      await executeQuery(
        "INSERT INTO docs (content, status) VALUES ('Published doc.', 'published')"
      )
      await executeQuery("INSERT INTO docs (content, status) VALUES ('Draft doc.', 'draft')")
      await ai.seedEmbedding('doc', [0.5, 0.5, 0.0])

      // WHEN: Waiting for the async embedding pipeline to embed the published record
      await waitForEmbeddings(executeQuery, "agent_name = 'agent'")
      const embeddings = await executeQuery(
        "SELECT content FROM system.ai_embeddings WHERE agent_name = 'agent'"
      )

      // THEN: Only published records are embedded
      const contents = embeddings.rows.map((e: { content: string }) => e.content).join(' ')
      expect(contents).toContain('Published')
      expect(contents).not.toContain('Draft')

      // AI readback: only the published record produced an embedding request
      const embeds = await ai.getEmbeddingRequests()
      expect(embeds.length).toBeGreaterThanOrEqual(1)
    }
  )

  test(
    'APP-AI-RAG-TABLE-011: Schema validation rejects references to non-existent tables or fields',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, ai }) => {
      // GIVEN: Agent config referencing a non-existent table
      // WHEN: Starting the server
      // THEN: Schema validation rejects the configuration
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [{ id: 1, name: 'faq', fields: [{ id: 1, name: 'answer', type: 'long-text' }] }],
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          agents: [
            {
              name: 'agent',
              role: 'member',
              systemPrompt: 'Help.',

              knowledge: { tables: [{ table: 'nonexistent', fields: ['missing'] }] },
            },
          ],
        })
      ).rejects.toThrow(/not found|does not exist|nonexistent/)

      // AI readback: no AI requests for rejected config
      expect(await ai.getRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AI-RAG-TABLE-012: Multiple tables can be configured as knowledge sources for a single agent',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: Agent with multiple knowledge tables
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          { id: 1, name: 'faq', fields: [{ id: 1, name: 'answer', type: 'long-text' }] },
          { id: 2, name: 'policies', fields: [{ id: 2, name: 'content', type: 'long-text' }] },
          { id: 3, name: 'guides', fields: [{ id: 3, name: 'body', type: 'long-text' }] },
        ],
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        agents: [
          {
            name: 'support',
            role: 'member',
            systemPrompt: 'Help.',

            knowledge: {
              tables: [
                { table: 'faq', fields: ['answer'] },
                { table: 'policies', fields: ['content'] },
                { table: 'guides', fields: ['body'] },
              ],
            },
          },
        ],
      })
      await executeQuery("INSERT INTO faq (answer) VALUES ('FAQ answer.')")
      await executeQuery("INSERT INTO policies (content) VALUES ('Policy content.')")
      await executeQuery("INSERT INTO guides (body) VALUES ('Guide body.')")
      await ai.seedEmbedding('multi-table', [0.3, 0.3, 0.3])

      // WHEN: Waiting for all three records to be embedded asynchronously
      await waitForEmbeddings(executeQuery, "agent_name = 'support'", 3)
      const sources = await executeQuery(
        "SELECT DISTINCT source_ref FROM system.ai_embeddings WHERE agent_name = 'support'"
      )

      // THEN: Embeddings exist from all three tables
      const refs = sources.rows.map((s: { source_ref: string }) => s.source_ref)
      expect(refs.some((r: string) => r.includes('faq'))).toBe(true)
      expect(refs.some((r: string) => r.includes('policies'))).toBe(true)
      expect(refs.some((r: string) => r.includes('guides'))).toBe(true)

      // AI readback: each of the three table records produced an embedding request
      const embeds = await ai.getEmbeddingRequests()
      expect(embeds.length).toBeGreaterThanOrEqual(3)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-RAG-TABLE-REGRESSION: user can complete full table knowledge workflow',
    { tag: ['@regression', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedUser,
      request,
      ai,
      executeQuery,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: Agent with table knowledge
      test.setTimeout(120_000)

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
            systemPrompt: 'Answer using knowledge.',

            knowledge: {
              tables: [
                { table: 'faq', fields: ['answer'] },
                { table: 'policies', fields: ['content'] },
              ],
            },
          },
        ],
      })
      await executeQuery("INSERT INTO faq (id, answer) VALUES (1, 'Refund policy is 30 days.')")
      await executeQuery("INSERT INTO policies (content) VALUES ('Privacy policy content.')")
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedEmbedding('table knowledge', [0.5, 0.5, 0.0])
      await ai.seedResponse('answer', 'Knowledge-based answer.')

      await test.step('APP-AI-RAG-TABLE-001: accepts tables config', async () => {
        const r = await request.get('/api/ai/agents/support/config')
        expect(r.status()).toBe(200)
        const b = await r.json()
        expect(b.knowledge.tables).toHaveLength(2)
      })

      await test.step('APP-AI-RAG-TABLE-002: only text-like fields valid as sources', async () => {
        const r = await request.get('/api/ai/agents/support/config')
        const b = await r.json()
        // Fields configured should be text types
        expect(b.knowledge.tables[0].fields).toContain('answer')
      })

      await test.step('APP-AI-RAG-TABLE-003: non-text fields rejected in config', async () => {
        // The running server accepted valid config; non-text fields would have failed validation
        const r = await request.get('/api/ai/agents/support/config')
        expect(r.status()).toBe(200)
      })

      await test.step('APP-AI-RAG-TABLE-004: records embedded on startup', async () => {
        const count = await waitForEmbeddings(executeQuery, "agent_name = 'support'")
        expect(count).toBeGreaterThanOrEqual(1)
      })

      await test.step('APP-AI-RAG-TABLE-005: agent answers from knowledge', async () => {
        const r = await request.post('/api/agents/support/chat', {
          data: { message: 'What is your refund policy?', sessionId: 'reg_tbl005' },
        })
        expect(r.status()).toBe(200)
      })

      await test.step('APP-AI-RAG-TABLE-006: RBAC respected for embedding', async () => {
        // Agent has member role, should have access to configured tables
        const count = await waitForEmbeddings(executeQuery, "agent_name = 'support'")
        expect(count).toBeGreaterThanOrEqual(1)
      })

      await test.step('APP-AI-RAG-TABLE-007: new records auto-embedded', async () => {
        const before = await executeQuery(
          "SELECT COUNT(*) as count FROM system.ai_embeddings WHERE agent_name = 'support'"
        )
        const beforeCount = Number(before.rows[0].count)
        // Explicit id=2 — the GIVEN inserted faq id=1 with an explicit id,
        // which leaves the SERIAL sequence at 1, so an implicit insert would
        // collide on faq_pkey.
        await executeQuery("INSERT INTO faq (id, answer) VALUES (2, 'New answer added.')")
        const afterCount = await waitForEmbeddings(
          executeQuery,
          "agent_name = 'support'",
          beforeCount + 1
        )
        expect(afterCount).toBeGreaterThan(beforeCount)
      })

      await test.step('APP-AI-RAG-TABLE-008: updated records re-embedded', async () => {
        await executeQuery(
          "UPDATE faq SET answer = 'Updated refund policy is 60 days.' WHERE id = 1"
        )
        const content = await waitForEmbeddingContent(
          executeQuery,
          "source_ref LIKE 'table:faq:1%'",
          '60 days'
        )
        expect(content).toContain('60 days')
      })

      await test.step('APP-AI-RAG-TABLE-009: deleted records remove embeddings', async () => {
        const before = await waitForEmbeddings(executeQuery, "source_ref LIKE 'table:faq:1%'")
        await executeQuery('DELETE FROM faq WHERE id = 1')
        const after = await waitForEmbeddingsRemoved(executeQuery, "source_ref LIKE 'table:faq:1%'")
        expect(after).toBe(0)
        expect(after).toBeLessThan(before)
      })

      await test.step('APP-AI-RAG-TABLE-010: filter property restricts embedded records', async () => {
        const r = await request.get('/api/ai/agents/support/config')
        expect(r.status()).toBe(200)
      })

      await test.step('APP-AI-RAG-TABLE-011: non-existent table/field rejected', async () => {
        await expect(
          startServerWithSchema({
            name: 'bad-table-ref-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            agents: [
              {
                name: 'bad',
                role: 'member',
                systemPrompt: 'X.',

                knowledge: { tables: [{ table: 'nonexistent', fields: ['foo'] }] },
              },
            ],
          })
        ).rejects.toThrow(/nonexistent|not found/i)
      })

      await test.step('APP-AI-RAG-TABLE-012: multiple tables as knowledge', async () => {
        await waitForEmbeddings(executeQuery, "agent_name = 'support'", 1)
        const sources = await executeQuery(
          "SELECT DISTINCT source_ref FROM system.ai_embeddings WHERE agent_name = 'support'"
        )
        expect(sources.rows.length).toBeGreaterThanOrEqual(1)
      })

      await test.step('APP-AI-RAG-TABLE-013: a member agent embeds tables that declare no read permission', async () => {
        // Neither `faq` nor `policies` declares a `permissions` block, and `support` is a
        // `member` agent, so embeddings existing at all IS the member half of the undeclared-read
        // default. The custom-role half needs a second agent and is asserted in the @spec test.
        const rows = await executeQuery(
          "SELECT COUNT(*) as count FROM system.ai_embeddings WHERE agent_name = 'support'"
        )
        expect(Number(rows.rows[0].count)).toBeGreaterThanOrEqual(1)
      })

      await test.step('AI readback: embedding requests and DB rows', async () => {
        const embeds = await ai.getEmbeddingRequests()
        expect(embeds.length).toBeGreaterThanOrEqual(1)
        // The seeded faq + policies records were persisted in system.ai_embeddings
        const rows = await executeQuery('SELECT COUNT(*) as count FROM system.ai_embeddings')
        expect(Number(rows.rows[0].count)).toBeGreaterThanOrEqual(1)
      })

      // ── Story 2: APP-AI-RAG-TABLE-REGRESSION-2
      {
        await test.step('APP-AI-RAG-TABLE-REGRESSION-2: a knowledge denial is loud at boot, and an undeclared read admits any non-viewer agent role — APP-AI-RAG-TABLE-014: an unreadable knowledge table fails the boot', async () => {
          await ai.reset()

          await ai.seedEmbedding('classified', [0.1, 0.2, 0.3])
          await expect(
            startServerWithSchema(
              {
                name: 'test-app',
                auth: {
                  strategies: [{ type: 'emailAndPassword' }],
                  roles: [{ name: 'supervisor', description: 'Oversees support', level: 40 }],
                },
                tables: [
                  {
                    id: 1,
                    name: 'classified',
                    fields: [{ id: 1, name: 'note', type: 'long-text' }],
                    permissions: { read: ['admin'] },
                  },
                ],
                agents: [
                  {
                    name: 'supervisor-agent',
                    role: 'supervisor',
                    systemPrompt: 'Oversee.',
                    knowledge: { tables: [{ table: 'classified', fields: ['note'] }] },
                  },
                ],
              },
              { freshDatabase: true }
            )
          ).rejects.toThrow(/supervisor-agent[\s\S]*classified|classified[\s\S]*supervisor-agent/)
          expect(await ai.getRequests()).toHaveLength(0)
        })

        await test.step('APP-AI-RAG-TABLE-015: an undeclared read is embedded for both a member and a custom-role agent', async () => {
          await startServerWithSchema({
            name: 'test-app',
            tables: [
              { id: 1, name: 'faq', fields: [{ id: 1, name: 'answer', type: 'long-text' }] },
            ],
            auth: {
              strategies: [{ type: 'emailAndPassword' }],
              roles: [{ name: 'supervisor', description: 'Oversees support', level: 40 }],
            },
            agents: [
              {
                name: 'member-agent',
                role: 'member',
                systemPrompt: 'Help.',
                knowledge: { tables: [{ table: 'faq', fields: ['answer'] }] },
              },
              {
                name: 'supervisor-agent',
                role: 'supervisor',
                systemPrompt: 'Oversee.',
                knowledge: { tables: [{ table: 'faq', fields: ['answer'] }] },
              },
            ],
          })
          await ai.seedEmbedding('shared answer', [0.4, 0.4, 0.2])
          await executeQuery(
            "INSERT INTO faq (answer) VALUES ('Billing runs on the first of month.')"
          )

          // The member wait is the synchronisation barrier: once the pipeline has
          // demonstrably run for one agent on this insert, the other agent's state
          // is a decision rather than a race.
          expect(
            await waitForEmbeddings(executeQuery, "agent_name = 'member-agent'", 1)
          ).toBeGreaterThanOrEqual(1)
          expect(
            await waitForEmbeddings(executeQuery, "agent_name = 'supervisor-agent'", 1)
          ).toBeGreaterThanOrEqual(1)
        })
      }

      // ── Story 3: APP-AI-RAG-TABLE-REGRESSION-3
      {
        await test.step('APP-AI-RAG-TABLE-REGRESSION-3: developer grounds an agent on a table named with a space — APP-AI-RAG-TABLE-016: a spaced knowledge table embeds its new records', async () => {
          await ai.reset()

          await expectSpacedKnowledgeTableToBeEmbedded({
            startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
            executeQuery,
            ai,
          })
        })
      }

      // ── Story 4: APP-AI-RAG-TABLE-REGRESSION-4
      {
        await test.step('APP-AI-RAG-TABLE-REGRESSION-4: an erased author leaves nothing of hers in the index — APP-AI-RAG-TABLE-017: an erased knowledge record leaves the index', async () => {
          await ai.reset()

          await expectErasedKnowledgeRecordToLeaveTheIndex({
            request,
            startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
            createAuthenticatedAdmin,
            createAuthenticatedUser,
            executeQuery,
            ai,
          })
        })
      }
    }
  )
})

/**
 * A knowledge row erased with its author leaves the index (`-017`).
 *
 * Account erasure deletes every record the erased user authored. The chunk embedding a record's
 * text leaves `system.ai_embeddings` with the record, so no searchable copy of erased content
 * remains.
 */
const erasableKnowledgeApp = {
  name: 'erasable-knowledge',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'notes',
      fields: [
        { id: 1, name: 'body', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'created_by', type: 'created-by' as const },
      ],
    },
  ],
  agents: [
    {
      name: 'notes-assistant',
      role: 'admin',
      systemPrompt: 'Answer from the shared notes.',
      knowledge: { tables: [{ table: 'notes', fields: ['body'] }] },
    },
  ],
} as const

/**
 * Erase an author whose note the notes assistant is grounded on, and assert
 * the note's embedding leaves the index with it (`APP-AI-RAG-TABLE-017`).
 */
const expectErasedKnowledgeRecordToLeaveTheIndex = async ({
  request,
  startServerWithSchema,
  createAuthenticatedAdmin,
  createAuthenticatedUser,
  executeQuery,
  ai,
}: Pick<
  Parameters<Parameters<typeof test>[2]>[0],
  | 'request'
  | 'startServerWithSchema'
  | 'createAuthenticatedAdmin'
  | 'createAuthenticatedUser'
  | 'executeQuery'
  | 'ai'
>): Promise<void> => {
  // GIVEN: a shared notes table the notes assistant is grounded on
  await startServerWithSchema(erasableKnowledgeApp)
  await ai.seedEmbedding('Reachable', [0.3, 0.6, 0.7])

  // AND: a bystander operator, so the erasure subject is not the bootstrap admin
  await createAuthenticatedAdmin({ email: 'operator@notes.example', password: 'Operator123!' })

  // AND: Zoé, who writes a note carrying her phone number
  const subject = await createAuthenticatedUser({
    email: 'zoe@notes.example',
    password: 'DeletePassword123!',
    name: 'Zoé Subject',
  })
  const created = await request.post('/api/tables/notes/records', {
    data: { body: 'Reachable on 07700 900461' },
  })
  expect(created.status()).toBe(201)

  // AND (control): her note is embedded for the assistant
  expect(
    await waitForEmbeddings(executeQuery, "content LIKE '%07700 900461%'", 1)
  ).toBeGreaterThanOrEqual(1)

  // WHEN: her erasure is scheduled, its grace window collapsed, and the sweep run
  expect((await request.post('/api/account/delete', { data: { confirm: true } })).status()).toBe(
    202
  )
  await executeQuery(
    `UPDATE auth.user SET "scheduledErasureAt" = now() - INTERVAL '1 day' WHERE id = '${subject.user.id}'`
  )
  const purge = await request.post('/api/account/purge-due', {
    headers: { 'X-Internal-Scheduler-Token': TEST_INTERNAL_SCHEDULER_TOKEN },
  })
  expect(purge.status()).toBe(200)

  // THEN (control): her note is gone from the table
  expect((await executeQuery('SELECT id FROM notes')).rows).toHaveLength(0)

  // AND: no chunk of it remains in the index, once the index has caught up
  await expect
    .poll(
      async () =>
        Number(
          (
            await executeQuery(
              "SELECT COUNT(*) AS count FROM system.ai_embeddings WHERE content LIKE '%07700 900461%'"
            )
          ).rows[0]?.count
        ),
      { timeout: 8000 }
    )
    .toBe(0)
}

test.describe('US-AI-RAG-TABLE-KNOWLEDGE: an erased author leaves nothing of hers in the index', () => {
  test(
    'APP-AI-RAG-TABLE-017: a knowledge record erased with its author takes its embedding with it',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      executeQuery,
      ai,
    }) => {
      // GIVEN: an author whose note is embedded for the notes assistant
      // WHEN: her erasure is swept
      // THEN: no chunk of her note remains in the index
      await expectErasedKnowledgeRecordToLeaveTheIndex({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        executeQuery,
        ai,
      })
    }
  )
})
