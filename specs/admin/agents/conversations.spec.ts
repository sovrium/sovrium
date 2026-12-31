/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for the **Agents Conversations** admin read endpoint family:
 *
 *   - GET /api/admin/agents/:name/conversations      — cursor-paginated list
 *   - GET /api/admin/agents/:name/conversations/:id  — message transcript
 *
 * The ChatGPT-style conversation-history viewer that backs the admin dashboard's
 * `/_admin/conversations` page. Reads the durable AI memory store
 * (`system.ai_conversations` + `system.ai_messages`) CROSS-USER and
 * AGENT-SCOPED by the `agent_name` column.
 *
 * Source story: docs/user-stories/as-business-admin/admin/agents/conversations.md
 * Schemas:
 *   - Response — src/domain/models/api/admin/agents/conversations.ts
 *   - Shared cursor — src/domain/models/api/cursor-pagination.ts
 *   - Audit emit — src/domain/models/api/admin/audit-log/action-catalog.ts
 *     (`agent.conversation.list.queried` / `agent.conversation.detail.queried`)
 *
 * RBAC (ADR-012, reused by every admin read): admin / operator may
 * read; member + unauthenticated → 404 (anti-enumeration — never
 * 401/403).
 *
 * **Seeding**: conversations are written DIRECTLY via `executeQuery` raw SQL into
 * `system.ai_conversations` / `system.ai_messages` with `agent_name` stamped
 * (the generic `/api/ai/chat` path does NOT stamp an agent). `user_id` is a
 * NOT-NULL FK to the auth user table, so each seeded conversation references a
 * real user created via the auth fixtures.
 */

import { decodeOrThrow, decodeSafe } from '@/domain/kernel/config-parsing/decode'
import {
  agentConversationsListResponseSchema,
  agentConversationDetailResponseSchema,
} from '@/domain/models/api/admin/agents/conversations'
import { saveConsoleLanguage } from '@/specs/admin/console/_helpers'
import { test, expect } from '@/specs/fixtures'
import type { Locator, Page } from '@playwright/test'

// Stays on the spawned server: its regression fails in-process (accounts or sessions across its re-boots diverge from the spawned server).

/**
 * An app that declares the agent the conversation endpoints scope by, so the
 * `:name` segment passes the `hasAgent` anti-enum gate. A second declared agent
 * exists so the cross-agent isolation specs have a sibling whose conversations
 * must NOT leak.
 */
const AGENTS_APP = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    { id: 1, name: 'tickets', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
  ],
  agents: [
    {
      name: 'support-assistant',
      role: 'member',
      systemPrompt: 'You are the support assistant.',
      tools: { tables: ['tickets'], actions: ['record.read'] },
    },
    {
      name: 'project-helper',
      role: 'member',
      systemPrompt: 'You are the project helper.',
      tools: { tables: ['tickets'], actions: ['record.read'] },
    },
  ],
} as const

const ADMIN = {
  email: 'admin@example.com',
  password: 'AdminPass123!',
  name: 'Conversations Admin',
} as const

/** `admin.agents.blurbSystem`, English and French, verbatim from the console catalogs. */
const SYSTEM_AGENT_BLURB_EN =
  'Sovrium’s own assistant for this app: it reads your config and records to answer questions about them, and never changes them.'
const SYSTEM_AGENT_BLURB_FR =
  'L’assistant de Sovrium pour cette app : il lit ta config et tes enregistrements pour répondre aux questions, sans jamais les modifier.'

/**
 * The orienting sentence under the page's `h1` — which names the agent the
 * page is about, not the section.
 */
const headingBlurb = (page: Page): Locator =>
  page.getByRole('heading', { level: 1 }).locator('xpath=following-sibling::p[1]')

test.describe('US-ADMIN-AGENTS-CONVERSATIONS: browse an agent’s conversation history', () => {
  test(
    'APP-ADMIN-AGENTS-CONV-001: admin receives 200 with the canonical conversation list (newest-first, with messageCount)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, executeQuery }) => {
      // GIVEN: an app declaring `support-assistant`, an admin bootstrapped, and
      // two seeded conversations for that agent (each with messages) so the list
      // has deterministic rows whose shape + ordering + messageCount we assert.
      await startServerWithSchema(AGENTS_APP, { adminBootstrap: ADMIN })
      const owner = await signUp({
        email: 'customer@example.com',
        password: 'CustomerPass123!',
        name: 'Customer One',
      })

      // Older conversation (updated earlier) — two messages.
      await executeQuery(
        `INSERT INTO system.ai_conversations (id, user_id, session_id, agent_name, title, created_at, updated_at)
         VALUES ($1, $2, $3, 'support-assistant', $4, $5, $6)`,
        [
          'conv-001',
          owner.user.id,
          'sess-001',
          'Where is my Q1 invoice?',
          '2026-03-01T09:00:00.000Z',
          '2026-03-01T09:05:00.000Z',
        ]
      )
      await executeQuery(
        `INSERT INTO system.ai_messages (id, conversation_id, role, content, status, created_at)
         VALUES ('m-001a', 'conv-001', 'user', 'Where is my Q1 invoice?', 'complete', '2026-03-01T09:00:00.000Z'),
                ('m-001b', 'conv-001', 'assistant', 'It was issued on March 1st.', 'complete', '2026-03-01T09:05:00.000Z')`
      )

      // Newer conversation (updated later) — three messages.
      await executeQuery(
        `INSERT INTO system.ai_conversations (id, user_id, session_id, agent_name, title, created_at, updated_at)
         VALUES ($1, $2, $3, 'support-assistant', $4, $5, $6)`,
        [
          'conv-002',
          owner.user.id,
          'sess-002',
          'Help me draft a request',
          '2026-03-10T14:00:00.000Z',
          '2026-03-10T14:30:00.000Z',
        ]
      )
      await executeQuery(
        `INSERT INTO system.ai_messages (id, conversation_id, role, content, status, created_at)
         VALUES ('m-002a', 'conv-002', 'user', 'Help me draft a request', 'complete', '2026-03-10T14:00:00.000Z'),
                ('m-002b', 'conv-002', 'assistant', 'Which project is it for?', 'complete', '2026-03-10T14:10:00.000Z'),
                ('m-002c', 'conv-002', 'user', 'The website redesign.', 'complete', '2026-03-10T14:30:00.000Z')`
      )

      // WHEN: the admin lists the agent's conversations
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const response = await page.request.get('/api/admin/agents/support-assistant/conversations')

      // THEN: 200 with a body that parses cleanly against the canonical
      // cursor-paginated list schema.
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(agentConversationsListResponseSchema)(await response.json())

      // AND: both seeded conversations surface, NEWEST-FIRST (conv-002 before
      // conv-001 by lastActivityAt), each with its message count.
      expect(parsed.items.length).toBeGreaterThanOrEqual(2)
      const ids = parsed.items.map((c) => c.id)
      expect(ids.indexOf('conv-002')).toBeLessThan(ids.indexOf('conv-001'))

      const newest = parsed.items.find((c) => c.id === 'conv-002')!
      expect(newest.title).toBe('Help me draft a request')
      expect(newest.sessionId).toBe('sess-002')
      expect(newest.messageCount).toBe(3)
      // lastActivityAt is a round-trippable ISO 8601 timestamp.
      expect(new Date(newest.lastActivityAt).toISOString()).toBe(newest.lastActivityAt)

      const oldest = parsed.items.find((c) => c.id === 'conv-001')!
      expect(oldest.messageCount).toBe(2)

      // AND: lastActivityAt is monotonically non-increasing across the page.
      const stamps = parsed.items.map((c) => new Date(c.lastActivityAt).getTime())
      for (let i = 1; i < stamps.length; i++) {
        expect(stamps[i]!).toBeLessThanOrEqual(stamps[i - 1]!)
      }
    }
  )

  test(
    'APP-ADMIN-AGENTS-CONV-002: cursor pagination walks the conversation list end-to-end',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, executeQuery }) => {
      // GIVEN: FOUR conversations for the agent so ?limit=2 forces a genuine
      // multi-page walk (not a degenerate single-page case).
      await startServerWithSchema(AGENTS_APP, { adminBootstrap: ADMIN })
      const owner = await signUp({
        email: 'customer@example.com',
        password: 'CustomerPass123!',
        name: 'Customer One',
      })

      for (let i = 1; i <= 4; i++) {
        const stamp = `2026-03-0${i}T10:00:00.000Z`
        await executeQuery(
          `INSERT INTO system.ai_conversations (id, user_id, session_id, agent_name, title, created_at, updated_at)
           VALUES ($1, $2, $3, 'support-assistant', $4, $5, $5)`,
          [`page-conv-${i}`, owner.user.id, `page-sess-${i}`, `Thread ${i}`, stamp]
        )
        await executeQuery(
          `INSERT INTO system.ai_messages (id, conversation_id, role, content, status, created_at)
           VALUES ($1, $2, 'user', $3, 'complete', $4)`,
          [`page-msg-${i}`, `page-conv-${i}`, `Thread ${i} message`, stamp]
        )
      }

      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin requests the first page with limit=2
      const firstPage = await page.request.get(
        '/api/admin/agents/support-assistant/conversations?limit=2'
      )
      expect(firstPage.status()).toBe(200)
      const firstParsed = decodeOrThrow(agentConversationsListResponseSchema)(
        await firstPage.json()
      )

      // THEN: exactly two items and a non-null cursor (four total ⇒ page two exists).
      expect(firstParsed.items).toHaveLength(2)
      expect(firstParsed.nextCursor).not.toBeNull()

      // AND: passing the cursor back returns the next page with DISTINCT ids.
      const secondPage = await page.request.get(
        `/api/admin/agents/support-assistant/conversations?limit=2&cursor=${encodeURIComponent(firstParsed.nextCursor!)}`
      )
      expect(secondPage.status()).toBe(200)
      const secondParsed = decodeOrThrow(agentConversationsListResponseSchema)(
        await secondPage.json()
      )
      expect(secondParsed.items.length).toBeGreaterThanOrEqual(1)

      const firstIds = new Set(firstParsed.items.map((c) => c.id))
      for (const item of secondParsed.items) {
        expect(firstIds.has(item.id)).toBe(false)
      }
    }
  )

  test(
    'APP-ADMIN-AGENTS-CONV-003: the from/to date window filters the list by lastActivityAt',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, executeQuery }) => {
      // GIVEN: three conversations spread across distinct months so a date
      // window cleanly includes one and excludes the others.
      await startServerWithSchema(AGENTS_APP, { adminBootstrap: ADMIN })
      const owner = await signUp({
        email: 'customer@example.com',
        password: 'CustomerPass123!',
        name: 'Customer One',
      })

      const rows = [
        { id: 'jan-conv', stamp: '2026-01-15T10:00:00.000Z' },
        { id: 'mar-conv', stamp: '2026-03-15T10:00:00.000Z' },
        { id: 'may-conv', stamp: '2026-05-15T10:00:00.000Z' },
      ]
      for (const r of rows) {
        await executeQuery(
          `INSERT INTO system.ai_conversations (id, user_id, session_id, agent_name, title, created_at, updated_at)
           VALUES ($1, $2, $3, 'support-assistant', $4, $5, $5)`,
          [r.id, owner.user.id, `sess-${r.id}`, `Conv ${r.id}`, r.stamp]
        )
        await executeQuery(
          `INSERT INTO system.ai_messages (id, conversation_id, role, content, status, created_at)
           VALUES ($1, $2, 'user', 'msg', 'complete', $3)`,
          [`msg-${r.id}`, r.id, r.stamp]
        )
      }

      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin windows the list to March only
      const windowed = await page.request.get(
        '/api/admin/agents/support-assistant/conversations?from=2026-03-01T00:00:00.000Z&to=2026-03-31T23:59:59.000Z'
      )
      expect(windowed.status()).toBe(200)
      const parsed = decodeOrThrow(agentConversationsListResponseSchema)(await windowed.json())

      // THEN: only the March conversation is returned; Jan + May are excluded.
      const ids = parsed.items.map((c) => c.id)
      expect(ids).toContain('mar-conv')
      expect(ids).not.toContain('jan-conv')
      expect(ids).not.toContain('may-conv')
    }
  )

  test(
    'APP-ADMIN-AGENTS-CONV-004: the list is cross-user but agent-scoped (operator sees every user, only this agent)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, executeQuery }) => {
      // GIVEN: conversations from TWO different users for `support-assistant`,
      // plus one conversation for the sibling `project-helper` that must NOT
      // leak into the support-assistant list.
      await startServerWithSchema(AGENTS_APP, { adminBootstrap: ADMIN })
      const alice = await signUp({
        email: 'alice@example.com',
        password: 'AlicePass123!',
        name: 'Alice',
      })
      const bob = await signUp({ email: 'bob@example.com', password: 'BobPass123!', name: 'Bob' })

      await executeQuery(
        `INSERT INTO system.ai_conversations (id, user_id, session_id, agent_name, title, created_at, updated_at)
         VALUES ('alice-conv', $1, 'sess-alice', 'support-assistant', 'Alice thread', $3, $3),
                ('bob-conv', $2, 'sess-bob', 'support-assistant', 'Bob thread', $4, $4),
                ('helper-conv', $1, 'sess-helper', 'project-helper', 'Helper thread', $5, $5)`,
        [
          alice.user.id,
          bob.user.id,
          '2026-03-01T10:00:00.000Z',
          '2026-03-02T10:00:00.000Z',
          '2026-03-03T10:00:00.000Z',
        ]
      )

      // WHEN: the admin lists support-assistant's conversations
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const response = await page.request.get('/api/admin/agents/support-assistant/conversations')
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(agentConversationsListResponseSchema)(await response.json())
      const ids = parsed.items.map((c) => c.id)

      // THEN: BOTH users' conversations surface (cross-user operator view) —
      // the list is not scoped to the calling admin's own conversations.
      expect(ids).toContain('alice-conv')
      expect(ids).toContain('bob-conv')

      // AND: the sibling agent's conversation does NOT leak (agent-scoped by
      // the `agent_name` column).
      expect(ids).not.toContain('helper-conv')
    }
  )

  test(
    'APP-ADMIN-AGENTS-CONV-005: detail returns the conversation header + messages ordered chronologically with full message shape',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, executeQuery }) => {
      // GIVEN: one conversation with a user turn, an assistant turn (with model +
      // tokenCount), and a tool turn (with a toolCalls payload + incomplete
      // status) so the detail asserts every message field + the chronological
      // ordering.
      await startServerWithSchema(AGENTS_APP, { adminBootstrap: ADMIN })
      const owner = await signUp({
        email: 'customer@example.com',
        password: 'CustomerPass123!',
        name: 'Customer One',
      })

      await executeQuery(
        `INSERT INTO system.ai_conversations (id, user_id, session_id, agent_name, title, created_at, updated_at)
         VALUES ('detail-conv', $1, 'sess-detail', 'support-assistant', 'Open invoices', $2, $3)`,
        [owner.user.id, '2026-03-05T08:00:00.000Z', '2026-03-05T08:10:00.000Z']
      )
      // Inserted out of chronological order on purpose — the endpoint must
      // re-order by created_at ascending.
      await executeQuery(
        `INSERT INTO system.ai_messages
           (id, conversation_id, role, content, status, model, token_count, tool_calls, created_at)
         VALUES
           ('d-msg-3', 'detail-conv', 'assistant', 'You have 2 open invoices.', 'complete', 'gpt-4o', 57, NULL, '2026-03-05T08:10:00.000Z'),
           ('d-msg-1', 'detail-conv', 'user', 'List my open invoices', 'complete', NULL, NULL, NULL, '2026-03-05T08:00:00.000Z'),
           ('d-msg-2', 'detail-conv', 'tool', '', 'incomplete', NULL, NULL, $1, '2026-03-05T08:05:00.000Z')`,
        [JSON.stringify([{ name: 'query_invoices', args: { status: 'open' } }])]
      )

      // WHEN: the admin reads the conversation detail
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const response = await page.request.get(
        '/api/admin/agents/support-assistant/conversations/detail-conv'
      )

      // THEN: 200 with a body that parses against the canonical detail schema.
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(agentConversationDetailResponseSchema)(await response.json())

      // AND: the conversation header echoes id/title/sessionId/timestamps.
      expect(parsed.conversation.id).toBe('detail-conv')
      expect(parsed.conversation.title).toBe('Open invoices')
      expect(parsed.conversation.sessionId).toBe('sess-detail')

      // AND: messages are ordered chronologically (user → tool → assistant).
      expect(parsed.messages.map((m) => m.id)).toEqual(['d-msg-1', 'd-msg-2', 'd-msg-3'])
      expect(parsed.messages.map((m) => m.role)).toEqual(['user', 'tool', 'assistant'])

      // AND: each message carries its full shape — model/tokenCount on the
      // assistant turn, the tool-call payload + incomplete status on the tool
      // turn, nulls on the user turn.
      const userMsg = parsed.messages[0]!
      expect(userMsg.model).toBeNull()
      expect(userMsg.tokenCount).toBeNull()

      const toolMsg = parsed.messages[1]!
      expect(toolMsg.status).toBe('incomplete')
      expect(toolMsg.toolCalls).not.toBeNull()

      const assistantMsg = parsed.messages[2]!
      expect(assistantMsg.model).toBe('gpt-4o')
      expect(assistantMsg.tokenCount).toBe(57)
    }
  )

  test(
    'APP-ADMIN-AGENTS-CONV-006: an unknown agent name returns 404 (anti-enumeration)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an app whose declared agents do NOT include `ghost-agent`.
      await startServerWithSchema(AGENTS_APP, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin lists conversations for an undeclared agent
      const listResp = await page.request.get('/api/admin/agents/ghost-agent/conversations')
      // THEN: 404 — an unknown agent is not an enumerable resource (hasAgent gate).
      expect(listResp.status()).toBe(404)

      // AND: the detail endpoint for an undeclared agent is also 404.
      const detailResp = await page.request.get(
        '/api/admin/agents/ghost-agent/conversations/whatever'
      )
      expect(detailResp.status()).toBe(404)
    }
  )

  test(
    'APP-ADMIN-AGENTS-CONV-007: a conversation id belonging to a DIFFERENT agent returns 404',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, executeQuery }) => {
      // GIVEN: a conversation that belongs to `project-helper`, read via the
      // `support-assistant` path. The agent exists (so the hasAgent gate passes)
      // but the conversation is not THIS agent's — the detail handler must 404,
      // not serve another agent's transcript.
      await startServerWithSchema(AGENTS_APP, { adminBootstrap: ADMIN })
      const owner = await signUp({
        email: 'customer@example.com',
        password: 'CustomerPass123!',
        name: 'Customer One',
      })
      await executeQuery(
        `INSERT INTO system.ai_conversations (id, user_id, session_id, agent_name, title, created_at, updated_at)
         VALUES ('helper-only-conv', $1, 'sess-helper', 'project-helper', 'Helper-only thread', $2, $2)`,
        [owner.user.id, '2026-03-01T10:00:00.000Z']
      )
      await executeQuery(
        `INSERT INTO system.ai_messages (id, conversation_id, role, content, status, created_at)
         VALUES ('helper-msg', 'helper-only-conv', 'user', 'secret', 'complete', '2026-03-01T10:00:00.000Z')`
      )

      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin tries to read project-helper's conversation via the
      // support-assistant path
      const crossResp = await page.request.get(
        '/api/admin/agents/support-assistant/conversations/helper-only-conv'
      )
      // THEN: 404 — agent ownership is enforced (the conversation is not
      // support-assistant's).
      expect(crossResp.status()).toBe(404)

      // AND: an entirely non-existent conversation id is also 404.
      const missingResp = await page.request.get(
        '/api/admin/agents/support-assistant/conversations/does-not-exist'
      )
      expect(missingResp.status()).toBe(404)
    }
  )

  test(
    'APP-ADMIN-AGENTS-CONV-008: unauthenticated and member callers receive 404 (not 401/403)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signOut, createAuthenticatedMember }) => {
      // GIVEN: a running Sovrium app declaring the agent. Both reject paths are
      // exercised in one test — anti-enumeration applies identically to
      // unauthenticated callers and to signed-in non-admin tiers.
      await startServerWithSchema(AGENTS_APP, { adminBootstrap: ADMIN })

      // Defensive sign-out: a session may carry over from a previous test in the
      // same Playwright worker.
      await signOut()

      // WHEN: an unauthenticated caller hits the list endpoint
      const anonResp = await page.request.get('/api/admin/agents/support-assistant/conversations')
      // THEN: 404 — anti-enum (S1, keystone §6.4) forbids 401/403.
      expect(anonResp.status()).toBe(404)

      // AND: a signed-in `member` (the default app role) hits the same route
      await createAuthenticatedMember({
        email: 'member@example.com',
        password: 'MemberPass123!',
        name: 'App Member',
      })
      const memberResp = await page.request.get('/api/admin/agents/support-assistant/conversations')
      // THEN: 404 again — non-admin tiers receive 404, never 403.
      expect(memberResp.status()).toBe(404)
    }
  )

  test(
    'APP-ADMIN-AGENTS-CONV-009: list + detail each emit exactly ONE audit row with resource.type === "agent"',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, adminSetRole, executeQuery }) => {
      // GIVEN: an admin bootstraps + promotes a fresh operator (the dedicated
      // operator keeps the actorId filter on the audit-log query unambiguous),
      // plus one seeded conversation to read.
      await startServerWithSchema(AGENTS_APP, { adminBootstrap: ADMIN })
      const owner = await signUp({
        email: 'customer@example.com',
        password: 'CustomerPass123!',
        name: 'Customer One',
      })
      const opAuth = await signUp({
        email: 'conv-op@example.com',
        password: 'OperatorPass123!',
        name: 'Conversations Operator',
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await adminSetRole(opAuth.user.id, 'operator')

      await executeQuery(
        `INSERT INTO system.ai_conversations (id, user_id, session_id, agent_name, title, created_at, updated_at)
         VALUES ('audit-conv', $1, 'sess-audit', 'support-assistant', 'Audit thread', $2, $2)`,
        [owner.user.id, '2026-03-01T10:00:00.000Z']
      )
      await executeQuery(
        `INSERT INTO system.ai_messages (id, conversation_id, role, content, status, created_at)
         VALUES ('audit-msg', 'audit-conv', 'user', 'hello', 'complete', '2026-03-01T10:00:00.000Z')`
      )

      // WHEN: the operator lists then reads a conversation
      await signIn({ email: 'conv-op@example.com', password: 'OperatorPass123!' })
      const listResp = await page.request.get('/api/admin/agents/support-assistant/conversations')
      expect(listResp.status()).toBe(200)
      const detailResp = await page.request.get(
        '/api/admin/agents/support-assistant/conversations/audit-conv'
      )
      expect(detailResp.status()).toBe(200)

      // AND: the operator queries the audit log filtered by their actorId
      const auditResp = await page.request.get(
        `/api/admin/audit-log?actorId=${encodeURIComponent(opAuth.user.id)}&resourceType=agent`
      )
      expect(auditResp.status()).toBe(200)
      const auditBody = (await auditResp.json()) as {
        items: Array<{
          action: string
          actor: { id: string | null; type: string; role: string }
          resource: { type: string; id: string }
          severity: string
          result: string
        }>
      }

      // THEN: the API itself honoured `?resourceType=agent` — every row it
      // returned is an `agent` row. Asserted on the API's OWN item set BEFORE
      // any JS narrowing below, so an ignored filter fails here rather than
      // being silently absorbed by the `.filter()` calls that follow.
      expect([...new Set(auditBody.items.map((e) => e.resource.type))]).toEqual(['agent'])

      // AND: exactly ONE list-queried row + exactly ONE detail-queried row
      // (one emit per call — log-storm prevention), both keyed on the singular
      // `agent` resource type.
      const listEmits = auditBody.items.filter(
        (e) => e.action === 'agent.conversation.list.queried' && e.actor.id === opAuth.user.id
      )
      const detailEmits = auditBody.items.filter(
        (e) => e.action === 'agent.conversation.detail.queried' && e.actor.id === opAuth.user.id
      )
      expect(listEmits).toHaveLength(1)
      expect(detailEmits).toHaveLength(1)

      for (const emit of [...listEmits, ...detailEmits]) {
        expect(emit.actor.type).toBe('user')
        expect(emit.actor.role).toBe('operator')
        expect(emit.resource.type).toBe('agent') // NOT 'agent.conversation'
        expect(emit.severity).toBe('info')
        expect(emit.result).toBe('success')
      }
    }
  )

  // ───────────────────────────────────────────────────────────────────────
  // START A NEW CONVERSATION from the Conversations page.
  //
  // Capability: from the (possibly empty) Conversations viewer for ONE agent
  // (`/_admin/conversations/{name}`), an operator opens a chat composer, sends a
  // message, sees the transcript (user turn + agent reply), and the new conversation
  // then appears in the left list.
  //
  // PERSISTENCE: the per-agent chat endpoint `POST /api/agents/:name/chat` (mounted by
  // `ai/mcp-status-routes.ts`) persists each turn to the SAME store the admin
  // conversation list reads — `system.ai_conversations` / `system.ai_messages`, stamped
  // with `agent_name` (`rememberChatTurn` → `persistChatTurn` → `recordTurn` →
  // `ensureConversation`). A conversation held there is therefore listed here with no
  // endpoint of its own.
  //
  // Two layers below:
  //   • CONV-010 / CONV-011 hold the persistence contract: a chat round-trip becomes a
  //     listed conversation.
  //   • CONV-012 / CONV-013 hold the viewer's side: it is a record and starts no
  //     conversation; a thread held through the agent's chat is listed on the next
  //     visit.
  //
  // Each "new conversation" MUST carry a FRESH unique `sessionId`: the store
  // upserts conversation rows by `(userId, sessionId)`, so a fixed sessionId
  // collapses every send into ONE row. CONV-011 pins this requirement.
  // ───────────────────────────────────────────────────────────────────────

  test(
    'APP-ADMIN-AGENTS-CONV-010: starting a conversation (chat round-trip) creates a listed conversation with both turns',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: an app declaring `support-assistant` with NO seeded conversations
      // (the empty starting state), the AI mock seeded with a deterministic reply, and
      // an authenticated admin (the operator who will start the conversation from the
      // dashboard).
      await startServerWithSchema(AGENTS_APP)
      await createAuthenticatedAdmin(ADMIN)
      await ai.seedResponse('invoice', 'Your Q1 invoice was issued on March 1st.')

      // The list is empty before any conversation is started.
      const before = await page.request.get('/api/admin/agents/support-assistant/conversations')
      expect(before.status()).toBe(200)
      const beforeParsed = decodeOrThrow(agentConversationsListResponseSchema)(await before.json())
      expect(beforeParsed.items).toHaveLength(0)

      // WHEN: the operator sends a first message to the agent (a fresh sessionId
      // mints a NEW conversation — this is what the composer does on "New
      // conversation"). The existing per-agent chat endpoint persists the turn.
      const chat = await page.request.post('/api/agents/support-assistant/chat', {
        data: { message: 'Where is my Q1 invoice?', sessionId: 'new-conv-010' },
      })
      expect(chat.status()).toBe(200)
      const chatBody = (await chat.json()) as { reply?: string }
      expect(typeof chatBody.reply).toBe('string')
      expect(chatBody.reply!.length).toBeGreaterThan(0)

      // THEN: the new conversation now surfaces in the agent's conversation list,
      // titled from the first user message, carrying its sessionId and a
      // messageCount of 2 (the user turn + the agent reply).
      const after = await page.request.get('/api/admin/agents/support-assistant/conversations')
      expect(after.status()).toBe(200)
      const afterParsed = decodeOrThrow(agentConversationsListResponseSchema)(await after.json())
      expect(afterParsed.items).toHaveLength(1)
      const created = afterParsed.items[0]!
      expect(created.sessionId).toBe('new-conv-010')
      expect(created.title).toBe('Where is my Q1 invoice?')
      expect(created.messageCount).toBe(2)

      // AND: the transcript is readable via the detail endpoint — user turn first,
      // then the agent's reply.
      const detail = await page.request.get(
        `/api/admin/agents/support-assistant/conversations/${encodeURIComponent(created.id)}`
      )
      expect(detail.status()).toBe(200)
      const detailParsed = decodeOrThrow(agentConversationDetailResponseSchema)(await detail.json())
      expect(detailParsed.messages.map((m) => m.role)).toEqual(['user', 'assistant'])
      expect(detailParsed.messages[0]!.content).toBe('Where is my Q1 invoice?')
      expect(detailParsed.messages[1]!.content).toContain('March 1st')
    }
  )

  test(
    'APP-ADMIN-AGENTS-CONV-011: each new conversation uses a distinct sessionId, yielding distinct listed rows',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: an app declaring `support-assistant` + an authenticated admin. The
      // store upserts conversations by `(userId, sessionId)`, so the composer must
      // mint a FRESH sessionId per "New conversation" or every send collapses
      // into one thread. This test pins that contract at the persistence layer.
      await startServerWithSchema(AGENTS_APP)
      await createAuthenticatedAdmin(ADMIN)
      await ai.seedResponse('topic', 'Acknowledged.')

      // WHEN: the operator starts TWO separate conversations — two DISTINCT
      // sessionIds (what a correct "New conversation" mints each time).
      const first = await page.request.post('/api/agents/support-assistant/chat', {
        data: { message: 'First topic please', sessionId: 'new-conv-011-a' },
      })
      expect(first.status()).toBe(200)
      const second = await page.request.post('/api/agents/support-assistant/chat', {
        data: { message: 'Second topic please', sessionId: 'new-conv-011-b' },
      })
      expect(second.status()).toBe(200)

      // THEN: the list shows TWO distinct conversations (not one collapsed thread),
      // each titled from its own first message with its own sessionId.
      const list = await page.request.get('/api/admin/agents/support-assistant/conversations')
      expect(list.status()).toBe(200)
      const parsed = decodeOrThrow(agentConversationsListResponseSchema)(await list.json())
      expect(parsed.items).toHaveLength(2)
      const sessionIds = parsed.items.map((c) => c.sessionId).sort()
      expect(sessionIds).toEqual(['new-conv-011-a', 'new-conv-011-b'])
      // Distinct conversation ids — genuinely two rows, not the same row twice.
      expect(new Set(parsed.items.map((c) => c.id)).size).toBe(2)
    }
  )

  // ─── `-012` / `-013`: THE VIEWER IS A RECORD
  //
  // The Conversations page is the record of what users said, so it offers no composer
  // and no agent picker: an operator with a question asks the console's assistant, and
  // the viewer reads. A conversation held anywhere else still reaches the list —
  // `-010`/`-011` pin the store it reads.
  test(
    'APP-ADMIN-AGENTS-CONV-012: the Conversations page for one agent is a record of what users said — no New conversation, no agent picker, no message box',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: `support-assistant`'s own Conversations page, with one
      // conversation a customer held through the agent's chat
      await startServerWithSchema(AGENTS_APP)
      await createAuthenticatedAdmin(ADMIN)
      await ai.seedResponse('invoice', 'Your Q1 invoice was issued on March 1st.')
      const chat = await page.request.post('/api/agents/support-assistant/chat', {
        data: { message: 'Where is my Q1 invoice?', sessionId: 'record-conv-012' },
      })
      expect(chat.status()).toBe(200)

      // WHEN: the admin opens the agent's Conversations page
      await page.goto('/_admin/conversations/support-assistant')
      const list = page.getByRole('region', { name: 'Conversations' })
      await expect(list.getByRole('button', { name: /Where is my Q1 invoice/ })).toBeVisible()

      // THEN: nothing on the page starts a conversation — no trigger, no agent
      // picker, no message box
      await expect(page.getByRole('button', { name: 'New conversation' })).toHaveCount(0)
      await expect(page.getByRole('combobox', { name: 'Agent' })).toHaveCount(0)
      await expect(page.getByRole('textbox', { name: 'Message the agent' })).toHaveCount(0)
      // From the medium breakpoint up the newest thread opens with the page
      // (VIEWER-014, DEC-701 point 6), so no idle prompt stands in for it.
      await expect(list.getByRole('button', { name: /Where is my Q1 invoice/ })).toHaveAttribute(
        'aria-current',
        'true'
      )

      // WHEN: the admin opens the listed conversation
      await list.getByRole('button', { name: /Where is my Q1 invoice/ }).click()

      // THEN: its transcript reads, and still no box offers a reply
      const thread = page.getByRole('region', { name: 'Conversation', exact: true })
      await expect(thread.getByText('Where is my Q1 invoice?').last()).toBeVisible()
      await expect(thread).toContainText('March 1st')
      await expect(page.getByRole('textbox', { name: 'Message the agent' })).toHaveCount(0)
    }
  )

  test(
    'APP-ADMIN-AGENTS-CONV-013: a conversation held with the agent outside the console appears in its list the next time the page is opened, and opens on its transcript',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: `support-assistant`'s Conversations page open on an empty list
      await startServerWithSchema(AGENTS_APP)
      await createAuthenticatedAdmin(ADMIN)
      await ai.seedResponse('draft', 'Which project is the request for?')
      await page.goto('/_admin/conversations/support-assistant')
      const list = page.getByRole('region', { name: 'Conversations' })
      await expect(list.getByRole('button', { name: /Help me draft a request/ })).toHaveCount(0)

      // WHEN: someone talks to the agent through its chat, away from the console
      const chat = await page.request.post('/api/agents/support-assistant/chat', {
        data: { message: 'Help me draft a request', sessionId: 'elsewhere-conv-013' },
      })
      expect(chat.status()).toBe(200)

      // AND: the admin opens the page again
      await page.goto('/_admin/conversations/support-assistant')

      // THEN: the conversation is listed, titled from its first message
      const row = list.getByRole('button', { name: /Help me draft a request/ })
      await expect(row).toBeVisible()

      // AND: it opens on its transcript
      await row.click()
      await expect(
        page.getByRole('region', { name: 'Conversation', exact: true }).getByText('Which project')
      ).toBeVisible()
    }
  )

  test(
    'APP-ADMIN-AGENTS-CONV-REGRESSION: operator starts a conversation then browses an agent’s history — start, list, window, read a transcript, and find the audit entries',
    { tag: ['@regression', '@domain:admin'] },
    async ({
      page,
      startServerWithSchema,
      signIn,
      signUp,
      adminSetRole,
      executeQuery,
      ai,
      signOut,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      test.setTimeout(90_000)

      // Consolidated workflow for the Agents Conversations endpoint family:
      // operator STARTS a conversation (chat round-trip → listed conversation),
      // then signs in as a promoted operator and lists an agent's conversations
      // (cross-user, agent-scoped, newest-first), windows by date, walks a cursor
      // page, opens a transcript, then verifies the two audit emits.
      //
      // Coverage map — this regression exercises every LIVE @spec test in this file:
      //   APP-ADMIN-AGENTS-CONV-001 (200 canonical list newest-first + messageCount) — list-read step
      //   APP-ADMIN-AGENTS-CONV-002 (cursor pagination round-trip) — the ?limit=2 cursor-walk step
      //   APP-ADMIN-AGENTS-CONV-003 (from/to date window) — the windowed-list step
      //   APP-ADMIN-AGENTS-CONV-004 (cross-user, agent-scoped) — both users surface; sibling agent excluded in the list step
      //   APP-ADMIN-AGENTS-CONV-005 (detail header + chronological messages) — the transcript-read step
      //   APP-ADMIN-AGENTS-CONV-006 (unknown agent 404) — asserted by the dedicated @spec
      //   APP-ADMIN-AGENTS-CONV-007 (cross-agent conversation 404) — asserted by the dedicated @spec
      //   APP-ADMIN-AGENTS-CONV-008 (unauth + member 404 anti-enum) — asserted by the dedicated @spec
      //   APP-ADMIN-AGENTS-CONV-009 (one audit emit per call, resource.type='agent') — the audit-log lookup step
      //   APP-ADMIN-AGENTS-CONV-010 (start a conversation → listed with both turns) — the start-a-conversation step
      //   APP-ADMIN-AGENTS-CONV-011 (distinct sessionId → distinct rows) — the start-a-conversation step (the started thread is its own row)
      //   APP-ADMIN-AGENTS-CONV-029 / -030 / -031 (whose conversation it is: owner named, ?userId narrowing, the Person select in the viewer) — the three owner steps at the end of this test
      //   APP-ADMIN-AGENTS-CONV-032 … -035 (the thread's person, ?period, ?format=csv, the stored tool calls) — the steps after the owner steps; -035 reboots on the listing app
      // APP-ADMIN-AGENTS-CONV-012 / APP-ADMIN-AGENTS-CONV-013 (the viewer as a
      // record, and a thread held elsewhere listed) stay out of THIS regression, which asserts the API
      // contract (list / window / cursor / transcript / audit) over a seeded
      // store. They need the opposite fixture — an EMPTY store — so they are
      // walked by the split sibling -REGRESSION-4 at the end of this file,
      // alongside CONV-020.
      let opUserId = ''

      await test.step('GIVEN: admin bootstraps + operator promoted + multi-user, multi-agent conversations seeded', async () => {
        await startServerWithSchema(AGENTS_APP, { adminBootstrap: ADMIN })
        const alice = await signUp({
          email: 'alice@example.com',
          password: 'AlicePass123!',
          name: 'Alice',
        })
        const bob = await signUp({ email: 'bob@example.com', password: 'BobPass123!', name: 'Bob' })
        const opAuth = await signUp({
          email: 'regression-conv-op@example.com',
          password: 'OperatorPass123!',
          name: 'Regression Conversations Operator',
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await adminSetRole(opAuth.user.id, 'operator')
        opUserId = opAuth.user.id

        // Four support-assistant conversations across two users + months, plus a
        // project-helper conversation that must NOT leak.
        await executeQuery(
          `INSERT INTO system.ai_conversations (id, user_id, session_id, agent_name, title, created_at, updated_at)
           VALUES ('r-jan', $1, 'r-sess-jan', 'support-assistant', 'Jan thread', '2026-01-10T10:00:00.000Z', '2026-01-10T10:00:00.000Z'),
                  ('r-mar-a', $1, 'r-sess-mar-a', 'support-assistant', 'Mar A thread', '2026-03-05T10:00:00.000Z', '2026-03-05T10:00:00.000Z'),
                  ('r-mar-b', $2, 'r-sess-mar-b', 'support-assistant', 'Mar B thread', '2026-03-20T10:00:00.000Z', '2026-03-20T10:00:00.000Z'),
                  ('r-may', $2, 'r-sess-may', 'support-assistant', 'May thread', '2026-05-10T10:00:00.000Z', '2026-05-10T10:00:00.000Z'),
                  ('r-helper', $1, 'r-sess-helper', 'project-helper', 'Helper thread', '2026-03-15T10:00:00.000Z', '2026-03-15T10:00:00.000Z')`,
          [alice.user.id, bob.user.id]
        )
        await executeQuery(
          `INSERT INTO system.ai_messages (id, conversation_id, role, content, status, model, token_count, created_at)
           VALUES ('r-mar-a-1', 'r-mar-a', 'user', 'Question about my project', 'complete', NULL, NULL, '2026-03-05T10:00:00.000Z'),
                  ('r-mar-a-2', 'r-mar-a', 'assistant', 'Here is the status.', 'complete', 'gpt-4o', 33, '2026-03-05T10:01:00.000Z')`
        )
      })

      await test.step('APP-ADMIN-AGENTS-CONV-010 + APP-ADMIN-AGENTS-CONV-011: the still-signed-in admin starts TWO conversations — each persists as its own listed row under its own sessionId, not one collapsed thread', async () => {
        // The admin from the GIVEN step is still signed in. Starting a conversation
        // posts to the EXISTING per-agent chat endpoint with a fresh sessionId; the
        // turn persists to the same store the admin list reads (no new endpoint).
        await ai.seedResponse('newest invoice', 'Issued today.')
        const chat = await page.request.post('/api/agents/support-assistant/chat', {
          data: { message: 'Where is my newest invoice?', sessionId: 'r-started-now' },
        })
        expect(chat.status()).toBe(200)

        // The started conversation is now in the list — a distinct row titled from
        // its first message, with both turns. The newest by lastActivityAt.
        const list = await page.request.get('/api/admin/agents/support-assistant/conversations')
        expect(list.status()).toBe(200)
        const parsed = decodeOrThrow(agentConversationsListResponseSchema)(await list.json())
        const started = parsed.items.find((c) => c.sessionId === 'r-started-now')
        expect(started).toBeDefined()
        expect(started!.title).toBe('Where is my newest invoice?')
        expect(started!.messageCount).toBe(2)

        // APP-ADMIN-AGENTS-CONV-011: the store upserts by (userId, sessionId),
        // so a second send under a FRESH sessionId — what "New conversation"
        // mints each time — has to yield a SECOND row rather than folding into
        // the first.
        await ai.seedResponse('second topic', 'Acknowledged.')
        const secondChat = await page.request.post('/api/agents/support-assistant/chat', {
          data: { message: 'A second topic entirely', sessionId: 'r-started-again' },
        })
        expect(secondChat.status()).toBe(200)

        const afterSecond = decodeOrThrow(agentConversationsListResponseSchema)(
          await (await page.request.get('/api/admin/agents/support-assistant/conversations')).json()
        )
        const bothStarted = afterSecond.items.filter(
          (c) => c.sessionId !== null && ['r-started-now', 'r-started-again'].includes(c.sessionId)
        )
        expect(bothStarted).toHaveLength(2)
        expect(new Set(bothStarted.map((c) => c.id)).size).toBe(2)
        expect(bothStarted.map((c) => c.title).sort()).toEqual(
          ['A second topic entirely', 'Where is my newest invoice?'].sort()
        )
      })

      await test.step('WHEN: operator lists support-assistant conversations — cross-user, agent-scoped, newest-first (APP-ADMIN-AGENTS-CONV-001 + APP-ADMIN-AGENTS-CONV-004)', async () => {
        await signIn({ email: 'regression-conv-op@example.com', password: 'OperatorPass123!' })
        const response = await page.request.get('/api/admin/agents/support-assistant/conversations')
        expect(response.status()).toBe(200)
        const parsed = decodeOrThrow(agentConversationsListResponseSchema)(await response.json())
        const ids = parsed.items.map((c) => c.id)

        // Both users' conversations surface; the sibling agent's does not.
        expect(ids).toContain('r-mar-a')
        expect(ids).toContain('r-mar-b')
        expect(ids).not.toContain('r-helper')

        // Newest-first by lastActivityAt (r-may is the most recent).
        const stamps = parsed.items.map((c) => new Date(c.lastActivityAt).getTime())
        for (let i = 1; i < stamps.length; i++) {
          expect(stamps[i]!).toBeLessThanOrEqual(stamps[i - 1]!)
        }
      })

      await test.step('AND: a March date window narrows the list to the March threads (APP-ADMIN-AGENTS-CONV-003)', async () => {
        const windowed = await page.request.get(
          '/api/admin/agents/support-assistant/conversations?from=2026-03-01T00:00:00.000Z&to=2026-03-31T23:59:59.000Z'
        )
        expect(windowed.status()).toBe(200)
        const parsed = decodeOrThrow(agentConversationsListResponseSchema)(await windowed.json())
        const ids = parsed.items.map((c) => c.id)
        expect(ids).toContain('r-mar-a')
        expect(ids).toContain('r-mar-b')
        expect(ids).not.toContain('r-jan')
        expect(ids).not.toContain('r-may')
      })

      await test.step('AND: a ?limit=2 cursor walk returns distinct ids across pages (APP-ADMIN-AGENTS-CONV-002)', async () => {
        const firstPage = await page.request.get(
          '/api/admin/agents/support-assistant/conversations?limit=2'
        )
        expect(firstPage.status()).toBe(200)
        const firstParsed = decodeOrThrow(agentConversationsListResponseSchema)(
          await firstPage.json()
        )
        expect(firstParsed.items).toHaveLength(2)
        expect(firstParsed.nextCursor).not.toBeNull()

        const secondPage = await page.request.get(
          `/api/admin/agents/support-assistant/conversations?limit=2&cursor=${encodeURIComponent(firstParsed.nextCursor!)}`
        )
        expect(secondPage.status()).toBe(200)
        const secondParsed = decodeOrThrow(agentConversationsListResponseSchema)(
          await secondPage.json()
        )
        const firstIds = new Set(firstParsed.items.map((c) => c.id))
        for (const item of secondParsed.items) {
          expect(firstIds.has(item.id)).toBe(false)
        }
      })

      await test.step('AND: opening a transcript returns the header + chronologically-ordered messages (APP-ADMIN-AGENTS-CONV-005)', async () => {
        const detail = await page.request.get(
          '/api/admin/agents/support-assistant/conversations/r-mar-a'
        )
        expect(detail.status()).toBe(200)
        const parsed = decodeOrThrow(agentConversationDetailResponseSchema)(await detail.json())
        expect(parsed.conversation.id).toBe('r-mar-a')
        expect(parsed.messages.map((m) => m.id)).toEqual(['r-mar-a-1', 'r-mar-a-2'])
        expect(parsed.messages[0]!.role).toBe('user')
        expect(parsed.messages[1]!.model).toBe('gpt-4o')
      })

      await test.step('APP-ADMIN-AGENTS-CONV-009: the list and the detail each emit exactly ONE audit row per call, with resource.type === "agent"', async () => {
        const auditResp = await page.request.get(
          `/api/admin/audit-log?actorId=${encodeURIComponent(opUserId)}&resourceType=agent`
        )
        expect(auditResp.status()).toBe(200)
        const auditBody = (await auditResp.json()) as {
          items: Array<{
            action: string
            actor: { id: string | null; role: string }
            resource: { type: string; id: string }
            severity: string
            result: string
          }>
        }
        // The API itself honoured `?resourceType=agent` — asserted on its own
        // item set before the `.find()` calls narrow anything in JS.
        expect([...new Set(auditBody.items.map((e) => e.resource.type))]).toEqual(['agent'])

        const listEmit = auditBody.items.find(
          (e) => e.action === 'agent.conversation.list.queried' && e.actor.id === opUserId
        )
        const detailEmit = auditBody.items.find(
          (e) => e.action === 'agent.conversation.detail.queried' && e.actor.id === opUserId
        )
        expect(listEmit).toBeDefined()
        expect(detailEmit).toBeDefined()
        expect(listEmit!.resource.type).toBe('agent')
        expect(detailEmit!.resource.type).toBe('agent')
        expect(listEmit!.actor.role).toBe('operator')

        // ONE row per CALL, not one per conversation in the page. Stated as a
        // delta around a single extra list call, because the operator has
        // already made several above and an absolute count would be measuring
        // this step's position in the file.
        const countListEmits = async (): Promise<number> => {
          const resp = await page.request.get(
            `/api/admin/audit-log?actorId=${encodeURIComponent(opUserId)}&action=agent.conversation.list.queried&limit=100`
          )
          expect(resp.status()).toBe(200)
          const parsed = (await resp.json()) as { items: ReadonlyArray<unknown> }
          return parsed.items.length
        }
        const before = await countListEmits()
        expect(
          (await page.request.get('/api/admin/agents/support-assistant/conversations')).status()
        ).toBe(200)
        expect(await countListEmits()).toBe(before + 1)
      })

      await test.step('APP-ADMIN-AGENTS-CONV-006: an agent name the app does not declare is 404, not an empty conversation list', async () => {
        const unknown = await page.request.get('/api/admin/agents/no-such-agent/conversations')
        expect(unknown.status()).toBe(404)
      })

      await test.step('APP-ADMIN-AGENTS-CONV-007: a conversation id belonging to a DIFFERENT agent is 404 under this agent', async () => {
        // `r-helper` is a real conversation — it just belongs to
        // `project-helper`. Reading it under `support-assistant` must refuse
        // rather than serve another agent's transcript.
        const crossAgent = await page.request.get(
          '/api/admin/agents/support-assistant/conversations/r-helper'
        )
        expect(crossAgent.status()).toBe(404)

        // Positive control: the same URL under the right agent DOES resolve, so
        // the 404 above is the agent scope refusing rather than the id being
        // unreadable.
        const ownAgent = await page.request.get(
          '/api/admin/agents/project-helper/conversations/r-helper'
        )
        expect(ownAgent.status()).toBe(200)
      })

      await test.step('APP-ADMIN-AGENTS-CONV-008: a plain member AND a signed-out caller both get 404 — never 403 or 401', async () => {
        // Runs last: these end the operator session the steps above depend on.
        await createAuthenticatedMember({
          email: 'regression-conv-member@example.com',
          password: 'MemberPass123!',
          name: 'Regression Conversations Member',
        })
        expect(
          (await page.request.get('/api/admin/agents/support-assistant/conversations')).status()
        ).toBe(404)

        await signOut()
        expect(
          (await page.request.get('/api/admin/agents/support-assistant/conversations')).status()
        ).toBe(404)
      })

      // ── Story: APP-ADMIN-AGENTS-CONV-REGRESSION-2 ──
      {
        const get = async (query: string) =>
          decodeOrThrow(agentConversationsListResponseSchema)(
            await (
              await page.request.get(`/api/admin/agents/support-assistant/conversations${query}`)
            ).json()
          )

        await test.step('APP-ADMIN-AGENTS-CONV-REGRESSION-2: an operator finds a thread buried past the viewer window, narrows it by date, and is refused when not an admin', async () => {
          // GIVEN: 220 conversations for one agent — the needle oldest, so it sits
          // outside the 200-row window the viewer loads — plus a March `budget`
          // cluster for the window test and a sibling agent holding a same-titled
          // thread that must not leak.
          await startServerWithSchema(AGENTS_APP, { freshDatabase: true, adminBootstrap: ADMIN })
          const owner = await signUp({
            email: 'customer@example.com',
            password: 'CustomerPass123!',
            name: 'Customer One',
          })

          await executeQuery(
            seedConversations(
              owner.user.id,
              'support-assistant',
              [
                {
                  id: 'conv-needle',
                  title: 'Escalation about the Reykjavik contract',
                  session: 'sess-needle',
                },
                ...Array.from({ length: 219 }, (_, index) => ({
                  id: `conv-bulk-${String(index).padStart(3, '0')}`,
                  title: `Routine question ${index}`,
                  session: `sess-bulk-${index}`,
                })),
              ],
              '2026-01-01T00:00:00.000Z'
            )
          )
          await executeQuery(
            seedConversations(
              owner.user.id,
              'support-assistant',
              Array.from({ length: 6 }, (_, index) => ({
                id: `conv-mar-b-${index}`,
                title: `Budget review ${index}`,
                session: `sess-mar-b-${index}`,
              })),
              '2026-03-05T00:00:00.000Z'
            )
          )
          await executeQuery(
            seedConversations(
              owner.user.id,
              'project-helper',
              [
                {
                  id: 'conv-project',
                  title: 'Escalation about the Reykjavik contract',
                  session: 'p',
                },
                // A second thread on the sibling agent. Both rows exist to make the
                // isolation step below decisive: one shares the search term exactly,
                // the other matches nothing, and NEITHER may appear on
                // `support-assistant`'s page — searched or not.
                { id: 'conv-project-misc', title: 'Sprint planning note', session: 'p-misc' },
              ],
              '2026-04-01T00:00:00.000Z'
            )
          )
          await signIn({ email: ADMIN.email, password: ADMIN.password })
        })

        await test.step('APP-ADMIN-AGENTS-CONV-014: a thread past the 200-row window is found', async () => {
          const window200 = await get('?limit=200')
          expect(window200.items.some((c) => c.id === 'conv-needle')).toBe(false)
          expect((await get('?q=Reykjavik&limit=200')).items.map((c) => c.id)).toEqual([
            'conv-needle',
          ])
        })

        await test.step('APP-ADMIN-AGENTS-CONV-015: sessionId matches too; an absent term yields nothing', async () => {
          expect((await get('?q=sess-mar-b-2')).items.map((c) => c.id)).toEqual(['conv-mar-b-2'])
          expect((await get('?q=zzz-absent')).items).toEqual([])
        })

        await test.step('APP-ADMIN-AGENTS-CONV-016: search composes with the date window and the cursor', async () => {
          const first = await get('?q=budget&from=2026-03-01T00:00:00.000Z&limit=4')
          expect(first.items).toHaveLength(4)
          expect(first.nextCursor).not.toBeNull()
          const second = await get(
            `?q=budget&from=2026-03-01T00:00:00.000Z&limit=4&cursor=${encodeURIComponent(first.nextCursor!)}`
          )
          expect(second.items).toHaveLength(2)
          expect(second.nextCursor).toBeNull()
        })

        await test.step('APP-ADMIN-AGENTS-CONV-017: search stays agent-scoped and echoes the term', async () => {
          const scoped = await get('?q=reykjavik')
          expect(scoped.items.map((c) => c.id)).toEqual(['conv-needle'])
          expect(scoped.appliedQuery).toBe('reykjavik')
        })

        // The surface half of the same workflow, on the SAME 227-conversation
        // fixture: the operator now uses the box rather than the query string.
        //
        // APP-ADMIN-AGENTS-CONV-020 (the empty state on a store with no
        // conversation at all) genuinely cannot be expressed HERE — this
        // regression exists precisely because the store is full. It opens the
        // split sibling -REGRESSION-4 instead, which starts empty on purpose.
        await test.step('APP-ADMIN-AGENTS-CONV-019 + APP-ADMIN-AGENTS-CONV-021: a dead-end term reports no match by name, not an empty store, and Reset undoes it', async () => {
          await page.goto('/_admin/conversations/support-assistant')
          const list = page.getByRole('region', { name: 'Conversations' })
          const box = list.getByRole('searchbox', { name: 'Search conversations' })
          await expect(list.getByRole('button', { name: /Routine question 218/ })).toBeVisible()

          await box.fill('zzz-absent')
          const noMatch = list.getByRole('region', { name: 'No results' })
          await expect(noMatch).toContainText('No conversation matches “zzz-absent”')
          await expect(list.getByRole('region', { name: 'No conversations yet' })).toHaveCount(0)

          await list.getByRole('button', { name: 'Reset' }).click()
          await expect(box).toHaveValue('')
          await expect(list.getByRole('button', { name: /Routine question 218/ })).toBeVisible()
        })

        await test.step('APP-ADMIN-AGENTS-CONV-022 + APP-ADMIN-AGENTS-CONV-023: the box reaches past the viewer window and stays inside the agent in the URL', async () => {
          const list = page.getByRole('region', { name: 'Conversations' })
          // Still on `support-assistant`. TWO agents hold a Reykjavik thread and
          // NEITHER is reachable before typing: this agent's copy is the oldest of
          // 225 and therefore outside the 200-row window the viewer loads, and the
          // sibling's copy is on another agent's page entirely.
          await expect(list.getByRole('button', { name: /Reykjavik/ })).toHaveCount(0)

          await list.getByRole('searchbox', { name: 'Search conversations' }).fill('Reykjavik')

          // Exactly ONE surfaces — found past the window (CONV-022), and only this
          // agent's (CONV-023). Two would mean the sibling leaked; zero would mean
          // the search never reached the server.
          await expect(list.getByRole('button', { name: /Reykjavik/ })).toHaveCount(1)
          await expect(
            list.getByRole('button', { name: /Escalation about the Reykjavik contract/ })
          ).toBeVisible()

          // And nothing that fails to match survives: not this agent's own bulk
          // rows (the term really narrowed), nor the sibling's non-matching row
          // (the page really is scoped).
          await expect(list.getByRole('button', { name: /Routine question/ })).toHaveCount(0)
          await expect(list.getByRole('button', { name: /Sprint planning note/ })).toHaveCount(0)

          // The sibling's identically-titled thread is reachable on its OWN page,
          // so the single count above is scoping and not a dropped row.
          await page.goto('/_admin/conversations/project-helper')
          const siblingList = page.getByRole('region', { name: 'Conversations' })
          await expect(
            siblingList.getByRole('button', { name: /Escalation about the Reykjavik contract/ })
          ).toBeVisible()
        })

        // Last step: it re-authenticates as a member, so it must not precede the
        // admin reads above.
        await test.step('APP-ADMIN-AGENTS-CONV-018: over-length is 400; a non-admin gets 404', async () => {
          const tooLong = await page.request.get(
            `/api/admin/agents/support-assistant/conversations?q=${'x'.repeat(201)}`
          )
          expect(tooLong.status()).toBe(400)
          await signUp({
            email: 'member@example.com',
            password: 'MemberPass123!',
            name: 'App Member',
          })
          await signIn({ email: 'member@example.com', password: 'MemberPass123!' })
          const asMember = await page.request.get(
            '/api/admin/agents/support-assistant/conversations?q=Reykjavik'
          )
          expect(asMember.status()).toBe(404)
        })
      }

      // ── Story: APP-ADMIN-AGENTS-CONV-REGRESSION-3 ──
      {
        await test.step('APP-ADMIN-AGENTS-CONV-REGRESSION-3: an operator opens Conversations, reads an unclaimed thread under the System Agent, switches to a declared agent, and sees neither list carry the other’s threads', async () => {
          await startServerWithSchema(AGENTS_APP, { freshDatabase: true, adminBootstrap: ADMIN })
          const owner = await signUp({
            email: 'customer@example.com',
            password: 'CustomerPass123!',
            name: 'Customer One',
          })
          await executeQuery(
            `INSERT INTO system.ai_conversations (id, user_id, session_id, agent_name, title, created_at, updated_at)
         VALUES ('conv-null', $1, 'sess-unclaimed', NULL, 'Unclaimed thread', $2, $2),
                ('conv-sup', $1, 'sess-support', 'support-assistant', 'Support thread', $2, $2)`,
            [owner.user.id, '2026-03-01T09:00:00.000Z']
          )
          await signIn({ email: ADMIN.email, password: ADMIN.password })
        })

        await test.step('Setup: the bare destination lands on the first declared agent, then the operator opens the System Agent', async () => {
          // The app before the engine: the agents index lists the declared
          // agents first and the built-in System Agent last, so the bare
          // destination opens on the app's own agent.
          await page.goto('/_admin/conversations')
          await expect(page).toHaveURL(/\/_admin\/conversations\/support-assistant$/)
          await page.goto('/_admin/conversations/system')
          await expect(page).toHaveURL(/\/_admin\/conversations\/system$/)
        })

        await test.step('APP-ADMIN-AGENTS-CONV-028: the System Agent page describes itself as the built-in agent', async () => {
          await expect(headingBlurb(page)).toHaveText(SYSTEM_AGENT_BLURB_EN)
        })

        await test.step('APP-ADMIN-AGENTS-CONV-024: the System Agent shows the unclaimed thread', async () => {
          const list = page.getByRole('region', { name: 'Conversations', exact: true })
          await expect(list.getByText('Unclaimed thread')).toBeVisible()
          await expect(list.getByText('Support thread')).toHaveCount(0)
        })

        await test.step('APP-ADMIN-AGENTS-CONV-025: switching agent switches the list, with no bleed', async () => {
          await page.goto('/_admin/conversations/support-assistant')
          const list = page.getByRole('region', { name: 'Conversations', exact: true })
          await expect(list.getByText('Support thread')).toBeVisible()
          await expect(list.getByText('Unclaimed thread')).toHaveCount(0)
        })

        await test.step('APP-ADMIN-AGENTS-CONV-026: a cross-agent conversation id is a 404', async () => {
          const crossed = await page.request.get(
            '/api/admin/agents/support-assistant/conversations/conv-null'
          )
          expect(crossed.status()).toBe(404)
        })

        await test.step('APP-ADMIN-AGENTS-CONV-027: an app declaring no agents has no Conversations destination, not even for the System Agent', async () => {
          await startServerWithSchema(
            {
              name: 'test-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              tables: [
                {
                  id: 1,
                  name: 'tickets',
                  fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
                },
              ],
            },
            { freshDatabase: true, adminBootstrap: ADMIN }
          )
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          expect((await page.goto('/_admin/conversations'))?.status()).toBe(404)
          expect((await page.goto('/_admin/conversations/system'))?.status()).toBe(404)
          expect((await page.goto('/_admin/users'))?.status()).toBe(200)
          await expect(page.getByTestId('data-nav-conversations')).toHaveCount(0)
        })
      }

      // ── Story: APP-ADMIN-AGENTS-CONV-REGRESSION-4 ──
      {
        await test.step("APP-ADMIN-AGENTS-CONV-REGRESSION-4: an operator opens an empty Conversations page, finds a thread held through the agent's chat listed on the next visit, and is offered no way to start one", async () => {
          await startServerWithSchema(AGENTS_APP, { freshDatabase: true })
          await createAuthenticatedAdmin(ADMIN)
          await ai.seedResponse('invoice', 'Your Q1 invoice was issued on March 1st.')
        })

        await test.step('APP-ADMIN-AGENTS-CONV-020: with no conversation at all and nothing typed, the empty state stands', async () => {
          await page.goto('/_admin/conversations')
          const list = page.getByRole('region', { name: 'Conversations' })
          const empty = list.getByRole('region', { name: 'No conversations yet' })
          await expect(empty).toBeVisible()
          await expect(empty).toContainText(
            'Conversations appear here once a user talks to this agent'
          )
          // No search answer is claimed — nothing was searched for. This keeps the
          // empty state and the no-match state apart.
          await expect(list.getByRole('region', { name: 'No results' })).toHaveCount(0)
        })

        await test.step("APP-ADMIN-AGENTS-CONV-013: a conversation held through the agent's chat, away from the console, is listed on the next visit and opens on its transcript", async () => {
          // Addressed PER AGENT rather than through the bare
          // `/_admin/conversations`, so the list under test is named: the row
          // is created under `support-assistant`.
          await page.goto('/_admin/conversations/support-assistant')
          const list = page.getByRole('region', { name: 'Conversations' })
          await expect(list.getByRole('button', { name: /Where is my Q1 invoice/ })).toHaveCount(0)
          const chat = await page.request.post('/api/agents/support-assistant/chat', {
            data: { message: 'Where is my Q1 invoice?', sessionId: 'record-conv-regression-4' },
          })
          expect(chat.status()).toBe(200)
          await page.goto('/_admin/conversations/support-assistant')
          await expect(list.getByRole('button', { name: /Where is my Q1 invoice/ })).toBeVisible()
          await expect(list.getByRole('region', { name: 'No conversations yet' })).toHaveCount(0)
        })

        await test.step('APP-ADMIN-AGENTS-CONV-012: the page is a record of what users said — no New conversation, no agent picker, no message box, and the transcript reads', async () => {
          const list = page.getByRole('region', { name: 'Conversations' })
          await expect(page.getByRole('button', { name: 'New conversation' })).toHaveCount(0)
          await expect(page.getByRole('combobox', { name: 'Agent' })).toHaveCount(0)
          await expect(page.getByRole('textbox', { name: 'Message the agent' })).toHaveCount(0)
          // From the medium breakpoint up the newest thread opens with the page
          // (VIEWER-014, DEC-701 point 6), so no idle prompt stands in for it.
          await expect(
            list.getByRole('button', { name: /Where is my Q1 invoice/ })
          ).toHaveAttribute('aria-current', 'true')
          await list.getByRole('button', { name: /Where is my Q1 invoice/ }).click()
          const thread = page.getByRole('region', { name: 'Conversation', exact: true })
          await expect(thread.getByText('Where is my Q1 invoice?').last()).toBeVisible()
          await expect(thread).toContainText('March 1st')
          await expect(page.getByRole('textbox', { name: 'Message the agent' })).toHaveCount(0)
        })
      }

      // ── Story: a conversation names the person who held it ──
      await test.step('APP-ADMIN-AGENTS-CONV-029: each conversation names its owner by id and display name, never email', async () => {
        await startServerWithSchema(AGENTS_APP, { adminBootstrap: ADMIN, freshDatabase: true })
        const owner = await signUp({
          email: 'camille.martin@example.com',
          password: 'CustomerPass123!',
          name: 'Camille Martin',
        })
        await executeQuery(
          seedConversations(
            owner.user.id,
            'support-assistant',
            [{ id: 'conv-camille-refund', title: 'Refund for order 4471', session: 'sess-c1' }],
            '2026-10-10T09:00:00.000Z'
          )
        )
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const { items, raw } = await listOwned(page, '')
        expect(items.find((item) => item.id === 'conv-camille-refund')).toMatchObject({
          userId: owner.user.id,
          userName: 'Camille Martin',
        })
        expect(raw).not.toContain('camille.martin@example.com')
      })

      await test.step('APP-ADMIN-AGENTS-CONV-030: ?userId narrows the list to that person, and an unknown id answers empty', async () => {
        const camilleId = (await listOwned(page, '')).items.find(
          (item) => item.id === 'conv-camille-refund'
        )?.userId
        const mine = await listOwned(page, `?userId=${encodeURIComponent(camilleId ?? '')}`)
        expect(mine.items.map((item) => item.id)).toEqual(['conv-camille-refund'])
        expect((await listOwned(page, '?userId=user-who-never-chatted')).items).toEqual([])
      })

      await test.step('APP-ADMIN-AGENTS-CONV-031: the Person select narrows the viewer to one person, and clearing it brings everyone back', async () => {
        const hugo = await signUp({
          email: 'hugo.renard@example.com',
          password: 'CustomerPass123!',
          name: 'Hugo Renard',
        })
        await executeQuery(
          seedConversations(
            hugo.user.id,
            'support-assistant',
            [{ id: 'conv-hugo-delivery', title: 'Delivery window change', session: 'sess-h1' }],
            '2026-10-11T09:00:00.000Z'
          )
        )
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/_admin/conversations/support-assistant')
        const list = page.getByRole('region', { name: 'Conversations' })
        const camilleThread = list.getByRole('button', { name: /Refund for order 4471/ })
        const hugoThread = list.getByRole('button', { name: /Delivery window change/ })
        await expect(camilleThread).toBeVisible()
        await expect(hugoThread).toBeVisible()
        const person = page.getByRole('combobox', { name: 'Person' })
        await person.selectOption({ label: 'Camille Martin' })
        await expect(hugoThread).toHaveCount(0)
        await expect(camilleThread).toBeVisible()
        await person.selectOption('')
        await expect(hugoThread).toBeVisible()
        await expect(camilleThread).toBeVisible()
      })

      await test.step('APP-ADMIN-AGENTS-CONV-032: a conversation read names the person who held it — userId and userName — and never that person email', async () => {
        const response = await page.request.get(
          '/api/admin/agents/support-assistant/conversations/conv-camille-refund'
        )
        expect(response.status()).toBe(200)
        const raw = await response.text()
        const body = decodeOrThrow(agentConversationDetailResponseSchema)(JSON.parse(raw))
        expect(body.conversation).toMatchObject({
          id: 'conv-camille-refund',
          userName: 'Camille Martin',
        })
        expect(raw).not.toContain('camille.martin@example.com')
      })

      await test.step('APP-ADMIN-AGENTS-CONV-033: ?period keeps the conversations active within that many days of now, and any other value is refused with 400', async () => {
        const camilleId =
          (await listOwned(page, '')).items.find((item) => item.id === 'conv-camille-refund')
            ?.userId ?? ''
        await executeQuery(
          seedConversations(
            camilleId,
            'support-assistant',
            [{ id: 'conv-recent', title: 'Refund for order 5120', session: 'sess-recent' }],
            daysAgo(2)
          )
        )
        await executeQuery(
          seedConversations(
            camilleId,
            'support-assistant',
            [{ id: 'conv-old', title: 'Refund for order 3001', session: 'sess-old' }],
            daysAgo(60)
          )
        )
        const ids = async (query: string) =>
          (await listOwned(page, query)).items.map((item) => item.id)
        expect(await ids('?period=7d&q=refund')).toEqual(['conv-recent'])
        expect(await ids('?period=90d&q=refund')).toContain('conv-old')
        expect(await ids('?period=30d&q=refund')).not.toContain('conv-old')
        const refused = await page.request.get(
          '/api/admin/agents/support-assistant/conversations?period=1y'
        )
        expect(refused.status()).toBe(400)
      })

      await test.step('APP-ADMIN-AGENTS-CONV-034: ?format=csv answers every matching conversation as a CSV download — title, person, messages, started, last activity — and no message text', async () => {
        const response = await page.request.get(
          '/api/admin/agents/support-assistant/conversations?format=csv'
        )
        expect(response.status()).toBe(200)
        expect(response.headers()['content-type']).toMatch(/^text\/csv/)
        expect(response.headers()['content-disposition']).toMatch(/attachment;.*\.csv/)
        const lines = (await response.text()).trim().split(/\r?\n/)
        expect(lines[0]!.toLowerCase()).toBe('title,person,messages,started,last activity')
        expect(lines.find((line) => line.startsWith('Refund for order 4471'))).toContain(
          'Camille Martin'
        )
        expect(lines.join('\n')).not.toContain('camille.martin@example.com')
      })

      await test.step('APP-ADMIN-AGENTS-CONV-035: a turn that ran a tool stores the call — never its arguments or result — the console read labels its table, and the person’s export lists it', async () => {
        await startServerWithSchema(LISTING_APP, { adminBootstrap: ADMIN, freshDatabase: true })
        await executeQuery(
          `INSERT INTO tickets (title) VALUES ('Printer jams on tray 2'), ('VPN drops at noon'), ('Badge reader offline')`
        )
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await ai.seedToolCallResponse(
          'open tickets',
          [{ name: 'record.list', arguments: { table: 'tickets' } }],
          { once: true }
        )
        await ai.seedResponse('open tickets', 'Three tickets are open; the printer one is oldest.')
        const turn = await page.request.post('/api/ai/chat', {
          data: {
            message: 'Which open tickets do we have?',
            agent: 'support-assistant',
            sessionId: 'sess-open-tickets',
          },
        })
        expect(turn.status()).toBe(200)
        const stored = await executeQuery(
          `SELECT m.tool_calls FROM system.ai_messages m
             JOIN system.ai_conversations c ON c.id = m.conversation_id
            WHERE c.session_id = 'sess-open-tickets' AND m.role = 'assistant'`
        )
        const calls = stored.rows[0]!.tool_calls as ReadonlyArray<Record<string, unknown>>
        expect(Object.keys(calls[0]!).toSorted()).toEqual([
          'id',
          'name',
          'outcome',
          'rowCount',
          'table',
        ])
        expect(calls[0]).toMatchObject({ name: 'record.list', outcome: 'ok', rowCount: 3 })
        expect(JSON.stringify(calls)).not.toContain('Printer jams')
        const conversation = (await listOwned(page, '')).items.find(Boolean)!
        const detail = await (
          await page.request.get(
            `/api/admin/agents/support-assistant/conversations/${conversation.id}`
          )
        ).json()
        const answer = (
          detail.messages as ReadonlyArray<{ role: string; toolCalls?: unknown }>
        ).find((message) => message.role === 'assistant')
        expect(answer?.toolCalls).toEqual([
          expect.objectContaining({ name: 'record.list', tableLabel: 'Tickets', rowCount: 3 }),
        ])
        const exported = await (await page.request.get('/api/account/export')).json()
        const exportedCalls = (
          exported.aiConversations as ReadonlyArray<{
            sessionId: string
            messages: ReadonlyArray<{ role: string; toolCalls: unknown }>
          }>
        )
          .find((c) => c.sessionId === 'sess-open-tickets')!
          .messages.find((m) => m.role === 'assistant')!.toolCalls
        expect(exportedCalls).toEqual([{ id: calls[0]!['id'], name: 'record.list' }])
      })
    }
  )
})

// ============================================================================
// SERVER-SIDE CONVERSATION SEARCH — `?q=` on the conversation list
//
// The viewer island fetches `?limit=200` per agent
// (`admin-agent-conversations-data.ts`) and never follows `nextCursor`, so a search
// over the rows it holds would reach only the 200 most recent conversations. `?q=` is
// therefore answered by the server, over the whole store. That threshold is why the
// decisive spec below seeds 220: a 60-conversation seed would pass against a
// client-side filter too.
//
// What `q` searches here is `title` + `sessionId` — the two fields the viewer shows.
// Message `content` is deliberately out of scope; see the file-level contract in the
// query schema.
// ============================================================================

/** Build one multi-row INSERT of `count` conversations for an agent. */
const seedConversations = (
  ownerId: string,
  agentName: string,
  rows: ReadonlyArray<{ readonly id: string; readonly title: string; readonly session: string }>,
  baseIso: string
): string => {
  const values = rows
    .map((row, index) => {
      const at = new Date(new Date(baseIso).getTime() + index * 60_000).toISOString()
      return `('${row.id}', '${ownerId}', '${row.session}', '${agentName}', '${row.title}', '${at}', '${at}')`
    })
    .join(',\n')
  return `INSERT INTO system.ai_conversations (id, user_id, session_id, agent_name, title, created_at, updated_at) VALUES ${values}`
}

test.describe('US-ADMIN-AGENTS-CONVERSATIONS: the conversation list searches server-side', () => {
  test(
    'APP-ADMIN-AGENTS-CONV-014: ?q= finds a conversation beyond the 200-row window the viewer loads — the case the client-side filter cannot reach',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, executeQuery }) => {
      // GIVEN: 220 conversations for one agent, with the distinctive title on
      // the OLDEST one — position 220 by the endpoint's newest-first ordering.
      //
      // The seed size is the point. The viewer fetches at most 200 per agent and
      // never follows the cursor, so this conversation is outside every page the
      // client can hold, and only a search the server runs can find it. A seed of 60
      // would sit inside the window and prove nothing.
      await startServerWithSchema(AGENTS_APP, { adminBootstrap: ADMIN })
      const owner = await signUp({
        email: 'customer@example.com',
        password: 'CustomerPass123!',
        name: 'Customer One',
      })

      await executeQuery(
        seedConversations(
          owner.user.id,
          'support-assistant',
          [
            {
              id: 'conv-needle',
              title: 'Escalation about the Reykjavik contract',
              session: 'sess-needle',
            },
            ...Array.from({ length: 219 }, (_, index) => ({
              id: `conv-bulk-${String(index).padStart(3, '0')}`,
              title: `Routine question ${index}`,
              session: `sess-bulk-${index}`,
            })),
          ],
          '2026-01-01T00:00:00.000Z'
        )
      )

      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // Control: at the viewer's own page size the needle is genuinely out of
      // reach. Without this the spec could pass for the wrong reason.
      const window200 = decodeOrThrow(agentConversationsListResponseSchema)(
        await (
          await page.request.get('/api/admin/agents/support-assistant/conversations?limit=200')
        ).json()
      )
      expect(window200.items).toHaveLength(200)
      expect(window200.items.some((c) => c.id === 'conv-needle')).toBe(false)

      // WHEN: the operator searches for the thread by a word in its title
      const res = await page.request.get(
        '/api/admin/agents/support-assistant/conversations?q=Reykjavik&limit=200'
      )

      // THEN: it is found. The search ran over the whole store rather than the
      // window the viewer happened to load, so the cap reads "200 MATCHES" and never
      // "matches among the 200 most recent".
      expect(res.status()).toBe(200)
      const parsed = decodeOrThrow(agentConversationsListResponseSchema)(await res.json())
      expect(parsed.items.map((c) => c.id)).toEqual(['conv-needle'])
    }
  )

  test(
    'APP-ADMIN-AGENTS-CONV-015: ?q= matches sessionId as well as title, and returns zero rows when nothing matches',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, executeQuery }) => {
      // GIVEN: three conversations with distinct titles and session keys
      await startServerWithSchema(AGENTS_APP, { adminBootstrap: ADMIN })
      const owner = await signUp({
        email: 'customer@example.com',
        password: 'CustomerPass123!',
        name: 'Customer One',
      })
      await executeQuery(
        seedConversations(
          owner.user.id,
          'support-assistant',
          [
            { id: 'conv-a', title: 'Invoice question', session: 'sess-alpha-1' },
            { id: 'conv-b', title: 'Delivery delay', session: 'sess-bravo-2' },
            { id: 'conv-c', title: 'Refund request', session: 'sess-charlie-3' },
          ],
          '2026-02-01T00:00:00.000Z'
        )
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the operator pastes a session key rather than typing a title — title and
      // session key are the two fields the box matches on.
      const bySession = decodeOrThrow(agentConversationsListResponseSchema)(
        await (
          await page.request.get('/api/admin/agents/support-assistant/conversations?q=bravo')
        ).json()
      )

      // THEN: the thread carrying that session key comes back, and only it
      expect(bySession.items.map((c) => c.id)).toEqual(['conv-b'])

      // AND: a title word still matches
      const byTitle = decodeOrThrow(agentConversationsListResponseSchema)(
        await (
          await page.request.get('/api/admin/agents/support-assistant/conversations?q=refund')
        ).json()
      )
      expect(byTitle.items.map((c) => c.id)).toEqual(['conv-c'])

      // AND: a term matching neither field returns nothing — never the
      // unfiltered list, which would claim every conversation matched.
      const none = decodeOrThrow(agentConversationsListResponseSchema)(
        await (
          await page.request.get('/api/admin/agents/support-assistant/conversations?q=zzz-absent')
        ).json()
      )
      expect(none.items).toEqual([])
      expect(none.nextCursor).toBeNull()
    }
  )

  test(
    'APP-ADMIN-AGENTS-CONV-016: search composes with the from/to window and with the cursor, so a page is a page of matches',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, executeQuery }) => {
      // GIVEN: six `budget` conversations in March and two in January, plus
      // unrelated threads throughout
      await startServerWithSchema(AGENTS_APP, { adminBootstrap: ADMIN })
      const owner = await signUp({
        email: 'customer@example.com',
        password: 'CustomerPass123!',
        name: 'Customer One',
      })
      await executeQuery(
        seedConversations(
          owner.user.id,
          'support-assistant',
          Array.from({ length: 2 }, (_, index) => ({
            id: `conv-jan-${index}`,
            title: `Budget review ${index}`,
            session: `sess-jan-${index}`,
          })),
          '2026-01-05T00:00:00.000Z'
        )
      )
      await executeQuery(
        seedConversations(
          owner.user.id,
          'support-assistant',
          [
            ...Array.from({ length: 6 }, (_, index) => ({
              id: `conv-mar-b-${index}`,
              title: `Budget review ${index}`,
              session: `sess-mar-b-${index}`,
            })),
            ...Array.from({ length: 4 }, (_, index) => ({
              id: `conv-mar-o-${index}`,
              title: `Other topic ${index}`,
              session: `sess-mar-o-${index}`,
            })),
          ],
          '2026-03-05T00:00:00.000Z'
        )
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the operator searches WITHIN a date window, at a page size
      // smaller than the number of matches
      const firstRes = await page.request.get(
        '/api/admin/agents/support-assistant/conversations?q=budget&from=2026-03-01T00:00:00.000Z&limit=4'
      )
      expect(firstRes.status()).toBe(200)
      const first = decodeOrThrow(agentConversationsListResponseSchema)(await firstRes.json())

      // THEN: the window and the term AND together — the January `budget`
      // threads are excluded and the March non-budget threads are too. Either
      // knob silently winning would answer a different question than the one the
      // operator composed.
      expect(first.items).toHaveLength(4)
      for (const conversation of first.items) expect(conversation.id).toContain('conv-mar-b-')
      expect(first.nextCursor).not.toBeNull()

      // AND: the cursor walks the MATCH stream and terminates on it — a pager
      // counting the unfiltered list would offer pages that do not exist.
      const second = decodeOrThrow(agentConversationsListResponseSchema)(
        await (
          await page.request.get(
            `/api/admin/agents/support-assistant/conversations?q=budget&from=2026-03-01T00:00:00.000Z&limit=4&cursor=${encodeURIComponent(first.nextCursor!)}`
          )
        ).json()
      )
      expect(second.items).toHaveLength(2)
      for (const conversation of second.items) expect(conversation.id).toContain('conv-mar-b-')
      expect(second.nextCursor).toBeNull()
    }
  )

  test(
    'APP-ADMIN-AGENTS-CONV-017: search stays scoped to the agent in the path, is case-insensitive, and echoes the applied term',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, executeQuery }) => {
      // GIVEN: both declared agents hold a conversation matching the same term
      await startServerWithSchema(AGENTS_APP, { adminBootstrap: ADMIN })
      const owner = await signUp({
        email: 'customer@example.com',
        password: 'CustomerPass123!',
        name: 'Customer One',
      })
      await executeQuery(
        seedConversations(
          owner.user.id,
          'support-assistant',
          [{ id: 'conv-support', title: 'Migration Plan', session: 'sess-s' }],
          '2026-04-01T00:00:00.000Z'
        )
      )
      await executeQuery(
        seedConversations(
          owner.user.id,
          'project-helper',
          [{ id: 'conv-project', title: 'Migration Plan', session: 'sess-p' }],
          '2026-04-01T00:00:00.000Z'
        )
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the operator searches one agent, typing the title in lower case
      const res = await page.request.get(
        '/api/admin/agents/support-assistant/conversations?q=migration'
      )

      // THEN: only that agent's thread comes back. Search must not become a way
      // to read across the agent scope the path segment establishes.
      expect(res.status()).toBe(200)
      const parsed = decodeOrThrow(agentConversationsListResponseSchema)(await res.json())
      expect(parsed.items.map((c) => c.id)).toEqual(['conv-support'])

      // AND: the applied term is echoed, which is how the viewer knows the
      // narrowing is done and must not repeat it over the fields it renders.
      expect(parsed.appliedQuery).toBe('migration')
    }
  )

  test(
    'APP-ADMIN-AGENTS-CONV-018: an over-length term is rejected with 400, and a non-admin still gets 404 with ?q= present',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp }) => {
      // GIVEN: the admin signed in
      await startServerWithSchema(AGENTS_APP, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: a term longer than the 200-character ceiling arrives
      const tooLong = await page.request.get(
        `/api/admin/agents/support-assistant/conversations?q=${'x'.repeat(201)}`
      )

      // THEN: 400 — rejected rather than truncated. A truncated term answers a
      // question the operator did not ask, behind an ordinary-looking 200.
      expect(tooLong.status()).toBe(400)

      // WHEN: an ordinary member probes the same route with a term
      await signUp({
        email: 'member@example.com',
        password: 'MemberPass123!',
        name: 'App Member',
      })
      await signIn({ email: 'member@example.com', password: 'MemberPass123!' })
      const asMember = await page.request.get(
        '/api/admin/agents/support-assistant/conversations?q=migration'
      )

      // THEN: 404, never 403 and never a filtered body — a new query parameter
      // must not become a new way to probe an agent's history.
      expect(asMember.status()).toBe(404)
    }
  )
})

// ============================================================================
// THE SURFACE SIDE — the viewer's search BOX
//
// The specs above prove the endpoint answers `?q=`. These prove the operator
// gets that answer, and that the viewer says something TRUE about it. Both halves are
// needed:
//
//   • A term matching nothing answers "no match", never "No conversations yet —
//     Conversations appear here once a user talks to one of your agents.": an empty
//     response to a search says nothing about the store.
//   • The term reaches the read of the agent on screen, so no row that fails to match
//     stays in the list.
//
// These assert what the operator SEES, never which layer filtered.
// ============================================================================
test.describe('US-ADMIN-AGENTS-CONVERSATIONS: the viewer’s search box answers honestly', () => {
  test(
    'APP-ADMIN-AGENTS-CONV-019: a term matching nothing reports no match and names the term — never “no conversations yet”',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, executeQuery }) => {
      // GIVEN: three conversations exist and the operator can see them. Any
      // non-zero seed is decisive here: with search server-side, a non-matching
      // term comes back as an empty page, which must not read as an empty store.
      await startServerWithSchema(AGENTS_APP, { adminBootstrap: ADMIN })
      const owner = await signUp({
        email: 'customer@example.com',
        password: 'CustomerPass123!',
        name: 'Customer One',
      })
      await executeQuery(
        seedConversations(
          owner.user.id,
          'support-assistant',
          [
            { id: 'conv-a', title: 'Invoice question', session: 'sess-a' },
            { id: 'conv-b', title: 'Delivery delay', session: 'sess-b' },
            { id: 'conv-c', title: 'Refund request', session: 'sess-c' },
          ],
          '2026-02-01T00:00:00.000Z'
        )
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/conversations/support-assistant')

      const list = page.getByRole('region', { name: 'Conversations' })
      await expect(list.getByRole('button', { name: /Invoice question/ })).toBeVisible()

      // WHEN: the operator searches for something none of them mention
      await list
        .getByRole('searchbox', { name: 'Search conversations' })
        .fill('zzz-nonexistent-thread')

      // THEN: the viewer reports that the SEARCH found nothing, and echoes the
      // term back. Naming the term is what tells the operator the box ran and
      // this is its answer, rather than leaving them to wonder whether typing
      // did anything at all.
      const noMatch = list.getByRole('region', { name: 'No results' })
      await expect(noMatch).toBeVisible()
      await expect(noMatch).toContainText('No conversation matches “zzz-nonexistent-thread”')

      // AND: the EMPTY state is absent. An operator holding three threads must never be
      // told that no user has ever talked to their agents. A test asserting only that
      // "some empty-ish region appeared" would pass against the wrong message.
      await expect(list.getByRole('region', { name: 'No conversations yet' })).toHaveCount(0)
      await expect(
        list.getByText('Conversations appear here once a user talks to this agent')
      ).toHaveCount(0)
    }
  )

  test(
    'APP-ADMIN-AGENTS-CONV-020: with no conversation at all and nothing typed, the empty state still stands',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an app whose agents have never been talked to — the one state in
      // which "no conversations yet" is a true statement.
      //
      // This is the other half of CONV-019 and it is not redundant: without the empty
      // state, a brand-new operator would be told their search found nothing when they
      // had not searched for anything.
      await startServerWithSchema(AGENTS_APP, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the operator opens the viewer without typing anything
      await page.goto('/_admin/conversations')

      // THEN: the empty state explains how conversations come to exist here
      const list = page.getByRole('region', { name: 'Conversations' })
      const empty = list.getByRole('region', { name: 'No conversations yet' })
      await expect(empty).toBeVisible()
      await expect(empty).toContainText('Conversations appear here once a user talks to this agent')

      // AND: no search answer is claimed — nothing was searched for
      await expect(list.getByRole('region', { name: 'No results' })).toHaveCount(0)
    }
  )

  test(
    'APP-ADMIN-AGENTS-CONV-021: Reset clears the term and brings the whole list back',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, executeQuery }) => {
      // GIVEN: three conversations, narrowed away by a term matching none
      await startServerWithSchema(AGENTS_APP, { adminBootstrap: ADMIN })
      const owner = await signUp({
        email: 'customer@example.com',
        password: 'CustomerPass123!',
        name: 'Customer One',
      })
      await executeQuery(
        seedConversations(
          owner.user.id,
          'support-assistant',
          [
            { id: 'conv-a', title: 'Invoice question', session: 'sess-a' },
            { id: 'conv-b', title: 'Delivery delay', session: 'sess-b' },
            { id: 'conv-c', title: 'Refund request', session: 'sess-c' },
          ],
          '2026-02-01T00:00:00.000Z'
        )
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/conversations/support-assistant')

      const list = page.getByRole('region', { name: 'Conversations' })
      const box = list.getByRole('searchbox', { name: 'Search conversations' })
      await box.fill('zzz-nonexistent-thread')
      await expect(list.getByRole('region', { name: 'No results' })).toBeVisible()

      // WHEN: the operator takes the way out the no-match state offers
      await list.getByRole('button', { name: 'Reset' }).click()

      // THEN: the box is empty and every conversation is back. A Reset that
      // cleared the box without re-reading would leave the operator staring at
      // an empty list with nothing left to undo.
      await expect(box).toHaveValue('')
      await expect(list.getByRole('button', { name: /Invoice question/ })).toBeVisible()
      await expect(list.getByRole('button', { name: /Delivery delay/ })).toBeVisible()
      await expect(list.getByRole('button', { name: /Refund request/ })).toBeVisible()
    }
  )

  test(
    'APP-ADMIN-AGENTS-CONV-022: the box finds a thread lying beyond the 200-row window the viewer loads',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, executeQuery }) => {
      // GIVEN: 221 conversations for one agent with the distinctive title on the
      // OLDEST — position 221 under the viewer's newest-first read.
      //
      // The seed size is the point, exactly as in CONV-014, but taken through
      // the SURFACE: the island fetches `?limit=200` per agent and never follows
      // the cursor, so this thread is outside every page the client can hold. A
      // 60-conversation seed would sit inside the window, be found by a purely
      // client-side box, and prove nothing.
      await startServerWithSchema(AGENTS_APP, { adminBootstrap: ADMIN })
      const owner = await signUp({
        email: 'customer@example.com',
        password: 'CustomerPass123!',
        name: 'Customer One',
      })
      await executeQuery(
        seedConversations(
          owner.user.id,
          'support-assistant',
          [
            {
              id: 'conv-needle',
              title: 'Escalation about the Reykjavik contract',
              session: 'sess-needle',
            },
            ...Array.from({ length: 220 }, (_, index) => ({
              id: `conv-bulk-${String(index).padStart(3, '0')}`,
              title: `Routine question ${index}`,
              session: `sess-bulk-${index}`,
            })),
          ],
          '2026-01-01T00:00:00.000Z'
        )
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/conversations/support-assistant')

      const list = page.getByRole('region', { name: 'Conversations' })

      // Control: the list really did load, and the needle really is out of its
      // reach. Without the first half an unmounted island would pass the
      // absence check; without the second the search below would prove nothing.
      await expect(list.getByRole('button', { name: /Routine question 219/ })).toBeVisible()
      await expect(list.getByRole('button', { name: /Reykjavik/ })).toHaveCount(0)

      // WHEN: the operator types a word from the thread's title
      await list.getByRole('searchbox', { name: 'Search conversations' }).fill('Reykjavik')

      // THEN: the thread surfaces. The box reaches the whole store, not only the window
      // the viewer holds.
      await expect(
        list.getByRole('button', { name: /Escalation about the Reykjavik contract/ })
      ).toBeVisible()
    }
  )

  test(
    'APP-ADMIN-AGENTS-CONV-023: the search box stays inside the agent in the URL — a sibling agent’s matching thread never surfaces',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, executeQuery }) => {
      // GIVEN: both declared agents hold one matching and one non-matching
      // thread, and the operator is on ONE agent's page.
      //
      // There is one read per agent page, so with two agents each holding a "Reykjavik"
      // thread the box must return THIS agent's and never the sibling's.
      await startServerWithSchema(AGENTS_APP, { adminBootstrap: ADMIN })
      const owner = await signUp({
        email: 'customer@example.com',
        password: 'CustomerPass123!',
        name: 'Customer One',
      })
      await executeQuery(
        seedConversations(
          owner.user.id,
          'support-assistant',
          [
            { id: 'conv-s-hit', title: 'Reykjavik contract escalation', session: 'sess-s-hit' },
            { id: 'conv-s-miss', title: 'Routine billing question', session: 'sess-s-miss' },
          ],
          '2026-05-01T00:00:00.000Z'
        )
      )
      await executeQuery(
        seedConversations(
          owner.user.id,
          'project-helper',
          [
            { id: 'conv-p-hit', title: 'Reykjavik shipping quote', session: 'sess-p-hit' },
            { id: 'conv-p-miss', title: 'Sprint planning note', session: 'sess-p-miss' },
          ],
          '2026-05-02T00:00:00.000Z'
        )
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/conversations/support-assistant')

      const list = page.getByRole('region', { name: 'Conversations' })
      await expect(list.getByRole('button', { name: /Routine billing question/ })).toBeVisible()

      // WHEN: the operator searches a term BOTH agents can answer
      await list.getByRole('searchbox', { name: 'Search conversations' }).fill('Reykjavik')

      // THEN: this agent's matching thread surfaces, and its own non-matching
      // thread is gone. Both halves are the positive control: without the first
      // the search could be returning nothing at all, and without the second it
      // could be returning everything — either way the absence below would be
      // worthless.
      await expect(
        list.getByRole('button', { name: /Reykjavik contract escalation/ })
      ).toBeVisible()
      await expect(list.getByRole('button', { name: /Routine billing question/ })).toHaveCount(0)

      // AND: the SIBLING agent's matching thread does not ride along. The page is
      // scoped to one agent, so its results are too.
      await expect(list.getByRole('button', { name: /Reykjavik shipping quote/ })).toHaveCount(0)

      // POSITIVE CONTROL for that absence: the sibling's thread EXISTS and is
      // findable by the very same term on its OWN page. Without this the test
      // passes just as well against a search that silently drops the row, or a
      // seed that never wrote it — proving scoping rather than brokenness is the
      // whole point of the assertion above.
      await page.goto('/_admin/conversations/project-helper')
      const siblingList = page.getByRole('region', { name: 'Conversations' })
      await siblingList.getByRole('searchbox', { name: 'Search conversations' }).fill('Reykjavik')
      await expect(
        siblingList.getByRole('button', { name: /Reykjavik shipping quote/ })
      ).toBeVisible()
      await expect(
        siblingList.getByRole('button', { name: /Reykjavik contract escalation/ })
      ).toHaveCount(0)
    }
  )
})

/**
 * Parallel regression sibling for the server-side conversation search.
 *
 * A separate `-REGRESSION-2`: it walks the search over a store seeded past the viewer's
 * 200-row window.
 */

// ---------------------------------------------------------------------------
// The general-purpose `default` agent, and per-agent URL scoping.
//
// `agent_name` is NULLABLE: `rememberChatTurn`, the one writer, stamps it only
// for a turn bound to an agent. Against an app that DECLARED `support-assistant`:
//
//   /api/ai/chat  { message }                             → agent_name NULL
//   /api/ai/chat  { message, agent: 'support-assistant' } → 'support-assistant'
//   /api/agents/support-assistant/chat { message }        → 'support-assistant'
//
// Those NULL rows are real operator data, and no declared agent's `:name` matches them.
// The reserved `default` agent is the view that reaches them, and it is INCLUSIVE —
// present alongside declared agents, not only when the app declares none — because
// those rows accumulate either way (see src/domain/models/app/agents/agent-identity.ts
// for the full argument): the unbound generic path keeps producing NULL rows.
// ---------------------------------------------------------------------------

test.describe('US-ADMIN-AGENTS-CONVERSATIONS: the System Agent owns the conversations no declared agent claimed', () => {
  test(
    'APP-ADMIN-AGENTS-CONV-024: the System Agent’s list surfaces conversations created through /api/ai/chat, which no declared agent claims',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, executeQuery, ai }) => {
      // GIVEN: an app declaring agents, and a real generic chat turn — the
      // exact traffic that produces an unclaimed conversation.
      await startServerWithSchema(AGENTS_APP, { adminBootstrap: ADMIN })
      await signUp({
        email: 'customer@example.com',
        password: 'CustomerPass123!',
        name: 'Customer One',
      })
      await ai.seedResponse('refund', 'Here is how refunds work.')
      const chat = await page.request.post('/api/ai/chat', {
        data: { message: 'how do refunds work', sessionId: 'sess-generic' },
      })
      expect(chat.status()).toBe(200)

      // POSITIVE CONTROL: the row really was written, and really is unclaimed.
      // Without it the assertion below could pass against an empty database.
      const seeded = await executeQuery(
        `SELECT session_id, agent_name FROM system.ai_conversations WHERE session_id = 'sess-generic'`
      )
      expect(seeded.rows).toHaveLength(1)
      expect(seeded.rows[0].agent_name).toBeNull()

      // WHEN: the operator opens the System Agent's conversation list.
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const response = await page.request.get('/api/admin/agents/system/conversations')

      // THEN: the unclaimed conversation is there.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(decodeSafe(agentConversationsListResponseSchema)(body).success).toBe(true)
      expect(body.items.map((item: { sessionId: string }) => item.sessionId)).toContain(
        'sess-generic'
      )
    }
  )

  test(
    'APP-ADMIN-AGENTS-CONV-025: each agent’s list holds only its own conversations — a sibling agent’s and the unclaimed ones are ABSENT',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, executeQuery }) => {
      // GIVEN: three distinct conversation sets — two declared agents and one
      // unclaimed — so every list has something it must NOT contain. A spec
      // asserting only that the right rows are present passes against a viewer
      // that returns everything, which is the failure this test exists to catch.
      await startServerWithSchema(AGENTS_APP, { adminBootstrap: ADMIN })
      const owner = await signUp({
        email: 'customer@example.com',
        password: 'CustomerPass123!',
        name: 'Customer One',
      })

      await executeQuery(
        `INSERT INTO system.ai_conversations (id, user_id, session_id, agent_name, title, created_at, updated_at)
         VALUES ('conv-sup', $1, 'sess-support', 'support-assistant', 'Support thread', $2, $2),
                ('conv-proj', $1, 'sess-project', 'project-helper', 'Project thread', $2, $2),
                ('conv-null', $1, 'sess-unclaimed', NULL, 'Unclaimed thread', $2, $2)`,
        [owner.user.id, '2026-03-01T09:00:00.000Z']
      )

      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const sessionIdsFor = async (name: string): Promise<readonly string[]> => {
        const response = await page.request.get(`/api/admin/agents/${name}/conversations`)
        expect(response.status()).toBe(200)
        const body = await response.json()
        return body.items.map((item: { sessionId: string }) => item.sessionId)
      }

      // WHEN/THEN: a declared agent sees ONLY its own thread.
      const support = await sessionIdsFor('support-assistant')
      expect(support).toContain('sess-support')
      expect(support).not.toContain('sess-project')
      expect(support).not.toContain('sess-unclaimed')

      // WHEN/THEN: its sibling likewise — neither leaks into the other.
      const project = await sessionIdsFor('project-helper')
      expect(project).toContain('sess-project')
      expect(project).not.toContain('sess-support')
      expect(project).not.toContain('sess-unclaimed')

      // WHEN/THEN: and the System Agent holds the unclaimed thread ALONE. It is
      // a scoped view, not an "everything" view — claimed threads stay with the
      // agents that claimed them.
      const unclaimed = await sessionIdsFor('system')
      expect(unclaimed).toContain('sess-unclaimed')
      expect(unclaimed).not.toContain('sess-support')
      expect(unclaimed).not.toContain('sess-project')
    }
  )

  test(
    'APP-ADMIN-AGENTS-CONV-026: a conversation belonging to the System Agent returns 404 when requested under a declared agent, and the reverse',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, executeQuery }) => {
      // GIVEN: one unclaimed conversation and one claimed conversation.
      await startServerWithSchema(AGENTS_APP, { adminBootstrap: ADMIN })
      const owner = await signUp({
        email: 'customer@example.com',
        password: 'CustomerPass123!',
        name: 'Customer One',
      })
      await executeQuery(
        `INSERT INTO system.ai_conversations (id, user_id, session_id, agent_name, title, created_at, updated_at)
         VALUES ('conv-null', $1, 'sess-unclaimed', NULL, 'Unclaimed thread', $2, $2),
                ('conv-sup', $1, 'sess-support', 'support-assistant', 'Support thread', $2, $2)`,
        [owner.user.id, '2026-03-01T09:00:00.000Z']
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // POSITIVE CONTROL: each id resolves under its OWN agent, so the 404s
      // below mean "wrong owner", not "no such row".
      expect(
        (await page.request.get('/api/admin/agents/system/conversations/conv-null')).status()
      ).toBe(200)
      expect(
        (
          await page.request.get('/api/admin/agents/support-assistant/conversations/conv-sup')
        ).status()
      ).toBe(200)

      // WHEN/THEN: crossing the boundary in either direction is an anti-enum 404.
      expect(
        (
          await page.request.get('/api/admin/agents/support-assistant/conversations/conv-null')
        ).status()
      ).toBe(404)
      expect(
        (await page.request.get('/api/admin/agents/system/conversations/conv-sup')).status()
      ).toBe(404)
    }
  )

  test(
    'APP-ADMIN-AGENTS-CONV-027: an app declaring no agents has no Conversations destination — not even for the System Agent — so the page answers 404 and the sidebar offers no Conversations row',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, executeQuery }) => {
      // GIVEN: an app with NO declared agents, but a real thread the built-in
      // System Agent held — so the absence below is about the declaration, not
      // about there being nothing to show
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'tickets',
              fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            },
          ],
        },
        { adminBootstrap: ADMIN }
      )
      const owner = await signUp({
        email: 'customer@example.com',
        password: 'CustomerPass123!',
        name: 'Customer One',
      })
      await executeQuery(
        `INSERT INTO system.ai_conversations (id, user_id, session_id, agent_name, title, created_at, updated_at)
         VALUES ('conv-null', $1, 'sess-unclaimed', NULL, 'Unclaimed thread', $2, $2)`,
        [owner.user.id, '2026-03-01T09:00:00.000Z']
      )

      // WHEN: the operator opens the Conversations destination, and the System
      // Agent's own address
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const bare = await page.goto('/_admin/conversations')
      const system = await page.goto('/_admin/conversations/system')

      // THEN: both answer what an undeclared address answers. The built-in
      // assistant alone does not make Conversations a destination: the row
      // exists where the app declares an agent of its own
      expect(bare?.status()).toBe(404)
      expect(system?.status()).toBe(404)
      expect((await page.request.get('/_admin/no-such-destination')).status()).toBe(404)

      // AND: the console still serves — its Records row proves the sidebar
      // rendered (folded in its Data group, so present rather than visible) —
      // and offers no Conversations row
      expect((await page.goto('/_admin/users'))?.status()).toBe(200)
      await expect(page.getByTestId('data-nav-records')).toHaveCount(1)
      await expect(page.getByTestId('data-nav-conversations')).toHaveCount(0)
    }
  )

  test(
    'APP-ADMIN-AGENTS-CONV-028: the System Agent page describes itself to a screen reader in the operator’s language, English and French',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an app declaring two agents and offering English and French,
      // an admin signed in with English saved on their profile.
      await startServerWithSchema(
        {
          ...AGENTS_APP,
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
              { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
            ],
          },
        },
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/profile')
      await saveConsoleLanguage(page, 'en-US')

      // WHEN: the operator opens the System Agent's conversations.
      await page.goto('/_admin/conversations/system')

      // THEN: the heading's description says what the System Agent is.
      await expect(headingBlurb(page)).toHaveText(SYSTEM_AGENT_BLURB_EN)

      // AND: a declared agent's page keeps the generic sentence — the control
      // that the blurb is chosen per page rather than shared by every agent.
      await page.goto('/_admin/conversations/support-assistant')
      await expect(headingBlurb(page)).not.toHaveText(SYSTEM_AGENT_BLURB_EN)

      // WHEN: the operator switches the console to French.
      await page.goto('/_admin/profile')
      await saveConsoleLanguage(page, 'fr-FR')
      await page.goto('/_admin/conversations/system')

      // THEN: the same description reads in French.
      await expect(headingBlurb(page)).toHaveText(SYSTEM_AGENT_BLURB_FR)
    }
  )
})

// ============================================================================
// Whose conversation it is (APP-ADMIN-AGENTS-CONV-029/030/031)
//
// Every conversation belongs to exactly one account (`ai_conversations.user_id`
// is NOT NULL and deleted with the account). The list names that person by
// display name — never by email — and narrows to one person server-side, so a
// Person facet over a 200-row window never claims "nobody" for someone whose
// threads sit on a later page. CONV-031 is the surface half: a Person select in
// the control row above the viewer publishes that `userId` to the list.
// ============================================================================

interface OwnedConversation {
  readonly id: string
  readonly userId?: string
  readonly userName?: string
}

const listOwned = async (
  page: Page,
  query: string
): Promise<{ readonly items: ReadonlyArray<OwnedConversation>; readonly raw: string }> => {
  const response = await page.request.get(
    `/api/admin/agents/support-assistant/conversations${query}`
  )
  expect(response.status()).toBe(200)
  const raw = await response.text()
  return {
    items: (JSON.parse(raw) as { readonly items: ReadonlyArray<OwnedConversation> }).items,
    raw,
  }
}

test.describe('US-ADMIN-AGENTS-CONVERSATIONS: a conversation names the person who held it', () => {
  test(
    'APP-ADMIN-AGENTS-CONV-029: each conversation carries userId and userName, the display name of the person who held it, and never that person email',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, executeQuery }) => {
      // GIVEN: two customers who each talked to the support assistant
      await startServerWithSchema(AGENTS_APP, { adminBootstrap: ADMIN })
      const camille = await signUp({
        email: 'camille.martin@example.com',
        password: 'CustomerPass123!',
        name: 'Camille Martin',
      })
      const hugo = await signUp({
        email: 'hugo.renard@example.com',
        password: 'CustomerPass123!',
        name: 'Hugo Renard',
      })
      await executeQuery(
        seedConversations(
          camille.user.id,
          'support-assistant',
          [{ id: 'conv-camille-refund', title: 'Refund for order 4471', session: 'sess-c1' }],
          '2026-10-10T09:00:00.000Z'
        )
      )
      await executeQuery(
        seedConversations(
          hugo.user.id,
          'support-assistant',
          [{ id: 'conv-hugo-delivery', title: 'Delivery window change', session: 'sess-h1' }],
          '2026-10-11T09:00:00.000Z'
        )
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin lists the support assistant conversations
      const { items, raw } = await listOwned(page, '')

      // THEN: each thread names its own person — the two are told apart
      const byId = new Map(items.map((item) => [item.id, item]))
      expect(byId.get('conv-camille-refund')).toMatchObject({
        userId: camille.user.id,
        userName: 'Camille Martin',
      })
      expect(byId.get('conv-hugo-delivery')).toMatchObject({
        userId: hugo.user.id,
        userName: 'Hugo Renard',
      })

      // AND: the person is named, not contacted — no email rides the list
      expect(raw).not.toContain('camille.martin@example.com')
      expect(raw).not.toContain('hugo.renard@example.com')
    }
  )

  test(
    'APP-ADMIN-AGENTS-CONV-030: ?userId narrows the list to one person, AND-combined with q, and an id holding no conversation answers an empty page',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, executeQuery }) => {
      // GIVEN: Camille held two conversations and Hugo one
      await startServerWithSchema(AGENTS_APP, { adminBootstrap: ADMIN })
      const camille = await signUp({
        email: 'camille.martin@example.com',
        password: 'CustomerPass123!',
        name: 'Camille Martin',
      })
      const hugo = await signUp({
        email: 'hugo.renard@example.com',
        password: 'CustomerPass123!',
        name: 'Hugo Renard',
      })
      await executeQuery(
        seedConversations(
          camille.user.id,
          'support-assistant',
          [
            { id: 'conv-camille-refund', title: 'Refund for order 4471', session: 'sess-c1' },
            { id: 'conv-camille-invoice', title: 'Invoice address update', session: 'sess-c2' },
          ],
          '2026-10-10T09:00:00.000Z'
        )
      )
      await executeQuery(
        seedConversations(
          hugo.user.id,
          'support-assistant',
          [{ id: 'conv-hugo-refund', title: 'Refund for order 5120', session: 'sess-h1' }],
          '2026-10-11T09:00:00.000Z'
        )
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin narrows to Camille
      const mine = await listOwned(page, `?userId=${encodeURIComponent(camille.user.id)}`)

      // THEN: exactly her two threads, and none of Hugo's
      expect(mine.items.map((item) => item.id).toSorted()).toEqual([
        'conv-camille-invoice',
        'conv-camille-refund',
      ])

      // AND: the filter composes with the search rather than replacing it —
      // "refund" alone would also match Hugo's thread
      const refunds = await listOwned(
        page,
        `?userId=${encodeURIComponent(camille.user.id)}&q=refund`
      )
      expect(refunds.items.map((item) => item.id)).toEqual(['conv-camille-refund'])

      // AND: an account that never talked to the agent answers an empty page, not an error
      const nobody = await listOwned(page, '?userId=user-who-never-chatted')
      expect(nobody.items).toEqual([])
    }
  )

  test(
    'APP-ADMIN-AGENTS-CONV-031: the Person select above the viewer narrows the conversation list to one person, and clearing it brings everyone back',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, executeQuery }) => {
      // GIVEN: Camille and Hugo each held a conversation with the support assistant
      await startServerWithSchema(AGENTS_APP, { adminBootstrap: ADMIN })
      const camille = await signUp({
        email: 'camille.martin@example.com',
        password: 'CustomerPass123!',
        name: 'Camille Martin',
      })
      const hugo = await signUp({
        email: 'hugo.renard@example.com',
        password: 'CustomerPass123!',
        name: 'Hugo Renard',
      })
      await executeQuery(
        seedConversations(
          camille.user.id,
          'support-assistant',
          [{ id: 'conv-camille-refund', title: 'Refund for order 4471', session: 'sess-c1' }],
          '2026-10-10T09:00:00.000Z'
        )
      )
      await executeQuery(
        seedConversations(
          hugo.user.id,
          'support-assistant',
          [{ id: 'conv-hugo-delivery', title: 'Delivery window change', session: 'sess-h1' }],
          '2026-10-11T09:00:00.000Z'
        )
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the support assistant's Conversations page
      await page.goto('/_admin/conversations/support-assistant')
      const list = page.getByRole('region', { name: 'Conversations' })
      const camilleThread = list.getByRole('button', { name: /Refund for order 4471/ })
      const hugoThread = list.getByRole('button', { name: /Delivery window change/ })

      // THEN: both people's threads are listed
      await expect(camilleThread).toBeVisible()
      await expect(hugoThread).toBeVisible()

      // WHEN: the admin picks Camille in the Person select
      const person = page.getByRole('combobox', { name: 'Person' })
      await person.selectOption({ label: 'Camille Martin' })

      // THEN: only Camille's thread remains — Hugo's is gone
      await expect(hugoThread).toHaveCount(0)
      await expect(camilleThread).toBeVisible()

      // WHEN: the admin clears the Person select
      await person.selectOption('')

      // THEN: both threads are back
      await expect(hugoThread).toBeVisible()
      await expect(camilleThread).toBeVisible()
    }
  )
})

// ============================================================================
// The person, the period, the export and the stored calls: the thread
// names its person, the list reads a relative period and exports as CSV, and a
// turn's tool calls are stored as what ran — never what they carried.
// ============================================================================

/** An instant `days` before now, as the ISO string the store holds. */
const daysAgo = (days: number): string => new Date(Date.now() - days * 86_400_000).toISOString()

/** The support assistant, able to list tickets, over a table every role may read. */
const LISTING_APP = {
  ...AGENTS_APP,
  tables: [
    {
      id: 1,
      name: 'tickets',
      label: 'Ticket',
      labelPlural: 'Tickets',
      permissions: { read: 'all' },
      fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
    },
  ],
  agents: [
    {
      name: 'support-assistant',
      role: 'member',
      systemPrompt: 'You are the support assistant.',
      tools: { tables: ['tickets'], actions: ['record.list'] },
    },
  ],
} as const

test.describe('US-ADMIN-AGENTS-CONVERSATIONS: the thread, the period, the export and the stored calls', () => {
  test(
    'APP-ADMIN-AGENTS-CONV-032: a conversation read names the person who held it — userId and userName — and never that person email',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, executeQuery }) => {
      // GIVEN: Camille's conversation with the support assistant
      await startServerWithSchema(AGENTS_APP, { adminBootstrap: ADMIN })
      const camille = await signUp({
        email: 'camille.martin@example.com',
        password: 'CustomerPass123!',
        name: 'Camille Martin',
      })
      await executeQuery(
        seedConversations(
          camille.user.id,
          'support-assistant',
          [{ id: 'conv-camille-refund', title: 'Refund for order 4471', session: 'sess-c1' }],
          '2026-10-10T09:00:00.000Z'
        )
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads that conversation
      const response = await page.request.get(
        '/api/admin/agents/support-assistant/conversations/conv-camille-refund'
      )

      // THEN: its header names Camille by id and display name
      expect(response.status()).toBe(200)
      const raw = await response.text()
      const body = decodeOrThrow(agentConversationDetailResponseSchema)(JSON.parse(raw))
      expect(body.conversation).toMatchObject({
        id: 'conv-camille-refund',
        userId: camille.user.id,
        userName: 'Camille Martin',
      })

      // AND: her email does not ride the read
      expect(raw).not.toContain('camille.martin@example.com')
    }
  )

  test(
    'APP-ADMIN-AGENTS-CONV-033: ?period=7d|30d|90d keeps the conversations active within that many days of now, AND-combined with the other filters, and any other value is refused with 400',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, executeQuery }) => {
      // GIVEN: Camille's threads last active 2, 20 and 60 days ago
      await startServerWithSchema(AGENTS_APP, { adminBootstrap: ADMIN })
      const camille = await signUp({
        email: 'camille.martin@example.com',
        password: 'CustomerPass123!',
        name: 'Camille Martin',
      })
      for (const [id, title, days] of [
        ['conv-recent', 'Refund for order 5120', 2],
        ['conv-month', 'Invoice address update', 20],
        ['conv-old', 'Refund for order 3001', 60],
      ] as const) {
        await executeQuery(
          seedConversations(
            camille.user.id,
            'support-assistant',
            [{ id, title, session: `sess-${id}` }],
            daysAgo(days)
          )
        )
      }
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const ids = async (query: string) =>
        (await listOwned(page, query)).items.map((item) => item.id).toSorted()

      // WHEN: the admin reads the list over each window
      // THEN: each window keeps exactly the threads active inside it
      expect(await ids('?period=7d')).toEqual(['conv-recent'])
      expect(await ids('?period=30d')).toEqual(['conv-month', 'conv-recent'])
      expect(await ids('?period=90d')).toEqual(['conv-month', 'conv-old', 'conv-recent'])

      // AND: the window composes with the search rather than replacing it
      expect(await ids('?period=90d&q=refund')).toEqual(['conv-old', 'conv-recent'])

      // AND: a window the contract does not name is refused, not ignored
      const refused = await page.request.get(
        '/api/admin/agents/support-assistant/conversations?period=1y'
      )
      expect(refused.status()).toBe(400)
    }
  )

  test(
    'APP-ADMIN-AGENTS-CONV-034: ?format=csv answers every matching conversation as a CSV download — title, person, messages, started, last activity — and no message text',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, executeQuery }) => {
      // GIVEN: Camille's two threads, one holding a message
      await startServerWithSchema(AGENTS_APP, { adminBootstrap: ADMIN })
      const camille = await signUp({
        email: 'camille.martin@example.com',
        password: 'CustomerPass123!',
        name: 'Camille Martin',
      })
      await executeQuery(
        seedConversations(
          camille.user.id,
          'support-assistant',
          [
            { id: 'conv-camille-refund', title: 'Refund for order 4471', session: 'sess-c1' },
            { id: 'conv-camille-invoice', title: 'Invoice address update', session: 'sess-c2' },
          ],
          '2026-10-10T09:00:00.000Z'
        )
      )
      await executeQuery(
        `INSERT INTO system.ai_messages (id, conversation_id, role, content, status, created_at)
         VALUES ('m-refund-1', 'conv-camille-refund', 'user', 'My card ending 4242 was charged twice', 'complete', '2026-10-10T09:00:00.000Z')`
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin asks for the list as CSV
      const response = await page.request.get(
        '/api/admin/agents/support-assistant/conversations?format=csv'
      )

      // THEN: a CSV download, one header row and one row per thread
      expect(response.status()).toBe(200)
      expect(response.headers()['content-type']).toMatch(/^text\/csv/)
      expect(response.headers()['content-disposition']).toMatch(/attachment;.*\.csv/)
      const lines = (await response.text()).trim().split(/\r?\n/)
      expect(lines[0]!.toLowerCase()).toBe('title,person,messages,started,last activity')
      expect(lines).toHaveLength(3)
      const refund = lines.find((line) => line.startsWith('Refund for order 4471'))
      expect(refund).toContain('Camille Martin')
      expect(refund).toContain(',1,')

      // AND: what Camille wrote, and her email, stay out of the file
      const csv = lines.join('\n')
      expect(csv).not.toContain('4242')
      expect(csv).not.toContain('camille.martin@example.com')
    }
  )

  test(
    'APP-ADMIN-AGENTS-CONV-035: a turn that ran a tool stores the call — its id, name, outcome, table and row count, never its arguments or result — the console read labels its table, and the person’s export lists it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, executeQuery, ai }) => {
      // GIVEN: the support assistant may list tickets, and three are open
      await startServerWithSchema(LISTING_APP, { adminBootstrap: ADMIN })
      await executeQuery(
        `INSERT INTO tickets (title) VALUES ('Printer jams on tray 2'), ('VPN drops at noon'), ('Badge reader offline')`
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await ai.seedToolCallResponse(
        'open tickets',
        [{ name: 'record.list', arguments: { table: 'tickets' } }],
        { once: true }
      )
      await ai.seedResponse('open tickets', 'Three tickets are open; the printer one is oldest.')

      // WHEN: the operator asks the agent, which lists the tickets to answer
      const turn = await page.request.post('/api/ai/chat', {
        data: {
          message: 'Which open tickets do we have?',
          agent: 'support-assistant',
          sessionId: 'sess-open-tickets',
        },
      })
      expect(turn.status()).toBe(200)

      // THEN: the answer's stored tool calls say what ran and how much it read
      const stored = await executeQuery(
        `SELECT m.tool_calls FROM system.ai_messages m
           JOIN system.ai_conversations c ON c.id = m.conversation_id
          WHERE c.session_id = 'sess-open-tickets' AND m.role = 'assistant'`
      )
      expect(stored.rows).toHaveLength(1)
      const calls = stored.rows[0]!.tool_calls as ReadonlyArray<Record<string, unknown>>
      expect(calls).toHaveLength(1)
      expect(calls[0]).toMatchObject({
        name: 'record.list',
        outcome: 'ok',
        table: 'tickets',
        rowCount: 3,
      })
      expect(typeof calls[0]!['id']).toBe('string')

      // AND: neither the arguments nor the rows it read were kept
      expect(Object.keys(calls[0]!).toSorted()).toEqual([
        'id',
        'name',
        'outcome',
        'rowCount',
        'table',
      ])
      expect(JSON.stringify(calls)).not.toContain('Printer jams')

      // AND: the console read carries the call with the table's label
      const list = await listOwned(page, '')
      const conversation = list.items.find(Boolean)!
      const detail = await (
        await page.request.get(
          `/api/admin/agents/support-assistant/conversations/${conversation.id}`
        )
      ).json()
      const answer = (detail.messages as ReadonlyArray<{ role: string; toolCalls?: unknown }>).find(
        (message) => message.role === 'assistant'
      )
      expect(answer?.toolCalls).toEqual([
        expect.objectContaining({ name: 'record.list', tableLabel: 'Tickets', rowCount: 3 }),
      ])

      // AND: the operator's own account export lists the call by id and name
      const exported = await (await page.request.get('/api/account/export')).json()
      const exportedCalls = (
        exported.aiConversations as ReadonlyArray<{
          sessionId: string
          messages: ReadonlyArray<{ role: string; toolCalls: unknown }>
        }>
      )
        .find((c) => c.sessionId === 'sess-open-tickets')!
        .messages.find((m) => m.role === 'assistant')!.toolCalls
      expect(exportedCalls).toEqual([{ id: calls[0]!['id'], name: 'record.list' }])
    }
  )
})
