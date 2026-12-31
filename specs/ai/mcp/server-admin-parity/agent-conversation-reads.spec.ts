/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  agentConversationDetailResponseSchema,
  agentConversationsListResponseSchema,
} from '@/domain/models/api/admin/agents/conversations'
import { agentsListResponseSchema } from '@/domain/models/api/admin/agents/list'
import { test, expect } from '@/specs/fixtures'
import { MCP_AUTH, asApiKey } from '@/specs/fixtures/mcp'
import {
  bootAdmin,
  callJson,
  expectAdminOffered,
  expectHiddenAndRefusedForLesserRoles,
  expectIndistinguishableNotFound,
  mintLesserKeys,
  readAuditOf,
} from './_helpers'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Agent Conversation Reads over MCP
 *
 * Source: docs/user-stories/as-developer/ai/mcp/server-admin-parity.md
 * Decision: DEC-292
 *
 *   crm_admin_agents_list               → GET /api/admin/agents                        (agent.list.queried)
 *   crm_admin_agent_conversations_list  → GET /api/admin/agents/:name/conversations    (agent.conversation.list.queried)
 *   crm_admin_agent_conversation_read   → GET /api/admin/agents/:name/conversations/:id (agent.conversation.detail.queried)
 *
 * The transcripts are seeded straight into `system.ai_conversations` and
 * `system.ai_messages`, the way the admin conversations specs seed them: a real
 * conversation needs a model, and only the read path is under test here.
 */

const AGENT_TOOLS = [
  'crm_admin_agents_list',
  'crm_admin_agent_read',
  'crm_admin_agent_conversations_list',
  'crm_admin_agent_conversation_read',
] as const

/** Two declared agents, and the `invoices` table every role sees (the positive control). */
const AGENTS_APP = {
  name: 'crm',
  auth: MCP_AUTH,
  tables: [
    {
      name: 'invoices',
      // Every signed-in role reads the invoices, so each is offered their tools.
      permissions: { read: ['admin', 'member', 'viewer'] },
      fields: [
        { id: 1, name: 'number', type: 'single-line-text', required: true },
        { id: 2, name: 'amount', type: 'decimal' },
      ],
    },
  ],
  agents: [
    {
      name: 'billing-assistant',
      role: 'member',
      systemPrompt: 'You answer questions about invoices.',
      tools: { tables: ['invoices'], actions: ['record.read'] },
    },
    {
      name: 'onboarding-guide',
      role: 'member',
      systemPrompt: 'You walk new customers through their first week.',
      tools: { tables: ['invoices'], actions: ['record.read'] },
    },
  ],
} as const

/**
 * Three conversations owned by `ownerId`: two with the billing assistant (the
 * older one two messages long) and one with the onboarding guide.
 */
const seedConversations = async (executeQuery: ExecuteQueryFn, ownerId: string): Promise<void> => {
  await executeQuery(
    `INSERT INTO system.ai_conversations (id, user_id, session_id, agent_name, title, created_at, updated_at)
     VALUES ('conv-q1-invoice', $1, 'sess-01', 'billing-assistant', 'Where is the Q1 invoice for Hartley and Sons?', '2026-09-01T09:00:00.000Z', '2026-09-01T09:05:00.000Z'),
            ('conv-vat-rate', $1, 'sess-02', 'billing-assistant', 'Which VAT rate applies to training days?', '2026-09-02T14:00:00.000Z', '2026-09-02T14:00:00.000Z'),
            ('conv-first-week', $1, 'sess-03', 'onboarding-guide', 'What should I set up first?', '2026-09-03T08:30:00.000Z', '2026-09-03T08:30:00.000Z')`,
    [ownerId]
  )
  await executeQuery(
    `INSERT INTO system.ai_messages (id, conversation_id, role, content, status, created_at)
     VALUES ('msg-q1-ask', 'conv-q1-invoice', 'user', 'Where is the Q1 invoice for Hartley and Sons?', 'complete', '2026-09-01T09:00:00.000Z'),
            ('msg-q1-answer', 'conv-q1-invoice', 'assistant', 'Invoice INV-2026-0112 was issued on 31 March and paid on 14 April.', 'complete', '2026-09-01T09:05:00.000Z'),
            ('msg-vat-ask', 'conv-vat-rate', 'user', 'Which VAT rate applies to training days?', 'complete', '2026-09-02T14:00:00.000Z'),
            ('msg-week-ask', 'conv-first-week', 'user', 'What should I set up first?', 'complete', '2026-09-03T08:30:00.000Z')`
  )
}

test.describe('US-AI-MCP-SERVER-ADMIN-PARITY-AGENTS: Agent conversation reads', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-MCP-ADMINP-AGENTS-001: an admin credential is offered the agent and agent conversation read tools, each read-only',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: the CRM with two agents and MCP on
      await startServerWithSchema(AGENTS_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })

      // WHEN: the admin credential lists its tools
      await mcpClient.connect('http', asApiKey(adminKey))
      const { tools } = await mcpClient.listTools()

      // THEN: every agent read is offered, each read-only, non-destructive, idempotent
      expectAdminOffered(mcpClient, tools, AGENT_TOOLS)
    }
  )

  test(
    'APP-AI-MCP-ADMINP-AGENTS-002: the agents list answers every declared agent and the one built-in system agent, in the agents list shape',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: two declared agents
      await startServerWithSchema(AGENTS_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin lists the agents
      const agents = decodeOrThrow(agentsListResponseSchema)(
        await callJson(mcpClient, 'crm_admin_agents_list')
      )

      // THEN: both declared agents are listed, neither marked as the system agent
      const declared = agents.items.filter((agent) => !agent.isSystem).map((agent) => agent.name)
      expect([...declared].sort()).toEqual(['billing-assistant', 'onboarding-guide'])

      // AND: exactly one item is the built-in system agent
      expect(agents.items.filter((agent) => agent.isSystem).map((agent) => agent.name)).toEqual([
        'system',
      ])
    }
  )

  test(
    'APP-AI-MCP-ADMINP-AGENTS-003: the conversations list answers one agent conversations newest first with their message counts, and narrows by a title word',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: two billing conversations and one onboarding conversation
      await startServerWithSchema(AGENTS_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminId, adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await seedConversations(executeQuery, adminId)
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin lists the billing assistant conversations
      const billing = decodeOrThrow(agentConversationsListResponseSchema)(
        await callJson(mcpClient, 'crm_admin_agent_conversations_list', {
          name: 'billing-assistant',
        })
      )

      // THEN: its two conversations only, newest activity first, each with its message count
      expect(billing.items.map((item) => [item.id, item.messageCount])).toEqual([
        ['conv-vat-rate', 1],
        ['conv-q1-invoice', 2],
      ])
      expect(billing.nextCursor).toBeNull()

      // WHEN: the admin narrows the same list by a word of one title
      const vat = decodeOrThrow(agentConversationsListResponseSchema)(
        await callJson(mcpClient, 'crm_admin_agent_conversations_list', {
          name: 'billing-assistant',
          q: 'VAT',
        })
      )

      // THEN: only that conversation, with the applied term echoed back
      expect(vat.items.map((item) => item.id)).toEqual(['conv-vat-rate'])
      expect(vat.appliedQuery).toBe('VAT')
    }
  )

  test(
    'APP-AI-MCP-ADMINP-AGENTS-004: reading one conversation answers its header and every message in order, in the conversation detail shape',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: the two-message Q1 invoice conversation
      await startServerWithSchema(AGENTS_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminId, adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await seedConversations(executeQuery, adminId)
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin reads it
      const thread = decodeOrThrow(agentConversationDetailResponseSchema)(
        await callJson(mcpClient, 'crm_admin_agent_conversation_read', {
          name: 'billing-assistant',
          id: 'conv-q1-invoice',
        })
      )

      // THEN: the header names it, and the two messages come in the order they were sent
      expect(thread.conversation.id).toBe('conv-q1-invoice')
      expect(thread.conversation.title).toBe('Where is the Q1 invoice for Hartley and Sons?')
      expect(thread.messages.map((message) => [message.role, message.content])).toEqual([
        ['user', 'Where is the Q1 invoice for Hartley and Sons?'],
        ['assistant', 'Invoice INV-2026-0112 was issued on 31 March and paid on 14 April.'],
      ])
    }
  )

  test(
    'APP-AI-MCP-ADMINP-AGENTS-005: an unknown agent, a malformed one and a conversation of another agent get the same not-found error and no detail event',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: real conversations exist, so "not found" is not an empty store
      await startServerWithSchema(AGENTS_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminId, adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await seedConversations(executeQuery, adminId)
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin lists the conversations of an agent no config declares, then of a malformed name
      const unknownAgent = await mcpClient.callToolRaw('crm_admin_agent_conversations_list', {
        name: 'payroll-assistant',
      })
      const malformedAgent = await mcpClient.callToolRaw('crm_admin_agent_conversations_list', {
        name: '../../auth/user',
      })

      // THEN: both are the same not-found error
      expectIndistinguishableNotFound(unknownAgent, malformedAgent)

      // WHEN: the admin reads an onboarding conversation through the billing assistant,
      // then a conversation id nobody has
      const crossAgent = await mcpClient.callToolRaw('crm_admin_agent_conversation_read', {
        name: 'billing-assistant',
        id: 'conv-first-week',
      })
      const unknownThread = await mcpClient.callToolRaw('crm_admin_agent_conversation_read', {
        name: 'billing-assistant',
        id: 'conv-does-not-exist',
      })

      // THEN: the conversation of another agent is indistinguishable from one that does not exist
      expectIndistinguishableNotFound(unknownThread, crossAgent)
      expect(JSON.stringify(crossAgent)).not.toContain('What should I set up first?')

      // AND: no conversation detail event was written for any of them
      const audit = await readAuditOf(page.request, adminId)
      expect(audit.filter((entry) => entry.action === 'agent.conversation.detail.queried')).toEqual(
        []
      )
    }
  )

  test(
    'APP-AI-MCP-ADMINP-AGENTS-006: member and viewer credentials are not offered the agent reads and are refused by name without a transcript in the answer',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: seeded transcripts, member and viewer keys, then the admin
      await startServerWithSchema(AGENTS_APP, { env: { MCP_ENABLED: 'true' } })
      const keys = await mintLesserKeys({
        createAuthenticatedMember,
        createAuthenticatedViewer,
        createApiKey,
      })
      const { adminId } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await seedConversations(executeQuery, adminId)

      // WHEN: each lesser credential lists its tools and calls every agent read by name
      // THEN: none is offered, every call is refused, and no refusal carries a message
      await expectHiddenAndRefusedForLesserRoles(mcpClient, keys, {
        calls: [
          ['crm_admin_agents_list', {}],
          ['crm_admin_agent_conversations_list', { name: 'billing-assistant' }],
          [
            'crm_admin_agent_conversation_read',
            { name: 'billing-assistant', id: 'conv-q1-invoice' },
          ],
        ],
        positiveControl: 'crm_invoices_list',
        secrets: ['INV-2026-0112', 'Hartley and Sons', 'conv-vat-rate'],
      })

      // AND: no read was recorded
      expect(await readAuditOf(page.request, adminId)).toEqual([])
    }
  )

  test(
    'APP-AI-MCP-ADMINP-AGENTS-007: each agent read writes the event its endpoint writes, over MCP, naming what was read',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: seeded transcripts and the admin connected
      await startServerWithSchema(AGENTS_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminId, adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await seedConversations(executeQuery, adminId)
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin lists the agents, lists one agent conversations and reads one thread
      await mcpClient.callTool('crm_admin_agents_list', {})
      await mcpClient.callTool('crm_admin_agent_conversations_list', { name: 'billing-assistant' })
      await mcpClient.callTool('crm_admin_agent_conversation_read', {
        name: 'billing-assistant',
        id: 'conv-q1-invoice',
      })

      // THEN: three events, one per read, each the action its endpoint writes,
      // naming the agent or the conversation read, stamped as an MCP read
      const audit = await readAuditOf(page.request, adminId)
      expect(
        audit
          .map((entry) => [entry.action, entry.resource.type, entry.resource.id, entry.transport])
          .sort()
      ).toEqual([
        ['agent.conversation.detail.queried', 'agent', 'conv-q1-invoice', 'mcp'],
        ['agent.conversation.list.queried', 'agent', 'billing-assistant', 'mcp'],
        ['agent.list.queried', 'agent', 'system', 'mcp'],
      ])
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-MCP-ADMINP-AGENTS-REGRESSION: an admin reads what an agent was asked over MCP while member and viewer credentials see none of it',
    { tag: ['@regression', '@domain:ai'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: seeded transcripts, member and viewer keys, then the admin
      await startServerWithSchema(AGENTS_APP, { env: { MCP_ENABLED: 'true' } })
      const keys = await mintLesserKeys({
        createAuthenticatedMember,
        createAuthenticatedViewer,
        createApiKey,
      })
      const { adminId, adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await seedConversations(executeQuery, adminId)

      await test.step('APP-AI-MCP-ADMINP-AGENTS-006: member and viewer credentials are not offered the agent reads and are refused by name', async () => {
        await expectHiddenAndRefusedForLesserRoles(mcpClient, keys, {
          calls: [
            ['crm_admin_agents_list', {}],
            [
              'crm_admin_agent_conversation_read',
              { name: 'billing-assistant', id: 'conv-q1-invoice' },
            ],
          ],
          positiveControl: 'crm_invoices_list',
          secrets: ['INV-2026-0112'],
        })
      })

      await mcpClient.connect('http', asApiKey(adminKey))

      await test.step('APP-AI-MCP-ADMINP-AGENTS-001: an admin credential is offered the agent and agent conversation read tools', async () => {
        const { tools } = await mcpClient.listTools()
        expectAdminOffered(mcpClient, tools, AGENT_TOOLS)
      })

      await test.step('APP-AI-MCP-ADMINP-AGENTS-002: the agents list answers every declared agent and the built-in system agent', async () => {
        const agents = decodeOrThrow(agentsListResponseSchema)(
          await callJson(mcpClient, 'crm_admin_agents_list')
        )
        expect(agents.items.map((agent) => agent.name)).toEqual(
          expect.arrayContaining(['billing-assistant', 'onboarding-guide', 'system'])
        )
      })

      await test.step('APP-AI-MCP-ADMINP-AGENTS-003: the conversations list answers one agent conversations newest first', async () => {
        const billing = decodeOrThrow(agentConversationsListResponseSchema)(
          await callJson(mcpClient, 'crm_admin_agent_conversations_list', {
            name: 'billing-assistant',
          })
        )
        expect(billing.items.map((item) => item.id)).toEqual(['conv-vat-rate', 'conv-q1-invoice'])
      })

      await test.step('APP-AI-MCP-ADMINP-AGENTS-004: reading one conversation answers every message in order', async () => {
        const thread = decodeOrThrow(agentConversationDetailResponseSchema)(
          await callJson(mcpClient, 'crm_admin_agent_conversation_read', {
            name: 'billing-assistant',
            id: 'conv-q1-invoice',
          })
        )
        expect(thread.messages.map((message) => message.role)).toEqual(['user', 'assistant'])
      })

      await test.step('APP-AI-MCP-ADMINP-AGENTS-005: a conversation of another agent gets the same not-found error as an unknown one', async () => {
        expectIndistinguishableNotFound(
          await mcpClient.callToolRaw('crm_admin_agent_conversation_read', {
            name: 'billing-assistant',
            id: 'conv-does-not-exist',
          }),
          await mcpClient.callToolRaw('crm_admin_agent_conversation_read', {
            name: 'billing-assistant',
            id: 'conv-first-week',
          })
        )
      })

      await test.step('APP-AI-MCP-ADMINP-AGENTS-007: each agent read writes the event its endpoint writes, over MCP', async () => {
        const audit = await readAuditOf(page.request, adminId)
        expect(audit.map((entry) => [entry.action, entry.transport]).sort()).toEqual([
          ['agent.conversation.detail.queried', 'mcp'],
          ['agent.conversation.list.queried', 'mcp'],
          ['agent.list.queried', 'mcp'],
        ])
      })
    }
  )
})
